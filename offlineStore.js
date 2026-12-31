// İnternetsiz iş üçün yaddaş: mock icazəsi və hələ sayta getməmiş nəticələr.
// İcazənin müddəti yoxdur: paket yüklənəndən sonra internet lazım deyil. Admin icazəni bağlasa,
// kompüter internetə qoşulanda silinir.
// Fayl şifrələnir (Windows-da safeStorage/DPAPI, Mac-da macShell.fileCrypt): əl ilə dəyişdirilən icazə açılmır.
const fs = require('fs');
const path = require('path');

const MAX_QUEUE = 200;

let crypt = null;
function useEncryption(safeStorage) { crypt = safeStorage; }
function canEncrypt() { try { return Boolean(crypt && crypt.isEncryptionAvailable()); } catch (_) { return false; } }

function fileOf(dir) { return path.join(dir, 'edutime_offline.bin'); }

function read(dir) {
  const empty = { grants: {}, queue: [] };
  try {
    const raw = fs.readFileSync(fileOf(dir));
    if (raw.subarray(0, 6).toString() === 'plain:') {
      // şifrələmə olmayan kompüter: nəticə saxlanır, icazə isə qəbul edilmir
      return { ...empty, queue: JSON.parse(raw.subarray(6).toString('utf8')).queue || [] };
    }
    return { ...empty, ...JSON.parse(crypt.decryptString(raw)) };
  } catch (_) {
    return empty;
  }
}

function write(dir, data) {
  const text = JSON.stringify(data);
  const out = canEncrypt() ? crypt.encryptString(text) : Buffer.from('plain:' + JSON.stringify({ queue: data.queue }));
  fs.mkdirSync(dir, { recursive: true });
  const tmp = fileOf(dir) + '.tmp';
  fs.writeFileSync(tmp, out);
  fs.renameSync(tmp, fileOf(dir));
}

function userIdOf(token) {
  try { return String(JSON.parse(Buffer.from(String(token).split('.')[1], 'base64').toString('utf8'))._id || ''); } catch (_) { return ''; }
}
const grantKey = (base, uid) => `${base}|${uid}`;

// Sayt cavab verdi: icazə varsa təzələnir, yoxdursa silinir
function rememberAccess(dir, { base, token, access }) {
  const uid = userIdOf(token);
  if (!dir || !uid) return;
  const data = read(dir);
  const key = grantKey(base, uid);
  if (access.isAuthenticated && (access.allowed || access.isAdmin)) {
    data.grants[key] = { isAdmin: access.isAdmin, canPresent: Boolean(access.canPresent), allowedMocks: access.allowedMocks, userEmail: access.userEmail };
  } else if (data.grants[key]) {
    delete data.grants[key];
  } else {
    return;
  }
  write(dir, data);
}

// Sayta çatmaq olmur: saxlanmış icazə nə deyir
function offlineAccess(dir, { base, token }) {
  const g = dir ? read(dir).grants[grantKey(base, userIdOf(token))] : null;
  if (!g) {
    return { allowed: false, isAdmin: false, allowedMocks: [], reason: 'İnternet yoxdur. Mock üçün bir dəfə internetlə hesabınıza daxil olun.' };
  }
  return { allowed: true, isAdmin: Boolean(g.isAdmin), canPresent: Boolean(g.canPresent), allowedMocks: g.allowedMocks || [], userEmail: g.userEmail || '', reason: '' };
}

// Saytdakı qayda ilə eynidir: boş siyahı = bütün mocklar
function permits(access, examId) {
  if (access.isAdmin) return true;
  if (!access.allowed) return false;
  const short = (id) => String(id || '').toLowerCase().replace(/-exam$/, '');
  const list = access.allowedMocks || [];
  return list.length === 0 || list.some((id) => short(id) === short(examId));
}

// Eyni imtahanın təzə nəticəsi köhnəsini əvəz edir
function queueResult(dir, item) {
  const data = read(dir);
  data.queue = data.queue.filter((q) => q.id !== item.id).concat(item).slice(-MAX_QUEUE);
  write(dir, data);
}
function dropResult(dir, id) {
  const data = read(dir);
  const rest = data.queue.filter((q) => q.id !== id);
  if (rest.length === data.queue.length) return;
  data.queue = rest;
  write(dir, data);
}
function pendingResults(dir) { return read(dir).queue; }

module.exports = { useEncryption, userIdOf, rememberAccess, offlineAccess, permits, queueResult, dropResult, pendingResults };
