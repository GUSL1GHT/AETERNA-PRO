const test = require('node:test');
const assert = require('node:assert/strict');
const { elegir, procesar } = require('./procesar-local');
const { newJob, jobPath, serialize } = require('./job-queue');

const RECHAZO = 'La plataforma ha rechazado este enlace. Comprueba que la publicación sea pública e inténtalo de nuevo.';
const crear = (n, cambios) => ({ ...newJob({ id: `20261228-19000${n}-aaaaa${n}`, url: `https://www.tiktok.com/@demo/video/710000000000000000${n}`, now: new Date('2026-12-28T18:00:00Z') }), ...cambios });

const tienda = (jobs) => {
  const archivos = new Map(jobs.map(j => [jobPath(j.id), serialize(j)]));
  return {
    archivos,
    listDir: async (dir) => [...archivos.keys()].filter(p => p.startsWith(`${dir}/`)).map(p => ({ name: p.split('/').pop(), path: p, type: 'file' })),
    getFile: async (p) => (archivos.has(p) ? { sha: 'x', content: archivos.get(p) } : null),
    putFile: async (p, c) => { archivos.set(p, c); },
    commitFiles: async (fn) => { for (const f of await fn(async (p) => (archivos.has(p) ? { sha: 'x', content: archivos.get(p) } : null))) archivos.set(f.path, f.content); },
    htmlUrl: (p) => `https://ejemplo.invalid/${p}`
  };
};
const mudo = { log() {}, warn() {}, error() {} };

test('elige solo fallos de descarga; los pendientes, si se piden', () => {
  const jobs = [crear(1, { status: 'error', error: RECHAZO }), crear(2, { status: 'error', error: 'No hay voz' }), crear(3), crear(4, { status: 'hecho' }), null];
  assert.deepEqual(elegir(jobs, false).map(j => j.id), [jobs[0].id]);
  assert.deepEqual(elegir(jobs, true).map(j => j.id), [jobs[0].id, jobs[2].id]);
});

test('transcribe el que falló, no toca el resto y anota el que vuelve a fallar', async () => {
  const jobs = [crear(1, { status: 'error', error: RECHAZO }), crear(2, { status: 'error', error: RECHAZO }), crear(3)];
  const store = tienda(jobs);
  const ctx = {
    store,
    sleep: async () => {},
    transcribe: async (url) => { if (url.endsWith('2')) throw new Error(RECHAZO); return { transcription: 'Texto DEMO de prueba', platform: 'TikTok', suggestedTitle: 'DEMO', model: 'demo', metadata: null }; },
    format: async () => null,
    publicError: (e) => e.message
  };
  const r = await procesar({ store, ctx, conPendientes: false, log: mudo });
  assert.deepEqual(r, { hechos: 1, errores: 1, parado: null });
  assert.deepEqual(jobs.map(j => JSON.parse(store.archivos.get(jobPath(j.id))).status), ['hecho', 'error', 'pendiente']);
});

const contextoDemo = (store, transcribe) => ({ store, sleep: async () => {}, transcribe, format: async () => null, publicError: (e) => e.message });
const resultadoDemo = { transcription: 'Texto DEMO de prueba', platform: 'TikTok', suggestedTitle: 'DEMO', model: 'demo', metadata: null };

test('si Render lo guarda mientras el PC transcribe, no se duplica', async () => {
  const job = crear(1);
  const store = tienda([job]);
  await procesar({ store, conPendientes: true, log: mudo, ctx: contextoDemo(store, async () => {
    store.archivos.set(jobPath(job.id), serialize({ ...job, status: 'hecho', result: { path: 'render.md' } }));
    return resultadoDemo;
  }) });
  assert.deepEqual([...store.archivos.keys()], [jobPath(job.id)]);
  assert.equal(JSON.parse(store.archivos.get(jobPath(job.id))).result.path, 'render.md');
});

test('sin cuota de Gemini: para y todo queda pendiente', async () => {
  const jobs = [crear(1), crear(2)];
  const store = tienda(jobs);
  let llamadas = 0;
  const r = await procesar({ store, conPendientes: true, log: mudo, ctx: contextoDemo(store, async () => { llamadas++; throw new Error('Límite temporal de Gemini alcanzado. Espera unos minutos y vuelve a intentarlo.'); }) });
  assert.equal(r.parado, 'cuota');
  assert.equal(llamadas, 1);
  assert.deepEqual(jobs.map(j => JSON.parse(store.archivos.get(jobPath(j.id))).status), ['pendiente', 'pendiente']);
});

test('un vídeo que falla siempre deja de intentarse', () => {
  assert.equal(elegir([crear(1, { status: 'error', error: RECHAZO, attempts: 24 })], false).length, 0);
  const hace = (h) => new Date(Date.now() - h * 3600000).toISOString();
  assert.equal(elegir([crear(1, { status: 'error', error: RECHAZO, attempts: 8, updatedAt: hace(2) })], false).length, 0);
  assert.equal(elegir([crear(1, { status: 'error', error: RECHAZO, attempts: 8, updatedAt: hace(25) })], false).length, 1);
  assert.equal(elegir([crear(1, { status: 'procesando', por: 'pc', updatedAt: hace(2) })], false).length, 1);
  assert.equal(elegir([crear(1, { status: 'procesando', por: 'pc', updatedAt: hace(0) })], true).length, 0);
});

test('un «límite» que no es de Gemini no atasca la cola', async () => {
  const jobs = [crear(1), crear(2)];
  const store = tienda(jobs);
  const r = await procesar({ store, conPendientes: true, log: mudo, ctx: contextoDemo(store, async (url) => { if (url.endsWith('1')) throw new Error('Una imagen de TikTok supera el límite de 5 MB.'); return resultadoDemo; }) });
  assert.deepEqual(r, { hechos: 1, errores: 1, parado: null });
});

test('clave inválida: para y no estropea ningún trabajo', async () => {
  const jobs = [crear(1), crear(2)];
  const store = tienda(jobs);
  const ctx = { ...contextoDemo(store, async () => { throw Object.assign(new Error('INVALID_ARGUMENT: API key not valid'), { status: 400 }); }), publicError: () => 'Gemini no pudo procesar este vídeo.' };
  assert.equal((await procesar({ store, conPendientes: true, log: mudo, ctx })).parado, 'clave');
  assert.deepEqual(jobs.map(j => JSON.parse(store.archivos.get(jobPath(j.id))).status), ['pendiente', 'pendiente']);
});

test('si falla después de que el otro lo guarde, sigue hecho', async () => {
  const job = crear(1);
  const store = tienda([job]);
  await procesar({ store, conPendientes: true, log: mudo, ctx: contextoDemo(store, async () => {
    store.archivos.set(jobPath(job.id), serialize({ ...job, status: 'hecho', result: { path: 'render.md' } }));
    throw new Error(RECHAZO);
  }) });
  assert.equal(JSON.parse(store.archivos.get(jobPath(job.id))).status, 'hecho');
});
