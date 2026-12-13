import assert from "node:assert/strict";
import test from "node:test";

import {
  friendSchema,
  friendsOutputSchema,
} from "../src/modules/smart-import/friend.schema.js";

const validFriend = {
  name: "测试联系人",
  gender: null,
  birth_date: null,
  age_description: "大概28岁",
  company: null,
  title: "前端开发",
  phone: null,
  wechat: null,
};

test("允许未知信息为 null", () => {
  const result = friendSchema.safeParse(validFriend);

  assert.equal(result.success, true);
});

test("拒绝缺少姓名的数据", () => {
  const invalid: Record<string, unknown> = {
    ...validFriend,
  };

  delete invalid.name;

  const result = friendSchema.safeParse(invalid);

  assert.equal(result.success, false);
});

test("拒绝无效日期", () => {
  const result = friendSchema.safeParse({
    ...validFriend,
    birth_date: "2026-02-30",
  });

  assert.equal(result.success, false);
});

test("拒绝非字符串电话号码", () => {
  const result = friendSchema.safeParse({
    ...validFriend,
    phone: 123456,
  });

  assert.equal(result.success, false);
});

test("拒绝额外字段", () => {
  const result = friendSchema.safeParse({
    ...validFriend,
    unknown_field: "unexpected",
  });

  assert.equal(result.success, false);
});

test("允许没有提取到联系人", () => {
  const result = friendsOutputSchema.parse({
    friends: [],
  });

  assert.equal(result.friends.length, 0);
});
