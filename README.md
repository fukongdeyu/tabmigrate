# TabMigrate

> 新标签页插件备份转换工具，文件只在浏览器本地处理。

[![Demo](https://img.shields.io/badge/demo-GitHub%20Pages-blue)](https://fukongdeyu.github.io/tabmigrate/)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Quality](https://github.com/fukongdeyu/tabmigrate/actions/workflows/quality.yml/badge.svg)](https://github.com/fukongdeyu/tabmigrate/actions/workflows/quality.yml)

TabMigrate 可以把 iTab、LeafTab、WeTab 和 Infinity 的备份文件互相转换，方便更换新标签页插件时迁移书签和快捷方式。

## 隐私

- 转换在当前浏览器中完成。
- 文件不会上传到 TabMigrate 服务器。
- 项目不需要账号、后端或 API 密钥。
- 带有个人数据的备份文件不应提交到 GitHub。

## 支持格式

| 格式 | 文件后缀 | 读取 | 生成 |
| --- | --- | :---: | :---: |
| iTab | `.itabdata` | yes | yes |
| LeafTab | `.leaftab` | yes | yes |
| WeTab | `.data` | yes | yes |
| Infinity | `.infinity` | yes | yes |

转换以统一的中间模型为基础。链接和文件夹会尽量直接迁移；天气、待办、笔记、搜索引擎和插件组件等专有内容无法直接映射时，默认会提示损失。

需要尝试恢复专有内容时，勾选页面中的保留选项。工具会把这些数据写入目标备份中的 `__tabmigrate` 保留区，不再额外生成文件。下次用 TabMigrate 转换时，会自动尝试读取并恢复。

工具仍然可以读取旧版本生成的 `.tabmigrate-meta.json`，用于兼容以前的转换结果。目标插件重新导出备份时可能会删除不认识的保留区，因此直接使用 TabMigrate 生成的目标文件转换回来，恢复效果最好。

## 使用

1. 打开 [TabMigrate 在线版](https://fukongdeyu.github.io/tabmigrate/)，或直接打开仓库中的 `index.html`。
2. 选择或拖入备份文件。
3. 选择源格式和目标格式。
4. 点击“转换并下载”。
5. 在目标插件中导入下载的备份文件。

## 本地开发

项目没有构建步骤，也没有运行时依赖。可以直接打开 `index.html`，也可以启动静态服务器：

```bash
python -m http.server 8080
```

然后访问 `http://localhost:8080`。

运行语法检查和回归测试：

```bash
npm run verify
```

## 添加格式

格式适配器位于 `src/formats/`，每种格式实现 `parse(raw)` 和 `serialize(model)`，通过 `src/tabmigrate.js` 提供的统一中间模型完成互转。

新增格式时请同时补充：

- 真实备份样本或脱敏样本
- 解析和序列化测试
- README 的支持格式表

不要提交真实备份、Cookie、账号信息或临时签名地址。

## 许可证

[MIT](LICENSE)
