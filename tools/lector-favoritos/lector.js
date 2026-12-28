#!/usr/bin/env node
// Lector de Favoritos de TikTok para AETERNA. Funciona solo en la Orange Pi, sin Claude (ver INSTALAR.md).
//   node lector.js preparar                      (PC, con ventana) entras en TikTok una vez con el código QR
//   node lector.js leer [--primeros N | --dias N]  prueba: lee Favoritos y dice qué mandaría, sin mandar nada
//   node lector.js leer … --enviar                 añade los nuevos a la cola de la biblioteca (Render los transcribe)
//   node lector.js desbloquear                   reanuda tras una parada por bloqueo de TikTok (solo si lo dice el usuario)
//   node lector.js estado                        resultado de la última ejecución
// La sesión de TikTok (sesion.json) equivale a una contraseña: nunca en Git ni en la carpeta sincronizada con Drive.
// La cola se escribe con una clave propia que solo abre el repositorio de la biblioteca; AETERNA y GitHub no se abren aquí.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { newJob, jobPath, serialize, JOB_ID_RE } = require('../../backend/job-queue');
const { idDeEnlace, idTrabajo, buscarCorte, registroVacio, planificar, decidir, recientes, temaDe, fechaPublicacion, MARGEN_ANTIGUOS } = require('./logica');

const DATOS = process.env.AETERNA_LECTOR_DIR || (process.platform === 'win32'
  ? path.join(process.env.LOCALAPPDATA || os.homedir(), 'AETERNA-lector')
  : path.join(os.homedir(), '.local', 'share', 'aeterna-lector'));
const BIBLIOTECA = process.env.AETERNA_BIBLIOTECA || 'git@github.com:GUSL1GHT/AETERNA-TRANSCRIPTS.git';
const RAMA = 'main';
const TIEMPO_MAXIMO_MS = Number(process.env.AETERNA_LECTOR_MAX_MS || 10 * 60 * 1000);
const PREPARAR_MAX_MS = Number(process.env.AETERNA_PREPARAR_MAX_MS || 30 * 60 * 1000);
const archivo = (nombre) => path.join(DATOS, nombre);

const leerJson = (nombre, porDefecto) => {
  let texto;
  try { texto = fs.readFileSync(archivo(nombre), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return porDefecto; throw e; }
  // Un registro dañado no puede pasar por «primera vez»: se para.
  try { return JSON.parse(texto); } catch (_) { throw new Aviso(`${nombre} está dañado; no se manda nada.`); }
};
const guardarJson = (nombre, datos, privado = false) => {
  fs.mkdirSync(DATOS, { recursive: true, mode: 0o700 });
  const temporal = `${archivo(nombre)}.tmp`;
  fs.writeFileSync(temporal, JSON.stringify(datos, null, 2), { mode: privado ? 0o600 : 0o644 });
  fs.renameSync(temporal, archivo(nombre));
  if (privado) { try { fs.chmodSync(archivo(nombre), 0o600); } catch (_) { /* Windows */ } }
};
const log = (...partes) => console.log(new Date().toISOString().slice(0, 19), ...partes);

const estado = (datos) => guardarJson('estado.json', { fecha: new Date().toISOString(), ...datos });

class Aviso extends Error {}
class Bloqueo extends Aviso {} // TikTok ha pedido algo: se para y no se vuelve a abrir hasta «desbloquear»

class FalloTikTok extends Aviso {} // TikTok no enseña Favoritos: a la segunda vez seguida también se para

const comprobarBloqueo = () => {
  const b = leerJson('bloqueo.json', null);
  if (b) throw new Aviso(`Lector parado desde ${b.fecha}: ${b.motivo} No se abre TikTok hasta que el usuario lo diga («desbloquear»).`);
};
const anotarBloqueo = (error) => {
  let parar = error instanceof Bloqueo;
  if (error instanceof FalloTikTok) {
    const seguidos = leerJson('fallos.json', { seguidos: 0 }).seguidos + 1;
    guardarJson('fallos.json', { seguidos });
    parar = seguidos >= 2;
  }
  if (parar) guardarJson('bloqueo.json', { fecha: new Date().toISOString(), motivo: error.message });
};

const cargarPlaywright = () => {
  try { return require('playwright-core'); } catch (_) {
    throw new Aviso('Falta playwright-core: ejecuta «npm install» en tools/lector-favoritos.');
  }
};

// Navegador: en Windows, el Chrome instalado (el usuario no usa Edge); en la Orange Pi, el Chromium del sistema. Nada se descarga.
const opcionesNavegador = (conVentana) => {
  const ejecutable = process.env.AETERNA_CHROMIUM
    || ['/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => process.platform !== 'win32' && fs.existsSync(p));
  return {
    headless: !conVentana,
    chromiumSandbox: true, // Playwright lo quita si no se pide
    ...(ejecutable ? { executablePath: ejecutable } : { channel: 'chrome' }),
    // En la Pi, perfil y caché van a /tmp (RAM, PrivateTmp): systemd los borra al terminar y no gastan la microSD.
    args: process.platform === 'win32' ? [] : [`--disk-cache-dir=${path.join(os.tmpdir(), 'cache')}`, '--disk-cache-size=1']
  };
};

// Solo enlaces: ni vídeo, ni imágenes, ni fuentes.
const bloquearPesados = async (context) => {
  await context.route('**/*', (route) => {
    const tipo = route.request().resourceType();
    return ['image', 'media', 'font'].includes(tipo) ? route.abort() : route.continue();
  });
};

// Al preparar, la verificación la hace el usuario en la ventana: ahí solo cuenta como bloqueo el tope de intentos.
const detectarBloqueo = async (page, soloIntentos = false) => page.evaluate((soloIntentos) => {
  // Con vídeos a la vista solo se miran los avisos emergentes: un título podría decir «inténtalo más tarde».
  const hayVideos = document.querySelector('[data-e2e="favorites-item"], [data-e2e="user-post-item"]');
  const texto = hayVideos ? [...document.querySelectorAll('[role="dialog"], [role="alert"]')].map(e => e.innerText).join('\n') : document.body?.innerText || '';
  if (/número máximo de intentos|maximum number of attempts|inténtalo (de nuevo )?más tarde|try again later|too many attempts/i.test(texto)) return 'TikTok ha bloqueado la entrada por demasiados intentos.';
  if (soloIntentos) return null;
  if (document.querySelector('#captcha-verify-container, [id*="captcha"], iframe[src*="captcha"]') || /verifica que eres|verificar identidad|verify (to continue|your identity)|drag the slider|arrastra el control/i.test(texto)) return 'TikTok pide una verificación.';
  return null;
}, soloIntentos);

// ── preparar ───────────────────────────────────────────────────────────────
// Un solo intento y una sola ventana. «sinVentana» sirve para recoger una sesión ya iniciada en el perfil.
const preparar = async ({ sinVentana = false } = {}) => {
  comprobarBloqueo();
  const { chromium } = cargarPlaywright();
  fs.mkdirSync(DATOS, { recursive: true, mode: 0o700 });
  const perfil = archivo('perfil-chrome');
  const context = await chromium.launchPersistentContext(perfil, { ...opcionesNavegador(!sinVentana), viewport: null });
  try {
    await guiarPreparacion(context, sinVentana ? 15000 : PREPARAR_MAX_MS - 60000);
  } catch (e) {
    if (/has been closed/i.test(e.message)) throw new Aviso('La ventana se cerró antes de terminar. Lo que ya hubieras iniciado se conserva; vuelve a ejecutar «preparar».');
    throw e;
  } finally {
    await context.close().catch(() => {}); // también si se agota el tiempo: el navegador no se queda abierto
  }
};

const guiarPreparacion = async (context, espera) => {
  // Solo se mira si existe la sesión, nunca su contenido.
  const dentro = async () => (await context.cookies('https://www.tiktok.com')).some(c => c.name === 'sessionid' && c.value);
  if (!(await dentro())) {
    const tiktok = context.pages()[0] || await context.newPage();
    await tiktok.goto('https://www.tiktok.com/login/qrcode', { waitUntil: 'domcontentloaded' });
    // El aviso de cookies tapa el QR: se rechazan las opcionales.
    await tiktok.getByRole('button', { name: /rechazar cookies opcionales|decline optional cookies/i }).click({ timeout: 12000 }).catch(() => {});
    console.log('\nSe ha abierto un Chrome vacío y aparte, solo para el lector.');
    console.log('Escanea el código QR con la app de TikTok del móvil y confirma la entrada en el móvil. Nada más.');
    console.log('No escribas contraseñas ni instales nada. La ventana se cierra sola al terminar.');
    const limite = Date.now() + espera;
    while (!(await dentro())) {
      if (Date.now() > limite) throw new Aviso('Tiempo agotado: TikTok sin iniciar sesión. Vuelve a ejecutar «preparar».');
      for (const p of context.pages()) {
        const bloqueo = await detectarBloqueo(p, true).catch(() => null); // la página puede estar navegando
        if (bloqueo) throw new Bloqueo(bloqueo);
      }
      await new Promise(r => setTimeout(r, 3000));
    }
  }
  log('TikTok: sesión iniciada.');
  const tiktokFinal = await context.newPage();
  await tiktokFinal.goto('https://www.tiktok.com/', { waitUntil: 'domcontentloaded' });
  await tiktokFinal.waitForTimeout(5000);
  const usuario = await tiktokFinal.evaluate(() => {
    const enlace = document.querySelector('a[data-e2e="nav-profile"][href*="/@"]')
      || [...document.querySelectorAll('a[href*="/@"]')].find(a => /^(perfil|profile)$/i.test((a.textContent || a.getAttribute('aria-label') || '').trim()));
    return enlace ? (enlace.getAttribute('href').match(/\/@([^/?#]+)/) || [])[1] : null;
  });
  const nombre = usuario || leerJson('config.json', {}).usuario || '';
  guardarJson('sesion.json', await context.storageState(), true);
  guardarJson('config.json', { ...leerJson('config.json', {}), usuario: nombre.replace(/^@/, '') });
  if (!nombre) throw new Aviso('Sesión guardada, pero no he podido leer el usuario de TikTok: falta «usuario» en config.json.');
  console.log(`Listo. Usuario: @${nombre}. Sesión guardada en ${archivo('sesion.json')} (solo para ti; no la subas a ningún sitio).`);
};

// Id de un enlace corto (vm.tiktok.com), con caché; null si no se puede resolver.
const resolverCorto = async (corto, cache) => {
  if (cache[corto]) return cache[corto];
  await new Promise(r => setTimeout(r, 300));
  try {
    const r = await fetch(corto, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(15000) });
    const id = idDeEnlace(r.headers.get('location') || '');
    if (id) { cache[corto] = id; guardarJson('enlaces-cortos.json', cache); }
    return id;
  } catch (_) { return null; }
};

// ── biblioteca y cola ──────────────────────────────────────────────────────
const git = (args, cwd) => {
  const clave = archivo('clave-cola');
  const ssh = `ssh -i "${clave}" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 -o StrictHostKeyChecking=yes -o UserKnownHostsFile="${archivo('known_hosts')}"`;
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 120000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(fs.existsSync(clave) ? { GIT_SSH_COMMAND: ssh } : {}) } });
  } catch (e) { throw new Aviso(`No se pudo usar la biblioteca (git ${args[0]}): ${String(e.stderr || e.message).trim().slice(-250)}`); }
};

// La app solo mira los 30 trabajos más nuevos de la cola. Se deja margen para lo que el usuario comparta a mano.
const COLA_VISIBLE = 25;
const huecosEnCola = (raiz) => {
  const dir = path.join(raiz, 'cola');
  const nombres = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => JOB_ID_RE.test(n.replace(/\.json$/, ''))).sort().reverse() : [];
  const ultimo = nombres.findLastIndex((n) => {
    try { return JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')).status === 'pendiente'; } catch (_) { return false; }
  }); // el pendiente más antiguo que la app todavía alcanza a ver
  return Math.max(0, COLA_VISIBLE - (ultimo + 1));
};

// Ids de TikTok que ya están transcritos o en la cola. Los enlaces cortos se resuelven una vez y se guardan.
const idsConocidos = async (raiz) => {
  const cache = leerJson('enlaces-cortos.json', {});
  const urls = [];
  const recorrer = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { recorrer(p); continue; }
      if (/\.md$/i.test(e.name)) urls.push((fs.readFileSync(p, 'utf8').match(/\[Ver el v[ií]deo\]\(([^)\s]+)\)/i) || [])[1]); // solo el propio vídeo, no los que cita
      else if (path.basename(dir) === 'cola' && /\.json$/i.test(e.name)) {
        // De la cola cuentan los trabajos en marcha o hechos; los fallidos no están transcritos.
        try { const t = JSON.parse(fs.readFileSync(p, 'utf8')); if (t.status !== 'error') urls.push(t.url); } catch (_) { /* archivo ajeno */ }
      }
    }
  };
  recorrer(raiz);
  const ids = new Set();
  const sinResolver = [];
  let fallos = 0;
  for (const url of urls) {
    const corto = /^https?:\/\/((vm|vt)\.tiktok\.com|(www\.)?tiktok\.com\/t)\//i.test(url || '');
    // Tras 3 fallos seguidos no se pregunta más a TikTok en esta lectura.
    const id = idDeEnlace(url) || (corto ? cache[url] || (fallos < 3 ? await resolverCorto(url, cache) : null) : null);
    if (id) { ids.add(id); if (corto) fallos = 0; } else if (corto) { fallos++; sinResolver.push(url); }
  }
  return { ids: [...ids], sinResolver };
};

// Compara con la biblioteca actual y, con «enviar», añade los trabajos en un único commit: o entran todos o ninguno.
const ponerEnCola = async (candidatos, registro, enviar) => {
  // Sin la clave propia, git usaría la del usuario que ejecuta el lector.
  if (enviar && BIBLIOTECA.startsWith('git@') && !fs.existsSync(archivo('clave-cola'))) throw new Aviso('Falta la clave de la biblioteca (clave-cola); no se manda nada.');
  for (let intento = 1; ; intento++) {
    const copia = fs.mkdtempSync(path.join(os.tmpdir(), 'aeterna-cola-'));
    try {
      git(['clone', '--quiet', '--depth', '1', '--single-branch', '--branch', RAMA, BIBLIOTECA, copia]);
      const { ids, sinResolver } = await idsConocidos(copia);
      if (sinResolver.length > 3) { // uno o dos muertos no paran nada: como mucho se repite un vídeo
        const texto = `No se sabe qué vídeo es en ${sinResolver.length} enlaces cortos de la biblioteca (${sinResolver.slice(0, 3).join(', ')}): podría haber repetidos.`;
        if (enviar) throw new Aviso(`${texto} No se manda nada. Si un enlace ya no existe, apúntalo con "0" en enlaces-cortos.json.`);
        log(texto);
      }
      const faltan = candidatos.filter(f => decidir(f, { ...registro, biblioteca: ids }).accion === 'enviar');
      const nuevos = faltan.slice(0, huecosEnCola(copia)); // del más antiguo al más reciente; el resto espera
      const aplazados = faltan.slice(nuevos.length);
      if (!enviar || !nuevos.length) return { nuevos, aplazados };
      const base = Date.now();
      const rutas = nuevos.map((fav, i) => {
        const now = new Date(base + i * 1000); // mismo orden que en Favoritos
        const job = newJob({ id: idTrabajo(now, fav.id), url: fav.url, now });
        fs.mkdirSync(path.join(copia, 'cola'), { recursive: true });
        fs.writeFileSync(path.join(copia, jobPath(job.id)), serialize(job), { flag: 'wx' });
        return jobPath(job.id);
      });
      git(['add', '--', ...rutas], copia);
      git(['-c', 'user.name=AETERNA lector', '-c', 'user.email=lector@aeterna.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', `AETERNA: en cola ${nuevos.length} favoritos de TikTok`], copia);
      try { git(['push', '--quiet', 'origin', `HEAD:${RAMA}`], copia); } catch (e) {
        if (intento >= 3) throw e; // si otro guardó a la vez, se empieza de nuevo con la biblioteca al día
        log('La biblioteca ha cambiado o falló el envío; se repite.');
        continue;
      }
      return { nuevos, aplazados };
    } finally {
      fs.rmSync(copia, { recursive: true, force: true, maxRetries: 3 });
    }
  }
};

const ENLACE_VIDEO = /^https:\/\/www\.tiktok\.com\/@[\w.%-]+\/(video|photo)\/\d{8,25}$/;

// ── leer ───────────────────────────────────────────────────────────────────
const leerFavoritos = async (page, usuario) => {
  let respuesta;
  try {
    respuesta = await page.goto(`https://www.tiktok.com/@${encodeURIComponent(usuario)}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  } catch (e) {
    const sinInternet = /ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|NETWORK_CHANGED|ADDRESS_UNREACHABLE)/.test(e.message);
    throw new (sinInternet ? Aviso : FalloTikTok)(sinInternet ? 'No hay conexión a internet.' : `TikTok no carga: ${e.message.split('\n')[0]}`);
  }
  if (respuesta && respuesta.status() >= 400) throw new FalloTikTok(`TikTok responde con el error ${respuesta.status()}.`);
  await page.waitForTimeout(5000);
  if (/\/login/.test(new URL(page.url()).pathname)) throw new Bloqueo('TikTok pide iniciar sesión otra vez.');
  let bloqueo = await detectarBloqueo(page);
  if (bloqueo) throw new Bloqueo(bloqueo);
  const pestaña = page.locator('[data-e2e="favorites-tab"]').first();
  if (!(await pestaña.count())) throw new FalloTikTok('No encuentro la pestaña Favoritos (¿sesión caducada o TikTok ha cambiado la web?).');
  await pestaña.click();
  await page.waitForTimeout(4000);
  bloqueo = await detectarBloqueo(page);
  if (bloqueo) throw new Bloqueo(bloqueo);
  // TikTok puede quitar de la página lo que ya ha pasado: se va acumulando en orden.
  const acumulado = new Map();
  return async () => {
    const visibles = await page.evaluate(() => [...document.querySelectorAll('[data-e2e="favorites-item"] a[href*="/video/"], [data-e2e="favorites-item"] a[href*="/photo/"]')].map((a) => ({
      url: new URL(a.getAttribute('href'), location.href).href.split('?')[0],
      texto: (a.querySelector('img[alt]')?.getAttribute('alt') || a.getAttribute('title') || a.getAttribute('aria-label') || a.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 600)
    })));
    for (const f of visibles) if (ENLACE_VIDEO.test(f.url) && !acumulado.has(f.url)) acumulado.set(f.url, f);
    return [...acumulado.values()];
  };
};

// Lista guardada por el botón de Firefox (firefox/favoritos.js): no se abre TikTok.
const leerArchivo = (ruta) => {
  let datos;
  try { datos = JSON.parse(fs.readFileSync(ruta, 'utf8')); } catch (_) { throw new Aviso('No se puede leer el archivo de favoritos.'); }
  if (datos.formato !== 'aeterna-favoritos' || !Array.isArray(datos.favoritos)) throw new Aviso('Ese archivo no es una lista de favoritos de AETERNA.');
  if (datos.fin === 'maximo') throw new Aviso('La lectura se cortó antes de llegar al final del plazo; no se usa.');
  const favoritos = datos.favoritos.filter(f => ENLACE_VIDEO.test(f?.url)).map(f => ({ url: f.url, texto: String(f.texto || '').slice(0, 600) }));
  if (!favoritos.length) throw new Aviso('El archivo no trae ningún favorito.');
  return favoritos;
};

const leer = async ({ enviar, primeros, dias, desdeArchivo }) => {
  const registro = { ...registroVacio(), ...leerJson('registro.json', {}) };
  if (enviar && !registro.vistos.length && !primeros && !dias) throw new Aviso('Es el primer envío: falta «--primeros N» o «--dias N», según lo que haya elegido el usuario.');
  const favoritos = desdeArchivo ? leerArchivo(desdeArchivo) : await leerDeTikTok({ registro, primeros, dias });
  log(`Favoritos leídos: ${favoritos.length}.`);
  const plan = planificar(favoritos, registro, { primeros: dias ? recientes(favoritos, dias) : primeros || undefined, maxPorEjecucion: enviar ? undefined : Infinity });
  if (plan.primeraVez) log(`Primera vez: ${plan.base.length} antiguos quedan como vistos.`);
  const sinTexto = plan.nuevos.filter(f => !f.texto.trim()).length;
  if (sinTexto > 5 && sinTexto > plan.nuevos.length / 2) throw new Aviso('TikTok ya no da las descripciones: no se puede filtrar por temas, no se manda nada.');
  // Lo que no es de ningún tema suyo se aparta y no se manda; queda anotado por si hay que rescatarlo.
  const apartados = plan.nuevos.filter(f => !temaDe(f));
  plan.nuevos = plan.nuevos.filter(f => temaDe(f));
  const { nuevos, aplazados } = plan.nuevos.length ? await ponerEnCola(plan.nuevos, registro, enviar) : { nuevos: [], aplazados: [] };
  const esperan = plan.esperan + aplazados.length;
  if (enviar && aplazados.length) plan.aviso = [plan.aviso, `La cola está llena: ${aplazados.length} esperan a la próxima.`].filter(Boolean).join(' ');
  if (enviar) {
    registro.enviados.push(...nuevos.map(f => ({ id: f.id, url: f.url, fecha: new Date().toISOString() })));
    registro.vistos = [...new Set([...registro.vistos, ...plan.base, ...apartados.map(f => f.id), ...plan.nuevos.filter(f => !aplazados.includes(f)).map(f => f.id)])];
    registro.apartados = [...(registro.apartados || []), ...apartados.map(f => ({ id: f.id, url: f.url, texto: f.texto.slice(0, 120), fecha: new Date().toISOString() }))];
    delete registro.biblioteca; // se mira siempre la biblioteca actual
    guardarJson('registro.json', registro);
  }
  // En la prueba se enseña todo lo elegido, aunque luego se mande por tandas.
  const lineas = (enviar ? nuevos : [...nuevos, ...aplazados]).map(f => `${fechaPublicacion(f.id).toISOString().slice(0, 10)} · ${f.url} · ${f.texto.slice(0, 80)}`);
  const repetidos = plan.nuevos.length - nuevos.length - aplazados.length;
  estado({ modo: enviar ? 'enviar' : 'prueba', enviados: lineas, apartados: apartados.map(f => f.url), repetidos, esperan, aviso: plan.aviso });
  console.log(`${enviar ? 'En cola' : 'Se mandarían'}: ${nuevos.length}. Ya estaban: ${repetidos}. Esperan a la próxima: ${esperan}.`);
  lineas.forEach(l => console.log(`  - ${l}`));
  if (apartados.length) { console.log(`Apartados por no ser de tus temas: ${apartados.length}.`); apartados.forEach(f => console.log(`  x ${f.url} · ${f.texto.slice(0, 80)}`)); }
  if (plan.aviso) { console.log(`AVISO: ${plan.aviso}`); process.exitCode = 3; }
};

const leerDeTikTok = async ({ registro, primeros, dias }) => {
  comprobarBloqueo();
  const config = leerJson('config.json', null);
  const sesion = leerJson('sesion.json', null);
  if (!config?.usuario || !sesion) throw new Aviso('Falta la sesión de TikTok: ejecuta «node lector.js preparar» en el PC.');
  const { chromium } = cargarPlaywright();
  const browser = await chromium.launch(opcionesNavegador(false));
  let favoritos;
  try {
    const context = await browser.newContext({ storageState: sesion, locale: 'es-ES', viewport: { width: 1280, height: 900 } });
    await bloquearPesados(context);
    const page = await context.newPage();
    const recoger = await leerFavoritos(page, config.usuario);
    // Baja por la lista hasta llegar a los favoritos ya vistos (o un máximo prudente).
    const vistos = new Set(registro.vistos);
    const falta = () => vistos.size ? !buscarCorte(favoritos.map(f => idDeEnlace(f.url)), vistos).completo : (dias ? favoritos.length - recientes(favoritos, dias) < MARGEN_ANTIGUOS : favoritos.length < (primeros || 0));
    favoritos = await recoger();
    let quietos = 0; // tres bajadas sin nada nuevo: fin de la lista
    for (let i = 0; i < 60 && quietos < 3 && falta(); i++) {
      const antes = favoritos.length;
      await page.mouse.wheel(0, 2500);
      await page.waitForTimeout(2500);
      favoritos = await recoger();
      quietos = favoritos.length === antes ? quietos + 1 : 0;
    }
    if (!vistos.size && dias && quietos < 3 && falta()) throw new Aviso(`Hay más favoritos de los que se pueden leer de una vez (${favoritos.length} leídos): elige menos días.`);
    const bloqueo = await detectarBloqueo(page);
    if (bloqueo) throw new Bloqueo(bloqueo);
    if (!favoritos.length) throw new FalloTikTok('La pestaña Favoritos sale vacía o no se reconoce (¿TikTok ha cambiado la web?).');
    guardarJson('sesion.json', await context.storageState(), true); // sesión renovada
    guardarJson('fallos.json', { seguidos: 0 });
  } finally {
    await browser.close().catch(() => {});
  }
  return favoritos;
};

const main = async () => {
  const [orden, ...opciones] = process.argv.slice(2);
  const p = opciones.indexOf('--primeros');
  const primeros = p === -1 ? 0 : Number(opciones[p + 1]);
  const d = opciones.indexOf('--dias');
  const dias = d === -1 ? 0 : Number(opciones[d + 1]);
  const a = opciones.indexOf('--archivo');
  const desdeArchivo = a === -1 ? null : opciones[a + 1];
  // Tiempo máximo por ejecución: nunca se queda colgado.
  const reloj = setTimeout(() => { estado({ aviso: 'Tiempo máximo agotado; se volverá a intentar en la próxima ejecución.' }); console.error('Tiempo máximo agotado.'); process.exit(5); }, orden === 'preparar' ? PREPARAR_MAX_MS : TIEMPO_MAXIMO_MS);
  reloj.unref();
  const cerrojo = archivo('ejecutando.lock');
  try {
    if (p !== -1 && !(Number.isInteger(primeros) && primeros >= 1 && primeros <= 200)) throw new Aviso('--primeros admite de 1 a 200.');
    if (d !== -1 && !(Number.isInteger(dias) && dias >= 1 && dias <= 60)) throw new Aviso('--dias admite de 1 a 60.');
    if (a !== -1 && !desdeArchivo) throw new Aviso('Falta la ruta detrás de --archivo.');
    if (primeros && dias) throw new Aviso('Usa --primeros o --dias, no los dos.');
    if (orden === 'preparar') return await preparar({ sinVentana: opciones.includes('--sin-ventana') });
    if (orden === 'desbloquear') { for (const f of ['bloqueo.json', 'fallos.json']) fs.rmSync(archivo(f), { force: true }); console.log('Lector reanudado.'); return; }
    if (orden === 'estado') { console.log(JSON.stringify(leerJson('estado.json', { aviso: 'Todavía no se ha ejecutado.' }), null, 2)); return; }
    if (orden === 'leer') {
      fs.mkdirSync(DATOS, { recursive: true, mode: 0o700 });
      try {
        const previo = fs.statSync(cerrojo);
        if (Date.now() - previo.mtimeMs < TIEMPO_MAXIMO_MS + 60000) { console.log('Ya hay una lectura en marcha.'); return; }
      } catch (_) { /* no hay cerrojo */ }
      fs.writeFileSync(cerrojo, String(process.pid));
      try { return await leer({ enviar: opciones.includes('--enviar'), primeros, dias, desdeArchivo }); } finally { fs.rmSync(cerrojo, { force: true }); }
    }
    console.log('Uso: node lector.js preparar [--sin-ventana] | leer [--archivo LISTA.json] [--primeros N | --dias N] [--enviar] | desbloquear | estado');
  } catch (error) {
    anotarBloqueo(error);
    estado({ aviso: error.message });
    console.error(error instanceof Aviso ? `AVISO: ${error.message}` : error);
    process.exitCode = error instanceof Aviso ? 3 : 1;
  }
};

if (require.main === module) main();
