const assert = require('node:assert/strict');
const { selectQemuAcceleration } = require('../qemuAcceleration');

assert.equal(selectQemuAcceleration({ platform: 'win32', release: '10.0.26300', cpuModel: 'AMD Ryzen 5 7640HS' }).mode, 'tcg');
assert.equal(selectQemuAcceleration({ platform: 'win32', release: '10.0.26100', cpuModel: 'AMD Ryzen 5 7640HS' }).mode, 'whpx');
assert.equal(selectQemuAcceleration({ platform: 'win32', release: '10.0.26300', cpuModel: 'Intel Core i7' }).mode, 'whpx');
assert.equal(selectQemuAcceleration({ platform: 'win32', release: '10.0.26300', cpuModel: 'AMD EPYC' }).mode, 'tcg');
console.log('QEMU acceleration compatibility checks passed');
