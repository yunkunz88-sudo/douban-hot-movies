'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createLogger } = require('../src/main/util/logger');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'douban-log-test-'));
}

test('createLogger: 自动创建目录并写入 JSON 行日志', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'nested', 'logs', 'app.log');
  const logger = createLogger({ filePath: file, scope: 'test', level: 'info' });

  logger.debug('should be ignored');
  logger.info('hello', { count: 1 });
  logger.warn('careful', { cookie: 'secret=1', token: 'abc' });

  assert.equal(fs.existsSync(file), true);
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].level, 'info');
  assert.equal(lines[0].scope, 'test');
  assert.equal(lines[0].msg, 'hello');
  assert.equal(lines[0].meta.count, 1);
  assert.equal(lines[1].meta.cookie, '***');
  assert.equal(lines[1].meta.token, '***');
});

test('createLogger: child 继承文件与作用域前缀', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'app.log');
  const logger = createLogger({ filePath: file, scope: 'main', level: 'info' });
  logger.child('http').info('req ok', { url: '/x' });
  const rec = JSON.parse(fs.readFileSync(file, 'utf8').trim());
  assert.equal(rec.scope, 'main:http');
});

test('createLogger: 超过 maxBytes 滚动并保留历史文件', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'app.log');
  const logger = createLogger({ filePath: file, scope: 't', maxBytes: 120, maxFiles: 2 });
  for (let i = 0; i < 6; i += 1) logger.info(`message-${i}-${'x'.repeat(30)}`);
  assert.equal(fs.existsSync(file), true);
  assert.equal(fs.existsSync(`${file}.1`), true);
  assert.equal(fs.existsSync(`${file}.3`), false);
});
