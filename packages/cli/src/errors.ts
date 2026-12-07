// The two errors a command throws. guarded in main.ts turns a Usage into exit 2 and any other
// error into exit 1.

/** A wrong call: exit 2 with the reason. */
export class Usage extends Error {}

/** A problem in what the call names: exit 1 with the reason. */
export class Problem extends Error {}
