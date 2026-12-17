// Usar tests/run_lab_browser.py --scenes. R2 real, CDSE simulado y OSM bloqueado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';

const url = process.env.EUROSAT_SCENES_TEST_URL;
assert.match(url ?? '', /^http:\/\/127\.0\.0\.1:\d+$/);
const history = async () => (await fetch(url+'/api/history')).json();
const button = (p,name)=>p.getByRole('button',{name,exact:true});
let browser;
before(async ()=>{
  const executablePath = process.env.EUROSAT_BROWSER;
  browser = await chromium.launch(executablePath ? {executablePath} : {channel:'msedge'});
  console.log('Chromium',browser.version());
});
after(async ()=>{await browser?.close();assert.deepEqual(await history(),[]);});

async function open(t) {
  const p = await browser.newPage({viewport:{width:1440,height:960},reducedMotion:'reduce'});
  p.setDefaultTimeout(8500);
  const errors=[], calls=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>calls.push(r.url()));
  await p.route(/^https?:/,r=>r.request().url().startsWith(url+'/') ? r.continue():r.abort());
  t.after(async()=>{
    if (!t.passed) console.log((await p.locator('body').innerText()).slice(-1050));
    await p.close();assert.deepEqual(errors,[]);
  });
  await p.goto(url+'/#/clasificador');
  await p.getByRole('tab',{name:'Escena'}).click();
  await button(p,'Cargar imagen local').waitFor();
  return {p,calls};
}

async function download(p,name) {
  const pending = p.waitForEvent('download');
  await button(p,name).click();
  const data = await pending;
  return readFile(await data.path());
}

async function capture(p,selector,file) {
  if (process.env.EUROSAT_CAPTURE !== '1') return;
  const viewport = p.viewportSize();
  await p.setViewportSize({...viewport,height:1800});
  const element = p.locator(selector);
  await element.evaluate(el=>el.scrollIntoView({block:'start'}));
  await p.mouse.move(0,0);
  await p.evaluate(()=>document.fonts.ready);
  await element.screenshot({animations:'disabled',path:'../docs/evidencias/fase-04-3/'+file+'.png'});
  await p.setViewportSize(viewport);
}

async function complete(p) {
  await button(p,'Clasificar escena').click();
  await p.getByText(/^Análisis completado/).waitFor();
}

async function layouts(p) {
  await p.addScriptTag({path:'node_modules/axe-core/axe.min.js'});
  const issues = new Set();
  for (const theme of ['dark','light']) {
    if (theme==='light') await button(p,'Cambiar tema').click();
    for (const width of [320,375,768,1024,1440]) {
      await p.setViewportSize({width,height:960});
      const overflow = await p.evaluate(async()=>{
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        return document.documentElement.scrollWidth - innerWidth;
      });
      assert.ok(overflow<=1, [theme,width,overflow].join(' '));
      if (![320,1440].includes(width)) continue;
      const report = await p.evaluate(async()=>{
        const {violations,incomplete} = await window.axe.run({
          runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']},
        });
        return {errors:violations.map(v=>[v.id,v.nodes[0].target]),manual:incomplete.map(i=>i.id)};
      });
      assert.deepEqual(report.errors,[]);
      report.manual.forEach(x=>issues.add(x));
    }
  }
  console.log('10 layouts, 4 scans. Manual:',[...issues]);
}

test('Carga manual sin Internet ni módulos de mapa y recorte R2 real',async t=>{
  const {p,calls}=await open(t);
  await p.getByLabel('Imagen RGB').setInputFiles('../backend/assets/ejemplos/River.jpg');
  await button(p,'Previsualizar escena').click();
  await complete(p);
  await p.getByText(/Clasificados 1 · Excluidos 0/).waitFor();
  await button(p,'Explorar Grad-CAM').click();
  await p.getByAltText('Superposición Grad-CAM',{exact:true}).waitFor();
  assert.ok(!calls.some(x=>x.includes('GeoPanel') || x.includes('/api/geo') || x.startsWith('https:')));
});

test('Mosaico de validación, diez resultados, controles, exportaciones y temas',async t=>{
  const {p}=await open(t);
  await button(p,'Probar mosaico de ejemplo').click();
  await complete(p);
  await capture(p,'.scene-results','mosaico-validacion');
  await p.getByLabel('Categoría visible').selectOption('3');
  await p.getByLabel('Opacidad del mosaico').press('ArrowLeft');
  const job = JSON.parse(await download(p,'Exportar JSON'));
  assert.deepEqual(job.cells.map(c=>c.scores[0].class_id),[0,1,2,3,4,5,6,7,8,9]);
  assert.equal((await download(p,'Exportar CSV')).toString().split('\r\n').length,11);
  const png = await download(p,'Mosaico PNG');
  assert.equal(png.readUInt32BE(16),320);assert.equal(png.readUInt32BE(20),128);
  await layouts(p);
});

test('Selección WGS84 sin credenciales, rectángulo, ajuste y cartografía sin conexión',async t=>{
  const {p,calls}=await open(t);
  await p.route(url+'/api/geo/status',r=>r.fulfill({json:{configured:false}}));
  await button(p,'Seleccionar región geográfica').click();
  await p.getByText(/Faltan credenciales/).waitFor();
  await p.getByText(/512 × 512 px · 64 parches/).waitFor();
  await p.getByText(/Faltan teselas/).waitFor();
  await capture(p,'.geo-panel','seleccion-sin-conexion');
  assert.ok(await button(p,'Consultar disponibilidad').isDisabled());
  await button(p,'Juliaca').click();
  await p.getByLabel('Ancho (px)').fill('65');
  await p.getByText(/128 × 512 px · 16 parches/).waitFor();
  await button(p,'Dibujar rectángulo').click();
  const b=await p.locator('.geo-map').boundingBox();
  await p.mouse.move(b.x+145,b.y+110);
  await p.mouse.down();await p.mouse.move(b.x+255,b.y+190,{steps:4});await p.mouse.up();
  await p.getByText(/Rectángulo trazado/).waitFor();
  await p.getByText(/Límites UTM/).waitFor();
  assert.ok(!calls.some(x=>/geo\/(acquire|catalog)/.test(x)));
  await layouts(p);
});

async function choose(p) {
  await button(p,'Seleccionar región geográfica').click();
  await p.getByLabel('Ancho (px)').fill('128');
  await p.getByLabel('Alto (px)').fill('128');
  await p.getByLabel('Desde',{exact:true}).fill('2025-06-12');
  await p.getByLabel('Hasta',{exact:true}).fill('2025-06-15');
  await p.getByText(/128 × 128 px · 4 parches/).waitFor();
  await button(p,'Consultar disponibilidad').click();
  await button(p,'Obtener imagen').waitFor();
}

test('Proveedor simulado, vista previa verificada, mapa sincronizado y GeoJSON de todas las celdas',async t=>{
  const {p,calls}=await open(t);
  await choose(p);
  assert.ok(!calls.some(x=>x.endsWith('/geo/acquire')));
  await button(p,'Obtener imagen').click();
  await button(p,'Clasificar escena').waitFor();
  assert.ok(!calls.some(x=>x.endsWith('/api/scenes')));
  const metadata = JSON.parse(await download(p,'Metadatos'));
  for (const [name,field] of [['RGB original','input_sha256'],['Máscara de calidad','mask_sha256'],
    ['dataMask','data_mask_sha256'],['SCL','scl_sha256']]) {
    assert.equal(createHash('sha256').update(await download(p,name)).digest('hex'),metadata[field]);
  }
  await complete(p);
  await p.getByText(/Clasificados 3 · Excluidos 1/).waitFor();
  const map = p.locator('.geo-map');
  await map.scrollIntoViewIfNeeded();
  const b=await map.boundingBox();
  await p.mouse.click(b.x+b.width/2+40,b.y+b.height/2+40);
  await p.getByText(/Selección actual · 1, 1/).waitFor();
  await p.getByLabel('Categoría visible').selectOption('0');
  await p.getByLabel('Opacidad del mosaico').press('ArrowRight');
  const output=JSON.parse(await download(p,'Exportar GeoJSON'));
  assert.equal(output.type,'FeatureCollection');
  assert.equal(output.features.length,4);
  const [first,,,last] = output.features;
  const v=metadata.grid.vertices;
  assert.deepEqual(first.geometry.coordinates,[[v[0][0],v[1][0],v[1][1],v[0][1],v[0][0]]]);
  assert.equal(first.properties.input_sha256,metadata.input_sha256);
  assert.equal(first.properties.catalog_item_id,'sim-0001');
  assert.equal(last.properties.status,'excluded');assert.equal(last.properties.class_id,null);
  assert.ok(!JSON.stringify(output).includes('fake.token'));
  assert.equal(calls.filter(x=>x.endsWith('/geo/acquire')).length,1);
  await button(p,'Descartar escena y volver a consultar').click();
  assert.equal(await button(p,'Exportar GeoJSON').count(),0);
});

test('Rechazo de un PNG de proveedor distinto antes de clasificar',async t=>{
  const {p}=await open(t);
  await choose(p);
  await p.route(url+'/api/geo/acquire',async r=>{
    const response = await r.fetch(), body=await response.json();
    await r.fulfill({response,json:{...body,provider_png:body.scl}});
  });
  await button(p,'Obtener imagen').click();
  await p.getByText(/huella de la descarga no coincide/).waitFor();
  assert.equal(await button(p,'Clasificar escena').count(),0);
});

test('Una vista caducada puede descartarse sin reintentar el mismo ID',async t=>{
  const {p}=await open(t);
  await choose(p);
  await button(p,'Obtener imagen').click();
  await p.route(url+'/api/scenes',r=>r.fulfill({status:410,json:{detail:'Vista caducada'}}));
  await button(p,'Clasificar escena').click();
  await p.getByText(/Vista caducada/).waitFor();
  assert.equal(await button(p,'Reintentar análisis').count(),0);
  await button(p,'Descartar escena y volver a consultar').click();
  assert.ok(await button(p,'Consultar disponibilidad').isEnabled());
});

test('Cancelación de una escena local y conservación de celdas pendientes',async t=>{
  const {p}=await open(t);
  // JPEG opaco generado localmente. Un PNG de canvas tendría cuatro canales.
  const data = await p.evaluate(()=>{
    const c=document.createElement('canvas');
    c.width=c.height=1024;
    return c.toDataURL('image/jpeg').split(',')[1];
  });
  await p.getByLabel('Imagen RGB').setInputFiles({name:'local.jpg',mimeType:'image/jpeg',buffer:Buffer.from(data,'base64')});
  await button(p,'Previsualizar escena').click();
  await button(p,'Clasificar escena').click();
  await button(p,'Cancelar análisis').click();
  await p.getByText(/^Análisis cancelado/).waitFor();
  const job=JSON.parse(await download(p,'Exportar JSON'));
  assert.equal(job.status,'cancelled');
  assert.equal(job.cells.length,256);
  assert.ok(job.cells.some(c=>c.status==='pending' && !c.scores.length));
});
