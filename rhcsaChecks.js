// Corrected RHCSA answer checks. The lab packs already installed on students' computers carry checks that
// accept wrong answers; these files replace them in place, without downloading the pack again.
// This repository is public, so the new files are encrypted. The key of each one is made from the earlier file that it
// replaces: only a computer that already has the pack can open it, and a newer pack is never downgraded.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SRC = path.join(__dirname, 'assets', 'rhcsa-checks.json');

const textOf = (buf) => buf.toString('utf8').replace(/\r\n/g, '\n');
const nameOf = (text) => crypto.createHash('sha256').update(text).digest('hex');
const keyOf = (text) => crypto.createHash('sha256').update(`edutime-checks|${text}`).digest();

function seal(oldText, data) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyOf(oldText), iv);
  const body = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

function open(oldText, box) {
  const raw = Buffer.from(box, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', keyOf(oldText), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
}

function applyRhcsaChecks(appDir, src = SRC) {
  const list = JSON.parse(fs.readFileSync(src, 'utf8'));
  let replaced = 0;
  for (const { dest, boxes } of list) {
    const target = path.join(appDir, ...dest.split('/'));
    try {
      if (!fs.existsSync(target)) continue;
      const oldText = textOf(fs.readFileSync(target));
      const box = boxes[nameOf(oldText)];
      if (!box) continue;
      const tmp = `${target}.edutime-new`;
      fs.writeFileSync(tmp, open(oldText, box));
      fs.renameSync(tmp, target);
      replaced++;
    } catch (e) {
      console.warn(`[rhcsaChecks] ${dest}:`, e?.message || e);
    }
  }
  return replaced;
}

module.exports = { applyRhcsaChecks, seal, nameOf, textOf };
