'use strict';

const { CACHE_TTL, DEFAULT_CITY, SEED_CITIES } = require('../util/constants');
const { toAppError } = require('../util/errors');
const { noopLogger } = require('../util/logger');
const {
  nowPlayingUrl,
  subjectUrl,
  subjectAbstractUrl,
  subjectWebUrl,
  assertCityUid,
  assertSubjectId,
} = require('./endpoints');
const {
  parseCities,
  parseNowPlaying,
  parseSubjectAbstract,
  cleanText,
} = require('./parser');
const { toSummary } = require('./offlineAdapter');
const { DetailFetcher } = require('./detail');
const { DoubanClient } = require('./client');

/** 在当前城市影片列表中按关键词过滤（纯函数；字段口径与渲染层 utils/filter.js 保持一致） */
function filterMovies(movies, query) {
  const q = cleanText(query).toLowerCase();
  if (!q) return Array.isArray(movies) ? movies.slice() : [];
  return (Array.isArray(movies) ? movies : []).filter((m) => {
    const haystack = [
      m.title,
      m.originalTitle,
      m.releaseYear,
      m.region,
      m.duration,
      ...(Array.isArray(m.genres) ? m.genres : []),
      ...(Array.isArray(m.countries) ? m.countries : []),
      ...(Array.isArray(m.directors) ? m.directors : []),
      ...(Array.isArray(m.actors) ? m.actors : []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

class MovieService {
  constructor(options = {}) {
    this.client = options.client;
    if (!this.client) {
      throw new Error('MovieService 需要 client');
    }
    this.cache = options.cache;
    this.logger = options.logger || noopLogger;
    this.now = options.now || Date.now;
    this.offlineData = options.offlineData || { list: [], byId: new Map() };
    this.seedCities = options.seedCities || SEED_CITIES;
    this.defaultCity = options.defaultCity || DEFAULT_CITY;
    this.snapshotDir = options.snapshotDir || null;
    this.detailFetcher =
      options.detailFetcher ||
      new DetailFetcher({
        client: this.client,
        challengeSolver: options.challengeSolver || null,
        hiddenWindowFetcher: options.hiddenWindowFetcher || null,
        logger: this.logger.child ? this.logger.child('detail') : this.logger,
        snapshotDir: this.snapshotDir,
        now: this.now,
      });
  }

  /** 城市列表：7 天缓存 → 网络 → 过期缓存 → 内置种子 */
  async getCities({ force = false } = {}) {
    const key = 'cities';
    if (!force && this.cache) {
      const cached = this.cache.get(key, CACHE_TTL.cities);
      if (cached.hit && Array.isArray(cached.value)) {
        return {
          cities: cached.value,
          source: 'cache',
          updatedAt: cached.savedAt,
          warning: null,
        };
      }
    }

    try {
      const html = await this.client.getHtml(nowPlayingUrl(this.defaultCity.uid));
      const cities = parseCities(html);
      if (this.cache) this.cache.write(key, cities, CACHE_TTL.cities);
      return { cities, source: 'network', updatedAt: this.now(), warning: null };
    } catch (err) {
      const appErr = toAppError(err);
      this.logger.warn('getCities failed, trying fallback', { code: appErr.code });
      if (this.cache) {
        const entry = this.cache.read(key);
        if (entry && Array.isArray(entry.value) && entry.value.length > 0) {
          return {
            cities: entry.value,
            source: 'stale-cache',
            updatedAt: entry.savedAt,
            warning: `${appErr.message}，当前显示缓存的城市列表`,
            error: appErr.toJSON(),
          };
        }
      }
      return {
        cities: this.seedCities.slice(),
        source: 'seed',
        updatedAt: null,
        warning: `${appErr.message}，当前显示内置常用城市`,
        error: appErr.toJSON(),
      };
    }
  }

  /** 某城市正在热映列表：10 分钟缓存 → 网络 → 过期缓存 → 离线示例 */
  async getNowPlaying(cityUid = this.defaultCity.uid, { force = false } = {}) {
    const uid = assertCityUid(cityUid);
    const key = `nowplaying-${uid}`;

    if (!force && this.cache) {
      const cached = this.cache.get(key, CACHE_TTL.nowPlaying);
      if (cached.hit && cached.value) {
        return this._formatNowPlaying(uid, cached.value, 'cache', cached.savedAt, null);
      }
    }

    try {
      const html = await this.client.getHtml(nowPlayingUrl(uid));
      const parsed = parseNowPlaying(html);
      const payload = {
        movies: parsed.movies,
        upcoming: parsed.upcoming,
        totalItems: parsed.totalItems,
      };
      if (this.cache) this.cache.write(key, payload, CACHE_TTL.nowPlaying);
      return this._formatNowPlaying(uid, payload, 'network', this.now(), null);
    } catch (err) {
      const appErr = toAppError(err);
      this.logger.warn('getNowPlaying failed, trying fallback', {
        cityUid: uid,
        code: appErr.code,
      });

      if (this.cache) {
        const entry = this.cache.read(key);
        if (entry && entry.value && Array.isArray(entry.value.movies)) {
          return this._formatNowPlaying(
            uid,
            entry.value,
            'stale-cache',
            entry.savedAt,
            `${appErr.message}，当前显示缓存数据`,
            appErr.toJSON(),
          );
        }
      }

      if (this.offlineData && this.offlineData.list.length > 0) {
        const payload = {
          movies: this.offlineData.list.map(toSummary),
          upcoming: [],
          totalItems: this.offlineData.list.length,
        };
        return this._formatNowPlaying(
          uid,
          payload,
          'offline',
          null,
          '网络不可用，当前显示离线示例数据（非实时）',
          appErr.toJSON(),
        );
      }

      throw appErr;
    }
  }

  _formatNowPlaying(cityUid, payload, source, updatedAt, warning, error) {
    return {
      cityUid,
      movies: payload.movies || [],
      upcoming: payload.upcoming || [],
      total: (payload.movies || []).length,
      totalItems: payload.totalItems ?? (payload.movies || []).length,
      source,
      updatedAt,
      warning: warning || null,
      ...(error ? { error } : {}),
    };
  }

  /** 搜索当前城市电影（本地过滤，不发新请求） */
  search(cityMovies, query) {
    const items = filterMovies(cityMovies, query);
    return {
      query: cleanText(query),
      items,
      total: items.length,
    };
  }

  /** 影片详情：24h 缓存 → 详情页（必要时隐藏窗口过校验） → 过期缓存 → 摘要接口 → 离线示例 */
  async getMovieDetail(id, { force = false } = {}) {
    const sid = assertSubjectId(id);
    const key = `detail-${sid}`;

    if (!force && this.cache) {
      const cached = this.cache.get(key, CACHE_TTL.detail);
      if (cached.hit && cached.value) {
        return {
          movie: cached.value,
          source: 'cache',
          updatedAt: cached.savedAt,
          warning: null,
        };
      }
    }

    let primaryError = null;
    try {
      const detail = await this.detailFetcher.fetchDetail(sid);
      detail.id = sid;
      detail.alt = detail.alt || subjectWebUrl(sid);
      if (this.cache) this.cache.write(key, detail, CACHE_TTL.detail);
      return {
        movie: detail,
        source: detail.source || 'detail-page',
        updatedAt: this.now(),
        warning: null,
      };
    } catch (err) {
      primaryError = toAppError(err);
      this.logger.warn('getMovieDetail primary failed, trying fallback', {
        id: sid,
        code: primaryError.code,
      });
    }

    // 1) 过期缓存
    if (this.cache) {
      const entry = this.cache.read(key);
      if (entry && entry.value) {
        return {
          movie: entry.value,
          source: 'stale-cache',
          updatedAt: entry.savedAt,
          warning: `${primaryError.message}，当前显示缓存数据`,
          error: primaryError.toJSON(),
        };
      }
    }

    // 2) 摘要接口兜底（评分/导演/主演/类型/地区/时长/短评，无简介）
    try {
      const url = subjectAbstractUrl(sid);
      const data = await this.client.getJson(url, { referer: subjectUrl(sid) });
      const abstract = parseSubjectAbstract(data);
      abstract.id = sid;
      abstract.alt = abstract.alt || subjectWebUrl(sid);
      return {
        movie: abstract,
        source: 'abstract',
        updatedAt: this.now(),
        warning: '简介暂时无法获取，已展示影片基础信息',
        error: primaryError.toJSON(),
      };
    } catch (err) {
      this.logger.warn('getMovieDetail abstract fallback failed', {
        id: sid,
        code: toAppError(err).code,
      });
    }

    // 3) 离线示例
    if (this.offlineData && this.offlineData.byId.has(sid)) {
      return {
        movie: this.offlineData.byId.get(sid),
        source: 'offline',
        updatedAt: null,
        warning: '网络不可用，当前显示离线示例数据（非实时）',
        error: primaryError.toJSON(),
      };
    }

    throw primaryError;
  }
}

function createMovieService(options = {}) {
  const logger = options.logger || noopLogger;
  const client =
    options.client ||
    new DoubanClient({
      logger: logger.child ? logger.child('http') : logger,
      ...(options.clientOptions || {}),
    });
  return new MovieService({ ...options, client, logger });
}

module.exports = { MovieService, createMovieService, filterMovies };
