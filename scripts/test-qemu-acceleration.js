const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const net = require('node:net');
const { selectQemuAcceleration, guestBootFault, bootFallbackReason, availableLoopbackPort, qemuForwarding } = require('../qemuAcceleration');
const launcher = require('../labLauncher');

const amd = selectQemuAcceleration({ platform: 'win32', release: '10.0.26300', cpuModel: 'AMD Ryzen 5 7640HS' });
assert.equal(amd.mode, 'whpx');
assert.equal(amd.cpu, 'host');
assert.equal(amd.bootDeadlineMs, 150000);
assert.equal(selectQemuAcceleration({ platform: 'win32', release: '10.0.26100', cpuModel: 'AMD Ryzen 7 3750H' }).cpu, 'host');
assert.equal(selectQemuAcceleration({ platform: 'win32', release: '10.0.26300', cpuModel: 'Intel Core i7' }).cpu, 'Nehalem');
assert.equal(guestBootFault('divide error: 0000\nRIP: 0010:amd_cpuid4+0x197/0x2e0'), 'AMD CPUID cache topology error');
assert.equal(guestBootFault('Kernel panic - not syncing: fatal exception'), 'Linux kernel panic');
assert.equal(guestBootFault('Starting Docker Application Container Engine'), '');
const plan = { profile: amd, startedAt: 0, guestAlive: false, ready: false, attempted: false };
const child = { exitCode: null, signalCode: null, lastSerialAt: 0 };
assert.equal(bootFallbackReason(plan, child, 160000), 'WHPX guest boot stalled');
assert.equal(bootFallbackReason({ ...plan, guestAlive: true }, child, 160000), '');
assert.equal(bootFallbackReason(plan, { ...child, guestBootReached: true }, 160000), '');
assert.equal(bootFallbackReason({ ...plan, ready: true }, { ...child, bootFault: 'fatal' }, 160000), '');

(async () => {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  assert.equal(await availableLoopbackPort(port), false);
  await new Promise(resolve => server.close(resolve));
  assert.equal(await availableLoopbackPort(port), true);
  const forwarding = await qemuForwarding();
  assert.ok(forwarding.includes('hostfwd=tcp:127.0.0.1:5055-:5055'));
  const old = new EventEmitter();
  Object.assign(old, child, { bootFault: 'AMD CPUID cache topology error' });
  old.kill = () => { old.signalCode = 'SIGKILL'; setImmediate(() => old.emit('exit')); };
  const replacement = new EventEmitter();
  let spawns = 0;
  launcher.vmProcess = old;
  launcher.lastAccel = 'whpx';
  launcher._qemuBootPlan = { ...plan, qemuPath: 'qemu', bootDiskPath: 'test.qcow2', ramMb: 3072, cpus: 2, extraDisks: [] };
  launcher._spawnQemu = async (...args) => { spawns++; assert.equal(args[4], 'tcg'); return replacement; };
  const results = await Promise.all([launcher._recoverBootIfNeeded(), launcher._recoverBootIfNeeded()]);
  assert.deepEqual(results, [true, true]);
  assert.equal(spawns, 1);
  assert.equal(launcher.vmProcess, replacement);
  assert.equal(launcher.lastAccel, 'tcg');
  let concurrent = 0;
  launcher._prepareAndStartLab = async options => {
    concurrent++;
    assert.equal(concurrent, 1);
    await new Promise(resolve => setImmediate(resolve));
    concurrent--;
    return options.examId;
  };
  assert.deepEqual(await Promise.all([
    launcher.prepareAndStartLab({ examId: 'cka-exam' }),
    launcher.prepareAndStartLab({ examId: 'cks-exam' })
  ]), ['cka-exam', 'cks-exam']);
  console.log('QEMU native WHPX and single-retry fallback checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
