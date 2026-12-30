// Abre AETERNA en un Chrome oculto y vacío (sin cuentas ni claves), pulsa sus botones en tamaño móvil y de escritorio y avisa si algo falla.
// Lo llama check-dev.ps1 con la API y la web ya arrancadas. Solo la prueba «servidor» habla con la API de verdad, y solo lee;
// las demás usan respuestas DEMO: ni Gemini, ni GitHub, ni la biblioteca. Nada sale de este PC.
const path = require('path');
const { chromium } = require('./lector-favoritos/node_modules/playwright-core');

const UI = process.env.AETERNA_UI || 'http://127.0.0.1:8080/';
const API = 'http://127.0.0.1:3000';
const TAMANOS = { móvil: { width: 390, height: 844 }, escritorio: { width: 1366, height: 850 } };
const REPO = 'demo/biblioteca';
const VIDEO = 'https://www.tiktok.com/@demo/video/7100000000000000001';
const ESPERA = 6000;

const cuando = new Date().toISOString();
const trabajo = (n, datos) => ({ id: `20260101-12000${n}-demo0${n}`, url: `https://www.tiktok.com/@demo/video/710000000000000000${n}`, createdAt: cuando, ...datos });
const colaDemo = () => [
  trabajo(1, { status: 'hecho', result: { title: 'DEMO hecho', topic: 'Skills y Claude Code', url: 'https://github.com/demo/1' } }),
  trabajo(2, { status: 'hecho', result: { title: 'DEMO para revisar', review: true, url: 'https://github.com/demo/2' } }),
  trabajo(3, { status: 'error', error: 'DEMO: fallo de prueba' }),
  trabajo(4, { status: 'procesando', note: 'DEMO en marcha' })
];

// Servidor DEMO: contesta con la misma forma que backend/server-v11.js y apunta lo que recibe.
const servidorDemo = (opciones = {}) => {
  const recibido = [];
  let cola = colaDemo();
  const responder = (metodo, ruta, cuerpo) => {
    if (ruta === '/api/github-auth/config' || ruta === '/api/drive-auth/config') return { configured: true, installUrl: 'https://github.com/apps/demo' };
    if (ruta === '/api/github-auth/status') return { connected: true, login: 'demo' };
    if (ruta === '/api/github-auth/repositories') return { repositories: [{ fullName: REPO, private: true }, { fullName: 'demo/otro' }], installUrl: 'https://github.com/apps/demo' };
    if (ruta === '/api/drive-auth/status') return { connected: true, displayName: 'DEMO Drive' };
    if (ruta === '/api/gemini-auth/status') return { connected: true };
    if (ruta === '/api/gemini-auth/connect') return { connected: true, sessionId: 'demo-gemini' };
    if (/-auth\/logout$/.test(ruta)) return { success: true };
    if (/-auth\/start$/.test(ruta)) return 'DEMO inicio de sesión';
    if (ruta === '/api/transcribe-url') return opciones.falla
      ? { success: false, error: 'DEMO: no se pudo leer' }
      : { success: true, transcription: 'DEMO texto transcrito', suggestedTitle: 'DEMO', platform: 'TikTok', model: 'demo' };
    if (ruta === '/api/jobs' && metodo === 'GET') return { success: true, jobs: cola };
    if (ruta === '/api/jobs') { const nuevo = { id: cuerpo.id, url: cuerpo.url, createdAt: cuando, status: 'pendiente' }; cola = [nuevo, ...cola]; return { success: true, job: nuevo }; }
    const [, id, accion] = ruta.match(/^\/api\/jobs\/([^/]+)\/(retry|remove|suggestions)$/) || [];
    if (accion === 'retry') { cola = cola.map(j => (j.id === id ? { ...j, status: 'pendiente', error: undefined } : j)); return { success: true }; }
    if (accion === 'remove') { cola = cola.filter(j => j.id !== id); return { success: true }; }
    if (accion === 'suggestions') return { success: true, counts: { relacionado: 1, tienes: 2, fuera: 3 }, suggestions: [{ url: `${VIDEO}9`, title: 'DEMO relacionado', reason: 'DEMO motivo' }] };
    return null;
  };
  const atender = async (route) => {
    const peticion = route.request();
    const ruta = new URL(peticion.url()).pathname;
    const cabeceras = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
    if (peticion.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cabeceras });
    const cuerpo = peticion.postDataJSON() || {};
    recibido.push({ que: `${peticion.method()} ${ruta}`, cuerpo });
    const r = responder(peticion.method(), ruta, cuerpo);
    if (r === null) return route.fulfill({ status: 404, headers: cabeceras, json: { error: `Ruta sin respuesta DEMO: ${ruta}` } });
    if (typeof r === 'string') return route.fulfill({ status: 200, headers: cabeceras, contentType: 'text/plain; charset=utf-8', body: r });
    return route.fulfill({ status: r.success === false ? 500 : 200, headers: cabeceras, json: r });
  };
  return { atender, recibido };
};

const exigir = (condicion, texto) => { if (!condicion) throw new Error(texto); };
const hasta = async (condicion, texto) => {
  const fin = Date.now() + ESPERA;
  while (!(await condicion())) { exigir(Date.now() < fin, texto); await new Promise(r => setTimeout(r, 50)); }
};

// Todo lo que se ve tiene que caber a lo ancho.
const cabe = async (page) => {
  const fuera = await page.evaluate(() => [
    ...(document.documentElement.scrollWidth > innerWidth ? ['la página entera'] : []),
    ...[...document.querySelectorAll('button, input, select, a, h1, h2, p')].filter(e => e.checkVisibility()).filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.left < -1 || r.right > innerWidth + 1); }).map(e => (e.innerText || e.ariaLabel || e.tagName).slice(0, 40))
  ]);
  exigir(!fuera.length, `se sale de la pantalla: ${fuera.join(', ')}`);
};

const PRUEBAS = {
  'servidor real': { real: true, async pasos({ page, vistos }) {
    await page.getByRole('button', { name: 'Conectar Gemini' }).waitFor();
    await hasta(() => ['/api/github-auth/config', '/api/drive-auth/config'].every(r => vistos.get(API + r) === 200), 'la web no recibe respuesta de la API');
    await page.getByText('Recuperando').first().waitFor({ state: 'detached' });
  } },
  'conectar cuentas': { async pasos({ page, pulsar, recibido }) {
    await pulsar('Conectar Gemini');
    await pulsar('Cancelar');
    await pulsar('Conectar Gemini');
    await page.getByLabel('Clave de Gemini').fill('clave-demo');
    await cabe(page);
    await pulsar('Conectar');
    await page.getByText('Gemini conectado').waitFor();
    exigir(recibido.some(r => r.que === 'POST /api/gemini-auth/connect' && r.cuerpo.apiKey === 'clave-demo'), 'no se envió la clave de prueba');
    for (const [boton, ruta] of [['Conectar GitHub', 'github'], ['Conectar Google Drive', 'drive']]) {
      await pulsar(boton);
      await page.waitForURL(`${API}/api/${ruta}-auth/start`);
      await page.goto(UI);
    }
    await page.getByRole('button', { name: 'Conectar GitHub' }).waitFor();
  } },
  'transcribir': { sesion: { gemini: true }, async pasos({ page, pulsar, movil }) {
    await page.getByText('Gemini conectado').waitFor();
    await page.getByLabel('Enlace de YouTube o TikTok').fill(VIDEO);
    await pulsar('Transcribir vídeo');
    await page.getByRole('region', { name: 'Texto transcrito' }).getByText('DEMO texto transcrito').waitFor();
    await cabe(page);
    const [descarga] = await Promise.all([page.waitForEvent('download'), pulsar('Descargar archivo')]);
    exigir(descarga.suggestedFilename() === 'transcripcion.txt', 'la descarga no es transcripcion.txt');
    await pulsar('Compartir');
    await hasta(() => page.evaluate(() => window.demoCompartido === 'DEMO texto transcrito'), 'Compartir no pasa el texto');
    if (movil) { await pulsar('Transcribir otro vídeo'); await page.getByLabel('Enlace de YouTube o TikTok').waitFor(); }
  } },
  'error al transcribir': { sesion: { gemini: true }, falla: true, async pasos({ page, pulsar, movil }) {
    await page.getByText('Gemini conectado').waitFor();
    await page.getByLabel('Enlace de YouTube o TikTok').fill(VIDEO);
    await pulsar('Transcribir vídeo');
    await page.getByText('DEMO: no se pudo leer').waitFor();
    if (movil) { await pulsar('Volver y reintentar'); await page.getByLabel('Enlace de YouTube o TikTok').waitFor(); }
  } },
  'cola': { sesion: { gemini: true, github: true, drive: true }, async pasos({ page, pulsar, recibido }) {
    const veces = (que) => recibido.filter(r => r.que === que).length;
    const cola = page.getByRole('list', { name: 'Vídeos en cola' });
    for (const estado of ['Hecho', 'Para revisar', 'Error', 'Procesando']) await cola.getByText(estado, { exact: true }).waitFor();
    await cabe(page);
    const antes = veces('GET /api/jobs');
    await pulsar('Actualizar', { exact: true });
    await hasta(() => veces('GET /api/jobs') > antes, 'Actualizar no consulta la cola');
    await pulsar('Ver relacionados', { primero: true });
    await pulsar('Añadir a la cola: DEMO relacionado');
    await page.getByText('Añadido', { exact: true }).waitFor();
    await hasta(() => recibido.some(r => r.que === 'POST /api/jobs' && r.cuerpo.url === `${VIDEO}9`), 'Añadir no manda el vídeo a la cola');
    await pulsar('Ocultar relacionados');
    await pulsar('Reintentar');
    await cola.getByText('DEMO: fallo de prueba').waitFor({ state: 'detached' });
    await pulsar('Quitar de la lista: DEMO hecho');
    await cola.getByText('DEMO hecho', { exact: true }).waitFor({ state: 'detached' });
    exigir(recibido.some(r => /\/remove$/.test(r.que)), 'Quitar no llega al servidor');
    const enlace = page.getByLabel('Enlace de YouTube o TikTok');
    await enlace.fill(`${VIDEO}5`);
    await enlace.press('Enter');
    await page.getByText('Guardado ✓').waitFor();
    await hasta(() => recibido.some(r => r.que === 'POST /api/jobs' && r.cuerpo.url === `${VIDEO}5` && r.cuerpo.repository === REPO), 'el enlace no llega a la cola');
    const listas = veces('GET /api/github-auth/repositories');
    await pulsar('Actualizar lista');
    await hasta(() => veces('GET /api/github-auth/repositories') > listas, 'Actualizar lista no consulta los repositorios');
    await page.getByLabel('Guardar esta transcripción en Google Drive').check();
    // Drive, GitHub y Gemini, en el orden en que salen en la pantalla.
    for (const texto of ['Google Drive conectado', 'GitHub conectado', 'Gemini conectado']) {
      await page.getByText(texto).waitFor();
      await pulsar('Desconectar', { primero: true });
      await page.getByText(texto).waitFor({ state: 'detached' });
    }
    await page.getByRole('button', { name: 'Conectar Gemini' }).waitFor();
  } },
  'compartir desde el móvil': { sesion: { gemini: true, github: true }, ruta: `?text=${encodeURIComponent(`Mira esto ${VIDEO}7`)}`, async pasos({ page, recibido }) {
    await page.getByText('Guardado ✓').waitFor();
    await hasta(() => recibido.some(r => r.que === 'POST /api/jobs' && r.cuerpo.url === `${VIDEO}7`), 'el vídeo compartido no llega a la cola');
  } }
};

const probar = async (navegador, nombre, tamano, sinProbar) => {
  const { pasos, sesion = {}, ruta = '', real, falla } = PRUEBAS[nombre];
  const contexto = await navegador.newContext({ viewport: TAMANOS[tamano], locale: 'es-ES', serviceWorkers: 'block', acceptDownloads: true });
  const problemas = [];
  const vistos = new Map();
  const { atender, recibido } = servidorDemo({ falla });
  try {
    contexto.setDefaultTimeout(ESPERA);
    await contexto.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(`${API}/`)) return real ? route.continue() : atender(route);
      if (url.startsWith(UI)) return route.continue();
      problemas.push(`ha intentado salir a ${new URL(url).origin}`);
      return route.abort();
    });
    await contexto.addInitScript(({ s, repo }) => {
      navigator.share = async ({ text }) => { window.demoCompartido = text; };
      if (sessionStorage.getItem('demo-listo') || !location.port) return;
      sessionStorage.setItem('demo-listo', 'si');
      if (s.gemini) localStorage.setItem('aeterna-gemini-session', 'demo-gemini');
      if (s.github) { localStorage.setItem('aeterna-github-session', 'demo-github'); localStorage.setItem('aeterna-github-repository', repo); }
      if (s.drive) localStorage.setItem('aeterna-drive-session', 'demo-drive');
    }, { s: sesion, repo: REPO });
    const page = await contexto.newPage();
    page.on('pageerror', e => problemas.push(`error de JavaScript: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error' && !(falla && /status of 500/.test(m.text()))) problemas.push(`consola: ${m.text()} ${m.location().url || ''}`.trim()); });
    page.on('response', r => vistos.set(r.url().split('?')[0], r.status()));
    const vigilar = async () => {
      for (const t of await page.locator('button:visible').evaluateAll(bs => bs.map(b => (b.ariaLabel || b.innerText).trim()))) sinProbar.vistos.add(t);
    };
    const pulsar = async (texto, { exact = texto === 'Conectar', primero = false } = {}) => {
      let boton = page.getByRole('button', { name: texto, exact });
      if (primero) boton = boton.first();
      await boton.waitFor();
      await vigilar();
      const etiqueta = await boton.evaluate(b => (b.ariaLabel || b.innerText).trim());
      await boton.click();
      sinProbar.pulsados.add(etiqueta);
    };
    await page.goto(UI + ruta);
    await page.getByRole('heading', { name: 'AETERNA' }).waitFor();
    await pasos({ page, pulsar, recibido, vistos, movil: tamano === 'móvil' });
    await new Promise(r => setTimeout(r, 400)); // errores que llegan justo después
    await vigilar();
    await cabe(page);
  } catch (error) {
    problemas.push(error.message.split('\n').slice(0, 3).map(l => l.trim()).join(' '));
  } finally {
    await contexto.close();
  }
  return { nombre, tamano, problemas: [...new Set(problemas)] };
};

// Lo que la app guarda para abrirse sin conexión: si falta un archivo, la app instalada no se actualiza.
const probarArchivos = async () => {
  const problemas = [];
  const leer = async (ruta) => {
    const r = await fetch(new URL(ruta, UI));
    if (!r.ok) problemas.push(`falta ${ruta} (${r.status})`);
    return r.ok ? r.text() : '';
  };
  const lista = (await leer('sw.js')).match(/CORE_ASSETS = \[([\s\S]*?)\]/)?.[1].match(/"[^"]+"/g)?.map(t => JSON.parse(t)) || [];
  if (!lista.length) problemas.push('sw.js no tiene la lista de archivos sin conexión');
  await Promise.all(lista.map(leer));
  try { await Promise.all((JSON.parse(await leer('manifest.webmanifest')).icons || []).map(i => leer(i.src))); } catch (_) { problemas.push('manifest.webmanifest no se puede leer'); }
  // La web usa assets/app.js ya compilado: si no sale de src/, se estaría probando una versión antigua.
  const raiz = path.join(__dirname, '..');
  const { outputFiles } = await require(path.join(raiz, 'node_modules', 'esbuild')).build({ entryPoints: [path.join(raiz, 'src', 'app.jsx')], bundle: true, minify: true, format: 'iife', write: false, absWorkingDir: raiz });
  const igual = (t) => t.replace(/\r\n/g, '\n');
  if (igual(await leer('assets/app.js')) !== igual(outputFiles[0].text)) problemas.push('assets/app.js no corresponde a src/: ejecuta npm run build');
  return { nombre: 'archivos de la app', tamano: 'todos', problemas };
};

const main = async () => {
  const navegador = await chromium.launch({ channel: 'chrome', headless: true });
  const sinProbar = { vistos: new Set(), pulsados: new Set() };
  let resultados;
  try {
    const casos = Object.keys(PRUEBAS).flatMap(n => Object.keys(TAMANOS).map(t => probar(navegador, n, t, sinProbar)));
    resultados = await Promise.all([probarArchivos().catch(e => ({ nombre: 'archivos de la app', tamano: 'todos', problemas: [e.message.split('\n')[0]] })), ...casos]);
  } finally {
    await navegador.close();
  }
  for (const { nombre, tamano, problemas } of resultados) {
    console.log(`${problemas.length ? 'FALLO' : 'OK   '} ${nombre} (${tamano})`);
    problemas.forEach(p => console.log(`      - ${p}`));
  }
  const nuevos = [...sinProbar.vistos].filter(t => !sinProbar.pulsados.has(t) && !/^Quitar de la lista: /.test(t));
  if (nuevos.length) console.log(`AVISO botones que esta comprobación no pulsa: ${nuevos.join(', ')}`);
  const fallos = resultados.filter(r => r.problemas.length).length;
  console.log(fallos ? `WEB CON FALLOS: ${fallos} de ${resultados.length} pruebas` : `WEB OK: ${resultados.length} pruebas`);
  process.exitCode = fallos ? 1 : 0;
};

main().catch((error) => { console.log(`FALLO La comprobación no ha podido empezar: ${error.message.split('\n')[0]}`); process.exitCode = 1; });
