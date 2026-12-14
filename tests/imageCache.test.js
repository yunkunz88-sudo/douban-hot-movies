'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { ImageCache, assertAllowedImageUrl } = require('../src/main/image/imageCache');
const { CODES } = require('../src/main/util/errors');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'douban-img-test-'));
}

function imageResponse(buffer, contentType = 'image/jpeg', status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? contentType : null) },
    async arrayBuffer() {
      return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    },
  };
}

test('assertAllowedImageUrl: 仅允许豆瓣图片域名与 http(s)', () => {
  assert.equal(
    assertAllowedImageUrl('https://img3.doubanio.com/view/photo/s_ratio_poster/public/p1.jpg'),
    'https://img3.doubanio.com/view/photo/s_ratio_poster/public/p1.jpg',
  );
  assert.throws(() => assertAllowedImageUrl('https://evil.example.com/a.jpg'), /不允许/);
  assert.throws(() => assertAllowedImageUrl('file:///C:/Windows/win.ini'), /不支持/);
  assert.throws(() => assertAllowedImageUrl('not a url'), /不合法/);
});

test('ImageCache: 首次走网络，之后命中内存/磁盘缓存', async () => {
  let fetchCalls = 0;
  const dir = tmpDir();
  const payload = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
  const cache = new ImageCache({
    dir,
    fetchImpl: async () => {
      fetchCalls += 1;
      return imageResponse(payload);
    },
  });
  const url = 'https://img3.doubanio.com/view/photo/s_ratio_poster/public/p1.jpg';

  const r1 = await cache.get(url);
  assert.equal(r1.source, 'network');
  assert.deepEqual(r1.buffer, payload);
  assert.equal(r1.contentType, 'image/jpeg');

  const r2 = await cache.get(url);
  assert.equal(r2.source, 'memory');
  assert.equal(fetchCalls, 1);

  // 新实例（清空内存）应命中磁盘缓存
  const cache2 = new ImageCache({
    dir,
    fetchImpl: async () => {
      fetchCalls += 1;
      return imageResponse(payload);
    },
  });
  const r3 = await cache2.get(url);
  assert.equal(r3.source, 'disk');
  assert.equal(fetchCalls, 1);
});

test('ImageCache: 非图片响应/超大图片抛错', async () => {
  const dir = tmpDir();
  const url = 'https://img3.doubanio.com/a.jpg';

  const c1 = new ImageCache({
    dir,
    fetchImpl: async () => imageResponse(Buffer.from('<html></html>'), 'text/html'),
  });
  await assert.rejects(c1.get(url), (err) => err.code === CODES.UPSTREAM_ERROR);

  const huge = Buffer.alloc(5 * 1024 * 1024 + 1);
  const c2 = new ImageCache({
    dir,
    fetchImpl: async () => imageResponse(huge),
  });
  await assert.rejects(c2.get(url), (err) => err.code === CODES.UPSTREAM_ERROR);
});
