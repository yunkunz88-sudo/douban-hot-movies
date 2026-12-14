# 豆瓣热映 · DoubanHotMovies

一款本地运行的 Windows 桌面端小工具：打开即看豆瓣「正在热映」电影，支持切换城市、搜索当前城市电影、查看影片详情（简介、评分、演职员等）。

> 技术栈：Electron + Vue 3 + Element Plus + Vite｜打包：electron-builder（portable 单 exe + NSIS 安装包）
> 数据来源：豆瓣电影公开页面（低频访问，仅用于学习与面试演示）
> 可执行文件下载：[Releases · yunkunz88-sudo/douban-hot-movies](https://github.com/yunkunz88-sudo/douban-hot-movies/releases/latest)

![首页](docs/screenshots/01-home.jpg)

## 功能

- **正在热映列表**：启动后自动加载当前城市（默认北京）的「正在热映」影片卡片墙，展示海报、片名、评分、年份/地区/时长
- **城市切换**：内置 343 个豆瓣城市，可搜索过滤；切换后刷新列表并记住上次选择
- **搜索当前城市电影**：在已加载的当前城市影片中按片名、地区、年份、类型、导演、演员实时过滤，命中关键词高亮
- **影片详情**：大图海报、中文名/原名、评分与星级、评价人数、导演、主演、类型、制片国家/地区、语言、上映日期、片长、IMDb、简介（长文可展开/收起），可一键在豆瓣打开
- **稳定性设计**：串行限流 + 抖动、只对可重试错误指数退避重试、403 熔断、三级降级（实时 → 缓存 → 离线示例）、图片防盗链代理缓存、错误分类与文件日志、解析失败 HTML 快照
- **离线可演示**：断网且无缓存时自动展示 15 部离线示例影片（来自课程素材包，界面明确标注「离线示例」）

| 搜索当前城市 | 切换城市 |
|---|---|
| ![搜索](docs/screenshots/02-search.jpg) | ![城市切换](docs/screenshots/03-city.jpg) |

![详情页](docs/screenshots/04-detail.jpg)

## 技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| 桌面壳 | Electron 37 | 主进程负责全部网络、缓存、图片代理与文件能力 |
| 渲染层 | Vue 3（`<script setup>`）+ Element Plus + Vite 7 | 豆瓣绿清爽卡片风格，纯 JS（无 TS 编译链） |
| 解析 | cheerio | 解析豆瓣列表页 / 详情页 HTML |
| 打包 | electron-builder 26 | `portable` 单 exe + `nsis` 安装包 |
| 测试 | Node 内置 `node:test` | 61 项单测，基于真实页面存档 fixture |

全部为纯 JS 依赖，**无任何原生模块（native addon）**，Windows 上无需 VS Build Tools 即可打包。

## 架构

```
┌──────────────────── 渲染进程（Vue 3 + Element Plus）────────────────────┐
│ App.vue：首页 / 详情切换、城市、搜索、刷新、错误/空态/缓存提示            │
│ TopBar · StatusBar · MovieCard · SkeletonGrid · RatingStars · DetailView │
│ 仅通过 window.api.*（contextBridge 白名单）调用，无 Node 权限              │
└──────────────────────────────────▲──────────────────────────────────────┘
                                   │ IPC（统一返回 {ok,data} / {ok:false,error}）
┌──────────────────────────────────┴──────────────────────────────────────┐
│                            主进程（Node）                                 │
│ bootstrap.js  装配：路径 / 日志 / 缓存 / 服务 / 图片协议 / IPC            │
│ douban/client.js      HTTP 客户端：伪装头、超时、重试、熔断、挑战页识别     │
│ douban/challenge.js   PoW 挑战求解器（详情页主方案）                       │
│ douban/cookieJar.js   Cookie Jar（域名/路径/过期/持久化）                  │
│ douban/browserFetcher.js 隐藏 BrowserWindow 抓取（兜底方案）               │
│ douban/parser.js       cheerio 解析器（纯函数，可单测）                    │
│ douban/detail.js       详情抓取编排：PoW → 隐藏窗口 → 普通 HTTP            │
│ douban/service.js      业务编排 + 三级降级                                 │
│ cache/store.js         JSON 磁盘缓存（TTL、原子写、损坏自愈）              │
│ image/imageCache.js + protocol.js  dbimg:// 图片代理 + 磁盘 LRU + 占位图   │
│ util/limiter.js        串行请求队列（800ms + 抖动）、熔断器                 │
│ util/logger.js         文件日志滚动 + 解析失败 HTML 快照                    │
└──────────────────────────────────────────────────────────────────────────┘
```

## 数据源与反爬处理

### 1. 正在热映 / 城市列表 / 搜索

- 列表页：`https://movie.douban.com/cinema/nowplaying/{cityUid}/` 服务端直出 HTML
  - 每条 `<li class="list-item">` 带 `data-title`、`data-subject`、`data-score`、`data-star`、`data-release`、`data-duration`、`data-region`、`data-director`、`data-actors`、`data-category`、`data-votecount` 等属性
  - 按 `data-category` 区分正在热映（`nowplaying`）与即将上映（`upcoming`）
  - 页面暂无评分的影片 `data-score="0"`，统一归一化为 `null`，界面显示「暂无评分」
  - 实测北京页解析出 75 部正在热映 + 10 部即将上映
- 城市列表从同一页面的 `a.city-item` 解析：页面 371 个节点（热门区块与全量区块有重复），按 uid 去重后 343 个城市
- **搜索当前城市**：对当前城市已加载的影片列表做本地过滤（零额外请求、不触发反爬）；标题命中关键词用安全文本分段高亮（不使用 `v-html`）
- 为什么不用旧接口：`/j/subject_collection/movie_showing/items` 已 404；移动端 rexxar API 需要 App 签名（`invalid_request_997`）

### 2. 详情页反爬：SHA-512 工作量证明（PoW）求解

直接请求 `https://movie.douban.com/subject/{id}/` 会被 302 到 `https://sec.douban.com/c?r=...` 的校验页：

1. 校验页表单包含 `tok`、`cha`、`red` 隐藏域，内联脚本要求找出 `nonce`，使 `sha512(cha + nonce)` 以 `difficulty`（默认 4）个 `0` 开头
2. 把 `{tok, cha, sol: nonce, red}` 作为表单 **POST 到校验页同源 `/c`**（即 `https://sec.douban.com/c`）
3. 服务端种下 `dbsawcv1`、`ll` 等 Cookie 并 302 回详情页，随后即可拿到含简介的完整 HTML

实现：`src/main/douban/challenge.js` 用 Node `crypto` 计算 nonce 并手工跟随重定向；`cookieJar.js` 维护并持久化 Cookie（`userData/data/cookies.json`）。实测首次约 1.2 秒拿到详情正文。

**降级链路**：

1. PoW 纯 HTTP（主方案）
2. 隐藏 `BrowserWindow`（`browserFetcher.js`）：让页面自身 JS 完成挑战并共享持久化分区 Cookie，PoW 失败时兜底
3. `/j/subject_abstract?subject_id={id}` 摘要接口：返回评分/导演/主演/类型/地区/时长/短评（无简介），界面提示「简介暂时无法获取」并允许重试
4. 过期缓存 → 离线示例数据

### 3. 海报图片防盗链

豆瓣图片域名 `img*.doubanio.com` 有防盗链。渲染层不直连外网，统一使用 `dbimg://img?url=...`：

- 主进程自定义协议代理请求，携带 `Referer: https://movie.douban.com/`
- 校验仅允许 `*.doubanio.com`（防 SSRF）、响应 `content-type` 为图片、单图 ≤ 5MB
- 内存 LRU + 磁盘 200MB LRU 缓存；失败统一返回 `no_image.png` 占位图

## 反爬与异常处理

| 措施 | 设计 |
|---|---|
| 请求头 | Chrome UA、`Referer`、`Accept-Language`、按 HTML/JSON 设置 `Accept` |
| 限流 | 页面请求串行队列，相邻请求间隔 ≥ 800ms + 0~400ms 随机抖动；图片并发 4 |
| 超时 | 普通请求 10 秒；PoW 挑战请求 15 秒；隐藏窗口 15 秒 |
| 重试 | 仅网络错误 / 超时 / 5xx / 429 重试，最多 2 次，退避 1s → 2s；4xx、解析失败、挑战失败不重试 |
| 熔断 | 连续 3 次失败或 403/418 立即熔断 60 秒，期间请求直接返回 `RATE_LIMITED` |
| 错误分类 | `NETWORK_OFFLINE / TIMEOUT / RATE_LIMITED / CHALLENGE_REQUIRED / PARSE_CHANGED / NOT_FOUND / UPSTREAM_ERROR / INVALID_ARGUMENT` |
| 三级降级 | 实时 → 磁盘缓存（标注「缓存数据」与更新时间）→ 离线示例（明确标注「离线示例」） |
| 缓存 | 城市 7 天；热映列表 10 分钟；影片详情 24 小时；缓存原子写（tmp → rename），损坏文件自动删除重建 |
| 图片 | 防盗链代理 + 内存/磁盘缓存 + 占位图 |
| 日志 | `userData/data/logs/app.log`（2MB 滚动），记录请求失败/重试/熔断/解析失败；Cookie/Token 自动脱敏；解析失败保存 HTML 快照最多 5 份 |
| 合规 | 仅访问公开页面、低频、不登录、不批量抓取、不绕过验证码 |

界面具备五种状态：加载骨架屏 / 正常列表 / 空态 / 错误页（可重试）/ 缓存或离线提示横幅；任何异常不白屏、不崩溃。

## 本地运行

环境要求：Windows 10/11、Node.js ≥ 20（实测 Node 24）、npm。

```powershell
# 如本机 npm 缓存配置异常，可临时指定缓存目录
$env:npm_config_cache='C:\Users\ASUS\AppData\Local\npm-cache'

npm install
npm run dev          # 开发模式：Vite (5173) + Electron
```

其他命令：

```powershell
npm test             # 运行 61 项单元测试
node scripts/probe.js all        # 命令行验证数据层（真实网络，低频）
npm run screenshot   # 实机端到端截图并验证（输出 docs/screenshots/）
node scripts/probe.js offline    # 查看离线示例数据
```

## 打包

```powershell
# 国内网络建议使用镜像
$env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR='https://npmmirror.com/mirrors/electron-builder-binaries/'

npm run build:win
```

产物（`dist/`）：

- `DoubanHotMovies-1.0.0-portable.exe`：免安装单文件，双击即用
- `DoubanHotMovies-1.0.0-setup.exe`：NSIS 安装包（可选安装目录、桌面与开始菜单快捷方式）

> 说明：可执行文件未做代码签名，首次运行可能被 Windows SmartScreen 拦截，点击「更多信息 → 仍要运行」即可。

## 目录结构

```
douban-hot-movies/
├─ src/
│  ├─ main/                     # Electron 主进程
│  │  ├─ index.js / window.js / bootstrap.js
│  │  ├─ douban/                # endpoints / parser / client / challenge / cookieJar / detail / browserFetcher / service / offlineAdapter
│  │  ├─ cache/store.js         # JSON 磁盘缓存
│  │  ├─ image/                 # imageCache.js、protocol.js（dbimg://）
│  │  ├─ store/config.js        # 用户配置（上次城市）
│  │  └─ util/                  # constants / errors / limiter / logger
│  ├─ preload/index.js          # contextBridge 白名单 API
│  └─ renderer/                 # Vue 3 渲染层（vite.config.mjs、src/App.vue 等）
├─ resources/                   # icon.ico、icon.png、no_image.png、offline-movies.json
├─ tests/                       # 单元测试 + fixtures/ 真实页面存档
├─ scripts/                     # dev.js、probe.js、screenshot.js、fetch-detail-electron.js
├─ docs/screenshots/            # 界面截图
├─ electron-builder.yml
└─ package.json
```

## 设计取舍

- **为什么选 Electron**：能够直接复用 Vue 3 + Element Plus 的界面能力，把复杂度集中在主进程数据层（请求/解析/缓存/降级/图片代理）；electron-builder 一条命令产出单文件 exe，交付稳定。代价是包体较大（~100MB）。
- **对比方案**：Tauri 体积最小（~10MB），但需要 Rust + MSVC 构建环境；Python + PySide6 无需前端框架，但海报卡片墙、骨架屏、详情排版需要手写大量 QSS/自定义控件；JavaFX / C# WPF 界面开发与单文件打包成本更高。
- **为什么用纯 HTTP PoW 而不是浏览器自动化**：求解只需几十毫秒，配合 Cookie 持久化后多数请求可直接返回；隐藏 BrowserWindow 作为兜底保留，兼顾成功率与速度。
- **安全**：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、CSP 限制脚本源、图片仅允许代理 `dbimg:`、`openExternal` 仅允许打开豆瓣域名。

## 已知限制

- 数据来自豆瓣公开页面的 HTML 解析，属于非官方接口；豆瓣改版可能导致解析失败（已提供解析器单测 fixture、`PARSE_CHANGED` 错误码与失败 HTML 快照便于定位）
- 未登录豆瓣账号；若豆瓣要求登录或验证码，会提示稍后重试，不做绕过
- 搜索范围限定在当前城市「正在热映」列表内（符合「搜索当前城市的电影」需求）
- 摘要接口兜底时不包含简介，界面会以提示横幅说明
- 离线示例数据为课程素材中的 15 部旧豆瓣 v2 格式影片，仅断网且无缓存时展示，并在界面标注「离线示例」

## 免责声明

本项目仅用于个人学习与面试演示，数据版权归豆瓣所有。程序仅低频访问公开页面，不批量抓取、不绕过验证码、不存储用户信息。请勿用于商业用途。
