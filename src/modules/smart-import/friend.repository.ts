import type {
  ResultSetHeader,
  RowDataPacket,
} from "mysql2/promise";

import { getMysqlPool } from "../../infrastructure/mysql.js";

import type { Friend } from "./friend.schema.js";

interface FriendRow extends RowDataPacket, Friend {
  id: number;
  created_at: string;
}

export async function createFriendsTable(): Promise<void> {
  const pool = getMysqlPool();

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS friends (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,

      name VARCHAR(50) NOT NULL,

      gender VARCHAR(10) NULL,

      birth_date DATE NULL,

      age_description VARCHAR(100) NULL,

      company VARCHAR(100) NULL,

      title VARCHAR(100) NULL,

      phone VARCHAR(30) NULL,

      wechat VARCHAR(100) NULL,

      created_at TIMESTAMP NOT NULL
        DEFAULT CURRENT_TIMESTAMP

    ) ENGINE=InnoDB
      DEFAULT CHARSET=utf8mb4
      COLLATE=utf8mb4_unicode_ci
  `);
}

export async function insertFriends(
  friends: readonly Friend[],
): Promise<number> {
  if (friends.length === 0) {
    return 0;
  }

  const pool = getMysqlPool();

  /**
   * 动态生成占位符，而不是直接拼接用户数据。
   *
   * SQL 结构由程序控制，字段值由驱动绑定。
   */
  const placeholders = friends
    .map(() => "(?, ?, ?, ?, ?, ?, ?, ?)")
    .join(", ");

  const values = friends.flatMap((friend) => [
    friend.name,
    friend.gender,
    friend.birth_date,
    friend.age_description,
    friend.company,
    friend.title,
    friend.phone,
    friend.wechat,
  ]);

  const sql = `
    INSERT INTO friends (
      name,
      gender,
      birth_date,
      age_description,
      company,
      title,
      phone,
      wechat
    )
    VALUES ${placeholders}
  `;

  const [result] =
    await pool.execute<ResultSetHeader>(
      sql,
      values,
    );

  return result.affectedRows;
}

export async function listFriends(): Promise<FriendRow[]> {
  const pool = getMysqlPool();

  const [rows] = await pool.query<FriendRow[]>(`
    SELECT
      id,
      name,
      gender,
      birth_date,
      age_description,
      company,
      title,
      phone,
      wechat,
      created_at
    FROM friends
    ORDER BY id DESC
    LIMIT 100
  `);

  return rows;
}
