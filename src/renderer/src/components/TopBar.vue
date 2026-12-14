<template>
  <header class="topbar">
    <div class="container topbar-inner">
      <div class="brand">
        <img class="brand-logo" :src="logo" alt="豆瓣热映" />
        <div class="brand-text">
          <div class="brand-title">豆瓣热映</div>
          <div class="brand-sub">正在热映 · 实时更新</div>
        </div>
      </div>

      <div class="controls">
        <div class="city-box">
          <svg class="ctrl-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"
            />
          </svg>
          <el-select
            :model-value="cityUid"
            filterable
            :filter-method="onCityFilter"
            placement="bottom-start"
            class="city-select"
            popper-class="city-popper"
            placeholder="选择城市"
            @visible-change="onCityDropdownVisible"
            @update:model-value="onCityChange"
          >
            <el-option v-for="c in filteredCities" :key="c.uid" :label="c.name" :value="c.uid" />
          </el-select>
        </div>

        <div class="search-box">
          <svg class="ctrl-icon search-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"
            />
          </svg>
          <el-input
            :model-value="query"
            class="search-input"
            placeholder="搜索当前城市的电影（片名 / 地区 / 类型）"
            clearable
            @update:model-value="onQueryChange"
            @keyup.esc="onQueryChange('')"
          />
        </div>

        <el-button class="refresh-btn" :loading="refreshing" @click="$emit('refresh')">
          <svg v-if="!refreshing" class="btn-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.75 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"
            />
          </svg>
          <span>刷新</span>
        </el-button>
      </div>
    </div>
  </header>
</template>

<script setup>
import { computed, ref } from 'vue';
import logo from '../assets/logo.png';

const props = defineProps({
  cities: { type: Array, default: () => [] },
  cityUid: { type: String, default: '' },
  query: { type: String, default: '' },
  refreshing: { type: Boolean, default: false },
});

const emit = defineEmits(['update:cityUid', 'update:query', 'refresh']);

const cityKeyword = ref('');

const filteredCities = computed(() => {
  const k = cityKeyword.value.trim().toLowerCase();
  if (!k) return props.cities;
  return props.cities.filter(
    (c) => c.name.toLowerCase().includes(k) || c.uid.toLowerCase().includes(k),
  );
});

function onCityFilter(q) {
  cityKeyword.value = q || '';
}

function onCityDropdownVisible(visible) {
  if (!visible) cityKeyword.value = '';
}

function onCityChange(uid) {
  if (uid && uid !== props.cityUid) emit('update:cityUid', uid);
}

function onQueryChange(value) {
  emit('update:query', value || '');
}
</script>

<style scoped>
.topbar {
  flex: none;
  background: rgba(255, 255, 255, 0.94);
  border-bottom: 1px solid var(--line);
  backdrop-filter: blur(8px);
  z-index: 20;
}
.topbar-inner {
  height: 72px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
}
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
}
.brand-logo {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  box-shadow: 0 2px 8px rgba(0, 160, 30, 0.25);
}
.brand-title {
  font-size: 19px;
  font-weight: 800;
  letter-spacing: 1px;
  color: #17241a;
  line-height: 24px;
}
.brand-sub {
  font-size: 11px;
  color: var(--text-3);
  letter-spacing: 0.4px;
  line-height: 16px;
}
.controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
  justify-content: flex-end;
  min-width: 0;
}
.ctrl-icon {
  width: 16px;
  height: 16px;
  fill: #8a928a;
  flex: none;
}
.city-box {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 40px;
  padding: 0 4px 0 12px;
  background: #f3f5f1;
  border: 1px solid transparent;
  border-radius: 10px;
  transition: border-color 0.15s;
  flex: none;
}
.city-box:focus-within {
  border-color: var(--green);
  background: #fff;
}
.city-select {
  width: 108px;
}
.city-select :deep(.el-select__wrapper) {
  box-shadow: none !important;
  background: transparent !important;
  min-height: 36px;
  padding: 0 4px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
}
.city-select :deep(.el-select__placeholder) {
  color: var(--text);
  font-weight: 600;
}
.city-select :deep(.el-select__caret) {
  color: #7c857c;
}
.search-box {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 40px;
  padding: 0 6px 0 12px;
  background: #f3f5f1;
  border: 1px solid transparent;
  border-radius: 10px;
  transition:
    border-color 0.15s,
    background 0.15s;
  flex: 1;
  max-width: 420px;
  min-width: 160px;
}
.search-box:focus-within {
  border-color: var(--green);
  background: #fff;
}
.search-icon {
  width: 17px;
  height: 17px;
}
.search-input {
  flex: 1;
  min-width: 0;
}
.search-input :deep(.el-input__wrapper) {
  box-shadow: none !important;
  background: transparent !important;
  padding: 0 4px;
  min-height: 36px;
}
.search-input :deep(.el-input__inner) {
  font-size: 14px;
  color: var(--text);
}
.search-input :deep(.el-input__inner::placeholder) {
  color: #99a099;
}
.refresh-btn {
  height: 40px;
  padding: 0 16px;
  border-radius: 10px;
  border-color: var(--green) !important;
  color: var(--green-deep) !important;
  font-weight: 600;
  flex: none;
}
.refresh-btn:hover {
  background: var(--green-soft) !important;
}
.btn-icon {
  width: 15px;
  height: 15px;
  fill: currentColor;
  margin-right: 6px;
  vertical-align: -2px;
}
</style>
