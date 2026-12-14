'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { ChallengeSolver, solvePow, detectDifficulty } = require('../src/main/douban/challenge');
const { CookieJar, parseSetCookie, domainMatches, pathMatches } = require('../src/main/douban/cookieJar');
const { DetailFetcher } = require('../src/main/douban/detail');
const { CODES, AppError } = require('../src/main/util/errors');

const FIXTURES = path.join(__dirname, 'fixtures');
const CHALLENGE_HTML = fs.readFileSync(path.join(FIXTURES, 'challenge_detail.html'), 'utf8');
const DETAIL_HTML = fs.readFileSync(path.join(FIXTURES, 'subject_detail.html'), 'utf8');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'douban-challenge-test-'));
}

function makeResponse(status, { body = '', location = null, setCookies = [] } = {}) {
  const headers = {
    location,
  };
  return {
    status,
    headers: {
      get(k) {
        if (k.toLowerCase() === 'location') return location;
        return null;
      },
      getSetCookie() {
        return setCookies;
      },
    },
    async text() {
      return body;
    },
  };
}

test('solvePow: 求出的 nonce 满足 sha512(cha + nonce) 以 0000 开头', () => {
  const m = CHALLENGE_HTML.match(/id="cha"[^>]*value="([^"]*)"/);
  const cha = m[1];
  const nonce = solvePow(cha, 4);
  assert.ok(nonce >= 1);
  const hash = crypto.createHash('sha512').update(cha + String(nonce)).digest('hex');
  assert.ok(hash.startsWith('0000'));
  assert.equal(detectDifficulty(CHALLENGE_HTML), 4);
});

test('CookieJar: 解析 Set-Cookie、域名/路径匹配、过期与持久化', () => {
  let clock = 1000000;
  const dir = tmpDir();
  const file = path.join(dir, 'cookies.json');
  const jar = new CookieJar({ filePath: file, now: () => clock });

  jar.setFromResponse('https://movie.douban.com/subject/1/', {
    getSetCookie: () => [
      'bid=abc123; Domain=.douban.com; Path=/',
      'll="108288"; domain=.douban.com; path=/; max-age=3600',
      'short=1; Domain=.douban.com; Path=/; Max-Age=1',
    ],
  });
  const header = jar.header('https://sec.douban.com/c');
  assert.ok(header.includes('bid=abc123'));
  assert.ok(header.includes('ll="108288"'));
  assert.ok(!header.includes('evil'));

  // 1 秒后 short 过期
  clock += 2000;
  assert.ok(!jar.header('https://movie.douban.com/').includes('short='));

  // 持久化后新实例可读到
  const jar2 = new CookieJar({ filePath: file, now: () => clock });
  assert.ok(jar2.header('https://movie.douban.com/').includes('bid=abc123'));

  // 其他域名不带 Cookie
  assert.equal(jar2.header('https://example.com/'), '');

  assert.equal(domainMatches('movie.douban.com', '.douban.com'), true);
  assert.equal(domainMatches('douban.com', 'douban.com'), true);
  assert.equal(domainMatches('evildouban.com', 'douban.com'), false);
  assert.equal(pathMatches('/subject/1/', '/subject'), true);
  assert.equal(parseSetCookie('x=1; Path=/; Max-Age=0', 'https://movie.douban.com/', 1000).expiresAt, 0);
});

test('ChallengeSolver: GET 详情 → 跳转挑战页 → PoW POST 同源 /c → 跟随 302 拿到正文', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    if (url === 'https://movie.douban.com/subject/36778103/' && calls.length === 1) {
      return makeResponse(302, {
        location: 'https://sec.douban.com/c?r=https%3A%2F%2Fmovie.douban.com%2Fsubject%2F36778103%2F',
        setCookies: ['bid=bidvalue; Domain=.douban.com; Path=/'],
      });
    }
    if (url.startsWith('https://sec.douban.com/c?') && init.method === 'GET') {
      assert.ok(init.headers.Cookie.includes('bid=bidvalue'), '挑战页请求应携带 bid Cookie');
      return makeResponse(200, { body: CHALLENGE_HTML });
    }
    if (url === 'https://sec.douban.com/c' && init.method === 'POST') {
      assert.ok(init.headers.Cookie.includes('bid=bidvalue'), 'POST /c 应携带 bid Cookie');
      assert.equal(init.headers.Origin, 'https://sec.douban.com');
      const params = new URLSearchParams(init.body);
      const cha = CHALLENGE_HTML.match(/id="cha"[^>]*value="([^"]*)"/)[1];
      const hash = crypto
        .createHash('sha512')
        .update(cha + params.get('sol'))
        .digest('hex');
      assert.ok(hash.startsWith('0000'), 'POST 的 sol 应是合法 PoW 解');
      assert.ok(params.get('tok'));
      assert.ok(params.get('red'));
      return makeResponse(302, {
        location: 'https://movie.douban.com/subject/36778103/',
        setCookies: ['dbsawcv1=ok; Domain=.douban.com; Path=/'],
      });
    }
    if (url === 'https://movie.douban.com/subject/36778103/' && calls.length === 4) {
      assert.ok(init.method === 'GET');
      assert.ok(init.headers.Cookie.includes('dbsawcv1=ok'), '回跳详情页应携带校验 Cookie');
      return makeResponse(200, { body: DETAIL_HTML });
    }
    throw new Error(`unexpected request: ${init.method} ${url}`);
  };

  const jar = new CookieJar();
  const solver = new ChallengeSolver({ fetchImpl, cookieJar: jar });
  const html = await solver.fetchSubjectDetail('36778103');

  assert.equal(html, DETAIL_HTML);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.map((c) => [c.method, c.url]), [
    ['GET', 'https://movie.douban.com/subject/36778103/'],
    ['GET', 'https://sec.douban.com/c?r=https%3A%2F%2Fmovie.douban.com%2Fsubject%2F36778103%2F'],
    ['POST', 'https://sec.douban.com/c'],
    ['GET', 'https://movie.douban.com/subject/36778103/'],
  ]);
  assert.ok(jar.names().includes('dbsawcv1'));
});

test('ChallengeSolver: 直接返回详情页时不触发 PoW', async () => {
  let calls = 0;
  const solver = new ChallengeSolver({
    fetchImpl: async () => {
      calls += 1;
      return makeResponse(200, { body: DETAIL_HTML });
    },
  });
  const html = await solver.fetchSubjectDetail('36778103');
  assert.equal(html, DETAIL_HTML);
  assert.equal(calls, 1);
});

test('ChallengeSolver: 404 映射 NOT_FOUND，403 映射 RATE_LIMITED', async () => {
  const s404 = new ChallengeSolver({ fetchImpl: async () => makeResponse(404) });
  await assert.rejects(s404.fetchSubjectDetail('36778103'), (e) => e.code === CODES.NOT_FOUND);

  const s403 = new ChallengeSolver({ fetchImpl: async () => makeResponse(403) });
  await assert.rejects(s403.fetchSubjectDetail('36778103'), (e) => e.code === CODES.RATE_LIMITED);
});

test('DetailFetcher: 优先使用 ChallengeSolver，不触发隐藏窗口', async () => {
  let hiddenCalls = 0;
  const fetcher = new DetailFetcher({
    client: {
      async getHtml() {
        throw new Error('client should not be called');
      },
    },
    challengeSolver: {
      async fetchSubjectDetail(id) {
        assert.equal(id, '36778103');
        return DETAIL_HTML;
      },
    },
    hiddenWindowFetcher: async () => {
      hiddenCalls += 1;
      return '';
    },
  });
  const d = await fetcher.fetchDetail('36778103');
  assert.equal(hiddenCalls, 0);
  assert.equal(d.title, '悲惨世界');
  assert.ok(d.summary.length > 50);
});

test('DetailFetcher: PoW 失败时回退隐藏窗口', async () => {
  const fetcher = new DetailFetcher({
    challengeSolver: {
      async fetchSubjectDetail() {
        throw new AppError(CODES.TIMEOUT);
      },
    },
    hiddenWindowFetcher: async () => DETAIL_HTML,
  });
  const d = await fetcher.fetchDetail('36778103');
  assert.equal(d.title, '悲惨世界');
});
