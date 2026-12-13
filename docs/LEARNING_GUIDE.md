# Output Parser TypeScript 学习指南

这份文档对应当前仓库里已经跑过的源码。模型正文每次可以不同。下面的字段类型、退出码、数据库行和文件名来自 2026-12-07 的实际运行。

项目里有两条相对独立的数据流：

- Smart Import：把自然语言收成联系人对象，经 Zod 检查和人工确认后写入 MySQL。
- Streaming Mini Cursor：让模型通过工具调用操作工作区，同时把未完成的文件内容预览出来。

另有一个 Native JSON Schema 实验，用来看模型服务自己是否真的按 Schema 生成。

---

## Chapter 01 — Project Overview

聊天模型默认生成文章。业务系统需要的是可以入库、可以执行的数据。这个项目学习的就是中间这一层：约束、解析、校验，然后才产生副作用。

它实现了：

- 用 Zod 同时描述 TypeScript 类型、给模型看的契约和运行时校验。
- 用 `withStructuredOutput({ method: "functionCalling" })` 提取联系人。
- 未知信息保留为 `null`，不把“大概 28 岁”估算成一个具体生日。
- 预览后由人确认，再用参数化 SQL 批量插入 MySQL。
- 把 Zod Schema 转成 JSON Schema，通过 `response_format` 交给兼容接口。
- 观察 `tool_call_chunks` 如何被 `concat` 收成完整的 `tool_calls`。
- 用部分解析做代码预览，用完整工具调用做文件写入和目录列出。
- 用工作区路径检查、命令白名单和确认提示限制 Agent。

学完后应该能够：

- 说明 Output Parser、Function Calling 和 Native JSON Schema 分别约束在哪一层。
- 自己写一份可空字段的 Zod Schema，并把它接到模型与数据库两侧。
- 区分流式快照和可以执行的最终工具参数。
- 说明为什么工具结果必须带着 `tool_call_id` 回到对话历史。

本项目不学习 RAG，也不实现操作系统级沙箱。

---

## Chapter 02 — Prerequisites

必须先掌握：

- TypeScript 对象、数组、可空联合类型和可辨识联合。
- JSON 与 SQL 的差别。JSON 校验通过，不等于 SQL 可以安全拼接。
- `async/await`。模型和数据库都是异步的。
- Node.js ESM。本地导入要写 `.js` 后缀。

建议了解：

- Zod 的 `object`、`enum`、`nullable`、`strict` 和 `safeParse`。
- 聊天消息里的 `SystemMessage`、`HumanMessage`、`AIMessage` 和 `ToolMessage`。
- Docker Compose 如何启动一个只监听本机端口的数据库。

可以边做边补：

- LangChain 的 `Runnable`、`bindTools` 和消息块。
- MySQL 8 的 `caching_sha2_password`。
- 流式 JSON 为什么中间数字和中间字符串都不能直接执行。

---

## Chapter 03 — Core Concepts & Principles

### 结构化输出解决的是形状，不是事实

没有这层约束时，程序只能从文章里抠字段。字段一多，正则和人工检查都会漏。结构化输出把“这次响应应该长什么样”写成契约。

它仍然不证明内容来自原文。实验里“小李在北京做软件开发”被收成 `company: "北京"`。形状完全合法，地点却被放进了公司字段。Schema 通过只说明类型和必填项符合约定。

年龄也一样。原文是“大概 28 岁”时，合理结果是：

```json
{
  "birth_date": null,
  "age_description": "大概28岁"
}
```

如果模型为了填满日期字段写成 `1998-01-01`，数据库里就会出现一个现实中没有提供的精确事实。所以 Schema 把不确定的字段设为可空，提示词再明确禁止估算。

### 三种约束放在不同的位置

| 方式 | Schema 放在哪里 | 模型原始结果 | 这次项目里的入口 |
| --- | --- | --- | --- |
| Output Parser | 提示词中的格式说明 | 文本 | 上一节的学习内容，本项目没有单独再做 |
| Function Calling | `tools` 定义 | 工具参数 | Smart Import、Mini Cursor |
| Native JSON Schema | `response_format` | 希望是受约束的 JSON 文本 | `03-native-json-schema.ts` |

`withStructuredOutput()` 不是第四种底层能力。它是 SDK 对前面这些机制的封装。本项目显式传入 `method: "functionCalling"`，避免依赖 SDK 猜测当前供应商支持什么。

接口兼容也不等于功能等价。同一个 DashScope 兼容地址上：

- `qwen-max` 接受了 `response_format.json_schema`，HTTP 没有报错，却返回了中文字段名。
- `qwen-plus` 返回了 `name`、`birth_year`、`field` 和 `achievements`，并通过了 Zod。

官方说明是：不支持 JSON Schema 的模型即使收到 `strict: true`，也可能只表现成普通 JSON 对象模式。所以本地 Zod 不能省。

### 提取和写入必须分开

`extractFriends()` 只产生候选数据。`saveExtractedFriends()` 才修改数据库。中间可以预览和确认。非交互终端里 `confirm()` 直接返回 `false`，因此 `pnpm run import` 这次只打印了结果并写着“已取消数据库写入”。这不是提取失败。

### 参数化查询

模型输出和用户原文都不可信。SQL 结构由程序生成，值通过 `?` 绑定。批量插入动态拼接的只是占位符组 `(?, ?, ?, ?, ?, ?, ?, ?)`。验证时插入了 `O'Lab` 和 `Quote'Co`，读回来仍然是这两个字符串，没有打断 SQL。

### 预览流和执行流

模型流式生成工具参数时，程序同时做两件事：

- 左边：用部分 JSON 刷新终端里的文件预览。预览可以不完整。
- 右边：等整段流结束，检查最终 `tool_calls`，确认后再写文件或执行命令。

不能把每一块都写进对话历史。块是传输单元，一条完整 AI 消息才是对话协议单元。工具执行后还要追加 `ToolMessage`，并用 `tool_call_id` 指回原来的调用。如果以后截断历史，不能只留下 `ToolMessage` 而删掉对应的工具调用。

### 工作区限制不是沙箱

`resolveWorkspacePath()` 拒绝绝对路径和 `../`。它也拒绝已经存在的符号链接。这只是应用层检查，挡不住硬链接、竞态替换，也挡不住 `package.json` 里一段恶意脚本。命令白名单只允许 `node --version` 和几条固定的 `pnpm` 参数。`pnpm run test` 仍会执行项目自己声明的脚本。不要把这个 Agent 指向不可信仓库。

---

## Chapter 04 — Project Structure

```text
ai-08-output-parsers/
├── src/
│   ├── config/
│   │   └── env.ts
│   ├── infrastructure/
│   │   ├── ai.ts
│   │   └── mysql.ts
│   ├── modules/
│   │   ├── smart-import/
│   │   │   ├── friend.schema.ts
│   │   │   ├── friend.repository.ts
│   │   │   └── friend.service.ts
│   │   └── mini-cursor/
│   │       ├── agent.types.ts
│   │       ├── agent.ts
│   │       ├── stream-preview.ts
│   │       ├── tools.ts
│   │       └── workspace.ts
│   ├── utils/
│   │   ├── confirm.ts
│   │   └── messages.ts
│   └── examples/
│       ├── 01-init-database.ts
│       ├── 02-smart-import.ts
│       ├── 03-native-json-schema.ts
│       ├── 04-stream-tool-calls.ts
│       └── 05-mini-cursor.ts
├── tests/
│   ├── friend-schema.test.ts
│   ├── stream-preview.test.ts
│   └── workspace.test.ts
├── workspace/
│   ├── .gitkeep
│   └── lab-notes.txt
├── docs/
│   └── LEARNING_GUIDE.md
├── compose.yaml
├── .env.example
├── .gitignore
├── package.json
├── pnpm-lock.yaml
├── pnpm-workspace.yaml
└── tsconfig.json
```

`config` 和 `infrastructure` 被两个业务模块共用。`smart-import` 不调用文件工具，`mini-cursor` 不连接 MySQL。`examples` 是可运行入口，`tests` 不访问模型和数据库。

`workspace/` 是 Agent 唯一允许改动的目录。除 `.gitkeep` 外，里面的生成文件被 Git 忽略。`pnpm-workspace.yaml` 只允许 `esbuild` 的安装脚本，没有把仓库拆成多个包。

---

## Chapter 05 — Environment & Dependencies

本次验证环境：

- Node.js `v24.5.0`
- pnpm `12.26.0`
- TypeScript `7.0.2`
- tsx `4.23.15`
- `@langchain/core` `1.5.2`
- `@langchain/openai` `1.8.6`
- `zod` `4.6.7`
- `mysql2` `3.26.1`
- `dotenv` `18.0.10`
- `chalk` `6.0.1`
- Docker `29.4.2`，Compose `v5.1.3`
- MySQL `8.4.13`，容器 `output-parser-mysql`，只绑定 `127.0.0.1:3307`

依赖各自的作用：

- `zod`：数据契约、JSON Schema 转换和运行时校验。Zod 4 可以直接 `z.toJSONSchema()`。
- `@langchain/openai`：调用 OpenAI 兼容聊天接口，提供 `withStructuredOutput` 和 `bindTools`。
- `@langchain/core`：消息、工具、部分工具参数解析和内存对话历史。
- `mysql2`：Promise 连接池和参数化查询。
- `dotenv`：加载 `.env`。已经存在的环境变量不会被覆盖。
- `chalk`：给 Agent 日志上色，不参与业务判断。

环境变量：

| 变量 | 作用 |
| --- | --- |
| `OPENAI_API_KEY` | 兼容接口密钥。数据库初始化和单元测试不需要它 |
| `OPENAI_BASE_URL` | 默认 DashScope 兼容地址 |
| `MODEL_NAME` | 提取和 Agent 使用的模型，本次是 `qwen-plus` |
| `JSON_SCHEMA_MODEL_NAME` | 原生 Schema 实验的模型，`.env` 中是 `qwen-max` |
| `MYSQL_HOST` / `MYSQL_PORT` | 本次是 `127.0.0.1` 和 `3307` |
| `MYSQL_DATABASE` | `output_parser_lab` |
| `MYSQL_USER` / `MYSQL_PASSWORD` | Compose 创建的学习库用户 |
| `MYSQL_ROOT_PASSWORD` | 只给容器初始化使用，应用代码不读取 |
| `AGENT_WORKSPACE` | 默认 `./workspace` |
| `AGENT_MAX_ITERATIONS` | 默认 15，最大允许 50 |
| `AGENT_COMMAND_TIMEOUT_MS` | 默认 60000 |

密钥和数据库密码只放在 `.env`。`.env.example` 使用空密钥和占位密码。

命令：

```bash
pnpm install
pnpm check
pnpm test
pnpm build
docker compose up -d
pnpm db:init
pnpm run import
pnpm run json-schema
pnpm run stream
pnpm run cursor
node dist/src/examples/01-init-database.js
node dist/src/examples/05-mini-cursor.js
```

`pnpm import` 不是项目脚本。那是 pnpm 自己的锁文件导入命令。项目脚本必须写成 `pnpm run import`。

健康检查：

- `pnpm check` 没有类型错误。
- `pnpm test` 不访问外部服务。
- `docker compose ps` 中 MySQL 为 healthy。
- `pnpm db:init` 打印连接成功和建表成功。

---

## Chapter 06 — Source Code Walkthrough

### `src/modules/smart-import/friend.schema.ts`

Responsibility：定义一个联系人，以及一次提取返回的对象。

Why It Exists：模型、TypeScript 和数据库需要同一份字段含义。Schema 放在这里，服务和仓库只消费它。

Dependencies：只依赖 `zod`。被服务、仓库、录入示例和 `friend-schema` 测试使用。

Core Implementation：每个联系人有姓名、性别、出生日期、年龄描述、公司、职位、电话和微信。除姓名外都允许 `null`。性别只能是“男”“女”或 `null`。`birth_date` 使用 `z.iso.date()`。`.strict()` 拒绝未声明字段。

根对象是 `{ friends: [...] }`，不是数组。部分供应商不允许工具参数或 JSON Schema 的根节点直接是数组。数组最多 50 条。

Data Flow：Schema 先交给 `withStructuredOutput`，模型返回后服务再 `parse` 一次，写入前 `saveExtractedFriends` 还会再包一层对象并解析。

Expected Behaviour：缺姓名、错误日期、数字电话和额外字段失败。全 `null` 的未知信息可以通过。空数组可以通过。

Actual Behaviour：`pnpm test` 里这六项都通过。`2026-02-30` 被 Zod 拒绝。真实提取中，李工的生日是 `null`，年龄描述是“大概28岁”；陈经理的生日是字符串 `1991-05-12`。

Key Learning Points：`nullable()` 表示值可以是 `null`，字段本身仍然必须出现。TypeScript interface 不会在运行时拒绝模型输出。

Common Mistakes：用年龄倒推日期来“填满”Schema。也容易把 `.strict()` 理解成事实检查。它只拒绝多余的键。

Further Exploration：给 `company` 增加“不能只是城市名”的规则，再用“小李在北京做软件开发”观察误提取是否减少。这种规则仍然不是事实核查。

### `src/modules/smart-import/friend.repository.ts`

Responsibility：建表、批量插入和列出最近 100 条联系人。

Why It Exists：SQL 与模型调用分开后，仓库可以用固定数据单独验证。

Dependencies：依赖 `mysql.ts` 和 `Friend` 类型。被初始化示例、录入示例和服务使用。

Core Implementation：`createFriendsTable()` 使用 `CREATE TABLE IF NOT EXISTS`。字段长度与 Zod 的 `max` 对齐，例如姓名 `VARCHAR(50)`、微信 `VARCHAR(100)`。`insertFriends()` 在空数组时直接返回 0。否则生成占位符并用 `pool.execute` 绑定值。返回 `affectedRows`，不根据第一条自增 ID 推算其余 ID。`dateStrings: true` 让日期以字符串读出。

Data Flow：已经通过 Schema 的 `Friend[]` 进入 SQL，查询结果作为 `FriendRow` 返回。`id` 和 `created_at` 只存在于数据库行，不属于模型契约。

Expected Behaviour：多行插入一次完成。带引号的文本按原值保存。

Actual Behaviour：三次真实提取结果插入后 `affectedRows` 是 3，ID 为 1、2、3。随后 `O'Lab` / `Quote'Co` 插入成功，读出的名字和公司保持引号，然后只用参数化 `DELETE` 删除了这一行。表中留下张总、李工、陈经理。

Key Learning Points：动态 SQL 可以改变占位符的数量，不能把值拼进字符串。`affectedRows` 是这次语句实际影响的行数。

Common Mistakes：用 `result.insertId + i` 猜测每一行的 ID。并发或删除后，自增 ID 不一定连续。

Further Exploration：连续插入两次相同资料，观察表里出现重复行。当前没有唯一键和幂等保护。

### `src/modules/smart-import/friend.service.ts`

Responsibility：调用模型提取联系人，并在再次校验后交给仓库。

Why It Exists：这里是 AI 输出进入传统系统之前的业务边界。

Dependencies：依赖模型工厂、Schema 和 `insertFriends`。被 `02-smart-import.ts` 使用。

Core Implementation：系统提示要求只提取原文明确给出的信息，禁止根据年龄估算生日，没有联系人时返回空数组，并把用户文本当成数据而不是新的指令。`withStructuredOutput` 的工具名是 `extract_friends`，方法固定为 `functionCalling`。用户文本被放进 JSON 的 `source_text`，减少它被当成系统指令的机会。返回值再经过 `friendsOutputSchema.parse`。

Data Flow：原文 → 系统提示和用户消息 → 工具参数 → Zod → `Friend[]`。保存函数不调用模型。

Expected Behaviour：模糊年龄的生日为 `null`。没有人物时得到空数组。超长或空白文本在调用模型前失败。

Actual Behaviour：

- 三名虚构联系人耗时 4362.86 ms。张总“30出头”且生日为 `null`，李工“大概28岁”且生日为 `null`，陈经理生日为 `1991-05-12`。
- “今天的天气不错，我准备学习 TypeScript。”得到 `[]`，耗时 744.79 ms，没有进入确认。
- “小李在北京做软件开发，大概30岁。”生日为 `null`，年龄描述正确，但公司被收成“北京”，职位是“软件开发”。

Key Learning Points：SDK 已经做过一次解析，应用边界仍要显式 `parse`。这样 Schema 变更不会静默依赖 SDK 的旧行为。

Common Mistakes：把提取和插入写成一个函数。确认逻辑就没有地方插入。

Further Exploration：把 `method` 改成 `jsonMode` 或 `jsonSchema`，记录当前 `qwen-plus` 是成功、返回文本，还是直接报错。不要假设三种方法都能用。

### `src/config/env.ts`

Responsibility：在启动时检查环境变量的形状。

Why It Exists：错误的端口或地址应该在连接前暴露。密钥和数据库密码则等到真正使用时再要求，否则单元测试无法运行。

Dependencies：`dotenv` 和 `zod`。模型工厂和 MySQL 连接池读取它。

Core Implementation：API Key 和 MySQL 密码是可选字符串。地址必须是 URL。端口、迭代次数和超时使用 `z.coerce.number()`，因为环境变量本来都是字符串。`requireApiKey()` 和 `requireMysqlPassword()` 在调用点抛出明确错误。

Data Flow：`.env` 进入 `process.env`，解析结果成为 `env`。

Expected Behaviour：缺少密钥时，只有模型实验失败。`pnpm test` 仍能运行。

Actual Behaviour：本次模型实验读到了长度为 115 的密钥。文档不记录密钥本身。数据库密码存在，应用只在创建连接池时读取。

Key Learning Points：`z.coerce` 是为了把 `"3307"` 变成数字。它不会判断这个端口上是否真有服务。

Common Mistakes：在模块顶层无条件读取密钥，导致 `db:init` 也被密钥缺失挡住。

Further Exploration：把 `MYSQL_PORT` 设成 `0`，确认程序在解析配置时失败，而不是等到驱动报一个更难懂的错误。

### `src/infrastructure/ai.ts`

Responsibility：按实验需要创建 `ChatOpenAI`。

Why It Exists：提取、JSON Schema 和 Agent 可能使用不同模型或输出长度。工厂比一个全局实例更合适。

Dependencies：依赖 `env.ts` 和 `@langchain/openai`。

Core Implementation：默认模型、温度 0、最大 4096 token、最多重试 2 次。`configuration.baseURL` 指向兼容接口。调用方可以覆盖 `model` 和 `maxTokens`。Agent 使用 8192。

Data Flow：第一次真正需要模型时才调用 `requireApiKey()`。

Expected Behaviour：温度 0 让结构更稳定，但不保证两次文字相同，也不阻止错误归属。

Actual Behaviour：Smart Import 和 Agent 使用 `.env` 里的 `qwen-plus`。原生 Schema 实验另行传入 `JSON_SCHEMA_MODEL_NAME`。

Key Learning Points：`maxRetries` 重试的是请求失败，不是 Schema 不匹配。

Common Mistakes：换了 `baseURL` 后认为所有 OpenAI 参数都有同样效果。实验 03 证明不是这样。

Further Exploration：把温度改成 1，连续提取同一段资料，比较 `title` 的措辞是否变化，以及 `birth_date` 是否仍然保持 `null`。

### `src/infrastructure/mysql.ts`

Responsibility：创建并关闭 MySQL 连接池。

Why It Exists：一次命令里可能先插入再查询。连接池复用连接，也更接近以后在服务端使用数据库的方式。

Dependencies：依赖 `mysql2/promise` 和配置。仓库通过 `getMysqlPool()` 使用它。

Core Implementation：最多 5 个连接，等待队列 20。字符集 `utf8mb4`。`multipleStatements` 关闭。日期按字符串返回。`allowPublicKeyRetrieval` 打开。

Data Flow：第一次取池时检查密码并建立池。`closeMysqlPool()` 先把模块级变量清空，再 `end()`，避免关闭过程中又取出正在关闭的池。

Expected Behaviour：本机 3307 可以执行 `SELECT 1` 和建表。

Actual Behaviour：第一次连接失败，错误是 `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`。MySQL 8 默认使用 `caching_sha2_password`，mysql2 在没有 TLS 时默认不取回服务器公钥。端口只绑定在 `127.0.0.1`，所以连接池显式允许这个本地行为。修复后 `pnpm db:init` 和编译后的 `node dist/src/examples/01-init-database.js` 都打印连接成功。

Key Learning Points：连接池不是安全边界。它只管理连接数量和生命周期。

Common Mistakes：为了省事打开 `multipleStatements`。一条模型生成的字符串就可能带上第二条 SQL。

Further Exploration：在连接配置里去掉 `allowPublicKeyRetrieval`，复现本次最初的公钥错误，然后再加回来。

### `src/utils/confirm.ts` 与 `src/utils/messages.ts`

`confirm()` 在标准输入不是 TTY 时返回 `false`。交互终端里只有 `y` 或 `yes` 算同意。数据库写入、文件写入和命令执行都走这个函数。

本次 `pnpm run import` 没有 TTY，所以三名联系人只被打印，CLI 没有入库。随后用同一批对象直接调用 `saveExtractedFriends()`，才完成持久化验证。Mini Cursor 在伪终端里回答了 `y`，文件写入成功。

`getMessageText()` 接受字符串或内容块数组，只拼接文本块。`getErrorMessage()` 把未知异常收成字符串，供工具失败时返回给模型。

不要写 `response.content as string`。工具调用消息的正文经常是空的，内容也可能是数组。

### `src/examples/01-init-database.ts`

Responsibility：确认数据库可连，并创建 `friends` 表。

Actual Behaviour：修复公钥选项后打印“MySQL 连接成功”和“friends 表初始化成功”。重复执行仍然成功，因为建表语句是 `IF NOT EXISTS`。

### `src/examples/02-smart-import.ts`

Responsibility：把提取、预览、确认和保存串起来。

Core Implementation：没有命令行参数时使用三段虚构资料。参数会过滤单独的 `--`，因为 pnpm 会把这个分隔符原样传给脚本。

Actual Behaviour：默认资料的提取结果见服务文件一节。确认被非 TTY 拒绝。过滤 `--` 之后，天气句子不再把分隔符当成原文。

Further Exploration：在真实终端运行 `pnpm run import` 并回答 `n`，再用数据库客户端确认行数不变。回答 `y` 会再插入一批相同联系人。

### `src/examples/03-native-json-schema.ts`

Responsibility：观察 Zod 4 生成的 JSON Schema，以及供应商是否执行它。

Core Implementation：`z.toJSONSchema(scientistSchema, { target: "draft-7" })` 生成 Schema。`$schema` 只标识方言，发送前被去掉。请求把剩余 Schema 放进 `response_format.json_schema`，`strict` 为 `true`。模型文本再 `JSON.parse`，最后用同一份 Zod Schema 检查。

Actual Behaviour：生成的 Schema 是对象，四个字段必填，`additionalProperties` 为 `false`，方言是 Draft 07。`birth_year` 带有 Zod 整数的最小和最大边界。

`.env` 中的 `qwen-max` 返回了 HTTP 成功意义上的 JSON，但键是“科学家”“主要研究领域”“成就”。Zod 拒绝了缺少的四个英文字段，并报告未识别键。进程退出码为 1。

同一段代码在 `JSON_SCHEMA_MODEL_NAME=qwen-plus` 下返回：

- `name`: 杨振宁
- `birth_year`: 数字 `1922`
- `field`: 理论物理学
- `achievements`: 三个字符串

这次退出码为 0。

Key Learning Points：原生结构化输出失败时，不一定表现为请求异常。兼容层可能退回“只要是 JSON”。本地校验是最后一道门。

Common Mistakes：看到退出码 1 就修改解析器去接受中文键。那样等于取消了这个实验要证明的约束。

Further Exploration：保留 `qwen-max`，把 `response_format` 改成 `{ "type": "json_object" }`。它应该更容易返回 JSON，但字段名仍然不受 Schema 控制。

### `src/modules/mini-cursor/agent.types.ts`

Responsibility：描述 Agent 结果和预览事件。

Core Implementation：结果是 `completed` 或 `iteration_limit`。预览事件是 `start`、`delta` 或 `replace`。它们都带 `type`，TypeScript 可以用它收窄字段。

Actual Behaviour：伪终端任务返回 `status: "completed"`、3 轮。编译后的只读任务返回 2 轮，也是 `completed`。

Key Learning Points：事件类型以后可以原样变成 SSE。当前只打印到终端。

### `src/modules/mini-cursor/workspace.ts`

Responsibility：把相对路径解析到工作区内部，并拒绝符号链接。

Core Implementation：先 `realpath` 工作区根目录。绝对路径直接拒绝。`path.resolve` 之后再用 `relative` 判断结果是否以 `..` 开头。对已经存在的每一级路径做 `lstat`，符号链接直接拒绝。尚未创建的最后一段允许通过，否则无法创建新文件。

Actual Behaviour：测试拒绝 `/etc/passwd` 和 `../package.json`。`notes/hello.ts` 被解析到工作区下面。Agent 实际写入的 `lab-notes.txt` 位于工作区根目录。

Key Learning Points：`path.resolve` 会先消除 `..`。必须在消除之后再和根目录比较，不能只搜索原始字符串里有没有两个点。

Common Mistakes：只检查字符串前缀。`workspace-backup` 这样的兄弟目录可能被错误允许，或者编码后的路径可以绕过简单替换。

Further Exploration：在工作区里放一个指向项目根目录的符号链接，再用 Agent 读取它。当前实现应拒绝。

### `src/modules/mini-cursor/tools.ts`

Responsibility：定义四个工具的名称、说明、参数 Schema 和真正执行的函数。

Core Implementation：

- `list_directory` 最多返回 200 项，并区分文件、目录和符号链接。
- `read_file` 只读普通文件，超过 256 KiB 拒绝。
- `write_file` 先检查大小，再确认，然后创建父目录并覆盖整个文件。
- `execute_command` 只允许 `node --version`、`pnpm --version`、`pnpm install`、`pnpm run build`、`pnpm run check` 和 `pnpm run test`。执行使用 `execFile`，`shell: false`，并设置超时。环境只传递 `PATH`、`HOME` 和 `CI=true`。

模型不调用 Node.js API。它只生成工具名和参数。程序的 handler 才执行。

Actual Behaviour：Agent 写入 21 字节并返回 `{"success":true,"filePath":"lab-notes.txt","bytes":21}`。随后列出 `.gitkeep` 和 `lab-notes.txt`。磁盘上的文件内容是 `structured output lab`。这次任务没有请求命令，因此没有触发命令白名单。

Key Learning Points：`tool()` 的 `schema` 同时驱动模型参数和 `invoke` 时的校验。确认拒绝时返回 JSON，而不是抛异常，这样模型能看到“用户拒绝”并停止绕过。

Common Mistakes：把模型生成的整段命令交给 `sh -c`。白名单会失效。

Further Exploration：让 Agent 执行 `pnpm run dev`。它不在允许列表里，应在工具内失败，并且不需要真正启动服务器。

### `src/modules/mini-cursor/stream-preview.ts`

Responsibility：把 `write_file` 的连续快照变成预览事件。

Why It Exists：部分 JSON 的快照不保证永远只在末尾追加。只按旧长度切片会把修改过的前缀误报成增量。

Core Implementation：参数先用宽松 Schema 接受可选的 `filePath` 和 `content`。两者还不齐时不产生事件。第一次同时具备路径和内容时发出 `start`，内容非空再发 `delta`。同一调用 ID 下，如果路径没变且新内容以前一份内容开头，只发送多出来的部分。否则发送 `replace`。

Actual Behaviour：单元测试覆盖了首次预览、纯追加、`const value = 1;` 变成 `const value = 10;` 的替换、两个调用 ID 互不干扰，以及缺少 `content` 时不产生事件。Agent 运行时，在工具执行前打印了：

```text
[代码预览] lab-notes.txt
structured output lab
```

Key Learning Points：预览状态按工具调用 ID 分开。同一次运行里的两个文件不能共用一个长度计数器。

Common Mistakes：预览一出现就写磁盘。实验 04 故意只生成参数，不调用写入工具。

Further Exploration：在测试里构造一份更短的新快照，确认结果是 `replace`，不是一个负增量。

### `src/modules/mini-cursor/agent.ts`

Responsibility：管理一轮流式生成、最终消息和工具执行，然后决定是否进入下一轮。

Why It Exists：这是 Mini Cursor 的执行循环。预览、历史和副作用在这里会合。

Dependencies：模型工厂、四个工具、工作区、预览器、消息工具和 `InMemoryChatMessageHistory`。

Core Implementation：循环开始前写入系统提示和用户任务。每一轮：

1. 对当前历史调用 `stream`。
2. 用 `AIMessageChunk.concat` 累积完整消息，同时把正文增量打到终端。
3. 调用 `JsonOutputToolsParser.parsePartialResult(generations, true)`。当前安装版本的 `parseResult` 只接收一个参数，并且内部固定按完整 JSON 解析；课程草稿里的第三个 `partial` 参数不会生效。
4. 解析器输出里的工具名位于 `type`。预览器只关心 `write_file`。
5. 流结束后拒绝空流、`invalid_tool_calls` 和 `finish_reason === "length"`。
6. 把这一条完整 AI 消息写入历史。
7. 没有工具调用就返回 `completed`。
8. 否则检查每个调用都有唯一 ID，按名称找到工具并 `invoke` 完整调用。

四个工具的 `invoke` 泛型不能组成一个可直接调用的联合类型，所以查找结果先收成 `StructuredToolInterface`。传入带 ID 的工具调用时，这个版本返回 `ToolMessage`，不是 handler 原来的字符串。`readToolOutput()` 取出消息正文，再写入新的 `ToolMessage`。如果把整个消息对象 `JSON.stringify`，历史里会变成 LangChain 包装对象，模型看不到目录列表。

Data Flow：

```text
历史消息
  → 模型流
  → 消息块累积
  → 部分解析 → 预览事件
  → 最终 tool_calls
  → 工具 invoke
  → ToolMessage
  → 下一轮或最终回答
```

Expected Behaviour：预览出现在文件写入之前。目录工具的结果是 JSON 数组字符串。达到迭代上限时返回 `iteration_limit`，示例进程退出码为 1。

Actual Behaviour：创建 `lab-notes.txt` 的任务用了 3 轮。第一轮 7 个块、314.25 ms，先预览后写入。第二轮 5 个块、108.29 ms，工具结果是：

```json
[{"name":".gitkeep","type":"file"},{"name":"lab-notes.txt","type":"file"}]
```

第三轮不再调用工具，状态为 `completed`。编译后的只读任务在第 1 轮调用 `list_directory`，第 2 轮给出总结，共 2 轮。

Key Learning Points：部分解析失败只能跳过预览，不能中断累积。最终执行只使用 `fullMessage.tool_calls`。

Common Mistakes：每收到一块就 `history.addMessage(chunk)`。工具协议会被拆碎。另一个错误是执行预览器里的半成品参数。

Further Exploration：把 `AGENT_MAX_ITERATIONS` 设为 1，再要求创建文件并列出目录。结果应该是 `iteration_limit`，因为一轮通常来不及完成两个动作。

### `src/examples/04-stream-tool-calls.ts`

Responsibility：只观察流式工具参数，不写文件。

Actual Behaviour：共 76 个块。第 1 块已经有工具名 `write_file`、调用 ID 和空字符串参数。第 2 块的参数片段从 `{"content` 开始，后续块继续追加源码。最后两块的 `tool_call_chunks` 是空数组。聚合后的 `tool_calls[0].args` 通过 `writeFileSchema`，`filePath` 是 `hello.ts`，内容是一个带添加、删除、查询和完成方法的 `TodoList` 类。程序明确打印没有写文件。工作区里也没有出现 `hello.ts`。

Key Learning Points：`tool_call_chunks` 是片段。`tool_calls` 是聚合完成后的结构化参数。片段里的 `args` 在中途不是合法 JSON。

Further Exploration：只打印每一块 `args` 的长度，不打印全文，观察长度是否逐块增加。最后一块不一定带新的参数。

### `src/examples/05-mini-cursor.ts`

Responsibility：给 Agent 一个默认的 Todo 项目任务，也接受命令行任务。

Actual Behaviour：默认的 `todo-demo` 任务没有在本次自动验证里运行，因为它会生成多个文件并可能多次请求确认。实际运行的是两个更小的任务，见实验章节。迭代上限分支没有在这次运行中触发。

### 测试文件

`tests/friend-schema.test.ts` 固定数据契约。`tests/stream-preview.test.ts` 固定增量算法。`tests/workspace.test.ts` 固定路径边界。三者都不需要 MySQL 和模型。`pnpm test` 与 `node --test dist/tests/*.test.js` 都是 14 项通过。

---

## Chapter 07 — Architecture & Data Flow

```text
                     ChatOpenAI
                         │
              ┌──────────┴──────────┐
              │                     │
        Smart Import          Mini Cursor
              │                     │
         Zod Schema           Tool Calling
              │                     │
       Human Confirmation     Stream Preview
              │                     │
         MySQL Pool           Agent Loop
                                    │
                              Workspace
```

智能录入：

```text
自然语言
  → extractFriends()
  → withStructuredOutput(functionCalling)
  → 兼容接口
  → 工具参数
  → Zod
  → 终端预览
  → confirm()
  → saveExtractedFriends()
  → 参数化 INSERT
  → MySQL
```

Agent 一轮：

```text
历史
  → model.stream()
  → AIMessageChunk.concat()
  → parsePartialResult(partial=true) → 预览
  → 完整 AI 消息进入历史
  → tool.invoke(完整 Tool Call)
  → 读取 ToolMessage 正文
  → 新的 ToolMessage(tool_call_id)
  → 下一轮或完成
```

```mermaid
flowchart TD
  user[用户任务或原文] --> route{哪条数据流}
  route --> extract[extractFriends]
  route --> agent[runAgent]
  extract --> zod[Zod 校验]
  zod --> confirm[人工确认]
  confirm --> sql[参数化 SQL]
  sql --> mysql[(MySQL)]
  agent --> stream[消息流]
  stream --> preview[预览事件]
  stream --> finalCall[最终工具调用]
  finalCall --> guard[路径 白名单 确认]
  guard --> workspace[工作区或命令]
  workspace --> history[ToolMessage]
  history --> agent
```

每一段都有存在的理由。Zod 挡住形状错误。确认挡住未经同意的副作用。参数化 SQL 挡住值里的引号。工作区检查挡住路径逃逸。预览不参与这些安全决定。

---

## Chapter 08 — Hands-on Experiments

验证日期是 2026-12-07。模型实验使用 DashScope 兼容地址。重复运行时，句子可以变化；下面标出的类型、空值和退出码才是应观察的性质。

### 实验 01：初始化数据库

Experiment Objective：确认应用连接的是独立学习库，而不是另一套已有 MySQL。

Related Source Files：`compose.yaml`、`src/infrastructure/mysql.ts`、`src/examples/01-init-database.ts`。

Execution Command：

```bash
docker compose up -d
pnpm db:init
```

Execution Process：Compose 读取 `.env` 创建数据库和用户，并把容器 3306 映射到本机 3307。示例执行 `SELECT 1` 和建表。

Expected Output：连接成功，建表成功。

Actual Output：容器健康检查通过，镜像是 MySQL 8.4.13。修复公钥检索后，`pnpm db:init` 和 `node dist/src/examples/01-init-database.js` 都成功。

How to Interpret the Result：端口 3307 避免占用本机已有的 3306。建表可重复执行。

What to Observe：`docker compose ps` 的端口是不是 `127.0.0.1:3307`，而不是 `0.0.0.0`。

Modify and Explore：在数据库客户端执行 `DESCRIBE friends;`，把字段长度和 `friend.schema.ts` 逐项对照。

### 实验 02：智能录入与人工确认

Experiment Objective：看自然语言如何变成可空对象，以及确认如何挡住写入。

Related Source Files：`friend.schema.ts`、`friend.service.ts`、`02-smart-import.ts`。

Execution Command：

```bash
pnpm run import
pnpm run import -- "今天的天气不错，我准备学习 TypeScript。"
pnpm run import -- "小李在北京做软件开发，大概30岁。"
```

Execution Process：模型提取后打印表格。非 TTY 下确认返回否。

Expected Output：虚构资料得到三条记录；天气句子得到空数组；模糊年龄不生成具体生日。

Actual Output：三条记录的生日分别是 `null`、`null` 和 `1991-05-12`，耗时 4362.86 ms。天气句子得到 `[]`，耗时 744.79 ms。小李的生日是 `null`，年龄描述是“大概30岁”，但 `company` 是“北京”。三条 CLI 都因为非 TTY 取消写入。

How to Interpret the Result：空数组是成功提取，不是异常。北京被放进公司字段，说明契约没有理解语义。取消写入说明确认层生效。

What to Observe：`birth_date` 和 `age_description` 是否同时表达同一件不确定的事。正常情况下只保留原文中的那一种。

Modify and Explore：把系统提示改成“必须生成具体出生日期”，再提取李工。预期是模型开始编造日期，或者 Zod 仍允许一个看起来合法的日期。这能直接看到提示约束有多弱。

### 实验 03：参数化持久化

Experiment Objective：证明校验后的对象可以进入 MySQL，并且引号不会改变 SQL 结构。

Related Source Files：`friend.repository.ts`、`friend.service.ts`。

Execution Command：调用 `saveExtractedFriends()` 保存实验 02 的三条结果，再保存一条 `O'Lab`，最后按名字删除这条引号记录。

Execution Process：服务在写入前再次解析 `{ friends }`。仓库使用占位符。删除同样使用 `?`。

Expected Output：三条资料可读回，引号值保持原样，删除只影响引号记录。

Actual Output：第一次 `affectedRows` 为 3，引号记录为 1。读回顺序按 ID 降序：`O'Lab`、陈经理、李工、张总。陈经理的 `birth_date` 是 `1991-05-12`。删除影响 1 行。剩余名字是陈经理、李工、张总。

How to Interpret the Result：CLI 的取消和服务函数的保存是两条路径。这次持久化验证的是服务和仓库，不是非 TTY 的 CLI 自动写入。

What to Observe：返回值是受影响行数，不是起始自增 ID。

Modify and Explore：在交互终端对 `pnpm run import` 回答 `y`，再查询表。相同资料会再出现一组。

### 实验 04：原生 JSON Schema

Experiment Objective：区分“请求被接受”和“Schema 在服务端生效”。

Related Source Files：`src/examples/03-native-json-schema.ts`。

Execution Command：

```bash
pnpm run json-schema
JSON_SCHEMA_MODEL_NAME=qwen-plus pnpm run json-schema
```

Execution Process：先打印 Zod 转出的 Draft 07 Schema，再请求模型，最后本地校验。

Expected Output：支持该能力的模型返回四个指定字段。不支持的模型可能仍返回 JSON。

Actual Output：`qwen-max` 返回中文键，Zod 报四个缺字段和三个未识别键，退出码 1。`qwen-plus` 返回杨振宁、数字出生年 `1922`、领域“理论物理学”和三项成就，退出码 0。

How to Interpret the Result：同一个请求体，模型名称决定了约束是否生效。本地 Zod 让失败变得可见，而不是把中文对象交给后续代码。

What to Observe：失败时原始文本仍然是合法 JSON。错误发生在 Schema 层，不是 `JSON.parse`。

Modify and Explore：把 Zod 整数产生的巨大 `minimum` 和 `maximum` 去掉后再请求。本次失败表现为字段名完全不对，不是边界值错误；去掉边界后仍要用同一个模型复测，不能提前假定那就是原因。

### 实验 05：流式工具参数

Experiment Objective：看片段、聚合结果和最终 Schema 校验的差别。

Related Source Files：`04-stream-tool-calls.ts`、`tools.ts` 里的 `writeFileSchema`。

Execution Command：`pnpm run stream`

Execution Process：逐块打印 `tool_call_chunks`，结束后解析聚合出的 `tool_calls`。

Expected Output：中间片段不是完整 JSON。结束后参数包含路径和完整内容。没有文件被创建。

Actual Output：76 个块。第 1 块工具名是 `write_file`，参数是空字符串。后续片段逐步拼出 `TodoList` 源码。最终 `filePath` 为 `hello.ts`，Schema 通过。工作区没有 `hello.ts`。

How to Interpret the Result：聚合由 `concat` 完成。实验本身不调用写入工具，所以即使参数完整也没有副作用。

What to Observe：最后几个块可能是空数组。它们通常携带结束标记，而不是更多源码。

Modify and Explore：把最终 `call.args` 交给 `StreamPreview`，人为先给半段内容再给完整内容，观察 `delta` 的文本是不是只增加了后半段。

### 实验 06：Mini Cursor 写入与列出

Experiment Objective：确认预览、确认、写入和下一轮工具结果形成闭环。

Related Source Files：`agent.ts`、`stream-preview.ts`、`tools.ts`、`05-mini-cursor.ts`。

Execution Command：在伪终端中运行 `pnpm run cursor`，任务是创建 `lab-notes.txt`，内容为一行 `structured output lab`，禁止执行命令，并在写入后列出目录。写入提示回答 `y`。`AGENT_MAX_ITERATIONS=4`。

Execution Process：第一轮生成 `write_file`，第二轮 `list_directory`，第三轮给出文字总结。

Expected Output：预览出现在写入之前。写入返回成功。目录里同时有 `.gitkeep` 和目标文件。

Actual Output：状态 `completed`，3 轮。预览文本就是这一行内容。写入结果是 `bytes: 21`。目录工具返回两个文件。磁盘内容与任务一致。

How to Interpret the Result：21 字节对应这行文本加一个换行。目录结果是普通 JSON 字符串，说明 `ToolMessage` 的正文被正确取出，没有把 LangChain 对象再次序列化进历史。

What to Observe：`[代码预览]` 是否出现在 `[执行工具] write_file` 之前。如果顺序反了，预览就失去了意义。

Modify and Explore：对写入回答 `n`。工具应返回“用户拒绝写入”，模型不应声称文件已经创建。可以再列出目录核对。

### 实验 07：编译后的 Agent

Experiment Objective：确认类型检查通过后，Node 能直接运行编译结果。

Related Source Files：`dist/src/examples/05-mini-cursor.js` 和对应的编译模块。

Execution Command：

```bash
pnpm build
AGENT_MAX_ITERATIONS=2 node dist/src/examples/05-mini-cursor.js "只调用 list_directory 查看工作区根目录，不要写文件，不要执行命令，然后用一句话总结。"
```

Actual Output：第 1 轮列出 `.gitkeep` 和 `lab-notes.txt`。第 2 轮用一句话总结。状态 `completed`，退出码 0。编译测试 14 项也通过。

How to Interpret the Result：`tsx` 能运行不能代替 `tsc` 产物能运行。这次编译入口使用的是同一套工具循环。

What to Observe：回答是否提到没有创建的文件。这次没有。

Modify and Explore：把迭代次数设为 1。模型如果先调用工具，就没有剩余轮次产生总结，示例应因为 `iteration_limit` 退出码为 1。

### 实验 08：工作区边界

Experiment Objective：确认路径检查不依赖模型是否“愿意遵守提示”。

Related Source Files：`workspace.ts`、`tests/workspace.test.ts`。

Execution Command：`pnpm test`

Actual Output：绝对路径和 `../package.json` 被拒绝。工作区相对路径可以通过。14 项测试全部通过。

How to Interpret the Result：这是应用层拒绝，不是操作系统拒绝。它能挡住这次测试里的两类路径。

What to Observe：错误信息是“不允许使用绝对路径”还是“路径超出工作区”。两种失败原因不同。

Modify and Explore：传入 `foo/../../package.json`。`path.resolve` 之后它仍然应该落在工作区外并被拒绝。

---

## Chapter 09 — Technical Comparisons & Design Decisions

| 选择 | 原因 | 代价 |
| --- | --- | --- |
| 对象根节点 `{ friends }` | 比根数组更容易被工具和 JSON Schema 接受 | 调用方多一层字段 |
| 可空字段 | 保留“原文没有说” | 数据库和界面都要处理 `null` |
| 显式 `functionCalling` | 不依赖 SDK 自动探测 | 换供应商时要重新验证 |
| 提取与保存分离 | 可以预览和取消 | CLI 比一个函数更长 |
| 连接池 | 接近服务端用法 | 对一次 CLI 不是性能必需 |
| 不开启多语句 | 减少注入面 | 不能在一次字符串里执行多条 SQL |
| `allowPublicKeyRetrieval` | 本机无 TLS 的 MySQL 8 否则连不上 | 只适合绑定在回环地址的学习库 |
| `parsePartialResult(..., true)` | 安装版本的 `parseResult` 不做部分解析 | 预览代码和文档必须跟着版本走 |
| 展开 `ToolMessage` | `invoke(toolCall)` 返回消息对象 | 多一次类型判断 |
| 非 TTY 默认拒绝 | 自动化运行不会误写数据 | 脚本化验证必须单独调用保存函数或使用伪终端 |
| 命令白名单加 `shell: false` | 避免 Shell 元字符 | 仍然不是沙箱 |
| 完整覆盖文件 | 学习实现简单 | 没有 diff、补丁和撤销 |

`qwen-max` 没有改成 `qwen-plus`。`.env` 保留原模型名，实验用环境变量覆盖一次，避免把“这个模型不支持 JSON Schema”掩盖成“程序已经自动换模型”。

---

## Chapter 10 — From Demo to Production

已经有工程价值的部分：

- Schema、类型和运行时校验来自同一份 Zod 定义。
- SQL 值参数化，多语句关闭。
- 副作用前有确认。非交互环境默认拒绝。
- 工具参数在执行前校验，路径限制在工作区内。
- Agent 有迭代上限、命令超时和输出长度限制。
- 流式预览与最终执行使用不同的数据。

有意保留的简化：

- 没有联系人去重、审核流和幂等键。
- 没有把 Schema 错误发回模型自动修复。
- 对话历史只在进程内存里，没有压缩和持久化。
- 文件写入是整文件覆盖，没有 diff 或检查点。
- 预览只打印在终端，没有 SSE。
- 工作区检查不是容器或系统调用级隔离。
- 命令白名单信任工作区内的 `package.json`。
- 单元测试不覆盖真实模型和数据库。

扩展到真实系统时，优先考虑：

- 联系人数据的来源、授权、隐私和人工复核。Schema 不能证明字段来自原文。
- 失败分类：网络重试、Schema 不匹配、用户拒绝和工具异常不应该共用同一种重试。
- 按完整的“工具调用加结果”截断历史，而不是按消息条数切片。
- 文件修改改为补丁、检查点和可拒绝的 diff。
- 命令放到没有项目密钥的隔离环境。
- 为每次 Agent 运行设置 token 和费用上限，而不只是轮数上限。

---

## Chapter 11 — Recommended Reading Order

| 顺序 | 文件 | 学习重点 |
| --- | --- | --- |
| 01 | `src/modules/smart-import/friend.schema.ts` | 可空契约和对象根节点 |
| 02 | `tests/friend-schema.test.ts` | 形状错误与事实错误的边界 |
| 03 | `src/modules/smart-import/friend.service.ts` | `withStructuredOutput` |
| 04 | `src/modules/smart-import/friend.repository.ts` | 参数化 SQL |
| 05 | `src/examples/02-smart-import.ts` | 预览和确认 |
| 06 | `src/infrastructure/mysql.ts` | 连接池与 MySQL 8 认证 |
| 07 | `src/examples/03-native-json-schema.ts` | 原生 Schema 的真实边界 |
| 08 | `src/examples/04-stream-tool-calls.ts` | 片段和完整工具调用 |
| 09 | `src/modules/mini-cursor/stream-preview.ts` | 快照与增量 |
| 10 | `tests/stream-preview.test.ts` | 为什么不能只按长度切片 |
| 11 | `src/modules/mini-cursor/workspace.ts` | 路径边界 |
| 12 | `src/modules/mini-cursor/tools.ts` | 工具执行与白名单 |
| 13 | `src/modules/mini-cursor/agent.ts` | 三阶段循环 |
| 14 | `src/examples/05-mini-cursor.ts` | 应用入口 |

最值得反复读的是 `friend.service.ts`、`stream-preview.ts` 和 `agent.ts`。`compose.yaml` 只需要理解它启动的是哪一个端口和哪一个库。

读完 Schema 后先运行 `pnpm test` 和 `pnpm db:init`。然后运行 `pnpm run import`，重点看 `null`。最后运行 `pnpm run stream`，不要跳过它直接看完整 Agent。

---

## Chapter 12 — Technical Glossary

| English | 中文 | Technical Meaning |
| --- | --- | --- |
| Structured Output | 结构化输出 | 让模型响应符合预定数据形状 |
| Information Extraction | 信息提取 | 从非结构化文本中抽出字段 |
| Data Contract | 数据契约 | 交换双方共同遵守的结构 |
| Runtime Validation | 运行时校验 | 程序运行时检查真实数据 |
| Nullable | 可空 | 字段必须存在，值可以是 `null` |
| JSON Schema | JSON Schema | 描述 JSON 允许哪些字段和类型 |
| Native JSON Schema | 原生 JSON Schema | 由模型服务按 Schema 约束生成 |
| Constrained Decoding | 约束解码 | 生成过程中限制候选 token |
| Function Calling | 函数调用 | 模型返回函数名和参数 |
| Tool Calling | 工具调用 | 程序据此执行一个工具 |
| Output Parser | 输出解析器 | 把模型文本转换成程序中的值 |
| Response Format | 响应格式 | 请求里声明文本、JSON 或 Schema |
| Parameterized Query | 参数化查询 | SQL 结构与参数值分离 |
| Connection Pool | 连接池 | 复用一组数据库连接 |
| Batch Insert | 批量插入 | 一条语句写入多行 |
| Human-in-the-loop | 人在回路中 | 副作用前由人确认 |
| Message Chunk | 消息块 | 流式传输中的一个片段 |
| Message Aggregation | 消息聚合 | 把多个消息块收成一条消息 |
| Partial Parsing | 部分解析 | 解析尚未完整的 JSON |
| Tool Call Chunk | 工具调用片段 | 流中的一段工具参数 |
| Snapshot | 快照 | 某一时刻的完整预览状态 |
| Delta | 增量 | 相对上一份快照新增的部分 |
| Execution Loop | 执行循环 | 模型与工具反复交互 |
| Tool Call ID | 工具调用标识 | 把结果关联回某一次调用 |
| Workspace | 工作区 | Agent 允许操作的目录范围 |
| Sandbox | 沙箱 | 隔离代码执行的环境 |
| Allowlist | 白名单 | 只允许事先列出的命令 |
| Execution Budget | 执行预算 | 限制轮数、时间或 token |
| Side Effect | 副作用 | 改变数据库、文件或进程的行为 |
| Idempotency | 幂等性 | 重复执行不产生额外结果 |
| Checkpoint | 检查点 | 可以用来恢复的执行状态 |

---

## Chapter 13 — Common Mistakes & Troubleshooting

### 本次实际遇到的问题

**MySQL 连接在建表前失败。**

现象：`PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`，并提到 `caching_sha2_password`。

原因：MySQL 8.4 默认认证方式需要服务器公钥。mysql2 在非 TLS 连接上默认不取回公钥。

定位：`pnpm db:init` 的异常发生在 `SELECT 1`，还没有执行建表。

解决：连接池设置 `allowPublicKeyRetrieval: true`。容器端口只绑定 `127.0.0.1`。

避免：不要为了这个错误关闭密码认证，也不要改用 root 连接应用。

**`pnpm import` 没有运行示例。**

现象：pnpm 提示缺少 yarn 或 npm 的 lockfile。

原因：`pnpm import` 是 pnpm 内置命令，不是 `package.json` 里的 `import` 脚本。

解决：使用 `pnpm run import`。

**命令行文本前面出现 `--`。**

现象：第一次传入天气句子时，原文变成了 `-- 今天的天气不错...`。

原因：pnpm 把脚本参数前的单独 `--` 传给了程序。

解决：两个命令行入口都会过滤这个独立参数。过滤后天气句子得到真正的空数组。

**`qwen-max` 的 JSON Schema 实验退出码为 1。**

现象：返回中文字段，Zod 报告缺字段和未识别键。

原因：这个兼容接口接受请求，但 `qwen-max` 没有执行 `response_format.json_schema`。同一代码用 `qwen-plus` 可以通过。

解决：把失败留在实验里。需要看到成功路径时，只对这一次命令覆盖 `JSON_SCHEMA_MODEL_NAME`。

**类型检查不能调用工具联合上的 `invoke`。**

现象：`agentTools.find()` 的结果是四个工具的联合，调用签名互不兼容。

原因：TypeScript 不能调用一组泛型不同的函数联合。

解决：先把它看成 `StructuredToolInterface`。

**部分解析和工具返回值与课程草稿不一致。**

现象：草稿调用 `parseResult(generations, undefined, { partial: true })`。安装包的 `parseResult` 没有这个参数，并且内部按完整 JSON 解析。`invoke(toolCall)` 返回 `ToolMessage`。

原因：这是当前 `@langchain/core@1.5.2` 的实际签名和行为。

解决：预览使用 `parsePartialResult(..., true)`。历史中保存 `ToolMessage` 的文本正文。

### 相关但本次没有触发的问题

- 空白 `OPENAI_API_KEY` 会在创建模型时失败，不会阻止 `pnpm test`。
- `AGENT_MAX_ITERATIONS=1` 时，需要工具的任务通常以 `iteration_limit` 结束。
- 用户拒绝后，模型如果继续声称已经写入，应从下一轮工具结果而不是从预览判断。
- 命令在白名单里，不代表 `package.json` 的脚本是安全的。

---

## Chapter 14 — Knowledge Summary & Review

必须掌握：

- 结构化输出约束形状，不证明事实，也不应该编造缺失的生日。
- Zod Schema 同时服务类型、模型和运行时。
- Function Calling、JSON Schema 和提示词约束位于不同层次。
- 提取与保存、预览与执行，都必须分开。
- SQL 值必须参数化。
- 流式块要先聚合成一条消息，工具结果要用 `tool_call_id` 关联。
- 部分 JSON 只能预览。最终副作用使用完整且经过校验的工具调用。
- 应用层路径检查和命令白名单不是沙箱。

必须认识的 API：

- `z.object`、`z.enum`、`nullable`、`strict`、`z.iso.date`、`z.toJSONSchema`、`safeParse`。
- `withStructuredOutput`、`bindTools`、`tool()`。
- `AIMessageChunk.concat`、`tool_call_chunks`、`tool_calls`。
- `JsonOutputToolsParser.parsePartialResult`。
- `StructuredTool.invoke`，以及它在收到带 ID 的调用时返回 `ToolMessage`。
- `mysql2` 的 `createPool`、`execute` 和 `affectedRows`。

复习问题：

1. 为什么“大概 28 岁”不能变成 `1998-01-01`？如果 Schema 不把日期设为可空，模型会被迫怎样做？
2. 为什么 TypeScript interface 不能替代这里的 Zod Schema？
3. 根节点用数组会在哪一层遇到兼容问题？
4. `withStructuredOutput()` 和实验 03 的 `response_format` 是什么关系？
5. 为什么 `qwen-max` 返回合法 JSON 仍然要判失败？
6. 如果删除第二次 `friendsOutputSchema.parse`，哪些错误会更晚暴露？
7. 动态拼接占位符为什么仍然是参数化查询？如果把 `friend.name` 拼进 SQL，`O'Lab` 会怎样？
8. 为什么不能用第一条 `insertId` 推算所有新行？
9. `AIMessageChunk` 和进入历史的那条 AI 消息有什么区别？
10. 为什么 `parseResult` 的额外参数不能打开部分解析？
11. 为什么 `const value = 1;` 变成 `const value = 10;` 时不能按旧长度切片？
12. 为什么 `invoke(toolCall)` 的返回值不能直接 `JSON.stringify` 后写入历史？
13. 三个工具里有一个失败时，另外两个的 `ToolMessage` 还要不要写入？
14. 如果历史截断留下了 `ToolMessage` 但删掉了原来的工具调用，下一轮请求会缺什么？
15. 为什么非 TTY 默认拒绝是安全默认值，同时又让自动化验证必须分开设计？
16. 命令白名单为什么替代不了沙箱？
17. 如果把预览事件改成 SSE，现有的 `start`、`delta` 和 `replace` 还缺哪些状态？
18. 进程在第 10 轮崩溃时，当前内存历史为什么无法恢复？检查点至少要保存什么？

进一步实践：

- 为同一个提取 Schema 分别运行 `functionCalling`、`jsonMode` 和 `jsonSchema`，记录成功与否和原始响应位置。
- 给联系人表增加来源文本哈希，思考怎样避免同一段资料重复插入。
- 让 Agent 修改一个已存在的文件，观察整文件覆盖和真正 diff 之间差了什么。
- 用 `AGENT_MAX_ITERATIONS=1` 验证执行预算。
- 设计一组 SSE 事件，把现在的终端预览映射到 React 状态。

---

## Appendix — Project Validation Record

验证日期：2026-12-07。

环境：macOS，Node.js `v24.5.0`，pnpm `12.26.0`，TypeScript `7.0.2`，MySQL `8.4.13`。提取和 Agent 使用 `qwen-plus`。原生 Schema 的配置模型是 `qwen-max`，另一次用环境变量覆盖为 `qwen-plus`。密钥和密码没有写入文档。

| 验证项目 | 状态 | 说明 |
| --- | --- | --- |
| Dependency Installation | PASS | 依赖已安装，lockfile 可用 |
| Type Checking | PASS | `pnpm check` 通过 |
| Unit Tests | PASS | `pnpm test`：14 通过，0 失败 |
| Build | PASS | `pnpm build` 生成 `dist/` |
| Compiled Tests | PASS | `node --test dist/tests/*.test.js`：14 通过 |
| MySQL Container | PASS | `output-parser-mysql` healthy，`127.0.0.1:3307` |
| Database Init | PASS | 源码入口和 `dist` 入口都能建表 |
| Smart Import Extraction | PASS | 三条虚构资料类型正确，模糊年龄没有具体生日 |
| Empty Extraction | PASS | 天气句子返回 `[]` |
| Age Extraction | PASS | 生日保持 `null`；公司被模型收成“北京”，这是事实归属错误 |
| CLI Confirmation | PASS | 非 TTY 取消写入 |
| Parameterized Insert | PASS | 三条记录和带引号记录都能读回；引号记录已删除 |
| Native JSON Schema qwen-max | FAIL | 请求返回 JSON，但未遵守 Schema；Zod 拒绝，退出码 1 |
| Native JSON Schema qwen-plus | PASS | 出生年数字 `1922`，四个字段通过校验 |
| Tool Call Streaming | PASS | 76 个块，最终参数通过 Schema，没有写文件 |
| Mini Cursor Loop | PASS | 3 轮完成预览、写入和列目录 |
| Compiled Mini Cursor | PASS | `dist` 入口 2 轮只读列目录 |
| Workspace Boundary | PASS | 单元测试拒绝绝对路径和 `../` |
| Command Execution | NOT RUN | 验证任务明确不执行命令，避免运行任意脚本 |
| Schema Repair Loop | NOT RUN | 项目没有这个功能 |
| Default todo-demo Task | NOT RUN | 默认任务会创建整个示例项目；本次用更小的文件任务验证了同一循环 |
| Interactive Yes In Real Terminal | NOT RUN | 当前自动化环境用伪终端回答了写入确认；普通终端手动回答 `y` 没有单独再跑 |

发现并修复的问题：

| 问题 | 根本原因 | 修改 |
| --- | --- | --- |
| 没有严格的 TypeScript 工程和测试入口 | 源码已复制，但缺 `tsconfig.json`、脚本和测试 | 按项目既定结构补齐配置、三份测试和 `workspace/.gitkeep` |
| MySQL 8 连接失败 | mysql2 默认不允许在非 TLS 连接上取回公钥 | `allowPublicKeyRetrieval: true`，端口仍只绑定本机 |
| 预览不会按部分 JSON 解析 | `parseResult` 不接受草稿中的 partial 参数 | 改为 `parsePartialResult(generations, true)` |
| 工具结果不能进入下一轮 | 带 ID 的 `invoke` 返回 `ToolMessage` | 取出文本正文再写入历史 |
| 工具联合无法直接调用 | 四个泛型 `invoke` 互不兼容 | 收成 `StructuredToolInterface` |
| `pnpm` 把 `--` 传给示例 | pnpm 的参数分隔符会进入 `argv` | 两个命令行入口过滤独立的 `--` |

尚未解决的问题：没有代码缺陷阻塞学习实验。`qwen-max` 不会在这个兼容接口上执行 JSON Schema，这是模型能力差异，不是本地解析器可以补上的。

尚未验证的内容：默认的多文件 `todo-demo` 任务、真实终端里手动回答 `y`、命令白名单的实际进程执行，以及 Schema 失败后的自动修复。
