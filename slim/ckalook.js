// ckalook.js <out dir> <width> <height> <tag> : screenshots of the exam page
const pp = require('puppeteer-core'); const [O, w, h, tag] = process.argv.slice(2);
(async () => {
  const b = await pp.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', `--window-size=${w},${h}`], defaultViewport: { width: +w, height: +h } });
  const p = await b.newPage(); await p.goto('http://127.0.0.1:8088/', { waitUntil: 'load', timeout: 60000 }).catch((e) => console.log(e.message));
  await new Promise((r) => setTimeout(r, 6000)); await p.screenshot({ path: `${O}/${tag}-1.png` });
  console.log(tag, 'url', p.url(), 'buttons', await p.evaluate(() => [...document.querySelectorAll('button')].map((x) => x.textContent.trim()).slice(0, 25)));
  await p.evaluate(() => { const x = [...document.querySelectorAll('button')].find((y) => /start|begin|continue|resume|başla/i.test(y.textContent)); if (x) x.click(); });
  await new Promise((r) => setTimeout(r, 15000)); await p.screenshot({ path: `${O}/${tag}-2.png` });
  console.log(tag, 'after', p.url(), JSON.stringify(await p.evaluate(() => ({ frames: [...document.querySelectorAll('iframe')].map((f) => [f.src, JSON.stringify(f.getBoundingClientRect())]), boxes: [...document.body.querySelectorAll('header,main,aside,section,div')].slice(0, 60).map((e) => { const r = e.getBoundingClientRect(); return [e.tagName, (e.className || '').toString().slice(0, 40), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), getComputedStyle(e).backgroundColor]; }) }))));
  for (const f of p.frames()) if (/vnc/.test(f.url())) console.log(tag, 'vnc', f.url(), JSON.stringify(await f.evaluate(() => [...document.querySelectorAll('canvas,#noVNC_container,#noVNC_control_bar_anchor,body')].map((e) => { const r = e.getBoundingClientRect(); return [e.tagName, e.id, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), e.width || 0, e.height || 0, getComputedStyle(e).backgroundColor]; }))));
  await b.close();
})().catch((e) => { console.log('ERROR', e.message); process.exit(0); });
