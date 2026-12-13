import { z } from "zod";

import type {
  PreviewEvent,
  ToolPreviewSnapshot,
} from "./agent.types.js";

const partialWriteSchema = z.object({
  filePath: z.string().optional(),

  content: z.string().optional(),
});

interface PreviewState {
  filePath: string;

  content: string;
}

export class StreamPreview {
  private readonly states =
    new Map<string, PreviewState>();

  update(
    snapshot: ToolPreviewSnapshot,
  ): PreviewEvent[] {
    if (snapshot.name !== "write_file") {
      return [];
    }

    const parsed =
      partialWriteSchema.safeParse(
        snapshot.args,
      );

    if (!parsed.success) {
      return [];
    }

    const {
      filePath,
      content,
    } = parsed.data;

    if (!filePath || content === undefined) {
      return [];
    }

    const events: PreviewEvent[] = [];

    const previous = this.states.get(
      snapshot.id,
    );

    if (!previous) {
      events.push({
        type: "start",

        id: snapshot.id,

        filePath,
      });

      if (content.length > 0) {
        events.push({
          type: "delta",

          id: snapshot.id,

          text: content,
        });
      }
    } else if (
      previous.filePath === filePath &&
      content.startsWith(previous.content)
    ) {
      /**
       * 只有当前内容确实以旧内容开头时，
       * 才能使用 slice 计算新增字符。
       */
      const delta = content.slice(
        previous.content.length,
      );

      if (delta.length > 0) {
        events.push({
          type: "delta",

          id: snapshot.id,

          text: delta,
        });
      }
    } else {
      /**
       * 部分 JSON 解析得到的是快照，
       * 不保证永远只是追加内容。
       */
      events.push({
        type: "replace",

        id: snapshot.id,

        text: content,
      });
    }

    this.states.set(snapshot.id, {
      filePath,

      content,
    });

    return events;
  }

  reset(): void {
    this.states.clear();
  }
}
