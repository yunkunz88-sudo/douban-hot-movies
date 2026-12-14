'use strict';

const { CODES, AppError } = require('./errors');

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 串行请求队列：
 * - 同一时刻最多执行 1 个任务
 * - 相邻任务开始时间间隔至少 minIntervalMs + 随机抖动
 */
class RequestQueue {
  constructor(options = {}) {
    this.minIntervalMs = options.minIntervalMs ?? 800;
    this.jitterMaxMs = options.jitterMaxMs ?? 400;
    this.random = options.random || Math.random;
    this.sleep = options.sleep || defaultSleep;
    this.now = options.now || Date.now;

    this._tail = Promise.resolve();
    this._lastStartedAt = 0;
    this._pending = 0;
  }

  get pending() {
    return this._pending;
  }

  /** 把一个异步任务排进队列，返回其结果的 Promise */
  schedule(task) {
    this._pending += 1;
    const run = async () => {
      try {
        const now = this.now();
        const jitter = Math.floor(this.random() * this.jitterMaxMs);
        const wait = Math.max(0, this._lastStartedAt + this.minIntervalMs + jitter - now);
        if (wait > 0) await this.sleep(wait);
        this._lastStartedAt = this.now();
        return await task();
      } finally {
        this._pending -= 1;
      }
    };
    // 保证顺序执行，且前一个失败不阻塞后一个
    const result = this._tail.then(run, run);
    this._tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

/**
 * 熔断器：
 * - 连续 failureThreshold 次失败 或 手动 trip（遇到 403/验证码）→ 打开，冷却 cooldownMs
 * - 冷却结束后放行（半开）：成功即关闭，失败立刻重新打开
 */
class CircuitBreaker {
  constructor(options = {}) {
    this.failureThreshold = options.failureThreshold ?? 3;
    this.cooldownMs = options.cooldownMs ?? 60000;
    this.now = options.now || Date.now;
    this._failures = 0;
    this._openUntil = 0;
  }

  get state() {
    if (this._openUntil === 0) return 'closed';
    if (this.now() >= this._openUntil) return 'half-open';
    return 'open';
  }

  get retryAfterMs() {
    if (this.state !== 'open') return 0;
    return Math.max(0, this._openUntil - this.now());
  }

  canRequest() {
    return this.state !== 'open';
  }

  onSuccess() {
    this._failures = 0;
    this._openUntil = 0;
  }

  onFailure() {
    this._failures += 1;
    if (this.state === 'half-open' || this._failures >= this.failureThreshold) {
      this._openUntil = this.now() + this.cooldownMs;
    }
  }

  /** 立即打开熔断（例如收到 403 / 验证码页），无论当前失败计数 */
  trip() {
    this._openUntil = this.now() + this.cooldownMs;
  }

  reset() {
    this._failures = 0;
    this._openUntil = 0;
  }
}

function assertNotCircuitOpen(breaker) {
  if (breaker && !breaker.canRequest()) {
    const seconds = Math.ceil(breaker.retryAfterMs / 1000);
    throw new AppError(
      CODES.RATE_LIMITED,
      `访问豆瓣过于频繁，请 ${seconds} 秒后再试`,
      { retryable: true, detail: { retryAfterMs: breaker.retryAfterMs } },
    );
  }
}

module.exports = { RequestQueue, CircuitBreaker, assertNotCircuitOpen, defaultSleep };
