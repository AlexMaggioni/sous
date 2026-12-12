import { SousError } from "../api/client.ts";

/** The page for a path that names no screen. The shell around it stays. */
export function NotFound() {
  return (
    <div className="scroll">
      <div className="page">
        <h1>No such page</h1>
      </div>
    </div>
  );
}

/** The kinds of thing a Build page names, as E's "No such" pages say them. */
export type ThingKind = "workflow" | "agent" | "skill" | "server";

/** E's page for a Build name the catalog does not hold: "No such workflow", "No such agent", and so on. */
export function NoSuch({ what }: { what: ThingKind }) {
  return (
    <div className="scroll">
      <div className="page">
        <h1>{`No such ${what}`}</h1>
      </div>
    </div>
  );
}

/** A read's failure that says the catalog has no such thing: sous serve answered 404. */
export const isMissing = (error: Error) => error instanceof SousError && error.status === 404;

/**
 * The page for a failed read of a Build page that is not a 404, such as a 500 or a dropped
 * connection. It shows sous serve's words for it.
 */
export function ReadFailed({ error }: { error: Error }) {
  return (
    <div className="scroll">
      <div className="page">
        <p className="muted">{error.message}</p>
      </div>
    </div>
  );
}
