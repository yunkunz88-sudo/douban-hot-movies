'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { RequestQueue, CircuitBreaker } = require('../src/main/util/limiter');
const { DoubanClient } = require('../src/main/douban/client');
const { CODES } = require('../src/main/util/errors');

test('RequestQueue: 串行执行且保持最小间隔', async () => {
  let clock = 0;
  const startTimes = [];
  const queue = new RequestQueue({
    minIntervalMs: 1000,
    jitterMaxMs: 0,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  });

  const tasks = [1, 2, 3].map((n) =>
    queue.schedule(async () => {
      startTimes.push(clock);
      clock += 50; // 模拟任务耗时
      return n;
    }),
  );

  assert.deepEqual(await Promise.all(tasks), [1, 2, 3]);
  assert.equal(startTimes.length, 3);
  assert.ok(startTimes[1] - startTimes[0] >= 1000);
  assert.ok(startTimes[2] - startTimes[1] >= 1000);
});

test('RequestQueue: 前一个任务失败不阻塞后续任务', async () => {
  const queue = new RequestQueue({ minIntervalMs: 0, jitterMaxMs: 0 });
  const p1 = queue.schedule(async () => {
    throw new Error('boom');
  });
  const p2 = queue.schedule(async () => 'ok');
  await assert.rejects(p1, /boom/);
  assert.equal(await p2, 'ok');
});

test('CircuitBreaker: 连续失败达到阈值后打开，冷却后半开，成功即关闭', () => {
  let clock = 1000;
  const breaker = new CircuitBreaker({
    failureThreshold: 2,
    cooldownMs: 5000,
    now: () => clock,
  });

  assert.equal(breaker.state, 'closed');
  assert.equal(breaker.canRequest(), true);

  breaker.onFailure();
  assert.equal(breaker.state, 'closed');
  breaker.onFailure();
  assert.equal(breaker.state, 'open');
  assert.equal(breaker.canRequest(), false);
  assert.equal(breaker.retryAfterMs, 5000);

  clock += 5000;
  assert.equal(breaker.state, 'half-open');
  assert.equal(breaker.canRequest(), true);

  breaker.onSuccess();
  assert.equal(breaker.state, 'closed');
  assert.equal(breaker.canRequest(), true);
});

test('CircuitBreaker: 半开状态下失败立刻重新打开', () => {
  let clock = 0;
  const breaker = new CircuitBreaker({
    failureThreshold: 1,
    cooldownMs: 1000,
    now: () => clock,
  });
  breaker.onFailure();
  assert.equal(breaker.state, 'open');
  clock += 1000;
  assert.equal(breaker.state, 'half-open');
  breaker.onFailure();
  assert.equal(breaker.state, 'open');
  assert.equal(breaker.retryAfterMs, 1000);
});

test('CircuitBreaker: trip 立即熔断', () => {
  let clock = 0;
  const breaker = new CircuitBreaker({ cooldownMs: 2000, now: () => clock });
  breaker.trip();
  assert.equal(breaker.state, 'open');
  assert.equal(breaker.canRequest(), false);
  clock += 2000;
  assert.equal(breaker.canRequest(), true);
});

function makeResponse(status, body = '') {
  return {
    status,
    async text() {
      return body;
    },
  };
}

function makeClient(fetchImpl, overrides = {}) {
  let clock = 0;
  const queue = new RequestQueue({
    minIntervalMs: 0,
    jitterMaxMs: 0,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  });
  const breaker = new CircuitBreaker({ failureThreshold: 3, cooldownMs: 60000, now: () => clock });
  const client = new DoubanClient({
    fetchImpl,
    queue,
    breaker,
    sleep: async (ms) => {
      clock += ms;
    },
    random: () => 0,
    now: () => clock,
    retryBaseDelayMs: 100,
    ...overrides,
  });
  return { client, breaker, getClock: () => clock };
}

test('DoubanClient: 5xx 重试后成功', async () => {
  let calls = 0;
  const { client } = makeClient(async () => {
    calls += 1;
    return calls === 1 ? makeResponse(500, 'err') : makeResponse(200, '<html>ok</html>');
  });
  const html = await client.getHtml('https://movie.douban.com/cinema/nowplaying/beijing/');
  assert.equal(html, '<html>ok</html>');
  assert.equal(calls, 2);
});

test('DoubanClient: 404 不重试且不触发熔断', async () => {
  let calls = 0;
  const { client, breaker } = makeClient(async () => {
    calls += 1;
    return makeResponse(404, 'not found');
  });
  await assert.rejects(
    client.getHtml('https://movie.douban.com/subject/1/'),
    (err) => err.code === CODES.NOT_FOUND && err.retryable === false,
  );
  assert.equal(calls, 1);
  assert.equal(breaker.state, 'closed');
});

test('DoubanClient: 403 立即熔断且后续请求不再发出', async () => {
  let calls = 0;
  const { client, breaker } = makeClient(async () => {
    calls += 1;
    return makeResponse(403, 'forbidden');
  });
  await assert.rejects(
    client.getHtml('https://movie.douban.com/cinema/nowplaying/beijing/'),
    (err) => err.code === CODES.RATE_LIMITED && err.retryable === false,
  );
  assert.equal(calls, 1);
  assert.equal(breaker.state, 'open');

  await assert.rejects(
    client.getHtml('https://movie.douban.com/cinema/nowplaying/beijing/'),
    (err) => err.code === CODES.RATE_LIMITED,
  );
  assert.equal(calls, 1, '熔断期间不应再发请求');
});

test('DoubanClient: 网络错误按可重试处理，耗尽重试后返回 NETWORK_OFFLINE', async () => {
  let calls = 0;
  const { client } = makeClient(async () => {
    calls += 1;
    const err = new TypeError('fetch failed');
    err.cause = { code: 'ENOTFOUND' };
    throw err;
  });
  await assert.rejects(
    client.getHtml('https://movie.douban.com/cinema/nowplaying/beijing/'),
    (err) => err.code === CODES.NETWORK_OFFLINE,
  );
  assert.equal(calls, 3, '首次 + 2 次重试');
});

test('DoubanClient: JSON 解析失败抛 PARSE_CHANGED 且不重试', async () => {
  let calls = 0;
  const { client } = makeClient(async () => {
    calls += 1;
    return makeResponse(200, 'not-json');
  });
  await assert.rejects(
    client.getJson('https://movie.douban.com/j/subject_abstract?subject_id=1'),
    (err) => err.code === CODES.PARSE_CHANGED,
  );
  assert.equal(calls, 1);
});

test('DoubanClient: 检测到挑战页抛 CHALLENGE_REQUIRED', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const challengeHtml = fs.readFileSync(path.join(__dirname, 'fixtures', 'challenge_detail.html'), 'utf8');
  const { client } = makeClient(async () => makeResponse(200, challengeHtml));
  await assert.rejects(
    client.getHtml('https://movie.douban.com/subject/36778103/'),
    (err) => err.code === CODES.CHALLENGE_REQUIRED,
  );
});
