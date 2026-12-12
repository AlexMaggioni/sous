// The errors a command throws, and three helpers for the sentences of errors: a file that cannot be
// read, a file that does not parse, and a list in words. The dev command turns a Usage into exit 2
// and any other error into exit 1. The server answers a Usage with 400, a Missing with 404 and any
// other Problem with 409 (design 9.3).

/** A wrong call: exit 2 with the reason. */
export class Usage extends Error {}

/** A problem in what the call names: exit 1 with the reason. */
export class Problem extends Error {}

/** A run, an entry or a file the call names that is not there. */
export class Missing extends Problem {}

/** "<file> cannot be read: <why>.", with why the error's message, its own last period left out. */
export const unreadable = (file: string, error: unknown): string => `${file} cannot be read: ${(error as Error).message.replace(/\.$/, "")}.`;

/**
 * A parser's error as the end of one sentence: the first line of its message, without the code
 * frame the YAML and TOML parsers add below it, then where the parser stopped and a period. YAML
 * writes the line and column in that first line. TOML gives them as properties of the error.
 */
export function parseError(error: unknown): string {
  const first = (error as Error).message.split("\n")[0]!.trim().replace(/^Invalid TOML document: /, "").replace(/[:.]$/, "");
  const { line, column } = error as { line?: unknown; column?: unknown };
  const at = typeof line === "number" && typeof column === "number" && !/ at line \d+/.test(first) ? ` at line ${line}, column ${column}` : "";
  return `${first}${at}.`;
}

/** The words joined as "a", "a and b", or "a, b and c". */
export function joined(words: readonly string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}
