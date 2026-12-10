// The two errors a command throws, and two helpers for the sentences of errors: a file that cannot
// be read, and a list in words. The dev command turns a Usage into exit 2 and any other error into
// exit 1.

/** A wrong call: exit 2 with the reason. */
export class Usage extends Error {}

/** A problem in what the call names: exit 1 with the reason. */
export class Problem extends Error {}

/** "<file> cannot be read: <why>.", with why the error's message, its own last period left out. */
export const unreadable = (file: string, error: unknown): string => `${file} cannot be read: ${(error as Error).message.replace(/\.$/, "")}.`;

/** The words joined as "a", "a and b", or "a, b and c". */
export function joined(words: readonly string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}
