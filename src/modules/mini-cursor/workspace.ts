import {
  mkdir,
  lstat,
  realpath,
} from "node:fs/promises";

import {
  resolve,
  relative,
  isAbsolute,
  sep,
} from "node:path";

import { env } from "../../config/env.js";

let workspaceRoot: string | undefined;

export async function getWorkspaceRoot(): Promise<string> {
  if (workspaceRoot) {
    return workspaceRoot;
  }

  const root = resolve(env.AGENT_WORKSPACE);

  await mkdir(root, {
    recursive: true,
  });

  workspaceRoot = await realpath(root);

  return workspaceRoot;
}

function isMissingFile(
  error: unknown,
): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

export async function resolveWorkspacePath(
  requestedPath: string,
): Promise<string> {
  const root = await getWorkspaceRoot();

  if (isAbsolute(requestedPath)) {
    throw new Error("不允许使用绝对路径");
  }

  const target = resolve(
    root,
    requestedPath,
  );

  const relativePath = relative(
    root,
    target,
  );

  /**
   * 防止通过 ../ 访问工作区之外的路径。
   */
  if (
    relativePath === ".." ||
    relativePath.startsWith(`..${sep}`) ||
    isAbsolute(relativePath)
  ) {
    throw new Error(
      `路径超出工作区：${requestedPath}`,
    );
  }

  /**
   * 检查已存在的路径组件。
   *
   * 学习项目直接拒绝符号链接，
   * 避免通过链接访问工作区之外的文件。
   */
  let current = root;

  const segments = relativePath
    .split(sep)
    .filter(Boolean);

  for (const segment of segments) {
    current = resolve(current, segment);

    try {
      const stats = await lstat(current);

      if (stats.isSymbolicLink()) {
        throw new Error(
          "工作区工具不允许访问符号链接",
        );
      }
    } catch (error) {
      if (isMissingFile(error)) {
        break;
      }

      throw error;
    }
  }

  return target;
}
