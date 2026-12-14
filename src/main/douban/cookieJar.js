'use strict';

const fs = require('node:fs');
const path = require('node:path');

function domainMatches(host, domain) {
  const h = String(host || '').toLowerCase();
  const d = String(domain || '').toLowerCase().replace(/^\./, '');
  if (!d) return false;
  return h === d || h.endsWith(`.${d}`);
}

function pathMatches(reqPath, cookiePath) {
  const rp = reqPath || '/';
  const cp = cookiePath || '/';
  if (rp === cp) return true;
  if (cp === '/') return true;
  return rp.startsWith(cp.endsWith('/') ? cp : `${cp}/`);
}

/** 解析一条 Set-Cookie 头 */
function parseSetCookie(header, requestUrl, now) {
  if (!header) return null;
  const parts = String(header)
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const eq = parts[0].indexOf('=');
  if (eq <= 0) return null;
  const name = parts[0].slice(0, eq).trim();
  const value = parts[0].slice(eq + 1).trim();
  if (!name) return null;

  let url;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  let domain = url.hostname.toLowerCase();
  let cookiePath = '/';
  let expiresAt = null;
  let maxAge = null;

  for (let i = 1; i < parts.length; i += 1) {
    const attr = parts[i];
    const idx = attr.indexOf('=');
    const key = (idx >= 0 ? attr.slice(0, idx) : attr).trim().toLowerCase();
    const val = idx >= 0 ? attr.slice(idx + 1).trim() : '';
    if (key === 'domain' && val) {
      domain = val.replace(/^\./, '').toLowerCase();
    } else if (key === 'path' && val.startsWith('/')) {
      cookiePath = val;
    } else if (key === 'max-age') {
      const n = Number.parseInt(val, 10);
      if (Number.isFinite(n)) maxAge = n;
    } else if (key === 'expires') {
      const t = Date.parse(val);
      if (Number.isFinite(t)) expiresAt = t;
    }
  }
  if (maxAge !== null) {
    expiresAt = maxAge <= 0 ? 0 : now + maxAge * 1000;
  }
  return { name, value, domain, path: cookiePath, expiresAt };
}

/** 极简 Cookie Jar：够用即可（域名/路径匹配、过期、原子持久化） */
class CookieJar {
  constructor(options = {}) {
    this.filePath = options.filePath || null;
    this.now = options.now || Date.now;
    this.cookies = [];
    this.load();
  }

  load() {
    if (!this.filePath) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (Array.isArray(data.cookies)) {
        this.cookies = data.cookies.filter((c) => c && c.name && c.domain);
      }
    } catch {
      this.cookies = [];
    }
  }

  save() {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ cookies: this.cookies }), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      /* ignore persist failure */
    }
  }

  _purgeExpired() {
    const now = this.now();
    this.cookies = this.cookies.filter((c) => c.expiresAt === null || c.expiresAt > now);
  }

  setFromResponse(url, headers) {
    if (!headers) return;
    let list = [];
    if (typeof headers.getSetCookie === 'function') {
      list = headers.getSetCookie();
    } else if (typeof headers.get === 'function') {
      const single = headers.get('set-cookie');
      if (single) list = [single];
    }
    if (!Array.isArray(list) || list.length === 0) return;
    const now = this.now();
    let changed = false;
    for (const header of list) {
      const cookie = parseSetCookie(header, url, now);
      if (!cookie) continue;
      const idx = this.cookies.findIndex(
        (c) => c.name === cookie.name && c.domain === cookie.domain && c.path === cookie.path,
      );
      if (cookie.expiresAt !== null && cookie.expiresAt <= now) {
        if (idx >= 0) {
          this.cookies.splice(idx, 1);
          changed = true;
        }
        continue;
      }
      if (idx >= 0) this.cookies[idx] = cookie;
      else this.cookies.push(cookie);
      changed = true;
    }
    if (changed) {
      this._purgeExpired();
      this.save();
    }
  }

  header(url) {
    let target;
    try {
      target = new URL(url);
    } catch {
      return '';
    }
    const now = this.now();
    return this.cookies
      .filter(
        (c) =>
          (c.expiresAt === null || c.expiresAt > now) &&
          domainMatches(target.hostname, c.domain) &&
          pathMatches(target.pathname, c.path),
      )
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');
  }

  names() {
    return this.cookies.map((c) => c.name);
  }
}

module.exports = { CookieJar, parseSetCookie, domainMatches, pathMatches };
