import { ChatOpenAI } from "@langchain/openai";

import {
  HumanMessage,
  SystemMessage,
} from "@langchain/core/messages";

import { z } from "zod";

import {
  env,
  requireApiKey,
} from "../config/env.js";

import {
  getMessageText,
} from "../utils/messages.js";

const scientistSchema = z
  .object({
    name: z
      .string()
      .describe("科学家的全名"),

    birth_year: z
      .number()
      .int()
      .describe("出生年份"),

    field: z
      .string()
      .describe("主要研究领域"),

    achievements: z
      .array(z.string())
      .describe("主要成就列表"),
  })
  .strict();

type Scientist = z.infer<
  typeof scientistSchema
>;

/**
 * Zod 4 原生支持 JSON Schema 转换。
 */
const nativeJsonSchema = z.toJSONSchema(
  scientistSchema,
  {
    target: "draft-7",
  },
);

console.log("生成的 JSON Schema：");

console.log(
  JSON.stringify(nativeJsonSchema, null, 2),
);

/**
 * 部分 Provider 仅支持 JSON Schema 的子集。
 * 此处去掉用于标识 Schema 方言的元数据。
 */
const {
  $schema: schemaDialect,
  ...providerSchema
} = nativeJsonSchema;

console.log(
  "JSON Schema dialect:",
  schemaDialect,
);

/**
 * 模型名来自 JSON_SCHEMA_MODEL_NAME。
 * 兼容接口返回 HTTP 200，不代表执行了 response_format。
 * 不支持 JSON Schema 的模型会退回普通 JSON，本地 Zod 仍要拒绝它。
 */
const model = new ChatOpenAI({
  model: env.JSON_SCHEMA_MODEL_NAME,

  apiKey: requireApiKey(),

  temperature: 0,

  configuration: {
    baseURL: env.OPENAI_BASE_URL,
  },

  modelKwargs: {
    response_format: {
      type: "json_schema",

      json_schema: {
        name: "scientist_info",

        strict: true,

        schema: providerSchema,
      },
    },
  },
});

try {
  const response = await model.invoke([
    new SystemMessage(
      "你是一个科学家信息提取助手，请返回符合指定结构的 JSON 数据。",
    ),

    new HumanMessage(
      "介绍一下杨振宁的主要研究领域和成就。",
    ),
  ]);

  const text = getMessageText(response);

  console.log("\n模型原始输出：");

  console.log(text);

  const rawData: unknown = JSON.parse(text);

  const scientist: Scientist =
    scientistSchema.parse(rawData);

  console.log("\n最终验证结果：");

  console.log(
    JSON.stringify(scientist, null, 2),
  );
} catch (error) {
  console.error(
    "原生 JSON Schema 实验失败：",
    error,
  );

  console.error(
    "请检查当前模型是否支持 response_format.json_schema 和 strict 参数。",
  );

  process.exitCode = 1;
}
