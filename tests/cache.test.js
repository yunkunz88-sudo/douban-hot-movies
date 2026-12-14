'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { JsonCacheStore } = require('../src/main/cache/store');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'douban-cache-test-'));
}

test('JsonCacheStore: 写入后命中，过期后返回 stale', () => {
  let clock = 100000;
  const dir = tmpDir();
  const store = new JsonCacheStore({ dir, now: () => clock });

  assert.equal(store.write('cities', [{ uid: 'beijing' }], 1000), true);
  const hit = store.get('cities', 1000);
  assert.equal(hit.hit, true);
  assert.equal(hit.stale, false);
  assert.deepEqual(hit.value, [{ uid: 'beijing' }]);
  assert.equal(hit.savedAt, 100000);

  clock += 1001;
  const stale = store.get('cities', 1000);
  assert.equal(stale.hit, false);
  assert.equal(stale.stale, true);
  assert.deepEqual(stale.value, [{ uid: 'beijing' }], '过期后仍应能取到旧值用于兜底');
});

test('JsonCacheStore: 损坏的 JSON 自动删除并返回 null', () => {
  const dir = tmpDir();
  const store = new JsonCacheStore({ dir });
  fs.writeFileSync(path.join(dir, 'broken.json'), '{not-json', 'utf8');

  assert.equal(store.read('broken'), null);
  assert.equal(fs.existsSync(path.join(dir, 'broken.json')), false);
});

test('JsonCacheStore: 非法 key 抛错', () => {
  const store = new JsonCacheStore({ dir: tmpDir() });
  assert.throws(() => store.read('../evil'), /非法缓存 key/);
});

test('JsonCacheStore: 写入不残留临时文件', () => {
  const dir = tmpDir();
  const store = new JsonCacheStore({ dir });
  store.write('detail-123', { id: '123' }, 5000);
  const files = fs.readdirSync(dir);
  assert.deepEqual(files, ['detail-123.json']);
});

test('JsonCacheStore: 结构异常的文件按损坏处理', () => {
  const dir = tmpDir();
  const store = new JsonCacheStore({ dir });
  fs.writeFileSync(path.join(dir, 'odd.json'), JSON.stringify({ foo: 1 }), 'utf8');
  assert.equal(store.read('odd'), null);
  assert.equal(fs.existsSync(path.join(dir, 'odd.json')), false);
});
