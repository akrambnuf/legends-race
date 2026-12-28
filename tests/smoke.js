// UI/state smoke test in real Chrome with a FAKE Three.js (no 3D is rendered or verified).
const fs = require('fs'), path = require('path'), http = require('http');
const { chromium } = require('playwright');
const web = path.join(__dirname, '../web');
const src = fs.readdirSync(web).filter(f => f.endsWith('.js')).map(f => fs.readFileSync(web + '/' + f, 'utf8')).join('\n');
const names = [...new Set([...src.matchAll(/THREE\.(\w+)/g)].map(m => m[1]))];
const stub = `function U(){const s={};const f=function(){};const p=new Proxy(f,{
 get(_,k){if(k in s)return s[k];if(k===Symbol.toPrimitive)return()=>0;if(k==='then'||typeof k==='symbol')return undefined;
  if(k==='clone')return()=>{const c=U();c.userData=s.userData;return c};if(k==='traverse')return()=>{};return s[k]=U()},
 set(_,k,v){s[k]=v;return true},construct(){return U()},apply(){return U()}});return p}\n`;
const addon = n => stub + `export const ${n}=U();`;
const server = http.createServer((q, r) => {
  const u = q.url.split('?')[0]; let body, type = 'text/javascript';
  if (u.endsWith('three.module.js')) body = stub + names.map(n => `export const ${n}=U();`).join('\n');
  else if (u.includes('/vendor/jsm/')) body = addon(path.basename(u, '.js'));
  else { const f = web + (u === '/' ? '/index.html' : u); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    body = fs.readFileSync(f); type = f.endsWith('.css') ? 'text/css' : f.endsWith('.js') ? type : 'text/html'; }
  r.writeHead(200, { 'content-type': type + ';charset=utf-8' }); r.end(body);
});
server.listen(0, async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
  const errors = [];
  for (const [w, h] of [[844, 390], [390, 844]]) {
    const p = await b.newPage({ viewport: { width: w, height: h }, hasTouch: true });
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', m => m.type() === 'error' && errors.push(m.text()));
    p.on('response', x => x.status() >= 400 && !x.url().endsWith('favicon.ico') && errors.push(x.status() + ' ' + x.url()));
    await p.goto('http://localhost:' + server.address().port + '/');
    await p.evaluate(() => localStorage.setItem('legends3d', '{"coins":5000}')); await p.reload();
    await p.screenshot({ path: `/tmp/menu-${w}.png` });
    for (const t of ['اقتصادي', 'فائق', 'متوازن', 'مدينة النيون', 'البوابة الفضائية', 'الصحراء الذهبية']) await p.getByText(t).click();
    await p.click('#toGarage'); await p.getByText('صقر الصحراء').click(); await p.click('#buy'); await p.click('.swatch >> nth=3');
    await p.screenshot({ path: `/tmp/garage-${w}.png` });
    await p.click('#garage .home'); await p.click('#play');
    await p.keyboard.down('Space'); await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(700); await p.keyboard.up('Space');
    await p.keyboard.down('ArrowDown'); await p.waitForTimeout(200); await p.keyboard.up('ArrowDown');
    await p.screenshot({ path: `/tmp/race-${w}.png` });
    await p.click('#pauseBtn'); await p.click('#resume'); await p.click('.top .fs'); await p.keyboard.press('Escape');
    await p.click('#paused .home');
    await p.click('#play'); await p.waitForSelector('#over:not(.hidden)', { timeout: 30000 }).then(() => console.log('crash screen reached')).catch(() => console.log('no crash in 30s'));
    console.log(w, await p.evaluate(() => localStorage.getItem('legends3d')));
    await p.close();
  }
  console.log('errors:', errors.length ? errors : 'none');
  await b.close(); server.close();
});
