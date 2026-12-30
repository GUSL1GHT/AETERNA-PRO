// Lee tus Favoritos de TikTok, solo, cada 6 horas (fondo.js), o con el botón si se había parado, y guarda la lista en el PC. No envía nada a ningún sitio.
// Usa la sesión que el usuario ya tiene abierta: no lee contraseñas ni cookies. Si TikTok pide una verificación, se para.
(() => {
  const DIAS = 31;
  const MARGEN = 40; // antiguos seguidos que se miran antes de parar
  const MAX_BAJADAS = 80;
  const esperar = (ms) => new Promise(r => setTimeout(r, ms));
  const publicado = (id) => Number(BigInt(id) >> 32n) * 1000; // la fecha de publicación va dentro del id
  const e2e = (n) => document.querySelector(`[data-e2e="${n}"]`);
  const esperarA = async (n, ms = 15000) => { for (let t = 0; t < ms && !e2e(n); t += 500) await esperar(500); return e2e(n); };

  const boton = document.createElement('button');
  boton.type = 'button';
  boton.id = 'aeterna-favoritos';
  boton.textContent = 'AETERNA';
  boton.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483647;padding:12px 16px;max-width:320px;font:600 14px system-ui;color:#fff;background:#1f3a34;border:1px solid #fff;border-radius:8px;cursor:pointer;text-align:left';
  const decir = (t) => { boton.textContent = `AETERNA: ${t}`; };

  const vigilar = () => {
    const parar = (t, sinSesion = false) => { throw Object.assign(new Error(t), { verificacion: true, sinSesion }); };
    if (document.querySelector('#captcha-verify-container, [id*="captcha"], iframe[src*="captcha"]')) parar('TikTok pide una verificación. Me paro aquí.');
    if (/^\/login/.test(location.pathname) || document.querySelector('[data-e2e="top-login-button"], #loginContainer')) parar('TikTok pide iniciar sesión.', true);
    if (!e2e('favorites-item') && /número máximo de intentos|maximum number of attempts|too many attempts/i.test(document.body.innerText)) parar('TikTok ha limitado los intentos.');
  };

  // conocidos: ids de la última lectura. En la automática basta con llegar a 5 de ellos; sin ellos, se baja hasta cubrir DIAS.
  const SUFICIENTES = 5;
  const leer = async (conocidos) => {
    const antes = new Set(conocidos);
    let delante = !document.hidden;
    if (!e2e('favorites-tab')) {
      const perfil = e2e('nav-profile');
      const enlace = perfil && (perfil.matches('a') ? perfil : perfil.querySelector('a') || perfil);
      vigilar();
      if (enlace) enlace.click();
      if (!(await esperarA('favorites-tab'))) vigilar();
      if (!e2e('favorites-tab')) throw new Error('no encuentro la pestaña Favoritos. Abre tu perfil y vuelve a pulsar.');
    }
    e2e('favorites-tab').click();
    vigilar();
    if (!(await esperarA('favorites-item'))) vigilar();
    if (!e2e('favorites-item')) throw new Error('la pestaña Favoritos sale vacía o ha cambiado.');
    const lista = new Map();
    const recoger = () => {
      for (const a of document.querySelectorAll('[data-e2e="favorites-item"] a[href*="/video/"], [data-e2e="favorites-item"] a[href*="/photo/"]')) {
        const url = a.href.split('?')[0];
        const id = (url.match(/\/(?:video|photo)\/(\d{8,25})$/) || [])[1];
        if (id && !lista.has(id)) lista.set(id, { url, texto: (a.querySelector('img[alt]')?.alt || a.title || a.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 600) });
      }
    };
    const desde = Date.now() - DIAS * 86400000;
    let quietos = 0;
    let fin = 'maximo';
    recoger();
    for (let i = 0; i < MAX_BAJADAS; i++) {
      const ids = [...lista.keys()];
      const recientes = ids.findLastIndex(id => publicado(id) >= desde) + 1;
      decir(`leyendo… ${ids.length} favoritos (no cambies de pestaña)`);
      if (ids.filter(id => antes.has(id)).length >= SUFICIENTES) { fin = 'conocidos'; break; }
      if (ids.length - recientes >= MARGEN) { fin = 'margen'; break; }
      // Firefox no carga más al bajar en una pestaña de fondo: solo entonces se trae delante.
      if (quietos >= 2 && !delante) { delante = true; quietos = 0; await browser.runtime.sendMessage({ tipo: 'delante' }); await esperar(1000); }
      if (quietos >= 4) { fin = 'final'; break; }
      [...document.querySelectorAll('[data-e2e="favorites-item"]')].at(-1)?.scrollIntoView({ block: 'end' });
      await esperar(2500);
      vigilar();
      recoger();
      quietos = lista.size === ids.length ? quietos + 1 : 0;
    }
    if (fin === 'final' && document.hidden) throw Object.assign(new Error('Firefox está tapado.'), { tapada: true });
    if (fin === 'final' && antes.size && ![...lista.keys()].some(id => antes.has(id))) throw new Error('la lista se ha cargado a medias.');
    const datos = { formato: 'aeterna-favoritos', version: 1, fecha: new Date().toISOString(), dias: DIAS, fin, favoritos: [...lista.values()] };
    if (fin === 'maximo') throw new Error('la lista es demasiado larga y no he llegado al final.');
    await browser.runtime.sendMessage({ tipo: 'lista', datos });
    decir(`listo, ${lista.size} favoritos guardados.`);
  };

  const lanzar = async (conocidos) => {
    boton.disabled = true;
    try { await leer(conocidos); } catch (e) {
      decir(e.message);
      await browser.runtime.sendMessage({ tipo: 'fallo', texto: e.message, verificacion: Boolean(e.verificacion), sinSesion: Boolean(e.sinSesion), tapada: Boolean(e.tapada) }).catch(() => {});
    }
    boton.disabled = false;
  };
  boton.addEventListener('click', () => lanzar([])); // a mano se lee el último mes entero
  const poner = () => { if (!boton.isConnected && document.body) document.body.append(boton); };
  // En el día a día no se ve nada: solo aparece en la pestaña que abre la extensión, o si la lectura automática está parada y hay que reanudarla.
  const conSesion = () => { const n = e2e('nav-profile'); return !e2e('top-login-button') && /\/@[\w.]/.test((n?.closest('a') || n?.querySelector('a'))?.getAttribute('href') || ''); };
  (async () => {
    for (let i = 0; i < 20 && !conSesion(); i++) await esperar(1000);
    if (conSesion()) await browser.runtime.sendMessage({ tipo: 'sesion' });
  })().catch(() => {});
  browser.runtime.sendMessage({ tipo: 'inicio' }).then(async (r) => {
    if (!r?.automatica && !r?.parado) return;
    poner();
    setInterval(poner, 3000); // TikTok rehace la página al navegar
    if (!r.automatica) { decir('reanudar la lectura automática'); return; }
    await esperar(5000);
    lanzar(r.conocidos);
  }).catch(() => {});
})();
