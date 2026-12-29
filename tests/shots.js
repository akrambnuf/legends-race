// Renders the real game (real Three.js) and saves screenshots plus any errors to shots/.
const fs = require('fs'), path = require('path'), http = require('http');
const { chromium } = require('playwright');
const web = path.join(__dirname, '../web'), out = path.join(__dirname, '../shots');
fs.mkdirSync(out, { recursive: true });
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.glb': 'model/gltf-binary', '.png': 'image/png', '.md': 'text/plain', '.txt': 'text/plain' };
const server = http.createServer((q, r) => {
  const u = q.url.split('?')[0], f = path.join(web, u === '/' ? 'index.html' : u);
  if (!fs.existsSync(f)) { r.writeHead(u === '/favicon.ico' ? 204 : 404); return r.end(); }
  r.writeHead(200, { 'content-type': types[path.extname(f)] + ';charset=utf-8' });
  r.end(fs.readFileSync(f));
});
server.listen(0, async () => {
  const log = [];
  const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const [world, quality] of [['desert', 'mid'], ['neon', 'mid'], ['space', 'high'], ['neon', 'low'], ['sunset', 'mid']]) {
    const tag = world + '-' + quality;
    const p = await b.newPage({ viewport: { width: 844, height: 390 } });
    p.on('pageerror', e => log.push(tag + ' ERROR ' + e.message));
    p.on('console', m => ['error', 'warning'].includes(m.type()) && log.push(tag + ' ' + m.type() + ' ' + m.text().slice(0, 600)));
    p.on('response', x => x.status() >= 400 && log.push(tag + ' HTTP ' + x.status() + ' ' + x.url()));
    try {
      await p.goto('http://localhost:' + server.address().port + '/');
      await p.evaluate(s => localStorage.setItem('legends3d', s), JSON.stringify({ world, quality }));
      await p.reload();
      await p.waitForTimeout(6000);
      await p.screenshot({ path: `${out}/${tag}-menu.png`, timeout: 90000 });
      await p.click('#play', { timeout: 90000 });
      await p.waitForTimeout(2500);
      await p.screenshot({ path: `${out}/${tag}-race.png`, timeout: 90000 });
      await p.keyboard.down('Space'); await p.waitForTimeout(1500);
      await p.screenshot({ path: `${out}/${tag}-nitro.png`, timeout: 90000 });
    } catch (e) { log.push(tag + ' FAILED ' + e.message.slice(0, 300)); }
    await p.close();
  }
  {
    const p = await b.newPage({ viewport: { width: 844, height: 390 } });
    p.on('pageerror', e => log.push('garage ERROR ' + e.message));
    await p.goto('http://localhost:' + server.address().port + '/');
    await p.evaluate(() => localStorage.setItem('legends3d', '{"coins":40000,"world":"sunset"}'));
    await p.reload(); await p.waitForTimeout(5000);
    await p.click('#toGarage', { timeout: 90000 });
    for (const [i, name] of ['البرق الأزرق', 'الشهاب'].entries()) {
      await p.getByText(name).click({ timeout: 90000 }); await p.click('#buy', { timeout: 90000 }); await p.waitForTimeout(1500);
      await p.screenshot({ path: `${out}/car-${i + 5}.png`, timeout: 90000 });
    }
    await p.close();
  }
  {
    const p = await b.newPage({ viewport: { width: 700, height: 420 } });
    await p.goto('http://localhost:' + server.address().port + '/');
    await p.evaluate(() => localStorage.setItem('legends3d', '{"owned":[0,7],"car":7,"world":"desert","quality":"high"}'));
    await p.reload(); await p.addStyleTag({ content: '.screen{display:none!important}' });
    for (let i = 0; i < 4; i++) { await p.waitForTimeout(3500); await p.screenshot({ path: `${out}/hero-${i}.png`, timeout: 90000 }); }
    await p.close();
  }
  {
    // Forced drift: the real-model car brakes at moderate speed, then steers hard so the tyres let go.
    // Rendered at 2x so the tyres and tyre marks can be checked by eye.
    const p = await b.newPage({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2 });
    p.on('pageerror', e => log.push('drift ERROR ' + e.message));
    p.on('console', m => m.type() === 'error' && log.push('drift error ' + m.text().slice(0, 300)));
    await p.goto('http://localhost:' + server.address().port + '/');
    await p.evaluate(() => localStorage.setItem('legends3d', '{"owned":[0,4],"car":4,"world":"desert","quality":"high"}'));
    await p.reload(); await p.waitForTimeout(6000);
    await p.click('#play', { timeout: 90000 });
    await p.waitForTimeout(1500);
    await p.keyboard.down('ArrowDown'); await p.waitForTimeout(2500);
    await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(500);
    const st1 = await p.evaluate(() => window.aubierDebug && window.aubierDebug());
    await p.screenshot({ path: `${out}/drift-1.png`, timeout: 90000 });
    await p.screenshot({ path: `${out}/drift-tyres.png`, timeout: 90000, clip: { x: 250, y: 190, width: 260, height: 200 } });
    await p.waitForTimeout(400);
    const st2 = await p.evaluate(() => window.aubierDebug && window.aubierDebug());
    await p.screenshot({ path: `${out}/drift-2.png`, timeout: 90000 });
    await p.keyboard.up('ArrowDown');
    log.push('drift state 1 ' + JSON.stringify(st1) + ' | state 2 ' + JSON.stringify(st2));
    await p.close();
  }
  fs.writeFileSync(out + '/log.txt', log.slice(0, 200).join('\n') || 'no errors');
  await b.close(); server.close();
});
