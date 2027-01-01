// ckaview.js <out dir> <width> <height> <tag> : the exam page like a student sees it, help window closed; the desktop must fill its place
const pp = require('puppeteer-core'); const [O, w, h, tag] = process.argv.slice(2); const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
(async () => {
  const b = await pp.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', `--window-size=${w},${h}`], defaultViewport: { width: +w, height: +h } });
  const p = await b.newPage(); await p.goto('http://127.0.0.1:8088/', { waitUntil: 'load', timeout: 60000 }).catch((e) => console.log(e.message)); await sleep(8);
  await p.evaluate(() => { const x = [...document.querySelectorAll('button')].find((y) => /got it/i.test(y.textContent)); if (x) x.click(); }); await sleep(6); await p.screenshot({ path: `${O}/${tag}.png` });
  const r = await p.evaluate(() => { const q = document.querySelector('.question-panel').getBoundingClientRect(); const c = [...document.querySelectorAll('canvas')].map((e) => { const x = e.getBoundingClientRect(); return { left: x.left, top: x.top, w: x.width, h: x.height, pw: e.width, ph: e.height }; }).sort((a, z) => z.w * z.h - a.w * a.h)[0]; return { top: q.top, left: q.right, W: innerWidth, H: innerHeight, c }; });
  const c = r.c || {}; const above = c.top - r.top, below = r.H - (c.top + c.h), right = r.W - (c.left + c.w); const ok = r.c && above < 4 && below < 4 && right < 4;
  console.log(`${ok ? 'OK ' : 'BAD'} desktop fills its place at ${w}x${h}: empty above ${Math.round(above)}, below ${Math.round(below)}, right ${Math.round(right)} px; picture ${c.pw}x${c.ph}`); await b.close(); process.exit(ok ? 0 : 1);
})().catch((e) => { console.log('BAD', e.message); process.exit(1); });
