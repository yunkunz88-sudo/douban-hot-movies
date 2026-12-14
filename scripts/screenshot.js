'use strict';

/**
 * 实机端到端截图脚本（同时验证 IPC + 抓取 + 图片代理 + 渲染）
 * 用法：npx electron scripts/screenshot.js
 * 产物：docs/screenshots/01-home.png / 02-search.png / 03-city.png / 04-detail.png
 */

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, ipcMain, protocol, session, shell } = require('electron');
const { registerImageScheme } = require('../src/main/image/protocol');
const { initMain } = require('../src/main/bootstrap');
const { createMainWindow } = require('../src/main/window');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'docs', 'screenshots');
const PROFILE = path.join(ROOT, '.tmp', 'screenshot-profile');

registerImageScheme(protocol);
fs.rmSync(PROFILE, { recursive: true, force: true });
fs.mkdirSync(PROFILE, { recursive: true });
app.setPath('userData', PROFILE);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUntil(win, expression, timeoutMs = 20000, label = '') {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const ok = await win.webContents.executeJavaScript(expression, true);
      if (ok) return true;
    } catch (err) {
      lastErr = err;
    }
    await sleep(300);
  }
  throw new Error(`waitUntil timeout: ${label}${lastErr ? ` (${lastErr.message})` : ''}`);
}

async function capture(win, name) {
  // 让窗口置顶并等两帧渲染完成，避免后台节流导致 capturePage 拿到上一状态的旧帧
  win.moveTop();
  win.focus();
  await win.webContents
    .executeJavaScript(
      'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 200))))',
      true,
    )
    .catch(() => {});
  await sleep(500);
  const img = await win.webContents.capturePage();
  const file = path.join(OUT_DIR, name);
  fs.writeFileSync(file, img.toPNG());
  console.log('saved', file, img.getSize());
}

app.whenReady().then(async () => {
  try {
    fs.mkdirSync(OUT_DIR, { recursive: true });

    const ctx = initMain({ app, BrowserWindow, ipcMain, protocol, session, shell, rootDir: ROOT });
    const win = createMainWindow({
      BrowserWindow,
      rootDir: ROOT,
      logger: ctx.logger,
      show: true,
      width: 1240,
      height: 820,
    });
    try {
      if (typeof win.webContents.setBackgroundThrottling === 'function') {
        win.webContents.setBackgroundThrottling(false);
      }
    } catch {
      /* ignore */
    }
    win.moveTop();
    win.focus();

    await waitUntil(
      win,
      `document.querySelectorAll('.movie-card').length > 0 &&
       Array.from(document.querySelectorAll('.movie-card img')).slice(0, 12).every((img) => img.complete && img.naturalWidth > 0)`,
      35000,
      'home movies & posters',
    );
    await sleep(600);
    const homeInfo = await win.webContents.executeJavaScript(
      `({ cards: document.querySelectorAll('.movie-card').length,
          title: document.title,
          first: document.querySelector('.movie-card .card-title')?.textContent?.trim(),
          status: document.querySelector('.status-line')?.innerText?.replace(/\\s+/g, ' ') })`,
      true,
    );
    console.log('home:', JSON.stringify(homeInfo));
    await capture(win, '01-home.png');

    // 搜索状态
    const query = homeInfo.first ? homeInfo.first.slice(0, 2) : '人';
    await win.webContents.executeJavaScript(
      `(() => {
         const input = document.querySelector('.search-input input');
         const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
         setter.call(input, ${JSON.stringify(query)});
         input.dispatchEvent(new Event('input', { bubbles: true }));
       })()`,
      true,
    );
    await sleep(500);
    const searchInfo = await win.webContents.executeJavaScript(
      `({ summary: document.querySelector('.search-summary')?.innerText?.replace(/\\s+/g, ' '),
          cards: document.querySelectorAll('.movie-card').length })`,
      true,
    );
    console.log('search:', JSON.stringify(searchInfo));
    await capture(win, '02-search.png');

    // 清空搜索
    await win.webContents.executeJavaScript(
      `(() => {
         const input = document.querySelector('.search-input input');
         const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
         setter.call(input, '');
         input.dispatchEvent(new Event('input', { bubbles: true }));
       })()`,
      true,
    );
    await sleep(400);

    // 城市下拉
    try {
      await win.webContents.executeJavaScript(
        `document.querySelector('.city-select .el-select__wrapper')?.click()`,
        true,
      );
      await waitUntil(
        win,
        `document.querySelectorAll('.city-popper .el-select-dropdown__item').length > 5`,
        5000,
        'city dropdown',
      );
      await sleep(500);
      await capture(win, '03-city.png');
      console.log('city dropdown captured');
      // 关闭下拉：再点一次触发框，并补一个 Esc 兜底
      await win.webContents.executeJavaScript(
        `document.querySelector('.city-select .el-select__wrapper')?.click()`,
        true,
      );
      await sleep(300);
      const stillOpen = await win.webContents
        .executeJavaScript(
          `Array.from(document.querySelectorAll('.city-popper .el-select-dropdown__item')).some((el) => el.offsetParent !== null)`,
          true,
        )
        .catch(() => false);
      if (stillOpen) {
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      }
      await sleep(500);
    } catch (err) {
      console.log('city dropdown screenshot skipped:', err.message);
    }

    // 详情页（点击第一张卡片）
    await win.webContents.executeJavaScript(`document.querySelector('.movie-card').click()`, true);
    try {
      await waitUntil(
        win,
        `Boolean(document.querySelector('.detail-card .meta-list')) &&
         Boolean(document.querySelector('.summary-text')) &&
         (() => { const img = document.querySelector('.detail-poster'); return img && img.complete && img.naturalWidth > 0; })()`,
        40000,
        'detail loaded',
      );
    } catch (err) {
      const diag = await win.webContents
        .executeJavaScript(
          `({ detailPage: !!document.querySelector('.detail-page'),
              hasCard: !!document.querySelector('.detail-card'),
              metaList: !!document.querySelector('.meta-list'),
              metaSkeleton: !!document.querySelector('.meta-skeleton'),
              summaryText: !!document.querySelector('.summary-text'),
              summaryEmpty: document.querySelector('.summary-empty')?.textContent || null,
              banner: document.querySelector('.detail-banner')?.innerText || null,
              inlineError: document.querySelector('.inline-error')?.innerText || null,
              poster: document.querySelector('.detail-poster')?.src || null,
              posterComplete: document.querySelector('.detail-poster')?.complete ?? null,
              posterW: document.querySelector('.detail-poster')?.naturalWidth ?? null,
              title: document.querySelector('.detail-card .title')?.textContent || null,
              score: document.querySelector('.detail-card .big-score')?.textContent?.trim() || null,
              cards: document.querySelectorAll('.movie-card').length })`,
          true,
        )
        .catch((e) => ({ evalErr: e.message }));
      console.log('DETAIL DIAG:', JSON.stringify(diag));
      await capture(win, '04-detail-debug.png');
      throw err;
    }
    await sleep(700);
    const detailInfo = await win.webContents.executeJavaScript(
      `({ title: document.querySelector('.detail-card .title')?.textContent?.trim(),
          score: document.querySelector('.detail-card .big-score')?.textContent?.trim(),
          metaRows: document.querySelectorAll('.detail-card .meta-row').length,
          summaryLen: document.querySelector('.summary-text')?.textContent?.trim().length,
          warning: document.querySelector('.detail-banner')?.innerText?.trim() || null })`,
      true,
    );
    console.log('detail:', JSON.stringify(detailInfo));
    await capture(win, '04-detail.png');

    console.log('ALL SCREENSHOTS DONE');
    app.exit(0);
  } catch (err) {
    console.error('screenshot failed:', err && (err.stack || err.message));
    app.exit(1);
  }
});
