'use strict';

/**
 * Electron 隐藏窗口抓取器（仅主进程可用）
 *
 * 用途：豆瓣详情页会返回 SHA-512 工作量证明挑战页，页面内联 JS 自动求解并
 * 提交到 /c，服务端写入 Cookie 后才返回正文。用隐藏 BrowserWindow 加载页面，
 * 让页面自己的 JS 完成校验；窗口与主应用共享 session，Cookie 自动复用。
 */

const { CODES, AppError, toAppError } = require('../util/errors');
const { HTTP } = require('../util/constants');
const { noopLogger } = require('../util/logger');

/**
 * @param {object} deps
 * @param {import('electron').BrowserWindow} deps.BrowserWindow
 * @param {import('electron').session} deps.session
 * @param {object} [deps.logger]
 * @param {number} [deps.timeoutMs]
 * @param {number} [deps.pollIntervalMs]
 * @param {object} [deps.logger]
 * @returns {(url: string) => Promise<string>} 返回页面渲染后的完整 HTML
 */
function createHiddenWindowFetcher(deps) {
  const {
    BrowserWindow,
    session,
    logger = noopLogger,
    timeoutMs = HTTP.hiddenWindowTimeoutMs,
    pollIntervalMs = 300,
  } = deps;

  if (!BrowserWindow) throw new Error('createHiddenWindowFetcher 需要 BrowserWindow');

  return function fetchHtmlWithHiddenWindow(url) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let pollTimer = null;
      let timeoutTimer = null;
      let win = null;
      let pageLoaded = false;
      let polling = false;
      let lastState = null;
      let pollCount = 0;

      const cleanup = () => {
        if (pollTimer) clearInterval(pollTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        pollTimer = null;
        timeoutTimer = null;
        if (win && !win.isDestroyed()) {
          try {
            win.destroy();
          } catch {
            /* ignore */
          }
        }
        win = null;
      };

      const finish = (err, html) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) reject(err);
        else resolve(html);
      };

      try {
        win = new BrowserWindow({
          show: false,
          width: 1200,
          height: 900,
          webPreferences: {
            session,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            images: true,
            backgroundThrottling: false,
          },
        });
        win.webContents.setAudioMuted(true);
        // 隐藏窗口不打开新窗口
        win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

        win.webContents.on('did-start-navigation', (_event, navUrl, isInPlace, isMainFrame) => {
          if (isMainFrame && !isInPlace) {
            pageLoaded = false;
            logger.debug('hidden window navigation start', { navUrl: String(navUrl).slice(0, 120) });
          }
        });

        win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
          if (!isMainFrame) return;
          // -3 是被中断（常见于挑战页自动表单提交跳转），忽略，继续等下一次加载
          if (errorCode === -3) return;
          const err =
            errorCode === -7 || errorCode === -106
              ? new AppError(CODES.NETWORK_OFFLINE, null, { detail: { errorCode, errorDescription } })
              : new AppError(CODES.UPSTREAM_ERROR, `页面加载失败：${errorDescription}`, {
                  retryable: true,
                  detail: { errorCode, errorDescription, url: validatedURL },
                });
          finish(toAppError(err));
        });

        win.webContents.on('did-finish-load', () => {
          pageLoaded = true;
          logger.debug('hidden window did-finish-load', { url });
        });

        timeoutTimer = setTimeout(() => {
          logger.warn('hidden window timeout', { url, lastState, pollCount, pageLoaded });
          finish(
            new AppError(CODES.TIMEOUT, '加载详情页超时', {
              detail: { url, stage: 'hidden-window' },
            }),
          );
        }, timeoutMs);

        // 轮询：只在页面加载完成后检查（避免导航过程中反复 executeJavaScript），
        // 直到出现详情页正文关键节点（挑战页没有 #info，页面 JS 自动提交后会导航到正文）
        pollTimer = setInterval(async () => {
          if (settled || polling || !pageLoaded || !win || win.isDestroyed()) return;
          polling = true;
          pollCount += 1;
          try {
            const state = await win.webContents.executeJavaScript(
              `(() => {
                 const info = document.querySelector('#info');
                 const h1 = document.querySelector('#content h1');
                 return { ready: Boolean(info && h1), challenge: Boolean(document.querySelector('#sec')),
                   href: location.href.slice(0, 80), title: document.title,
                   len: document.documentElement ? document.documentElement.outerHTML.length : 0 };
               })()`,
              true,
            );
            lastState = state;
            if (state && state.ready) {
              const html = await win.webContents.executeJavaScript(
                'document.documentElement.outerHTML',
                true,
              );
              if (html && html.length > 3000) {
                logger.info('hidden window fetched detail html', { url, length: html.length });
                finish(null, html);
              }
            } else if (state && state.challenge) {
              logger.debug('hidden window waiting for challenge auto-submit', { url, title: state.title });
            }
          } catch (err) {
            lastState = { execError: err && err.message };
            /* 页面跳转过程中 executeJavaScript 可能抛错，下一轮再试 */
          } finally {
            polling = false;
          }
        }, pollIntervalMs);
        if (pollTimer.unref) pollTimer.unref();
      } catch (err) {
        finish(toAppError(err));
      }

      if (win) {
        win.loadURL(url, { userAgent: HTTP.userAgent }).catch(() => {
          /* 失败由 did-fail-load / 超时统一处理 */
        });
      }
    });
  };
}

module.exports = { createHiddenWindowFetcher };
