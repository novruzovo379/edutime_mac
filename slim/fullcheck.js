// The published program: a lesson page opens in full screen, the window comes back, the top bar stays, "back" does not open the lesson.
const SITE = process.env.CHECK_SITE || 'https://demo.edutime.az'; const OLD = SITE === 'https://edutime.az'; // the main site does not know setLabFullScreen yet
module.exports = async (page, check, sleep, mac) => {
  const js = (c) => page.js(c); const B = '/exam-tasks', G = B + '?group=rhcsa';
  const st = async () => JSON.parse(await js('JSON.stringify({w:outerWidth,h:outerHeight,iw:innerWidth,sw:screen.width,sh:screen.height,ih:innerHeight,n:!!document.getElementById("edutime-lab-buttons"),u:location.pathname+location.search})'));
  const full = (s) => s.iw >= s.sw && s.ih >= s.sh - (mac ? 40 : 1); const go = async (u) => { await js(`history.pushState({},'','${u}');1`); await sleep(3500); };
  await js(`location.href='${SITE}${B}';1`).catch(() => {}); await sleep(9000); await go(G); const before = await st(); check('before the lesson: a window', !full(before), JSON.stringify(before));
  await go(G + '&lab=rhcsa-1'); let s = await st(); check('the lesson is in full screen', full(s) && (mac || s.n), JSON.stringify(s));
  await go(G); s = await st(); check('the window is as before', !full(s) && s.w === before.w && s.h === before.h && !s.n, JSON.stringify(s));
  await js('history.back();1'); await sleep(2500); s = await st(); check('"back" does not open the lesson', !/lab=/.test(s.u), s.u); await go(B + '?group=sandbox');
  await js('window.eduTimeAPI.' + (OLD ? 'setExamChromeHidden' : 'setLabFullScreen') + '(true).then(()=>1)'); await sleep(3500); s = await st(); check('Random terminal is in full screen', full(s), JSON.stringify(s)); if (!OLD) await js('window.eduTimeAPI.setExamChromeHidden(false).then(()=>1)'); await sleep(2500); check('and stays so while the machine starts', full(await st()));
  await js('window.eduTimeAPI.' + (OLD ? 'setExamChromeHidden' : 'setLabFullScreen') + '(false).then(()=>1)'); await sleep(3500); s = await st(); check('closing it gives the window back', !full(s) && s.w === before.w && s.h === before.h, JSON.stringify(s));
  await js(`location.href='${SITE}${B}?group=cka';1`).catch(() => {}); await sleep(8000); const top = await js('new Promise((r)=>{scrollTo(0,500);setTimeout(()=>{const h=[...document.querySelectorAll(".app-header")].find((e)=>e.getBoundingClientRect().height>20);r(JSON.stringify({y:Math.round(scrollY),top:h?Math.round(h.getBoundingClientRect().top):null}))},600)})');
  check('the top bar stays while scrolling', JSON.parse(top).y > 100 && JSON.parse(top).top === 0, top);
};
// The same with a real lesson: its card is pressed, the machine starts, the lesson is left with its own button.
module.exports.lesson = async (page, check, sleep, log) => {
  const js = (c) => page.js(c); const u = () => js('location.pathname+location.search'); const size = () => js('outerWidth+"x"+outerHeight'); const full = () => js('innerWidth>=screen.width&&innerHeight>=screen.height-40'); const gap = () => js('getComputedStyle(document.documentElement).paddingLeft+" "+getComputedStyle(document.body).paddingLeft');
  await js(`location.href='${SITE}/exam-tasks';1`).catch(() => {}); await sleep(8000); await js("history.pushState({},'','/exam-tasks?group=rhcsa');dispatchEvent(new PopStateEvent('popstate',{state:{}}));1"); await sleep(3000); const before = await size();
  const press = (t) => js(`(()=>{const e=[...document.querySelectorAll('button,div,h3,h4,span')].filter((x)=>(x.innerText||'').trim().startsWith('${t}')).pop();if(e)e.click();return !!e})()`);
  check('the card of lesson 2 is pressed', await press('Dərs 2')); for (let i = 0; i < 60 && !/lab=/.test(await u()); i++) await sleep(1000); await sleep(4000); check('the lesson opens in full screen', /lab=rhcsa-2/.test(await u()) && await full(), `${await u()} gap ${await gap()} ${await size()} ${await js('innerWidth+"x"+innerHeight+" of "+screen.width+"x"+screen.height')}`);
  let h; for (let i = 0; i < 120; i++) { h = await fetch('http://127.0.0.1:5055/health', { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).catch(() => null); if (h && h.ok) break; await sleep(2000); } await sleep(6000); check('its machine answers and the window is still full', Boolean(h && h.ok) && await full());
  check('the exit button is pressed', await press('Dərsdən çıx')); await sleep(5000); check('the list is back in the earlier window', (await u()) === '/exam-tasks?group=rhcsa' && await size() === before, `${await u()} ${await size()} ${before}`);
  await js('history.back();1'); await sleep(2500); check('"back" goes to the sections', (await u()) === '/exam-tasks', await u()); log('lesson check done');
};
