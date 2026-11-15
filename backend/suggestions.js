// Filtro sin Gemini para los vídeos del canal de un creador: compara su título y descripción
// con lo que ya hay en la biblioteca y con los intereses del usuario.
// Categorías: «relacionado» (nuevo y de interés), «tienes» (ya está o lo cubre la biblioteca)
// y «fuera» (nada que ver).

const DEFAULT_INTERESTS = [
  'claude', 'claude code', 'anthropic', 'skill', 'skills', 'plugin', 'plugins', 'mcp', 'codex', 'chatgpt', 'openai',
  'gemini', 'prompt', 'prompts', 'agente', 'agentes', 'ia', 'inteligencia artificial', 'llm', 'github', 'open source',
  'codigo abierto', 'repositorio', 'repo', 'jarvis', 'asistente', 'ollama', 'modelo local', 'modelos', 'tokens',
  'memoria', 'contexto', 'ingenieria inversa', 'remotion', 'automatizacion', 'automatizar', 'programar', 'programacion',
  'vibe coding', 'cursor', 'windows', 'n8n', 'api'
];

const STOPWORDS = new Set(('para como esta este esto estos estas tiene tienes puedes hacer hace sobre desde hasta entre '
  + 'porque cuando donde todo todos toda todas pero mucho muchos mucha nada algo otro otra otros otras solo sola cada '
  + 'video videos aqui ahora tambien mismo misma mejor mejores nuevo nueva nuevos nuevas gratis guia link perfil '
  + 'sigueme siguenos parte cosas cosa forma manera vale bien usar usando with your that this from what have').split(' '));

const normalize = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasTerm = (haystack, term) => new RegExp(`(^|[^a-z0-9])${escapeRe(term)}([^a-z0-9]|$)`).test(haystack);
const words = (text) => (normalize(text).match(/[a-z0-9][a-z0-9.+#-]*[a-z0-9]|[a-z0-9]/g) || [])
  .filter(word => word.length >= 4 && !STOPWORDS.has(word) && !/^\d+$/.test(word));

// Identificador estable del vídeo para no sugerir lo que ya está en la biblioteca.
const videoIdFromUrl = (url) => {
  const text = String(url || '');
  const tiktok = text.match(/tiktok\.com\/@[^/]+\/(?:video|photo)\/(\d+)/i);
  if (tiktok) return `tt:${tiktok[1]}`;
  const youtube = text.match(/(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/)([\w-]{11})/i);
  if (youtube) return `yt:${youtube[1]}`;
  return null;
};

const buildProfile = ({ titles = [], knownIds = [], interests = {} } = {}) => {
  const list = (value) => (Array.isArray(value) ? value.map(normalize).map(item => item.trim()).filter(Boolean) : []);
  const covered = list(interests.cubiertas);
  return {
    titles: titles.map(title => ({ title, words: new Set(words(title)) })),
    knownIds: new Set(knownIds.filter(Boolean)),
    interestTerms: [...new Set([...DEFAULT_INTERESTS, ...list(interests.intereses), ...list(interests.proyectos)])],
    coveredTerms: [...new Set(covered)],
    discardTerms: list(interests.descartar),
    vocabulary: new Set([...titles.flatMap(words), ...covered.flatMap(words)])
  };
};

const classify = (candidate, profile) => {
  const id = videoIdFromUrl(candidate.url);
  if (id && profile.knownIds.has(id)) return { category: 'tienes', reason: 'Ya está en tu biblioteca.', score: 0 };
  const text = normalize(`${candidate.title || ''}\n${candidate.description || ''}`);
  const discard = profile.discardTerms.find(term => hasTerm(text, term));
  if (discard) return { category: 'fuera', reason: `Descartado por «${discard}».`, score: 0 };
  const interest = profile.interestTerms.filter(term => hasTerm(text, term));
  const covered = profile.coveredTerms.filter(term => hasTerm(text, term));
  if (!interest.length && !covered.length) return { category: 'fuera', reason: 'No trata de tus temas.', score: 0 };

  const own = new Set(words(candidate.title || candidate.description));
  let similar = null;
  for (const entry of profile.titles) {
    if (!own.size || !entry.words.size) continue;
    const shared = [...own].filter(word => entry.words.has(word)).length;
    const ratio = shared / Math.min(own.size, entry.words.size);
    if (shared >= 3 && ratio >= 0.6 && (!similar || ratio > similar.ratio)) similar = { ratio, title: entry.title };
  }
  if (similar) return { category: 'tienes', reason: `Parecido a «${similar.title}».`, score: 0 };

  const fresh = [...new Set(words(text))].filter(word => !profile.vocabulary.has(word) && !profile.interestTerms.includes(word));
  if (covered.length && fresh.length < 3) return { category: 'tienes', reason: `Trata de ${covered.slice(0, 3).join(', ')}, que ya tienes.`, score: 0 };
  const topics = [...new Set([...interest, ...covered])].slice(0, 5);
  return { category: 'relacionado', reason: `Habla de ${topics.join(', ')}.`, score: interest.length * 2 + Math.min(fresh.length, 10) - covered.length };
};

// Clasifica y ordena: primero lo nuevo y relacionado, de más a menos interesante.
const rankCandidates = (candidates, profile, excludeUrl = '') => {
  const excluded = videoIdFromUrl(excludeUrl);
  const order = { relacionado: 0, tienes: 1, fuera: 2 };
  return candidates
    .filter(candidate => candidate?.url && (!excluded || videoIdFromUrl(candidate.url) !== excluded))
    .map(candidate => ({ url: candidate.url, title: String(candidate.title || candidate.description || '').slice(0, 160), ...classify(candidate, profile) }))
    .sort((a, b) => order[a.category] - order[b.category] || b.score - a.score);
};

module.exports = { normalize, videoIdFromUrl, buildProfile, classify, rankCandidates, DEFAULT_INTERESTS };
