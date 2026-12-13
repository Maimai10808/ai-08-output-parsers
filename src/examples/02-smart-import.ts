import {
  extractFriends,
  saveExtractedFriends,
} from "../modules/smart-import/friend.service.js";

import {
  listFriends,
} from "../modules/smart-import/friend.repository.js";

import {
  closeMysqlPool,
} from "../infrastructure/mysql.js";

import { confirm } from "../utils/confirm.js";

const sampleText = `
以下是用于测试的虚构联系人资料。

第一个是张总，女，30出头，
在腾讯做技术总监。

第二个是李工，男，大概28岁，
在阿里云做架构师，
微信号是 demo_lee_arch。

第三个是陈经理，女，
1991年5月12日出生，
在美团做产品经理，
微信号是 demo_chen_pm。
`;

/**
 * pnpm 会把脚本参数前的单独 "--" 原样传进 argv。
 * 它不是用户文本的一部分。
 */
const input =
  process.argv
    .slice(2)
    .filter((argument) => argument !== "--")
    .join(" ")
    .trim() || sampleText;

try {
  console.log("原始输入：");

  console.log(input);

  const start = performance.now();

  const friends = await extractFriends(input);

  console.log("\n提取结果：");

  console.log(
    JSON.stringify(friends, null, 2),
  );

  console.log(
    `提取耗时：${(
      performance.now() - start
    ).toFixed(2)} ms`,
  );

  if (friends.length === 0) {
    console.log("没有发现联系人信息");
  } else {
    console.table(friends);

    const approved = await confirm(
      `是否将这 ${friends.length} 条记录写入数据库？`,
    );

    if (!approved) {
      console.log("已取消数据库写入");
    } else {
      const count =
        await saveExtractedFriends(friends);

      console.log(
        `成功写入 ${count} 条记录`,
      );

      const rows = await listFriends();

      console.table(rows);
    }
  }
} catch (error) {
  console.error(error);

  process.exitCode = 1;
} finally {
  await closeMysqlPool();
}
