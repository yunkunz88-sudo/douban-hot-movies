'use strict';

const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, payload) {
  const res = await ipcRenderer.invoke(channel, payload);
  if (res && res.ok) return res.data;
  const info = (res && res.error) || {};
  const err = new Error(info.message || '请求失败');
  err.code = info.code || 'UNKNOWN';
  err.retryable = Boolean(info.retryable);
  if (info.detail) err.detail = info.detail;
  throw err;
}

function toImageUrl(rawUrl) {
  if (!rawUrl) return '';
  return `dbimg://img?url=${encodeURIComponent(String(rawUrl))}`;
}

/**
 * 安全桥：渲染层只能访问白名单方法，拿不到 Node / ipcRenderer 原对象。
 * 所有返回值已解包为业务数据；失败抛出带 code / retryable 的 Error。
 */
contextBridge.exposeInMainWorld('api', {
  getAppInfo: () => invoke('app:info'),
  getCities: (opts = {}) => invoke('movies:cities', { force: Boolean(opts.force) }),
  getNowPlaying: (cityUid, opts = {}) =>
    invoke('movies:nowPlaying', { cityUid, force: Boolean(opts.force) }),
  getMovieDetail: (id, opts = {}) => invoke('movies:detail', { id, force: Boolean(opts.force) }),
  getConfig: () => invoke('config:get'),
  setConfig: (key, value) => invoke('config:set', { key, value }),
  openExternal: (url) => invoke('shell:openExternal', { url }),
  toImageUrl,
});
