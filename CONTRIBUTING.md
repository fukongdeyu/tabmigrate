# Contributing

感谢你愿意改进 TabMigrate。

## 开发前提

- Node.js 18 或更高版本
- 不需要安装运行时依赖

## 本地检查

```bash
npm run verify
```

项目是无构建步骤的静态站点。可以直接打开 `index.html`，或在仓库目录运行：

```bash
python -m http.server 8080
```

## 提交改动

1. 先创建一个主题明确的分支。
2. 修改后运行 `npm run verify`。
3. 新增格式时，同时补充解析、序列化和往返转换测试。
4. Pull Request 中说明数据格式来源、已知损失和测试结果。

请不要提交真实的个人备份文件、账号信息、Cookie、访问令牌或临时签名地址。
