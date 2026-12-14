'use strict';

/**
 * 用 Electron 隐藏窗口抓取一次详情页并保存为 fixture（验证反爬挑战方案是否可行）
 *
 * 用法：
 *   npx electron scripts/fetch-detail-electron.js <subjectId> <outHtmlPath>
 */

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, session } = require('electron');
const { createHiddenWindowFetcher } = require('../src/main/douban/browserFetcher');
const { createLogger } = require('../src/main/util/logger');
const { URLS } = require('../src/main/util/constants');

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const subjectId = args[0] || '36778103';
const outPath = args[1] || path.join(__dirname, '..', 'tests', 'fixtures', 'subject_detail.html');

const logger = createLogger({ filePath: null, echo: true, level: 'info' });

app.whenReady().then(async () => {
  const ses = session.fromPartition('persist:douban-fetch');
  const fetchHtml = createHiddenWindowFetcher({
    BrowserWindow,
    session: ses,
    logger,
    timeoutMs: 20000,
  });
  try {
    const url = URLS.subject(subjectId);
    console.log('fetching via hidden window:', url);
    const html = await fetchHtml(url);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, html, 'utf8');
    console.log('saved:', outPath, 'bytes=', Buffer.byteLength(html, 'utf8'));
    const hasInfo = html.includes('id="info"');
    const hasSummary = /property="v:summary"/.test(html);
    const hasTitle = /property="v:itemreviewed"/.test(html);
    console.log(JSON.stringify({ hasInfo, hasSummary, hasTitle }));
    const cookies = await ses.cookies.get({ domain: 'douban.com' });
    console.log('cookies:', cookies.map((c) => c.name).join(','));
    app.exit(0);
  } catch (err) {
    console.error('fetch failed:', err && (err.stack || err.message));
    app.exit(1);
  }
});
