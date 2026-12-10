# 自定义字体渲染 · 可行性判定与增量架构设计

> 项目：`year-calendar`（每日自动渲染壁纸）
> 文档类型：架构评审 / 增量设计（**不含实现代码**，仅给出 5–15 行示意片段）
> 状态：待评审 → 可直接交给工程师编码
> 结论一句话：**能做。** 关键前提是「字体必须加载完成后才能落笔」，否则 canvas 会静默回退到系统字体（已实测复现）。

---

## 0. TL;DR 摘要

| 维度 | 结论 |
|---|---|
| 可行性 | ✅ 可做。canvas 2D 的 `ctx.font` 支持 `@font-face` 注册的自定义字体族 |
| 最大坑 | ⚠️ 字体未加载完成时 `ctx.font` **静默回退**，不报错、不抛异常（实测：宽度 71.09 → 90.66） |
| 推荐方案 | **方案 A（原位 `@font-face` + 相对路径 + 运行时注入）为主，方案 B（Node → base64 注入）为兜底** |
| 意外发现 | ✅ `file://` 页面加载相对路径字体 **实测可用**（与坊间传言相反）；❌ 但 `fetch()` 读取本地文件 **被 CORS 拦截** |
| 核心改造 | `index.html` 绘制改为 async：`注入 @font-face` → `await document.fonts.load()` → 落笔 → `toDataURL` |
| 改动面 | 8 个文件（3 新增 / 5 修改），新增约 150 行，删除约 10 行 |
| 工作量 | 约 **1.5 人日**（含测试与 CI 验证） |
| 最大风险 | 中文全量字体 10–20MB 进 git；emoji 国旗在 Linux CI 上的彩色表现 |

---

## 1. 可行性判定

### 1.1 结论

**能做。** 需求「用户自己上传一个字体，壁纸里所有文字都用它渲染」在当前架构下**完全可实现**，无需改动 canvas 渲染模型本身。

现有渲染管线只有 **2 个文件** 真正绘制文字（全仓 `fillText` / `strokeText` / `measureText` 仅出现于 `theme-renderers.js` 与 `calendar-renderer.js`），共约 5 类文本：

| # | 文本 | 位置 | 字号 | 当前字体来源 |
|---|---|---|---|---|
| 1 | 主题元信息行（含 emoji 国旗 + 国家名 + `·`） | `theme-renderers.js` `drawThemeCaption` → `drawFittedText` | 18 → 14 | `theme-palettes.js` `FONT_STACK` |
| 2 | 主题主标题（中/英） | 同上 | 40/36 → 25 | 同上 |
| 3 | 主题描述（中/英长句） | 同上 | 23 → 17 | 同上 |
| 4 | 月份名 `Jan`–`Dec` | `calendar-renderer.js` `drawYearCalendar` | 32 | `YEAR_CALENDAR_RENDER_STYLE.fontStack` |
| 5 | 年度进度标签 `56% · 159d left` + 发薪日 `¥` | `calendar-renderer.js` `drawYearProgress` / `drawPaydayGlyph` | 56 / 14 | 同上 |

> `motif-renderers.js` / `ornament-renderers.js` / `theme-engine.js` 不绘制任何文字 —— 因此「画面内所有文字」的上表即全集。改造面因此非常收敛。

### 1.2 技术前提（必须同时满足）

1. **字体必须在 `ctx.font` 赋值之前完成加载。**
   `ctx.font = \`${size}px ${stack}\`` 只是声明「我要用这个字体栈」，浏览器在**字体尚未就绪**时会用回退字体渲染，且**不抛错、不打警告**。这是本需求最大的坑。
   → 必须 `await document.fonts.load(...)` 后再落笔。

2. **`measureText` 与 `fillText` 用的是同一套字体。**
   `drawFittedText` 的自适应缩字逻辑依赖 `measureText` 的宽度。若测量发生在字体加载前，会拿到回退字体的度量，导致 **排版宽度与最终渲染不一致**（文字溢出/缩得过多）。
   → 同一个 `await` 同时解决「渲染」与「排版」两个问题。

3. **字体栈必须保留回退尾巴。**
   自定义字体几乎不可能覆盖全部字形（CJK 汉字、`¥`、`·`、emoji 国旗）。CSS 字体栈是**逐字回退**的：缺哪个字就用栈中下一个能提供该字形的字体。
   → 栈尾必须保留 `Noto Sans CJK SC` + 系统兜底。

4. **字体加载失败必须降级而不是报错。**
   字体文件缺失/损坏时 `document.fonts.load()` 会以 `NetworkError` **reject**（实测）。必须 `try/catch`，失败时用默认字体栈继续出图。

### 1.3 关键技术事实（实测，非推测）

在**本项目实际使用的 Chrome**（本机 Google Chrome；CI 为 Chrome for Testing 149，同引擎）上，用真实字体文件跑了 4 轮探针，结论如下：

| # | 事实 | 实测数据 | 影响 |
|---|---|---|---|
| F1 | **`file://` 页面用相对路径 `url()` 加载 `@font-face` 字体 —— 成功** | `document.fonts.load()` 返回 1 个 face；`document.fonts.check()` = `true`；`measureText` 宽度 215.09 → **261.38**（确实换了字体） | **方案 A 可行**（与「file:// 一律拦截字体」的通行说法相反） |
| F2 | **`file://` 页面 `fetch()` 本地文件 —— 被 CORS 拦截** | `Access to fetch at 'file:///…' from origin 'null' has been blocked by CORS policy` | 页面内**不能**用 `fetch` 读字体字节 → 方案 B 必须由 **Node 侧**读文件 |
| F3 | **加载后 `addStyleTag` / 注入 `<style>` 注入相对路径 —— 成功** | 注入后 `load()` 返回 1 face，宽度 90.66 = 自定义字体 | 方案 C 作为 A 的实现手段可用 |
| F4 | **base64 data URI —— 成功** | `load()` 返回 1 face，宽度 90.66 | 方案 B 可行 |
| F5 | **23MB 中文 TTF 经 `file://` 相对路径加载 —— 仅 66ms** | `load()` 耗时 66ms，宽度与默认字体不同（122.69 vs 120.00） | **大字体不是性能问题**，base64 方案无性能优势 |
| F6 | **不 await 就测量 —— 静默回退** | await 前 `measureText("Hello")` = **71.09**（= 系统默认），await 后 = **90.66**（= Arial Black） | **核心坑，已量化** |
| F7 | **字体文件缺失 —— `load()` reject `NetworkError`；`check()` 返回 `false`** | `NetworkError: A network error occurred.` / `check()` = `false` | 降级逻辑可依赖 `catch` + `check()` |
| F8 | **`check()` 对「完全未定义的字体族」返回 `true`** | `check('16px "TotallyUnknownFamily"')` = `true` | ⚠️ **`check()` 不能单独用来判断「自定义字体是否生效」**，必须配合 `load()` 的返回值 |
| F9 | **逐字回退完全生效** | `32px "Arial"` 渲染「十二月」与真实 CJK 字体相差 473 像素；`32px "Arial", "Arial Unicode MS"` 与真实 CJK 字体**像素级完全一致**（差 0） | 栈尾保留 CJK 字体 → 自定义字体缺字自动兜底，**不会出豆腐块** |
| F10 | **彩色 emoji 在自定义字体排在栈首时仍然彩色** | 自定义栈首 vs 无自定义：着色像素 393 vs 393，完全一致 | emoji 国旗不必特殊处理（但见 §5.4 的 CI 差异风险） |
| F11 | **`.ttc` 字体集合 Chrome 能加载**（`load()` 返回 1 face） | 但字形行为不可控 | 不建议支持 `.ttc`；推荐 `woff2`/`ttf`/`otf` |
| F12 | 路径含空格（`Personal Develop`）不影响字体加载 | 正常加载成功 | 本项目路径无需特殊处理 |

> 探针脚本位于 `tmp/font-probe/`（`probe.mjs` / `probe2.mjs` / `probe3.mjs` / `probe4.mjs`，**`tmp/` 已被 `.gitignore` 忽略，故不入库**；如需长期保留，可移到 `scripts/font-probe/` 并纳入版本管理）。可复跑：`node tmp/font-probe/probe.mjs`（需本机已装 Chrome，`render.js` 的 `INSTALLED_BROWSERS` 回退逻辑同款）。
>
> 另有一套独立复现的探针在 `tmp/fonttest/`：字体加载机制（`probe.mjs`）、canvas 未就绪落笔的静默回退（`probe2.mjs`）、回退字体的像素级比对（`probe3.mjs`）、字体文件缺失时的降级行为（`probe4.mjs`），以及**端到端验证**（`e2e.mjs`）——用 Puppeteer 请求拦截把自定义字体注入真实渲染管线，零改动地渲染出对比图，产物在 `tmp/fonttest/out/`。

---

## 2. 字体加载机制选型

### 2.1 方案对比

| 方案 | 机制 | `file://` 下可用 | 本地/CI 一致性 | 实现复杂度 | 体积/内存开销 | 结论 |
|---|---|---|---|---|---|---|
| **A. 相对路径 `@font-face`** | 页面内 `style.textContent = '@font-face{…src:url("fonts/x.ttf")…}'`，相对文档基址解析 | ✅ **实测可用**（F1/F3） | ✅ 高：同一份文件、同一条相对路径 | **低**：~15 行 | 最低：浏览器直接流式读文件 | ✅ **推荐为主方案** |
| **B. Node → base64 data URI** | Node 读文件 → base64 → 注入 `@font-face` | ✅ 可用（F4），**不依赖 `file://` 策略** | ✅ 高 | 中：~25 行 + IPC 传输 | **高**：20MB 字体 → 27MB base64，每次导航重复传输 | ⭕ **推荐为兜底** |
| **C. Puppeteer 注入** | `page.addStyleTag` / `evaluateOnNewDocument` | ✅ 取决于注入内容 | ✅ 高 | 中 | 取决于内容 | 🔧 **不是独立方案**，而是 A / B 的投递手段 |
| **D. 系统字体安装** | `apt-get install` / 拷贝到 `/usr/share/fonts` + `fc-cache` | — 需 root / 改全局状态 | ⚠️ **中**：本地 macOS 与 CI 字体集合不同（macOS 无 `fonts-noto-cjk` 包） | 低（CI）/ 高（本地 UX） | 最低 | ❌ **不作为渲染主路径**，但 CI 现有的 `fonts-noto-cjk` **必须保留**（兜底字体来源） |

### 2.2 推荐方案

> **主方案 A（运行时注入 `@font-face` + 相对路径） ＋ 兜底 B（Node base64 注入） ＋ 保留 D 的 CI 部分（`fonts-noto-cjk` 作为回退字体）**

**为什么选 A：**

1. **实测通过（F1）**：本项目实际使用的 Chrome 在 `file://` 下能正常加载相对路径字体，**不需要** `--allow-file-access-from-files`，**不需要**起本地 http 服务（起服务会改变 `render.js` 的 URL 构造与 CI 行为，风险远大于收益）。
2. **零 Node 耦合**：`index.html` 自己就能完成「注入 → 等待 → 落笔」，本地双击打开 HTML、CI 跑 `render.js`、将来做网页版，走的是同一段代码路径 → **三条路径行为一致**。
3. **无体积放大**：base64 会把 20MB 变成 27MB 并在每次页面导航时重复跨进程传输（一次 CI 跑 8 天 × 若干候选图），而相对路径由 Chrome 直接流式读取（F5 实测 23MB 仅 66ms）。
4. **无 `fetch` 依赖**：避开 F2 的 CORS 陷阱。
5. **配置单一真值源**：字体路径写在 `data/font-config.js` 里，页面按配置生成 `@font-face`，**不需要额外的 CSS 文件**，不会出现「CSS 里的路径和配置里的路径不一致」。

**为什么还要留 B 作为兜底：**

F1 是「当前 Chrome 版本」的行为，不是规范承诺（MDN 明确说明 `file://` 是 opaque origin，字体的 CORS 行为属于实现细节）。若未来 Chrome / CI 镜像调整策略导致相对路径字体加载失败，Node 侧可以在注入前用 `fs.existsSync` 预检，并切换为 base64 注入（协议无关，100% 可用）。
**触发方式**：页面在 `document.fonts.load()` reject 时把 `font.status = "fallback"` 写进 `__YEAR_CALENDAR_RENDER_INFO`；`render.js` 读到该状态后，**用 base64 方式重渲染一次**（正常路径几乎不会触发）。

**为什么 D 只能当兜底、不能当主路径：**

- 用户诉求是「我放一个字体文件进项目就能用」。走 D 需要把字体装进 `~/Library/Fonts`（macOS）或 `/usr/share/fonts`（Linux）+ `fc-cache`，改变了用户机器的全局状态，且**字体族名**必须与系统字体不冲突，UX 差。
- 更严重的是**本地/CI 不一致**：CI 的 `fonts-noto-cjk` 在 macOS 上不存在（macOS 走 `-apple-system` → PingFang），同一天本地和 CI 产出的壁纸字形不同。D 作为主路径会放大这个差异；A/B 则保证**两边像素级一致**。
- 但 D 提供的 `Noto Sans CJK SC` 是**自定义字体缺字时的兜底字形来源**（F9），所以 CI 的 `fonts-noto-cjk` **必须保留**。

### 2.3 字体格式与体积

| 格式 | 建议 | 说明 |
|---|---|---|
| **`.woff2`** | ⭐ 首选 | 体积最小（约为 TTF 的 30–50%），Chrome/Firefox/Safari 全支持，`@font-face` 官方推荐 |
| `.ttf` / `.otf` | ✅ 接受 | 兼容性最好、体积最大；很多用户手里的字体就是这个格式 |
| `.ttc` / `.otc` | ❌ 不支持 | 字体集合（多字体打包），浏览器只取第一个字面，行为不可控（实测可加载但不可依赖）→ **在配置里显式拒绝并报错** |
| `.eot` / `.svg` | ❌ 不支持 | 遗留格式 |

**是否需要 subset：**

| 方案 | 体积 | 缺字风险 | 建议 |
|---|---|---|---|
| 全量 woff2（如 Noto Sans SC Regular 全量） | **~4–8MB** | 无 | ✅ **MVP 首选**：一次提交，后续零维护 |
| 全量 TTF/OTF | 10–20MB | 无 | 可接受但仓库膨胀明显 |
| Subset（`pyftsubset`）到项目实际用到的字符集 | **~200KB–1.5MB** | ⚠️ 未来新增文案可能缺字 → 豆腐块 | ⭕ P2 优化：需固化「字符集来源 = 仓库内 `data/holiday-content.js` + `data/holiday-intros.js` + `theme-palettes.js` + ASCII + 常用标点 + GB2312 一级字库」，并写一个 `npm run font:subset` 脚本 |
| Git LFS | 0（仓库内） | 无 | ❌ 复杂度收益比不划算（个人项目，CI 需额外配置 LFS 拉取） |

**推荐路径**：MVP 阶段直接提交**全量 woff2（≤8MB）**；若体积不可接受，再按 §2.3 的 subset 方案收敛，并把「字符集来源」固化成脚本，避免手工维护。

**取舍结论**：字体文件**必须入库**（CI 靠它出图），不能只放本地。推荐 `fonts/` 目录 + 提交 woff2；把「未 subset 的原始字体」放进 `fonts/source/` 并 **gitignore**。

---

## 3. 绘制时序改造

### 3.1 现状（问题所在）

`index.html` 当前是 **同步绘制 + `setTimeout(300)` 导出**：

```
L79   drawDailyThemeBackground(...)     ← 文字在此刻已用「当时的字体」画完
L82   YearCalendarRenderer.drawYearCalendar(...)
L85   YearCalendarRenderer.drawYearProgress(...)
L88   drawThemeCaption(...)
L91   setTimeout(() => {                  ← 这个 300ms 只影响「导出」，不影响「绘制」
L92     const imgURL = canvas.toDataURL("image/png");
L93     document.body.innerHTML = `<img src="${imgURL}" …>`;
L94   }, 300);
```

**关键事实**：即使现在加上 `@font-face`，文字**依然会用系统字体**——因为 L79–L88 在字体加载完成前就已经执行完了；那个 `setTimeout(300)` 只是让导出晚一点，救不了绘制。

### 3.2 目标时序

```
[Node]  读配置 → 预检字体文件 → (可选) base64 兜底注入
   ↓
[Page]  解析 data/font-config.js → 解析 font-stack.js
   ↓
[Page]  ★ 注入 @font-face（相对路径 url）
   ↓
[Page]  ★ await document.fonts.load(family, sample)   ← 关键闸门
   ↓        （reject / check 失败 → 记 status="fallback"，用默认栈继续）
   ↓
[Page]  绘制背景 / 日历 / 进度条 / 主题文案      ← 此时 ctx.font 一定是自定义字体
   ↓
[Page]  canvas.toDataURL("image/png") → 替换 body 为 <img>
   ↓
[Node]  waitForSelector("img") → 取 dataURL → 写 PNG
```

### 3.3 具体改造点

**① `index.html` 头部引入配置与解析器**（在 `theme-palettes.js` 之前，约 L14/L15 之间）

```html
<script src="data/font-config.js"></script>   <!-- 用户配置：enabled / family / file -->
<script src="font-stack.js"></script>          <!-- 解析器：产出 globalThis.YearCalendarFonts -->
<script src="theme-palettes.js"></script>
```

> 顺序很重要：解析器必须在 `theme-palettes.js` / `calendar-renderer.js` 之前执行，否则二者拿不到 `globalThis.YearCalendarFonts`。

**② 注入 `@font-face`（新增小函数）**

```js
function installCustomFontFace() {
  const cfg = globalThis.YearCalendarFontConfig;
  if (!cfg?.enabled) return null;
  const format = FONT_FORMAT_BY_EXT[extname(cfg.file)] || "truetype";
  const style = document.createElement("style");
  style.textContent =
    `@font-face{font-family:"${cfg.family}";src:url("${cfg.file}") format("${format}");font-display:block;}`;
  (document.head || document.documentElement).appendChild(style);
  return cfg.family;
}
```

> `url("fonts/MyFont.ttf")` 是**相对文档基址**解析 → `file:///…/year-calendar/fonts/MyFont.ttf`。实测（F1/F3）可行，路径含空格也无所谓。

**③ 等待字体就绪（新增闸门）**

```js
async function ensureFontsReady() {
  const fonts = globalThis.YearCalendarFonts;
  if (!fonts?.enabled) return { status: "disabled" };
  const spec = `16px "${fonts.family}"`;
  const sample = "0123456789 ·¥ January 十二月";
  try {
    await Promise.race([
      document.fonts.load(spec, sample),
      new Promise((_, reject) => setTimeout(() => reject(new Error("font load timeout")), 3000))
    ]);
    await document.fonts.ready;
    return { status: document.fonts.check(spec, sample) ? "custom" : "fallback" };
  } catch (error) {
    console.warn("[fonts] custom font unavailable, using fallback stack:", error);
    return { status: "fallback", reason: String(error?.message || error) };
  }
}
```

**④ 绘制改为 async，`toDataURL` 放在最后**

```js
async function renderWallpaper() {
  const font = await ensureFontsReady();
  drawDailyThemeBackground(ctx, dailyTheme, WIDTH, HEIGHT);
  YearCalendarRenderer.drawYearCalendar(ctx, calendarModel);
  YearCalendarRenderer.drawYearProgress(ctx, calendarModel);
  drawThemeCaption(ctx, dailyTheme, WIDTH / 2, calendarModel.progress.barY + 116);
  window.__YEAR_CALENDAR_RENDER_INFO.font = { ...font, ...(globalThis.YearCalendarFontConfig || {}) };
  const imgURL = canvas.toDataURL("image/png");
  document.body.innerHTML = `<img src="${imgURL}" style="width:100%;display:block;">`;
}
renderWallpaper();
```

> 原来的 `setTimeout(..., 300)` 可以**删除**：它原本并未保证字体就绪（绘制早已完成），现在由 `await document.fonts.load()` 精确替代。若想保守，保留一个 `setTimeout(..., 0)` 亦可。

### 3.4 对 `render.js` 现有等待逻辑的兼容性

| 现有机制 | 是否受影响 | 说明 |
|---|---|---|
| `page.goto(url, { waitUntil: "load", timeout: 30000 })` | ✅ 不受影响 | `load` 事件不依赖字体就绪；字体加载不会把 `load` 事件卡住 |
| `page.waitForSelector("img", { timeout: 15000 })` | ✅ **天然兼容** | `<img>` 只在 async 绘制完成后才出现 → 「等 `<img>`」= 「等绘制完成」。只是出现时间比原来晚 ~100ms（F5 实测字体加载 66ms） |
| `page.waitForFunction(img.complete && naturalWidth > 0)` | ✅ 不受影响 | 逻辑同上 |
| `page.$eval("img", …)` 取 PNG | ✅ 不受影响 | `toDataURL` 仍在 `<img>` 之前完成 |
| 超时上限 15s | ✅ 充裕 | 字体加载 66ms；`ensureFontsReady` 另有 3s 自保超时；总耗时增量 < 0.2s × 8 天 |
| `assertRenderInfo` | ⚠️ 需扩展 | 建议在 `__YEAR_CALENDAR_RENDER_INFO` 增加 `font` 字段并在摘要里透出（不破坏现有断言） |
| `renderDiscardedCandidates` 多次导航 | ✅ 不受影响 | 同一 page 反复导航，Chrome 会复用已缓存的字体文件，第二次起更快 |

**兼容性结论：改造不需要修改 `render.js` 的等待逻辑**，这是本设计能保持低风险的关键。

### 3.5 降级策略（三级）

| 级别 | 触发条件 | 行为 | 对用户可见的结果 |
|---|---|---|---|
| L0 正常 | 字体加载成功 | 用 `"YearCalendarCustom", <回退栈>` 绘制 | ✅ 全部文字为自定义字体 |
| L1 降级 | `load()` reject（文件缺失/损坏）或 `check()` 为 false | **继续用同一个栈**绘制（自定义族未注册 → 浏览器逐字回退到栈尾），出图正常 | ⚠️ 壁纸正常但用默认字体；`font.status="fallback"`，日志与 `render-summary.json` 可见 |
| L2 兜底重试 | Node 侧读到 `font.status="fallback"` | 用 **base64 data URI** 重新注入并重渲染该日期一次 | ✅ 恢复自定义字体；仍失败则维持 L1 |

> **绝不允许**因为字体问题导致出图失败 —— 壁纸是每日自动产出物，宁可字形退化也不能断更。

---

## 4. 统一的字体配置入口设计

### 4.1 目录与文件

```
year-calendar/
├── data/
│   └── font-config.js        ★ 用户唯一需要编辑的文件
├── fonts/
│   ├── README.md             放置规范 / 格式要求 / 授权提醒
│   ├── MyFont.woff2          ★ 用户把自己的字体放这里
│   └── source/               （可选）未 subset 的原始字体，已 gitignore
├── font-stack.js             ★ 解析器：config → globalThis.YearCalendarFonts
├── index.html                ← 注入 @font-face + await 字体 + async 绘制
├── theme-palettes.js         ← FONT_STACK 改为读解析结果
└── calendar-renderer.js      ← fontStack 改为读解析结果
```

### 4.2 配置文件 `data/font-config.js`

沿用仓库既有模式（与 `data/holiday-cache.js` 同构：**classic script + `globalThis` 赋值**，浏览器 `<script src>` 引入，Node 侧 `await import()` 引入）：

```js
// 用户自定义字体配置。改这一个文件即可切换字体。
globalThis.YearCalendarFontConfig = {
  enabled: true,                    // 总开关；设为 false 即完全回退到系统字体
  family: "YearCalendarCustom",     // @font-face 的族名（自定义别名，与字体内部族名无关，避免与系统字体冲突）
  file: "fonts/MyFont.woff2",       // 相对仓库根目录；页面按文档基址解析
  format: "woff2",                  // woff2 | truetype | opentype（也可留空由扩展名推断）
  fallbackStack: null,              // 覆盖默认回退栈；null = 用内置默认
  calendarStack: null               // 覆盖日历区回退栈；null = 用内置默认
};
```

**为什么用 JS 文件而不是 JSON：**
`file://` 下 `fetch("data/font-config.json")` 会被 CORS 拦截（F2 实测），JSON 无法被页面同步读取。仓库既有的 `data/*.js` 全是 classic script，正是为此。

**为什么 family 用固定别名而不是字体内部族名：**
字体文件内部的族名（`fontTools` 里的 name table）可能与系统字体冲突或被用户改过。用固定别名 `YearCalendarCustom` → ① 与系统字体零冲突；② `ctx.font` 里的名字与字体文件内容解耦；③ 用户换字体时**不用改任何 JS/CSS**，只改 `file`。

### 4.3 解析器 `font-stack.js`

**核心约束：`theme-palettes.js` 与 `calendar-renderer.js` 现在是纯浏览器全局脚本（非 ES module），且 `calendar-renderer.js` 会被 Node 单测用 `vm.runInContext` 单独加载**（`test/calendar-layout.test.js` 只注入 `calendar-rules.js` / `calendar-layout.js` / `calendar-renderer.js` 三个文件）。因此解析结果必须做到「**有就用，没有也能跑**」。

```js
// font-stack.js —— classic script；浏览器与 Node（await import）皆可加载
const FONT_FALLBACK_TAIL =
  "\"Noto Sans CJK SC\", \"Noto Sans SC\", \"Noto Sans\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", Helvetica, Arial, sans-serif";
const CALENDAR_FALLBACK_TAIL =
  "-apple-system, BlinkMacSystemFont, \"Segoe UI\", Helvetica, Arial, sans-serif";

function resolveCalendarFonts(config) {
  const enabled = Boolean(config?.enabled && config?.family && config?.file);
  const family = enabled ? config.family : null;
  const themeTail = config?.fallbackStack || FONT_FALLBACK_TAIL;
  const calendarTail = config?.calendarStack || CALENDAR_FALLBACK_TAIL;
  return {
    enabled, family,
    themeStack:    enabled ? `"${family}", ${themeTail}`    : themeTail,
    calendarStack: enabled ? `"${family}", ${calendarTail}` : calendarTail,
    file: config?.file || null
  };
}
globalThis.YearCalendarFonts = resolveCalendarFonts(globalThis.YearCalendarFontConfig);
```

**消费方（关键：双轨取值，绝不破坏现有 Node 测试）**

```js
// theme-palettes.js（替换原 L9）
const FONT_STACK =
  globalThis.YearCalendarFonts?.themeStack
  || "\"Noto Sans CJK SC\", \"Noto Sans SC\", \"Noto Sans\", -apple-system, BlinkMacSystemFont, \"Segoe UI\", Helvetica, Arial, sans-serif";
```

```js
// calendar-renderer.js（替换原 L10）
fontStack: globalThis.YearCalendarFonts?.calendarStack || "-apple-system"
```

**为什么这样写就不会破坏现有测试：**

| 场景 | `globalThis.YearCalendarFonts` | 取值 | 结果 |
|---|---|---|---|
| 浏览器（`index.html` 已按序引入解析器） | 已定义 | 统一解析结果 | ✅ 主题区与日历区用**同一个自定义族** + 各自的回退尾巴 |
| `test/calendar-layout.test.js`（`vm` 单独加载 `calendar-renderer.js`） | `undefined` | `"-apple-system"` | ✅ 与今天**完全一致**，现有断言全绿 |
| `test/holiday-fallback.test.js`（`vm` 加载 `theme-palettes.js` 等） | `undefined` | 原 `FONT_STACK` 字面量 | ✅ 与今天完全一致 |
| `test/theme-renderers.test.js`（`vm` 单独加载 `theme-renderers.js`） | `undefined` | 不涉及 | ✅ 不受影响 |

> ⚠️ 补充一个易踩的坑：`theme-palettes.js` 里的 `const FONT_STACK` 是 **global lexical binding**，**不是** `globalThis.FONT_STACK` 属性；`vm` 上下文里两者不可互换。所以消费方之间**不要**靠 `globalThis.FONT_STACK` 互相取值，统一走 `globalThis.YearCalendarFonts`。

### 4.4 「同一套解析结果」的具体含义

「同一套」指的是**同一个配置源 + 同一个自定义族 + 同一套「逐字回退」纪律**，而不是「两个区域必须用同一条完整栈」。之所以保留两条尾巴：

| 区域 | 当前栈 | 改造后（启用自定义字体） | 理由 |
|---|---|---|---|
| 主题文案（中文为主） | `"Noto Sans CJK SC", …, sans-serif` | `"YearCalendarCustom", "Noto Sans CJK SC", …, sans-serif` | 完全保留原样，只在**最前面**插入自定义族 |
| 日历/进度（ASCII 为主） | `-apple-system`（⚠️ 见下方勘误：实际从未生效） | `"YearCalendarCustom", system-ui, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif` | 顺带修掉 `-apple-system` 失效导致的字体问题（见下方勘误） |

若产品上确实希望两区完全一致，把 `fallbackStack` 与 `calendarStack` 都设成同一个值即可（配置项已预留，无需改代码）。

#### ⚠️ 勘误（2026-12-10 追加实测，修正上表与 §4.3 的前提）

**原表把 `-apple-system` 标注为「macOS = San Francisco」是错的 —— 这个字体名在 canvas 里从未生效过。**

Chrome 的 Canvas 2D `ctx.font` 使用 CSS font 简写解析，但 **`-apple-system` 不是 Blink 的系统字体关键字**（CSS 里的系统字体别名是 `system-ui`；`-apple-system` 是 WebKit 遗留别名，Blink 在 canvas 上下文里不把它映射到系统字体）。实测证据（本机 Chrome 149）：

| 字体栈 | `"Human Rights Day"` 渲染宽度 | 实际命中 |
|---|---|---|
| `system-ui` | 255.94 | **SF Pro**（Apple 系统字体）✅ |
| `BlinkMacSystemFont` | 255.94 | **SF Pro** ✅ |
| `-apple-system`（单独） | 247.09 | ❌ 与 `Times` 完全相同 → 落到 Chrome 默认标准字体 |
| `Times` | 247.09 | — |
| `Helvetica` / `Arial` / `sans-serif` | 268.55 | — |

因为 `calendar-renderer.js` 的 `fontStack` **只有 `-apple-system` 一个族名、没有回退链**，一旦该族名未被命中就直接落到 Chrome 的默认标准字体 **Times（衬线体）**。

**实测后果**：日历区（月份名 `Jan`–`Dec`、进度标签 `94% · 21d left`、发薪日 `¥`）在 **macOS 本地渲染和 Ubuntu CI 渲染下都是 Times 系衬线体**，且两者字形几乎无法区分（macOS = Times New Roman，Ubuntu = Liberation Serif，均为 Times 度量兼容克隆）。对照 GitHub Actions 真实产物 `output/2026/2026.12/2026.12.10.png` 与本地同名产物，"Jan" 字形一致。

**这带来三个直接后果：**

1. **「保留 macOS 的 San Francisco 观感」这个理由不成立** —— 从 `f838bf3`（首版）起 `-apple-system` 就是无效写法，壁纸上的月份名从来不是 SF Pro。要拿到 SF Pro 必须写 `system-ui` 或 `BlinkMacSystemFont`。
2. **壁纸内部字体不统一**：主题文案区是无衬线（CI 上 = Noto Sans CJK SC，本机 = SF Pro），日历区是衬线（Times 系）。同一张图里两套字体。
3. **改造方案需相应调整**：日历区的栈应把 `-apple-system` 换成 `system-ui`（macOS 上 = SF Pro，CI 上 = Noto Sans/DejaVu Sans，两端都是无衬线、观感统一），这同时消除了「Linux 上字体随机化」的隐患。

#### 另外两个实测事实（影响本地预览与 CI 的可比性）

- **本机 macOS 27.2.1 没有 PingFang SC，也没有 Noto Sans CJK / Noto Sans SC / Noto Sans**（仅有 `NotoSansAdlam` 等分文族）。所以本地预览时 `FONT_STACK` 的前三项全部落空，靠 `BlinkMacSystemFont` 兜到 SF Pro，中文再逐字回退到 `Hiragino Sans GB` / `华文黑体`；CI 上中文走的是 Noto Sans CJK SC。**中文字形两端也不一致。**
- CI 产物里英文标题（如 `Human Rights Day`）实测为**无衬线**，确证 `FONT_STACK` 的首项 `Noto Sans CJK SC` 在 CI 上命中。


### 4.5 是否需要环境变量 / URL 参数？

**结论：MVP 不做多字体切换；只保留一个「逃生开关」。**

| 能力 | 需要的形态 | 建议 | 理由 |
|---|---|---|---|
| 开关自定义字体 | `data/font-config.js` 的 `enabled` | ✅ **必须有** | 一个布尔值，覆盖「临时回退」需求 |
| 选另一个字体文件 | `?font=fonts/Bold.woff2` | ⭕ **P1 可选** | 实现成本低：页面按扩展名推断 `format`，族名仍用 `YearCalendarCustom`；适合本地 A/B 对比与「一套代码多字体」 |
| 环境变量 `CALENDAR_FONT` | Node 侧读取并覆盖配置 | ❌ **不需要** | 配置只有一个文件；环境变量会引入「配置有两个真值源」的歧义。若要支持 CI 临时换字体，用 `?font=` 即可（`render.js` 已在拼 URL 参数） |
| 多字体并存 / 按主题切换 | 需要字体注册表 + 渲染期选择逻辑 | ❌ **不做** | 渲染是确定性批处理（每天 8 张 + 候选图）；「哪张图用哪个字体」的规则会让主题选择逻辑复杂化，收益低 |

**建议的最小可用形态**：

```
默认           → data/font-config.js 决定
临时对比       → index.html?date=2026-12-10&font=fonts/Bold.woff2
彻底回退       → data/font-config.js 里 enabled: false（或 index.html?font=off）
```

---

## 5. 风险清单

| # | 风险 | 表现 | 兜底策略 | 严重度 |
|---|---|---|---|---|
| R1 | **自定义字体缺 CJK 汉字** | 缺字位置出现豆腐块 □ | CSS 字体栈**逐字回退**（实测 F9：栈尾有 CJK 字体时与真实 CJK 渲染像素级一致）→ 栈尾必须保留 `Noto Sans CJK SC` | 中 |
| R2 | **自定义字体缺 emoji 国旗 `🇺🇳`（regional indicator）** | 可能变成 □□ 或单色字母 | 栈尾继续回退到系统 emoji 字体；实测 F10：macOS 上自定义族排栈首时，彩色 emoji 仍 393 个着色像素，与无自定义完全一致 | 低（本地） |
| R3 | **CI（Linux）上 emoji 旗帜不彩色** | Linux 无 `Apple Color Emoji`；若 runner 镜像未预装 `Noto Color Emoji`，旗帜会退化为黑白/豆腐 | **CI 显式安装** `fonts-noto-cjk fonts-noto-color-emoji`（不要依赖 runner 镜像的预装集合）；这是**当前就存在的本地/CI 差异**，不只是自定义字体引入的问题 | 中 |
| R4 | **缺 `¥` / `·` / `—` 等符号** | 符号变豆腐块 | 同 R1（逐字回退）；校验脚本可对配置字体做一次「字符覆盖自检」 | 低 |
| R5 | **字体文件缺失 / 损坏 / 路径写错** | `document.fonts.load()` reject `NetworkError`（实测 F7）；控制台一条资源错误 | `try/catch` → 状态置 `fallback` → **继续出图**（栈内自定义族未注册，浏览器自然回退）；Node 侧 `fs.existsSync` 预检并告警；可再走 base64 兜底重试 | 高（易发生）→ 兜底完备 |
| R6 | **`document.fonts.check()` 误判** | 对「完全未定义的族」返回 `true`（实测 F8） | 判定必须用 `load()` 的**返回值 + `check()` 组合**，不能只看 `check()` | 中 |
| R7 | **`drawFittedText` 自适应缩字是否仍成立** | 换字体后字宽变化 → 标题/描述可能被缩到 `minSize`（25 / 17 / 14px）仍略溢出 | **逻辑依然成立**：缩字循环用 `ctx.measureText` 实时测量当前字体，换字体后自动重新适配（F6 证明度量与渲染同源）；注意下限是 `minSize`，极端字体可能顶到下限 → 属既有行为，不新增风险 | 低 |
| R8 | **字体未加载就绘制（静默回退）** | 画面仍是系统字体，**无任何报错** | 唯一的根治手段就是 `await document.fonts.load()`；配套 `font.status` 写进渲染信息 + 回归测试 | **最高（已量化）** |
| R9 | **字体体积进 git（10–20MB）** | 仓库膨胀、clone 变慢、CI checkout 变慢 | 推荐 woff2（4–8MB）；可选 subset 到 ≤2MB；原始字体放 `fonts/source/` 并 gitignore | 中 |
| R10 | **字体授权 / 版权** | 分发受限字体可能违反授权 | `fonts/README.md` 写明「用户须自行确认授权」；优先 OFL / 免费商用字体；**不要**把来源不明的商业字体提交进仓库；CI 日志不打印字体内容 | **高（法务）** |
| R11 | **CI 的 `fonts-noto-cjk` 是否还需要** | — | **必须保留**：① 自定义字体缺字时的回退字形来源（F9）；② `enabled:false` 或字体加载失败时的 CJK 渲染来源。**另外建议补上 `fonts-noto-color-emoji`**（R3） | 中 |
| R12 | **`.gitignore` 策略** | 误把 `fonts/` 忽略 → CI 拿不到字体 → 静默降级 | **不要忽略 `fonts/`**；只忽略 `fonts/source/`、`fonts/*.local.*`、`fonts/*.tmp`；并在 `test/font-config.test.js` 中断言「配置引用的字体文件存在」 | 中 |
| R13 | **用户换字体后忘了改配置** | 仍是旧字体 | 配置里的 `file` 是唯一真值；`npm run font:verify` 打印「当前生效字体 + 是否加载成功 + 覆盖字符数」 | 低 |
| R14 | **多字体切换需求** | — | MVP 不做（§4.5）；预留 `?font=` 参数位 | 低 |
| R15 | **`.ttc` 字体集合** | 加载成功但字形不可控（实测 F11） | 配置校验阶段显式拒绝 `.ttc`/`.otc` 并给出明确报错 | 低 |
| R16 | **CI 渲染与本地渲染不一致** | 同一张图字形不同 | A/B 方案使用**仓库内同一份字体文件** + 同一条相对路径 → 字形一致；D（系统字体）方案无法保证，故不用 | 低 |
| R17 | **`render.js` 复用同一 page 多次导航** | 字体重复加载 | Chrome 会缓存同一 file:// 字体资源；实测单次 66ms，可忽略 | 低 |
| R18 | **旧产物与新产物风格不一致** | 历史 PNG 是系统字体，新 PNG 是自定义字体 | 属预期；如需全量重出，`npm run render:force` | 低 |

---

## 6. 改动文件清单

| 文件 | 类型 | 改动内容 | 量级 |
|---|---|---|---|
| `data/font-config.js` | **新增** | 用户配置：`enabled` / `family` / `file` / `format` / `fallbackStack` / `calendarStack` | ~12 行 |
| `font-stack.js` | **新增** | 解析器：config → `globalThis.YearCalendarFonts`（`themeStack` / `calendarStack` / `family` / `enabled`） | ~25 行 |
| `index.html` | 修改 | ① 引入 config + 解析器（2 行）；② `installCustomFontFace()`；③ `ensureFontsReady()`；④ 绘制包进 `async renderWallpaper()`；⑤ 删除 `setTimeout(300)`；⑥ `__YEAR_CALENDAR_RENDER_INFO` 增加 `font` 字段 | ~45 行改 / ~10 行删 |
| `theme-palettes.js` | 修改 | L9 `FONT_STACK` 改为 `globalThis.YearCalendarFonts?.themeStack \|\| <原字面量>` | ~3 行 |
| `calendar-renderer.js` | 修改 | L10 `fontStack` 改为 `globalThis.YearCalendarFonts?.calendarStack \|\| "-apple-system"` | ~1 行 |
| `render.js` | 修改 | ① `await import("./data/font-config.js")`；② 预检字体文件存在性；③ 读取 `__YEAR_CALENDAR_RENDER_INFO.font` 写入 `render-summary.json`；④ `status==="fallback"` 时告警并（可选）base64 兜底重试；⑤ `renderWallpaper()` 支持 `font` URL 参数 | ~40 行 |
| `fonts/README.md` | **新增** | 放置规范、格式要求（woff2/ttf/otf）、授权提醒、subset 建议、常见问题 | ~40 行 |
| `fonts/.gitkeep` | **新增** | 保证空目录入库 | 0 |
| `.gitignore` | 修改 | 增加 `fonts/source/`、`fonts/*.local.*`、`fonts/*.tmp`（**不**忽略 `fonts/` 本身） | ~3 行 |
| `test/font-config.test.js` | **新增** | 回归测试（见 §7.3） | ~90 行 |
| `test/calendar-layout.test.js` | 修改 | 增加「隔离加载时字体栈保持原值」的断言 | ~10 行 |
| `scripts/verify-custom-font.mjs` | **新增** | 端到端验证脚本：渲染有/无自定义字体两版 PNG 并做像素差分 | ~80 行 |
| `package.json` | 修改 | 增加 `font:verify` / `font:check` 脚本 | ~2 行 |
| `.github/workflows/generate.yml` | 修改 | 「Install rendering fonts」补 `fonts-noto-color-emoji`；加一步「校验自定义字体存在」 | ~6 行 |
| `README.md` | 修改 | 新增「自定义字体」一节（放置字体 → 改配置 → 验证） | ~30 行 |
| `docs/custom-font-architecture.md` | 本文件 | — | — |

**合计**：9 个文件修改（`index.html`、`theme-palettes.js`、`calendar-renderer.js`、`render.js`、`.gitignore`、`package.json`、`.github/workflows/generate.yml`、`README.md`、`test/calendar-layout.test.js`）＋ 6 个文件新增（`data/font-config.js`、`font-stack.js`、`fonts/README.md`、`fonts/.gitkeep`、`test/font-config.test.js`、`scripts/verify-custom-font.mjs`），共 15 个文件；净新增约 **280 行**。

---

## 7. 验证方案

### 7.1 一次性本地验证（人工，5 分钟）

1. 放字体：把 `MyFont.woff2` 放进 `fonts/`。
2. 改配置：`data/font-config.js` → `enabled: true`、`file: "fonts/MyFont.woff2"`。
3. 起一个本地 http 预览（可选，仅为方便看 DevTools）：
   `python3 -m http.server 8000` → 打开 `http://localhost:8000/index.html?date=2026-12-10`。
   > 直双击 `file://` 打开同样有效（实测 F1）。
4. DevTools → **Rendering → Fonts** 面板：应看到 `YearCalendarCustom` 处于 **loaded** 状态，且被列为 `drawThemeCaption` / `drawYearCalendar` 的实际使用字体。
5. Console 执行：
   ```js
   document.fonts.check('16px "YearCalendarCustom"', "十二月")   // 期望 true
   await document.fonts.load('16px "YearCalendarCustom"', "十二月") // 期望返回 1 个 FontFace
   window.__YEAR_CALENDAR_RENDER_INFO.font                        // 期望 { status: "custom", family: "YearCalendarCustom", … }
   ```
6. **对照渲染**：把 `enabled` 改为 `false` 再渲染一次，两版 PNG 应在「所有文字区域」都有可见差异。

### 7.2 端到端像素差分（脚本，可重复）

`scripts/verify-custom-font.mjs`：

1. 用 Puppeteer 渲染同一天的壁纸两次：`enabled: true` 与 `enabled: false`（通过 URL 参数 `?font=off` 切换，避免改文件）。
2. 把两张 2340×5064 的 PNG 解码后逐像素比较，统计**差异像素占比**与**差异区域包围盒**。
3. 断言：
   - 差异像素占比 **> 0.05%**（说明文字确实换字体了）；
   - 差异像素**全部落在已知文字区域**内（主题文案带、月名带、进度标签、发薪日标记）——证明**只有文字变了，背景/图案没变**；
   - 差异区域覆盖到 **5 类文本全部命中**（可按行带切分校验）。
4. 同时断言 `__YEAR_CALENDAR_RENDER_INFO.font.status === "custom"`。
5. 输出到 `tmp/font-verify/`（已 gitignore）。

> 这比「肉眼看图」强得多：它同时证明了「换了字体」和「只换了字体」。

### 7.3 回归测试（进 `test/`，`npm test` 自动跑）

`test/font-config.test.js`（新增）：

| 用例 | 断言 |
|---|---|
| 解析器基础 | `resolveCalendarFonts` 在 `enabled:false` 时 `themeStack`/`calendarStack` 等于默认尾巴；`enabled:true` 时以 `"YearCalendarCustom", ` 开头 |
| 单一真值源 | 同一 context 中加载 `data/font-config.js` + `font-stack.js` + `theme-palettes.js` + `calendar-renderer.js` → 两者的字体栈**包含同一个自定义族** |
| **不破坏现有 Node 导入** | 隔离加载 `calendar-renderer.js`（无 config）→ `STYLE.fontStack === "-apple-system"`；隔离加载 `theme-palettes.js`（无 config）→ `FONT_STACK` 等于原字面量 |
| 配置与文件一致 | `enabled:true` 时，`file` 指向的文件存在且非空；扩展名 ∈ {ttf, otf, woff, woff2}（显式拒绝 `.ttc`） |
| 禁用态 | `enabled:false` 时不产生任何 `@font-face`（断言注入函数返回 `null`） |

`test/calendar-layout.test.js`（修改）：追加「隔离加载时字体栈保持原值」断言，把 §4.3 的兼容性承诺固化成测试。

> 说明：仓库现有单测**不启动真实浏览器**（`render-health.test.js` 用的是 puppeteer 桩），因此**不**把浏览器端到端验证放进 `npm test`；浏览器验证由 §7.2 的脚本承担，CI 可选调用。

### 7.4 CI 验证

在 `generate.yml` 的「Install rendering fonts」之后加一步：

```yaml
- name: Verify custom font asset
  run: node scripts/check-font-asset.js   # 打印生效字体；缺失则非零退出
```

> **注意**：CI 失败会阻断每日出图。字体资产缺失时应 **warn 而非 fail**（除非显式要求严格模式），与 §3.5 的「绝不断更」原则一致。

---

## 8. 任务分解（实现顺序）

> 依赖关系：**T01 → T02 → T03 → T05**；**T02 → T04 → T05**。

### T01 · 字体配置与解析层（P0）

- **文件**：`data/font-config.js`（新）、`font-stack.js`（新）、`fonts/README.md`（新）、`fonts/.gitkeep`（新）、`.gitignore`（改）
- **内容**：配置结构与默认值（`enabled: false` 出厂）；解析器 `resolveCalendarFonts()`；回退尾巴常量；放置规范与授权提醒文档；gitignore 精细化。
- **依赖**：无
- **验收**：`node -e "await import('./data/font-config.js'); await import('./font-stack.js'); console.log(globalThis.YearCalendarFonts)"` 输出预期结构；`.gitignore` 不忽略 `fonts/` 本身。

### T02 · 渲染管线接入自定义字体（P0）

- **文件**：`index.html`（改）、`theme-palettes.js`（改）、`calendar-renderer.js`（改）
- **内容**：引入 config + 解析器；`installCustomFontFace()`；`ensureFontsReady()`（含 3s 超时与 catch）；绘制改为 `async renderWallpaper()`；移除 `setTimeout(300)`；`__YEAR_CALENDAR_RENDER_INFO.font` 字段；两个消费方改为读 `globalThis.YearCalendarFonts`（**保留 `||` 原字面量兜底**）。
- **依赖**：T01
- **验收**：① `enabled:false` 时产物与改造前**像素级一致**（用 §7.2 的差分脚本反向验证）；② `enabled:true` + 存在字体文件时 `font.status === "custom"` 且文字全部换字体；③ 字体文件缺失时仍能出图且 `status === "fallback"`。

### T03 · Node 侧预检、兜底与验证脚本（P1）

- **文件**：`render.js`（改）、`scripts/verify-custom-font.mjs`（新）、`package.json`（改）
- **内容**：`await import("./data/font-config.js")`；启动前 `fs.existsSync` 预检（缺失 → warn 不 fail）；`renderWallpaper()` 支持 `?font=` 参数；把 `font` 信息写入 `output/render-summary.json`；读到 `status==="fallback"` 时告警（并预留 base64 兜底重试钩子）；像素差分验证脚本；`npm run font:verify`。
- **依赖**：T02
- **验收**：`npm run font:verify` 输出差异像素占比与文字区域命中情况；`render-summary.json` 含 `font` 字段。

### T04 · 回归测试（P1）

- **文件**：`test/font-config.test.js`（新）、`test/calendar-layout.test.js`（改）、`test/theme-renderers.test.js`（改）
- **内容**：§7.3 的 5 组用例；补一条「`theme-renderers.js` 隔离加载不受影响」的断言（该文件目前不涉及字体，但加一条守卫成本极低）。
- **依赖**：T02
- **验收**：`npm test` 全绿；且**移除** `font-stack.js` 后测试仍然全绿（证明没有硬依赖）。

### T05 · CI 与文档（P1）

- **文件**：`.github/workflows/generate.yml`（改）、`README.md`（改）、`docs/custom-font-architecture.md`（本文件，评审后定稿）
- **内容**：CI 显式安装 `fonts-noto-color-emoji`；增加字体资产校验步骤（warn 而非 fail）；README 新增「自定义字体」一节（放置 → 配置 → 验证 → 排错）。
- **依赖**：T03、T04
- **验收**：本地 `act`/手动触发 workflow 成功出图；产物中文字为自定义字体。

### 依赖图

```mermaid
graph LR
  T01["T01 配置与解析层<br/>data/font-config.js · font-stack.js · fonts/README.md · .gitignore"]
  T02["T02 渲染管线接入<br/>index.html · theme-palettes.js · calendar-renderer.js"]
  T03["T03 Node 预检与验证脚本<br/>render.js · scripts/verify-custom-font.mjs · package.json"]
  T04["T04 回归测试<br/>test/font-config.test.js · test/calendar-layout.test.js · test/theme-renderers.test.js"]
  T05["T05 CI 与文档<br/>.github/workflows/generate.yml · README.md · docs/custom-font-architecture.md"]

  T01 --> T02
  T02 --> T03
  T02 --> T04
  T03 --> T05
  T04 --> T05
```

---

## 9. 架构图

### 9.1 字体解析与渲染流水线

```mermaid
flowchart TD
  subgraph Node["Node 侧（render.js）"]
    FC["data/font-config.js<br/>enabled / family / file / format"]
    PRE["预检 fs.existsSync<br/>缺失 → warn 不 fail"]
    RS["font-stack.js<br/>resolveCalendarFonts()"]
    SUM["render-summary.json<br/>font: {status, family, file}"]
  end

  subgraph Browser["浏览器（file:// 页面）"]
    INJ["installCustomFontFace()<br/>@font-face src:url(相对路径)"]
    LOAD["await document.fonts.load()<br/>+ Promise.race 3s 超时"]
    CHK{"document.fonts.check()<br/>+ load() 返回值"}
    DRAW["落笔<br/>drawDailyThemeBackground<br/>drawYearCalendar<br/>drawYearProgress<br/>drawThemeCaption"]
    PNG["canvas.toDataURL('image/png')<br/>→ body 替换为 &lt;img&gt;"]
  end

  subgraph Stack["字体栈解析（双轨兜底）"]
    TS["themeStack = 自定义族 + Noto CJK 栈尾"]
    CS["calendarStack = 自定义族 + -apple-system 栈尾"]
  end

  FC --> RS
  FC --> PRE
  PRE --> INJ
  RS --> TS
  RS --> CS
  TS --> DRAW
  CS --> DRAW
  INJ --> LOAD
  LOAD --> CHK
  CHK -- "成功" --> DRAW
  CHK -- "失败 / reject" --> DRAW
  DRAW --> PNG
  PNG --> SUM
  CHK -.->|font.status| SUM
```

### 9.2 渲染调用时序（含字体闸门）

```mermaid
sequenceDiagram
  autonumber
  participant N as render.js (Node)
  participant P as index.html (file://)
  participant F as FontFaceSet
  participant C as Canvas 2D

  N->>N: await import("./data/font-config.js")<br/>读取 globalThis.YearCalendarFontConfig
  N->>N: fs.existsSync(config.file) → 缺失则 warn
  N->>P: page.goto("index.html?date=…&themeRank=N")
  P->>P: 解析 data/font-config.js + font-stack.js<br/>→ globalThis.YearCalendarFonts
  P->>P: installCustomFontFace()<br/>注入 @font-face { src:url("fonts/x.woff2") }
  P->>F: document.fonts.load('16px "YearCalendarCustom"', sample)
  F-->>P: resolve(1 个 FontFace)  /  reject(NetworkError)
  P->>F: document.fonts.ready
  P->>P: document.fonts.check(...) → status = custom | fallback
  Note over P,C: ★ 闸门：此刻 ctx.font 一定是自定义字体（或明确降级）
  P->>C: drawDailyThemeBackground(ctx, theme, W, H)
  P->>C: YearCalendarRenderer.drawYearCalendar(ctx, model)
  P->>C: YearCalendarRenderer.drawYearProgress(ctx, model)
  P->>C: drawThemeCaption(ctx, theme, x, y)
  C->>C: drawFittedText → ctx.font = `${size}px ${stack}`<br/>ctx.measureText 自适应缩字（度量与渲染同源）
  P->>P: canvas.toDataURL("image/png")
  P->>P: document.body.innerHTML = `<img src="…">`
  N->>P: waitForSelector("img", 15s) ✅ 天然兼容
  N->>P: waitForFunction(img.complete && naturalWidth > 0) ✅
  N->>N: page.$eval("img") → PNG → output/YYYY/YYYY.MM/YYYY.MM.DD.png
  N->>N: 读取 __YEAR_CALENDAR_RENDER_INFO.font → render-summary.json
```

### 9.3 配置对象关系

```mermaid
classDiagram
  class YearCalendarFontConfig {
    +boolean enabled
    +string family
    +string file
    +string format
    +string fallbackStack
    +string calendarStack
  }

  class YearCalendarFonts {
    +boolean enabled
    +string family
    +string themeStack
    +string calendarStack
    +string file
  }

  class ThemePaletteModule {
    +FONT_STACK : string
  }

  class CalendarRendererModule {
    +YEAR_CALENDAR_RENDER_STYLE : Object
    +fontStack : string
  }

  class FontFaceSet {
    +load(spec, text) : Promise
    +check(spec, text) : boolean
    +ready : Promise
    +status : string
  }

  class CanvasContext {
    +font : string
    +fillText(text, x, y)
    +measureText(text) : TextMetrics
  }

  YearCalendarFontConfig ..> YearCalendarFonts : resolveCalendarFonts()
  YearCalendarFonts ..> ThemePaletteModule : themeStack（隔离加载时回退字面量）
  YearCalendarFonts ..> CalendarRendererModule : calendarStack（隔离加载时回退 "-apple-system"）
  ThemePaletteModule ..> CanvasContext : ctx.font
  CalendarRendererModule ..> CanvasContext : ctx.font
  FontFaceSet ..> CanvasContext : 就绪后才允许落笔
```

---

## 10. 假设与未决问题

| # | 假设 / 未决 | 影响 | 建议 |
|---|---|---|---|
| A1 | 用户拥有所上传字体的分发授权 | 法务风险 | `fonts/README.md` 明确提示；优先 OFL 字体 |
| A2 | 壁纸文案字符集相对稳定（来自 `data/holiday-content.js` / `holiday-intros.js`） | 决定是否需要 subset | MVP 用全量 woff2；如需 subset，把「字符集来源」固化成脚本 |
| A3 | emoji 国旗在 Linux CI 上目前可能已非彩色 | 本地/CI 产物不一致（**既存问题**） | CI 显式安装 `fonts-noto-color-emoji`（T05） |
| A4 | 用户诉求是「单个字体，全画面统一」 | 决定是否做多字体 | 本设计按单字体实现；`?font=` 参数留作扩展位 |
| A5 | 未来可能把页面改成 http(s) 托管 | A/B 方案都兼容（http 下同源无 CORS 问题） | 无需额外工作 |
| A6 | `render.js` 未来可能从 `file://` 改为本地 http server | 相对路径仍然有效（同源） | 无需额外工作 |
| A7 | 未验证 Windows 本机 Chrome + `file://` 的表现 | 仓库无 Windows 渲染路径（CI 为 Linux、本地为 macOS） | 如需支持，追加一次同款探针验证即可（`tmp/font-probe/` 已可复用） |

---

## 11. 结论

**能做，且改动面比预期小得多**——因为整个渲染管线只有 2 个文件、5 类文本真正画字，其余全是程序化图案。

**推荐落地路径**：以 **方案 A（页面运行时注入 `@font-face` + 相对路径）** 为主方案——本项目实际使用的 Chrome 在 `file://` 下**实测可正常加载相对路径字体**（唯一需要忌惮的是 `fetch()`，被 CORS 拦），且它零 Node 耦合、本地/CI 天然一致、无 base64 体积放大；**方案 B（Node → base64 注入）** 作为兜底重试路径；**方案 D（系统字体安装）** 仅保留 CI 的 `fonts-noto-cjk`（自定义字体缺字时的回退字形来源，必须保留）并补装 `fonts-noto-color-emoji`。

**技术前提只有一条，但它是成败关键**：字体必须在落笔前加载完成——canvas 的 `ctx.font` 在字体未就绪时会**静默回退**（实测宽度 71.09 → 90.66，无任何报错）。因此 `index.html` 的绘制必须改为 async：`await document.fonts.load()` → 落笔 → `toDataURL`。这一改动**与 `render.js` 现有的 `waitForSelector("img")` 天然兼容**（`<img>` 出现即代表绘制完成），不需要动等待逻辑，超时上限 15s 依然充裕（字体加载实测 66ms）。

**配置入口**：`data/font-config.js` 一个文件（classic script，浏览器与 Node 双端可加载）作为唯一真值源，由新的 `font-stack.js` 解析成 `globalThis.YearCalendarFonts`；`theme-palettes.js` 与 `calendar-renderer.js` 改为 `globalThis.YearCalendarFonts?.xxxStack || <原字面量>` 的**双轨取值**——浏览器里两区用同一个自定义族，Node 单测的 `vm` 隔离加载里各自保持原值，**现有测试零破坏**。

**工作量**：9 个文件修改 + 6 个文件新增（共 15 个），净增约 280 行，**约 1.5 人日**（含回归测试与 CI 验证）。最大的两个非技术风险是**中文全量字体 10–20MB 进 git**（建议 woff2，可选 subset 到 ≤2MB）与**字体授权合规**；最大的两个技术风险是**字体缺失/损坏**（已设计三级降级，绝不断更）与**CI 上 emoji 旗帜不彩色**（这是既存的本地/CI 差异，顺手修掉）。
