/** 当前城市影片本地检索（与主进程 filterMovies 口径一致，纯函数） */
export function filterMovies(movies, query) {
  const q = String(query || '').trim().toLowerCase();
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

/** 把标题按关键词切成命中/未命中片段（安全渲染，不用 v-html） */
export function highlightSegments(text, query) {
  const source = String(text || '');
  const q = String(query || '').trim();
  if (!q) return [{ text: source, hit: false }];
  const lower = source.toLowerCase();
  const ql = q.toLowerCase();
  const segments = [];
  let cursor = 0;
  while (cursor < source.length) {
    const idx = lower.indexOf(ql, cursor);
    if (idx === -1) {
      segments.push({ text: source.slice(cursor), hit: false });
      break;
    }
    if (idx > cursor) segments.push({ text: source.slice(cursor, idx), hit: false });
    segments.push({ text: source.slice(idx, idx + q.length), hit: true });
    cursor = idx + q.length;
  }
  return segments.length ? segments : [{ text: source, hit: false }];
}
