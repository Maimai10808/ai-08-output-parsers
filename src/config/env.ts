import "dotenv/config";

import { z } from "zod";

const envSchema = z.object({
  OPENAI_API_KEY: z.string().optional(),

  OPENAI_BASE_URL: z
    .string()
    .url()
    .default(
      "https://dashscope.aliyuncs.com/compatible-mode/v1",
    ),

  MODEL_NAME: z.string().default("qwen-plus"),

  JSON_SCHEMA_MODEL_NAME: z
    .string()
    .default("qwen-max"),

  MYSQL_HOST: z.string().default("127.0.0.1"),

  MYSQL_PORT: z.coerce
    .number()
    .int()
    .positive()
    .default(3307),

  MYSQL_DATABASE: z
    .string()
    .default("output_parser_lab"),

  MYSQL_USER: z.string().default("lab_user"),

  MYSQL_PASSWORD: z.string().optional(),

  AGENT_WORKSPACE: z
    .string()
    .default("./workspace"),

  AGENT_MAX_ITERATIONS: z.coerce
    .number()
    .int()
    .positive()
    .max(50)
    .default(15),

  AGENT_COMMAND_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(60_000),
});

export const env = envSchema.parse(process.env);

export function requireApiKey(): string {
  const key = env.OPENAI_API_KEY?.trim();

  if (!key) {
    throw new Error(
      "缺少 OPENAI_API_KEY，请检查 .env 文件",
    );
  }

  return key;
}

export function requireMysqlPassword(): string {
  const password = env.MYSQL_PASSWORD;

  if (!password) {
    throw new Error("缺少 MYSQL_PASSWORD");
  }

  return password;
}
