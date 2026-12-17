import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

let server, browser, origin;
const assets = new URL('../../backend/assets/', import.meta.url);
const readJSON = async file => JSON.parse(await readFile(new URL(file, assets), 'utf8'));
const model = await readJSON('modelo.json');
const metrics = await readJSON('metricas.json');
const examples = model.validation_examples.map(e => ({...e, url:'/' + e.file.replace('ejemplos/', 'examples/')}));
const image = async i => readFile(new URL(examples[i].file, assets));
const row = (id, filename, i=0) => ({
  id, filename, created:'2026-12-14T12:00:00Z', latency_ms:18,
  scores:[{class_id:i, label:model.labels_es[i], class:model.labels[i], score:0.95}],
  gradcam:null,
});
const history = [row('1','á,"A".jpg'), row('2','B.jpg',1)];
const sources = {model, metrics, examples, history};

before(async () => {
  // Nunca usar el proxy de desarrollo ni la base del usuario.
  server = await preview({configFile:false, preview:{host:'127.0.0.1', port:0, open:false}});
  origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const executablePath = process.env.EUROSAT_BROWSER;
  browser = await chromium.launch(executablePath ? {executablePath} : {channel:'msedge'});
  console.log('Chromium', browser.version());
});

after(async () => {
  await browser?.close();
  await server?.close();
});

async function open(t, handlers={}) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(5000);
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.route('**/api/**', route => {
    const name = new URL(route.request().url()).pathname.slice(5);
    if (handlers[name]) return handlers[name](route);
    if (name in sources) return route.fulfill({json:sources[name]});
    errors.push('Unexpected API call: ' + name);
    return route.abort();
  });
  await page.route('**/examples/**', async route => {
    const url = new URL(route.request().url()).pathname;
    const index = examples.findIndex(e => e.url === url);
    if (handlers.example) await handlers.example(index, route.request().resourceType());
    await route.fulfill({contentType:'image/jpeg', body:await image(index)});
  });
  await page.goto(origin);
  return page;
}

const nav = (page, name) => page.locator('nav').getByRole('link', {name, exact:true});
const lot = page => page.getByRole('tab',{name:'Lote'});
const button = (page, name) => page.getByRole('button', {name, exact:true});
const pick = async (page, name, i) => page.locator('input[type=file]:not([multiple])')
  .setInputFiles({name, mimeType:'image/jpeg', buffer:await image(i)});

async function download(page, name) {
  const event = page.waitForEvent('download');
  await button(page,name).click();
  return readFile(await (await event).path(), 'utf8');
}

test('4.1 - the optional catalog loads on demand and its absence preserves the overview', async t => {
  let calls = 0;
  const page = await open(t, {
    experiments(route) {
      calls++;
      return route.fulfill({status:503, json:{detail:'Catálogo no disponible'}});
    }
  });
  await nav(page, 'Laboratorio').click();
  await page.locator('.lab-table').waitFor();
  assert.equal(calls, 0);
  await page.getByRole('tab', {name:'Experimentos'}).press('Enter');
  await page.getByText(/El catálogo local es opcional/).waitFor();
  await button(page, 'Reintentar').click();
  await page.getByText(/El catálogo local es opcional/).waitFor();
  assert.equal(calls, 2);
  await page.getByRole('tab', {name:'Vista general'}).click();
  assert.equal(await page.locator('.lab-table tbody tr').count(), 8);
  await nav(page, 'Clasificador').click();
  await button(page, 'Clasificar imagen').waitFor();
});

test('A01 - late prediction cannot replace the new file, map or JSON', async t => {
  const first = Promise.withResolvers(), release = Promise.withResolvers();
  let requests = 0, refreshes = 0;
  const synced = Promise.withResolvers();
  const urls = await Promise.all([0,1].map(async i => 'data:image/jpeg;base64,' + (await image(i)).toString('base64')));
  const page = await open(t, {
    async predict(route) {
      const i = requests++;
      if (i===0) {first.resolve(); await release.promise;}
      await route.fulfill({json:{...row(String(i), i ? 'B.jpg':'A.jpg',i),gradcam:urls[i]}});
    },
    history(route) {
      if (++refreshes === 3) synced.resolve();
      return route.fulfill({json:[]});
    }
  });
  await nav(page,'Clasificador').click();
  await pick(page,'A.jpg',0);
  await button(page,'Clasificar imagen').click();
  await first.promise;
  await pick(page,'B.jpg',1);
  await button(page,'Clasificar imagen').click();
  await page.getByAltText('Mapa Grad-CAM').waitFor();
  assert.equal(await page.locator('.cam img').count(),2);
  release.resolve();
  await synced.promise;
  assert.equal(await page.getByAltText('Mapa Grad-CAM').getAttribute('src'), urls[1]);
  assert.equal(JSON.parse(await download(page,'Exportar JSON')).filename,'B.jpg');
  await pick(page,'C.jpg',2);
  assert.equal(await button(page,'Exportar JSON').count(),0);
  assert.equal(await page.locator('.cam').count(),0);
});

test('A01 - the last example wins even when the first download ends later', async t => {
  const first = Promise.withResolvers(), release = Promise.withResolvers();
  const page = await open(t, {async example(i,type) {
    if(i===0 && type==='fetch') {first.resolve(); await release.promise;}
  }});
  await nav(page,'Clasificador').click();
  await page.locator('.thumbs button').nth(0).click();
  await first.promise;
  await page.locator('.thumbs button').nth(1).click();
  await page.getByText('Forest.jpg',{exact:true}).waitFor();
  const finished = page.waitForEvent('requestfinished', r => r.resourceType()==='fetch' && r.url().endsWith('AnnualCrop.jpg'));
  release.resolve();
  await finished;
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.locator('.file-name').textContent(), 'Forest.jpg');
});

test('A02 - history CSV matches 2, 1 and 0 visible rows', async t => {
  const page = await open(t);
  await nav(page,'Historial').click();
  const filter = page.getByPlaceholder('Filtrar por archivo o categoría');
  const all = await download(page,'Exportar CSV (2)');
  assert.equal(all.split('\n').length,3);
  assert.ok(all.includes('"á,""A"".jpg"'));
  await filter.fill('bosques');
  assert.equal(await page.locator('tbody tr').count(),1);
  const one = await download(page,'Exportar CSV (1)');
  assert.equal(one.split('\n').length,2);
  assert.ok(one.includes('B.jpg') && !one.includes('A""'));
  await filter.fill('nada');
  assert.equal(await page.locator('tbody tr').count(),0);
  assert.ok(await button(page,'Exportar CSV (0)').isDisabled());
  await page.getByText('Sin coincidencias.').waitFor();
});

for (const failed of Object.keys(sources)) {
  test('A04 - independent initial load when ' + failed + ' fails', async t => {
    const page = await open(t,{[failed]:route=>route.fulfill({status:503})});
    await page.getByRole('alert').waitFor();
    if(failed!=='model') await page.getByText('Motor R2 conectado').waitFor();
    if(failed!=='examples') await page.locator('.mosaic img').first().waitFor();
    if(failed!=='metrics') {
      await nav(page,'Laboratorio').click();
      await page.locator('.lab-table').getByText('HOG + regresión logística').waitFor();
    }
    if(failed!=='history') {
      await nav(page,'Historial').click();
      await button(page,'Exportar CSV (2)').waitFor();
    }
  });
}

test('A04 - retrying history after a successful prediction does not repeat the POST', async t => {
  let gets=0, posts=0;
  const page = await open(t,{
    history:route=>route.fulfill(++gets===2 ? {status:503}:{json:history}),
    predict:route=>{posts++; return route.fulfill({json:history[1]});}
  });
  await nav(page,'Clasificador').click();
  await pick(page,'B.jpg',1);
  await button(page,'Clasificar imagen').click();
  await page.getByText(/Predicción guardada/).waitFor();
  await button(page,'Actualizar historial').click();
  await page.getByRole('alert').waitFor({state:'detached'});
  assert.ok(await button(page,'Exportar JSON').isVisible());
  await nav(page,'Historial').click();
  await button(page,'Exportar CSV (2)').waitFor();
  assert.equal(gets,3);
  assert.equal(posts,1);
});

test('A02/A05 - mixed batch, CSV of errors and stable retry key', async t => {
  const keys = [];
  const page = await open(t,{batch(route){
    keys.push(route.request().headers()['idempotency-key']);
    return route.fulfill({json:[
      {ok:true,result:history[0]},
      keys.length===1 ? {ok:false,filename:'B.jpg',error:'Fallo temporal',retryable:true,code:503}
                      : {ok:true,result:history[1]}
    ]});
  }});
  await nav(page,'Clasificador').click();
  await lot(page).click();
  await page.locator('input[multiple]').setInputFiles(await Promise.all(history.map(async (r,i)=>({
    name:r.filename,mimeType:'image/jpeg',buffer:await image(i)
  }))));
  await page.getByText('2 de 12 imágenes seleccionadas').waitFor();
  assert.equal(keys.length,0);
  await button(page,'Procesar lote').click();
  const errors = await download(page,'Exportar errores (1)');
  assert.ok(errors.includes('"B.jpg","Fallo temporal"'));
  assert.equal((await download(page,'Exportar CSV (1)')).split('\n').length,2);
  await button(page,'Reintentar lote').click();
  await button(page,'Exportar CSV (2)').waitFor();
  assert.ok(keys[0] && keys[0]===keys[1]);
  assert.equal(await button(page,'Reintentar lote').count(),0);
});

test('A05 - a lost response keeps the key, a new selection starts another batch', async t => {
  const keys = [];
  const page = await open(t,{batch(route){
    keys.push(route.request().headers()['idempotency-key']);
    if(keys.length===1) return route.abort();
    return route.fulfill({json:[{ok:true,result:history[1]}]});
  }});
  await nav(page,'Clasificador').click();
  await lot(page).click();
  const input = page.locator('input[multiple]');
  const file = {name:'B.jpg',mimeType:'image/jpeg',buffer:await image(1)};
  await input.setInputFiles(file);
  await button(page,'Procesar lote').click();
  await button(page,'Reintentar lote').click();
  await button(page,'Exportar CSV (1)').waitFor();
  const response = page.waitForResponse('**/api/batch');
  await input.setInputFiles(file);
  await button(page,'Procesar lote').click();
  await response;
  assert.equal(keys.length,3);
  assert.equal(keys[0],keys[1]);
  assert.notEqual(keys[1],keys[2]);
});

test('A09 - append, filter, refresh after a POST and export across pages', async t => {
  const old = row('0','older.jpg',2);
  const latest = row('4','latest.jpg',1);
  let saved = false;
  const cursors = [];
  const page = await open(t, {
    history(route) {
      const cursor = new URL(route.request().url()).searchParams.get('cursor');
      cursors.push(cursor);
      if (cursor) return route.fulfill({json:saved ? [history[0],old] : [old]});
      return route.fulfill({
        json:saved ? [latest,history[1]] : [history[1],history[0]],
        headers:{'X-Next-Cursor':saved ? 'second' : 'one_-'}
      });
    },
    predict(route) {saved=true;return route.fulfill({json:latest});}
  });
  await nav(page,'Historial').click();
  await button(page,'Cargar más').click();
  await button(page,'Exportar CSV (3)').waitFor();
  assert.deepEqual(cursors,[null,'one_-']);
  await nav(page,'Clasificador').click();
  await pick(page,'latest.jpg',1);
  await button(page,'Clasificar imagen').click();
  await button(page,'Exportar JSON').waitFor();
  await nav(page,'Historial').click();
  const csv = await download(page,'Exportar CSV (4)');
  assert.equal(csv.split('\n').length,5);
  assert.ok(csv.includes('latest.jpg') && csv.includes('older.jpg'));
  assert.equal(await button(page,'Cargar más').count(),0);
  await page.getByPlaceholder('Filtrar por archivo o categoría').fill('older');
  assert.ok((await download(page,'Exportar CSV (1)')).includes('older.jpg'));
});

test('A09 - a late page does not revive a deleted row', async t => {
  const loading = Promise.withResolvers(), release = Promise.withResolvers();
  const page = await open(t, {
    async history(route) {
      if (new URL(route.request().url()).searchParams.has('cursor')) {
        loading.resolve();
        await release.promise;
        return route.fulfill({json:[history[1],row('3','third.jpg')]});
      }
      return route.fulfill({json:history,headers:{'X-Next-Cursor':'next'}});
    },
    'history/2':route=>route.fulfill({json:{ok:true}}),
  });
  await nav(page,'Historial').click();
  await button(page,'Cargar más').click();
  await loading.promise;
  await page.locator('tbody tr').filter({hasText:'B.jpg'}).getByTitle('Eliminar registro').click();
  await page.getByRole('alertdialog').filter({hasText:'B.jpg'}).waitFor();
  await button(page,'Eliminar').click();
  await button(page,'Exportar CSV (1)').waitFor();
  release.resolve();
  await page.getByText('third.jpg',{exact:true}).waitFor();
  assert.equal(await page.locator('tbody tr').count(),2);
  assert.equal(await page.getByText('B.jpg',{exact:true}).count(),0);
});

test('Validation issues are displayed once and legacy detail arrays remain readable', async t => {
  let count = 0;
  const message = 'Seleccione un parche de 64 por 64.';
  const page = await open(t,{predict:route=>route.fulfill({
    status:422, json:count++ ? {detail:[{loc:['body','file'],msg:'Falta el archivo'}]}
      : {detail:message,issues:[{field:'file',message}]}
  })});
  await nav(page,'Clasificador').click();
  await pick(page,'B.jpg',1);
  await button(page,'Clasificar imagen').click();
  const alert = page.getByRole('alert');
  assert.equal((await alert.textContent()).split(message).length,2);
  await button(page,'Clasificar imagen').click();
  await alert.filter({hasText:'Falta el archivo'}).waitFor();
});

test('A09 - a tied date after a POST can open a new last page', async t => {
  const tied = row('0','tied.jpg');
  let saved = false;
  const page = await open(t, {
    history(route) {
      if (new URL(route.request().url()).searchParams.get('cursor')==='after-1') {
        return route.fulfill({json:[tied]});
      }
      return route.fulfill({json:[history[1],history[0]],
        headers:saved ? {'X-Next-Cursor':'after-1'} : {}});
    },
    predict(route) {saved=true;return route.fulfill({json:tied});}
  });
  await nav(page,'Historial').click();
  await button(page,'Exportar CSV (2)').waitFor();
  assert.equal(await button(page,'Cargar más').count(),0);
  await nav(page,'Clasificador').click();
  await pick(page,'tied.jpg',0);
  await button(page,'Clasificar imagen').click();
  await button(page,'Exportar JSON').waitFor();
  await nav(page,'Historial').click();
  await button(page,'Cargar más').click();
  await button(page,'Exportar CSV (3)').waitFor();
  assert.equal(await page.getByText('tied.jpg',{exact:true}).count(),1);
});

test('A09 - refreshing a full window does not auto-load the next page', async t => {
  const latest = row('3','latest.jpg');
  let saved = false;
  const requests = [];
  const page = await open(t, {
    history(route) {
      const cursor = new URL(route.request().url()).searchParams.get('cursor');
      requests.push(cursor);
      if (cursor) return route.fulfill({json:[history[0], row('0','old.jpg')]});
      return route.fulfill({json:saved ? [latest,history[1]] : [history[1],history[0]],
        headers:{'X-Next-Cursor':saved ? 'new' : 'old'}});
    },
    predict(route) {saved=true;return route.fulfill({json:latest});}
  });
  await nav(page,'Historial').click();
  await button(page,'Cargar más').waitFor();
  await nav(page,'Clasificador').click();
  await pick(page,'latest.jpg',1);
  await button(page,'Clasificar imagen').click();
  await button(page,'Exportar JSON').waitFor();
  await nav(page,'Historial').click();
  await page.getByText('latest.jpg',{exact:true}).waitFor();
  assert.deepEqual(requests,[null,null]);
  await button(page,'Cargar más').click();
  await button(page,'Exportar CSV (4)').waitFor();
  assert.deepEqual(requests,[null,null,'new']);
  assert.equal(await page.locator('tbody tr').count(),4);
});

const views = [
  ['Resumen', 'resumen', '.mini-chart .selected'],
  ['Clasificador', 'clasificador', '.thumbs button'],
  ['Explorar categorías', 'explorador', '.gallery-card'],
  ['Laboratorio', 'laboratorio', '.recharts-surface'],
  ['Historial', 'historial', '.records tbody tr'],
];

async function checkA11y(page, label) {
  const findings = await page.evaluate(async () => {
    const { violations, incomplete } = await window.axe.run({
      runOnly: {type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']},
    });
    return {
      errors: violations.map(v => [v.id, v.nodes.slice(0,3).map(n => [n.target,n.failureSummary])]),
      manual: incomplete.map(v => v.id),
    };
  });
  assert.deepEqual(findings.errors, [], label + ' ' + JSON.stringify(findings.errors));
  return findings.manual;
}

test('A07 - both themes, responsive layout, whole patches and WCAG A/AA rules', async t => {
  const page = await open(t);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addScriptTag({path:'node_modules/axe-core/axe.min.js'});
  const manual = new Set();
  let layouts=0, scans=0;
  for (const theme of ['dark','light']) {
    if (theme==='light') await button(page,'Cambiar tema').click();
    await page.locator('html.'+theme).waitFor();
    for (const [name,slug,selector] of views) {
      await nav(page,name).click();
      await page.locator(selector).first().waitFor();
      await page.mouse.move(0,0);
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map(img => img.decode()));
      });
      for (const width of [320,375,700,701,768,1024,1050,1051,1440,1920]) {
        await page.setViewportSize({width,height:900});
        const label = [theme,slug,width].join('/');
        const state=await page.evaluate(async () => {
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          const accessible = [...document.querySelectorAll('nav a, main button, main a, header button, .engine')];
          return {
            overflow:document.documentElement.scrollWidth-innerWidth,
            clipped:accessible.filter(el=>{
              const r=el.getBoundingClientRect();
              return r.width<1 || r.left < -1 || r.right>innerWidth+1;
            }).map(el=>el.outerHTML.slice(0,90)),
            squares:[...document.querySelectorAll('.gallery-card img')].filter(img=>
              img.naturalWidth===64 && img.naturalHeight===64 && img.width===img.height &&
              getComputedStyle(img).objectFit==='contain').length,
            bar:document.querySelector('.mini-chart .selected i.test')?.getBoundingClientRect().width,
            animation:document.getAnimations().length,
          };
        });
        assert.equal(state.overflow,0,label);
        assert.deepEqual(state.clipped,[],label);
        assert.equal(state.animation,0,label);
        if (slug==='explorador') assert.equal(state.squares,10,label);
        if (slug==='resumen') assert.ok(state.bar>50,label);
        layouts++;
        if ([320,1440].includes(width)) {
          for (const id of await checkA11y(page,label)) manual.add(id);
          scans++;
        }
      }
    }
  }
  console.log({layouts, scans, manual:[...manual]});
});

test('A08 - keyboard, focus, reduced motion, URL and theme survive reload', async t => {
  const page=await open(t);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.keyboard.press('Tab');
  const skip=page.getByRole('link',{name:'Saltar al contenido'});
  assert.ok(await skip.evaluate(el=>el.matches(':focus-visible') && getComputedStyle(el).outlineStyle==='solid'));
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'contenido');
  await button(page,'Cambiar tema').press('Enter');
  for (const [name,slug,selector] of [...views.slice(1),views[0]]) {
    await nav(page,name).press('Enter');
    await page.locator(selector).first().waitFor();
    await page.locator('main h1:focus').waitFor();
    assert.equal(new URL(page.url()).hash,'#/'+slug);
    await page.reload();
    await page.locator(selector).first().waitFor();
    assert.equal(await nav(page,name).getAttribute('aria-current'),'page');
    assert.equal(await page.locator('html').getAttribute('class'),'light');
  }
  await nav(page,'Explorar categorías').press('Enter');
  await page.locator('.gallery-card').nth(1).press('Enter');
  await page.locator('.file-name').getByText('Forest.jpg').waitFor();
  await page.getByRole('tab',{name:'Individual'}).press('ArrowRight');
  await button(page,'Elegir lote').waitFor();
  const selected=page.waitForEvent('filechooser');
  await button(page,'Elegir lote').press('Enter');
  await (await selected).setFiles({name:'Forest.jpg',mimeType:'image/jpeg',buffer:await image(1)});
  await button(page,'Procesar lote').waitFor();
  await lot(page).press('ArrowLeft');
  await page.getByText('Forest.jpg',{exact:true}).waitFor();
  await page.reload();
  assert.equal(await page.locator('.file-name').textContent(),'');
  await page.goto(origin+'/#/inexistente');
  await page.waitForURL('**/#/resumen');
});

test('A08 - filters, dialog, safe default, escape and focus after delayed DELETE',async t=>{
  let deletes=0;
  const page=await open(t,{'history/2':async route=>{
    deletes++;
    await new Promise(resolve=>setTimeout(resolve,300));
    await route.fulfill({json:{ok:true}});
  }});
  await nav(page,'Historial').press('Enter');
  await page.getByRole('combobox').selectOption({label:'Bosques'});
  assert.equal(await page.locator('tbody tr').count(),1);
  const field=page.getByRole('searchbox',{name:'Buscar'});
  await field.fill('ninguna');
  await page.getByText('Sin coincidencias.').waitFor();
  await button(page,'Limpiar filtros').press('Enter');
  assert.ok(await field.evaluate(el=>el===document.activeElement));
  const remove=button(page,'Eliminar registro de B.jpg');
  await remove.press('Enter');
  const dialog=page.getByRole('alertdialog');
  await dialog.waitFor();
  assert.match(await dialog.innerText(),/B.jpg/);
  await dialog.locator('button:focus').waitFor();
  assert.ok(await button(page,'Cancelar').evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Escape');
  await page.locator('tbody button:focus').waitFor();
  assert.ok(await remove.evaluate(el=>el===document.activeElement));
  assert.equal(deletes,0);
  await page.keyboard.press('Enter');
  await dialog.waitFor();
  await button(page,'Eliminar').press('Enter');
  await remove.waitFor({state:'detached'});
  await page.locator('input[type=search]:focus').waitFor();
  assert.equal(deletes,1);
});

test('A08 - a route import failure preserves a pending batch key',async t=>{
  const keys=[];
  const page=await open(t,{batch(route){
    keys.push(route.request().headers()['idempotency-key']);
    if(keys.length===1)return route.abort();
    return route.fulfill({json:[{ok:true,result:history[1]}]});
  }});
  await page.route('**/assets/HistoryPage-*.js',r=>r.abort());
  await nav(page,'Clasificador').click();
  await lot(page).click();
  await page.locator('input[multiple]').setInputFiles({name:'B.jpg',mimeType:'image/jpeg',buffer:await image(1)});
  await button(page,'Procesar lote').press('Enter');
  await button(page,'Reintentar lote').waitFor();
  await nav(page,'Historial').click();
  await page.getByText('No se pudo cargar esta vista').waitFor();
  await nav(page,'Clasificador').click();
  await lot(page).click();
  await button(page,'Reintentar lote').press('Enter');
  await button(page,'Exportar CSV (1)').waitFor();
  assert.ok(keys[0] && keys.length===2 && keys[0]===keys[1]);
});

test('A01 - unreadable selection clears preview and EXIF does not rotate the displayed pixels',async t=>{
  const page=await open(t);
  await nav(page,'Clasificador').click();
  await pick(page,'A.jpg',0);
  const img=page.getByAltText('Imagen seleccionada');
  await img.evaluate(el=>el.decode());
  const reference=await img.screenshot();
  // APP1 TIFF, Orientation=6, en una copia efímera. Se conservan los mismos datos JPEG.
  const tag=Buffer.from('ffe100224578696600004d4d002a00000008000101120003000000010006000000000000','hex');
  const bytes=await image(0);
  const input=page.locator('input[type=file]:not([multiple])');
  await input.setInputFiles({name:'rotada.jpg',mimeType:'image/jpeg',
    buffer:Buffer.concat([bytes.subarray(0,2),tag,bytes.subarray(2)])});
  await page.getByText('rotada.jpg',{exact:true}).waitFor();
  await img.evaluate(el=>el.decode());
  assert.ok(reference.equals(await img.screenshot()),'Parche en orden físico de píxeles');
  await input.setInputFiles({name:'invalida.jpg',mimeType:'image/jpeg',buffer:Buffer.from('invalid')});
  await page.getByRole('alert').waitFor();
  assert.equal(await img.count(),0);
  assert.ok(await button(page,'Clasificar imagen').isDisabled());
});

test('A07/A08 - text equivalent, keyboard chart and announced engine state',async t=>{
  const page=await open(t);
  await nav(page,'Laboratorio').press('Enter');
  const chart=page.locator('.metric-chart [role=application]');
  await chart.waitFor();
  const rows=page.locator('.lab-table tbody tr');
  assert.equal(await rows.count(),8);
  assert.match(await page.locator('.lab-table tr.selected').innerText(),/R2/);
  await chart.focus();
  await page.keyboard.press('ArrowRight');
  await page.locator('.chart-tip').waitFor();
  const tip=await page.locator('.chart-tip').innerText();
  assert.match(tip,/Validación/);
  assert.match(tip,/Prueba/);
  const tree=await page.locator('body').ariaSnapshot();
  assert.match(tree,/Motor R2 conectado/);
  assert.match(tree,/Laboratorio neuronal/);
  assert.match(tree,/Arquitectura desplegada/);
  assert.match(tree,/HOG \+ regresión logística/);
});

test('A08 - batch and individual inference can overlap without sharing busy states',async t=>{
  const release=Promise.withResolvers(),sent=Promise.withResolvers();
  const page=await open(t,{
    async batch(route){
      sent.resolve();
      await release.promise;
      await route.fulfill({json:[{ok:true,result:history[1]}]});
    },
    predict:route=>route.fulfill({json:history[0]}),
  });
  await nav(page,'Clasificador').press('Enter');
  await pick(page,history[0].filename,0);
  await page.locator('.file-name span').waitFor();
  await lot(page).press('Enter');
  const input=page.locator('input[multiple]');
  const file={name:'B.jpg',mimeType:'image/jpeg',buffer:await image(1)};
  await input.setInputFiles(Array(13).fill(file));
  await page.getByRole('alert').filter({hasText:'12 imágenes'}).waitFor();
  assert.ok(await button(page,'Procesar lote').isDisabled());
  await input.setInputFiles(file);
  await button(page,'Procesar lote').press('Enter');
  await sent.promise;
  await page.getByText('Procesando lote…').waitFor();
  await page.getByRole('tab',{name:'Individual'}).press('Enter');
  await button(page,'Clasificar imagen').press('Enter');
  await button(page,'Exportar JSON').waitFor();
  assert.match(await page.locator('.inference [role=status]').innerText(),/Cultivos anuales/);
  await lot(page).press('Enter');
  assert.ok(await button(page,'Cambiar lote').isDisabled());
  release.resolve();
  await button(page,'Exportar CSV (1)').waitFor();
  await button(page,'Limpiar selección').press('Enter');
  assert.ok(await button(page,'Procesar lote').isDisabled());
  await page.getByRole('tab',{name:'Individual'}).press('Enter');
  assert.equal(JSON.parse(await download(page,'Exportar JSON')).filename,history[0].filename);
});
