import assert from "node:assert/strict";
import test from "node:test";

import { StreamPreview } from "../src/modules/mini-cursor/stream-preview.js";

test("第一次收到代码时产生 start 和 delta", () => {
  const preview = new StreamPreview();

  const events = preview.update({
    id: "call-1",
    name: "write_file",
    args: {
      filePath: "hello.ts",
      content: "const",
    },
  });

  assert.deepEqual(events, [
    {
      type: "start",
      id: "call-1",
      filePath: "hello.ts",
    },
    {
      type: "delta",
      id: "call-1",
      text: "const",
    },
  ]);
});

test("追加内容时只返回新增部分", () => {
  const preview = new StreamPreview();

  preview.update({
    id: "call-1",
    name: "write_file",
    args: {
      filePath: "hello.ts",
      content: "const",
    },
  });

  const events = preview.update({
    id: "call-1",
    name: "write_file",
    args: {
      filePath: "hello.ts",
      content: "const value = 1;",
    },
  });

  assert.deepEqual(events, [
    {
      type: "delta",
      id: "call-1",
      text: " value = 1;",
    },
  ]);
});

test("已有内容变化时返回 replace", () => {
  const preview = new StreamPreview();

  preview.update({
    id: "call-1",
    name: "write_file",
    args: {
      filePath: "hello.ts",
      content: "const value = 1;",
    },
  });

  const events = preview.update({
    id: "call-1",
    name: "write_file",
    args: {
      filePath: "hello.ts",
      content: "const value = 10;",
    },
  });

  assert.deepEqual(events, [
    {
      type: "replace",
      id: "call-1",
      text: "const value = 10;",
    },
  ]);
});

test("不同工具调用拥有独立的预览状态", () => {
  const preview = new StreamPreview();

  preview.update({
    id: "call-a",
    name: "write_file",
    args: {
      filePath: "a.ts",
      content: "const a",
    },
  });

  preview.update({
    id: "call-b",
    name: "write_file",
    args: {
      filePath: "b.ts",
      content: "const b",
    },
  });

  const events = preview.update({
    id: "call-a",
    name: "write_file",
    args: {
      filePath: "a.ts",
      content: "const a = 1;",
    },
  });

  assert.deepEqual(events, [
    {
      type: "delta",
      id: "call-a",
      text: " = 1;",
    },
  ]);
});

test("忽略不完整的工具参数", () => {
  const preview = new StreamPreview();

  const events = preview.update({
    id: "call-1",
    name: "write_file",
    args: {
      filePath: "hello.ts",
    },
  });

  assert.deepEqual(events, []);
});
