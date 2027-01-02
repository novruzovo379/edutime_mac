// Which cards the program shows with the settings of the demo and of the main program.
const { spawn, execSync } = require('child_process'); const { Page, sleep, log } = require('../wintest.js'); const [exe, want] = [process.argv[2], process.argv[3]]; let bad = 0;
const check = (n, ok, more = '') => { if (!ok) bad++; log(ok ? 'OK  ' : 'BAD ', want, n, more); };
(async () => {
  const child = spawn(exe, ['--remote-debugging-port=9222', '--no-sandbox'], { stdio: 'ignore' }); let page = await Page.open(9222); await sleep(9000); page = await Page.open(9222); log(want, 'first page', await page.js('location.origin'));
  await page.js("window.eduTimeAPI.openLauncher({directLauncher:true,mode:'manager'})").catch((e) => log(e.message)); await sleep(6000); page = await Page.open(9222);
  const c = await page.js('window.eduTimeAPI.getDesktopConfig()'); check('settings', c.channel === want, `${c.version} ${c.channel} ${c.defaultSiteUrl}`);
  const t = await page.js("document.getElementById('packsGrid').innerText"); const has = (r) => r.test(t); check('usual cards', has(/RHCSA/) && has(/Docker/)); const all = [/CKS dərsləri/, /Ansible/, /Terraform/, /Istio/].map(has); check(want === 'prod' ? 'course cards hidden' : 'course cards shown', all.every((x) => x === (want === 'demo')), JSON.stringify(all));
  console.log(want, bad ? 'PROBLEMS' : 'ALL OK'); try { execSync(`taskkill /F /T /PID ${child.pid}`, { stdio: 'ignore' }); } catch (_) {} await sleep(3000); process.exit(0);
})().catch((e) => { console.log(want, 'FAILED', e.message); process.exit(0); });
