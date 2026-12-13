import {
  getMysqlPool,
  closeMysqlPool,
} from "../infrastructure/mysql.js";

import {
  createFriendsTable,
} from "../modules/smart-import/friend.repository.js";

try {
  const pool = getMysqlPool();

  await pool.query("SELECT 1");

  console.log("MySQL 连接成功");

  await createFriendsTable();

  console.log("friends 表初始化成功");
} catch (error) {
  console.error(error);

  process.exitCode = 1;
} finally {
  await closeMysqlPool();
}
