import type {
  BaseMessage,
} from "@langchain/core/messages";

export function getMessageText(
  message: BaseMessage,
): string {
  if (typeof message.content === "string") {
    return message.content;
  }

  return message.content
    .map((block) => {
      if (typeof block === "string") {
        return block;
      }

      if (
        "text" in block &&
        typeof block.text === "string"
      ) {
        return block.text;
      }

      return "";
    })
    .join("");
}

export function getErrorMessage(
  error: unknown,
): string {
  return error instanceof Error
    ? error.message
    : String(error);
}
