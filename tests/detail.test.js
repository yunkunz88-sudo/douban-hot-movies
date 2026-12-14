'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DetailFetcher } = require('../src/main/douban/detail');
const { AppError, CODES } = require('../src/main/util/errors');

test('DetailFetcher: 普通 HTTP 被挑战时回退隐藏窗口抓取', async () => {
  let hiddenCalls = 0;
  const client = {
    async getHtml() {
      throw new AppError(CODES.CHALLENGE_REQUIRED);
    },
  };
  const fetcher = new DetailFetcher({
    client,
    hiddenWindowFetcher: async (url) => {
      hiddenCalls += 1;
      assert.ok(url.endsWith('/subject/36778103/'));
      return '<html>fake detail html</html>';
    },
    parseDetail: (html) => {
      assert.equal(html, '<html>fake detail html</html>');
      return { title: '悲惨世界', summary: '简介', score: 8.3, source: 'detail-page' };
    },
  });

  const detail = await fetcher.fetchDetail('36778103');
  assert.equal(hiddenCalls, 1);
  assert.equal(detail.id, '36778103');
  assert.equal(detail.alt, 'https://movie.douban.com/subject/36778103/');
  assert.equal(detail.title, '悲惨世界');
});

test('DetailFetcher: 没有隐藏窗口抓取器时直接抛出挑战错误', async () => {
  const client = {
    async getHtml() {
      throw new AppError(CODES.CHALLENGE_REQUIRED);
    },
  };
  const fetcher = new DetailFetcher({ client });
  await assert.rejects(
    fetcher.fetchDetail('36778103'),
    (err) => err.code === CODES.CHALLENGE_REQUIRED,
  );
});

test('DetailFetcher: 普通 HTTP 直接成功时不启动隐藏窗口', async () => {
  let hiddenCalls = 0;
  const client = {
    async getHtml() {
      return '<html>normal detail</html>';
    },
  };
  const fetcher = new DetailFetcher({
    client,
    hiddenWindowFetcher: async () => {
      hiddenCalls += 1;
      return '';
    },
    parseDetail: () => ({ title: '普通影片', summary: 's' }),
  });
  const d = await fetcher.fetchDetail('123456');
  assert.equal(hiddenCalls, 0);
  assert.equal(d.id, '123456');
});

test('DetailFetcher: 隐藏窗口返回空内容时抛 CHALLENGE_REQUIRED', async () => {
  const client = {
    async getHtml() {
      throw new AppError(CODES.CHALLENGE_REQUIRED);
    },
  };
  const fetcher = new DetailFetcher({
    client,
    hiddenWindowFetcher: async () => '',
  });
  await assert.rejects(
    fetcher.fetchDetail('36778103'),
    (err) => err.code === CODES.CHALLENGE_REQUIRED,
  );
});

test('DetailFetcher: 解析失败时保存 HTML 快照并抛出原错误', async () => {
  const snapshotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'douban-snap-'));
  const client = {
    async getHtml() {
      return '<html>changed layout</html>';
    },
  };
  const fetcher = new DetailFetcher({
    client,
    snapshotDir,
    parseDetail: () => {
      throw new AppError(CODES.PARSE_CHANGED);
    },
  });
  await assert.rejects(
    fetcher.fetchDetail('36778103'),
    (err) => err.code === CODES.PARSE_CHANGED,
  );
  const files = fs.readdirSync(snapshotDir);
  assert.equal(files.length, 1);
  assert.match(files[0], /^detail-36778103-\d+\.html$/);
});
