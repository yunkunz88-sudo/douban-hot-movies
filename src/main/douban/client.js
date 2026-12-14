'use strict';

const { HTTP } = require('../util/constants');
const { CODES, AppError, toAppError } = require('../util/errors');
const { RequestQueue, CircuitBreaker, assertNotCircuitOpen, defaultSleep } = require('../util/limiter');
const { noopLogger } = require('../util/logger');
const { parseChallenge } = require('./parser');

/**
 * 豆瓣 HTTP 客户端：
 * 请求头伪装 + 串行限流队列 + 超时 + 仅对可重试错误指数退避重试 + 熔断
 */
class DoubanClient {
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    if (typeof this.fetchImpl !== 'function') {
      throw new Error('DoubanClient 需要可用的 fetch 实现');
    }
    this.queue =
      options.queue ||
      new RequestQueue({
        minIntervalMs: options.minIntervalMs ?? HTTP.minRequestIntervalMs,
        jitterMaxMs: options.jitterMaxMs ?? HTTP.jitterMaxMs,
        random: options.random,
        sleep: options.sleep,
        now: options.now,
      });
    this.breaker =
      options.breaker ||
      new CircuitBreaker({
        failureThreshold: HTTP.circuitBreaker.failureThreshold,
        cooldownMs: HTTP.circuitBreaker.cooldownMs,
        now: options.now,
      });
    this.timeoutMs = options.timeoutMs ?? HTTP.timeoutMs;
    this.maxRetries = options.maxRetries ?? HTTP.maxRetries;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? HTTP.retryBaseDelayMs;
    this.sleep = options.sleep || defaultSleep;
    this.random = options.random || Math.random;
    this.logger = options.logger || noopLogger;
    this.now = options.now || Date.now;
    this.cookieProvider = options.cookieProvider || null;
    this.extraHeaders = options.extraHeaders || {};
  }

  async _attempt(url, params) {
    const {
      type = 'html',
      referer = HTTP.referer,
      headers = {},
      timeoutMs = this.timeoutMs,
      cookie = null,
      signal,
    } = params;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (timer.unref) timer.unref();
    let onExternalAbort = null;
    if (signal) {
      if (signal.aborted) controller.abort();
      else {
        onExternalAbort = () => controller.abort();
        signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const cookieValue = cookie || (this.cookieProvider ? await this.cookieProvider(url) : null);
    const finalHeaders = {
      'User-Agent': HTTP.userAgent,
      Referer: referer,
      'Accept-Language': HTTP.acceptLanguage,
      Accept: type === 'json' ? HTTP.acceptJson : HTTP.acceptHtml,
      ...this.extraHeaders,
      ...headers,
    };
    if (cookieValue) finalHeaders.Cookie = cookieValue;

    let response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: finalHeaders,
        redirect: 'follow',
        signal: controller.signal,
      });
    } catch (err) {
      throw toAppError(err);
    } finally {
      clearTimeout(timer);
      if (signal && onExternalAbort) signal.removeEventListener('abort', onExternalAbort);
    }

    const status = response.status;
    if (status >= 200 && status < 300) {
      let text;
      try {
        text = await response.text();
      } catch (err) {
        throw toAppError(err);
      }
      if (type === 'json') {
        try {
          return JSON.parse(text);
        } catch (err) {
          throw new AppError(CODES.PARSE_CHANGED, '接口返回的不是合法 JSON', {
            detail: { url, preview: text.slice(0, 120) },
          });
        }
      }
      const challenge = parseChallenge(text);
      if (challenge.isChallenge) {
        throw new AppError(CODES.CHALLENGE_REQUIRED, '豆瓣返回了访问校验页', {
          detail: { url, reason: 'challenge' },
        });
      }
      return text;
    }

    if (status === 404 || status === 410) {
      throw new AppError(CODES.NOT_FOUND, null, { detail: { url, status } });
    }
    if (status === 403 || status === 418) {
      // 触发风控：立刻熔断，冷却期内不再请求
      this.breaker.trip();
      throw new AppError(CODES.RATE_LIMITED, null, {
        retryable: false,
        detail: { url, status },
      });
    }
    if (status === 429) {
      throw new AppError(CODES.RATE_LIMITED, null, {
        retryable: true,
        detail: { url, status },
      });
    }
    if (status >= 500) {
      throw new AppError(CODES.UPSTREAM_ERROR, null, {
        retryable: true,
        detail: { url, status },
      });
    }
    throw new AppError(CODES.UPSTREAM_ERROR, `豆瓣返回异常状态码 ${status}`, {
      retryable: false,
      detail: { url, status },
    });
  }

  async request(url, params = {}) {
    const maxRetries = params.retries ?? this.maxRetries;
    const bypassQueue = Boolean(params.bypassQueue);
    let lastErr = null;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      assertNotCircuitOpen(this.breaker);
      const startedAt = this.now();
      try {
        const run = () => this._attempt(url, params);
        const result = bypassQueue ? await run() : await this.queue.schedule(run);
        this.breaker.onSuccess();
        this.logger.debug('request ok', {
          url,
          attempt,
          costMs: this.now() - startedAt,
        });
        return result;
      } catch (err) {
        const appErr = toAppError(err);
        lastErr = appErr;
        const canRetry = appErr.retryable && attempt < maxRetries && this.breaker.canRequest();
        this.logger.warn('request failed', {
          url,
          attempt,
          code: appErr.code,
          status: appErr.detail && appErr.detail.status,
          canRetry,
        });
        if (!canRetry) {
          const countsAsFailure = [
            CODES.NETWORK_OFFLINE,
            CODES.TIMEOUT,
            CODES.UPSTREAM_ERROR,
            CODES.RATE_LIMITED,
          ].includes(appErr.code);
          if (countsAsFailure && appErr.detail && appErr.detail.status !== 403) {
            this.breaker.onFailure();
          }
          throw appErr;
        }
        const jitter = Math.floor(this.random() * 200);
        const delay = this.retryBaseDelayMs * 2 ** attempt + jitter;
        await this.sleep(delay);
      }
    }
    throw lastErr || new AppError(CODES.UNKNOWN);
  }

  async getHtml(url, params = {}) {
    return this.request(url, { ...params, type: 'html' });
  }

  async getJson(url, params = {}) {
    return this.request(url, { ...params, type: 'json' });
  }
}

module.exports = { DoubanClient };
