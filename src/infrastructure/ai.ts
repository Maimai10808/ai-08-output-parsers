import { ChatOpenAI } from "@langchain/openai";

import {
  env,
  requireApiKey,
} from "../config/env.js";

interface ChatModelOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

export function createChatModel(
  options: ChatModelOptions = {},
): ChatOpenAI {
  return new ChatOpenAI({
    model: options.model ?? env.MODEL_NAME,

    apiKey: requireApiKey(),

    temperature: options.temperature ?? 0,

    maxTokens: options.maxTokens ?? 4096,

    maxRetries: 2,

    configuration: {
      baseURL: env.OPENAI_BASE_URL,
    },
  });
}
