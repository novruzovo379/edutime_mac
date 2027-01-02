// The published demo app on a real Mac: starts, shows its page and launcher, downloads one practice machine and opens it.
const { spawn, execFileSync } = require('child_process'); const fs = require('fs'); const path = require('path'); const os = require('os');
const { Page, sleep, log } = require('./wintest.js');
const [exe, want] = [process.argv[2], process.argv[3]]; process.env.CHECK_SITE = fs.readFileSync(path.join(__dirname, 'mactry.run'), 'utf8').trim().split(' ')[2] || ''; let bad = 0; const LIMIT = 1200;
const check = (name, ok, more = '') => { if (!ok) bad++; log(ok ? 'OK  ' : 'BAD ', name, more); };
const shot = async (page, name) => { try { const r = await page.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(name, Buffer.from((r.result || r).data, 'base64')); } catch (e) { log('no picture', name, e.message); } };
let n = 0; const screen = (name) => { try { execFileSync('/usr/sbin/screencapture', ['-x', `screen-${++n}-${name}.png`], { timeout: 20000 }); } catch (e) { log('no screen picture', e.message.slice(0, 120)); } };
const soon = (p, what, ms = 60000) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(`${what}: no answer in ${ms / 1000}s`)), ms); })]).finally(() => clearTimeout(t)); };
const look = (what, c, a) => { try { log(what, execFileSync(c, a, { encoding: 'utf8', timeout: 20000 }).trim().split('\n').slice(-12).map((l) => l.slice(0, 200)).join(' | ')); } catch (e) { log(what, e.message.slice(0, 200)); } };
const find = () => [os.tmpdir(), '/tmp', path.join(os.homedir(), 'Library/Logs')].flatMap((d) => { try { return fs.readdirSync(d).filter((n) => /edutime.*\.log$/i.test(n)).map((n) => path.join(d, n)); } catch (_) { return []; } });
const journal = () => [...new Set(find())].map((f) => `== ${path.basename(f)}\n` + fs.readFileSync(f, 'utf8').split('\n').filter((l) => !/token|cookie/i.test(l)).slice(-40).map((l) => l.slice(0, 260)).join('\n')).join('\n');
async function exam1(page, id) {
  const pack = async () => { const l = await page.js('window.eduTimeAPI.listExamPacks()'); return (Array.isArray(l) ? l : l.packs || []).find((p) => p.id === id) || {}; };
  const p = await pack(); log(id, p.url, p.latestImageVersion, p.sizeLabel); let t = Date.now(); look('free disk', 'df', ['-h', os.homedir()]);
  await page.js(`window.__p=[];window.eduTimeAPI.startLabDownload({examId:'${id}',url:'${p.url}',threads:12})`);
  for (;;) { await sleep(5000); const s = await page.js('window.__p[window.__p.length-1]||{}'); if (s.status === 'completed' && s.phase === 'installed') break; if (s.status === 'error') throw new Error('download: ' + s.error); if (Date.now() - t > 1200e3) throw new Error('download takes too long: ' + JSON.stringify(s)); }
  const q = await pack(); check(`${id} downloaded and unpacked`, q.installed && !q.updateRequired, `${Math.round((Date.now() - t) / 1000)}s ${q.installedSizeGB} GB version ${q.latestImageVersion}`);
  t = Date.now(); const r = await Promise.race([page.js(`window.eduTimeAPI.startLocalLabExam({examId:'${id}'})`), sleep(240e3).then(() => ({ success: false, error: 'no answer' }))]); check(`${id} machine started`, r.success, r.error || ''); let w = {};
  while (r.success) { w = await page.js(`window.eduTimeAPI.checkLabWebReady({ports:[5055],examId:'${id}'})`); if (w.ready || w.crashed || (Date.now() - t) / 1000 > LIMIT) break; await sleep(3000); }
  if (r.success) check(`${id} ready`, w.ready, `${Math.round((Date.now() - t) / 1000)}s accel=${w.accel} ${w.error || ''}`);
  await page.js('window.eduTimeAPI.stopLocalLabExam({wipeFiles:true})').catch(() => {}); await sleep(5000); await page.js(`window.eduTimeAPI.deleteExamPack('${id}')`).catch((e) => log(e.message));
}
async function main() {
  const child = spawn(exe, ['--remote-debugging-port=9222'], { stdio: ['ignore', fs.openSync('app.txt', 'w'), fs.openSync('app.txt', 'a')] }); let gone = null; child.on('exit', (c, s) => { gone = `${c}/${s}`; });
  let page; await sleep(20000); page = await Page.open(9222); /* the first seconds show a splash window that closes again */ check('the app stays open', gone === null, String(gone)); screen('start'); look('processes', '/bin/sh', ['-c', 'ps -axo pid,stat,pcpu,args | grep -i edutime | grep -v grep | cut -c1-150']);
  look('pages', '/usr/bin/curl', ['-s', '-m', '10', 'http://127.0.0.1:9222/json']);
  log('site page:', await soon(page.js('location.href + " | " + document.title'), 'site page')); await soon(shot(page, 'site.png'), 'site picture').catch((e) => log(e.message));
  await soon(require('./fullcheck.js')(page, check, sleep, true), 'full screen check', 120000).catch((e) => check('full screen check', false, e.message));
  await soon(page.js("window.eduTimeAPI.openLauncher({directLauncher:true,mode:'manager'}).then(()=>1)"), 'open the launcher', 30000).catch((e) => log(e.message)); await sleep(6000); page = await Page.open(9222);
  const cfg = await soon(page.js('window.eduTimeAPI.getDesktopConfig()'), 'version'); check('version', cfg.version === want, `${cfg.version} ${cfg.channel || ''}`); await soon(shot(page, 'launcher.png'), 'launcher picture').catch((e) => log(e.message)); screen('launcher');
  const l = await page.js('window.eduTimeAPI.listExamPacks()'); const packs = Array.isArray(l) ? l : l.packs || []; check('exam list', packs.length > 5, packs.map((p) => p.id).join(' '));
  check('waiting code is there', await page.js('typeof bootRunId === "number" && typeof closeLauncherDialog === "function"'));
  const t0 = Date.now(); const rt = await page.js('window.eduTimeAPI.ensureRuntime()'); check('runtime', rt.ready, `${Math.round((Date.now() - t0) / 1000)}s ${rt.error || ''}`);
  const exam = 'exam-tasks-rhcsa'; const url = await page.js(`PACKS.find(p=>p.id==='${exam}')?.url||''`); const t = Date.now();
  await page.js(`window.__p=[];window.eduTimeAPI.onDownloadProgress(s=>window.__p.push(s));window.eduTimeAPI.startLabDownload({examId:'${exam}',url:'${url}',threads:12})`);
  for (;;) { await sleep(4000); const s = await page.js('window.__p[window.__p.length-1]||{}'); if (s.status === 'completed' && s.phase === 'installed') break; if (s.status === 'error') throw new Error('download: ' + s.error); if (Date.now() - t > 900e3) throw new Error('download takes too long: ' + JSON.stringify(s)); }
  check('practice machine downloaded and unpacked', true, `${Math.round((Date.now() - t) / 1000)}s`);
  const t1 = Date.now(); const r = await Promise.race([page.js(`window.eduTimeAPI.startLocalLabExam({examId:'${exam}',practiceMode:true})`), sleep(240e3).then(() => ({ success: false, error: 'no answer, a question window of the app may be open' }))]);
  check('practice machine started', r.success, r.error || ''); let q = {};
  while (r.success) { q = await page.js(`window.eduTimeAPI.checkLabWebReady({ports:[5055],examId:'${exam}'})`); if (q.ready || q.crashed || (Date.now() - t1) / 1000 > LIMIT) break; await sleep(2000); }
  if (r.success) check('practice machine ready', q.ready, `${Math.round((Date.now() - t1) / 1000)}s accel=${q.accel} ${q.error || ''}`);
  await page.js('window.eduTimeAPI.noteLabWaitLimit()').then(() => check('journal note', true)).catch((e) => check('journal note', false, e.message));
  await page.js('window.eduTimeAPI.stopLocalLabExam({wipeFiles:true})').catch(() => {}); await sleep(4000); check('the app is still open after the lab', gone === null, String(gone));
  // the exam disks named in mactry.run ("version time site disk,disk"): one after the other, each is deleted again because the runner has little room
  for (const id of (fs.readFileSync(path.join(__dirname, 'mactry.run'), 'utf8').trim().split(' ')[3] || '').split(',').filter(Boolean)) await exam1(page, id).catch((e) => check(id, false, e.message));
  await soon(require('./fullcheck.js').lesson(page, check, sleep, log), 'lesson check', 420000).catch((e) => check('lesson check', false, e.message));
  console.log(journal()); console.log(bad ? `PROBLEMS ${bad}` : 'ALL OK'); child.kill(); process.exit(bad ? 1 : 0);
}
main().catch((e) => { console.log('FAILED', e.message); screen('failed'); try { console.log(fs.readFileSync('app.txt', 'utf8').split('\n').slice(-25).map((l) => l.slice(0, 220)).join('\n')); } catch (_) {} console.log(journal().slice(-5000)); process.exit(1); });
