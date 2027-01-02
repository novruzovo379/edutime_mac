// The published demo program on Windows: downloads the disk by itself (the CKS one over an older disk), opens the exam from
// a clean state and measures the time the program writes to its own journal.
const { spawn, execSync } = require('child_process'); const fs = require('fs'); const path = require('path'); const os = require('os');
const { Page, sleep, log } = require('./wintest.js');
const [exe, exam, runs] = [process.argv[2], process.argv[3], Number(process.argv[4] || 1)]; const LIMIT = 900; let bad = 0;
const check = (name, ok, more = '') => { if (!ok) bad++; log(ok ? 'OK  ' : 'BAD ', name, more); };
const images = 'D:\\EduTime\\images'; const PROD = process.env.CHECK_SITE === 'https://edutime.az'; const dbg = path.join(os.tmpdir(), PROD ? 'edutime-debug.log' : 'edutime-demo-debug.log');
const journal = () => { try { return fs.readFileSync(dbg, 'utf8').split('\n'); } catch (_) { return []; } };
async function main() {
  try { fs.unlinkSync(dbg); } catch (_) {}
  const start = () => spawn(exe, ['--remote-debugging-port=9222', '--no-sandbox'], { stdio: 'ignore' });
  const child = start(); let page = await Page.open(9222); await sleep(8000);
  await page.js("window.eduTimeAPI.openLauncher({directLauncher:true,mode:'manager'})").catch((e) => log(e.message)); await sleep(5000); page = await Page.open(9222);
  log('version', (await page.js('window.eduTimeAPI.getDesktopConfig()')).version); const cfg = await page.js('window.eduTimeAPI.getDesktopConfig()'); check('the program belongs to', cfg.channel === (PROD ? 'prod' : 'demo'), cfg.defaultSiteUrl);
  const cards = await page.js("document.getElementById('packsGrid').innerText"); check(PROD ? 'the cards of the new courses are hidden' : 'the cards of the new courses are shown', /Ansible/.test(cards) === !PROD && /RHCSA/.test(cards)); const rt = await page.js('window.eduTimeAPI.ensureRuntime()'); check('runtime', rt.ready);
  const packs = async () => { const l = await page.js('window.eduTimeAPI.listExamPacks()'); return (Array.isArray(l) ? l : l.packs || []).find((p) => p.id === exam); };
  if (exam === 'cks-exam') { // a computer with the previous disk and its add-on
    const f = path.join(images, 'cks-exam.qcow2'); fs.closeSync(fs.openSync(f, 'w')); fs.truncateSync(f, 19322109952); fs.writeFileSync(path.join(images, 'cks-exam-bundled-tools3.qcow2'), 'old');
    for (const size of [19322109952, 19500171264, 19424739328]) { fs.truncateSync(f, size); const o = await packs(); check(`the earlier disk of ${size} bytes is recognised as old and stays usable`, o.updateAvailable === true && o.installed === true); }
  }
  if (exam === 'cka-exam') { // the same for CKA: the previous disk with its network add-on
    const f = path.join(images, 'cka-exam.qcow2'); fs.closeSync(fs.openSync(f, 'w')); fs.truncateSync(f, 23570350080); fs.writeFileSync(path.join(images, 'cka-exam-bundled-net1.qcow2'), 'old');
    const o = await packs(); check('the previous CKA disk is recognised as old and stays usable', o.updateAvailable === true && o.installed === true);
  }
  if (exam === 'exam-tasks-rhcsa') { await require('./fullcheck.js')(page, check, sleep, false); await page.js("window.eduTimeAPI.openLauncher({directLauncher:true,mode:'manager'})").catch((e) => log(e.message)); await sleep(5000); page = await Page.open(9222); }
  const url = await page.js(`PACKS.find(p=>p.id==='${exam}').url`); const t = Date.now();
  await page.js(`window.__p=[];window.eduTimeAPI.onDownloadProgress(s=>window.__p.push(s));window.eduTimeAPI.startLabDownload({examId:'${exam}',url:'${url}',threads:12})`);
  for (;;) { await sleep(5000); const s = await page.js('window.__p[window.__p.length-1]||{}'); if (s.status === 'completed' && s.phase === 'installed') break; if (s.status === 'error') throw new Error('download: ' + s.error); if (Date.now() - t > 2400e3) throw new Error('download too long ' + JSON.stringify(s).slice(0, 300)); }
  const p = await packs(); log(`downloaded and unpacked in ${Math.round((Date.now() - t) / 1000)}s`); check('disk installed', p.installed && !p.updateAvailable, String(fs.readdirSync(images)));
  if (/^ck[as]-exam$/.test(exam)) check('the old add-on is gone', !fs.readdirSync(images).some((n) => /bundled/.test(n)));
  const secs = [], course = /^exam-tasks-(terraform|ansible|istio|ckslab)$/.exec(exam);
  const ports = /^exam-tasks/.test(exam) ? '[5055]' : '[5055,8088]';
  // a lesson is opened, its first task is refused before anything is done
  const lesson = async () => {
    const post = async (w, b) => (await fetch('http://127.0.0.1:5055/tasks/' + w, { method: 'POST', body: JSON.stringify({ ...b, token: 'student', lessonId: course[1] + '-1' }), signal: AbortSignal.timeout(600e3) })).json();
    const t1 = Date.now(), c = { terraform: 'terraform version && aws sts get-caller-identity', ansible: 'ansible --version | head -1', istio: 'kubectl get nodes && istioctl version', ckslab: 'kubectl get nodes' }[course[1]];
    const o = await post('exec', { command: c }); check('lesson 1 opens and its programs answer', o.exitCode === 0, `${Math.round((Date.now() - t1) / 1000)}s ${String(o.output || '').slice(-400)}`);
    const v = await post('verify', { stepId: 1, target: 'false' }); check('a task that is not done is refused', v.passed === false);
  };
  for (let n = 1; n <= runs; n++) {
    const t0 = Date.now(); const r = await page.js(`window.eduTimeAPI.startLocalLabExam({examId:'${exam}',practiceMode:true})`); if (!r.success) throw new Error(r.error);
    let q, second = false; for (;;) {
      q = await page.js(`window.eduTimeAPI.checkLabWebReady({ports:${ports},examId:'${exam}'})`); const s = (Date.now() - t0) / 1000;
      if (!second && s > 15) { second = true; const a = await page.js('window.__mark=(window.__mark||0)+1'); const two = start(); await sleep(6000); const b = await page.js('window.__mark').catch(() => 0); check('the icon is pressed again: the page stays as it is', a === b, `second program ended: ${two.exitCode !== null}`); }
      if (q.ready || q.crashed || s > LIMIT) break; await sleep(1200); }
    const s = Math.round((Date.now() - t0) / 1000); secs.push(q.ready ? s : '>' + s); check(`open ${n}`, q.ready, `${s}s accel=${q.accel}`);
    if (q.ready && course) await lesson();
    if (q.ready) for (const u of /^exam-tasks/.test(exam) ? ['5055/health'] : ['8088/', '5055/status']) try { log('  ', u, (await fetch('http://127.0.0.1:' + u)).status); } catch (e) { log('  ', u, e.message); }
    await page.js('window.eduTimeAPI.stopLocalLabExam({wipeFiles:true})'); await sleep(6000);
  }
  if (exam === 'exam-tasks-rhcsa') await require('./fullcheck.js').lesson(page, check, sleep, log);
  log(exam, 'SECONDS', secs.join(' ')); console.log(journal().filter((l) => /exam ready|second-instance|accel=|stopped before|wait limit|\[Full\]/.test(l)).map((l) => l.slice(0, 420)).join('\n'));
  console.log(bad ? `PROBLEMS ${bad}` : 'ALL OK'); try { execSync(`taskkill /F /T /PID ${child.pid}`, { stdio: 'ignore' }); } catch (_) {} process.exit(bad ? 1 : 0);
}
main().catch((e) => { console.log('FAILED', e.message); console.log(journal().slice(-25).join('\n').slice(-4000)); process.exit(1); });
