export function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (sameDay) return `今天 ${hm}`;
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
}

export function sourceLabel(source) {
  switch (source) {
    case 'network':
      return '实时';
    case 'cache':
      return '缓存';
    case 'stale-cache':
      return '缓存';
    case 'offline':
      return '离线示例';
    case 'seed':
      return '内置';
    case 'abstract':
      return '摘要';
    case 'detail-page':
      return '实时';
    default:
      return '';
  }
}

export function joinList(list, sep = ' / ') {
  if (!Array.isArray(list)) return '';
  return list.filter(Boolean).join(sep);
}

export function formatScore(score) {
  const n = Number(score);
  return Number.isFinite(n) ? n.toFixed(1) : '';
}
