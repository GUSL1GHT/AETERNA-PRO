const test = require('node:test');
const assert = require('node:assert');
const l = require('./logica');

const fav = (n) => ({ url: `https://www.tiktok.com/@a/video/${1000000000 + n}`, texto: `vídeo ${n}` });

test('id del enlace, también con ＠ de ancho completo', () => {
  assert.strictEqual(l.idDeEnlace('https://www.tiktok.com/@x.y/video/7720697698378190119?q=1'), '7720697698378190119');
  assert.strictEqual(l.idDeEnlace('https://www.tiktok.com/＠x/video/7720697698378190119'), '7720697698378190119');
  assert.strictEqual(l.idDeEnlace('https://www.tiktok.com/@x/photo/7720697698378190119'), '7720697698378190119');
  assert.strictEqual(l.idDeEnlace('https://vm.tiktok.com/ZN89DeqKp/'), null);
});

test('primera vez: solo los 5 más recientes, del más antiguo al más nuevo; el resto queda como visto', () => {
  const lista = Array.from({ length: 12 }, (_, i) => fav(12 - i)); // 12 es el más reciente
  const p = l.planificar(lista, l.registroVacio());
  assert.ok(p.primeraVez);
  assert.deepStrictEqual(p.nuevos.map(f => f.texto), ['vídeo 8', 'vídeo 9', 'vídeo 10', 'vídeo 11', 'vídeo 12']);
  assert.strictEqual(p.base.length, 7);
});

test('después: todo lo nuevo hasta el último visto, aunque sean más de 5', () => {
  const lista = Array.from({ length: 20 }, (_, i) => fav(20 - i));
  const registro = { ...l.registroVacio(), vistos: [lista[12].url.match(/\d+$/)[0]] };
  const p = l.planificar(lista, registro, { maxPorEjecucion: 15 });
  assert.strictEqual(p.nuevos.length, 12);
  assert.strictEqual(p.nuevos[0].texto, 'vídeo 9');
  assert.strictEqual(p.nuevos.at(-1).texto, 'vídeo 20');
});

test('tope por ejecución: esperan los más recientes', () => {
  const lista = Array.from({ length: 25 }, (_, i) => fav(25 - i));
  const registro = { ...l.registroVacio(), vistos: [l.idDeEnlace(lista[24].url)] };
  const p = l.planificar(lista, registro, { maxPorEjecucion: 10 });
  assert.strictEqual(p.nuevos.length, 10);
  assert.strictEqual(p.nuevos[0].texto, 'vídeo 2');
});

test('un favorito antiguo vuelto a guardar arriba no tapa los nuevos', () => {
  const lista = [3, 9, 8, 7, 6, 5, 4, 2, 1].map(fav);
  const vistos = [1, 2, 3, 4, 5, 6, 7].map(n => l.idDeEnlace(fav(n).url));
  const p = l.planificar(lista, { ...l.registroVacio(), vistos });
  assert.deepStrictEqual(p.nuevos.map(f => f.texto), ['vídeo 8', 'vídeo 9']);
  assert.strictEqual(p.aviso, null);
});

test('con el tope real: 20 nuevos entran en tres ejecuciones, en orden y sin repetir', () => {
  const lista = Array.from({ length: 30 }, (_, i) => fav(30 - i));
  const registro = { ...l.registroVacio(), vistos: lista.slice(20).map(f => l.idDeEnlace(f.url)) };
  const enviados = [];
  for (const n of [8, 8, 4, 0]) {
    const p = l.planificar(lista, registro);
    assert.strictEqual(p.nuevos.length, n);
    p.nuevos.forEach(f => { enviados.push(f.texto); registro.vistos.push(f.id); });
  }
  assert.deepStrictEqual(enviados, Array.from({ length: 20 }, (_, i) => `vídeo ${i + 11}`));
});

test('si no se llega a lo antiguo, lo dudoso no se manda y se avisa', () => {
  const p = l.planificar([3, 9, 8].map(fav), { ...l.registroVacio(), vistos: [l.idDeEnlace(fav(3).url)] });
  assert.strictEqual(p.nuevos.length, 0);
  assert.match(p.aviso, /2 favoritos por debajo/);
});

test('sin ningún visto entre muchos: se para y avisa', () => {
  const lista = Array.from({ length: 40 }, (_, i) => fav(40 - i));
  const p = l.planificar(lista, { ...l.registroVacio(), vistos: ['1'] });
  assert.strictEqual(p.nuevos.length, 0);
  assert.match(p.aviso, /No aparece/);
});

test('decidir: repetidos, biblioteca y envío de cualquier tema', () => {
  const r = { ...l.registroVacio(), enviados: [{ id: '1' }], biblioteca: ['2'] };
  assert.strictEqual(l.decidir({ id: '1' }, r).accion, 'repetido');
  assert.strictEqual(l.decidir({ id: '2' }, r).accion, 'repetido');
  assert.strictEqual(l.decidir({ id: '3', texto: 'Mi partida de FIFA' }, r).accion, 'enviar');
  assert.strictEqual(l.decidir({ id: '4', texto: '' }, r).accion, 'enviar');
});

test('id de trabajo: lo acepta la cola del servidor', () => {
  const { JOB_ID_RE } = require('../../backend/job-queue');
  assert.match(l.idTrabajo(new Date(2026, 0, 2, 3, 4, 5), '7720697698378190119'), JOB_ID_RE);
  assert.match(l.idTrabajo(new Date(), '10000000'), JOB_ID_RE);
});

test('primera vez con 20: entran en tandas de 8 y los antiguos nunca', () => {
  const lista = Array.from({ length: 30 }, (_, i) => fav(30 - i));
  const registro = l.registroVacio();
  const enviados = [];
  for (const n of [8, 8, 4, 0]) {
    const p = l.planificar(lista, registro, { primeros: 20 });
    assert.strictEqual(p.nuevos.length, n);
    registro.vistos.push(...p.base);
    p.nuevos.forEach(f => { enviados.push(f.texto); registro.vistos.push(f.id); });
  }
  assert.deepStrictEqual(enviados, Array.from({ length: 20 }, (_, i) => `vídeo ${i + 11}`));
});

test('enlace resuelto sin usuario y nuevos escondidos bajo vistos', () => {
  assert.equal(l.idDeEnlace('https://www.tiktok.com/@/video/7100000000000000001'), '7100000000000000001');
  const f = (n) => ({ id: String(n), url: '' });
  const vistos = ['1', '2', '3', '4', '5', '6'];
  const plan = l.planificar([1, 2, 3, 4, 5, 90, 6].map(f), { vistos });
  assert.equal(plan.nuevos.length, 0);
  assert.match(plan.aviso, /Hay 1 favoritos/);
  assert.equal(l.planificar([1, 2, 3, 4, 5, 90].map(f), { vistos }).aviso, null);
});

test('último mes: cuenta hasta el más bajo publicado en el plazo', () => {
  const ahora = Date.parse('2026-12-28T12:00:00Z');
  const f = (dia) => ({ id: String(BigInt(Date.parse(dia) / 1000) << 32n), url: '' });
  const lista = ['2026-12-20', '2024-01-01', '2026-12-02', '2026-11-01', '2025-05-05'].map(f);
  assert.equal(l.recientes(lista, 30, ahora), 3);
  assert.equal(l.recientes(lista.slice(3), 30, ahora), 0);
  assert.equal(l.fechaPublicacion(lista[0].id).toISOString().slice(0, 10), '2026-12-20');
});

test('temas: pasa lo de sus secciones y se aparta el resto', () => {
  const tema = (texto, canal = 'otro') => l.temaDe({ url: `https://www.tiktok.com/@${canal}/video/7100000000000000001`, texto });
  assert.equal(tema('Sirvió mucho #gta6outfits'), 'videojuegos');
  assert.equal(tema('10 skills para Claude'), 'ia');
  assert.equal(tema('Cambia tu NÓMINA en enero'), 'finanzas');
  assert.equal(tema('Programación y código'), 'informatica');
  assert.equal(tema('Receta de croquetas de jamón'), null);
  for (const x of ['El tráiler de Resident Evil', 'Elden Ring boss', 'tarjeta gráfica RTX 5090', 'Samsung Galaxy S26', 'Mi nuevo teclado mecánico', 'cripto bitcoin', '']) assert.ok(tema(x), x);
  assert.equal(tema('Receta de la web'), null);
  assert.equal(tema('Ahorra dinero en comida'), null);
  assert.equal(tema('Qué rico creado por X con la música Windows'), null);
});

test('aviso si pasan más de 24 horas sin lista nueva', () => {
  const h = 3600000, ahora = 1e12, hace = (n) => new Date(ahora - n * h).toISOString();
  const avisa = (d) => l.avisoSinLista(d, ahora).avisar;
  const seguido = { desde: ahora - h, visto: ahora - h };
  assert.equal(l.avisoSinLista({ fecha: hace(23), ...seguido }, ahora).vieja, false);
  assert.equal(avisa({ fecha: hace(25) }), false, 'primera vez que se ve');
  assert.equal(avisa({ fecha: hace(25), ...seguido }), true);
  assert.equal(avisa({ fecha: hace(48), desde: ahora - h / 6, visto: ahora - h / 6 }), false, 'PC encendido hace 10 minutos');
  assert.equal(avisa({ fecha: hace(48), desde: ahora - 20 * h, visto: ahora - 9 * h }), false, 'el PC ha estado apagado entre medias');
  assert.equal(avisa({ fecha: hace(30), ...seguido, avisado: ahora - 5 * h }), false, 'una vez al día');
  assert.equal(avisa({ fecha: null, ...seguido }), true, 'sin lista');
});
