# AGENT_HANDOFF.md — 给下一个 AI 的交接文档

> 这份文档假设你（下一个 AI）**刚接手这个仓库，什么上下文都没有**。
> 读完这一篇，你应该能直接动手改代码，而不需要先把整个仓库通读一遍。
>
> 配套阅读：`README.md`（面向用户）、`docs/ARCHITECTURE.md`（面向设计决策）。
> 本文只讲**怎么干活**。

---

## 0. 三十秒摘要

TabMigrate 是一个 **Chromium（Chrome / Edge）MV3 浏览器扩展**，做两件事：

1. 在浏览器里维护一棵**插件自己的书签树**（存 IndexedDB，与浏览器原生书签隔离）；
2. 把选中的书签导出成 **iTab / LeafTab / WeTab / Infinity** 四种新标签页插件能直接导入的备份文件。

技术栈：**原生 JS，零依赖，无构建步骤**。`npm` 只用于跑测试。
改完代码 → 直接在 `chrome://extensions` 点「重新加载」就能看到效果。

---

## 1. 五分钟上手

```bash
cd tabmigrate-extension
npm install          # 只装 fake-indexeddb（测试用）
npm run verify:all   # 逻辑测试 + 静态一致性检查，必须全绿
```

装进浏览器：

1. 打开 `chrome://extensions/`
2. 右上角打开「开发者模式」
3. 点「加载已解压的扩展程序」→ 选**仓库根目录**（有 `manifest.json` 那一层）

> ⚠️ 不要选 `src/`，不要选上级目录。

---

## 2. 目录地图（改东西之前先看这个表）

| 路径 | 是什么 | 你能不能改 |
| --- | --- | --- |
| `manifest.json` | MV3 清单 | 能，但加权限要同步改 `options/options.html` 的权限说明和 `scripts/check-assets.js` |
| `background/service-worker.js` | MV3 后台：右键菜单、消息路由、角标反馈 | 能 |
| `popup/` | 点击图标弹出的「收藏当前页」小面板 | 能 |
| `manager/` | 主界面：书签树、搜索、拖拽、导入、导出 | 能（最常改的地方） |
| `options/` | 设置页 + 数据备份/恢复/清空 | 能 |
| `web/` | 开源展示页 + 纯静态在线转换器（可单独部署 Pages） | 能 |
| `src/core/` | **四格式转换核心** | ⚠️ **尽量别改**，见 §3 |
| `src/models/node.js` | 节点数据模型、树构建、防环校验 | 能 |
| `src/storage/store.js` | IndexedDB 封装 | 能 |
| `src/browser-api/adapter.js` | `chrome.*` API 的唯一出入口 | 能 |
| `src/export/orchestrator.js` | 导出编排 + 反向导入（文件→本地树） | 能 |
| `src/utils/id.js` | ID 生成、URL 规范化、URL 合法性判断 | 能 |
| `scripts/verify.js` | Node 逻辑测试（34 项断言） | 加功能就加断言 |
| `scripts/check-assets.js` | 静态一致性检查（引用、加载顺序、权限） | 加文件就更新 |
| `scripts/e2e.js` | 真实浏览器 DOM 测试 | 见 §6 |

---

## 3. 三条硬规矩（违反了会出事）

### 规矩一：`src/core/` 是「已验证核心」，改之前先想清楚

`src/core/tabmigrate.js` 和 `src/core/formats/*.js` 是从桌面版工具**原样搬过来**的，
四种格式的字段结构是**逐个真实备份文件反推出来的**，不是猜的。

- 要**新增**一种格式：加 `src/core/formats/xxx.js`，用 `TabMigrate.registerFormat()` 注册，**不要动已有文件**。
- 要**修 bug**：先在 `scripts/verify.js` 里写一条能复现的断言，再改。
- 绝对不要「顺手重构一下」。这里每改一行都是回归风险。

### 规矩二：模块必须双导出

每个 `src/` 下的 JS 结尾都长这样：

```js
if (typeof module !== 'undefined' && module.exports) module.exports = Xxx;
if (typeof window !== 'undefined') window.Xxx = Xxx;
```

**两行都要有**，缺一不可：

- `module.exports` → Node 测试（`scripts/verify.js`）能 require；
- `window.Xxx` → 浏览器页面能用；
- Service Worker 里靠 `self.window = self` 垫片走的也是第二条。

新建模块忘了这两行，测试会直接 `undefined` 报错。

### 规矩三：Service Worker 顶部的 `self.window = self` 不能删

`background/service-worker.js` 第一行有效代码就是它。
删了 → `importScripts` 进来的所有模块都挂不上全局 → SW 直接崩。

它不是遗留垃圾，是**有意让 SW / 页面 / Node 三种环境走同一条加载路径**的设计。

---

## 4. 数据流：一次导出到底发生了什么

```
用户在 manager 勾选若干链接
        │
        ▼
selectedIds: Set<string>            ← 只存链接 id，文件夹状态是「算」出来的
        │
        ▼
Orchestrator.generateExport(allNodes, formatId, { strategy })
        │
        ├─ 按 strategy 组装 NormalizedModel
        │    preserve         → 沿祖先链还原目录结构
        │    single-category  → 全塞进一个分类
        │    flatten          → 全平铺
        ▼
NormalizedModel  { scenarios: [ { name, shortcuts: [...] } ] }
        │
        ▼
TabMigrate.serialize(formatId, model)      ← 格式模块的 serialize()
        │
        ▼
回读校验：TabMigrate.parse(formatId, content) 再数一遍
        │
        ▼
{ content, filename, counts, warnings }  → Adapter.downloadContent()
```

### ⚠️ counts 的三个字段别搞混（踩过坑）

| 字段 | 含义 | 给谁看 |
|---|---|---|
| `counts.links` | 模型里有多少条链接（= 用户选了多少） | 内部 |
| `counts.dropped` | 没能进到文件里的条数 | 警告文案 |
| `counts.written` | **回读校验后真正可用的条数** | **UI 只报这个** |

`written` 不是拍脑袋算的，是把刚生成的内容用同一个格式的 `parse()` 再解析一遍数出来的
（`generateExport` 里 `opts.verify !== false` 那段）。原因：
**序列化器说「我没丢」不等于解析器认得回来**——Infinity 就出过这种不对称，
serialize 老老实实写了 546 条，parse 回来只认 541 条，UI 却一直报 546，属于静默骗人。

另外注意 `model.losses` 里可能混着**导入阶段**的旧损耗，
所以 `generateExport` 用的是「serialize 前后快照取差集」，
**绝不能直接 `model.losses.length` 当成本次导出的丢弃数**。

**反向（导入文件）走的是同一条路，方向相反：**

```
文件文本
   │ detectFormatByFilename / detectFormatByContent
   ▼
formatId → parser → NormalizedModel
   │ Orchestrator.modelToLocalNodes()
   ▼
插件节点数组 → Store.putNode() 批量落库
```

**记住这个中间层 `NormalizedModel`。** 任何「格式 A 转格式 B」都必须经过它，
不允许写 A→B 的直连转换，否则 N 种格式要写 N² 个转换器。

---

## 5. 三态勾选：为什么不存文件夹状态

`selectedIds` 里**只有链接 id**。文件夹的勾选状态是渲染时现算的：

- 子孙链接全选中 → `checked`
- 部分选中 → `indeterminate`
- 一个没选 → `unchecked`

这样做的好处：移动 / 删除 / 导入节点之后，**不会出现「文件夹说自己全选了，但里面链接已经没了」的脏状态**。
`reload()` 里还会顺手清理掉已不存在节点的 id。

要改勾选逻辑，改 `manager/manager.js` 的 `renderNode()` 和 `setAllSelection()`，别去加新的状态字段。

---

## 6. 测试怎么跑（重要，先看清楚再折腾）

```bash
npm run verify     # Node 逻辑测试，34 项断言，秒级，必须全绿
npm run check      # 静态一致性检查，41 项，秒级，必须全绿
npm run verify:all # 上面两个一起跑
npm run e2e        # 真实浏览器 DOM 测试（可选，见下）
```

### 关于 `npm run e2e` 的坑（**别重复踩**）

**Chrome 137+ 已经禁用了 `--load-extension` 命令行参数。**
本机 Chrome 是 151，所以下面这些路子**全部试过、全部走不通**，别再试一遍：

| 试过的方案 | 结果 |
| --- | --- |
| `--load-extension` + `--disable-extensions-except` | 扩展根本没装上，`chrome://extensions` 里是空的 |
| 加 `--disable-features=DisableLoadExtensionCommandLineSwitch` 解禁 | 同样无效，逃生开关也没了 |
| CDP `Extensions.loadUnpacked`（page 级 session） | `Method not available`（这是 browser 级域） |
| CDP `Extensions.loadUnpacked`（browser 级 session）+ `--enable-unsafe-extension-debugging` | 能返回扩展 ID，但打开 `chrome-extension://<id>/...` 报 `ERR_BLOCKED_BY_CLIENT` |

**现在采用的方案**：`scripts/e2e.js` 用 **Playwright 自带的开源 Chromium**
（不是本机 Chrome —— 开源 Chromium 构建没有那条封禁），
以 `launchPersistentContext` + `--load-extension` 加载真扩展。

首次运行需要下载 Chromium：

```bash
node <playwright-core 路径>/cli.js install chromium
```

如果下载失败 / 没网，`e2e.js` 会**自动降级**为「本地 HTTP 服务 + chrome API 垫片」模式：
用本机 Chrome 打开 `manager.html` 等页面，真实 DOM、真实 IndexedDB，
只把 `chrome.bookmarks / chrome.storage / chrome.runtime` 换成内存垫片。
这条降级链路覆盖 UI 渲染、勾选、搜索高亮、拖拽、导出内容生成，
**不覆盖**右键菜单和 SW 生命周期（那部分只能靠人工冒烟）。

`e2e.js` 在任何环境问题下都 `exit 0` 并打印跳过原因 —— **它不是 CI 阻断项**，
`verify` + `check` 才是。

---

## 7. 常见任务怎么做

### 加一种新的导出格式

1. 抄 `src/core/formats/leaftab.js` 建 `src/core/formats/foo.js`；
2. 实现 `id / label / ext / build(model) / parse(text)`，末尾 `TabMigrate.registerFormat(FooFormat)`；
3. 双导出两行别忘（§3 规矩二）；
4. 在这些地方登记新文件：
   - `background/service-worker.js` 的 `importScripts` 列表
   - `manager/manager.html`、`web/index.html` 的 `<script>` 顺序（必须在 `tabmigrate.js` 之后）
   - `src/export/orchestrator.js` 的 `EXT_TO_FORMAT` 和 `detectFormatByContent`
5. 在 `scripts/verify.js` 加一条**往返测试**（local → model → foo → model → local，链接数不变）；
6. `npm run verify:all` 全绿。

格式选择框是 `TabMigrate.listFormats()` 动态填充的，**不用手改 HTML 选项**。

### 加一个新权限

1. 改 `manifest.json` 的 `permissions`；
2. **同步**改 `options/options.html` 里的权限说明表（用户看得见，不改就是欺骗）；
3. `scripts/check-assets.js` 会检查 `host_permissions` 必须为空 —— 真要加宿主权限，
   先想清楚是不是能用 `activeTab` 代替。

### 加一个页面

1. 建目录 + `.html/.css/.js`；
2. `<script>` 加载顺序：`src/core/tabmigrate.js` → 各 format → `src/utils/id.js` →
   `src/models/node.js` → `src/browser-api/adapter.js` → `src/storage/store.js` →
   `src/export/orchestrator.js` → 页面自己的 js。**顺序错了就是 undefined。**
3. 在 `scripts/check-assets.js` 的页面列表里登记，让静态检查覆盖它。

---

## 8. 已知限制 / 没做的事（别当成 bug 去"修"）

| 项 | 说明 |
| --- | --- |
| 不回写浏览器书签 | **有意的**。导入是单向的，插件不碰用户原生书签。见 `ARCHITECTURE.md` |
| 只支持 Chromium | Firefox 的 MV3 SW 模型不同，`manifest.json` 需要 `background.scripts`，没做兼容 |
| 没有快捷键 | 已决策延后，`commands` 权限没申请 |
| 没有云同步 | 本地优先是产品定位，不是缺功能 |
| 四种格式的字段是反推的 | 目标插件改版本可能失效，出问题优先看 `src/core/formats/*.js` 的字段映射 |
| `web/` 的在线转换器不含 IndexedDB | 它只用 `src/core/`，是纯静态的，别往里塞 Store |
| 非 http(s) 地址会被保留 | `chrome://`、`itab://`、`infinity://` 这类**照常转换**，见 `infinity.js` 的 `isNavigable()`。只有空地址和 `javascript:`/`data:`/`blob:`/`vbscript:`/`file:` 会被丢进 `losses`。**别再改回 `/^https?:/`**，那样会静默吞掉用户的磁贴 |

---

## 9. 交接检查清单

改完代码，提交前逐条过：

- [ ] `npm run verify:all` 全绿
- [ ] `npm run e2e` 全绿（真实浏览器，见第 6 节）
- [ ] 动过 `src/core/formats/` 或导出链路 → 拿真实备份文件跑 `node scripts/validate-real.js <文件...>`
- [ ] 在真实 Chrome 里手动加载过，popup / manager / options 三个页面都开得起来、控制台无红字
- [ ] 新增/改动的模块有双导出两行
- [ ] 新增文件已在 `check-assets.js` 里登记
- [ ] 新增功能在 `verify.js` 里有断言
- [ ] 改了权限 → `options/options.html` 的说明同步更新
- [ ] 改了架构决策 → `docs/ARCHITECTURE.md` 补一段「为什么」
- [ ] 改了这份文档描述的流程 → 回来更新本文

---

_最后更新：2026-08-11。写这份文档的是雪饼（AI）。下一个接手的，欢迎往里加坑。_
