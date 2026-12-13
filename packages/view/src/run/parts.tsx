import type { ArtifactView, ExitView, RunView } from "@sous-run/sdk";
import { Link } from "@tanstack/react-router";
import { AvatarSvg } from "../ui/avatar.tsx";
import { FileIcon } from "../ui/icons.tsx";
import { whenAfter } from "./layout.ts";
import { findStep, lastPart, stepOfEntry, type ThreadFilter } from "./model.ts";

// Small parts the run view's thread, panel and box share: an entry's avatar, an entry's name that
// selects its step, a list of artifacts that link to the artifact view, and a step's exits, which a
// workflow's step card shows too.

/** The avatar of the step an entry belongs to: its agent's, the mark of its kind, or a helper's. */
export function EntryAvatar({ run, entry, size }: { run: Pick<RunView, "frame">; entry: string; size: number }) {
  const found = findStep(run, stepOfEntry(entry));
  const letter = lastPart(stepOfEntry(entry)).charAt(0).toUpperCase();
  if (!found) return <AvatarSvg spec={{ kind: "helper" }} letter={letter} size={size} />;
  const { step } = found;
  const spec = step.kind === "agent" ? (step.avatar ?? { shape: "circle" as const, color: "slate" as const }) : { kind: step.kind };
  return <AvatarSvg spec={spec} letter={(step.agent ?? step.id).charAt(0).toUpperCase()} size={size} />;
}

/** An entry's path as a button that selects its step, or as text when the run has no such step. */
export function EntryName({ run, entry, onSelect }: { run: Pick<RunView, "frame">; entry: string; onSelect: (filter: ThreadFilter) => void }) {
  const key = stepOfEntry(entry);
  if (!findStep(run, key)) return <span className="who mono">{entry}</span>;
  return (
    <button type="button" className="who mono" onClick={() => onSelect({ step: key })}>
      {entry}
    </button>
  );
}

/** Links to the artifact view, one for each file an entry saved. */
export function ArtifactLinks({ run, entry, files }: { run: Pick<RunView, "id">; entry: string; files: readonly string[] }) {
  if (!files.length) return null;
  return (
    <ul className="files">
      {files.map((file) => (
        <li key={file}>
          <Link to="/runs/$id/artifact" params={{ id: run.id }} search={{ entry, file }} className="file-link">
            <FileIcon />
            <span className="mono">{file}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The artifacts of a run or an approval as links, each with the entry that saved it. */
export function ArtifactList({ run, artifacts }: { run: Pick<RunView, "id">; artifacts: readonly ArtifactView[] }) {
  if (!artifacts.length) return null;
  return (
    <ul className="files">
      {artifacts.map((artifact) => (
        <li key={artifact.path}>
          <Link to="/runs/$id/artifact" params={{ id: run.id }} search={{ entry: artifact.entry, file: artifact.file }} className="file-link">
            <FileIcon />
            <span className="mono">{artifact.file}</span>
          </Link>{" "}
          <span className="muted mono">{artifact.entry}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A step's exits, each as "<name> to <target>", or as the target alone when the exit is named as
 * its target, as a plain `to: review` is, then its `when`.
 */
export function ExitList({ exits }: { exits: readonly ExitView[] }) {
  return (
    <ul className="exits">
      {exits.map((exit) => (
        <li key={exit.name}>
          {exit.name === exit.to ? null : (
            <>
              <span className="mono">{exit.name}</span> to{" "}
            </>
          )}
          <span className="mono">{exit.to}</span>
          {exit.when ? <span className="muted">{whenAfter(exit.when)}</span> : null}
        </li>
      ))}
    </ul>
  );
}
