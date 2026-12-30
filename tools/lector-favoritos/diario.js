// Tarea del PC: recoge la lista que deja la extensión de Firefox, manda lo nuevo a la cola y lo transcribe aquí, sin Render ni Claude.
//   node diario.js            lo que hace la tarea programada
//   node diario.js LISTA.json otra lista
// Registro de lo ocurrido: tools/.dev/lector/diario.log
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { avisoSinLista } = require('./logica');

const DATOS = path.join(__dirname, '..', '.dev', 'lector');
const LOG = path.join(DATOS, 'diario.log');
const MARCA = path.join(DATOS, 'ultima-lista.txt');
const TANDAS = 6;
const entorno = { ...process.env, AETERNA_LECTOR_DIR: DATOS, AETERNA_BIBLIOTECA: 'https://github.com/GUSL1GHT/AETERNA-TRANSCRIPTS.git', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };

fs.mkdirSync(DATOS, { recursive: true });
if (fs.existsSync(LOG) && fs.statSync(LOG).size > 1024 * 1024) fs.renameSync(LOG, `${LOG}.anterior`);
const log = (t) => { const l = `${new Date().toLocaleString('sv-SE')} ${t}`; console.log(l); fs.appendFileSync(LOG, `${l}\n`); };

const nodo = (carpeta, args, maxMs) => {
  const r = spawnSync(process.execPath, args, { cwd: carpeta, env: entorno, encoding: 'utf8', timeout: maxMs, windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  const salida = `${r.stdout || ''}${r.stderr || ''}`.trim();
  salida.split('\n').filter(l => /^(En cola|AVISO|Apartados|  x |Por hacer|HECHO|ERROR|Transcritos|Gemini|Ya hay|Falta|Descarga fallida)/.test(l)).forEach(l => log(l.trim()));
  if (r.error || ![0, 3].includes(r.status)) log(`Fallo en ${args[0]}: ${(r.error?.message || salida.split('\n').pop() || `código ${r.status}`).slice(0, 300)}`);
  return salida;
};

// La carpeta de Descargas de Windows (la del usuario no es la de fábrica).
const descargas = () => execFileSync('powershell.exe', ['-NoProfile', '-Command', "[Console]::OutputEncoding=[Text.Encoding]::UTF8;(New-Object -ComObject Shell.Application).Namespace('shell:Downloads').Self.Path"], { encoding: 'utf8', windowsHide: true }).trim();

const avisar = (texto) => {
  const guion = `$x=[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime];$d=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent('ToastText02');$t=$d.GetElementsByTagName('text');[void]$t[0].AppendChild($d.CreateTextNode('AETERNA'));[void]$t[1].AppendChild($d.CreateTextNode($env:AETERNA_AVISO));[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($d))`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', guion], { env: { ...process.env, AETERNA_AVISO: texto }, windowsHide: true, timeout: 30000, encoding: 'utf8' });
  if (r.status !== 0) log(`No se pudo mostrar el aviso: ${(r.stderr || '').slice(0, 200)}`);
};

// El mismo problema tres ejecuciones seguidas: se avisa una vez al día, no cada hora.
const avisarProblema = (problema) => {
  const archivo = path.join(DATOS, 'problema.json');
  if (!problema) { fs.rmSync(archivo, { force: true }); return; }
  let p = { veces: 0, avisado: 0 };
  try { p = JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch (_) { /* primera vez */ }
  p.veces++;
  if (p.veces >= 3 && Date.now() - p.avisado > 24 * 3600000) { avisar(`${problema} Díselo a Claude en el chat de AETERNA.`); p.avisado = Date.now(); }
  fs.writeFileSync(archivo, JSON.stringify(p));
};

const vigilarLista = (fecha) => {
  const archivo = path.join(DATOS, 'sin-lista.json');
  let p = {};
  try { p = JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch (_) { /* primera vez */ }
  const { vieja, desde, avisar: toca } = avisoSinLista({ ...p, fecha });
  if (!vieja) { fs.rmSync(archivo, { force: true }); return; }
  if (toca) {
    log('AVISO: más de 24 horas sin lista nueva.');
    avisar('Llevo más de 24 horas sin leer tus favoritos de TikTok. Abre Firefox unos minutos; si ya está abierto, pulsa el icono de AETERNA.');
  }
  fs.writeFileSync(archivo, JSON.stringify({ desde, visto: Date.now(), avisado: toca ? Date.now() : p.avisado || 0 }));
};

const main = () => {
  const lista = process.argv[2] || path.join(descargas(), 'AETERNA', 'favoritos.json');
  let marca = null;
  try { marca = JSON.parse(fs.readFileSync(lista, 'utf8')).fecha; } catch (_) { /* todavía no hay lista */ }
  if (!process.argv[2]) vigilarLista(marca);
  const previa = fs.existsSync(MARCA) ? fs.readFileSync(MARCA, 'utf8') : '';
  let quedan = Boolean(marca) && (Boolean(process.argv[2]) || marca !== previa);
  if (quedan) log(`Lista nueva: ${lista}`);
  const apartados = [];
  let problema = null;
  for (let i = 0; i < TANDAS; i++) {
    let mandado = false;
    if (quedan) {
      const s = nodo(__dirname, ['lector.js', 'leer', '--archivo', lista, '--enviar'], 5 * 60000);
      const m = s.match(/En cola: (\d+)\. Ya estaban: \d+\. Esperan a la próxima: (\d+)/);
      const dudas = /AVISO: (No aparece ningún favorito|Hay \d+ favoritos por debajo)/.test(s);
      if (!m || dudas) problema = (s.match(/AVISO: (.*)/) || [])[1] || 'El lector de favoritos ha fallado.';
      // Si algo falla, la lista no se da por hecha y se repite en la próxima ejecución; lo que ya está en cola se transcribe igual.
      mandado = Number(m?.[1] || 0) > 0;
      quedan = Number(m?.[2] || 0) > 0;
      apartados.push(...s.split('\n').filter(l => l.startsWith('  x ')).map(l => l.slice(4)));
      if (m && !dudas && !quedan && !process.argv[2]) fs.writeFileSync(MARCA, marca);
    }
    // También lo compartido desde el móvil que Render no haya podido descargar.
    const p = nodo(path.join(__dirname, '..', '..', 'backend'), ['procesar-local.js', '--pendientes'], 90 * 60000);
    if (/^AVISO: Gemini no acepta/m.test(p)) problema = 'Gemini no acepta la clave guardada.';
    if (!quedan || /ha llegado a su límite|Ya hay otro proceso|^Falta/m.test(p) || (!mandado && !/^HECHO/m.test(p))) break;
  }
  if (apartados.length) {
    fs.appendFileSync(path.join(path.dirname(lista), 'apartados.txt'), `${apartados.map(a => `${new Date().toLocaleDateString('es-ES')} ${a}`).join('\n')}\n`);
    avisar(`${apartados.length} favoritos no parecen de tus temas y no se han transcrito. Están en Descargas\\AETERNA\\apartados.txt.`);
  }
  avisarProblema(problema);
};

if (process.argv[2] === '--probar-aviso') { avisar('Prueba: así te avisaré si algo falla.'); process.exit(0); }
try { main(); } catch (error) { log(`Fallo: ${error.message}`); process.exitCode = 1; }
