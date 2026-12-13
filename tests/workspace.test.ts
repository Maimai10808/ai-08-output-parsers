import assert from "node:assert/strict";
import test from "node:test";

import { resolveWorkspacePath } from "../src/modules/mini-cursor/workspace.js";

test("拒绝绝对路径", async () => {
  await assert.rejects(
    () => resolveWorkspacePath("/etc/passwd"),
    /不允许使用绝对路径/,
  );
});

test("拒绝逃出工作区的相对路径", async () => {
  await assert.rejects(
    () => resolveWorkspacePath("../package.json"),
    /路径超出工作区/,
  );
});

test("允许工作区内的相对路径", async () => {
  const target = await resolveWorkspacePath(
    "notes/hello.ts",
  );

  assert.equal(target.endsWith("/workspace/notes/hello.ts"), true);
});
