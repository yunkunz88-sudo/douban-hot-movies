<template>
  <span class="rating-stars" :aria-label="`评分 ${clamped} 星`">
    <span class="stars-layer bg">
      <svg v-for="n in 5" :key="n" :width="size" :height="size" viewBox="0 0 24 24" aria-hidden="true">
        <path :d="STAR_PATH" />
      </svg>
    </span>
    <span class="stars-layer fg" :style="{ width: pct + '%' }">
      <svg v-for="n in 5" :key="n" :width="size" :height="size" viewBox="0 0 24 24" aria-hidden="true">
        <path :d="STAR_PATH" />
      </svg>
    </span>
  </span>
</template>

<script setup>
import { computed } from 'vue';

const STAR_PATH =
  'M12 2.5l2.94 5.96 6.58.96-4.76 4.64 1.12 6.55L12 17.52 6.12 20.61l1.12-6.55L2.48 9.42l6.58-.96L12 2.5z';

const props = defineProps({
  value: { type: Number, default: 0 },
  size: { type: Number, default: 16 },
});

const clamped = computed(() => Math.max(0, Math.min(5, Number(props.value) || 0)));
const pct = computed(() => (clamped.value / 5) * 100);
</script>

<style scoped>
.rating-stars {
  position: relative;
  display: inline-flex;
  line-height: 0;
  vertical-align: middle;
}
.stars-layer {
  display: inline-flex;
  gap: 2px;
}
.stars-layer svg {
  flex: none;
  fill: currentColor;
}
.stars-layer.bg {
  color: #dcdfe3;
}
.stars-layer.fg {
  position: absolute;
  left: 0;
  top: 0;
  overflow: hidden;
  white-space: nowrap;
  color: #f5a623;
}
</style>
