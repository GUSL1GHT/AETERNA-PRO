// Transcribe en el PC trabajos de la cola con el mismo código que Render, y los guarda en la misma biblioteca.
// Sirve para los vídeos que TikTok rechaza a Render: desde casa se descargan bien.
//   node procesar-local.js                los que fallaron al descargar
//   node procesar-local.js --pendientes   también los que esperan en la cola (con AETERNA cerrada)
//   … --ver                               solo dice cuáles haría
// Necesita GEMINI_API_KEY en el .env del proyecto y la sesión de GitHub que ya tiene «gh» en este PC.
// Ni la clave ni el token se enseñan ni se guardan en otro sitio.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { createGithubStore } = require('./github-store');
const { QUEUE_DIR, JOB_ID_RE, jobPath, serialize, createJobQueue } = require('./job-queue');

const [OWNER, REPO] = (process.env.AETERNA_REPO || 'GUSL1GHT/AETERNA-TRANSCRIPTS').split('/');
const RAMA = process.env.AETERNA_RAMA || 'main';
const CERROJO = path.join(os.tmpdir(), 'aeterna-procesar-local.lock');
const CADUCA_MS = 2 * 60 * 60 * 1000;

// Solo se repiten los fallos de descarga: un vídeo sin voz o con otro problema fallaría igual aquí.
const FALLO_DESCARGA = /ha rechazado este enlace|no se pudo abrir este enlace/i;
const HORA = 3600000;
const MAX_INTENTOS = 24;      // cada pasada suma 4: la de Render y cinco del PC
const RESERVA_MS = HORA;      // un trabajo «procesando» en el PC más viejo que esto quedó a medias
// Lo que Render rechaza se intenta aquí en seguida; si aquí también falla, cada vez se espera más.
const yaToca = (j, ahora) => (j.attempts || 0) <= 4 || ahora - Date.parse(j.updatedAt) >= (j.attempts / 4) * 12 * HORA;
const elegir = (jobs, conPendientes, ahora = Date.now()) => jobs.filter(j => j && (
  (j.status === 'error' && FALLO_DESCARGA.test(j.error || '') && (j.attempts || 0) < MAX_INTENTOS && yaToca(j, ahora))
  || (conPendientes && j.status === 'pendiente')
  || (j.status === 'procesando' && j.por === 'pc' && ahora - Date.parse(j.updatedAt) > RESERVA_MS)
));

// Fallos generales, ajenos al vídeo: se para sin gastar el resto de la cola.
const SIN_CUOTA = /^(Límite temporal de Gemini|Gemini está saturado)/;
const textoDe = (e) => `${e?.status || ''} ${e?.message || ''}`;
const CLAVE = /api[ _]?key|permission_denied|unauthenticated|\b(401|403)\b/i;
const RED = /fetch failed|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|getaddrinfo/i;

const leerJson = (texto) => { try { return JSON.parse(texto || 'null'); } catch (_) { return null; } };
const leerTrabajo = async (store, id) => leerJson((await store.getFile(jobPath(id)))?.content);

const leerCola = async (store) => {
  if (store.colaEntera) return (await store.colaEntera()).map(leerJson).filter(j => JOB_ID_RE.test(j?.id)).sort((a, b) => a.id.localeCompare(b.id));
  const ids = (await store.listDir(QUEUE_DIR)).map(f => f.name.replace(/\.json$/, '')).filter(id => JOB_ID_RE.test(id)).sort();
  return Promise.all(ids.map(id => leerTrabajo(store, id)));
};

const procesar = async ({ store, ctx, conPendientes, soloVer, log = console }) => {
  const elegidos = elegir(await leerCola(store), conPendientes);
  log.log(`Por hacer: ${elegidos.length}.`);
  const resultado = { hechos: 0, errores: 0, parado: null };
  if (soloVer) { elegidos.forEach(j => log.log(`  - ${j.id} ${j.url}`)); return resultado; }
  const cola = createJobQueue({ log });
  let causa = null;
  const vigilado = { ...ctx, publicError: (e) => { causa = e; return ctx.publicError(e); } };
  for (const { id } of elegidos) {
    const leido = await leerTrabajo(store, id); // puede haberlo hecho Render mientras tanto
    if (!elegir([leido], conPendientes).length) continue;
    const { por, ...actual } = leido;
    // Reserva: Render solo retoma los «pendiente».
    await store.putFile(jobPath(id), serialize({ ...actual, status: 'procesando', por: 'pc', updatedAt: new Date().toISOString() }), `AETERNA: en el PC ${id}`);
    causa = null;
    await cola._processJob(actual, vigilado);
    const final = await leerTrabajo(store, id);
    if (final?.status === 'hecho') { resultado.hechos++; log.log(`HECHO ${actual.url} · ${final.result?.path}`); continue; }
    const mensaje = final?.error || '';
    const devolver = (cambios) => store.putFile(jobPath(id), serialize({ ...actual, status: 'pendiente', error: null, updatedAt: new Date().toISOString(), ...cambios }), `AETERNA: en espera ${id}`);
    if (SIN_CUOTA.test(mensaje)) {
      await devolver();
      resultado.parado = 'cuota';
      log.log('Gemini ha llegado a su límite: el resto queda pendiente para la próxima vez.');
      break;
    }
    if (!FALLO_DESCARGA.test(mensaje) && CLAVE.test(textoDe(causa))) {
      await devolver();
      resultado.parado = 'clave';
      log.log('AVISO: Gemini no acepta la clave guardada. No se ha tocado el resto de la cola.');
      break;
    }
    if (!FALLO_DESCARGA.test(mensaje) && RED.test(textoDe(causa)) && (final?.attempts || 0) < MAX_INTENTOS) {
      await devolver({ attempts: final.attempts }); // el intento cuenta: si solo falla este vídeo, acaba en error
      resultado.parado = 'red';
      log.log('AVISO: ha fallado la conexión; se sigue en la próxima ejecución.');
      break;
    }
    resultado.errores++;
    log.log(`ERROR ${actual.url} · ${mensaje}`);
  }
  log.log(`Transcritos: ${resultado.hechos}. Con error: ${resultado.errores}.`);
  return resultado;
};

// La cola completa en una sola petición; por la API normal sería una por trabajo.
const colaEntera = (token) => async () => {
  const r = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'AETERNA-PRO' },
    body: JSON.stringify({ query: 'query($o:String!,$r:String!,$e:String!){repository(owner:$o,name:$r){object(expression:$e){... on Tree{entries{name object{... on Blob{text}}}}}}}', variables: { o: OWNER, r: REPO, e: `${RAMA}:${QUEUE_DIR}` } }),
    signal: AbortSignal.timeout(60000)
  });
  const datos = await r.json().catch(() => null);
  if (!r.ok || datos?.errors) throw new Error(`GitHub no deja leer la cola (${r.status}).`);
  return (datos.data?.repository?.object?.entries || []).filter(e => e.name.endsWith('.json')).map(e => e.object?.text);
};

const contexto = (store) => {
  const { GoogleGenAI } = require('@google/genai');
  const s = require('./server-v11');
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, apiVersion: s.GEMINI_API_VERSION, httpOptions: { apiVersion: s.GEMINI_API_VERSION } });
  const modelos = s.OWNER_GEMINI_MODELS;
  return {
    store,
    transcribe: async (url) => {
      const [resultado, metadata] = await Promise.all([s.transcribeFromUrl(ai, modelos, url, 'audio'), s.fetchVideoMetadata(url)]);
      return { ...resultado, metadata };
    },
    format: (raw, meta) => s.formatForLibrary(ai, modelos, raw, meta),
    publicError: (error) => (error?.userFacing ? error.message : s.buildPublicGeminiError(error || {}).message)
  };
};

const main = async () => {
  const opciones = process.argv.slice(2);
  const soloVer = opciones.includes('--ver');
  if (!soloVer) {
    try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!process.env.GEMINI_API_KEY) throw new Error('Falta GEMINI_API_KEY en el .env del proyecto.');
  }
  try {
    if (Date.now() - fs.statSync(CERROJO).mtimeMs < CADUCA_MS) { console.log('Ya hay otro proceso en marcha.'); return; }
    fs.rmSync(CERROJO, { force: true });
  } catch (_) { /* no hay cerrojo */ }
  fs.writeFileSync(CERROJO, String(process.pid), { flag: 'wx' });
  try {
    const token = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
    const store = { ...createGithubStore({ token, owner: OWNER, repo: REPO, branch: RAMA }), colaEntera: colaEntera(token) };
    const { errores, parado } = await procesar({ store, ctx: soloVer ? null : contexto(store), conPendientes: opciones.includes('--pendientes'), soloVer });
    if (errores || parado) process.exitCode = 3;
  } finally {
    fs.rmSync(CERROJO, { force: true });
  }
};

module.exports = { elegir, procesar };
if (require.main === module) main().then(() => process.exit(process.exitCode || 0), (error) => { console.error(error.message); process.exit(1); });
