// Lógica pura del lector de Favoritos: qué enlaces son nuevos y cuáles se mandan.
// Solo pasan los temas de las secciones del usuario; la carpeta la decide AETERNA con la transcripción completa.
// Sin red ni navegador, para poder probarla.

const MAX_PRIMERA_VEZ = 5;      // la primera vez solo los 5 más recientes (los antiguos no se tocan)
const MAX_POR_EJECUCION = 8;    // tope de envíos por ejecución (cuota de Gemini); el resto espera a la siguiente

const VISTOS_SEGUIDOS = 5;      // con tantos ya vistos seguidos se da por alcanzado lo antiguo

const idDeEnlace = (url) => {
  const text = String(url || '').normalize('NFKC');
  const m = text.match(/tiktok\.com\/@[^/?#]*\/(?:video|photo)\/(\d{8,25})/i);
  return m ? m[1] : null;
};

// Mismo formato que la app: fecha-hora-6 caracteres; los 6 salen del id del vídeo.
const idTrabajo = (fecha, idVideo) => {
  const d = (n) => String(n).padStart(2, '0');
  return `${fecha.getFullYear()}${d(fecha.getMonth() + 1)}${d(fecha.getDate())}-${d(fecha.getHours())}${d(fecha.getMinutes())}${d(fecha.getSeconds())}-${BigInt(idVideo).toString(36).slice(-6).padStart(6, '0')}`;
};

const registroVacio = () => ({ vistos: [], enviados: [], biblioteca: [] });

// Dónde acaba lo nuevo. Un solo visto no basta: si el usuario vuelve a guardar un vídeo antiguo puede quedar arriba.
// corte: posición del último visto examinado (-1 si no hay); completo: si ya se ha llegado a lo antiguo.
const buscarCorte = (ids, vistos) => {
  let seguidos = 0;
  let corte = -1;
  for (let i = 0; i < ids.length; i++) {
    if (!vistos.has(ids[i])) { seguidos = 0; continue; }
    corte = i;
    if (++seguidos === VISTOS_SEGUIDOS) return { corte, completo: true };
  }
  return { corte, completo: false };
};

// TikTok no enseña cuándo se guardó un favorito, pero el id lleva dentro la fecha de publicación (segundos, 32 bits altos).
const fechaPublicacion = (id) => new Date(Number(BigInt(id) >> 32n) * 1000);

// Cuántos favoritos, desde arriba, se guardaron seguro en los últimos «dias»: la lista va del último guardado al primero
// y nadie guarda un vídeo antes de publicarse, así que cuenta todo hasta el más bajo que se publicó en ese plazo.
// Justo debajo puede quedar alguno guardado en el plazo pero publicado antes: con la fecha no se puede distinguir.
const MARGEN_ANTIGUOS = 40; // cuántos antiguos seguidos se miran antes de parar de bajar
const recientes = (favoritos, dias, ahora = Date.now()) =>
  favoritos.findLastIndex(f => +fechaPublicacion(f.id || idDeEnlace(f.url)) >= ahora - dias * 86400000) + 1;

// Temas de las secciones del usuario (decidido el 28/12: lo demás, como comida, no se transcribe). Mira la descripción y el canal, sin Gemini.
const TEMAS = {
  videojuegos: /\b(gta\w*|grand ?theft|rockstar|videojuegos?|gaming|gamers?|gameplay|juegos?|playstation|ps[345]|xbox|nintendo|switch|steam|zelda|pokemon|minecraft|fortnite|speedrun|vegetta\w*|consolas?|coleccionistas?|amiibo|trailer|dlc|boss|rpg|fps|trofeos?|logros?|platino|elden ring|resident evil|silent hill|god of war|call of duty|warzone|cyberpunk|witcher|mario|sonic|halo|souls\w*|roblox|valorant|league of legends|retro ?gaming|emulador(es)?|roms?)\b/i,
  ia: /\b(ia|ai|a\.i\.|inteligencia ?artificial|claude\w*|chat ?gpt|openai|codex|gemini|anthropic|opus|sonnet|llms?|gpt\w*|prompts?|agentes?|agents?|agentic|jarvis|ultron|mcps?|skills?|machine learning|modelos? de lenguaje|ollama|hugging ?face|nvidia|copilot|deepseek|automatizacion|n8n)\b/i,
  informatica: /\b(windows|linux|android|ios|iphone|mac|pc|portatil|ordenador(es)?|software|programas?|programacion|programar|programador|codigo|coding|code|github|git|repos?|open ?source|codigo abierto|apps?|aplicacion(es)?|excel|hack\w*|ciberseguridad|virus|contrasenas?|wifi|router|vpn|navegador|chrome|firefox|servidor|docker|raspberry|orange ?pi|python|javascript|paginas? web|webs|sitio web|whatsapp|obsidian|tecnologia\w*|tech|setup|descargas|hardware|tarjeta grafica|grafica|rtx|gtx|radeon|gpu|cpu|procesador|ram|ssd|teclado|raton|monitor|auriculares|samsung|galaxy|pixel|xiaomi|movil(es)?|smartphone|tablet|smartwatch|television|smart ?tv|bios|driver|teclas?|atajos?)\b/i,
  impresion3d: /\b(impresion ?3d|impresora ?3d|3d ?print\w*|blender|stl|bambu\w*|filamento|3d)\b/i,
  domotica: /\b(domotica|home ?assistant|alexa|google home|smart ?home|casa inteligente|zigbee|matter)\b/i,
  finanzas: /\b(nominas?|impuestos?|hacienda|irpf|renta|ahorr\w+|inver(tir|sion|siones)|bolsa|hipotecas?|finanzas|autonomos?|seguridad social|salario|sueldo|cripto\w*|bitcoin|dinero|deducciones)\b/i,
  apuestas: /\b(apuestas?|combinadas?|cuotas?|winamax|bet365|pronosticos?)\b/i
};
// Los límites \b de JavaScript no entienden tildes ni «ñ»: se quitan antes de mirar, y los patrones van sin ellas.
const AJENO = /\b(recetas?|cocina|cocinar|comidas?|cenas?|postres?|tortilla|restaurantes?|foodie|food|recipe|airfryer|fitness|gym|maquillaje|makeup)\b/i;
const temaDe = (fav) => {
  // Sin descripción no se puede juzgar: lo guardó el usuario, así que pasa (lector.js para si faltan muchas).
  if (!String(fav.texto || '').trim()) return 'sin descripción';
  const canal = decodeURIComponent((String(fav.url).match(/\/@([^/]+)\//) || [])[1] || '');
  // El texto que TikTok añade solo («creado por … con la música …») no dice nada del tema.
  const texto = `${String(fav.texto || '').replace(/creado por .*con la m[uú]sica.*$/i, '')} ${canal}`.replace(/[#_.]/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const tema = Object.keys(TEMAS).find(t => TEMAS[t].test(texto)) || null;
  return AJENO.test(texto) && !['videojuegos', 'ia'].includes(tema) ? null : tema;
};

// favoritos: en el orden de la web (el primero es el más reciente), con { url, id, texto }.
// Devuelve qué hacer en esta ejecución.
const planificar = (favoritos, registro, { maxPorEjecucion = MAX_POR_EJECUCION, primeros = MAX_PRIMERA_VEZ } = {}) => {
  const vistos = new Set(registro.vistos || []);
  const lista = [];
  const ids = new Set();
  for (const fav of favoritos) {
    const id = fav.id || idDeEnlace(fav.url);
    if (!id || ids.has(id)) continue;
    ids.add(id);
    lista.push({ ...fav, id });
  }
  const primeraVez = vistos.size === 0;
  if (primeraVez) {
    const elegidos = lista.slice(0, primeros).reverse();
    // El resto de lo visible queda como «ya visto» para no procesar nunca los antiguos.
    return { primeraVez, nuevos: elegidos.slice(0, maxPorEjecucion), esperan: Math.max(0, elegidos.length - maxPorEjecucion), base: lista.slice(primeros).map(f => f.id), aviso: null, referenciaEncontrada: false };
  }
  const { corte, completo } = buscarCorte(lista.map(f => f.id), vistos);
  // Sin ningún favorito ya visto no se sabe dónde parar: mejor avisar que mandar antiguos.
  if (corte === -1) {
    return { primeraVez, nuevos: [], esperan: 0, base: [], aviso: `No aparece ningún favorito ya visto entre los ${lista.length} primeros: no se manda nada por si TikTok ha cambiado el orden.`, referenciaEncontrada: false };
  }
  // Lo que quede por debajo del último visto sin haber llegado a lo antiguo no se manda: podrían ser antiguos.
  // Lo no visto que quede entre el corte y otros ya vistos es dudoso: se avisa.
  const dudosos = completo ? lista.slice(corte + 1, lista.findLastIndex(f => vistos.has(f.id)) + 1).filter(f => !vistos.has(f.id)).length : lista.length - 1 - corte;
  const aviso = dudosos > 0 ? `Hay ${dudosos} favoritos por debajo de los ya vistos que no se mandan: no se sabe si son nuevos o antiguos.` : null;
  const pendientes = lista.slice(0, corte).filter(f => !vistos.has(f.id));
  // Se procesan del más antiguo al más reciente; si hay más del tope, los más recientes esperan.
  const nuevos = pendientes.slice().reverse().slice(0, maxPorEjecucion);
  return { primeraVez, nuevos, esperan: pendientes.length - nuevos.length, base: [], aviso, referenciaEncontrada: true };
};

// Decide qué hacer con un favorito nuevo: ya está en la biblioteca o se manda.
const decidir = (fav, registro) => {
  const enviados = new Set((registro.enviados || []).map(e => e.id));
  if (enviados.has(fav.id)) return { accion: 'repetido', motivo: 'Ya se mandó antes.' };
  if ((registro.biblioteca || []).includes(fav.id)) return { accion: 'repetido', motivo: 'Ya está en AETERNA-TRANSCRIPTS.' };
  return { accion: 'enviar', motivo: '' };
};

// Sin lista nueva en más de un día. Se avisa cuando el PC lleva casi una hora encendido viéndolo (recién encendido, Firefox aún no ha podido leer) y una vez al día.
const HORA = 3600000;
const avisoSinLista = ({ fecha, desde = 0, visto = 0, avisado = 0 }, ahora = Date.now()) => {
  const edad = ahora - Date.parse(fecha);
  const vieja = !(edad <= 24 * HORA); // sin fecha válida también cuenta
  const racha = ahora - visto < 1.5 * HORA ? desde : ahora; // la tarea corre cada hora: un hueco mayor es que el PC ha estado apagado
  return { vieja, desde: racha, avisar: vieja && ahora - racha >= 50 * 60000 && ahora - avisado > 24 * HORA };
};

module.exports = { avisoSinLista, idDeEnlace, idTrabajo, buscarCorte, registroVacio, planificar, decidir, recientes, temaDe, fechaPublicacion, MARGEN_ANTIGUOS, MAX_PRIMERA_VEZ, MAX_POR_EJECUCION };
