# Estado actual de AETERNA-PRO

- Fecha: 2026-12-22.
- Última IA: Claude Code (sesión de evolución de AETERNA-PRO).

## Hecho hoy

- Auditoría: `codex/visual-text-extraction` y `beta-v1.1-url-whisper` tenían el mismo código; solo diferían en esta ficha. Web en GitHub Pages; backend en Render (`server-v11.js`), por lo que consta en la documentación probablemente en el plan gratuito, sin disco persistente. `GUSL1GHT/AETERNA-TRANSCRIPTS` es público.
- **Cola en segundo plano**: compartir guarda la URL al instante en el dispositivo (IndexedDB, `outbox.js`) y la envía a `POST /api/jobs`; el service worker la reenvía con Background Sync si falla. El backend apunta el trabajo en `cola/<id>.json` del repositorio de la biblioteca, lo procesa de uno en uno con reintentos (30 s, 2 min, 5 min) y publica el resultado en un solo commit. `GET /api/jobs` lista la cola y retoma los pendientes que quedaron a medias por un reinicio; `POST /api/jobs/:id/retry` reintenta los errores.
- **Formato legible**: segunda pasada de texto de Gemini (`formatForLibrary`) al formato de AETERNA-TRANSCRIPTS. El archivo va a `<Tema>/AAAA-MM-DD · Título.md` con su fila en el `Índice.md` y el contador del README. Si el tema es dudoso o la comprobación falla, se guarda en `transcripts/AAAA/MM/` con el texto original, para revisión. Reglas de la comprobación, acordadas con la sesión que mantiene la biblioteca: URLs, `usuario/repositorio`, cifras y palabras con mayúsculas internas obligatorias; palabras solo en mayúsculas como aviso; al menos el 45 % de las palabras. Sobre los 73 pares reales de la biblioteca coincide en 66; los 7 restantes irían a revisión.
- A petición del usuario, con la cola disponible (Gemini, GitHub y repositorio) solo queda el botón «Guardar en la cola»: compartir y volver a TikTok. La transcripción inmediata solo aparece si GitHub no está conectado. `/api/transcribe-url` se refactorizó a `transcribeFromUrl` sin cambiar sus respuestas.
- `tools/check-dev.ps1` funciona también en Windows PowerShell 5.

## Pruebas

- `npm test` en `backend/`: 19 de 19 (incluye `library-format.test.js` y `job-queue.test.js`).
- De principio a fin en local con GitHub y Gemini **simulados** sobre una copia de la biblioteca (script en el scratchpad de la sesión, no versionado): compartir → «Guardado ✓» al instante → Procesando → Hecho; archivo, índice, README y estado en un único commit; servidor apagado → el enlace queda en el móvil y se envía al reabrir; trabajo pendiente tras reinicio → se retoma; error → Reintentar → Hecho. Vista móvil comprobada.
- **Sin comprobar**: el service worker y Background Sync en un Chrome real (el navegador integrado no admite service workers; el script carga sin errores en una simulación); la calidad del formato con Gemini real; el flujo en Render.

## Segunda ronda (15/11, tras la primera prueba real)

- Los 2 primeros vídeos reales (`vm.tiktok.com`, @ia.cadasemana) quedaron «Para revisar» como «Vídeo sin título»: falló la segunda pasada de Gemini y el motivo no quedaba registrado. Corregido: Flash-Lite primero (más cuota y distinto del modelo que transcribe), los fallos temporales al ordenar se reintentan sin volver a transcribir, el motivo se anota en Notas y el título provisional sale de la transcripción. Causa exacta sin confirmar (sin acceso a los registros de Render); lo más probable es el límite de peticiones de la cuota gratuita.
- Pegar un enlace en la casilla lo guarda solo (también con Intro); ya no hay botón «Guardar en la cola».
- Nueva sección «Descripción del creador» con la descripción del vídeo tal cual (yt-dlp, sin coste de Gemini) y el enlace al perfil del creador; también se pasa a Gemini como contexto para el título y el tema. Comprobado en local con TikTok y YouTube reales; en Render, YouTube puede bloquear la lectura (el vídeo se procesa igual sin ella). Aviso enviado a la sesión de AETERNA-TRANSCRIPTS.
- Causa real de «Para revisar» (anotada por la propia app): Render instala `@google/genai` 3.x, que usa la API v1 sin modo JSON. Corregido fijando `v1beta` (comprobado con la 3.3.0). El service worker pide los archivos con no-cache para no servir la versión anterior.
- Retirada «Crear guía paso a paso» (botón y `/api/create-guide`) a petición del usuario.
- Botón «Quitar» en los vídeos terminados (`POST /api/jobs/:id/remove`, borra solo `cola/<id>.json`) y estado «Revisado» automático cuando el archivo para revisión ya no está en `transcripts/`. Primer vídeo real bien ordenado confirmado por el usuario (Skills y Claude Code).
- Sugerencias del canal del creador («Ver relacionados» + «Añadir», sin Gemini): 682e54d, publicado el 23/12. Botón y lista comprobados en la interfaz con datos simulados.

## Separación por categorías (publicada el 23/12)

- Las 8 carpetas de trabajo no cambian. Dinero y salud van a la carpeta raíz `Finanzas y salud/` (solo contenido público). Todo lo demás va a `Otros temas/<subtema>/`, con su `Índice.md`, un `Otros temas/Índice.md` general y una fila en el README. Subtemas en lista cerrada (`OTHER_TOPICS` en `library-format.js`); lo desconocido o dudoso va a `Sin clasificar`, nunca a una carpeta de trabajo.
- Gemini decide con la transcripción completa; el tema queda en Notas (`Tema:`) y, en Juegos, también el juego (Notas y columna del índice).
- `transcripts/` queda solo para trabajo con texto incompleto o cuando Gemini no pudo ordenar el texto. Lo de Finanzas y salud u Otros temas con texto incompleto va a su carpeta con aviso y el original.
- Comprobado: 28 pruebas del backend y 9 del lector; publicación simulada sobre una copia de la biblioteca real; duplicados en subcarpetas; app en tamaño móvil con respuestas simuladas. **Sin comprobar**: el acierto de Gemini real al clasificar (no hay clave local); se verá con los primeros vídeos tras publicar.

## Publicación

- Con autorización del usuario, `4ef2905`, `3cec077`, `81fd405` y `a8e8ccc` se subieron a `beta-v1.1-url-whisper` (despliegue) y a `codex/visual-text-extraction` el 15/11/2026.
- 23/12/2026: con autorización del usuario se publicaron en las mismas ramas las sugerencias del canal (682e54d), la separación por categorías y el arreglo de los enlaces con «＠».

## Siguiente paso

1. Compartir un vídeo real desde el móvil y revisar el archivo publicado en AETERNA-TRANSCRIPTS.
2. Si Gemini resume demasiado, ajustar el prompt de `formatForLibrary` (los vídeos irían a `transcripts/` para revisión, sin pérdida).

## Bloqueos

- Riesgo conocido: en el plan gratuito de Render, un vídeo interrumpido por un reinicio espera hasta la próxima vez que se abra la app.
