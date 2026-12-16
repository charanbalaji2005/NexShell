const p = require('/tmp/xt/node_modules/puppeteer-core');
(async () => {
  const b = await p.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new' });
  const pg = await b.newPage(); await pg.setViewport({ width: 1360, height: 860 });
  const errs = []; pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => m.type()==='error' && errs.push(m.text()));
  await pg.goto('http://localhost:8080/', { waitUntil: 'networkidle0' }); await pg.screenshot({ path: '/tmp/s1_landing.png' });
  await pg.goto('http://localhost:8080/app#login', { waitUntil: 'networkidle0' });
  await pg.type('input[name=email]', 'admin@example.com'); await pg.type('input[name=password]', 'supersecret123');
  await pg.click('form button'); await new Promise(r => setTimeout(r, 1500)); await pg.screenshot({ path: '/tmp/s2_instances.png' });
  await pg.goto('http://localhost:8080/app#new', { waitUntil: 'networkidle0' }); await new Promise(r => setTimeout(r, 800)); await pg.screenshot({ path: '/tmp/s3_new.png', fullPage: true });
  await pg.goto('http://localhost:8080/app#instances', { waitUntil: 'networkidle0' }); await new Promise(r => setTimeout(r, 800));
  await pg.click('[data-act=term]'); await new Promise(r => setTimeout(r, 2000));
  await pg.keyboard.type('uname -a; free -m\n'); await new Promise(r => setTimeout(r, 1200)); await pg.screenshot({ path: '/tmp/s4_term.png' });
  await pg.click('#tmin'); await pg.goto('http://localhost:8080/app#admin', { waitUntil: 'networkidle0' }); await new Promise(r => setTimeout(r, 1000)); await pg.screenshot({ path: '/tmp/s5_admin.png' });
  await pg.goto('http://localhost:8080/app#billing', { waitUntil: 'networkidle0' }); await new Promise(r => setTimeout(r, 800)); await pg.screenshot({ path: '/tmp/s6_billing.png' });
  console.log('errors:', JSON.stringify(errs)); await b.close();
})();
