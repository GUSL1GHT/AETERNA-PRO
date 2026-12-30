// Cada 6 horas, con Firefox abierto, abre TikTok en una pestaña de fondo, deja que favoritos.js lea la lista, la guarda en Descargas/AETERNA y cierra la pestaña.
// Si TikTok pide una verificación, se para hasta que el usuario pulse el botón a mano.
const CADA_MS = 6 * 3600000;        // decidido el 30/12; más a menudo aumenta el riesgo de que TikTok pida una verificación
const REINTENTO_MS = 6 * 3600000;   // tras un fallo no se insiste antes
const MAXIMO_MS = 5 * 60000;        // la pestaña nunca se queda abierta
// «cookies» solo se pide para poder abrir la pestaña en el contenedor donde el usuario tiene la sesión: no se lee ninguna cookie.
let pestana = null;                 // la que ha abierto la extensión, nunca una del usuario
let reloj = null;
let anterior = null;               // la pestaña que tenía delante el usuario
const MAX_LISTA = 400;

const avisar = (texto) => browser.notifications.create({ type: 'basic', iconUrl: 'icono-96.png', title: 'AETERNA', message: texto });

const cerrar = async () => {
  clearTimeout(reloj);
  const id = pestana;
  pestana = null;
  if (anterior !== null) await browser.tabs.update(anterior, { active: true }).catch(() => {});
  anterior = null;
  if (id !== null) await browser.tabs.remove(id).catch(() => {});
};

const toca = ({ ultima = 0, intento = 0, parado = false }, ahora) => !parado && ahora - ultima >= CADA_MS && ahora - intento >= REINTENTO_MS;

const revisar = async (aMano = false) => {
  if (pestana !== null || !toca(await browser.storage.local.get(['ultima', 'intento', 'parado']), Date.now())) return;
  // La lectura puede ponerse delante un momento: si está viendo u oyendo algo, se deja para la próxima revisión (30 min).
  if (!aMano && (await browser.tabs.query({ active: true, audible: true })).length) return;
  await browser.storage.local.set({ intento: Date.now() });
  const { contenedor } = await browser.storage.local.get('contenedor');
  const abrir = { url: 'https://www.tiktok.com/', active: false };
  const t = await browser.tabs.create(contenedor ? { ...abrir, cookieStoreId: contenedor } : abrir)
    .catch(() => browser.tabs.create(abrir)); // el contenedor ya no existe
  pestana = t.id;
  browser.tabs.update(t.id, { muted: true }).catch(() => {});
  reloj = setTimeout(() => { cerrar(); avisar('La lectura de favoritos ha tardado demasiado. Se repetirá más tarde.'); }, MAXIMO_MS);
};

// Lo nuevo va delante de lo ya leído: si el PC tarda días en recogerlo, no se pierde nada.
const fusionar = (nueva, vieja) => {
  const vistos = new Set(nueva.map(f => f.url));
  return [...nueva, ...vieja.filter(f => !vistos.has(f.url))].slice(0, MAX_LISTA);
};

const guardar = async (datos) => {
  const { lista = [] } = await browser.storage.local.get('lista');
  const favoritos = fusionar(datos.favoritos, lista);
  const fin = lista.length && datos.fin === 'conocidos' ? 'margen' : datos.fin;
  const url = URL.createObjectURL(new Blob([JSON.stringify({ ...datos, fin, favoritos }, null, 1)], { type: 'application/json' }));
  await browser.downloads.download({ url, filename: 'AETERNA/favoritos.json', conflictAction: 'overwrite', saveAs: false });
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  await browser.storage.local.set({ ultima: Date.now(), parado: false, fallos: 0, lista: favoritos, conocidos: favoritos.slice(0, 60).map(f => f.url.split('/').pop()) });
};

browser.runtime.onMessage.addListener(async (m, sender) => {
  const automatica = pestana !== null && sender.tab?.id === pestana;
  if (m.tipo === 'inicio') {
    const { conocidos = [], parado = false } = await browser.storage.local.get(['conocidos', 'parado']);
    return { automatica, conocidos, parado };
  }
  // Se ha visto TikTok con la cuenta abierta: se recuerda en qué contenedor y, si faltaba la sesión, se reanuda sola.
  if (m.tipo === 'sesion') {
    const { parado, motivo } = await browser.storage.local.get(['parado', 'motivo']);
    await browser.storage.local.set({ contenedor: sender.tab.cookieStoreId, ...(parado && motivo === 'sesion' ? { parado: false, motivo: '', fallos: 0, intento: 0 } : {}) });
    return true;
  }
  if (m.tipo === 'delante' && automatica) {
    const propia = await browser.tabs.get(pestana);
    anterior = (await browser.tabs.query({ active: true, windowId: propia.windowId }))[0]?.id ?? null;
    await browser.tabs.update(pestana, { active: true });
    return true;
  }
  if (m.tipo === 'lista') { await guardar(m.datos); if (automatica) await cerrar(); return true; }
  if (m.tipo === 'fallo') {
    if (!automatica) return true;
    if (m.tapada) { // ventana tapada: TikTok no carga más. No es un fallo; se repite en una hora.
      await browser.storage.local.set({ intento: Date.now() - REINTENTO_MS + 3600000 });
      await cerrar();
      return true;
    }
    const { fallos = 0 } = await browser.storage.local.get('fallos');
    const parado = Boolean(m.verificacion) || fallos + 1 >= 2; // a la segunda vez seguida tampoco se insiste
    await browser.storage.local.set({ parado, motivo: m.sinSesion ? 'sesion' : '', fallos: fallos + 1 });
    await cerrar();
    avisar(m.sinSesion ? 'No encuentro tu sesión de TikTok. Ábrelo una vez en Firefox con tu cuenta y seguiré solo.' : `${m.texto} ${parado ? 'La lectura automática se para hasta que entres en TikTok y pulses el icono de AETERNA.' : 'Se repetirá más tarde.'}`);
    return true;
  }
  return undefined;
});

// El icono de la barra: leer ahora, y también reanudar si se había parado.
browser.browserAction.onClicked.addListener(async () => {
  await browser.storage.local.set({ parado: false, fallos: 0, intento: 0, ultima: 0 });
  await revisar(true);
});

browser.alarms.create('diaria', { delayInMinutes: 2, periodInMinutes: 30 });
browser.alarms.onAlarm.addListener(() => revisar());
