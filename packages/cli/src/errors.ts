// The two errors a command throws, and the sentence of a file that cannot be read. guarded in
// main.ts turns a Usage into exit 2 and any other error into exit 1.

/** A wrong call: exit 2 with the reason. */
export class Usage extends Error {}

/** A problem in what the call names: exit 1 with the reason. */
export class Problem extends Error {}

/** "<file> cannot be read: <why>.", with why the error's message, its own last period left out. */
export const unreadable = (file: string, error: unknown): string => `${file} cannot be read: ${(error as Error).message.replace(/\.$/, "")}.`;
