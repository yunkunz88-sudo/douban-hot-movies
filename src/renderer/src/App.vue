<template>
  <div class="app-shell">
    <template v-if="view === 'home'">
      <TopBar
        :cities="cities"
        :city-uid="cityUid"
        :query="query"
        :refreshing="refreshing"
        @update:city-uid="onCityChange"
        @update:query="query = $event"
        @refresh="refresh"
      />

      <main ref="scrollEl" class="app-main">
        <div class="container home-content">
          <StatusBar :meta="statusMeta" @retry="refresh" />

          <div v-if="isSearching && !loading" class="search-summary">
            在当前城市找到
            <b>{{ filteredMovies.length }}</b>
            部与「{{ trimmedQuery }}」相关的影片
            <button class="link-btn" type="button" @click="query = ''">清除搜索</button>
          </div>

          <SkeletonGrid v-if="loading" :count="12" />

          <div v-else-if="loadError && movies.length === 0" class="state-box error-state">
            <div class="state-icon">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"
                />
              </svg>
            </div>
            <h3>加载失败</h3>
            <p class="state-desc">{{ loadError.message || '网络异常，请稍后重试' }}</p>
            <p v-if="loadError.code" class="state-code">错误码：{{ loadError.code }}</p>
            <el-button type="primary" class="state-btn" @click="refresh">重新加载</el-button>
          </div>

          <div v-else-if="filteredMovies.length === 0" class="state-box empty-state">
            <div class="state-icon mild">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M18 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zm0 18H6V4h2v8l2.5-1.5L13 12V4h5v16z"
                />
              </svg>
            </div>
            <template v-if="isSearching">
              <h3>没有找到相关影片</h3>
              <p class="state-desc">当前城市正在热映的影片里没有匹配「{{ trimmedQuery }}」的结果</p>
              <el-button class="state-btn" @click="query = ''">清除搜索</el-button>
            </template>
            <template v-else>
              <h3>当前城市暂无正在热映影片</h3>
              <p class="state-desc">可以切换其他城市，或稍后刷新重试</p>
              <el-button type="primary" class="state-btn" @click="refresh">刷新</el-button>
            </template>
          </div>

          <div v-else class="movie-grid">
            <MovieCard
              v-for="m in filteredMovies"
              :key="m.id"
              :movie="m"
              :highlight="query"
              @click="openDetail"
            />
          </div>

          <div class="foot-note">数据来自豆瓣电影公开页面 · 仅供学习与面试演示 · 低频访问</div>
        </div>
      </main>
    </template>

    <main v-else class="app-main">
      <DetailView
        :summary="detail.summary"
        :movie="detail.movie"
        :loading="detail.loading"
        :error="detail.error"
        :warning="detail.warning"
        :source="detail.source"
        :updated-at="detail.updatedAt"
        @back="backHome"
        @retry="retryDetail"
        @open="openDouban"
      />
    </main>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import TopBar from './components/TopBar.vue';
import StatusBar from './components/StatusBar.vue';
import SkeletonGrid from './components/SkeletonGrid.vue';
import MovieCard from './components/MovieCard.vue';
import DetailView from './views/DetailView.vue';
import * as api from './api';
import { filterMovies } from './utils/filter';

const view = ref('home');
const cities = ref([]);
const cityUid = ref('');
const query = ref('');
const movies = ref([]);
const upcoming = ref([]);
const loading = ref(true);
const refreshing = ref(false);
const loadError = ref(null);
const scrollEl = ref(null);

const meta = reactive({
  total: 0,
  source: '',
  updatedAt: null,
  warning: null,
  error: null,
});

const detail = reactive({
  summary: null,
  movie: null,
  loading: false,
  error: null,
  warning: null,
  source: '',
  updatedAt: null,
});

let savedScrollTop = 0;

const trimmedQuery = computed(() => query.value.trim());
const isSearching = computed(() => trimmedQuery.value.length > 0);
const filteredMovies = computed(() => filterMovies(movies.value, query.value));

const statusMeta = computed(() => ({
  total: meta.total,
  upcomingCount: upcoming.value.length,
  source: meta.source,
  updatedAt: meta.updatedAt,
  warning: meta.warning,
}));

async function loadNowPlaying({ force = false, manual = false } = {}) {
  if (!cityUid.value) return;
  const hasData = movies.value.length > 0;
  if (!hasData) loading.value = true;
  if (manual) refreshing.value = true;
  loadError.value = null;
  if (!manual) meta.warning = null;

  try {
    const res = await api.getNowPlaying(cityUid.value, { force });
    movies.value = Array.isArray(res.movies) ? res.movies : [];
    upcoming.value = Array.isArray(res.upcoming) ? res.upcoming : [];
    meta.total = res.total ?? movies.value.length;
    meta.source = res.source || '';
    meta.updatedAt = res.updatedAt || null;
    meta.warning = res.warning || null;
    meta.error = res.error || null;
  } catch (err) {
    if (!movies.value.length) {
      loadError.value = err;
      meta.warning = null;
    } else {
      meta.warning = err.message || '加载失败，请稍后重试';
      meta.error = { code: err.code, message: err.message, retryable: err.retryable };
    }
  } finally {
    loading.value = false;
    refreshing.value = false;
  }
}

async function init() {
  try {
    const [cfg, cityRes] = await Promise.all([api.getConfig(), api.getCities()]);
    cities.value = Array.isArray(cityRes.cities) ? cityRes.cities : [];
    const last = cfg && cfg.lastCityUid;
    if (last && cities.value.some((c) => c.uid === last)) cityUid.value = last;
    else if (cities.value.some((c) => c.uid === 'beijing')) cityUid.value = 'beijing';
    else cityUid.value = cities.value[0]?.uid || 'beijing';
    await loadNowPlaying();
  } catch (err) {
    loading.value = false;
    loadError.value = err;
  }
}

async function onCityChange(uid) {
  if (!uid || uid === cityUid.value) return;
  cityUid.value = uid;
  api.setConfig('lastCityUid', uid).catch(() => {});
  query.value = '';
  movies.value = [];
  upcoming.value = [];
  meta.total = 0;
  meta.source = '';
  meta.updatedAt = null;
  meta.warning = null;
  meta.error = null;
  loadError.value = null;
  if (scrollEl.value) scrollEl.value.scrollTop = 0;
  loading.value = true;
  await nextTick();
  await loadNowPlaying();
}

function refresh() {
  if (view.value === 'detail') return retryDetail();
  return loadNowPlaying({ force: true, manual: true });
}

async function loadDetail(id, force) {
  detail.loading = true;
  detail.error = null;
  try {
    const res = await api.getMovieDetail(id, { force });
    detail.movie = res.movie || null;
    detail.source = res.source || '';
    detail.updatedAt = res.updatedAt || null;
    detail.warning = res.warning || null;
    detail.error = null;
  } catch (err) {
    detail.error = {
      code: err.code,
      message: err.message || '详情加载失败',
      retryable: err.retryable,
    };
  } finally {
    detail.loading = false;
  }
}

function openDetail(movie) {
  savedScrollTop = scrollEl.value ? scrollEl.value.scrollTop : 0;
  detail.summary = movie;
  detail.movie = null;
  detail.error = null;
  detail.warning = null;
  detail.source = '';
  detail.updatedAt = null;
  detail.loading = true;
  view.value = 'detail';
  loadDetail(movie.id, false);
}

function backHome() {
  view.value = 'home';
  nextTick(() => {
    if (scrollEl.value) scrollEl.value.scrollTop = savedScrollTop;
  });
}

function retryDetail() {
  if (detail.summary && detail.summary.id) loadDetail(detail.summary.id, true);
}

async function openDouban(url) {
  try {
    await api.openExternal(url);
  } catch (err) {
    ElMessage.error(err.message || '打开链接失败');
  }
}

onMounted(init);
</script>

<style scoped>
.home-content {
  padding-top: 20px;
  padding-bottom: 28px;
}
.search-summary {
  margin: -4px 0 14px;
  font-size: 13px;
  color: var(--text-2);
}
.search-summary b {
  color: var(--green-deep);
  font-size: 14px;
  padding: 0 2px;
}
.link-btn {
  margin-left: 8px;
  border: none;
  background: transparent;
  color: var(--green-deep);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  padding: 0;
}
.link-btn:hover {
  text-decoration: underline;
}
.state-box {
  margin: 36px auto 20px;
  max-width: 460px;
  background: var(--card);
  border-radius: 16px;
  padding: 40px 28px 34px;
  text-align: center;
  box-shadow: var(--shadow-sm);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}
.state-icon {
  width: 54px;
  height: 54px;
  border-radius: 50%;
  background: #fdecea;
  color: var(--danger);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 4px;
}
.state-icon.mild {
  background: var(--green-soft);
  color: var(--green-deep);
}
.state-icon svg {
  width: 28px;
  height: 28px;
  fill: currentColor;
}
.state-box h3 {
  margin: 0;
  font-size: 17px;
  color: var(--text);
}
.state-desc {
  margin: 0;
  font-size: 13px;
  color: var(--text-2);
  line-height: 1.6;
}
.state-code {
  margin: 0;
  font-size: 12px;
  color: var(--text-3);
}
.state-btn {
  margin-top: 12px;
  border-radius: 10px;
}
.foot-note {
  margin-top: 26px;
  text-align: center;
  font-size: 12px;
  color: #a4aaa3;
  letter-spacing: 0.2px;
}
</style>
