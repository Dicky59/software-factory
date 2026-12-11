import type { Issue } from "./state.ts";

const MAX_TITLE = 200;
const MAX_BODY = 20_000;

/** A text file: `# Title` on the first line, the body after it. */
export function parseIssue(text: string, number: number): Issue {
  const [first = "", ...rest] = text.replaceAll("\r\n", "\n").trimStart().split("\n");
  const match = /^#\s+(.+)$/.exec(first);
  if (!match) throw new Error("The issue file must start with a line like: # Title");
  const title = match[1]!.trim();
  const body = rest.join("\n").trim();
  if (title.length > MAX_TITLE) throw new Error(`The title is over ${MAX_TITLE} characters`);
  if (body.length > MAX_BODY) throw new Error(`The body is over ${MAX_BODY} characters`);
  return { number, title, body };
}
