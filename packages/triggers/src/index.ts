// Triggers of sous: outside events that start runs. The package reaches the engine only through
// the server's API, with the sdk's client. docs/features/triggers/DESIGN.md describes it.

/** The triggers part that `sous serve` gives the server. Ticket 4 of the build makes it. */
export function triggersPart(): never {
  throw new Error("The triggers part is not built yet.");
}
