const os = require('os');
const net = require('net');

function selectQemuAcceleration({
  platform = process.platform,
  release = os.release(),
  cpuModel = os.cpus()[0]?.model || ''
} = {}) {
  const build = Number(String(release).split('.')[2]);
  if (platform === 'win32' && /\b(?:AMD|Ryzen|EPYC)\b/i.test(cpuModel)) {
    return { mode: 'whpx', cpu: 'host', retryGuestBoot: true, fallbackCpu: build < 26300 ? 'Nehalem' : '',
      bootDeadlineMs: build >= 26300 ? 150000 : 0,
      reason: 'AMD WHPX native CPU profile on Windows build ' + build };
  }
  return { mode: 'whpx', cpu: 'Nehalem', retryGuestBoot: false, bootDeadlineMs: 0, reason: '' };
}

function guestBootFault(serialText) {
  if (/Kernel panic\s*-\s*not syncing/i.test(serialText)) return 'Linux kernel panic';
  if (/divide error:[\s\S]{0,4096}amd_cpuid4/i.test(serialText)) return 'AMD CPUID cache topology error';
  return '';
}

function bootFallbackReason(plan, child, now = Date.now()) {
  if (!plan || plan.ready || plan.attempted || !plan.profile.retryGuestBoot) return '';
  if (child?.bootFault) return child.bootFault;
  if (!child || child.exitCode != null || child.signalCode != null) return 'WHPX stopped before guest readiness';
  if (!plan.guestAlive && !child.guestBootReached && plan.profile.bootDeadlineMs > 0 &&
      now - plan.startedAt >= plan.profile.bootDeadlineMs &&
      now - (child.lastSerialAt || plan.startedAt) >= 45000) {
    return 'WHPX guest boot stalled';
  }
  return '';
}

function availableLoopbackPort(port) {
  return new Promise(resolve => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
      probe.close(() => resolve(true));
    });
  });
}

async function qemuForwarding(onSkip = () => {}) {
  const required = [[2222,22], [5055,5055], [5056,5056], [8088,80], [9095,9095], [6080,6080], [6081,6081]];
  const optional = [[18080,8080], [13000,3000], [18000,8000]];
  const available = await Promise.all(optional.map(async pair => {
    if (await availableLoopbackPort(pair[0])) return pair;
    onSkip(pair[0]);
    return null;
  }));
  return ['user,id=net0', ...required.concat(available.filter(Boolean))
    .map(([host, guest]) => `hostfwd=tcp:127.0.0.1:${host}-:${guest}`)].join(',');
}

module.exports = { selectQemuAcceleration, guestBootFault, bootFallbackReason, qemuForwarding, availableLoopbackPort };
