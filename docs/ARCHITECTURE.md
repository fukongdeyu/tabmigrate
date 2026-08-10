# 架构与设计取舍

这份文档解释**为什么这么写**，而不只是**写了什么**。改代码之前建议先读一遍，
很多看起来「多此一举」的地方都是踩过坑之后的结果。

---

## 1. 总览

```
┌──────────────┐   ┌──────────────┐   ┌──────────────┐
│  popup       │   │  manager     │   │  options     │   ← 三个 UI 入口
│  收藏当前页  │   │  树管理/导入 │   │  设置/备份   │
└──────┬───────┘   └──────┬───────┘   └──────┬───────┘
       │                  │                  │
       └──────────────────┼──────────────────┘
                          │
        ┌─────────────────┴──────────────────┐
        │            逻辑层（src/）           │
        │                                    │
        │  models/node.js    纯函数树操作     │
        │  storage/store.js  IndexedDB 持久化 │
        │  export/orch...    导出 / 反向导入  │
        │  browser-api/...   chrome.* 适配    │
        │  core/             格式转换（复用） │
        └─────────────────┬──────────────────┘
                          │
              ┌───────────┴───────────┐
              │  background/SW        │  ← 右键菜单、安装初始化
              └───────────────────────┘
```

三层职责严格分开：

- **UI 层**只做渲染和事件绑定，不写业务规则。
- **逻辑层**不碰 DOM，因此可以在 Node 里直接跑测试。
- **core/** 是从桌面版整体搬过来的转换核心，被当作**外部依赖**对待。

## 2. 关键决策

### 2.1 为什么不写回浏览器原生书签

这是首版最重要的一条产品约束。

`chrome.bookmarks` 的写操作（`remove` / `move` / `update`）**没有撤销机制**。
一旦逻辑有 bug 或者用户误操作，丢的是用户攒了多年的书签，而且大概率没有备份。
风险和收益完全不对等。

所以首版的模型是：扩展有**自己的一份书签库**，浏览器书签只是众多导入源之一。
在自己的库里怎么折腾都是安全的。写回能力等交互稳定后再单独设计，届时必须带
「操作前自动备份 + 明确的 diff 预览 + 二次确认」。

### 2.2 为什么用 IndexedDB 而不是 chrome.storage

`chrome.storage.local` 默认有配额限制，且是 key-value 全量读写 —— 几千个书签
每次改一个节点都要序列化整个数组，性能会塌。

IndexedDB 支持按 `id` 主键单条读写、`parentId` 索引查询，容量上限高得多。
代价是 API 啰嗦，所以封装在 `store.js` 里，上层看到的是 Promise 化的简单方法。

### 2.3 扁平存储 + 运行时建树

节点在 IndexedDB 里是**扁平记录**（每条带 `parentId`），不是嵌套 JSON。

原因：嵌套结构改一个深层节点要重写整棵树，而且并发写容易互相覆盖。
扁平结构下移动一个节点 = 改一个字段。

树在需要时用 `NodeModel.buildTree()` 现建。几千个节点这个开销可以忽略。

`buildTree` 有个重要行为：**找不到父节点的孤儿节点会被挂到 root**，而不是丢弃。
这保证了任何情况下数据都不会凭空消失。

### 2.4 三态勾选是推导出来的，不是存出来的

`selectedIds` 里，勾中一个文件夹 = 把它自己 + 全部子孙 id 都放进集合。
父文件夹显示什么状态，靠 `folderState()` 现算：

- 自己在集合里 **且** 所有子孙都在 → `checked`
- 自己或任一子孙在集合里 → `indeterminate`
- 否则 → `unchecked`

不额外维护中间态，就不存在状态不同步的 bug。

### 2.5 导出时必须带上祖先链

`collectExportNodes()` 会把选中节点的**所有祖先**一起收进来。

原因：如果只导出选中的深层链接，`buildTree` 找不到它们的父文件夹，
就会全部挂到 root，层级就丢了（见 2.3 的孤儿处理）。带上祖先链才能重建完整结构。

### 2.6 Service Worker 里的 `self.window = self`

`src/core/` 是从桌面版**原样搬过来的已验证代码**，它通过 `window.TabMigrate`
和 `window.TM` 暴露自己。MV3 Service Worker 里没有 `window`。

两个选择：

- **A**：把 core 改成 `globalThis`。干净，但要动一份已经在线上跑通的代码，有回归风险。
- **B**：在 SW 里给全局打一个 `window` 垫片。一行，且让 SW / 页面 / Node 三种环境
  走完全一致的加载路径。

选了 B。这是有意为之，`check-assets.js` 里还专门加了一条断言防止后人误删。
将来如果 core 独立成 npm 包并改用 UMD，可以回头去掉。

### 2.7 popup 里不能用 `prompt` / `confirm`

Chromium 的扩展 popup 在弹出原生对话框时会失焦，然后**整个 popup 直接关闭**，
用户输入全丢。所以 popup 里所有交互都是内联表单。

manager 和 options 是普通标签页，用 `confirm` 没问题，删除这种危险操作反而
应该用系统级弹窗来强制用户停一下。

### 2.8 IndexedDB 事务要等 `oncomplete` 不是 `onsuccess`

写这个的时候踩了坑，测试直接挂死没有任何输出。

`store.put()` 返回的 `IDBRequest` 的 `onsuccess` 只表示**这一条**入队成功，
不代表事务已提交。批量写之后必须等 `transaction.oncomplete`，否则后续读可能读到旧数据。

`store.js` 里因此有两个 helper：

- `reqToPromise(req)` —— 等单个请求（`onsuccess`）
- `txDone(store)` —— 等整个事务落盘（`oncomplete` / `onerror` / `onabort`）

批量操作（`putNodes` / `deleteNode` / `clearAll` / `moveNode`）一律用后者。

### 2.9 双向转换

导出方向：`本地节点 → NormalizedModel → 目标格式`（`localNodesToModel` + `core.serialize`）

导入方向：`备份文件 → NormalizedModel → 本地节点`（`core.parse` + `modelToLocalNodes`）

两个方向共用同一个中间模型，所以理论上任意格式都能互相搬。
测试里有一条完整往返断言：`itab → 本地 → leaftab → 本地`，链接数不变。

## 3. 数据模型

### 节点（IndexedDB `nodes` 表，keyPath `id`，索引 `parentId`）

```js
{
  id:        "link_m2x8a1b2c3",     // 插件内部 ID，不复用浏览器书签 ID
  kind:      "folder" | "link",
  parentId:  "root" | "<folder id>",
  title:     "GitHub",
  url:       "https://github.com/",  // folder 为 ""
  position:  1723459200000,          // 同级排序值
  source:    { type, browserId },    // manual | system | browser-bookmark-import | file-import
  createdAt: "2026-08-11T...Z",
  updatedAt: "2026-08-11T...Z"
}
```

**为什么不复用浏览器书签 ID**：浏览器书签被删除后 ID 会失效甚至被复用，
拿它做主键会导致数据错乱。原 ID 只作为溯源信息存在 `source.browserId` 里。

### NormalizedModel（转换中间格式，core 定义）

```js
{
  schemaVersion: 1,
  scenarios: [ { id, name, icon, color, shortcuts: [Shortcut] } ],
  preserved: [...],   // 目标格式表达不了的原始数据
  losses:    [...]    // 本次转换被丢弃的项
}
// Shortcut: { id, kind:'link'|'folder', title, url, icon, children: [] }
```

### 设置（`chrome.storage.local` 的 `settings` 键）

```js
{
  defaultFormat: 'leaftab',
  defaultStrategy: 'preserve',
  preserveOriginal: true,
  confirmBeforeDelete: true,
  lastFolderId: '<folder id>'   // popup 记住上次保存位置
}
```

## 4. 导出策略

| 策略 | 行为 | 适用 |
|---|---|---|
| `preserve`（默认） | 每个顶层文件夹 → 目标格式的一个分组/场景 | 结构清晰，日常搬家 |
| `single-category` | 所有内容收进一个新分类 | 只想加一批，不想打乱目标端现有布局 |
| `flatten` | 递归展开，只留链接，全塞进一个分类 | 目标插件不支持文件夹 |

## 5. 模块加载顺序（重要）

各模块在加载时就会读取全局依赖，顺序错了会拿到 `undefined`：

```
core/tabmigrate.js      → 设 window.TabMigrate / window.TM
core/formats/*.js       → 读 window.TM，注册自己
utils/id.js             → 设 window.IdUtils
models/node.js          → 读 window.IdUtils
browser-api/adapter.js  → 读 window.NodeModel
storage/store.js        → 读 window.NodeModel
export/orchestrator.js  → 读 window.NodeModel / window.TabMigrate
```

这个顺序在 4 个 HTML 和 `service-worker.js` 的 `importScripts` 里各写了一份。
`scripts/check-assets.js` 会自动校验，改动后记得跑一下。

## 6. 测试策略

浏览器扩展没法在 CI 里轻松跑真实环境，所以把可测的部分尽量下沉到纯逻辑层：

- `scripts/verify.js` —— 用 `fake-indexeddb` + `global.window = global` 在 Node 里
  跑完整逻辑层：格式转换、树操作、防环、三种导出策略、四种格式、反向导入、
  IndexedDB CRUD、备份往返。34 项断言。
- `scripts/check-assets.js` —— 静态扫描 manifest 引用、HTML 资源引用、
  SW `importScripts` 路径与顺序、权限白名单、文件完整性。41 项断言。

UI 交互（拖拽、面板、右键菜单）依赖真实浏览器，属于手动验证范围，
清单见 `AGENT_HANDOFF.md`。

## 7. 已知限制

- 只支持 Chromium（Chrome / Edge）。适配层已按 `browser.*` / `chrome.*` 双写，
  但 Firefox 未实测，MV3 在 Firefox 上的 SW 行为也有差异。
- 没有快捷键（`commands`），刻意留到后续版本。
- 没有排序 UI，`position` 字段目前只在拖拽时更新为时间戳，同级顺序按写入先后。
- 导入浏览器书签时「跳过重复」只按 URL 精确匹配（`normalizeUrlForKey` 是保守实现，
  不去参数、不忽略大小写），不做模糊去重。
- 大数据量（>5000 节点）下 manager 是全量重渲染，没做虚拟滚动。
