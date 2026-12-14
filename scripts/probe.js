'use strict';

/**
 * 数据层命令行探针：不启动 Electron，直接验证抓取 + 解析 + 缓存 + 降级链路
 *
 * 用法：
 *   node scripts/probe.js cities
 *   node scripts/probe.js nowplaying [cityUid=beijing]
 *   node scripts/probe.js search [cityUid=beijing] [query]
 *   node scripts/probe.js detail <subjectId>
 *   node scripts/probe.js all
 *   node scripts/probe.js offline
 */

const path = require('node:path');
const { createLogger } = require('../src/main/util/logger');
const { DoubanClient } = require('../src/main/douban/client');
const { createMovieService } = require('../src/main/douban/service');
const { loadOfflineData } = require('../src/main/douban/offlineAdapter');
const { JsonCacheStore } = require('../src/main/cache/store');
const { DEFAULT_CITY } = require('../src/main/util/constants');

const ROOT = path.resolve(__dirname, '..');
const cacheDir = path.join(ROOT, '.tmp', 'probe-cache');
const offlinePath = path.join(ROOT, 'resources', 'offline-movies.json');

const logger = createLogger({ filePath: null, echo: false, level: 'info' });
const offlineData = loadOfflineData(offlinePath);
const cache = new JsonCacheStore({ dir: cacheDir, logger });

const client = new DoubanClient({
  logger: logger.child('http'),
  maxRetries: 1,
});
const service = createMovieService({ client, cache, logger, offlineData });

function print(title, data) {
  console.log(`\n=== ${title} ===`);
  console.log(JSON.stringify(data, null, 2));
}

async function main() {
  const [cmd = 'all', a1, a2] = process.argv.slice(2);
  const cityUid = a1 && !/^\d+$/.test(a1) ? a1 : DEFAULT_CITY.uid;

  if (cmd === 'offline') {
    const list = offlineData.list.map((m) => ({ id: m.id, title: m.title, score: m.score }));
    print(`离线示例数据（${list.length} 部）`, list);
    return;
  }

  if (cmd === 'cities' || cmd === 'all') {
    const res = await service.getCities();
    print(`城市列表 source=${res.source} count=${res.cities.length}`, {
      warning: res.warning,
      updatedAt: res.updatedAt,
      first5: res.cities.slice(0, 5),
    });
  }

  if (cmd === 'nowplaying' || cmd === 'all') {
    const res = await service.getNowPlaying(a1 || DEFAULT_CITY.uid);
    print(`正在热映 [${res.cityUid}] source=${res.source} total=${res.total}`, {
      warning: res.warning,
      updatedAt: res.updatedAt,
      first3: res.movies.slice(0, 3),
    });
    if (cmd === 'nowplaying' && a2) {
      const r = service.search(res.movies, a2);
      print(`搜索「${a2}」命中 ${r.total} 部`, r.items.map((m) => `${m.title}（${m.score ?? '暂无评分'}）`));
    }
  }

  if (cmd === 'search') {
    const res = await service.getNowPlaying(cityUid);
    const q = a2 || '人';
    const r = service.search(res.movies, q);
    print(`搜索「${q}」命中 ${r.total} 部`, r.items.slice(0, 10));
  }

  if (cmd === 'detail') {
    const id = a1 || '36778103';
    try {
      const res = await service.getMovieDetail(id);
      print(`影片详情 [${id}] source=${res.source} warning=${res.warning || ''}`, res.movie);
    } catch (err) {
      console.error('detail failed:', err && err.code, err && err.message);
      process.exitCode = 1;
    }
  }

  if (cmd === 'all') {
    const res = await service.getNowPlaying(DEFAULT_CITY.uid);
    const first = res.movies[0];
    if (first) {
      try {
        const d = await service.getMovieDetail(first.id);
        print(`首部影片详情 [${first.id}] source=${d.source} warning=${d.warning || ''}`, {
          id: d.movie.id,
          title: d.movie.title,
          score: d.movie.score,
          directors: d.movie.directors,
          actors: d.movie.actors,
          genres: d.movie.genres,
          summary: (d.movie.summary || '').slice(0, 80),
        });
      } catch (err) {
        console.log('\n=== 详情抓取失败（纯 Node 环境无常驻浏览器，属预期） ===');
        console.log(err.code, err.message);
      }
    }
  }
}

main().catch((err) => {
  console.error('probe error:', err && (err.stack || err.message));
  process.exitCode = 1;
});
