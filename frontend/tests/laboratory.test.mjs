// El lanzador tests/run_lab_browser.py asigna puerto e historial desechables.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = process.env.EUROSAT_LAB_TEST_URL;
assert.match(url ?? '', /^http:\/\/127\.0\.0\.1:\d+$/, 'Usa tests/run_lab_browser.py');
let browser;
before(async () => {
  const executablePath = process.env.EUROSAT_BROWSER;
  browser = await chromium.launch(executablePath ? {executablePath} : {channel:'msedge'});
  console.log('Chromium', browser.version());
});
after(async () => browser?.close());

const role = (p, type, name) => p.getByRole(type, {name, exact:true});
const tab = (p, name) => role(p, 'tab', name);
const button = (p, name) => role(p, 'button', name);
const field = (p, name) => role(p, 'combobox', name);
const table = (p, name) => role(p, 'table', name);
const settle = p => p.evaluate(async () => {
  await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});

async function open(t, prepare, scale = 1) {
  const viewport = {width:1440 / scale, height:960 / scale};
  const p = await browser.newPage({viewport, deviceScaleFactor:scale, reducedMotion:'reduce'});
  const errors = [];
  p.on('pageerror', error => errors.push(error.name));
  p.setDefaultTimeout(7000);
  t.after(async () => {
    await p.close();
    assert.deepEqual(errors, []);
  });
  await prepare?.(p);
  await p.goto(url + '/#/laboratorio');
  await tab(p, 'Experimentos').click();
  await p.getByText('Catálogo histórico').waitFor();
  return p;
}

async function capture(p, name, locator) {
  if (process.env.EUROSAT_CAPTURE !== '1') return;
  assert.equal(await p.locator('.exp-samples').count(), 0);
  await p.mouse.move(0,0);
  await settle(p);
  const path = '../docs/evidencias/fase-04-1/' + name + '.png';
  if (locator) await locator.screenshot({path, animations:'disabled'});
  else await p.screenshot({path, animations:'disabled', fullPage:true});
}

test('4.1 · catálogo, semillas, particiones, procedencia y mediciones', async t => {
  const p = await open(t);
  const system = field(p, 'Sistema');
  const run = field(p, 'Ejecución y semilla');
  const values = p.locator('.exp-selection dd');
  assert.equal(await system.locator('option').count(), 8);
  assert.equal(await run.inputValue(), 'R2-2');
  assert.equal(await values.first().innerText(), '0,983115');
  assert.equal(await values.last().innerText(), '0,981552');
  await p.getByText(/Procedencia y huellas/).click();
  for (const hash of [/^de57603b/, /^9256d8a8/, /^82e0102d/]) await p.getByText(hash).waitFor();
  await p.getByText(/Procedencia y huellas/).click();
  await p.getByText(/Métricas por ejecución y dispersión/).click();
  assert.equal(await table(p, 'Resultados por semilla de R2 en Prueba').locator('tbody tr').count(), 9);
  await capture(p, 'semillas', p.locator('.exp-catalog'));
  await field(p, 'Partición').selectOption('val');
  await p.getByText(/4006 aciertos y 48 errores/).waitFor();
  assert.equal(await values.first().innerText(), '0,987612');
  await run.selectOption('R2-0');
  await p.getByText(/Detalle no disponible/).waitFor();
  assert.equal(await p.locator('.confusion').count(), 0);
  await system.selectOption('B0');
  assert.equal(await run.locator('option').count(), 1);
  await field(p, 'Métrica agregada').selectOption('ece_15');
  assert.equal(await table(p, 'ECE · 15 intervalos por sistema').locator('tbody tr').count(), 8);
  const timings = table(p, 'Comparación de latencias en milisegundos');
  await timings.getByText('54,769').waitFor();
  await field(p, 'Estadístico de latencia').selectOption('p95_ms');
  await timings.getByText('63,143').waitFor();
});

test('4.1 · matriz por teclado, filtros, vectores y navegación de páginas', async t => {
  let requests = 0;
  const p = await open(t, p => p.on('request', r => {
    if (r.url().includes('/predictions?')) requests++;
  }));
  await p.getByText(/3985 aciertos y 65 errores/).waitFor();
  assert.equal(requests, 0);
  const cells = p.locator('.confusion button');
  assert.equal(await cells.count(), 100);
  const count = Number(await cells.first().textContent());
  const support = Number(await p.locator('.confusion tbody tr:first-child td:last-child').textContent());
  await button(p, 'Porcentaje por fila').click();
  assert.equal(parseFloat((await cells.first().innerText()).replace(',', '.')), Number((100 * count / support).toFixed(2)));
  await button(p, 'Recuentos').click();
  await cells.first().press('ArrowRight');
  assert.ok(await cells.nth(1).evaluate(e => e === document.activeElement));
  await p.keyboard.press('Home');
  await p.keyboard.press('Enter');
  const rows = table(p, 'Predicciones individuales').locator('tbody tr');
  await rows.first().waitFor();
  assert.equal(await field(p, 'Clase real').inputValue(), '0');
  assert.equal(await field(p, 'Clase predicha').inputValue(), '0');
  await p.getByText('1–20 de ' + count + ' predicciones').waitFor();
  await p.getByLabel('Solo errores').check();
  await p.getByText(/No hay predicciones/).waitFor();
  await button(p, 'Limpiar filtros').click();
  await p.getByText('1–20 de 4050 predicciones').waitFor();
  await p.getByLabel('Solo errores').check();
  await p.getByText('1–20 de 65 predicciones').waitFor();
  await rows.first().getByText('Ver puntuaciones').click();
  assert.equal(await rows.first().locator('li').count(), 10);
  const ids = () => rows.locator('code').allTextContents();
  const first = await ids();
  assert.ok(first.length === 20 && first.every(id => /^[a-f0-9]{64}$/.test(id)));
  await button(p, 'Siguiente').click();
  await p.getByText('21–40 de 65 predicciones').waitFor();
  assert.equal(new Set([...first,...await ids()]).size, 40);
  for (const name of ['Curvas','Matriz y errores','Vista general','Experimentos']) await tab(p,name).click();
  await p.getByText('21–40 de 65 predicciones').waitFor();
  await button(p, 'Anterior').click();
  await p.getByText('1–20 de 65 predicciones').waitFor();
  assert.ok(JSON.stringify(first) === JSON.stringify(await ids()));
  await field(p, 'Partición').selectOption('val');
  await p.getByText(/4006 aciertos/).waitFor();
  assert.equal(await rows.count(), 0);
});

test('4.1 · respuesta tardía y recuperación de una matriz incompatible', async t => {
  const held = Promise.withResolvers(), release = Promise.withResolvers();
  let attempt = 0;
  const p = await open(t, p => p.route('**/R2-2-test/confusion', async route => {
    const response = await route.fetch();
    if (++attempt === 1) {
      held.resolve();
      await release.promise;
      return route.fulfill({response});
    }
    if (attempt === 2) {
      const data = await response.json();
      data.counts[0][0]++;
      return route.fulfill({response, json:data});
    }
    return route.fulfill({response});
  }));
  await held.promise;
  await field(p, 'Partición').selectOption('val');
  await p.getByText(/4006 aciertos/).waitFor();
  release.resolve();
  await settle(p);
  assert.equal(await p.getByText(/3985 aciertos/).count(), 0);
  await field(p, 'Partición').selectOption('test');
  await p.getByText(/Los resultados agregados siguen disponibles/).waitFor();
  assert.equal(await table(p, 'F1 macro por sistema').locator('tbody tr').count(), 8);
  await button(p, 'Reintentar').click();
  await p.getByText(/3985 aciertos/).waitFor();
});

test('4.1 · un corte de red en las curvas permite reintentar sin perder la selección', async t => {
  const p = await open(t, p => p.route('**/R2-2/curves', route => route.abort(), {times:1}));
  await field(p, 'Partición').selectOption('val');
  await tab(p, 'Curvas').click();
  await p.getByText(/No se pudo cargar las curvas/).waitFor();
  await button(p, 'Reintentar').click();
  await p.getByText('Tabla de épocas y recursos').waitFor();
  assert.equal(await field(p, 'Partición').inputValue(), 'val');
});

test('4.1 · curvas originales, calibración y datos ausentes', async t => {
  const p = await open(t);
  await tab(p, 'Curvas').click();
  const dots = p.locator('.recharts-line-dot');
  await dots.nth(39).waitFor();
  await capture(p, 'curvas', p.locator('section').filter({hasText:'Curvas de entrenamiento'}).last());
  await field(p, 'Métrica de la curva').selectOption('accuracy');
  await field(p, 'Series').selectOption('train');
  await tab(p, 'Calibración').click();
  await tab(p, 'Curvas').click();
  assert.equal(await field(p, 'Métrica de la curva').inputValue(), 'accuracy');
  assert.equal(await field(p, 'Series').inputValue(), 'train');
  await settle(p);
  assert.equal(await dots.count(), 20);
  await field(p, 'Métrica de la curva').selectOption('f1_macro');
  assert.ok(await field(p, 'Series').isDisabled());
  assert.equal(await field(p, 'Series').inputValue(), 'val');
  await p.getByText('Tabla de épocas y recursos').click();
  assert.equal(await table(p, 'Valores originales por época').locator('tbody tr').count(), 20);
  await tab(p, 'Calibración').click();
  await p.locator('.exp-plots .recharts-surface').nth(1).waitFor();
  await p.getByText('Tabla de intervalos').click();
  assert.equal(await table(p, 'Calibración por intervalo').locator('tbody tr').count(), 15);
  await field(p, 'Partición').selectOption('val');
  await p.getByText(/Sin calibración registrada/).waitFor();
  assert.equal(await p.locator('.exp-plots').count(), 0);
});

test('4.1 · área de lectura equivalente al 200 % y foco en la última columna', async t => {
  const p = await open(t, undefined, 2);
  await p.getByText(/Procedencia y huellas/).click();
  await p.getByText(/Métricas por ejecución y dispersión/).click();
  for (const name of ['Curvas','Calibración','Matriz y errores']) {
    await tab(p,name).press('Enter');
    if (name === 'Matriz y errores') {
      await button(p, 'Porcentaje por fila').click();
      await p.locator('.confusion button').first().press('End');
      const focus = p.locator('.confusion button:focus');
      await focus.waitFor();
      assert.match(await focus.getAttribute('aria-label'), /predicción 9/);
      assert.ok(await focus.evaluate(e => {
        const rect = e.getBoundingClientRect();
        return document.elementFromPoint(rect.x + rect.width/2, rect.y + rect.height/2) === e;
      }));
    } else {
      await p.getByText(name === 'Curvas' ? 'Tabla de épocas y recursos' : 'Tabla de intervalos').click();
    }
    await settle(p);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
});

test('4.1 · ambos temas, accesibilidad y adaptación', async t => {
  const p = await open(t);
  await p.addScriptTag({path:'node_modules/axe-core/axe.min.js'});
  const manual = new Set();
  let layouts = 0, scans = 0;
  for (const theme of ['dark','light']) {
    if (theme === 'light') await button(p, 'Cambiar tema').click();
    await p.locator('html.' + theme).waitFor();
    for (const [name, visible] of [
      ['Matriz y errores','.confusion'], ['Curvas','.recharts-line-dot'],
      ['Calibración','.exp-plots .recharts-surface'], ['Muestras','.exp-samples code'],
    ]) {
      await tab(p, name === 'Muestras' ? 'Matriz y errores' : name).click();
      if (name === 'Muestras') await button(p, 'Explorar predicciones').click();
      await p.locator(visible + ':visible').first().waitFor();
      for (const width of [1440, 1051, 1050, 1024, 768, 701, 700, 375, 320, 1920]) {
        await p.setViewportSize({width, height:960});
        await p.mouse.move(0,0);
        await settle(p);
        const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(overflow <= 1, [theme, name, width, overflow].join(' '));
        layouts++;
        if (width === 1440 && theme === 'dark' && name === 'Matriz y errores') {
          await capture(p, 'laboratorio');
        }
        if (width === 1440 && theme === 'light' && name === 'Calibración') {
          await capture(p, 'calibracion', p.locator('section').filter({hasText:'Calibración descriptiva'}).last());
        }
        if (width === 375 && theme === 'light' && name === 'Matriz y errores') {
          await capture(p, 'movil', p.locator('.exp-catalog'));
        }
        if (width !== 1440 && width !== 320) continue;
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
      if (name === 'Muestras') await button(p, 'Ocultar predicciones').click();
    }
  }
  console.log({layouts, scans, manual:[...manual]});
});
