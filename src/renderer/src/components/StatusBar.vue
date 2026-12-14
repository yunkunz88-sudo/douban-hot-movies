<template>
  <div class="status-wrap">
    <div class="status-line">
      <div class="stats">
        <span class="stat-strong">正在热映 {{ meta.total }} 部</span>
        <template v-if="meta.upcomingCount">
          <span class="sep">·</span>
          <span>即将上映 {{ meta.upcomingCount }} 部</span>
        </template>
        <template v-if="meta.updatedAt">
          <span class="sep">·</span>
          <span>更新于 {{ formatTime(meta.updatedAt) }}</span>
        </template>
        <span v-if="label" class="pill" :class="pillClass">{{ label }}</span>
      </div>
      <slot name="right" />
    </div>

    <div v-if="meta.warning" class="banner warn" role="status">
      <svg class="banner-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M12 2 1 21h22L12 2zm0 4.5 6.75 11.75H5.25L12 6.5zM11 10v4h2v-4h-2zm0 5v2h2v-2h-2z"
        />
      </svg>
      <span class="banner-text">{{ meta.warning }}</span>
      <button class="banner-btn" type="button" @click="$emit('retry')">重试</button>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { formatTime, sourceLabel } from '../utils/format';

const props = defineProps({
  meta: { type: Object, required: true },
});

defineEmits(['retry']);

const label = computed(() => {
  if (!props.meta.source) return '';
  return sourceLabel(props.meta.source);
});

const pillClass = computed(() =>
  ['offline', 'seed'].includes(props.meta.source) ? 'amber' : 'green',
);
</script>

<style scoped>
.status-wrap {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 16px;
}
.status-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 24px;
}
.stats {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 13px;
  color: var(--text-2);
}
.stat-strong {
  font-weight: 600;
  color: var(--text);
}
.sep {
  color: #c5cbc4;
}
.banner-icon {
  width: 16px;
  height: 16px;
  fill: currentColor;
  flex: none;
}
</style>
