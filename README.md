# TabMigrate

> 新标签页插件书签迁移工具 · 纯前端 · 免费开源 · 数据不出本机

[![GitHub Pages](https://img.shields.io/badge/demo-GitHub%20Pages-blue)](https://tabmigrate.github.io/)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

把你旧的新标签页插件（如 iTab）的书签/快捷方式备份，拖进网页，**浏览器本地**一键转换成另一家插件（如 LeafTab）的导入格式，自动下载。

**🔒 隐私优先**：所有转换在你的浏览器本地完成，文件不会上传到任何服务器。

---

## ✨ 特性

- **拖拽即用**：把 `.itabdata` / `.leaftab` 备份文件拖进网页，选好源/目标格式，点击转换，自动下载
- **纯前端**：无需后端、无需服务器，部署到 GitHub Pages 即永久免费可用
- **可扩展架构**：基于"中间格式"设计，新增一种插件格式只需写 2 个函数
- **开源协议友好**：MIT 许可证，任何人可免费使用、修改、分发

---

## 🚀 在线使用

访问 **[tabmigrate.github.io](https://tabmigrate.github.io/)**（部署后替换为你自己的用户名）

或者下载本仓库，直接双击 `index.html` 也能离线用。

---

## 📦 支持格式

| 格式 | 作为源（解析） | 作为目标（生成） |
|------|:---:|:---:|
| **iTab** (`.itabdata`) | ✅ | 🔜 计划中 |
| **LeafTab** (`.leaftab`) | 🔜 计划中 | ✅ |

> 想要更多格式？见下方「贡献新格式」。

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
  scenarios: [
    { id, name, icon, color, shortcuts: [Shortcut] }
  ]
}

Shortcut = {
  id, kind: 'link' | 'folder',
  title, url, icon,
  children: [Shortcut]   // folder 才有，link 为空
}
```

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
```

---

## 📄 许可证

[MIT](LICENSE) © TabMigrate Contributors
