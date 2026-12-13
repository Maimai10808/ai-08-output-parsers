import mysql from "mysql2/promise";

import type { Pool } from "mysql2/promise";

import {
  env,
  requireMysqlPassword,
} from "../config/env.js";

let pool: Pool | undefined;

export function getMysqlPool(): Pool {
  if (pool) {
    return pool;
  }

  pool = mysql.createPool({
    host: env.MYSQL_HOST,

    port: env.MYSQL_PORT,

    user: env.MYSQL_USER,

    password: requireMysqlPassword(),

    database: env.MYSQL_DATABASE,

    charset: "utf8mb4",

    waitForConnections: true,

    connectionLimit: 5,

    queueLimit: 20,

    dateStrings: true,

    multipleStatements: false,

    /**
     * 本地 Docker MySQL 8 使用 caching_sha2_password。
     * 不开启 TLS 时，mysql2 默认拒绝取回服务器公钥。
     * 端口只绑定在 127.0.0.1，因此这里接受这个本地风险。
     */
    allowPublicKeyRetrieval: true,
  });

  return pool;
}

export async function closeMysqlPool(): Promise<void> {
  if (!pool) {
    return;
  }

  const currentPool = pool;

  pool = undefined;

  await currentPool.end();
}
