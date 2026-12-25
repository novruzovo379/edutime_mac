// electron-builder afterPack: Mac app-ini "ad-hoc" imzalayır.
// Apple Developer imzası deyil, amma imza bütöv olur: macOS "zədələnib" əvəzinə "təsdiqlənməyib" yazır
// və istifadəçi System Settings > Privacy & Security > Open Anyway ilə aça bilir.
const path = require('path');
const { execFileSync } = require('child_process');

exports.default = async (context) => {
  if (context.electronPlatformName !== 'darwin') return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
};
