const test = require('node:test');
const assert = require('node:assert');
const s = require('./suggestions');

const profile = s.buildProfile({
  titles: ['Claude Code Setup: el plugin oficial que recomienda automatizaciones', 'Instala herramientas a tu IA con esta función de Vercel'],
  knownIds: ['tt:111'],
  interests: { cubiertas: ['superpowers', 'graphify'], proyectos: ['combolab'], descartar: ['google wallet'] }
});

test('identificadores de TikTok y YouTube', () => {
  assert.strictEqual(s.videoIdFromUrl('https://www.tiktok.com/@a/video/123?x=1'), 'tt:123');
  assert.strictEqual(s.videoIdFromUrl('https://www.tiktok.com/@a/photo/456'), 'tt:456');
  assert.strictEqual(s.videoIdFromUrl('https://www.youtube.com/shorts/YJbUv8BIZRY'), 'yt:YJbUv8BIZRY');
  assert.strictEqual(s.videoIdFromUrl('https://youtu.be/dQw4w9WgXcQ'), 'yt:dQw4w9WgXcQ');
});

test('lo que ya está en la biblioteca', () => {
  assert.strictEqual(s.classify({ url: 'https://www.tiktok.com/@a/video/111', title: 'Claude' }, profile).category, 'tienes');
  assert.strictEqual(s.classify({ url: 'https://www.tiktok.com/@a/video/2', title: 'Claude Code Setup: el plugin oficial que recomienda automatizaciones gratis' }, profile).category, 'tienes');
  assert.strictEqual(s.classify({ url: 'https://www.tiktok.com/@a/video/3', title: 'Superpowers para Claude Code' }, profile).category, 'tienes');
});

test('fuera de tema y descartes', () => {
  assert.strictEqual(s.classify({ url: 'https://www.tiktok.com/@a/video/4', title: 'Receta de tortilla de patatas' }, profile).category, 'fuera');
  assert.strictEqual(s.classify({ url: 'https://www.tiktok.com/@a/video/5', title: 'Gemini + Google Wallet: pregúntale en qué gastas' }, profile).category, 'fuera');
});

test('nuevo y relacionado, ordenado primero', () => {
  const ranked = s.rankCandidates([
    { url: 'https://www.tiktok.com/@a/video/4', title: 'Receta de tortilla de patatas' },
    { url: 'https://www.tiktok.com/@a/video/6', title: 'Nuevo MCP para que Claude Code controle Blender y genere escenas 3D' },
    { url: 'https://www.tiktok.com/@a/video/111', title: 'Ya visto' }
  ], profile, 'https://www.tiktok.com/@a/video/999');
  assert.strictEqual(ranked[0].category, 'relacionado');
  assert.match(ranked[0].reason, /mcp|claude/);
  assert.deepStrictEqual(ranked.map(r => r.category), ['relacionado', 'tienes', 'fuera']);
});

test('excluye el propio vídeo compartido', () => {
  const ranked = s.rankCandidates([{ url: 'https://www.tiktok.com/@a/video/999', title: 'Claude MCP' }], profile, 'https://www.tiktok.com/@a/video/999?x=1');
  assert.strictEqual(ranked.length, 0);
});
