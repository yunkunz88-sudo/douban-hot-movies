<template>
  <div class="detail-page">
    <div class="container detail-container">
      <button class="back-btn" type="button" @click="$emit('back')">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z" />
        </svg>
        返回列表
      </button>

      <div v-if="warning" class="banner warn detail-banner" role="status">
        <svg class="banner-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M12 2 1 21h22L12 2zm0 4.5 6.75 11.75H5.25L12 6.5zM11 10v4h2v-4h-2zm0 5v2h2v-2h-2z"
          />
        </svg>
        <span class="banner-text">{{ warning }}</span>
        <button class="banner-btn" type="button" @click="$emit('retry')">重试</button>
      </div>

      <div class="detail-card">
        <div class="poster-col">
          <img
            class="detail-poster"
            :src="posterSrc"
            :alt="title"
            draggable="false"
            @error="posterFailed = true"
          />
        </div>

        <div class="info-col">
          <div class="title-row">
            <h1 class="title">{{ title }}</h1>
            <span v-if="year" class="year">({{ year }})</span>
            <span v-if="isOffline" class="pill amber">离线示例</span>
          </div>
          <div v-if="originalTitle" class="original-title">{{ originalTitle }}</div>

          <div class="rating-row">
            <span class="big-score" :class="{ empty: score == null }">
              {{ score != null ? score.toFixed(1) : '暂无评分' }}
            </span>
            <div v-if="score != null" class="rating-side">
              <RatingStars :value="stars" :size="18" />
              <div class="rating-count">
                <template v-if="voteCount">{{ voteCount }} 人评价</template>
                <template v-else>豆瓣评分</template>
              </div>
            </div>
          </div>

          <div v-if="loading && !movie" class="meta-skeleton" aria-hidden="true">
            <div v-for="n in 5" :key="n" class="sk-row">
              <span class="sk-label shimmer"></span>
              <span class="sk-value shimmer" :style="{ width: [62, 84, 48, 72, 40][n - 1] + '%' }"></span>
            </div>
          </div>

          <dl v-else-if="movie" class="meta-list">
            <div v-for="row in metaRows" :key="row.label" class="meta-row">
              <dt>{{ row.label }}</dt>
              <dd>{{ row.value }}</dd>
            </div>
          </dl>

          <div v-else-if="error" class="inline-error">
            <span>详情加载失败：{{ error.message }}</span>
            <button class="retry-link" type="button" @click="$emit('retry')">重试</button>
          </div>

          <div class="title-actions">
            <button v-if="altUrl" class="open-btn" type="button" @click="$emit('open', altUrl)">
              在豆瓣打开 ↗
            </button>
            <span v-if="sourceText" class="source-note">
              {{ sourceText }}<template v-if="updatedAt"> · {{ formatTime(updatedAt) }}</template>
            </span>
          </div>
        </div>
      </div>

      <section class="summary-card">
        <div class="section-head">
          <h2>简介</h2>
        </div>
        <div v-if="loading && !movie" class="summary-skeleton" aria-hidden="true">
          <div
            v-for="n in 3"
            :key="n"
            class="sk-line shimmer"
            :style="{ width: [96, 100, 68][n - 1] + '%' }"
          ></div>
        </div>
        <template v-else>
          <p v-if="summaryText" class="summary-text" :class="{ collapsed: canExpand && !expanded }">
            {{ summaryText }}
          </p>
          <p v-else class="summary-empty">{{ placeholderText }}</p>
          <button v-if="canExpand" class="expand-btn" type="button" @click="expanded = !expanded">
            {{ expanded ? '收起' : '展开全部' }}
          </button>
        </template>
      </section>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import RatingStars from '../components/RatingStars.vue';
import { toImageUrl } from '../api';
import { formatTime, joinList, sourceLabel } from '../utils/format';
import noImage from '../assets/no_image.png';

const props = defineProps({
  summary: { type: Object, default: null },
  movie: { type: Object, default: null },
  loading: { type: Boolean, default: false },
  error: { type: Object, default: null },
  warning: { type: String, default: '' },
  source: { type: String, default: '' },
  updatedAt: { type: Number, default: null },
});

defineEmits(['back', 'retry', 'open']);

const base = computed(() => props.movie || props.summary || {});
const posterFailed = ref(false);
watch(
  () => base.value.posterUrl,
  () => {
    posterFailed.value = false;
  },
);

const posterSrc = computed(() => {
  const raw = props.movie?.posterUrl || props.summary?.posterUrl || '';
  if (posterFailed.value || !raw) return noImage;
  return toImageUrl(raw);
});

const title = computed(() => base.value.title || '');
const originalTitle = computed(() => props.movie?.originalTitle || '');
const year = computed(() => props.movie?.year || props.summary?.releaseYear || '');
const isOffline = computed(() => Boolean(base.value.offline) || props.source === 'offline');

const score = computed(() => {
  const s = props.movie?.score ?? props.summary?.score;
  if (s === null || s === undefined) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
});

const stars = computed(() => {
  const m = props.movie;
  if (m?.rating && m.rating.stars != null) return Number(m.rating.stars);
  if (props.summary?.stars != null) return Number(props.summary.stars);
  return score.value != null ? score.value / 2 : 0;
});

const voteCount = computed(() => props.movie?.rating?.count ?? null);

const metaRows = computed(() => {
  const m = props.movie;
  if (!m) return [];
  return [
    { label: '导演', value: joinList(m.directors) },
    { label: '主演', value: joinList(m.actors) },
    { label: '类型', value: joinList(m.genres) },
    { label: '制片国家/地区', value: joinList(m.countries) },
    { label: '语言', value: joinList(m.languages) },
    { label: '上映日期', value: joinList(m.releaseDates) },
    { label: '片长', value: m.duration || '' },
    { label: '又名', value: joinList(m.aka) },
    { label: 'IMDb', value: m.imdb || '' },
  ].filter((r) => r.value);
});

const summaryText = computed(() => (props.movie && props.movie.summary ? props.movie.summary : ''));
const canExpand = computed(() => summaryText.value.length > 130);
const expanded = ref(false);
watch(
  () => base.value.id,
  () => {
    expanded.value = false;
  },
);

const placeholderText = computed(() => {
  if (props.loading && !props.movie) return '';
  if (props.movie && !props.movie.summary) {
    return props.source === 'abstract'
      ? '简介暂时无法获取，可点击「重试」或「在豆瓣打开」查看完整简介。'
      : '暂无简介';
  }
  return '暂无简介';
});

const altUrl = computed(() => base.value.alt || '');
const sourceText = computed(() => {
  if (!props.source) return '';
  const label = sourceLabel(props.source);
  return label ? `数据：${label}` : '';
});
</script>

<style scoped>
.detail-page {
  padding: 22px 0 40px;
}
.detail-container {
  max-width: 1120px;
}
.back-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 14px 0 10px;
  margin-bottom: 16px;
  border: 1px solid var(--line);
  background: #fff;
  color: var(--text-2);
  border-radius: 10px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition:
    color 0.15s,
    border-color 0.15s,
    background 0.15s;
}
.back-btn svg {
  width: 17px;
  height: 17px;
  fill: currentColor;
}
.back-btn:hover {
  color: var(--green-deep);
  border-color: var(--green-line);
  background: var(--green-soft);
}
.detail-banner {
  margin-bottom: 14px;
}
.banner-icon {
  width: 16px;
  height: 16px;
  fill: currentColor;
  flex: none;
}
.detail-card {
  display: grid;
  grid-template-columns: 236px 1fr;
  gap: 30px;
  background: var(--card);
  border-radius: 16px;
  padding: 26px;
  box-shadow: var(--shadow-sm);
}
.detail-poster {
  width: 100%;
  aspect-ratio: 2 / 3;
  object-fit: cover;
  border-radius: 10px;
  background: #e8ebe5;
  box-shadow: 0 8px 24px rgba(20, 30, 20, 0.14);
  display: block;
}
.info-col {
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.title-row {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
}
.title {
  margin: 0;
  font-size: 26px;
  line-height: 34px;
  font-weight: 800;
  color: #17241a;
  letter-spacing: 0.3px;
}
.year {
  font-size: 17px;
  color: var(--text-3);
  font-weight: 500;
}
.original-title {
  margin-top: 4px;
  font-size: 14px;
  color: var(--text-2);
  letter-spacing: 0.2px;
}
.rating-row {
  display: flex;
  align-items: center;
  gap: 14px;
  margin: 16px 0 14px;
  padding: 12px 16px;
  background: #f7faf6;
  border: 1px solid #e6f0e5;
  border-radius: 12px;
  align-self: flex-start;
  min-width: 280px;
}
.big-score {
  font-size: 34px;
  line-height: 38px;
  font-weight: 800;
  color: var(--green);
  letter-spacing: -0.5px;
}
.big-score.empty {
  font-size: 18px;
  color: var(--text-3);
  font-weight: 600;
}
.rating-side {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.rating-count {
  font-size: 12px;
  color: var(--text-3);
}
.meta-list {
  margin: 4px 0 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.meta-row {
  display: flex;
  gap: 10px;
  font-size: 13.5px;
  line-height: 21px;
}
.meta-row dt {
  flex: none;
  width: 104px;
  color: var(--text-3);
}
.meta-row dd {
  margin: 0;
  color: #2f3530;
  word-break: break-word;
}
.title-actions {
  margin-top: auto;
  padding-top: 18px;
  display: flex;
  align-items: center;
  gap: 12px;
}
.open-btn {
  height: 34px;
  padding: 0 14px;
  border-radius: 9px;
  border: 1px solid var(--green-line);
  background: var(--green-soft);
  color: var(--green-deep);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s;
}
.open-btn:hover {
  background: #dff4e3;
}
.source-note {
  font-size: 12px;
  color: var(--text-3);
}
.inline-error {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  background: #fdecea;
  border: 1px solid #f6c9c4;
  color: #a5271d;
  font-size: 13px;
}
.retry-link {
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  border-radius: 8px;
  padding: 3px 10px;
  font-size: 12px;
  cursor: pointer;
}
.summary-card {
  margin-top: 16px;
  background: var(--card);
  border-radius: 16px;
  padding: 22px 26px 24px;
  box-shadow: var(--shadow-sm);
}
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.section-head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: #17241a;
  padding-left: 10px;
  border-left: 4px solid var(--green);
  line-height: 18px;
}
.summary-text {
  margin: 0;
  font-size: 14px;
  line-height: 1.85;
  color: #3b423c;
  white-space: pre-line;
  user-select: text;
}
.summary-text.collapsed {
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.summary-empty {
  margin: 0;
  font-size: 14px;
  color: var(--text-3);
}
.expand-btn {
  margin-top: 12px;
  border: none;
  background: transparent;
  color: var(--green-deep);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  padding: 0;
}
.expand-btn:hover {
  text-decoration: underline;
}

/* 骨架 */
.meta-skeleton,
.summary-skeleton {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 2px;
}
.sk-row {
  display: flex;
  gap: 12px;
  align-items: center;
}
.sk-label {
  width: 86px;
  height: 13px;
  border-radius: 6px;
}
.sk-value {
  height: 13px;
  border-radius: 6px;
}
.summary-skeleton .sk-line {
  height: 14px;
  border-radius: 6px;
}
.shimmer {
  background: linear-gradient(90deg, #eef0ec 25%, #f7f8f5 37%, #eef0ec 63%);
  background-size: 400% 100%;
  animation: shimmer 1.3s ease infinite;
}
@keyframes shimmer {
  0% {
    background-position: 100% 50%;
  }
  100% {
    background-position: 0 50%;
  }
}
</style>
