# TabMigrate

> 新标签页插件书签迁移工具 · 纯前端 · 免费开源 · 数据不出本机

[![GitHub Pages](https://img.shields.io/badge/demo-GitHub%20Pages-blue)](https://fukongdeyu.github.io/tabmigrate/)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Quality](https://github.com/fukongdeyu/tabmigrate/actions/workflows/quality.yml/badge.svg)](https://github.com/fukongdeyu/tabmigrate/actions/workflows/quality.yml)

把你旧的新标签页插件（如 iTab）的书签/快捷方式备份，拖进网页，**浏览器本地**一键转换成另一家插件（如 LeafTab）的导入格式，自动下载。

**🔒 隐私优先**：所有转换在你的浏览器本地完成，文件不会上传到任何服务器。

---

## ✨ 特性

- **拖拽即用**：把 `.itabdata` / `.leaftab` / `.data` / `.infinity` 备份文件拖进网页，选好源/目标格式，点击转换，自动下载
- **纯前端**：无需后端、无需服务器，部署到 GitHub Pages 即永久免费可用
- **可扩展架构**：基于"中间格式"设计，新增一种插件格式只需写 2 个函数
- **双向互转**：iTab、LeafTab、WeTab、Infinity 均支持解析和生成
- **可选保留专有内容**：天气、日历、热搜等无法直接映射的内容可保存为 `.tabmigrate-meta.json`，以后转回源格式时尝试恢复
- **开源协议友好**：MIT 许可证，任何人可免费使用、修改、分发

---

## 🚀 在线使用

访问 **[fukongdeyu.github.io/tabmigrate](https://fukongdeyu.github.io/tabmigrate/)**。

或者下载本仓库，直接双击 `index.html` 也能离线用。

## ☁️ Cloudflare Pages

这是一个纯静态站点，Cloudflare Pages 的构建设置可以使用：

- Production branch：`main`
- Build command：留空
- Build output directory：`.`

仓库中的 `wrangler.toml` 也保留了同样的静态发布目录，便于使用 Cloudflare Pages 的 Git 集成或 Direct Upload。不要把账号密钥、Cookie 或备份文件提交到仓库。

---

## 📦 支持格式

| 格式 | 作为源（解析） | 作为目标（生成） |
|------|:---:|:---:|
| **iTab** (`.itabdata`) | ✅ | ✅ |
| **LeafTab** (`.leaftab`) | ✅ | ✅ |
| **WeTab** (`.data`) | ✅ | ✅ |
| **Infinity** (`.infinity`) | ✅ | ✅ |

> 四种格式之间的转换都经过统一中间模型；如果目标格式不支持某些源格式专有内容，可选择额外下载恢复元数据。

---

## 🏗️ 架构说明

```
   源格式.parse()  ──→  NormalizedModel（统一中间格式）  ──→  目标格式.serialize()  ──→  目标文件
        iTab    │                                              │      LeafTab
     （未来X家）┘                                              └───── （未来X家）
```

- **NormalizedModel**（中间格式）是所有格式转换的桥梁
- 新增第 N 家插件 = 写 `parse`（它 → 中间格式）+ `serialize`（中间格式 → 它）两个函数
- 不用写 N×(N-1) 种组合，扩展成本极低

### 中间格式定义

```js
NormalizedModel = {
  schemaVersion: 1,
  scenarios: [
    { id, name, icon, color, shortcuts: [Shortcut] }
  ],
  preserved: [],  // 可选：源格式专有内容的原始数据
  losses: []       // 本次解析中无法直接映射的项目报告
}

Shortcut = {
  id, kind: 'link' | 'folder',
  title, url, icon,
  children: [Shortcut]   // folder 才有，link 为空
}
```

### 专有内容恢复

默认情况下，目标文件只包含链接和文件夹，源格式专有内容会被丢弃并在页面上统计提示。

勾选「保留无法直接转换的内容，稍后尝试恢复」后，网页会额外下载：

```text
目标备份文件
目标备份文件.tabmigrate-meta.json
```

再次转换时同时选择这两个文件，TabMigrate 会按原格式、分组名称、文件夹路径和项目位置尝试恢复。恢复不是绝对保证：元数据文件丢失、分组被删除或插件版本变化都可能导致部分内容无法恢复。

---

## 🤝 贡献新格式

欢迎 PR！步骤：

1. 在 `src/formats/` 下新建文件，例如 `myplugin.js`
2. 实现统一接口：

```js
(function () {
  const TM = window.TM;  // 中间格式辅助函数

  const myFormat = {
    id: 'myplugin',          // 唯一标识（小写）
    name: 'MyPlugin',        // 显示名
    fileExt: '.mybackup',    // 备份文件后缀
    description: 'MyPlugin 备份格式',

    // 从原始数据解析为中间格式
    parse(raw) {
      const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const model = TM.createModel();
      // ... 遍历 data，调用 TM.addScenario / TM.makeLink / TM.makeFolder
      return model;
    },

    // 从中间格式生成该格式字符串
    serialize(model) {
      // ... 生成返回字符串
      return JSON.stringify(result, null, 2);
    }
  };

  window.TabMigrate.register(myFormat);
})();
```

3. 在 `index.html` 的 `<script>` 区引入你的文件：
```html
<script src="src/formats/myplugin.js"></script>
```
4. 在 `README.md` 的支持格式表格里加上你的格式
5. 提交 PR 🎉

### 没有代码能力？

直接开一个 [Issue](https://github.com/)，附上：
- 你想转换的**两家插件名称**
- 各自的**备份文件样本**（可以脱敏，去掉隐私链接）

维护者会分析格式并补充转换逻辑。

---

## 🛠️ 本地开发

无需构建工具，纯静态文件：

```bash
# 方式一：直接打开
双击 index.html

# 方式二：本地起一个静态服务器（推荐，避免某些浏览器 file:// 限制）
python -m http.server 8080
# 然后访问 http://localhost:8080

# 运行无依赖回归测试
node tests/smoke.js
```

---

## 📄 许可证

[MIT](LICENSE) © TabMigrate Contributors
