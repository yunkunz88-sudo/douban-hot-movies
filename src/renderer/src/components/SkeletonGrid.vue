<template>
  <div class="movie-grid" aria-hidden="true">
    <div v-for="n in count" :key="n" class="skeleton-card">
      <div class="sk-poster shimmer"></div>
      <div class="sk-body">
        <div class="sk-line shimmer" style="width: 82%"></div>
        <div class="sk-line shimmer" style="width: 38%"></div>
        <div class="sk-line shimmer" style="width: 64%"></div>
      </div>
    </div>
  </div>
</template>

<script setup>
defineProps({
  count: { type: Number, default: 12 },
});
</script>

<style scoped>
.skeleton-card {
  background: var(--card);
  border-radius: 10px;
  overflow: hidden;
  box-shadow: var(--shadow-sm);
}
.sk-poster {
  aspect-ratio: 2 / 3;
  width: 100%;
}
.sk-body {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sk-line {
  height: 12px;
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
