'use strict';

const { CODES, AppError, toAppError } = require('../util/errors');
const { noopLogger, saveHtmlSnapshot } = require('../util/logger');
const { subjectUrl } = require('./endpoints');
const { parseDetail, parseChallenge } = require('./parser');

/**
 * 影片详情抓取器：
 * 1. 优先走 ChallengeSolver：纯 HTTP GET → 遇挑战页解 SHA-512 PoW → POST 到 sec.douban.com/c → 拿到正文
 * 2. PoW 失败或未配置时，回退隐藏 BrowserWindow（让页面自身 JS 完成校验）
 * 3. 两者都不可用/失败时，回退普通 HTTP 请求（单测/非挑战场景）
 * 4. 解析详情页 HTML；解析失败时保存快照便于排查
 */
class DetailFetcher {
  constructor(options = {}) {
    this.client = options.client;
    this.challengeSolver = options.challengeSolver || null;
    this.hiddenWindowFetcher = options.hiddenWindowFetcher || null;
    this.logger = options.logger || noopLogger;
    this.snapshotDir = options.snapshotDir || null;
    this.parse = options.parseDetail || parseDetail;
    this.now = options.now || Date.now;
  }

  async fetchHtml(id) {
    const url = subjectUrl(id);
    let primaryError = null;

    // 1) PoW 纯 HTTP 方案（主方案）：失败时回退隐藏窗口
    if (this.challengeSolver) {
      try {
        const html = await this.challengeSolver.fetchSubjectDetail(id);
        if (html && !parseChallenge(html).isChallenge) {
          return { html, via: 'pow' };
        }
        primaryError = new AppError(CODES.CHALLENGE_REQUIRED, '校验未通过');
      } catch (err) {
        primaryError = toAppError(err);
        this.logger.warn('pow challenge solver failed', { id, code: primaryError.code });
        if (!this.hiddenWindowFetcher) throw primaryError;
      }
      try {
        this.logger.info('detail page falling back to hidden window', { id });
        const html = await this.hiddenWindowFetcher(url);
        if (html && !parseChallenge(html).isChallenge) {
          return { html, via: 'hidden-window' };
        }
        if (!primaryError) {
          primaryError = new AppError(CODES.CHALLENGE_REQUIRED, '隐藏窗口未取到详情页内容');
        }
      } catch (err) {
        const winErr = toAppError(err);
        this.logger.warn('hidden window detail fetch failed', { id, code: winErr.code });
        if (!primaryError) primaryError = winErr;
      }
      throw primaryError || new AppError(CODES.CHALLENGE_REQUIRED, '触发豆瓣访问校验', { detail: { id } });
    }

    // 2) 未配置 solver（单测/直连场景）：普通 HTTP → 遇挑战回退隐藏窗口
    if (this.client) {
      try {
        const html = await this.client.getHtml(url, { referer: url });
        return { html, via: 'http' };
      } catch (err) {
        const appErr = toAppError(err);
        if (appErr.code !== CODES.CHALLENGE_REQUIRED || !this.hiddenWindowFetcher) {
          throw appErr;
        }
        primaryError = appErr;
      }
    }

    if (this.hiddenWindowFetcher) {
      try {
        this.logger.info('detail page challenge detected, falling back to hidden window', { id });
        const html = await this.hiddenWindowFetcher(url);
        if (html && !parseChallenge(html).isChallenge) {
          return { html, via: 'hidden-window' };
        }
        throw primaryError || new AppError(CODES.CHALLENGE_REQUIRED, '隐藏窗口未取到详情页内容', {
          detail: { id },
        });
      } catch (err) {
        if (err instanceof AppError && err.code === CODES.CHALLENGE_REQUIRED) throw err;
        throw primaryError || toAppError(err);
      }
    }

    throw primaryError || new AppError(CODES.CHALLENGE_REQUIRED, '触发豆瓣访问校验', { detail: { id } });
  }

  async fetchDetail(id) {
    const { html, via } = await this.fetchHtml(id);
    try {
      const detail = this.parse(html);
      detail.id = String(id);
      detail.alt = subjectUrl(id);
      detail.source = detail.source || 'detail-page';
      this.logger.debug('detail parsed', { id, via, hasSummary: Boolean(detail.summary) });
      return detail;
    } catch (err) {
      const appErr = toAppError(err);
      if (this.snapshotDir) {
        saveHtmlSnapshot(this.snapshotDir, `detail-${id}`, html, { now: this.now });
      }
      throw appErr;
    }
  }
}

module.exports = { DetailFetcher };
