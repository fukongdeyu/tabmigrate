# TabMigrate 浏览器扩展

> 本地优先的书签整理工具。收藏当前页面、整理书签树，把选中的部分导出成
> **iTab / LeafTab / WeTab / Infinity** 能直接导入的备份格式。
>
> 全部处理在浏览器本机完成 —— 没有服务器，没有上传，没有账号。

[![License: MIT](https://img.shields.io/badge/License-MIT-146c5b.svg)](LICENSE)
![Manifest V3](https://img.shields.io/badge/Manifest-V3-146c5b)
![No build step](https://img.shields.io/badge/build-none-146c5b)

---

## 它解决什么问题

换新标签页插件的时候，书签搬家是个麻烦事：各家备份格式不通用，浏览器原生书签
又没法直接喂给这些插件。

TabMigrate 的做法是给你一个**中转站**：

```
浏览器原生书签 ─┐
备份文件导入   ─┼─→  TabMigrate 本地书签库  ─→  勾选想要的  ─→  导出成任意目标格式
随手收藏页面   ─┘        （整理 / 拖拽 / 搜索）
```

## 功能

| 能力 | 说明 |
|---|---|
| 收藏当前页面 | 工具栏图标或右键菜单，标题和网址自动带入，重复网址会提示 |
| 树形整理 | 无限层级、拖拽移动（自动拦截成环的非法移动）、改名、递归删除 |
| 搜索 | 标题 + 网址匹配，自动展开命中分支并高亮关键词 |
| 三态勾选 | 勾文件夹自动连带全部子孙，父级显示半选态 |
| 导入浏览器书签 | 复制 Chrome / Edge 原生书签，保留层级，可跳过重复网址 |
| 导入备份文件 | 把 iTab / LeafTab / WeTab / Infinity 的备份文件解析进本地库 |
| 四格式导出 | 三种组织策略：保留原结构 / 收进一个新分类 / 全部拍平 |
| 专有数据保留 | 目标格式表达不了的字段随文件带走，回转时可还原 |
| 插件备份 | 导出 / 恢复 `.tmbackup.json`，防止清浏览器数据时丢光 |

### 明确不做的事

- **不写回浏览器原生书签。** 只读。你的原书签永远不会被这个扩展改动或删除。
- **不申请任何 `host_permissions`。** 不注入内容脚本，读不到你浏览的网页内容。
- **不联网。** 没有任何网络请求代码。

## 安装

还没上架应用商店，用开发者模式加载：

1. 下载本仓库并解压（`Code → Download ZIP`），或者 `git clone`
2. 打开 `chrome://extensions`（Edge 是 `edge://extensions`）
3. 打开右上角**「开发者模式」**
4. 点**「加载已解压的扩展程序」**，选择仓库根目录（含 `manifest.json` 的那一层）
5. 工具栏出现图标即可使用

> 注意选的是**根目录**，不是 `src/` 或 `web/` 子目录。

首次安装会自动打开管理器。建议第一步点「导入浏览器书签」把现有书签拉进来。

## 使用流程

**搬家场景（最常见）**

1. 管理器 → 导入浏览器书签
2. 整理：拖拽归类、删掉不要的、改名
3. 勾选要迁移的文件夹 → 导出选中 → 选目标格式 → 下载
4. 到目标新标签页插件里走它自己的「导入备份」

**日常收藏**

点工具栏图标，或在页面上右键「收藏当前页面到 TabMigrate」。

**格式互转（不装扩展也行）**

`web/index.html` 是一个纯静态页面，内置在线转换器，直接拖文件进去就能转。

## 项目结构

```text
tabmigrate-extension/
├─ manifest.json              # MV3 清单
├─ background/
│  └─ service-worker.js       # 右键菜单、消息路由、安装初始化
├─ popup/                     # 工具栏弹窗：收藏当前页面
├─ manager/                   # 主页面：书签树管理 / 导入 / 导出
├─ options/                   # 设置：偏好、数据备份、权限说明
├─ web/                       # 开源展示页 + 在线转换器（可托管 GitHub Pages）
├─ src/
│  ├─ core/                   # 转换核心（与桌面版同源，勿随意改）
│  │  ├─ tabmigrate.js        # 格式注册、parse/serialize 调度、附加数据
│  │  └─ formats/             # itab / leaftab / wetab / infinity
│  ├─ models/node.js          # 节点模型、建树、防环
│  ├─ storage/store.js        # IndexedDB 持久化
│  ├─ browser-api/adapter.js  # chrome.* / browser.* 适配层
│  ├─ export/orchestrator.js  # 导出编排 + 备份文件反向导入
│  └─ utils/id.js             # ID 生成、URL 规范化
├─ scripts/
│  ├─ verify.js               # 逻辑层测试（fake-indexeddb）
│  └─ check-assets.js         # 清单 / 资源引用 / 加载顺序静态检查
└─ docs/
   ├─ ARCHITECTURE.md         # 架构与设计取舍
   ├─ AGENT_HANDOFF.md        # 给下一位开发者 / AI 的交接
   └─ decisions/              # 决策记录
```

## 开发

没有构建步骤，改完源码在扩展管理页点「重新加载」就生效。

```bash
npm install        # 只有一个 devDependency: fake-indexeddb
npm test           # 逻辑层测试（34 项断言）
npm run check      # 静态一致性检查（manifest / 资源引用 / 加载顺序）
npm run verify:all # 上面两个都跑
```

改完代码提交前请确保两个脚本都是全绿。

### 加一种新格式

1. 在 `src/core/formats/` 下新建 `<id>.js`，实现 `{ id, name, fileExt, parse, serialize }`
2. 用 `TabMigrate.register(...)` 注册
3. 在四个 HTML（popup / manager / options / web）和 `service-worker.js` 的
   `importScripts` 里按顺序加上引用
4. 在 `manager.html` 的 `#targetFormat`、`#srcFormat` 和 `options.html` 的
   `#defaultFormat` 里补上选项
5. `npm run verify:all`

`scripts/check-assets.js` 会帮你检查有没有漏引用。

## 隐私

- 书签数据存在浏览器本机的 IndexedDB，偏好设置存在 `chrome.storage.local`
- **卸载扩展或清理浏览器数据会一并清除**，重要数据请到设置页导出备份
- 代码里没有任何 `fetch` / `XMLHttpRequest` / WebSocket，可以自己 grep 验证

## 免责声明

TabMigrate 是**非官方**第三方工具，与 iTab、LeafTab、WeTab、Infinity 及其开发团队
没有任何隶属或合作关系，相关商标归各自权利人所有。

格式支持基于对公开备份文件的结构分析，目标产品升级格式后可能需要适配。
导入前请自行备份原数据，作者不对数据丢失承担责任。

## 相关项目

- [tabmigrate](https://github.com/fukongdeyu/tabmigrate) —— 桌面网页版四格式转换器（本扩展的转换核心来源）

## License

[MIT](LICENSE)
