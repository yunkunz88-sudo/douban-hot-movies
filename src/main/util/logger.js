'use strict';

const fs = require('node:fs');
const path = require('node:path');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * 轻量文件日志：
 * - 单文件超过 maxBytes 时滚动为 .1，保留最多 maxFiles 个历史文件
 * - 写日志失败绝不影响主流程
 * - 绝不记录 Cookie 明文（调用方负责不传）
 */
function createLogger(options = {}) {
  const {
    filePath = null,
    scope = 'app',
    level = 'info',
    maxBytes = 2 * 1024 * 1024,
    maxFiles = 2,
    echo = false,
    now = () => new Date(),
  } = options;

  const minLevel = LEVELS[level] || LEVELS.info;
  let fileReady = false;

  function rotateIfNeeded() {
    if (!filePath) return;
    try {
      const stat = fs.statSync(filePath);
      if (stat.size < maxBytes) return;
    } catch {
      return;
    }
    try {
      for (let i = maxFiles; i >= 1; i -= 1) {
        const older = `${filePath}.${i}`;
        const prev = i === 1 ? filePath : `${filePath}.${i - 1}`;
        if (i === maxFiles && fs.existsSync(older)) fs.rmSync(older, { force: true });
        if (fs.existsSync(prev)) fs.renameSync(prev, older);
      }
    } catch {
      /* ignore rotate failure */
    }
  }

  function write(lvl, message, meta) {
    if ((LEVELS[lvl] || 0) < minLevel) return;
    const record = {
      ts: now().toISOString(),
      level: lvl,
      scope,
      msg: typeof message === 'string' ? message : JSON.stringify(message),
      ...(meta && typeof meta === 'object' ? { meta: sanitize(meta) } : {}),
    };
    const line = JSON.stringify(record);
    if (echo || !filePath) {
      // 默认不打扰 stdout；仅当无文件或显式 echo 时输出
      if (echo) console.log(line);
    }
    if (!filePath) return;
    try {
      if (!fileReady) {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fileReady = true;
      }
      rotateIfNeeded();
      fs.appendFileSync(filePath, `${line}\n`, 'utf8');
    } catch {
      /* ignore write failure */
    }
  }

  function sanitize(meta) {
    const out = {};
    for (const [k, v] of Object.entries(meta)) {
      if (/cookie|token|authorization/i.test(k)) {
        out[k] = '***';
      } else if (v instanceof Error) {
        out[k] = { name: v.name, code: v.code, message: v.message };
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  return {
    debug: (msg, meta) => write('debug', msg, meta),
    info: (msg, meta) => write('info', msg, meta),
    warn: (msg, meta) => write('warn', msg, meta),
    error: (msg, meta) => write('error', msg, meta),
    child: (childScope) =>
      createLogger({ filePath, scope: `${scope}:${childScope}`, level, maxBytes, maxFiles, echo, now }),
  };
}

/** 解析失败时保存 HTML 快照，最多保留 maxFiles 份 */
function saveHtmlSnapshot(snapshotDir, name, html, { maxFiles = 5, now = () => Date.now() } = {}) {
  try {
    fs.mkdirSync(snapshotDir, { recursive: true });
    const safeName = String(name).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
    const target = path.join(snapshotDir, `${safeName}-${now()}.html`);
    fs.writeFileSync(target, String(html || ''), 'utf8');
    const files = fs
      .readdirSync(snapshotDir)
      .filter((f) => f.endsWith('.html'))
      .map((f) => ({ f, t: fs.statSync(path.join(snapshotDir, f)).mtimeMs }))
      .sort((a, b) => a.t - b.t);
    while (files.length > maxFiles) {
      const oldest = files.shift();
      fs.rmSync(path.join(snapshotDir, oldest.f), { force: true });
    }
    return target;
  } catch {
    return null;
  }
}

const noopLogger = createLogger({ filePath: null, level: 'error' });

module.exports = { createLogger, noopLogger, saveHtmlSnapshot, LEVELS };
