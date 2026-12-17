// Ejecutar mediante tests/run_lab_browser.py --explanations. Solo se escribe en su historial temporal.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const url = process.env.EUROSAT_EXPLANATIONS_TEST_URL;
assert.match(url ?? '', /^http:\/\/127\.0\.0\.1:\d+$/, 'Usa el lanzador de integración con base temporal');
const reference = JSON.parse(await readFile('../tests/gradcam_r2.json', 'utf8'));
const validation = JSON.parse(await readFile('../tests/validation_r2.json', 'utf8'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const png = uri => Buffer.from(uri.split(',')[1], 'base64');
const source = i => readFile('../backend/assets/' + reference.examples[i].file);
const endpoint = url + '/api/explanations';
const history = async () => {
  const response = await fetch(url + '/api/history');
  assert.equal(response.status, 200);
  return response.json();
};

let browser;
before(async () => {
  assert.deepEqual(await history(), []);
  const executablePath = process.env.EUROSAT_BROWSER;
  browser = await chromium.launch(executablePath ? {executablePath} : {channel:'msedge'});
  console.log('Chromium', browser.version());
});
after(async () => browser?.close());

const button = (p, name) => p.getByRole('button', {name, exact:true});
const viewer = p => p.getByRole('region', {name:'Visor Grad-CAM'});
const target = p => p.getByRole('combobox', {name:'Clase objetivo'});
const opacity = p => p.getByRole('slider', {name:'Opacidad'});
const overlay = p => p.getByAltText('Superposición Grad-CAM', {exact:true});
const start = async p => button(p,'Abrir visor Grad-CAM').click();
const graphics = async p => {
  await overlay(p).waitFor();
  await overlay(p).evaluate(el => el.decode());
};
const settle = p => p.evaluate(async () => {
  await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});

async function open(t, scale = 1) {
  const p = await browser.newPage({
    viewport:{width:1440/scale,height:960/scale}, deviceScaleFactor:scale, reducedMotion:'reduce',
  });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  p.setDefaultTimeout(7000);
  t.after(async () => {
    await p.close();
    assert.deepEqual(errors, []);
  });
  await p.goto(url + '/#/clasificador');
  return p;
}

async function pick(p, index, bytes, filename) {
  await p.locator('input[type=file]:not([multiple])').setInputFiles({
    name:filename ?? reference.examples[index].file.split('/').at(-1),
    mimeType:'image/jpeg', buffer:bytes ?? await source(index),
  });
}
async function classify(p, index, bytes, filename) {
  await pick(p, index, bytes, filename);
  const pending = p.waitForResponse(url + '/api/predict');
  await button(p, 'Clasificar imagen').click();
  const predicted = await pending;
  assert.equal(predicted.status(), 200);
  await button(p,'Abrir visor Grad-CAM').waitFor();
  return predicted.json();
}

async function analyze(p) {
  const pending = p.waitForResponse(endpoint);
  await start(p);
  const response = await pending;
  assert.equal(response.status(), 200);
  assert.equal(response.headers()['cache-control'], 'no-store');
  await graphics(p);
  return response.json();
}

async function download(p, label) {
  const pending = p.waitForEvent('download');
  await button(p,label).click();
  const file = await pending;
  assert.match(file.suggestedFilename(), /^gradcam-\d-(mapa|superposicion|datos)\.(png|json)$/);
  return readFile(await file.path());
}

async function pixels(p, bytes) {
  return p.evaluate(async base64 => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + base64;
    await img.decode();
    if (img.width !== 64 || img.height !== 64) throw Error('Dimensiones inesperadas');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img,0,0);
    const rgba = ctx.getImageData(0,0,64,64).data;
    if (!rgba.every((value,i) => i%4 !== 3 || value === 255)) throw Error('Se esperaba una imagen opaca');
    return Array.from(rgba).filter((_,i) => i%4 !== 3);
  }, bytes.toString('base64'));
}

async function capture(p, name) {
  if (process.env.EUROSAT_CAPTURE !== '1') return;
  const previous = p.viewportSize();
  // En un recorte más alto que la ventana, Chromium captura también elementos
  // fijos que están fuera del área visible. Mantener el ancho CSS de la prueba.
  await p.setViewportSize({...previous, height:1900});
  await viewer(p).evaluate(el => el.scrollIntoView({block:'start'}));
  await p.mouse.move(0,0);
  await settle(p);
  await viewer(p).screenshot({path:'../docs/evidencias/fase-04-2/' + name + '.png', animations:'disabled'});
  await p.setViewportSize(previous);
}

test('R2 · diez predicciones, cien puntuaciones, 40960 valores FP32 y diez PNG por HTTP', async t => {
  const p = await open(t);
  let max = 0, matchingMaps = 0, matchingPNGs = 0;
  for (const [i, control] of reference.examples.entries()) {
    const prediction = await classify(p, i);
    const data = await analyze(p);
    assert.equal(data.input_sha256, control.input_sha256);
    assert.equal(data.pixel_sha256, control.pixel_sha256);
    assert.equal(data.provenance.checkpoint_sha256, reference.checkpoint_sha256);
    assert.deepEqual(data.provenance, prediction.provenance);
    assert.equal(data.winner_id, i);
    assert.equal(data.target_id, i);
    assert.equal(data.scores.length, 10);
    assert.deepEqual(data.scores, prediction.scores);
    for (const s of data.scores) max = Math.max(max, Math.abs(s.score - validation.examples[i].scores[s.class_id]));
    assert.deepEqual(data.native_shape, [7,7]);
    assert.deepEqual(data.shape, [64,64]);
    assert.equal(data.values.length, 64);
    assert.ok(data.values.every(row => row.length === 64 && row.every(x => Number.isFinite(x) && x >= 0 && x <= 1)));
    const values = Float32Array.from(data.values.flat());
    if (sha(values) === control.map_sha256) matchingMaps++;
    if (sha(png(data.gradcam)) === control.png_sha256) matchingPNGs++;
    assert.ok(data.gradcam === prediction.gradcam);
    assert.ok(await overlay(p).getAttribute('src') === data.gradcam);
    assert.equal(sha(Buffer.from(await pixels(p, png(data.original)))), control.pixel_sha256);
  }
  assert.equal((await history()).length, 10);
  assert.ok(max <= 1e-6);
  console.log({max, matchingMaps, matchingPNGs});
  // Las huellas binarias se fijaron en la máquina de referencia. En otros entornos
  // se cotejan siempre /predict y /explanations y el control numérico anterior.
  if (process.env.EUROSAT_EXACT_REFERENCE === '1') {
    assert.equal(matchingMaps, 10);
    assert.equal(matchingPNGs, 10);
  }
});

test('EXIF 6 · mismos píxeles físicos y distinta huella de archivo', async t => {
  const p = await open(t);
  const bytes = await source(0);
  const exif = Buffer.from('ffe100224578696600004d4d002a00000008000101120003000000010006000000000000','hex');
  const rotated = Buffer.concat([bytes.subarray(0,2), exif, bytes.subarray(2)]);
  await classify(p, 0, rotated, 'A.jpg');
  const data = await analyze(p);
  assert.equal(data.input_sha256, sha(rotated));
  assert.notEqual(data.input_sha256, reference.examples[0].input_sha256);
  assert.equal(data.pixel_sha256, reference.examples[0].pixel_sha256);
  await opacity(p).press('Home');
  assert.equal(sha(Buffer.from(await pixels(p,await download(p,'Superposición PNG')))),data.pixel_sha256);
});

test('Controles locales, exportaciones y restablecimiento sin nuevas inferencias', async t => {
  const p = await open(t);
  const requests = [];
  p.on('request', r => { if (r.method() === 'POST') requests.push(r.url()); });
  const before = await history();
  const prediction = await classify(p, 8);
  const data = await analyze(p);
  assert.equal(await opacity(p).inputValue(), '65');
  assert.equal(await target(p).locator('option').count(), 10);
  assert.equal(await target(p).inputValue(), '8');
  await capture(p, 'comparacion-65');
  const original = await pixels(p,png(data.original));
  const exported = () => download(p, 'Superposición PNG');
  assert.ok((await exported()).equals(png(prediction.gradcam)));

  await button(p,'Mapa').click();
  await viewer(p).getByAltText('Mapa de activación').waitFor();
  const heat = await pixels(p, await download(p,'Mapa PNG'));
  const clamp = n => Math.min(1,Math.max(0,n));
  const palette = data.values.flat().flatMap(v => [2*v,2*v-.5,1-2*v].map(c => 255*clamp(c)));
  assert.ok(heat.every((v,i) => Math.abs(v - palette[i]) <= 1));
  await capture(p,'mapa');
  await button(p,'Original').click();
  await viewer(p).getByAltText('Original RGB').waitFor();
  await button(p,'Superposición').click();
  await opacity(p).press('Home');
  assert.equal(await opacity(p).inputValue(),'0');
  assert.ok(Buffer.from(await pixels(p,await exported())).equals(Buffer.from(original)));
  await capture(p,'opacidad-0');
  await opacity(p).press('End');
  assert.equal(await opacity(p).inputValue(),'100');
  const full = await pixels(p,await exported());
  const intensities = data.values.flat();
  assert.ok(full.every((v,i) => {
    const a = intensities[Math.floor(i/3)];
    return Math.abs(v - Math.trunc(original[i]*(1-a) + palette[i]*a)) <= 1;
  }));
  const metadata = JSON.parse(await download(p,'Datos JSON'));
  assert.equal(metadata.opacity,1);
  for (const [key, value] of Object.entries(data)) {
    if (key === 'original' || key === 'gradcam') continue;
    assert.deepEqual(metadata[key], value, key);
  }
  for (const key of ['original','gradcam','filename']) assert.ok(!(key in metadata));
  await capture(p,'opacidad-100');

  await button(p,'Comparación').click();
  const frames = viewer(p).locator('img');
  const transforms = () => frames.evaluateAll(images => images.map(e => getComputedStyle(e).transform));
  const initial = await transforms();
  assert.equal(initial.length,2);
  await button(p,'Acercar').click();
  await settle(p);
  const enlarged = await transforms();
  assert.notDeepEqual(enlarged,initial);
  assert.equal(enlarged[0],enlarged[1]);
  const viewport = viewer(p).getByRole('group',{name:'Encuadre'}).first();
  await viewport.press('ArrowRight');
  await settle(p);
  const moved = await transforms();
  assert.notDeepEqual(moved,enlarged);
  assert.equal(moved[0],moved[1]);
  await viewport.scrollIntoViewIfNeeded();
  const box = await frames.first().boundingBox();
  await p.mouse.move(box.x + box.width/2, box.y + box.height/2);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width/2 + 22, box.y + box.height/2 + 15, {steps:5});
  await p.mouse.up();
  await settle(p);
  const dragged = await transforms();
  assert.notDeepEqual(dragged,moved);
  assert.equal(dragged[0],dragged[1]);
  await button(p,'Restablecer').click();
  await settle(p);
  assert.deepEqual(await transforms(),initial);
  assert.equal(await opacity(p).inputValue(),'65');
  assert.ok((await exported()).equals(png(prediction.gradcam)));
  await button(p,'Cerrar visor').click();
  await start(p);
  await graphics(p);
  assert.deepEqual(requests,[url + '/api/predict',endpoint]);
  const after = await history();
  assert.equal(after.length,before.length + 1);
  assert.equal(after[0].id,prediction.id);
});

test('Respuesta tardía de otra clase y cambio de archivo con el mismo nombre', {timeout:30000}, async t => {
  const p = await open(t);
  const previous = await history();
  await classify(p,8,undefined,'parche.jpg');
  const winner = await analyze(p);
  const held = Promise.withResolvers(), release = Promise.withResolvers(), finished = Promise.withResolvers();
  await p.route(endpoint, async route => {
    const response = await route.fetch();
    held.resolve();
    await release.promise;
    await route.fulfill({response});
    finished.resolve();
  }, {times:1});
  await target(p).selectOption('3');
  await held.promise;
  const alternative = p.waitForResponse(endpoint);
  await target(p).selectOption('0');
  const data = await (await alternative).json();
  await graphics(p);
  release.resolve();
  await finished.promise;
  await settle(p);
  assert.equal(data.winner_id,8);
  assert.equal(data.target_id,0);
  assert.deepEqual(data.scores,winner.scores);
  assert.notDeepEqual(data.values,winner.values);
  assert.ok(await overlay(p).getAttribute('src') === data.gradcam);
  assert.equal(JSON.parse(await download(p, 'Datos JSON')).target_id,0);

  const delayed = Promise.withResolvers(), unblock = Promise.withResolvers(), done = Promise.withResolvers();
  await p.route(endpoint, async route => {
    const response = await route.fetch();
    delayed.resolve();
    await unblock.promise;
    await route.fulfill({response});
    done.resolve();
  }, {times:1});
  await target(p).selectOption('1');
  await delayed.promise;
  await classify(p,9,undefined,'parche.jpg');
  const next = await analyze(p);
  unblock.resolve();
  await done.promise;
  await settle(p);
  assert.equal(await target(p).inputValue(),'9');
  assert.equal(next.input_sha256,reference.examples[9].input_sha256);
  assert.ok(await overlay(p).getAttribute('src') === next.gradcam);
  assert.equal((await history()).length,previous.length+2);
});

test('Rechazo de otra identidad y recuperación de una interrupción de red', async t => {
  const p = await open(t);
  const prior = await history();
  const prediction = await classify(p,4);
  let calls = 0;
  await p.route(endpoint, async route => {
    if (++calls === 1) return route.abort();
    const response = await route.fetch();
    const data = await response.json();
    data.input_sha256 = reference.examples[3].input_sha256;
    return route.fulfill({response, json:data});
  }, {times:2});
  await start(p);
  const retry = button(p, 'Reintentar explicación');
  await retry.waitFor();
  await retry.click();
  await retry.waitFor();
  assert.equal(calls,2);
  assert.equal(await overlay(p).count(),0);
  assert.ok(await p.getByAltText('Mapa Grad-CAM',{exact:true}).getAttribute('src') === prediction.gradcam);
  await retry.click();
  await graphics(p);
  assert.ok(await overlay(p).getAttribute('src') === prediction.gradcam);
  assert.equal((await history()).length,prior.length+1);
});

test('Una composición ajena válida no sustituye la de la clase solicitada', async t => {
  const p = await open(t);
  await classify(p, 8);
  const initial = await analyze(p);
  await p.route(endpoint, async route => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({response, json:{...data, gradcam:initial.gradcam}});
  }, {times:1});
  await target(p).selectOption('3');
  await p.getByText(/La superposición recibida no corresponde/).waitFor();
  assert.equal(await overlay(p).count(),0);
  assert.equal(await button(p,'Datos JSON').count(),0);
  await button(p,'Reintentar explicación').click();
  await graphics(p);
  assert.equal(await target(p).inputValue(),'3');
  assert.ok(await overlay(p).getAttribute('src') !== initial.gradcam);
});

test('Cambio de objetivo conserva la predicción y las puntuaciones para las diez clases', async t => {
  const p = await open(t);
  const previous = await history();
  await classify(p,8);
  const winner = await analyze(p);
  await button(p, 'Cambiar tema').click();
  const ids = new Set([winner.analysis_id]);
  for (const i of [3,0,1,2,4,5,6,7,9]) {
    const pending = p.waitForResponse(endpoint);
    await target(p).selectOption(String(i));
    const data = await (await pending).json();
    await graphics(p);
    assert.equal(data.target_id,i);
    assert.equal(data.winner_id,8);
    assert.equal(data.pixel_sha256,winner.pixel_sha256);
    assert.deepEqual(data.scores,winner.scores);
    assert.ok(await overlay(p).getAttribute('src') === data.gradcam);
    ids.add(data.analysis_id);
    if (i === 3) await capture(p,'objetivo-3');
    if (i === 0) {
      assert.ok(data.constant && data.values.every(row => row.every(value => value === 0)));
      assert.ok(data.original === data.gradcam);
      await p.getByText('Mapa constante.').waitFor();
      await capture(p,'constante');
    }
  }
  assert.equal(ids.size,10);
  assert.equal((await history()).length,previous.length+1);
});

test('Ambos temas, modos de visualización, teclado, movimiento reducido y tamaños adaptables', async t => {
  const p = await open(t);
  await classify(p,7);
  await analyze(p);
  await p.addScriptTag({path:'node_modules/axe-core/axe.min.js'});
  const manual = new Set();
  let layouts = 0, scans = 0;
  for (const theme of ['dark','light']) {
    if (theme === 'light') await button(p,'Cambiar tema').click();
    await p.locator('html.' + theme).waitFor();
    for (const name of ['Comparación','Mapa','Superposición','Original']) {
      await button(p,name).press('Enter');
      assert.equal(await button(p,name).getAttribute('aria-pressed'),'true');
      for (const width of [1440,1051,1050,1024,768,701,700,375,320,1920]) {
        await p.setViewportSize({width,height:960});
        await settle(p);
        const bounds = await viewer(p).evaluate(el => {
          const clipped = [...el.querySelectorAll('button,select,input')].filter(control => {
            const box = control.getBoundingClientRect();
            return box.left < -1 || box.right > innerWidth+1;
          });
          const images = [...el.querySelectorAll('img')].map(img => img.getBoundingClientRect());
          return {
            overflow:document.documentElement.scrollWidth - innerWidth,
            clipped:clipped.length,
            square:images.length > 0 && images.every(rect => rect.width > 0 && Math.abs(rect.width-rect.height)<1),
          };
        });
        assert.ok(bounds.overflow <= 1 && !bounds.clipped && bounds.square,
          [theme, name, width, JSON.stringify(bounds)].join(' '));
        layouts++;
        if (width === 375 && ((theme === 'dark' && name === 'Mapa') ||
          (theme === 'light' && name === 'Comparación'))) await capture(p,'movil-' + theme);
        if (width !== 1440 && width !== 320) continue;
        await p.mouse.move(0,0);
        const report = await p.evaluate(async () => {
          const {violations, incomplete} = await window.axe.run({
            runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']},
          });
          return {
            errors:violations.map(v => [v.id,v.nodes.slice(0,2).map(n => [n.target,n.failureSummary])]),
            manual:incomplete.map(v => v.id),
          };
        });
        assert.deepEqual(report.errors, [], [theme,name,width,JSON.stringify(report.errors)].join(' '));
        report.manual.forEach(id => manual.add(id));
        scans++;
      }
    }
  }
  console.log({layouts, scans, manual:[...manual]});
});

test('Área equivalente al 200 % con acceso por teclado', async t => {
  const p = await open(t,2);
  await classify(p,0);
  await button(p,'Abrir visor Grad-CAM').press('Enter');
  await graphics(p);
  await button(p,'Acercar').press('Enter');
  await opacity(p).press('ArrowLeft');
  assert.equal(await opacity(p).inputValue(),'64');
  await button(p,'Restablecer').press('Enter');
  assert.equal(await opacity(p).inputValue(),'65');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await button(p,'Cerrar visor').press('Enter');
  assert.equal(await overlay(p).count(),0);
  assert.equal(await button(p,'Abrir visor Grad-CAM').getAttribute('aria-expanded'),'false');
  assert.ok(await button(p,'Abrir visor Grad-CAM').evaluate(el => document.activeElement === el));
});
