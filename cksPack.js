const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ARCHIVE_URL = 'https://cdn.edutime.az/labs/cks-exam.qcow2.zst';
const ARCHIVE_SIZE = 13841427192;
const ARCHIVE_SHA256 = '7abe5b0bb24faa25413622e9bad54976d94dda45b52681abb9f2fd02de16ac1b';
const BUNDLES = {
  cks: {
    size: 38599458816,
    sha256: '338d4e4429f82aabc5bcb1d12785107530f572c512ff5428bd9b11dd489fb981',
    overlaySha256: '2c0b072d6120fae8ffe2e12cb7efa3c86f81481d031cda524d0be24471da7aac'
  },
  cka: {
    size: 39343554560,
    sha256: '29834ec6e61b9aae5150aff95cedf763fd33335209fabf1c948797f8278d69f0',
    overlaySha256: 'bf6e6014cfa266cd92547fbbe688aabd0be0008c0ba4b1e877200bd9bb4757a2'
  }
};

function bundleName(track) { return `${track}-exam-bundled-${track === 'cks' ? 'v4' : 'v3'}.qcow2`; }
function assetPath(track) { return path.join(__dirname, 'assets', track === 'cks' ? 'cks-panel-v4.qcow2' : 'cka-ui-v3.qcow2'); }
async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
function validateBundle(data, track) {
  const config = BUNDLES[track];
  if (!config || data.length < 104 || data.readUInt32BE(0) !== 0x514649fb ||
      data.readBigUInt64BE(8) > BigInt(data.length)) throw new Error('Overlay formatı etibarsızdır.');
  const offset = Number(data.readBigUInt64BE(8));
  const length = data.readUInt32BE(16);
  if (offset + length > data.length || data.subarray(offset, offset + length).toString() !== `${track}-exam.qcow2` ||
      crypto.createHash('sha256').update(data).digest('hex') !== config.overlaySha256) {
    throw new Error('Overlay imzası uyğun deyil.');
  }
  return data;
}
async function verifyArchive(file) {
  if ((await fs.promises.stat(file)).size !== ARCHIVE_SIZE || await sha256File(file) !== ARCHIVE_SHA256) {
    throw new Error('CKS arxivinin SHA-256 yoxlaması uğursuz oldu.');
  }
}
async function ensurePatchedBase(base, onProgress, track = 'cks') {
  const config = BUNDLES[track];
  if (!config || path.basename(base).toLowerCase() !== `${track}-exam.qcow2`) {
    throw new Error('Orijinal imtahan diski tələb olunur.');
  }
  const stat = await fs.promises.stat(base);
  if (stat.size !== config.size) throw new Error('Əsas diskin ölçüsü uyğun deyil.');
  const target = path.join(path.dirname(base), bundleName(track));
  const stamp = target + '.json';
  let saved = null;
  try { saved = JSON.parse(await fs.promises.readFile(stamp, 'utf8')); } catch (_) {}
  if (!saved || saved.size !== stat.size || saved.mtimeMs !== stat.mtimeMs || saved.sha256 !== config.sha256) {
    if (typeof onProgress === 'function') onProgress({ status: 'unpacking', phase: 'verifying', message: 'İmtahan diski yoxlanılır...' });
    if (await sha256File(base) !== config.sha256) throw new Error('Əsas diskin SHA-256 imzası uyğun deyil.');
    await fs.promises.writeFile(stamp, JSON.stringify({ size: stat.size, mtimeMs: stat.mtimeMs, sha256: config.sha256 }));
  }
  const bundle = validateBundle(fs.readFileSync(assetPath(track)), track);
  try {
    if (await sha256File(target) === config.overlaySha256) return target;
    throw new Error('Mövcud overlay imzası uyğun deyil.');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const temp = target + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
  try {
    await fs.promises.writeFile(temp, bundle, { flag: 'wx' });
    await fs.promises.rename(temp, target);
  } finally {
    try { await fs.promises.unlink(temp); } catch (_) {}
  }
  return target;
}
module.exports = { ARCHIVE_URL, bundleName, assetPath, validateBundle, verifyArchive, ensurePatchedBase };
