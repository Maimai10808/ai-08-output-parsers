import chalk from "chalk";

import {
  runAgent,
} from "../modules/mini-cursor/agent.js";

const defaultTask = `
请在工作区中创建一个名为 todo-demo 的项目目录。

要求：

1. 创建 todo-demo/src/todo.ts。

2. 使用 TypeScript 实现 TodoList 类。

3. 定义 Todo 接口，包含：
   - id
   - title
   - completed
   - createdAt

4. 实现以下功能：
   - add
   - remove
   - toggle
   - list
   - getStatistics

5. 创建 todo-demo/README.md，
   说明项目的数据结构和使用方法。

6. 最后列出项目目录，
   确认文件是否成功创建。

不要安装依赖，不要启动服务器。
`;

const query =
  process.argv
    .slice(2)
    .filter((argument) => argument !== "--")
    .join(" ")
    .trim() || defaultTask;

try {
  console.log(
    chalk.cyan("Streaming Mini Cursor"),
  );

  console.log("\n用户任务：");

  console.log(query);

  const result = await runAgent(query);

  console.log("\nAgent 执行结果：");

  console.log(
    JSON.stringify(result, null, 2),
  );

  if (
    result.status === "iteration_limit"
  ) {
    console.warn(
      "Agent 达到最大迭代次数，任务可能尚未完成。",
    );

    process.exitCode = 1;
  }
} catch (error) {
  console.error(error);

  process.exitCode = 1;
}
