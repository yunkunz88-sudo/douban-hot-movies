'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { HTTP } = require('../util/constants');
const { CODES, AppError, toAppError } = require('../util/errors');
const { noopLogger } = require('../util/logger');

const ALLOWED_HOST_RE = /(^|\.)doubanio\.com$/i;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MEMORY_ENTRIES = 120;
const DEFAULT_MAX_DISK_BYTES = 200 * 1024 * 1024;

function assertAllowedImageUrl(rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl));
  } catch {
    throw new AppError(CODES.INVALID_ARGUMENT, '图片地址不合法');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new AppError(CODES.INVALID_ARGUMENT, '图片地址协议不支持');
  }
  if (!ALLOWED_HOST_RE.test(url.hostname)) {
    throw new AppError(CODES.INVALID_ARGUMENT, '不允许代理该域名图片', {
      detail: { hostname: url.hostname },
    });
  }
  return url.toString();
}

/**
 * 豆瓣海报代理缓存：
 * - 带 Referer 抓取（绕过豆瓣图片防盗链）
 * - 内存 LRU + 磁盘缓存，磁盘超限按最久未使用淘汰
 * - 校验 content-type 与单图大小；失败由上层回退 no_image.png
 */
class ImageCache {
  constructor(options = {}) {
    if (!options.dir) throw new Error('ImageCache 需要 dir');
    this.dir = options.dir;
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? 10000;
    this.maxDiskBytes = options.maxDiskBytes ?? DEFAULT_MAX_DISK_BYTES;
    this.logger = options.logger || noopLogger;
    this.memory = new Map();
    this._maxConcurrent = options.maxConcurrent ?? 4;
    this._active = 0;
    this._waiters = [];
  }

  _key(url) {
    return crypto.createHash('sha256').update(url).digest('hex').slice(0, 40);
  }

  _paths(key) {
    return {
      bin: path.join(this.dir, `${key}.bin`),
      meta: path.join(this.dir, `${key}.json`),
    };
  }

  _rememberMem(key, entry) {
    if (this.memory.has(key)) this.memory.delete(key);
    this.memory.set(key, entry);
    while (this.memory.size > MEMORY_ENTRIES) {
      const oldest = this.memory.keys().next().value;
      this.memory.delete(oldest);
    }
  }

  _readDisk(key) {
    const { bin, meta } = this._paths(key);
    try {
      const info = JSON.parse(fs.readFileSync(meta, 'utf8'));
      const buffer = fs.readFileSync(bin);
      if (!buffer.length || !info.contentType) return null;
      const now = Date.now();
      try {
        fs.utimesSync(bin, now, now);
      } catch {
        /* ignore */
      }
      return { buffer, contentType: info.contentType };
    } catch {
      return null;
    }
  }

  _writeDisk(key, entry) {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const { bin, meta } = this._paths(key);
      const tmpBin = `${bin}.${process.pid}.tmp`;
      const tmpMeta = `${meta}.${process.pid}.tmp`;
      fs.writeFileSync(tmpBin, entry.buffer);
      fs.writeFileSync(tmpMeta, JSON.stringify({ contentType: entry.contentType, savedAt: Date.now() }));
      fs.renameSync(tmpBin, bin);
      fs.renameSync(tmpMeta, meta);
      this._evictIfNeeded();
    } catch (err) {
      this.logger.warn('image cache write failed', { error: err.message });
    }
  }

  _evictIfNeeded() {
    try {
      const files = fs
        .readdirSync(this.dir)
        .filter((f) => f.endsWith('.bin'))
        .map((f) => {
          const full = path.join(this.dir, f);
          const st = fs.statSync(full);
          return { full, size: st.size, mtimeMs: st.mtimeMs };
        });
      let total = files.reduce((sum, f) => sum + f.size, 0);
      if (total <= this.maxDiskBytes) return;
      files.sort((a, b) => a.mtimeMs - b.mtimeMs);
      const target = Math.floor(this.maxDiskBytes * 0.8);
      for (const f of files) {
        if (total <= target) break;
        fs.rmSync(f.full, { force: true });
        fs.rmSync(f.full.replace(/\.bin$/, '.json'), { force: true });
        total -= f.size;
      }
    } catch {
      /* ignore */
    }
  }

  async _withSlot(task) {
    if (this._active >= this._maxConcurrent) {
      await new Promise((resolve) => this._waiters.push(resolve));
    }
    this._active += 1;
    try {
      return await task();
    } finally {
      this._active -= 1;
      const next = this._waiters.shift();
      if (next) next();
    }
  }

  async _download(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    if (timer.unref) timer.unref();
    let response;
    try {
      response = await this.fetchImpl(url, {
        headers: {
          'User-Agent': HTTP.userAgent,
          Referer: HTTP.referer,
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        },
        redirect: 'follow',
        signal: controller.signal,
      });
    } catch (err) {
      throw toAppError(err);
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      throw new AppError(CODES.UPSTREAM_ERROR, `图片下载失败（HTTP ${response.status}）`, {
        detail: { status: response.status, url },
      });
    }
    const contentType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!contentType.startsWith('image/')) {
      throw new AppError(CODES.UPSTREAM_ERROR, '图片响应类型异常', {
        detail: { contentType, url },
      });
    }
    const buf = Buffer.from(await response.arrayBuffer());
    if (!buf.length || buf.length > MAX_IMAGE_BYTES) {
      throw new AppError(CODES.UPSTREAM_ERROR, '图片大小异常', {
        detail: { size: buf.length, url },
      });
    }
    return { buffer: buf, contentType };
  }

  /** 获取图片：内存 → 磁盘 → 网络；均失败时抛出 AppError，由调用方回退占位图 */
  async get(rawUrl) {
    const url = assertAllowedImageUrl(rawUrl);
    const key = this._key(url);

    const mem = this.memory.get(key);
    if (mem) {
      this._rememberMem(key, mem);
      return { ...mem, source: 'memory' };
    }

    const disk = this._readDisk(key);
    if (disk) {
      this._rememberMem(key, disk);
      return { ...disk, source: 'disk' };
    }

    const downloaded = await this._withSlot(() => this._download(url));
    this._rememberMem(key, downloaded);
    this._writeDisk(key, downloaded);
    return { ...downloaded, source: 'network' };
  }
}

module.exports = { ImageCache, assertAllowedImageUrl, MAX_IMAGE_BYTES, DEFAULT_MAX_DISK_BYTES };
