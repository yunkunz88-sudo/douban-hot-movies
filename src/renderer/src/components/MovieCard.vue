<template>
  <article
    class="movie-card"
    tabindex="0"
    role="button"
    :title="movie.title"
    @click="$emit('click', movie)"
    @keydown.enter="$emit('click', movie)"
  >
    <div class="poster-wrap">
      <img
        class="poster"
        :src="posterSrc"
        :alt="movie.title"
        loading="lazy"
        draggable="false"
        @error="onPosterError"
      />
      <span v-if="movie.isNew" class="badge badge-new">新</span>
      <span v-if="movie.offline" class="badge badge-offline">示例</span>
    </div>
    <div class="card-body">
      <div class="card-title">
        <template v-for="(seg, i) in segments" :key="i">
          <span v-if="seg.hit" class="hl">{{ seg.text }}</span>
          <template v-else>{{ seg.text }}</template>
        </template>
      </div>
      <div class="card-score" :class="{ empty: movie.score == null }">
        <template v-if="movie.score != null">{{ Number(movie.score).toFixed(1) }}</template>
        <template v-else>暂无评分</template>
      </div>
      <div class="card-meta">{{ metaLine }}</div>
    </div>
  </article>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { toImageUrl } from '../api';
import { highlightSegments } from '../utils/filter';
import noImage from '../assets/no_image.png';

const props = defineProps({
  movie: { type: Object, required: true },
  highlight: { type: String, default: '' },
});

defineEmits(['click']);

const failed = ref(false);
watch(
  () => props.movie.posterUrl,
  () => {
    failed.value = false;
  },
);

const posterSrc = computed(() => {
  if (failed.value || !props.movie.posterUrl) return noImage;
  return toImageUrl(props.movie.posterUrl);
});

function onPosterError() {
  failed.value = true;
}

const segments = computed(() => highlightSegments(props.movie.title, props.highlight));

const metaLine = computed(() => {
  const m = props.movie;
  const parts = [m.releaseYear, m.region, m.duration].filter(Boolean);
  if (m.genres && m.genres.length) parts.push(m.genres.slice(0, 2).join('/'));
  return parts.join(' · ');
});
</script>

<style scoped>
.movie-card {
  background: var(--card);
  border-radius: 10px;
  overflow: hidden;
  cursor: pointer;
  box-shadow: var(--shadow-sm);
  transition:
    transform 0.18s ease,
    box-shadow 0.18s ease;
  outline: none;
  display: flex;
  flex-direction: column;
}
.movie-card:hover,
.movie-card:focus-visible {
  transform: translateY(-3px);
  box-shadow: var(--shadow-md);
}
.movie-card:focus-visible {
  box-shadow:
    0 0 0 2px var(--green),
    var(--shadow-md);
}
.poster-wrap {
  position: relative;
  aspect-ratio: 2 / 3;
  background: #e8ebe5;
  overflow: hidden;
}
.poster {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: transform 0.28s ease;
  background: #e8ebe5;
}
.movie-card:hover .poster {
  transform: scale(1.035);
}
.badge {
  position: absolute;
  top: 8px;
  font-size: 11px;
  line-height: 18px;
  padding: 0 6px;
  border-radius: 4px;
  color: #fff;
  font-weight: 600;
}
.badge-new {
  left: 8px;
  background: var(--green);
}
.badge-offline {
  right: 8px;
  background: var(--amber);
}
.card-body {
  padding: 10px 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.card-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 20px;
}
.hl {
  color: var(--green-deep);
  background: rgba(0, 181, 29, 0.13);
  border-radius: 2px;
  padding: 0 1px;
}
.card-score {
  font-size: 15px;
  font-weight: 700;
  color: var(--green);
  line-height: 20px;
}
.card-score.empty {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-3);
}
.card-meta {
  font-size: 12px;
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 16px;
  min-height: 16px;
}
</style>
