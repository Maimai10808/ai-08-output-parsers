import { z } from "zod";

/**
 * 所有无法从原始文本确认的信息都允许为 null。
 *
 * 不允许模型为了满足数据结构而虚构信息。
 */
export const friendSchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(50)
      .describe("原始文本中出现的姓名或称呼"),

    gender: z
      .enum(["男", "女"])
      .nullable()
      .describe("明确提供的性别，否则为 null"),

    birth_date: z
      .iso.date()
      .nullable()
      .describe(
        "明确提供的完整出生日期，不能根据年龄推测",
      ),

    age_description: z
      .string()
      .max(100)
      .nullable()
      .describe(
        "原始年龄描述，例如大概28岁、30出头",
      ),

    company: z
      .string()
      .max(100)
      .nullable()
      .describe("公司名称"),

    title: z
      .string()
      .max(100)
      .nullable()
      .describe("职位或头衔"),

    phone: z
      .string()
      .max(30)
      .nullable()
      .describe("原始文本中的电话号码"),

    wechat: z
      .string()
      .max(100)
      .nullable()
      .describe("原始文本中的微信号"),
  })
  .strict();

/**
 * 使用对象作为根节点，而不是直接使用数组。
 *
 * 部分 Provider 的工具参数或原生 JSON Schema
 * 对根节点类型存在限制。
 */
export const friendsOutputSchema = z
  .object({
    friends: z
      .array(friendSchema)
      .max(50)
      .describe("从文本中提取的所有联系人"),
  })
  .strict();

export type Friend = z.infer<typeof friendSchema>;

export type FriendsOutput = z.infer<
  typeof friendsOutputSchema
>;
