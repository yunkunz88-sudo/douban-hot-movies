const bridge = typeof window !== 'undefined' ? window.api : null;

function requireBridge() {
  if (!bridge) {
    throw new Error('当前环境缺少 Electron 预加载桥（请通过 npm run dev 或打包后的 exe 运行）');
  }
  return bridge;
}

export function getCities(opts) {
  return requireBridge().getCities(opts);
}

export function getNowPlaying(cityUid, opts) {
  return requireBridge().getNowPlaying(cityUid, opts);
}

export function getMovieDetail(id, opts) {
  return requireBridge().getMovieDetail(id, opts);
}

export function getConfig() {
  return requireBridge().getConfig();
}

export function setConfig(key, value) {
  return requireBridge().setConfig(key, value);
}

export function openExternal(url) {
  return requireBridge().openExternal(url);
}

export function toImageUrl(url) {
  if (!bridge) return url || '';
  return bridge.toImageUrl(url);
}
