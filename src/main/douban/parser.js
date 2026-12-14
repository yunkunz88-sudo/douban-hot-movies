'use strict';

const cheerio = require('cheerio');
const { CODES, AppError } = require('../util/errors');
const { ORIGIN } = require('../util/constants');

function parseError(message, detail) {
  return new AppError(CODES.PARSE_CHANGED, message, { detail });
}

function stripBom(text) {
  return String(text).replace(/^﻿/, '');
}

function cleanText(input) {
  return String(input ?? '')
    .replace(/　/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitList(input, sep = /\s*\/\s*/) {
  if (!input) return [];
  return String(input)
    .split(sep)
    .map((s) => cleanText(s))
    .filter(Boolean);
}

function absUrl(url) {
  const s = cleanText(url);
  if (!s) return '';
  if (s.startsWith('//')) return `https:${s}`;
  if (s.startsWith('http://') || s.startsWith('https://')) return s;
  return '';
}

function parseNumber(input) {
  if (input === null || input === undefined) return null;
  const s = cleanText(input);
  if (!s || s === '暂无' || s === '暂无评分') return null;
  const n = Number.parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

/** 解析城市列表：<a class="city-item" id="108288" uid="beijing">北京</a> */
function parseCities(html) {
  const $ = cheerio.load(String(html || ''));
  const seen = new Set();
  const cities = [];

  $('a.city-item').each((_, el) => {
    const $el = $(el);
    const uid = cleanText($el.attr('uid'));
    const id = cleanText($el.attr('id'));
    const name = cleanText($el.text());
    if (!uid || !name || seen.has(uid)) return;
    seen.add(uid);
    cities.push({ id, uid, name });
  });

  if (cities.length === 0) {
    throw parseError('未能解析出城市列表，页面结构可能已变化');
  }
  return cities;
}

/** 解析正在热映 / 即将上映列表页 */
function parseNowPlaying(html) {
  const $ = cheerio.load(String(html || ''));
  const nodes = $('li.list-item');
  if (nodes.length === 0) {
    throw parseError('未能解析出影片列表，页面结构可能已变化');
  }

  const nowplaying = [];
  const upcoming = [];

  nodes.each((_, el) => {
    const $el = $(el);
    const id = cleanText($el.attr('data-subject') || $el.attr('id'));
    const title = cleanText($el.attr('data-title')) || cleanText($el.find('.stitle a').first().text());
    if (!id || !title) return;

    const scoreRaw = parseNumber($el.attr('data-score'));
    // 豆瓣列表页暂无评分时 data-score="0"，按无评分处理
    const score = scoreRaw !== null && scoreRaw > 0 ? scoreRaw : null;
    const starRaw = parseNumber($el.attr('data-star'));
    const voteRaw = parseNumber($el.attr('data-votecount'));
    const wishRaw = parseNumber($el.attr('data-wish'));
    const posterUrl = absUrl(
      $el.find('.poster img').first().attr('src') || $el.find('img').first().attr('src'),
    );

    const item = {
      id,
      title,
      score,
      stars: starRaw === null || starRaw <= 0 ? null : starRaw / 10,
      releaseYear: cleanText($el.attr('data-release')),
      duration: cleanText($el.attr('data-duration')),
      region: cleanText($el.attr('data-region')),
      directors: splitList($el.attr('data-director')),
      actors: splitList($el.attr('data-actors')),
      posterUrl,
      alt: `${ORIGIN}/subject/${id}/`,
      isNew: $el.find('.new-show').length > 0,
      voteCount: voteRaw === null ? null : Math.trunc(voteRaw),
      wishCount: wishRaw === null ? null : Math.trunc(wishRaw),
    };

    const category = cleanText($el.attr('data-category')).toLowerCase();
    if (category === 'upcoming') {
      upcoming.push(item);
    } else if (category === 'nowplaying' || category === '') {
      nowplaying.push(item);
    }
  });

  if (nowplaying.length === 0 && upcoming.length === 0) {
    throw parseError('影片列表为空或字段解析失败');
  }

  return {
    movies: nowplaying,
    upcoming,
    totalItems: nodes.length,
  };
}

/** 识别详情页反爬挑战页（SHA-512 工作量证明） */
function parseChallenge(html) {
  const s = String(html || '');
  const isChallenge = /id=["']cha["']/.test(s) && /sha512/i.test(s) && /id=["']tok["']/.test(s);
  if (!isChallenge) return { isChallenge: false };
  const pick = (name) => {
    const m = s.match(new RegExp(`id=["']${name}["'][^>]*value=["']([^"']*)["']`, 'i'));
    return m ? m[1] : '';
  };
  return {
    isChallenge: true,
    tok: pick('tok'),
    cha: pick('cha'),
    red: pick('red'),
  };
}

/** 从 #info 区块提取“标签: 值”行 */
function extractInfoLines($) {
  const raw = $('#info').html() || '';
  if (!raw) return {};
  const withBreaks = raw.replace(/<br\s*\/?>/gi, '\n');
  const $wrap = cheerio.load(`<div>${withBreaks}</div>`);
  const lines = $wrap('div')
    .text()
    .split('\n')
    .map((l) => cleanText(l))
    .filter(Boolean);
  const map = {};
  for (const line of lines) {
    const m = line.match(/^([^:：]+)[:：]\s*(.*)$/);
    if (!m) continue;
    const key = cleanText(m[1]);
    const value = cleanText(m[2]);
    if (!map[key]) map[key] = value;
  }
  return map;
}

/** 解析电影详情页 HTML */
function parseDetail(html) {
  const s = String(html || '');
  if (parseChallenge(s).isChallenge) {
    throw new AppError(CODES.CHALLENGE_REQUIRED, '详情页返回了豆瓣校验挑战页', {
      detail: { reason: 'challenge' },
    });
  }

  const $ = cheerio.load(s);
  let title =
    cleanText($('#content h1 span[property="v:itemreviewed"]').first().text()) ||
    cleanText($('h1 span[property="v:itemreviewed"]').first().text()) ||
    cleanText($('#content h1').first().text()).replace(/\(.*$/, '').trim();

  if (!title) {
    throw parseError('未能解析出影片标题，页面结构可能已变化');
  }

  // 详情页 h1 通常是「中文名 原文名」，拆出原名便于分层展示
  let originalTitle = '';
  const splitTitle = title.match(/^([一-鿿][一-鿿·：:，,！!？?0-9\s]*?)\s+([A-Za-zÀ-ɏ].*)$/);
  if (splitTitle) {
    title = splitTitle[1].trim();
    originalTitle = splitTitle[2].trim();
  }

  const $info = $('#info');
  const infoLines = extractInfoLines($);

  const genres = [];
  $info.find('span[property="v:genre"]').each((_, el) => {
    const t = cleanText($(el).text());
    if (t && !genres.includes(t)) genres.push(t);
  });
  if (genres.length === 0 && infoLines['类型']) genres.push(...splitList(infoLines['类型']));

  const directors = [];
  $info.find('a[rel="v:directedBy"]').each((_, el) => {
    const t = cleanText($(el).text());
    if (t && !directors.includes(t)) directors.push(t);
  });
  if (directors.length === 0 && infoLines['导演']) directors.push(...splitList(infoLines['导演']));

  const actors = [];
  $info.find('a[rel="v:starring"]').each((_, el) => {
    const t = cleanText($(el).text());
    if (t && !actors.includes(t)) actors.push(t);
  });
  if (actors.length === 0 && infoLines['主演']) actors.push(...splitList(infoLines['主演']));

  const releaseDates = [];
  $info.find('span[property="v:initialReleaseDate"]').each((_, el) => {
    const t = cleanText($(el).text());
    if (t) releaseDates.push(t);
  });
  if (releaseDates.length === 0 && infoLines['上映日期']) {
    releaseDates.push(...splitList(infoLines['上映日期']));
  }

  const runtimeSpans = [];
  $info.find('span[property="v:runtime"]').each((_, el) => {
    const t = cleanText($(el).text());
    if (t) runtimeSpans.push(t);
  });
  const duration = runtimeSpans.join(' / ') || infoLines['片长'] || '';

  const countries = splitList(infoLines['制片国家/地区']);
  const languages = splitList(infoLines['语言']);
  const aka = splitList(infoLines['又名']);
  const imdb = infoLines['IMDb'] || '';

  const average = parseNumber(
    $('strong.rating_num[property="v:average"]').first().text() ||
      $('#interest_sectl strong.rating_num').first().text(),
  );
  const votesText = cleanText(
    $('span[property="v:votes"]').first().text() || $('#interest_sectl .rating_sum span').first().text(),
  );
  const voteCount = Number.parseInt(votesText, 10);
  let stars = null;
  const starClass =
    $(
      '#interest_sectl .rating_self .bigstar, .rating_self .bigstar, #interest_sectl .rating_self [class*="allstar"], .rating_self [class*="allstar"]',
    )
      .first()
      .attr('class') || '';
  const starMatch = starClass.match(/(?:bigstar|allstar)(\d+)/);
  if (starMatch) stars = Number(starMatch[1]) / 10;

  const summary = cleanText(
    $('span[property="v:summary"]').first().text() || $('#link-report-intra span[property="v:summary"]').text(),
  );

  const posterUrl = absUrl($('#mainpic img').first().attr('src'));
  const yearAttr =
    cleanText($('#content h1 .year').first().text()).replace(/[()]/g, '') || '';

  return {
    id: null,
    title,
    originalTitle,
    year: yearAttr,
    score: average,
    rating: {
      average,
      stars,
      count: Number.isFinite(voteCount) ? voteCount : null,
    },
    directors,
    actors,
    genres,
    countries,
    languages,
    releaseDates,
    duration,
    aka,
    imdb,
    summary,
    posterUrl,
    shortComment: null,
    alt: '',
    source: 'detail-page',
  };
}

/** 解析 /j/search_subjects 返回 */
function parseSearchSubjects(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(stripBom(input));
    } catch (e) {
      throw parseError('搜索接口返回的不是合法 JSON', { error: e.message });
    }
  }
  const list = data && Array.isArray(data.subjects) ? data.subjects : [];
  return list.map((s) => ({
    id: String(s.id),
    title: cleanText(s.title),
    score: parseNumber(s.rate),
    posterUrl: absUrl(s.cover),
    alt: absUrl(s.url) || `${ORIGIN}/subject/${s.id}/`,
    isNew: Boolean(s.is_new),
  }));
}

/** 解析 /j/subject_abstract 返回 */
function parseSubjectAbstract(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(stripBom(input));
    } catch (e) {
      throw parseError('摘要接口返回的不是合法 JSON', { error: e.message });
    }
  }
  const s = data && data.subject;
  if (!s || !s.id) {
    throw parseError('摘要接口未返回影片信息');
  }
  const average = parseNumber(s.rate);
  const star = parseNumber(s.star);
  return {
    id: String(s.id),
    title: cleanText(s.title),
    originalTitle: '',
    year: cleanText(s.release_year),
    score: average,
    rating: {
      average,
      stars: star === null ? null : Math.min(5, star),
      count: null,
    },
    directors: Array.isArray(s.directors) ? s.directors : [],
    actors: Array.isArray(s.actors) ? s.actors : [],
    genres: Array.isArray(s.types) ? s.types : [],
    countries: s.region ? splitList(s.region) : [],
    languages: [],
    releaseDates: [],
    duration: cleanText(s.duration),
    aka: [],
    imdb: '',
    summary: '',
    posterUrl: '',
    shortComment: s.short_comment
      ? {
          content: cleanText(s.short_comment.content),
          author: cleanText(s.short_comment.author),
        }
      : null,
    alt: absUrl(s.url) || '',
    source: 'abstract',
  };
}

module.exports = {
  parseCities,
  parseNowPlaying,
  parseChallenge,
  parseDetail,
  parseSearchSubjects,
  parseSubjectAbstract,
  cleanText,
  splitList,
};
