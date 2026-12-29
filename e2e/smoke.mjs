// Prueba de humo: abre el HTML generado desde file:// en Chromium y recorre las pestañas.
// Uso: npm run build && npm run e2e   (la primera vez: npx playwright install chromium)
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.env.SHOTS || '';
const file = pathToFileURL(path.resolve('dist/index.html')).href;
const errs = [];
const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }); // WebGL por software para la vista 3D
const pg = await b.newPage({ viewport: { width: 1440, height: 1000 } });
pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
let workers = 0;
pg.on('worker', () => workers++);
pg.on('console', m => { if (m.type() === 'error' && !/fonts\.g/.test(m.text())) errs.push('CONSOLE ' + m.text()); });
await pg.goto(file);
await pg.waitForSelector('#plan g#fx', { state: 'attached', timeout: 15000 });
const shot = async n => { if (out) await pg.screenshot({ path: path.join(out, n), fullPage: true }); };
// selector de bodegas al abrir: 3 opciones, 3 modelos, países con bandera y abrir Jamaica
await pg.waitForSelector('.start', { timeout: 5000 });
const opts = await pg.locator('.st-card').count();
await pg.click('.st-card:nth-child(2)');
const models = await pg.locator('.st-wh b').allTextContents();
await pg.click('.st-back');
await pg.click('.st-card:nth-child(1)');
const countries = await pg.locator('.st-country b').allTextContents();
const flagsOk = await pg.evaluate(() => [...document.querySelectorAll('.st-country img')].every(i => i.complete && i.naturalWidth > 0));
const soon = await pg.locator('.st-country.soon').count();
await pg.fill('.st-search input', 'peru');
const searched = (await pg.locator('.st-country').allTextContents()).join(' / ');
await pg.fill('.st-search input', '');
await pg.click('.st-country:has-text("Jamaica")');
const whs = await pg.locator('.st-wh b').allTextContents();
await shot('selector.png');
await pg.click('.st-wh .btn.pri');
await pg.waitForSelector('.start', { state: 'detached', timeout: 5000 });
console.log('selector:', opts, 'opciones · modelos', models.join(' / '), '· países', countries.length, '(próximamente', soon + ') · banderas', flagsOk ? 'ok' : 'NO', '· buscar «peru»:', searched, '· bodegas', whs.join(' / '));
if (opts !== 3 || models.length !== 3 || countries.length !== 7 || soon !== 5 || !flagsOk || searched !== 'PerúPróximamente' || whs.join() !== 'Jamaica') errs.push('el selector de bodegas no muestra lo esperado');
const info = await pg.evaluate(() => document.querySelector('.runinfo')?.textContent);
console.log('runinfo:', info);
// plano protagonista: menú plegado a íconos, saltar al martes y reproducir un momento
const railW = await pg.evaluate(() => document.querySelector('.sidebar').getBoundingClientRect().width);
const navName = await pg.locator('nav button:nth-child(2)').getAttribute('title');
console.log('menú plegado:', railW, 'px · ícono de', navName);
if (railW > 60 || !navName) errs.push('en el plano el menú debería plegarse a íconos con su nombre');
// la bodega recién elegida se simula con un pequeño retraso y al terminar el reproductor vuelve al inicio: se reintenta el clic
let day = '';
for (let i = 0; i < 10 && !/^(Mar|Tue)/.test(day); i++) { await pg.click('.ticks button:nth-child(2)'); await pg.waitForTimeout(300); day = await pg.locator('.pb-time .clock').textContent(); }
if (!/^(Mar|Tue)/.test(day)) errs.push('el día del deslizador no llevó al martes: ' + day);
await pg.click('.livebtn'); await pg.waitForSelector('.float.live');
// personal: un distintivo «trabajando / en la zona» por proceso (sin puntos) y cuántos están ociosos
const badges = await pg.evaluate(() => [...document.querySelectorAll('#plan .w-badge text')].map(e => e.textContent));
const idleTxt = await pg.locator('.float.live .idle').textContent();
console.log('distintivos:', badges.join(' '), '·', idleTxt);
if (badges.length < 6 || !badges.every(x => /^\d+\/\d+$/.test(x)) || await pg.locator('#plan .w-dot').count()) errs.push('el personal debería verse como distintivos por zona');
if (!/\d+ de \d+ en turno/.test(idleTxt)) errs.push('falta la línea de ociosos en Personal ahora');
await shot('plan.png');
await pg.click('.livebtn');
await pg.click('.pb-play .btn.pri'); await pg.waitForTimeout(1200); await pg.click('.pb-play .btn.pri');
// vista 3D: mismo momento que el 2D, cámaras, clic en una zona, imagen y vuelta al 2D
await pg.click('.seg button:nth-child(2)');
await pg.waitForSelector('.plan3d canvas', { timeout: 10000 }); await pg.waitForTimeout(600);
const lbl3 = await pg.locator('.lb3:visible').count();
await pg.click('.viewbar .btn.sm:has-text("Sorting")'); await pg.waitForTimeout(300);
await pg.click('.viewbar .btn.sm:has-text("General")'); await pg.waitForTimeout(300);
const sc3 = await pg.locator('.lb3', { hasText: 'SCAN 1' }).first().boundingBox(); // la etiqueta queda justo arriba de su zona
await pg.mouse.click(sc3.x + sc3.width / 2, sc3.y + sc3.height + 12); await pg.waitForTimeout(400);
const panel3 = await pg.locator('.float h2').first().textContent().catch(() => '');
// reproducir en 3D con 1 de cada 2 paquetes que se mueven
const pk3 = pg.locator('.viewbar .tog', { hasText: 'Paquetes que se mueven' }).locator('input');
await pk3.uncheck(); const offOk = await pg.locator('.viewbar select.every').isDisabled(); await pk3.check();
if (!offOk) errs.push('al apagar los paquetes que se mueven el selector debería quedar desactivado');
await pg.selectOption('.viewbar select.every', '2');
await pg.click('.pb-play .btn.pri'); await pg.waitForTimeout(1500); await pg.click('.pb-play .btn.pri');
await shot('plan3d.png');
const [png3] = await Promise.all([pg.waitForEvent('download'), pg.click('.viewbar .btn.sm:has-text("Guardar imagen")')]);
await pg.keyboard.press('Escape');
await pg.click('.seg button:nth-child(1)'); await pg.waitForTimeout(300);
const back2d = await pg.locator('#plan').isVisible() && !(await pg.locator('.plan3d').count());
console.log('vista 3D:', lbl3, 'etiquetas · panel', JSON.stringify(panel3), '· imagen', png3.suggestedFilename(), '· vuelve al 2D', back2d);
if (lbl3 < 8 || !panel3 || !/\.png$/.test(png3.suggestedFilename()) || !back2d) errs.push('la vista 3D no se arma, no abre el panel de zona o no vuelve al 2D');
await pg.click('nav button:nth-child(2)'); await pg.waitForTimeout(400); await shot('results.png');
// horas trabajadas por puesto: el total del turno coincide con las horas ocupadas de la tabla por turno
const ph = pg.locator('.card:has(h2:text-is("Horas trabajadas por puesto"))');
const phRows = await ph.locator('tbody tr').count();
if (await ph.locator('.seg button').count()) await ph.locator('.seg button:nth-child(2)').click(); // con un solo turno no hay selector
const phDay = await ph.locator('tfoot th.n').textContent();
const shiftBusy = await pg.locator('.card:has(h2:text-is("Por turno")) table').first().locator('tbody tr:first-child td:nth-child(4)').textContent();
console.log('horas por puesto:', phRows, 'puestos · turno día', phDay, '· tabla por turno', shiftBusy, 'h');
if (phRows !== 8 || phDay !== shiftBusy + ' h') errs.push('las horas por puesto no cuadran con la tabla por turno');
await pg.click('nav button:nth-child(4)'); await pg.waitForTimeout(300);
const sections = await pg.locator('.subnav button').count();
if (sections !== 9) errs.push('Configuración debería tener 9 secciones: ' + sections);
// un valor fuera de rango se corrige a la vista: el campo muestra lo que se simula
await pg.click('.subnav button:nth-child(1)');
const reps = pg.locator('input[type=number][max="100"]').first(), reps0 = await reps.inputValue();
await reps.fill('2.5'); await reps.blur(); await pg.waitForTimeout(100);
if (await reps.inputValue() !== '3') errs.push('2,5 corridas no se corrigen a 3 en el campo: ' + await reps.inputValue());
await reps.fill(reps0); await reps.blur();
await pg.click('.subnav button:nth-child(4)'); await pg.waitForTimeout(300); await shot('config.png');
// editar dotación del turno día (una persona más en sorting), verificar que se re-simula y deshacer
const before = await pg.evaluate(() => document.querySelector('.runinfo')?.textContent);
const inp = pg.locator('.shift').first().locator('.staffgrid input').nth(2);
const v0 = await inp.inputValue(), v1s = String(+v0 + 1);
await inp.fill(v1s); await inp.press('Tab');
await pg.waitForFunction(b => document.querySelector('.runinfo')?.textContent !== b, before, { timeout: 10000 });
await pg.click('.topbar button:has-text("↶")'); await pg.waitForTimeout(400);
const v1 = await pg.locator('.shift').first().locator('.staffgrid input').nth(2).inputValue();
console.log('deshacer: sorting', v0, '→', v1s, '→', v1);
if (v1 !== v0) errs.push('deshacer no volvió al valor anterior');
await inp.fill(v1s); await inp.press('Tab'); await pg.waitForTimeout(300);
// plano: desplegable de indicadores y panel de zona
await pg.click('nav button:nth-child(1)'); await pg.waitForSelector('#plan g#fx', { state: 'attached' });
await pg.click('.planbar .chips'); await pg.waitForTimeout(200);
const kp = await pg.locator('.kpigrid .stat').count();
const delta = await pg.locator('.kpigrid .delta').count();
console.log('indicadores:', kp, '· con cambio frente a antes:', delta);
if (kp !== 5) errs.push('el desplegable debería tener 5 indicadores');
const chips = await pg.locator('.planbar .chip').allTextContents();
console.log('fichas:', chips.join(' | '));
if (chips.length !== 5 || !(await pg.locator('.chip.good, .chip.bad').count())) errs.push('faltan las fichas de indicadores con la meta');
await pg.click('.planbar .chips');
await pg.locator('#plan .zhit[data-zone^="sort:"]').click();
await pg.waitForSelector('.float .zpanel', { timeout: 5000 });
await pg.waitForSelector('.leader path', { state: 'attached', timeout: 2000 }).catch(() => errs.push('falta la línea guía del panel a la zona'));
const covers = await pg.evaluate(() => { const z = document.querySelector('.zhit.sel').getBoundingClientRect(), p = document.querySelector('.float').getBoundingClientRect(); return z.left < p.right && p.left < z.right && z.top < p.bottom && p.top < z.bottom; });
console.log('panel de zona:', await pg.locator('.zpanel h2').textContent(), '· lado', await pg.evaluate(() => document.querySelector('.float').classList[1]), '· tapa la zona:', covers);
if (covers) errs.push('el panel flotante tapa la zona elegida');
await shot('zone.png');
await pg.keyboard.press('Escape');
if (await pg.locator('.zpanel').count()) errs.push('Escape no cerró el panel de zona');
// reporte A4
await pg.click('nav button:nth-child(5)'); await pg.waitForSelector('.report .page', { timeout: 5000 });
const pages = await pg.locator('.report .page').count();
console.log('reporte: páginas', pages, '·', (await pg.locator('.rep-ctl textarea').inputValue()).slice(0, 60) + '…');
if (pages < 7) errs.push('el reporte debería tener al menos 7 páginas');
// la conclusión editada se conserva al ir a otra pestaña y volver
await pg.fill('.rep-ctl textarea', 'Conclusión de prueba');
await pg.click('nav button:nth-child(1)'); await pg.click('nav button:nth-child(5)'); await pg.waitForSelector('.rep-ctl textarea');
if (await pg.locator('.rep-ctl textarea').inputValue() !== 'Conclusión de prueba') errs.push('se perdió la conclusión editada al cambiar de pestaña');
await shot('report.png');
// escenarios: barrido de volumen y optimización de dotación (con workers en paralelo)
await pg.click('nav button:nth-child(3)'); await pg.waitForTimeout(300);
const nSc = await pg.locator('.card').first().locator('tbody tr').count();
await pg.click('button:has-text("Simular volúmenes")');
await pg.waitForFunction(() => [...document.querySelectorAll('.card h2')].find(h => h.textContent === 'Barrido de volumen')?.parentElement?.querySelectorAll('tbody tr').length === 7, null, { timeout: 120000 });
console.log('barrido:', await pg.locator('.card:has(h2:text("Barrido de volumen")) p b').textContent());
const swPts = await pg.locator('.swcharts .chart').evaluateAll(cs => cs.map(c => c.querySelectorAll('circle.swpt').length).join('/'));
console.log('gráficos del barrido (puntos por gráfico):', swPts);
if (swPts !== '7/7/7') errs.push('el barrido debería mostrar 3 gráficos con un punto por volumen');
let t0 = Date.now();
await pg.click('button:has-text("Optimizar «")');
// mientras optimiza se puede seguir editando: lo que se escribe no se borra con cada aviso de avance
await pg.click('nav button:nth-child(4)'); await pg.click('.subnav button:nth-child(4)');
const typing = pg.locator('.shift').first().locator('.staffgrid input').nth(0);
const keep = await typing.inputValue();
await typing.fill('8'); await pg.waitForTimeout(1500);
const typed = await typing.inputValue();
await typing.fill(keep); await pg.click('nav button:nth-child(3)');
console.log('escribir mientras optimiza:', keep, '→', typed);
if (typed !== '8') errs.push('lo que se escribe se borra mientras corre la optimización');
await pg.waitForSelector('button:has-text("Crear escenario con esta dotación")', { timeout: 300000 });
const optCard = pg.locator('.card:has(h2:text("Optimizar dotación"))');
console.log('optimización:', Math.round((Date.now() - t0) / 1000), 's ·', await optCard.locator('.badge.ok').textContent().catch(() => 'sin badge'), '·',
  (await optCard.locator('tr.tot').textContent()).replace(/\s+/g, ' '));
await shot('optimize.png');
await pg.click('button:has-text("Crear escenario con esta dotación")'); await pg.waitForTimeout(400);
const nSc2 = await pg.locator('.card').first().locator('tbody tr').count();
const active = await pg.locator('.topbar select option:checked').textContent();
console.log('escenario creado:', active, '·', nSc, '→', nSc2);
if (nSc2 !== nSc + 1 || !/optimizado/.test(active)) errs.push('no se creó el escenario optimizado');
// cambiar idioma
await pg.click('.langsw button:nth-child(2)'); await pg.waitForTimeout(300);
const navEn = await pg.evaluate(() => document.querySelector('nav')?.textContent);
console.log('nav EN:', navEn);
await pg.click('nav button:nth-child(1)'); await pg.waitForTimeout(500); await shot('plan_en.png');

// editor de disposición: arrastrar una zona cambia las distancias y vuelve a simular
pg.on('dialog', d => d.accept(d.type() === 'prompt' ? (/meters|metros/.test(d.message()) ? '40' : '1') : undefined));
await pg.click('.pb-play button:has-text("✎")');
await pg.waitForSelector('#layout');
// Montego Bay pasa por reverificación (Kingston Branch no, y su distancia es «—»); zona y fila se buscan por nombre
const firstDist = () => pg.evaluate(() => [...document.querySelectorAll('.edfoot table')[1].querySelectorAll('tbody tr')].find(r => r.querySelector('td')?.textContent === 'Montego Bay Branch')?.querySelector('td:nth-child(3)')?.textContent);
const d0 = await firstDist();
const z = await pg.locator('#layout .ez.k-group:has-text("Montego Bay Branch") rect:not(.hd)').first().boundingBox();
const run0 = await pg.evaluate(() => document.querySelector('.runinfo')?.textContent);
await pg.mouse.move(z.x + z.width / 2, z.y + z.height / 2); await pg.mouse.down();
await pg.mouse.move(z.x + z.width / 2 - 60, z.y + z.height / 2 + 4, { steps: 5 }); await pg.mouse.up();
await pg.waitForFunction(b => document.querySelector('.runinfo')?.textContent !== b, run0, { timeout: 10000 });
const d1 = await firstDist();
console.log('distancia canastos → reverificación:', d0, '→', d1);
if (d0 === d1) errs.push('mover la zona no cambió la distancia');
// planos de fondo: DXF (con unidades), imagen y PDF
const dxf = ['0','SECTION','2','HEADER','9','$INSUNITS','70','4','0','ENDSEC','0','SECTION','2','ENTITIES',
  '0','LWPOLYLINE','90','4','70','1','10','0','20','0','10','60000','20','0','10','60000','20','30000','10','0','20','30000',
  '0','CIRCLE','10','10000','20','10000','40','500','0','ENDSEC','0','EOF'].join('\n');
const input = pg.locator('.editor input[type=file]');
await input.setInputFiles({ name: 'plano.dxf', mimeType: 'application/dxf', buffer: Buffer.from(dxf) });
await pg.waitForSelector('#layout path.p-cad', { state: 'attached', timeout: 10000 });
const size = await pg.evaluate(() => [...document.querySelectorAll('.editor .fld.inl input')].map(i => i.value).join(' × '));
console.log('DXF cargado, bodega de', size, 'm');
if (size !== '60 × 30') errs.push('el DXF no tomó sus medidas: ' + size);
const p2 = await b.newPage();
await p2.setContent('<style>html,body{margin:0;overflow:hidden}</style><svg xmlns="http://www.w3.org/2000/svg" width="780" height="380" style="display:block"><rect x="10" y="10" width="760" height="360" fill="none" stroke="#000" stroke-width="4"/><line x1="10" y1="190" x2="770" y2="190" stroke="#000" stroke-width="4"/></svg>');
const pdf = await p2.pdf({ width: '800px', height: '400px', printBackground: true });
const png = await p2.screenshot();
await p2.close();
await input.setInputFiles({ name: 'plano.png', mimeType: 'image/png', buffer: png });
await pg.waitForSelector('#layout image.p-bgimg', { state: 'attached', timeout: 10000 });
// fijar escala: dos clics y 40 m (el diálogo se responde arriba)
const L = await pg.locator('#layout').boundingBox();
await pg.mouse.click(L.x + 80, L.y + 120); await pg.mouse.click(L.x + 480, L.y + 120);
await pg.waitForTimeout(400);
await input.setInputFiles({ name: 'plano.pdf', mimeType: 'application/pdf', buffer: pdf });
await pg.waitForFunction(() => /plano\.pdf/.test(document.querySelector('.toast')?.textContent ?? ''), null, { timeout: 15000 });
const ink = await pg.evaluate(async () => {
  const img = new Image(); img.src = document.querySelector('#layout image.p-bgimg').getAttribute('href'); await img.decode();
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) n++; return n;
});
console.log('PDF cargado:', await pg.evaluate(() => document.querySelector('.toast')?.textContent), '· píxeles oscuros:', ink);
if (!ink) errs.push('el PDF se rasterizó en blanco');
await shot('editor.png');
await pg.click('.editor .ctl .btn.pri:last-of-type');
await pg.waitForSelector('#plan .p-floor', { state: 'attached', timeout: 10000 });
// el plano de fondo va solo en el editor: el plano de la simulación muestra solo lo dibujado
if (await pg.locator('#plan image.p-bgimg').count()) errs.push('el plano de fondo se ve en el plano de la simulación');
await shot('plan_bg.png');
const worker = await pg.evaluate(() => typeof Worker);
console.log('Worker:', worker);
// Nuevo abre el selector: Continuar vuelve al proyecto; elegir Perú (con cambios sin guardar pide confirmar)
await pg.click('.railbtn'); // en el plano el menú está plegado: se despliega para llegar a Nuevo
await pg.click('.sidebar .filebar button:first-child'); await pg.waitForSelector('.start');
const resume = await pg.locator('.st-resume b').textContent();
await pg.click('.st-resume .btn'); await pg.waitForSelector('.start', { state: 'detached' });
await pg.click('.sidebar .filebar button:first-child'); await pg.click('.st-card:nth-child(2)'); await pg.click('.st-wh:nth-child(2) .btn.pri');
await pg.waitForSelector('.start', { state: 'detached' });
const projName = await pg.locator('.sidebar .proj b').textContent();
console.log('nuevo:', resume, '→ continuar · abrir el modelo manual chico →', projName);
if (projName !== 'Modelo manual chico') errs.push('no se abrió el modelo manual chico desde el selector');
// Pacheco (la única con cinta de alimentación y puertas compartidas): el 2D dibuja la cinta, los 10 puestos de volcado, las 2 bocas de rechazo y un camión por puerta
await pg.click('.sidebar .filebar button:first-child'); await pg.click('.st-card:nth-child(1)'); await pg.click('.st-country:has-text("Argentina")'); await pg.click('.st-wh .btn.pri');
await pg.waitForSelector('#plan .p-feed', { state: 'attached', timeout: 15000 });
const pac = await pg.evaluate(() => ['.p-feed', '.p-st', '.p-rej', '.p-plat', '.tk', '.fk'].map(s => document.querySelectorAll('#plan ' + s).length).join(' '));
const p1 = await pg.locator('#plan .tk text').first().textContent();
console.log('Pacheco 2D (cinta, puestos, rechazo, plataforma, camiones, autoelevadores):', pac, '· primera puerta:', p1);
// 32 despachos por 4 puertas compartidas por la entrada y la salida: un camión por puerta, con su número; 2 autoelevadores
if (pac !== '1 10 2 1 4 2') errs.push('el 2D de Pacheco no dibuja la cinta de alimentación completa, un camión por puerta o los autoelevadores: ' + pac);
if (!p1?.startsWith('P1 · ')) errs.push('la primera puerta de Pacheco no dice P1: ' + p1);
console.log('workers creados:', workers);
if (workers < 4) errs.push('las simulaciones no corren en workers (el worker no carga)');
console.log('ERRORS:', errs.length ? errs : 'ninguno');
await b.close();
if (errs.length) process.exit(1);
