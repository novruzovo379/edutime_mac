// A file is replaced only if it is the known earlier one, and nothing of the new file is readable without it
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { applyRhcsaChecks, seal, nameOf } = require('../rhcsaChecks');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'checks-'));
const app = path.join(dir, 'app');
fs.mkdirSync(path.join(app, 'a'), { recursive: true });
const src = path.join(dir, 'list.json');
fs.writeFileSync(src, JSON.stringify([
  { dest: 'a/one.sh', boxes: { [nameOf('old\nline\n')]: seal('old\nline\n', Buffer.from('new one\n')) } },
  { dest: 'a/two.sh', boxes: { [nameOf('old two\n')]: seal('old two\n', Buffer.from('new two\n')) } },
  { dest: 'a/none.sh', boxes: {} }
]));
fs.writeFileSync(path.join(app, 'a', 'one.sh'), 'old\r\nline\r\n');
fs.writeFileSync(path.join(app, 'a', 'two.sh'), 'a newer pack\n');
assert.equal(applyRhcsaChecks(app, src), 1);
assert.equal(fs.readFileSync(path.join(app, 'a', 'one.sh'), 'utf8'), 'new one\n');
assert.equal(fs.readFileSync(path.join(app, 'a', 'two.sh'), 'utf8'), 'a newer pack\n');
assert.equal(applyRhcsaChecks(app, src), 0);
fs.rmSync(dir, { recursive: true });

const list = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'rhcsa-checks.json'), 'utf8'));
assert.equal(list.length, 8);
for (const { dest, boxes } of list) {
  assert.ok(Object.keys(boxes).length >= 1, dest);
  for (const box of Object.values(boxes)) assert.ok(!/echo|grep/.test(Buffer.from(box, 'base64').toString('latin1')), dest);
}
console.log('RHCSA yoxlama testləri keçdi');
