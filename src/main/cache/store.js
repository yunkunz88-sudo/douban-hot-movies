'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SAFE_KEY_RE = /^[a-z0-9_-]{1,96}$/i;

/**
 * JSON 磁盘缓存：
 * - 每个 key 一个文件，原子写（tmp → rename）
 * - 读取损坏文件时自动删除并返回 null
 * - 通过 savedAt 判断是否过期；支持返回过期数据（stale fallback）
 */
class JsonCacheStore {
  constructor(options = {}) {
    this.dir = options.dir;
    if (!this.dir) throw new Error('JsonCacheStore 需要 dir');
    this.now = options.now || Date.now;
    this.logger = options.logger || null;
  }

  _file(key) {
    const k = String(key);
    if (!SAFE_KEY_RE.test(k)) {
      throw new Error(`非法缓存 key: ${k}`);
    }
    return path.join(this.dir, `${k}.json`);
  }

  ensureDir() {
    fs.mkdirSync(this.dir, { recursive: true });
  }

  /** 读取原始条目 { value, savedAt }，不存在/损坏返回 null */
  read(key) {
    const file = this._file(key);
    try {
      const text = fs.readFileSync(file, 'utf8');
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || !('value' in parsed)) {
        throw new Error('缓存格式错误');
      }
      return parsed;
    } catch (err) {
      if (err && err.code !== 'ENOENT') {
        try {
          fs.rmSync(file, { force: true });
        } catch {
          /* ignore */
        }
        if (this.logger) this.logger.warn('cache corrupted, removed', { key, error: err.message });
      }
      return null;
    }
  }

  write(key, value, ttlMs) {
    const file = this._file(key);
    const entry = { value, savedAt: this.now(), ttlMs: ttlMs ?? null };
    try {
      this.ensureDir();
      const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(entry), 'utf8');
      fs.renameSync(tmp, file);
      return true;
    } catch (err) {
      if (this.logger) this.logger.warn('cache write failed', { key, error: err.message });
      return false;
    }
  }

  /**
   * 按 TTL 读取
   * @returns {{ hit: boolean, stale: boolean, value: any, savedAt: number|null, ageMs: number|null }}
   */
  get(key, ttlMs) {
    const entry = this.read(key);
    if (!entry) return { hit: false, stale: false, value: null, savedAt: null, ageMs: null };
    const savedAtNum = Number(entry.savedAt);
    const savedAt = Number.isFinite(savedAtNum) && savedAtNum > 0 ? savedAtNum : null;
    const ageMs = savedAt === null ? null : Math.max(0, this.now() - savedAt);
    const effectiveTtl = ttlMs ?? entry.ttlMs;
    const expired = savedAt === null || (effectiveTtl != null && ageMs > effectiveTtl);
    return {
      hit: !expired,
      stale: expired,
      value: entry.value,
      savedAt,
      ageMs,
    };
  }

  remove(key) {
    try {
      fs.rmSync(this._file(key), { force: true });
    } catch {
      /* ignore */
    }
  }

  clear() {
    try {
      if (!fs.existsSync(this.dir)) return;
      for (const f of fs.readdirSync(this.dir)) {
        if (f.endsWith('.json')) fs.rmSync(path.join(this.dir, f), { force: true });
      }
    } catch {
      /* ignore */
    }
  }
}

module.exports = { JsonCacheStore };
