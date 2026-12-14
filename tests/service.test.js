'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { MovieService, filterMovies } = require('../src/main/douban/service');
const { JsonCacheStore } = require('../src/main/cache/store');
const { loadOfflineData, toSummary } = require('../src/main/douban/offlineAdapter');
const { AppError, CODES } = require('../src/main/util/errors');
const { CACHE_TTL } = require('../src/main/util/constants');

const FIXTURES = path.join(__dirname, 'fixtures');
const NOWPLAYING_HTML = fs.readFileSync(path.join(FIXTURES, 'nowplaying_beijing.html'), 'utf8');
const ABSTRACT_JSON = JSON.parse(
  fs.readFileSync(path.join(FIXTURES, 'subject_abstract.json'), 'utf8'),
);

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'douban-service-test-'));
}

function createFakeClient({ html, json } = {}) {
  const calls = [];
  return {
    calls,
    async getHtml(url, opts) {
      calls.push({ type: 'html', url, opts });
      if (typeof html === 'function') return html(url, opts);
      if (html instanceof Error) throw html;
      return html;
    },
    async getJson(url, opts) {
      calls.push({ type: 'json', url, opts });
      if (typeof json === 'function') return json(url, opts);
      if (json instanceof Error) throw json;
      return json;
    },
  };
}

function makeService({ client, clock = { now: 1000000 }, detailFetcher, offline = true } = {}) {
  const cache = new JsonCacheStore({ dir: tmpDir(), now: () => clock.now });
  const offlineData = offline
    ? loadOfflineData(path.resolve(__dirname, '..', 'resources', 'offline-movies.json'))
    : { list: [], byId: new Map() };
  const svc = new MovieService({
    client: client || createFakeClient({ html: NOWPLAYING_HTML }),
    cache,
    detailFetcher,
    offlineData,
    now: () => clock.now,
  });
  return { svc, cache, clock };
}

test('离线示例数据：15 部影片可加载并转换为列表项', () => {
  const data = loadOfflineData(path.resolve(__dirname, '..', 'resources', 'offline-movies.json'));
  assert.equal(data.list.length, 15);
  assert.ok(data.byId.has('1889243'));
  const detail = data.byId.get('1889243');
  assert.equal(detail.title, '星际穿越');
  assert.equal(detail.score, 9.3);
  assert.ok(detail.summary.length > 0);
  const summary = toSummary(detail);
  assert.equal(summary.id, '1889243');
  assert.equal(summary.score, 9.3);
  assert.equal(summary.offline, true);
  assert.ok(summary.posterUrl.length > 0);
});

test('getCities: 网络成功写缓存，第二次直接命中缓存', async () => {
  const clock = { now: 1000000 };
  const client = createFakeClient({ html: NOWPLAYING_HTML });
  const { svc } = makeService({ client, clock });

  const r1 = await svc.getCities();
  assert.equal(r1.source, 'network');
  assert.equal(r1.cities.length, 343);
  assert.equal(client.calls.length, 1);

  const r2 = await svc.getCities();
  assert.equal(r2.source, 'cache');
  assert.equal(r2.cities.length, 343);
  assert.equal(client.calls.length, 1, '命中缓存后不应再请求');
});

test('getCities: 网络失败且无缓存时回退内置城市种子', async () => {
  const client = createFakeClient({
    html: new AppError(CODES.NETWORK_OFFLINE),
  });
  const { svc } = makeService({ client });
  const res = await svc.getCities();
  assert.equal(res.source, 'seed');
  assert.ok(res.cities.length >= 30);
  assert.ok(res.warning.includes('内置常用城市'));
  assert.equal(res.error.code, CODES.NETWORK_OFFLINE);
});

test('getCities: 网络失败但有缓存时返回过期缓存', async () => {
  let fail = false;
  const client = createFakeClient({
    html: () => {
      if (fail) throw new AppError(CODES.NETWORK_OFFLINE);
      return NOWPLAYING_HTML;
    },
  });
  const clock = { now: 1000000 };
  const { svc } = makeService({ client, clock });
  await svc.getCities();
  fail = true;
  clock.now += CACHE_TTL.cities + 1;
  const res = await svc.getCities();
  assert.equal(res.source, 'stale-cache');
  assert.equal(res.cities.length, 343);
  assert.ok(res.warning.includes('缓存'));
});

test('getNowPlaying: 网络成功返回正在热映列表并写缓存', async () => {
  const clock = { now: 1000000 };
  const client = createFakeClient({ html: NOWPLAYING_HTML });
  const { svc } = makeService({ client, clock });

  const res = await svc.getNowPlaying('beijing');
  assert.equal(res.source, 'network');
  assert.equal(res.cityUid, 'beijing');
  assert.ok(res.movies.length > 0);
  assert.equal(res.total, res.movies.length);
  assert.ok(res.upcoming.length > 0);
  assert.ok(res.updatedAt === clock.now);

  const cached = await svc.getNowPlaying('beijing');
  assert.equal(cached.source, 'cache');
  assert.equal(client.calls.length, 1);
});

test('getNowPlaying: force=true 跳过新鲜缓存重新请求', async () => {
  const client = createFakeClient({ html: NOWPLAYING_HTML });
  const { svc } = makeService({ client });
  await svc.getNowPlaying('beijing');
  const res = await svc.getNowPlaying('beijing', { force: true });
  assert.equal(res.source, 'network');
  assert.equal(client.calls.length, 2);
});

test('getNowPlaying: 超时后网络失败回退过期缓存', async () => {
  let fail = false;
  const clock = { now: 1000000 };
  const client = createFakeClient({
    html: () => {
      if (fail) throw new AppError(CODES.TIMEOUT);
      return NOWPLAYING_HTML;
    },
  });
  const { svc } = makeService({ client, clock });
  await svc.getNowPlaying('beijing');
  fail = true;
  clock.now += CACHE_TTL.nowPlaying + 1;
  const res = await svc.getNowPlaying('beijing');
  assert.equal(res.source, 'stale-cache');
  assert.ok(res.movies.length > 0);
  assert.ok(res.warning.includes('缓存数据'));
});

test('getNowPlaying: 无缓存且网络失败时回退离线示例数据', async () => {
  const client = createFakeClient({ html: new AppError(CODES.NETWORK_OFFLINE) });
  const { svc } = makeService({ client });
  const res = await svc.getNowPlaying('shanghai');
  assert.equal(res.source, 'offline');
  assert.equal(res.movies.length, 15);
  assert.ok(res.warning.includes('离线示例'));
  assert.equal(res.movies[0].offline, true);
});

test('getNowPlaying: 非法城市标识抛 INVALID_ARGUMENT', async () => {
  const { svc } = makeService();
  await assert.rejects(svc.getNowPlaying('../etc'), (err) => err.code === CODES.INVALID_ARGUMENT);
});

test('搜索当前城市：按片名/类型/地区过滤，空关键词返回全量', () => {
  const movies = [
    { id: '1', title: '悲惨世界', originalTitle: 'Les Misérables', genres: ['剧情', '历史'], region: '法国' },
    { id: '2', title: '疯狂动物城', originalTitle: 'Zootopia', genres: ['动画', '喜剧'], region: '美国' },
    { id: '3', title: '流浪地球', originalTitle: 'The Wandering Earth', genres: ['科幻'], region: '中国大陆' },
  ];
  assert.deepEqual(filterMovies(movies, '世界').map((m) => m.id), ['1']);
  assert.deepEqual(filterMovies(movies, ' 地球 ').map((m) => m.id), ['3']);
  assert.deepEqual(filterMovies(movies, 'zootopia').map((m) => m.id), ['2']);
  assert.deepEqual(filterMovies(movies, '动画').map((m) => m.id), ['2']);
  assert.deepEqual(filterMovies(movies, '中国大陆').map((m) => m.id), ['3']);
  assert.equal(filterMovies(movies, '').length, 3);
  assert.equal(filterMovies(movies, '不存在').length, 0);
});

test('搜索当前城市: service.search 返回命中数与关键词', async () => {
  const client = createFakeClient({ html: NOWPLAYING_HTML });
  const { svc } = makeService({ client });
  const list = await svc.getNowPlaying('beijing');
  const r = svc.search(list.movies, '悲惨');
  assert.equal(r.query, '悲惨');
  assert.ok(r.items.some((m) => m.title === '悲惨世界'));
  assert.equal(r.total, r.items.length);
});

test('getMovieDetail: 详情抓取成功并缓存', async () => {
  const clock = { now: 1000000 };
  let calls = 0;
  const detailFetcher = {
    async fetchDetail(id) {
      calls += 1;
      return {
        id,
        title: '悲惨世界',
        score: 8.3,
        rating: { average: 8.3, stars: 4.5, count: 48870 },
        directors: ['弗雷德·卡瓦耶'],
        actors: ['文森特·林顿'],
        genres: ['剧情', '历史'],
        countries: ['法国'],
        releaseDates: ['2026-12-11'],
        duration: '179分钟',
        summary: '简介内容',
        posterUrl: 'https://img3.doubanio.com/p1.jpg',
        source: 'detail-page',
      };
    },
  };
  const { svc } = makeService({ detailFetcher, clock });
  const r1 = await svc.getMovieDetail('36778103');
  assert.equal(r1.source, 'detail-page');
  assert.equal(r1.movie.id, '36778103');
  assert.equal(r1.movie.title, '悲惨世界');
  assert.equal(r1.movie.summary, '简介内容');
  assert.equal(r1.movie.alt, 'https://movie.douban.com/subject/36778103/');
  assert.equal(calls, 1);

  const r2 = await svc.getMovieDetail('36778103');
  assert.equal(r2.source, 'cache');
  assert.equal(calls, 1);

  clock.now += CACHE_TTL.detail + 1;
  await svc.getMovieDetail('36778103');
  assert.equal(calls, 2, '缓存过期后应重新抓取');
});

test('getMovieDetail: 详情失败且无缓存时降级到摘要接口', async () => {
  const detailFetcher = {
    async fetchDetail() {
      throw new AppError(CODES.TIMEOUT);
    },
  };
  const client = createFakeClient({ json: ABSTRACT_JSON });
  const { svc } = makeService({ client, detailFetcher });
  const res = await svc.getMovieDetail('36778103');
  assert.equal(res.source, 'abstract');
  assert.equal(res.movie.title.includes('悲惨世界'), true);
  assert.equal(res.movie.score, 8.3);
  assert.ok(res.warning.includes('简介'));
  assert.ok(client.calls.some((c) => c.url.includes('/j/subject_abstract?subject_id=36778103')));
});

test('getMovieDetail: 详情和摘要都失败时回退离线示例（仅示例 id 可用）', async () => {
  const detailFetcher = {
    async fetchDetail() {
      throw new AppError(CODES.NETWORK_OFFLINE);
    },
  };
  const client = createFakeClient({ json: new AppError(CODES.NETWORK_OFFLINE) });
  const { svc } = makeService({ client, detailFetcher });
  const res = await svc.getMovieDetail('1889243');
  assert.equal(res.source, 'offline');
  assert.equal(res.movie.title, '星际穿越');
  assert.ok(res.warning.includes('离线示例'));
});

test('getMovieDetail: 全部失败且非示例 id 时抛出主错误', async () => {
  const detailFetcher = {
    async fetchDetail() {
      throw new AppError(CODES.CHALLENGE_REQUIRED);
    },
  };
  const client = createFakeClient({ json: new AppError(CODES.CHALLENGE_REQUIRED) });
  const { svc } = makeService({ client, detailFetcher });
  await assert.rejects(
    svc.getMovieDetail('99999999'),
    (err) => err.code === CODES.CHALLENGE_REQUIRED,
  );
});

test('getMovieDetail: 优先返回过期缓存而不是调用摘要接口', async () => {
  let fail = false;
  const detailFetcher = {
    async fetchDetail(id) {
      if (fail) throw new AppError(CODES.TIMEOUT);
      return { id, title: '缓存影片', summary: '旧简介', score: 8.0, source: 'detail-page' };
    },
  };
  let abstractCalls = 0;
  const client = createFakeClient({
    json: () => {
      abstractCalls += 1;
      return ABSTRACT_JSON;
    },
  });
  const clock = { now: 1000000 };
  const { svc } = makeService({ client, detailFetcher, clock });
  await svc.getMovieDetail('36778103');
  fail = true;
  clock.now += CACHE_TTL.detail + 1;
  const res = await svc.getMovieDetail('36778103');
  assert.equal(res.source, 'stale-cache');
  assert.equal(res.movie.title, '缓存影片');
  assert.equal(abstractCalls, 0);
});

test('getMovieDetail: 非法影片 id 抛 INVALID_ARGUMENT', async () => {
  const { svc } = makeService();
  await assert.rejects(svc.getMovieDetail('abc'), (err) => err.code === CODES.INVALID_ARGUMENT);
});
