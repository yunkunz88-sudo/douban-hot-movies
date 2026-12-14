'use strict';

const crypto = require('node:crypto');
const { HTTP } = require('../util/constants');
const { CODES, AppError, toAppError } = require('../util/errors');
const { noopLogger } = require('../util/logger');
const { parseChallenge } = require('./parser');
const { subjectUrl } = require('./endpoints');
const { CookieJar } = require('./cookieJar');

/**
 * 求解详情页的 SHA-512 工作量证明：
 * 挑战页脚本逻辑：找 nonce 使 sha512(cha + nonce) 以 difficulty 个 '0' 开头，
 * 然后把 {tok, cha, sol, red} 表单 POST 到挑战页同源（sec.douban.com）的 /c。
 */
function solvePow(cha, difficulty = 4, maxIterations = 20000000) {
  const prefix = '0'.repeat(difficulty);
  for (let nonce = 1; nonce <= maxIterations; nonce += 1) {
    const hash = crypto.createHash('sha512').update(cha + nonce).digest('hex');
    if (hash.startsWith(prefix)) return nonce;
  }
  throw new AppError(CODES.CHALLENGE_REQUIRED, '工作量证明求解超出上限');
}

function detectDifficulty(html) {
  const m = String(html || '').match(/difficulty\s*=\s*(\d+)/);
  const d = m ? Number.parseInt(m[1], 10) : 4;
  return Math.min(Math.max(Number.isFinite(d) ? d : 4, 1), 6);
}

class ChallengeSolver {
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.cookieJar = options.cookieJar || new CookieJar();
    this.logger = options.logger || noopLogger;
    this.timeoutMs = options.timeoutMs ?? 15000;
    this.maxRedirects = options.maxRedirects ?? 6;
  }

  async _request(url, { method = 'GET', headers = {}, body = null } = {}) {
    let currentUrl = url;
    let currentMethod = method;
    let currentBody = body;

    for (let hop = 0; hop < this.maxRedirects; hop += 1) {
      const cookie = this.cookieJar.header(currentUrl);
      const finalHeaders = {
        'User-Agent': HTTP.userAgent,
        'Accept-Language': HTTP.acceptLanguage,
        Referer: HTTP.referer,
        Accept: HTTP.acceptHtml,
        ...headers,
      };
      if (cookie) finalHeaders.Cookie = cookie;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      if (timer.unref) timer.unref();

      let res;
      let text = '';
      try {
        res = await this.fetchImpl(currentUrl, {
          method: currentMethod,
          headers: finalHeaders,
          body: currentMethod === 'GET' ? undefined : currentBody,
          redirect: 'manual',
          signal: controller.signal,
        });
        this.cookieJar.setFromResponse(currentUrl, res.headers);
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get('location');
          if (location) {
            const nextUrl = new URL(location, currentUrl).toString();
            if (
              res.status === 303 ||
              ((res.status === 301 || res.status === 302) && currentMethod === 'POST')
            ) {
              currentMethod = 'GET';
              currentBody = null;
            }
            currentUrl = nextUrl;
            continue;
          }
        }
        text = await res.text();
      } catch (err) {
        throw toAppError(err);
      } finally {
        clearTimeout(timer);
      }
      return { status: res.status, url: currentUrl, text, headers: res.headers };
    }
    throw new AppError(CODES.UPSTREAM_ERROR, '重定向次数过多');
  }

  /**
   * 抓取影片详情页 HTML：
   * GET 详情页 → 若遇挑战页则求解 PoW 并 POST 到挑战页同源 /c（跟随 302 回详情页）
   */
  async fetchSubjectDetail(id) {
    const target = subjectUrl(id);
    let current = await this._request(target, { headers: { Referer: HTTP.referer } });

    if (current.status === 404 || current.status === 410) {
      throw new AppError(CODES.NOT_FOUND, null, { detail: { status: current.status } });
    }
    if (current.status === 403 || current.status === 418) {
      throw new AppError(CODES.RATE_LIMITED, null, {
        retryable: false,
        detail: { status: current.status },
      });
    }
    if (current.status === 429) {
      throw new AppError(CODES.RATE_LIMITED, null, {
        retryable: true,
        detail: { status: current.status },
      });
    }
    if (current.status < 200 || current.status >= 300) {
      throw new AppError(CODES.UPSTREAM_ERROR, `详情页返回状态码 ${current.status}`, {
        retryable: true,
        detail: { status: current.status },
      });
    }

    for (let round = 0; round < 2; round += 1) {
      const parsed = parseChallenge(current.text);
      if (!parsed.isChallenge) {
        this.logger.info('detail fetched', { id, via: round === 0 ? 'direct' : 'pow', length: current.text.length });
        return current.text;
      }

      const difficulty = detectDifficulty(current.text);
      const nonce = solvePow(parsed.cha, difficulty);
      let challengeUrl;
      try {
        challengeUrl = new URL(current.url);
      } catch {
        challengeUrl = new URL('https://sec.douban.com/c');
      }
      const origin = `${challengeUrl.protocol}//${challengeUrl.host}`;
      const postUrl = `${origin}/c`;
      const form = new URLSearchParams({
        tok: parsed.tok,
        cha: parsed.cha,
        sol: String(nonce),
        red: parsed.red,
      }).toString();

      this.logger.debug('solving challenge', { id, difficulty, nonce, postUrl });
      const posted = await this._request(postUrl, {
        method: 'POST',
        body: form,
        headers: {
          Referer: current.url,
          Origin: origin,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      });

      if (posted.status === 404 || posted.status === 400) {
        throw new AppError(CODES.CHALLENGE_REQUIRED, '校验提交失败', {
          detail: { status: posted.status, url: postUrl },
        });
      }
      if (posted.status === 403 || posted.status === 429) {
        throw new AppError(CODES.RATE_LIMITED, null, {
          detail: { status: posted.status },
        });
      }
      if (posted.status >= 200 && posted.status < 300) {
        current = posted;
        continue;
      }
      throw new AppError(CODES.UPSTREAM_ERROR, `校验提交返回状态码 ${posted.status}`, {
        retryable: true,
        detail: { status: posted.status },
      });
    }

    // 两轮后仍是挑战页：用持久化 Cookie 再 GET 一次
    const finalAttempt = await this._request(target, { headers: { Referer: HTTP.referer } });
    if (
      finalAttempt.status >= 200 &&
      finalAttempt.status < 300 &&
      !parseChallenge(finalAttempt.text).isChallenge
    ) {
      this.logger.info('detail fetched after cookie', { id });
      return finalAttempt.text;
    }
    throw new AppError(CODES.CHALLENGE_REQUIRED, '豆瓣访问校验未通过', {
      detail: { url: target },
    });
  }
}

function createChallengeSolver(options = {}) {
  return new ChallengeSolver(options);
}

module.exports = { ChallengeSolver, createChallengeSolver, solvePow, detectDifficulty };
