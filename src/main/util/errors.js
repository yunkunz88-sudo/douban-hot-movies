'use strict';

const CODES = {
  NETWORK_OFFLINE: 'NETWORK_OFFLINE',
  TIMEOUT: 'TIMEOUT',
  RATE_LIMITED: 'RATE_LIMITED',
  CHALLENGE_REQUIRED: 'CHALLENGE_REQUIRED',
  PARSE_CHANGED: 'PARSE_CHANGED',
  NOT_FOUND: 'NOT_FOUND',
  UPSTREAM_ERROR: 'UPSTREAM_ERROR',
  INVALID_ARGUMENT: 'INVALID_ARGUMENT',
  UNKNOWN: 'UNKNOWN',
};

const RETRYABLE = {
  [CODES.NETWORK_OFFLINE]: true,
  [CODES.TIMEOUT]: true,
  [CODES.RATE_LIMITED]: true,
  [CODES.CHALLENGE_REQUIRED]: false,
  [CODES.PARSE_CHANGED]: false,
  [CODES.NOT_FOUND]: false,
  [CODES.UPSTREAM_ERROR]: true,
  [CODES.INVALID_ARGUMENT]: false,
  [CODES.UNKNOWN]: false,
};

const DEFAULT_MESSAGES = {
  [CODES.NETWORK_OFFLINE]: '网络连接不可用，请检查网络后重试',
  [CODES.TIMEOUT]: '请求超时，请稍后重试',
  [CODES.RATE_LIMITED]: '访问豆瓣过于频繁，请稍后再试',
  [CODES.CHALLENGE_REQUIRED]: '触发豆瓣访问校验',
  [CODES.PARSE_CHANGED]: '页面结构可能已更新，解析失败',
  [CODES.NOT_FOUND]: '内容不存在或已下架',
  [CODES.UPSTREAM_ERROR]: '豆瓣服务暂时不可用，请稍后重试',
  [CODES.INVALID_ARGUMENT]: '参数不合法',
  [CODES.UNKNOWN]: '未知错误',
};

class AppError extends Error {
  constructor(code, message, options = {}) {
    const finalCode = CODES[code] ? code : CODES.UNKNOWN;
    super(message || DEFAULT_MESSAGES[finalCode]);
    this.name = 'AppError';
    this.code = finalCode;
    this.retryable =
      options.retryable !== undefined ? Boolean(options.retryable) : Boolean(RETRYABLE[finalCode]);
    this.detail = options.detail || null;
    if (options.cause) this.cause = options.cause;
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...(this.detail ? { detail: this.detail } : {}),
    };
  }
}

function isAppError(err) {
  return err instanceof AppError || (err && err.name === 'AppError' && typeof err.code === 'string');
}

/** 把任意异常归一化成 AppError（网络/超时错误按类型映射） */
function toAppError(err) {
  if (isAppError(err)) return err;
  const name = err && err.name;
  const code = err && err.cause && err.cause.code;
  if (name === 'AbortError' || name === 'TimeoutError' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') {
    return new AppError(CODES.TIMEOUT, null, { cause: err });
  }
  if (
    code === 'ENOTFOUND' ||
    code === 'ECONNREFUSED' ||
    code === 'ECONNRESET' ||
    code === 'EHOSTUNREACH' ||
    code === 'ENETUNREACH' ||
    code === 'EAI_AGAIN' ||
    (name === 'TypeError' && /fetch failed/i.test(err.message || ''))
  ) {
    return new AppError(CODES.NETWORK_OFFLINE, null, { cause: err, detail: err.message });
  }
  return new AppError(CODES.UNKNOWN, (err && err.message) || null, { cause: err });
}

function serializeError(err) {
  const e = toAppError(err);
  return e.toJSON();
}

module.exports = {
  CODES,
  RETRYABLE,
  DEFAULT_MESSAGES,
  AppError,
  isAppError,
  toAppError,
  serializeError,
};
