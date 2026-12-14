'use strict';

const APP_NAME = '豆瓣热映';
const APP_ID = 'com.yunkunz.douban-hot-movies';

const ORIGIN = 'https://movie.douban.com';
const URLS = {
  origin: ORIGIN,
  nowPlaying: (cityUid) => `${ORIGIN}/cinema/nowplaying/${encodeURIComponent(cityUid)}/`,
  subject: (id) => `${ORIGIN}/subject/${encodeURIComponent(id)}/`,
  subjectAbstract: (id) => `${ORIGIN}/j/subject_abstract?subject_id=${encodeURIComponent(id)}`,
  searchSubjects: ({ tag = '热门', sort = 'recommend', pageLimit = 20, pageStart = 0 } = {}) =>
    `${ORIGIN}/j/search_subjects?type=movie&tag=${encodeURIComponent(tag)}&sort=${encodeURIComponent(sort)}&page_limit=${pageLimit}&page_start=${pageStart}`,
  challengePost: `${ORIGIN}/c`,
};

const HTTP = {
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  referer: `${ORIGIN}/`,
  acceptLanguage: 'zh-CN,zh;q=0.9,en;q=0.6',
  acceptHtml:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  acceptJson: 'application/json, text/plain, */*',
  timeoutMs: 10000,
  maxRetries: 2,
  retryBaseDelayMs: 1000,
  minRequestIntervalMs: 800,
  jitterMaxMs: 400,
  circuitBreaker: {
    failureThreshold: 3,
    cooldownMs: 60000,
  },
  hiddenWindowTimeoutMs: 12000,
};

const CACHE_TTL = {
  cities: 7 * 24 * 60 * 60 * 1000,
  nowPlaying: 10 * 60 * 1000,
  detail: 24 * 60 * 60 * 1000,
};

const DEFAULT_CITY = { id: '108288', uid: 'beijing', name: '北京' };

// 断网且无缓存时的城市种子（省会 + 常用城市）
const SEED_CITIES = [
  { id: '108288', uid: 'beijing', name: '北京' },
  { id: '108296', uid: 'shanghai', name: '上海' },
  { id: '118281', uid: 'guangzhou', name: '广州' },
  { id: '118282', uid: 'shenzhen', name: '深圳' },
  { id: '118318', uid: 'chengdu', name: '成都' },
  { id: '118172', uid: 'hangzhou', name: '杭州' },
  { id: '108309', uid: 'chongqing', name: '重庆' },
  { id: '118254', uid: 'wuhan', name: '武汉' },
  { id: '118159', uid: 'nanjing', name: '南京' },
  { id: '118371', uid: 'xian', name: '西安' },
  { id: '118237', uid: 'zhengzhou', name: '郑州' },
  { id: '118163', uid: 'suzhou', name: '苏州' },
  { id: '118139', uid: 'changsha', name: '长沙' },
  { id: '118369', uid: 'tianjin', name: '天津' },
  { id: '118258', uid: 'qingdao', name: '青岛' },
  { id: '118134', uid: 'jinan', name: '济南' },
  { id: '118340', uid: 'xiamen', name: '厦门' },
  { id: '118251', uid: 'fuzhou', name: '福州' },
  { id: '118150', uid: 'hefei', name: '合肥' },
  { id: '118160', uid: 'shenyang', name: '沈阳' },
  { id: '118342', uid: 'dalian', name: '大连' },
  { id: '118143', uid: 'harbin', name: '哈尔滨' },
  { id: '118148', uid: 'changchun', name: '长春' },
  { id: '118364', uid: 'shijiazhuang', name: '石家庄' },
  { id: '118221', uid: 'taiyuan', name: '太原' },
  { id: '118249', uid: 'nanchang', name: '南昌' },
  { id: '118141', uid: 'kunming', name: '昆明' },
  { id: '118183', uid: 'nanning', name: '南宁' },
  { id: '118166', uid: 'guiyang', name: '贵阳' },
  { id: '118142', uid: 'haikou', name: '海口' },
  { id: '118336', uid: 'lanzhou', name: '兰州' },
  { id: '118175', uid: 'yinchuan', name: '银川' },
  { id: '118228', uid: 'xining', name: '西宁' },
  { id: '118376', uid: 'urumqi', name: '乌鲁木齐' },
  { id: '118136', uid: 'hohhot', name: '呼和浩特' },
  { id: '118305', uid: 'lhasa', name: '拉萨' },
];

module.exports = {
  APP_NAME,
  APP_ID,
  ORIGIN,
  URLS,
  HTTP,
  CACHE_TTL,
  DEFAULT_CITY,
  SEED_CITIES,
};
