const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { test } = require('node:test');
const pack = require('../cksPack');

for (const track of ['cks', 'cka']) test(`${track} overlay has the expected checksum and relative backing file`, () => {
  const data = fs.readFileSync(pack.assetPath(track));
  assert.equal(pack.validateBundle(data, track), data);
  const damaged = Buffer.from(data);
  damaged[damaged.length - 1] ^= 1;
  assert.throws(() => pack.validateBundle(damaged, track));
  assert.throws(() => pack.validateBundle(Buffer.alloc(20), track));
});

test('rejects an unrelated base or archive before creating an overlay', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cks-test-'));
  try {
    const file = path.join(dir, 'cks-exam.qcow2');
    fs.writeFileSync(file, 'invalid');
    await assert.rejects(pack.ensurePatchedBase(file), /ölçüsü/);
    await assert.rejects(pack.verifyArchive(file), /SHA-256/);
    assert.equal(fs.readdirSync(dir).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
