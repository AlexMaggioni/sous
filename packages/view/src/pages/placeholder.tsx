import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { SousError } from "../api/client.ts";
import { runQuery } from "../api/queries.ts";

// Each screen's stand-in until its stage builds it: an h1 with the screen's name and its params.

/** The h1 of a screen: its name, then each param as "key value". */
export function Placeholder({ screen, params = {}, children }: { screen: string; params?: Record<string, string>; children?: ReactNode }) {
  const words = [screen, ...Object.entries(params).map(([key, value]) => `${key} ${value}`)];
  return (
    <div className="scroll">
      <div className="page">
        <h1>{words.join(", ")}</h1>
        {children}
      </div>
    </div>
  );
}

/** A run's stand-in. It reads /api/runs/<id> and shows the run's title, or sous serve's words for why there is none. */
export function RunPlaceholder({ id, member }: { id: string; member?: string }) {
  const run = useQuery(runQuery(id));
  return (
    <Placeholder screen="Run" params={member ? { id, member } : { id }}>
      {run.data ? <p>{run.data.title}</p> : null}
      {run.error instanceof SousError ? <p className="muted">{run.error.message}</p> : null}
    </Placeholder>
  );
}
