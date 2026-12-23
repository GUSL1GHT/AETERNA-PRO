const test = require('node:test');
const assert = require('node:assert');
const { createJobQueue, newJob, jobPath } = require('./job-queue');

// Repositorio simulado en memoria: no toca GitHub.
const memoryStore = (initial = {}) => {
  const files = new Map(Object.entries(initial));
  let commits = 0;
  return {
    files,
    get commits() { return commits; },
    getFile: async (p) => (files.has(p) ? { sha: 'x', content: files.get(p) } : null),
    putFile: async (p, c) => { files.set(p, c); commits++; },
    commitFiles: async (build) => {
      const list = await build(async (p) => (files.has(p) ? { sha: 'x', content: files.get(p) } : null));
      list.forEach(f => files.set(f.path, f.content));
      commits++;
    },
    htmlUrl: (p) => `https://github.com/o/r/blob/main/${p}`
  };
};

const RAW = '[00:01] Hoy os enseño GitHub y 3 trucos con MCP para programar mejor cada día. Mirad https://github.com/HKUDS/CLI-Anything que tiene 51,3k estrellas.';
const GOOD = {
  title: 'Tres trucos con MCP', topic: 'Skills y Claude Code', summary: 'Trucos para programar con MCP y GitHub.',
  ideas: ['Probar CLI-Anything'], narration: 'Hoy os enseño GitHub y 3 trucos con MCP para programar mejor cada día. Mirad https://github.com/HKUDS/CLI-Anything que tiene 51,3k estrellas.',
  onScreen: [], tags: ['mcp'], quality: 'alta', doubtfulTerms: []
};
const INDEX = '# Skills y Claude Code\n\nDesc.\n\n1 vídeo, del más reciente al más antiguo.\n\n| Fecha | Vídeo | Plataforma |\n| --- | --- | --- |\n| 14/11/2026 | [A](a.md) | TikTok |\n';

const run = async (store, ctxExtra) => {
  const queue = createJobQueue({ log: { warn() {}, error() {} } });
  const job = newJob({ id: '20261115-120000-abc123', url: 'https://www.tiktok.com/@x/video/1', now: new Date('2026-11-15T12:00:00Z') });
  store.files.set(jobPath(job.id), JSON.stringify(job));
  await queue._processJob(job, { store, sleep: async () => {}, ...ctxExtra });
  return JSON.parse(store.files.get(jobPath(job.id)));
};

test('publica en la carpeta del tema con su fila del índice y un solo commit', async () => {
  const store = memoryStore({ 'Skills y Claude Code/Índice.md': INDEX, 'README.md': 'organizada por temas: 73 vídeos.\n' });
  const job = await run(store, { transcribe: async () => ({ transcription: RAW, platform: 'TikTok', model: 'm' }), format: async () => GOOD });
  assert.strictEqual(job.status, 'hecho');
  assert.strictEqual(job.result.path, 'Skills y Claude Code/2026-11-15 · Tres trucos con MCP.md');
  assert.strictEqual(job.result.review, false);
  assert.ok(store.files.get('Skills y Claude Code/Índice.md').includes('2 vídeos'));
  assert.ok(store.files.get('README.md').includes('74 vídeos'));
  assert.strictEqual(store.commits, 1);
  const md = store.files.get(job.result.path);
  assert.ok(md.startsWith('# Tres trucos con MCP\n\n15/11/2026 · TikTok · [Ver el vídeo](https://www.tiktok.com/@x/video/1)'));
  assert.ok(!md.includes('## Texto original'));
});

test('si el texto limpio pierde datos, va a transcripts/ para revisión con el original', async () => {
  const store = memoryStore({ 'Skills y Claude Code/Índice.md': INDEX });
  const job = await run(store, { transcribe: async () => ({ transcription: RAW, platform: 'TikTok' }), format: async () => ({ ...GOOD, narration: 'Trucos con MCP y GitHub.' }) });
  assert.strictEqual(job.status, 'hecho');
  assert.ok(job.result.review);
  assert.ok(job.result.path.startsWith('transcripts/2026/11/2026-11-15 · '));
  assert.ok(store.files.get(job.result.path).includes('## Texto original'));
  assert.strictEqual(store.files.get('Skills y Claude Code/Índice.md'), INDEX);
});

const README = 'organizada por temas: 73 vídeos.\n\n| Tema | Vídeos | Contenido |\n| --- | --- | --- |\n| [Skills y Claude Code](Skills%20y%20Claude%20Code/%C3%8Dndice.md) | 73 | Texto |\n\n## Guías\n';
const GAME_RAW = '[00:01] En Elden Ring este escudo aguanta 3 golpes del jefe y la IA de los enemigos no reacciona. Así lo consigues al principio de la partida.';
const GAME = { ...GOOD, title: 'El mejor escudo inicial', topic: 'Juegos', game: 'Elden Ring', summary: 'Dónde conseguir un escudo.', ideas: [], narration: GAME_RAW.slice(8) };
const publish = (store, raw, formatted) => run(store, { transcribe: async () => ({ transcription: raw, platform: 'TikTok' }), format: async () => formatted });

test('un juego va a Otros temas/Juegos con su juego, sus índices y el README, sin tocar los temas de trabajo', async () => {
  const store = memoryStore({ 'Skills y Claude Code/Índice.md': INDEX, 'README.md': README });
  const job = await publish(store, GAME_RAW, GAME);
  assert.strictEqual(job.result.path, 'Otros temas/Juegos/2026-11-15 · El mejor escudo inicial.md');
  assert.strictEqual(job.result.topic, 'Otros temas / Juegos');
  assert.strictEqual(job.result.review, false);
  assert.match(store.files.get(job.result.path), /- Tema: Otros temas \/ Juegos\n- Juego: Elden Ring\n/);
  assert.match(store.files.get('Otros temas/Juegos/Índice.md'), /1 vídeo, [^]*\| Fecha \| Juego \| Vídeo \| Plataforma \|\n\| --- \| --- \| --- \| --- \|\n\| 15\/11\/2026 \| Elden Ring \| \[El mejor/);
  assert.ok(store.files.get('Otros temas/Índice.md').includes('| [Juegos](Juegos/%C3%8Dndice.md) | 1 |'));
  assert.ok(store.files.get('README.md').includes('74 vídeos'));
  assert.ok(store.files.get('README.md').includes('| 73 | Texto |\n| [Otros temas](Otros%20temas/%C3%8Dndice.md) | 1 |'));
  assert.strictEqual(store.files.get('Skills y Claude Code/Índice.md'), INDEX);

  // El segundo reutiliza carpeta, índices y fila del README.
  await publish(store, GAME_RAW, { ...GAME, title: 'Otro escudo', game: '' });
  assert.match(store.files.get('Otros temas/Juegos/Índice.md'), /2 vídeos, [^]*\| Sin identificar \| \[Otro escudo/);
  assert.ok(store.files.get('Otros temas/Índice.md').includes('| [Juegos](Juegos/%C3%8Dndice.md) | 2 |'));
  assert.ok(store.files.get('README.md').includes('75 vídeos') && store.files.get('README.md').includes('| 2 | Juegos y otros'));
});

test('finanzas y salud: carpeta raíz propia con índice y fila en el README, fuera de Otros temas', async () => {
  const raw = '[00:01] Para pagar menos en la renta revisa las 3 deducciones de tu nómina antes de abril y guarda cada justificante.';
  const store = memoryStore({ 'README.md': README });
  const entry = { ...GOOD, title: 'Deducciones de la renta', topic: 'Finanzas y salud', ideas: [], narration: raw.slice(8) };
  const job = await publish(store, raw, entry);
  assert.strictEqual(job.result.path, 'Finanzas y salud/2026-11-15 · Deducciones de la renta.md');
  assert.ok(store.files.get('README.md').includes('| [Finanzas y salud](Finanzas%20y%20salud/%C3%8Dndice.md) | 1 |'));
  assert.ok(!store.files.has('Otros temas/Índice.md'));
  await publish(store, GAME_RAW, GAME);
  assert.ok(store.files.get('README.md').includes('| [Otros temas](Otros%20temas/%C3%8Dndice.md) | 1 |') && store.files.get('README.md').includes('75 vídeos'));
  const incomplete = await publish(memoryStore(), raw, { ...entry, narration: 'Deducciones.' });
  assert.ok(incomplete.result.path.startsWith('Finanzas y salud/') && !incomplete.result.review);
});

test('dudoso, vacío o inventado va a Otros temas/Sin clasificar, nunca a una carpeta de trabajo', async () => {
  for (const topic of ['dudoso', '', 'Programación con gatos']) {
    const job = await publish(memoryStore(), RAW, { ...GOOD, topic });
    assert.ok(job.result.path.startsWith('Otros temas/Sin clasificar/'), topic);
  }
});

test('otros temas con texto incompleto: va a su carpeta, con aviso y el original, no a la bandeja de trabajo', async () => {
  const store = memoryStore();
  const job = await publish(store, GAME_RAW, { ...GAME, narration: 'Un escudo.' });
  assert.ok(job.result.path.startsWith('Otros temas/Juegos/') && !job.result.review);
  const md = store.files.get(job.result.path);
  assert.ok(md.includes('## Texto original') && /no conserva estas fichas|demasiado corto/.test(md));
});

test('reintenta errores temporales de Gemini y luego termina', async () => {
  const store = memoryStore({ 'Skills y Claude Code/Índice.md': INDEX });
  let calls = 0;
  const job = await run(store, {
    transcribe: async () => { calls++; if (calls < 3) throw new Error('503 UNAVAILABLE overloaded'); return { transcription: RAW, platform: 'TikTok' }; },
    format: async () => GOOD
  });
  assert.strictEqual(calls, 3);
  assert.strictEqual(job.status, 'hecho');
});

test('un error definitivo queda guardado como error, sin reintentos', async () => {
  const store = memoryStore();
  let calls = 0;
  const job = await run(store, { transcribe: async () => { calls++; throw new Error('Vídeo privado'); }, format: async () => GOOD });
  assert.strictEqual(calls, 1);
  assert.strictEqual(job.status, 'error');
  assert.match(job.error, /Vídeo privado/);
});

test('si Gemini no puede ordenar el texto: título provisional, motivo en Notas y revisión', async () => {
  const store = memoryStore();
  const job = await run(store, {
    transcribe: async () => ({ transcription: RAW, platform: 'TikTok', suggestedTitle: 'Tres trucos con MCP' }),
    format: async () => { throw new Error('respuesta no válida'); }
  });
  assert.ok(job.result.review);
  assert.ok(job.result.path.endsWith('Tres trucos con MCP.md'));
  const md = store.files.get(job.result.path);
  assert.match(md, /Gemini no pudo ordenar el texto \(respuesta no válida\)/);
  assert.ok(!/demasiado corto/.test(md));
});

test('un fallo temporal al ordenar se reintenta sin volver a transcribir', async () => {
  const store = memoryStore({ 'Skills y Claude Code/Índice.md': INDEX });
  let transcribed = 0, formats = 0;
  const job = await run(store, {
    transcribe: async () => { transcribed++; return { transcription: RAW, platform: 'TikTok' }; },
    format: async () => { formats++; if (formats === 1) { const e = new Error('429 RESOURCE_EXHAUSTED'); throw e; } return GOOD; }
  });
  assert.strictEqual(transcribed, 1);
  assert.strictEqual(formats, 2);
  assert.strictEqual(job.result.review, false);
});

test('incluye la descripción del creador tal cual', async () => {
  const store = memoryStore({ 'Skills y Claude Code/Índice.md': INDEX });
  const job = await run(store, {
    transcribe: async () => ({ transcription: RAW, platform: 'TikTok', metadata: { description: '1️⃣ /plugin install x@y\nGuía: https://ejemplo.dev', creator: 'ia.cadasemana', creatorUrl: 'https://www.tiktok.com/@ia.cadasemana' } }),
    format: async () => GOOD
  });
  const md = store.files.get(job.result.path);
  assert.ok(md.includes('## Descripción del creador\n\nPublicado por [ia.cadasemana](https://www.tiktok.com/@ia.cadasemana).\n\n> 1️⃣ /plugin install x@y\n> Guía: https://ejemplo.dev'));
  assert.ok(md.indexOf('## En pantalla') < md.indexOf('## Descripción del creador') && md.indexOf('## Descripción del creador') < md.indexOf('## Notas'));
});
