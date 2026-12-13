# 输出解析、数据导入与流式工具调用

[Engineering Lab](https://github.com/Maimai10808/engineering-lab) · AI-08 · `ai-08-output-parsers`

[学习笔记](docs/学习笔记.md) · [实验指南](docs/LEARNING_GUIDE.md) · [工具实现](src/modules/mini-cursor/)

```sh
pnpm install --frozen-lockfile
pnpm run format:check
pnpm run check
pnpm test
```

运行 `pnpm run format` 用 Prettier 统一排版，`pnpm run format:check` 只检查格式。学习文档、Agent 工作目录、构建产物和锁文件不参与格式化。

按 [.env.example](.env.example) 在本地设置测试密码与模型凭据。数据库实验使用 [MySQL Compose](compose.yaml)，在独立环境运行 `docker compose up -d`，待数据库就绪再执行 `pnpm run db:init`。模型调用可能产生费用。

工具实验仅使用专门的工作目录，先确认操作范围和写入内容。数据库卷、工作文件及本地凭据均不随仓库发布。
