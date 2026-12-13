import type {
  AIMessageChunk,
} from "@langchain/core/messages";

import {
  createChatModel,
} from "../infrastructure/ai.js";

import {
  writeFileSchema,
} from "../modules/mini-cursor/tools.js";

const model = createChatModel();

const modelWithTools = model.bindTools([
  {
    name: "write_file",

    description:
      "生成一个文件的路径和完整内容",

    schema: writeFileSchema,
  },
]);

try {
  const stream = await modelWithTools.stream(
    `
请调用 write_file 工具。

文件路径：hello.ts

文件内容：
编写一个带 TypeScript 类型定义的 TodoList 类，
包含添加、删除、查询和完成任务的方法。

本实验只生成工具参数，不执行文件写入。
`,
  );

  let aggregated:
    | AIMessageChunk
    | undefined;

  let count = 0;

  for await (const chunk of stream) {
    count++;

    console.log(
      `\n--- Chunk ${count} ---`,
    );

    console.dir(
      chunk.tool_call_chunks,
      {
        depth: null,
      },
    );

    aggregated = aggregated
      ? aggregated.concat(chunk)
      : chunk;
  }

  if (!aggregated) {
    throw new Error("模型返回空流");
  }

  console.log("\n最终 Tool Calls：");

  console.dir(
    aggregated.tool_calls,
    {
      depth: null,
    },
  );

  const call =
    aggregated.tool_calls?.find(
      (item) =>
        item.name === "write_file",
    );

  if (!call) {
    throw new Error(
      "模型没有返回 write_file 工具调用",
    );
  }

  const result =
    writeFileSchema.parse(call.args);

  console.log("\n验证后的完整参数：");

  console.log(
    JSON.stringify(result, null, 2),
  );

  console.log(
    "\n实验结束，没有执行任何文件写入。",
  );
} catch (error) {
  console.error(error);

  process.exitCode = 1;
}
