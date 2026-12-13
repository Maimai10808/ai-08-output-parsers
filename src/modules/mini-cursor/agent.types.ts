export interface AgentOptions {
  maxIterations: number;
}

export type AgentResult =
  | {
      status: "completed";

      answer: string;

      iterations: number;
    }
  | {
      status: "iteration_limit";

      answer: string;

      iterations: number;
    };

export interface ToolPreviewSnapshot {
  id: string;

  name: string;

  args: unknown;
}

export type PreviewEvent =
  | {
      type: "start";

      id: string;

      filePath: string;
    }
  | {
      type: "delta";

      id: string;

      text: string;
    }
  | {
      type: "replace";

      id: string;

      text: string;
    };
