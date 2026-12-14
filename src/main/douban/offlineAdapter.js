'use strict';

const fs = require('node:fs');
const { ORIGIN } = require('../util/constants');

function numOrNull(v) {
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

/** 旧豆瓣 v2 格式 subject → 内部 MovieDetail 模型 */
function adaptOfflineSubject(raw) {
  const ratingRaw = raw.rating || {};
  const average = numOrNull(ratingRaw.average);
  const starsRaw = numOrNull(ratingRaw.stars);
  const images = raw.images || {};
  const names = (list) =>
    Array.isArray(list) ? list.map((x) => (typeof x === 'string' ? x : x && x.name)).filter(Boolean) : [];

  return {
    id: String(raw.id ?? ''),
    title: raw.title || '',
    originalTitle: raw.original_title || '',
    year: String(raw.year || ''),
    score: average,
    rating: {
      average,
      stars: starsRaw === null ? null : starsRaw / 10,
      count: numOrNull(ratingRaw.ratings_count ?? raw.ratings_count),
    },
    directors: names(raw.directors),
    actors: names(raw.casts),
    genres: Array.isArray(raw.genres) ? raw.genres : [],
    countries: Array.isArray(raw.countries) ? raw.countries : [],
    languages: [],
    releaseDates: Array.isArray(raw.pubdates) ? raw.pubdates : [],
    duration: Array.isArray(raw.durations) ? raw.durations[0] || '' : '',
    aka: Array.isArray(raw.aka) ? raw.aka : [],
    imdb: '',
    summary: raw.summary || '',
    posterUrl: images.large || images.medium || images.small || '',
    shortComment: null,
    alt: raw.alt || (raw.id ? `${ORIGIN}/subject/${raw.id}/` : ''),
    offline: true,
    source: 'offline',
  };
}

/** MovieDetail → 列表项 MovieSummary */
function toSummary(movie) {
  if (!movie) return null;
  return {
    id: String(movie.id ?? ''),
    title: movie.title || '',
    score: movie.score ?? null,
    stars: movie.rating ? movie.rating.stars ?? null : movie.stars ?? null,
    releaseYear: movie.releaseYear || movie.year || '',
    region: movie.region || (Array.isArray(movie.countries) ? movie.countries.join(' / ') : ''),
    duration: movie.duration || '',
    posterUrl: movie.posterUrl || '',
    alt: movie.alt || '',
    isNew: Boolean(movie.isNew),
    offline: Boolean(movie.offline),
  };
}

/**
 * 加载离线示例数据（素材包 15 部旧豆瓣 v2 格式 JSON）
 * @param {string} filePath
 * @returns {{list: object[], byId: Map<string, object>}}
 */
function loadOfflineData(filePath) {
  const rawText = fs.readFileSync(filePath, 'utf8');
  const arr = JSON.parse(rawText);
  if (!Array.isArray(arr)) throw new Error('离线示例数据格式错误：应为数组');
  const list = arr.map(adaptOfflineSubject).filter((m) => m.id && m.title);
  const byId = new Map(list.map((m) => [m.id, m]));
  return { list, byId };
}

module.exports = { adaptOfflineSubject, toSummary, loadOfflineData };
