'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  parseCities,
  parseNowPlaying,
  parseChallenge,
  parseDetail,
  parseSearchSubjects,
  parseSubjectAbstract,
} = require('../src/main/douban/parser');
const { CODES } = require('../src/main/util/errors');

const FIXTURES = path.join(__dirname, 'fixtures');
const readFixture = (name) => fs.readFileSync(path.join(FIXTURES, name), 'utf8');

test('parseCities: 解析出全部城市并按 uid 去重', () => {
  const cities = parseCities(readFixture('nowplaying_beijing.html'));
  // 页面中 city-item 共 371 个（热门城市区块与全部城市区块有重复），按 uid 去重后 343 个城市
  assert.equal(cities.length, 343);
  assert.deepEqual(cities[0], { id: '108288', uid: 'beijing', name: '北京' });
  assert.ok(cities.some((c) => c.uid === 'shanghai' && c.name === '上海'));
  assert.equal(new Set(cities.map((c) => c.uid)).size, cities.length);
});

test('parseNowPlaying: 解析正在热映与即将上映影片字段', () => {
  const res = parseNowPlaying(readFixture('nowplaying_beijing.html'));
  assert.ok(res.movies.length > 0, '应有正在热映影片');
  assert.ok(res.upcoming.length > 0, '应有即将上映影片');
  assert.ok(res.totalItems >= res.movies.length + res.upcoming.length);

  const first = res.movies[0];
  assert.match(first.id, /^\d+$/);
  assert.ok(first.title.length > 0);
  assert.ok(first.posterUrl.startsWith('https://'), '海报地址应为 https');
  assert.ok(first.alt.includes(`/subject/${first.id}/`));
  assert.ok(Array.isArray(first.directors));
  assert.ok(Array.isArray(first.actors));

  const known = res.movies.find((m) => m.title === '悲惨世界');
  assert.ok(known, '应包含《悲惨世界》');
  assert.equal(known.id, '36778103');
  assert.equal(known.score, 8.3);
  assert.equal(known.stars, 4.5);
  assert.equal(known.releaseYear, '2026');
  assert.equal(known.region, '法国');
  assert.ok(known.directors.includes('弗雷德·卡瓦耶'));
  assert.ok(known.actors.includes('文森特·林顿'));
  assert.ok(known.voteCount > 0);

  // 即将上映条目不应混入正在热映；暂无评分（data-score="0"）应归一化为 null
  assert.ok(res.movies.every((m) => m.score === null || m.score > 0));
  assert.ok(res.movies.some((m) => m.score === null), '列表中应存在暂无评分的影片');
  assert.ok(res.movies.filter((m) => m.score === null).every((m) => m.stars === null));
});

test('parseNowPlaying: 空页面抛 PARSE_CHANGED', () => {
  assert.throws(
    () => parseNowPlaying('<html><body>nothing</body></html>'),
    (err) => err.code === CODES.PARSE_CHANGED,
  );
});

test('parseChallenge: 识别 SHA-512 挑战页', () => {
  const res = parseChallenge(readFixture('challenge_detail.html'));
  assert.equal(res.isChallenge, true);
  assert.ok(res.tok.length > 0);
  assert.equal(res.cha.length, 128);
  assert.ok(res.red.startsWith('https://movie.douban.com/subject/'));
});

test('parseChallenge: 普通详情页不误判', () => {
  const res = parseChallenge('<html><body><h1>普通页面</h1></body></html>');
  assert.equal(res.isChallenge, false);
});

test('parseDetail: 解析真实详情页 fixture', (t) => {
  const detailPath = path.join(FIXTURES, 'subject_detail.html');
  if (!fs.existsSync(detailPath)) {
    t.skip('尚未抓取 subject_detail.html fixture（需 Electron 隐藏窗口抓取）');
    return;
  }
  const d = parseDetail(fs.readFileSync(detailPath, 'utf8'));
  assert.equal(d.title, '悲惨世界');
  assert.equal(d.originalTitle, 'Les Misérables');
  assert.equal(d.year, '2026');
  assert.equal(d.score, 8.3);
  assert.equal(d.rating.stars, 4);
  assert.ok(d.rating.count > 0);
  assert.deepEqual(d.directors, ['弗雷德·卡瓦耶']);
  assert.ok(d.actors.includes('文森特·林顿'));
  assert.ok(d.genres.includes('剧情') && d.genres.includes('历史'));
  assert.deepEqual(d.countries, ['法国']);
  assert.ok(d.releaseDates.length > 0);
  assert.equal(d.duration, '179分钟');
  assert.ok(d.summary.length > 50, '详情页应解析出简介');
  assert.ok(d.posterUrl.startsWith('https://'));
});

test('parseDetail: 挑战页抛 CHALLENGE_REQUIRED', () => {
  assert.throws(
    () => parseDetail(readFixture('challenge_detail.html')),
    (err) => err.code === CODES.CHALLENGE_REQUIRED,
  );
});

test('parseDetail: 无标题页面抛 PARSE_CHANGED', () => {
  assert.throws(
    () => parseDetail('<html><body><div id="info"></div></body></html>'),
    (err) => err.code === CODES.PARSE_CHANGED,
  );
});

test('parseSearchSubjects: 解析搜索 JSON', () => {
  const list = parseSearchSubjects(readFixture('search_subjects.json'));
  assert.equal(list.length, 5);
  assert.match(list[0].id, /^\d+$/);
  assert.ok(list[0].title.length > 0);
  assert.ok(list[0].posterUrl.startsWith('https://'));
});

test('parseSubjectAbstract: 解析摘要 JSON', () => {
  const d = parseSubjectAbstract(readFixture('subject_abstract.json'));
  assert.equal(d.id, '36778103');
  assert.ok(d.title.includes('悲惨世界'));
  assert.equal(d.score, 8.3);
  assert.equal(d.year, '2026');
  assert.ok(d.directors.includes('弗雷德·卡瓦耶'));
  assert.ok(d.actors.length > 0);
  assert.ok(d.genres.includes('剧情'));
  assert.deepEqual(d.countries, ['法国']);
  assert.equal(d.duration, '179分钟');
  assert.equal(d.summary, '');
  assert.equal(d.source, 'abstract');
});
