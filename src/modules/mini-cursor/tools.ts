import {
  readFile,
  writeFile,
  readdir,
  mkdir,
  stat,
} from "node:fs/promises";

import { dirname } from "node:path";

import { execFile } from "node:child_process";

import { promisify } from "node:util";

import { tool } from "@langchain/core/tools";

import { z } from "zod";

import { env } from "../../config/env.js";

import { confirm } from "../../utils/confirm.js";

import {
  resolveWorkspacePath,
} from "./workspace.js";

const execFileAsync = promisify(execFile);

const MAX_FILE_BYTES = 256 * 1024;

const MAX_OUTPUT_LENGTH = 12_000;

/* ----------------------------------
 * list_directory
 * ---------------------------------- */

export const listDirectoryTool = tool(
  async ({ directory }) => {
    const target =
      await resolveWorkspacePath(directory);

    const entries = await readdir(target, {
      withFileTypes: true,
    });

    const result = entries
      .slice(0, 200)
      .map((entry) => ({
        name: entry.name,

        type: entry.isSymbolicLink()
          ? "symlink"
          : entry.isDirectory()
            ? "directory"
            : "file",
      }));

    return JSON.stringify(result);
  },
  {
    name: "list_directory",

    description:
      "列出指定工作区相对目录中的文件和子目录",

    schema: z.object({
      directory: z.string(),
    }),
  },
);

/* ----------------------------------
 * read_file
 * ---------------------------------- */

export const readFileTool = tool(
  async ({ filePath }) => {
    const target =
      await resolveWorkspacePath(filePath);

    const stats = await stat(target);

    if (!stats.isFile()) {
      throw new Error("目标不是普通文件");
    }

    if (stats.size > MAX_FILE_BYTES) {
      throw new Error("文件过大，拒绝读取");
    }

    return readFile(target, "utf8");
  },
  {
    name: "read_file",

    description:
      "读取工作区内指定文本文件的内容",

    schema: z.object({
      filePath: z.string().min(1),
    }),
  },
);

/* ----------------------------------
 * write_file
 * ---------------------------------- */

export const writeFileSchema = z.object({
  filePath: z
    .string()
    .min(1)
    .describe("工作区相对文件路径"),

  content: z
    .string()
    .describe("需要写入的完整文件内容"),
});

export const writeFileTool = tool(
  async ({ filePath, content }) => {
    const target =
      await resolveWorkspacePath(filePath);

    const bytes = Buffer.byteLength(
      content,
      "utf8",
    );

    if (bytes > MAX_FILE_BYTES) {
      throw new Error("写入内容过大");
    }

    const approved = await confirm(
      `允许写入 ${filePath}（${bytes} bytes）？`,
    );

    if (!approved) {
      return JSON.stringify({
        success: false,
        reason: "用户拒绝写入",
      });
    }

    await mkdir(dirname(target), {
      recursive: true,
    });

    await writeFile(
      target,
      content,
      "utf8",
    );

    return JSON.stringify({
      success: true,

      filePath,

      bytes,
    });
  },
  {
    name: "write_file",

    description:
      "在工作区内创建或覆盖一个文本文件，需要用户确认",

    schema: writeFileSchema,
  },
);

/* ----------------------------------
 * execute_command
 * ---------------------------------- */

const commandSchema = z.object({
  command: z.enum([
    "node",
    "pnpm",
  ]),

  args: z.array(z.string()).max(10),

  workingDirectory: z.string(),
});

function isAllowedCommand(
  command: string,
  args: string[],
): boolean {
  if (
    command === "node" &&
    args.length === 1 &&
    args[0] === "--version"
  ) {
    return true;
  }

  if (command !== "pnpm") {
    return false;
  }

  const allowedArguments = [
    ["--version"],
    ["install"],
    ["run", "build"],
    ["run", "check"],
    ["run", "test"],
  ];

  return allowedArguments.some(
    (allowed) =>
      allowed.length === args.length &&
      allowed.every(
        (value, index) =>
          value === args[index],
      ),
  );
}

export const executeCommandTool = tool(
  async ({
    command,
    args,
    workingDirectory,
  }) => {
    if (!isAllowedCommand(command, args)) {
      throw new Error(
        "命令不在学习项目允许列表中",
      );
    }

    const cwd =
      await resolveWorkspacePath(
        workingDirectory,
      );

    const approved = await confirm(
      `允许执行 ${command} ${args.join(" ")}？请先检查项目脚本及依赖。`,
    );

    if (!approved) {
      return JSON.stringify({
        success: false,
        reason: "用户拒绝执行命令",
      });
    }

    /**
     * 不使用 shell。
     *
     * 避免把模型生成的字符串直接交给 Shell 解释。
     *
     * 但 pnpm 脚本和依赖安装仍可能执行任意代码，
     * 因此这不是安全沙箱。
     */
    const { stdout, stderr } =
      await execFileAsync(
        command,
        args,
        {
          cwd,

          timeout:
            env.AGENT_COMMAND_TIMEOUT_MS,

          maxBuffer: 1024 * 1024,

          shell: false,

          env: {
            PATH: process.env.PATH ?? "",
            HOME: process.env.HOME ?? "",
            CI: "true",
          },
        },
      );

    return JSON.stringify({
      success: true,

      stdout: stdout.slice(
        0,
        MAX_OUTPUT_LENGTH,
      ),

      stderr: stderr.slice(
        0,
        MAX_OUTPUT_LENGTH,
      ),
    });
  },
  {
    name: "execute_command",

    description: `
执行允许列表中的命令，需要用户确认。

支持：

node --version
pnpm --version
pnpm install
pnpm run build
pnpm run check
pnpm run test

workingDirectory 必须是工作区相对路径。
不支持 Shell 运算符或任意命令。
`,

    schema: commandSchema,
  },
);

export const agentTools = [
  listDirectoryTool,
  readFileTool,
  writeFileTool,
  executeCommandTool,
];
