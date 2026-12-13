import { createInterface } from "node:readline/promises";

import {
  stdin,
  stdout,
} from "node:process";

export async function confirm(
  question: string,
): Promise<boolean> {
  if (!stdin.isTTY) {
    return false;
  }

  const readline = createInterface({
    input: stdin,
    output: stdout,
  });

  try {
    const answer = await readline.question(
      `${question} [y/N] `,
    );

    return ["y", "yes"].includes(
      answer.trim().toLowerCase(),
    );
  } finally {
    readline.close();
  }
}
