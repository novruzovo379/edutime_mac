const os = require('os');

function selectQemuAcceleration({
  platform = process.platform,
  release = os.release(),
  cpuModel = os.cpus()[0]?.model || ''
} = {}) {
  // On Windows Insider build 26300, AMD WHPX can expose cache topology
  // that crashes the Ubuntu 5.15 guest in amd_cpuid4 before boot.
  const build = Number(String(release).split('.')[2]);
  if (platform === 'win32' && build >= 26300 && /\b(?:AMD|Ryzen|EPYC)\b/i.test(cpuModel)) {
    return { mode: 'tcg', reason: 'AMD WHPX compatibility on Windows build ' + build };
  }
  return { mode: 'whpx', reason: '' };
}

module.exports = { selectQemuAcceleration };
