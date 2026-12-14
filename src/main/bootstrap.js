'use strict';

const path = require('node:path');
const { APP_NAME, CACHE_TTL, DEFAULT_CITY } = require('./util/constants');
const { CODES, AppError, serializeError } = require('./util/errors');
const { createLogger } = require('./util/logger');
const { JsonCacheStore } = require('./cache/store');
const { ImageCache } = require('./image/imageCache');
const { registerImageProtocol } = require('./image/protocol');
const { DoubanClient } = require('./douban/client');
const { createMovieService } = require('./douban/service');
const { loadOfflineData } = require('./douban/offlineAdapter');
const { createHiddenWindowFetcher } = require('./douban/browserFetcher');
const { createChallengeSolver } = require('./douban/challenge');
const { CookieJar } = require('./douban/cookieJar');
const { createConfigStore } = require('./store/config');

const DOUBAN_URL_RE = /^https:\/\/(movie\.)?douban\.com\//i;

/**
 * 主进程装配：路径、日志、缓存、服务、图片协议、IPC。
 * 必须在 app ready 之后调用（registerImageScheme 需在 ready 之前单独调用）。
 */
function initMain({ app, BrowserWindow, ipcMain, protocol, session, shell, rootDir }) {
  const userData = app.getPath('userData');
  // 放在 data/ 子目录，避免与 Electron 自身的 Cache 目录在 Windows 下大小写不敏感冲突
  const dataDir = path.join(userData, 'data');
  const paths = {
    base: userData,
    dataDir,
    cacheDir: path.join(dataDir, 'cache'),
    imagesDir: path.join(dataDir, 'cache', 'images'),
    logsDir: path.join(dataDir, 'logs'),
    logFile: path.join(dataDir, 'logs', 'app.log'),
    snapshotDir: path.join(dataDir, 'logs', 'snapshots'),
    cookieFile: path.join(dataDir, 'cookies.json'),
    configFile: path.join(dataDir, 'config.json'),
  };

  const logger = createLogger({
    filePath: paths.logFile,
    scope: 'main',
    level: process.env.DOUBAN_LOG_LEVEL || 'info',
  });
  const cache = new JsonCacheStore({ dir: paths.cacheDir, logger: logger.child('cache') });
  const config = createConfigStore({
    filePath: paths.configFile,
    defaults: { lastCityUid: DEFAULT_CITY.uid },
  });

  let offlineData = { list: [], byId: new Map() };
  try {
    offlineData = loadOfflineData(path.join(rootDir, 'resources', 'offline-movies.json'));
  } catch (err) {
    logger.warn('offline sample data unavailable', { error: err.message });
  }

  const client = new DoubanClient({ logger: logger.child('http') });
  // 隐藏窗口使用独立的持久化分区：与主窗口隔离，Cookie 跨启动保留，
  // 实测在 defaultSession 下挑战页自动提交会卡住，独立分区则稳定通过。
  const detailSession = session.fromPartition('persist:douban');
  const hiddenWindowFetcher = createHiddenWindowFetcher({
    BrowserWindow,
    session: detailSession,
    logger: logger.child('detail-window'),
    timeoutMs: 15000,
  });
  const cookieJar = new CookieJar({ filePath: paths.cookieFile });
  const challengeSolver = createChallengeSolver({
    cookieJar,
    logger: logger.child('challenge'),
    timeoutMs: 15000,
  });
  const service = createMovieService({
    client,
    cache,
    logger: logger.child('service'),
    offlineData,
    challengeSolver,
    hiddenWindowFetcher,
    snapshotDir: paths.snapshotDir,
  });

  const imageCache = new ImageCache({
    dir: paths.imagesDir,
    logger: logger.child('image'),
  });
  registerImageProtocol({
    protocol,
    imageCache,
    noImagePath: path.join(rootDir, 'resources', 'no_image.png'),
    logger: logger.child('image'),
  });

  const wrap = (fn) => async (_event, payload) => {
    try {
      return { ok: true, data: await fn(payload && typeof payload === 'object' ? payload : {}) };
    } catch (err) {
      return { ok: false, error: serializeError(err) };
    }
  };

  ipcMain.handle(
    'app:info',
    wrap(async () => ({ name: APP_NAME, version: app.getVersion(), paths })),
  );

  ipcMain.handle(
    'movies:cities',
    wrap((p) => service.getCities({ force: Boolean(p.force) })),
  );

  ipcMain.handle(
    'movies:nowPlaying',
    wrap((p) => {
      const cityUid = p.cityUid || config.get('lastCityUid') || DEFAULT_CITY.uid;
      return service.getNowPlaying(cityUid, { force: Boolean(p.force) });
    }),
  );

  ipcMain.handle(
    'movies:detail',
    wrap((p) => service.getMovieDetail(p.id, { force: Boolean(p.force) })),
  );

  ipcMain.handle(
    'config:get',
    wrap(async () => config.get()),
  );

  ipcMain.handle(
    'config:set',
    wrap(async (p) => {
      if (p.key !== 'lastCityUid') {
        throw new AppError(CODES.INVALID_ARGUMENT, '不支持的配置项');
      }
      if (typeof p.value !== 'string' || !/^[a-z0-9_-]{2,32}$/i.test(p.value)) {
        throw new AppError(CODES.INVALID_ARGUMENT, '配置值不合法');
      }
      config.set(p.key, p.value);
      return { saved: true };
    }),
  );

  ipcMain.handle(
    'shell:openExternal',
    wrap(async (p) => {
      const url = String(p.url || '');
      if (!DOUBAN_URL_RE.test(url)) {
        throw new AppError(CODES.INVALID_ARGUMENT, '仅支持打开豆瓣页面');
      }
      await shell.openExternal(url);
      return { opened: true };
    }),
  );

  logger.info('main initialized', { version: app.getVersion(), userData });

  return { paths, logger, cache, config, service, imageCache, client, offlineData };
}

module.exports = { initMain, CACHE_TTL };
