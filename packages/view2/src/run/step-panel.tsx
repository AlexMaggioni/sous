import type { EntryView, RunView, ScriptView, StepView } from "@sous-run/sdk";
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { useOpenEntry } from "../api/run-queries.ts";
import { formatDuration, modelText, programName } from "../format.ts";
import { CardPanel, controlOf, useCardPlace } from "../member/card-panel.tsx";
import { CardHead } from "../member/head.tsx";
import { CheckIcon, StateIcon } from "../ui/icons.tsx";
import { Markdown } from "../ui/markdown.tsx";
import { focusQuiet } from "../ui/panel.ts";
import { RelativeTime } from "../ui/relative-time.tsx";
import { TOASTS, useToast } from "../ui/toast.tsx";
import { CopyButton } from "../ui/copy.tsx";
import { visibleLines } from "../visible.ts";
import { activePaths, entriesWord, type Found, findEntry, lastOf, receivedOf, shownEntry } from "./model.ts";
import { ArtifactLinks, EntryAvatar } from "./parts.tsx";

// The panel of a step, opened by a click on its box: its settings and exits, then each entry with
// the message it received, its handoff message, its scripts with their exit codes and output, its
// artifacts and a link to its transcript. Message aims the box at the step's entry, and Join opens
// the entry's session in a terminal app, as a member's card did.

/** What a step's entry says it handed on: a handoff message, a script's output, or a note. */
const MESSAGE_LABEL: Record<StepView["kind"], string> = {
  agent: "Handoff message",
  approval: "Your note",
  script: "Output",
  workflow: "Result",
  parallel: "Result",
};

/** The output of a handoff script that refused the handoff: the text of the refused event. */
function refusedText(run: RunView, entry: string, script: ScriptView): string | undefined {
  if (script.phase !== "handoff" || script.code === 0) return undefined;
  const refused = lastOf(run.events, (event) => event.kind === "refused" && event.entry === entry && event.why === "script");
  return refused?.kind === "refused" ? refused.text : undefined;
}

/** One script that ran for an entry: its command, exit code and time, and its output or problems. */
function ScriptLine({ run, entry, script }: { run: RunView; entry: string; script: ScriptView }) {
  const ok = script.code === 0 && !script.problems?.length;
  const output = refusedText(run, entry, script);
  return (
    <li className="script-l" data-code={script.code}>
      <span className={ok ? "ok" : "bad"}>{ok ? <CheckIcon /> : <StateIcon state="failed" />}</span>
      <span>
        <span className="mono cmd">{script.command}</span> exited with code {script.code} in {formatDuration(script.ms)}.
        {script.changed ? " The agent changed the script file, and sous ran its own copy." : null}
      </span>
      {script.problems?.length ? (
        <ul className="problems">
          {script.problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      {output ? <pre className="out">{visibleLines(output)}</pre> : null}
    </li>
  );
}

/** The exit the entry before `entry` took to lead to it. */
function exitInto(run: RunView, entry: EntryView): string | undefined {
  const entered = lastOf(run.events, (event) => event.kind === "entered" && event.entry === entry.path);
  if (entered?.kind === "entered" && entered.exit) return entered.exit;
  return entry.from ? findEntry(run, entry.from)?.entry.exit : undefined;
}

/** One entry of the step, with what it got and what it handed on. */
function EntrySection({ run, step, entry }: { run: RunView; step: StepView; entry: EntryView }) {
  const received = receivedOf(run, entry);
  const into = exitInto(run, entry);
  return (
    <section className="entry-sec" data-entry={entry.path} aria-label={`Entry ${entry.path}`}>
      <div className="entry-h">
        <StateIcon state={entry.state} />
        <b className="mono">{entry.path}</b>
        <span className="muted">{entry.state}</span>
        <span className="when">
          <RelativeTime at={entry.startedAt} />
        </span>
      </div>
      {entry.from || entry.exit ? (
        <div className="muted entry-from">
          {entry.from ? (
            <>
              After <span className="mono">{entry.from}</span>
              {into ? (
                <>
                  {" "}took <span className="mono">{into}</span>
                </>
              ) : null}
              .{" "}
            </>
          ) : null}
          {entry.exit ? (
            <>
              It took <span className="mono">{entry.exit}</span>.
            </>
          ) : null}
        </div>
      ) : null}
      {received ? (
        <div className="pop-sec">
          <div className="lbl">Message it received</div>
          <Markdown className="quote">{received}</Markdown>
        </div>
      ) : null}
      {entry.message ? (
        <div className="pop-sec">
          <div className="lbl">{MESSAGE_LABEL[step.kind]}</div>
          <Markdown className="quote">{entry.message}</Markdown>
        </div>
      ) : null}
      {entry.scripts.length ? (
        <div className="pop-sec">
          <div className="lbl">Scripts</div>
          <ul className="scripts">
            {entry.scripts.map((script, index) => (
              <ScriptLine key={`${script.command}-${index}`} run={run} entry={entry.path} script={script} />
            ))}
          </ul>
        </div>
      ) : null}
      {entry.artifacts.length ? (
        <div className="pop-sec">
          <div className="lbl">Artifacts</div>
          <ArtifactLinks run={run} entry={entry.path} files={entry.artifacts.map((artifact) => artifact.file)} />
        </div>
      ) : null}
      {step.kind === "agent" ? (
        <Link to="/runs/$id/transcript" params={{ id: run.id }} search={{ entry: entry.path }} className="link transcript-l">
          Read its transcript
        </Link>
      ) : null}
    </section>
  );
}

/** Message and Join for the entry the step shows. */
function Actions({ run, entry, onMessage }: { run: RunView; entry: EntryView; onMessage: (entry: string) => void }) {
  const opening = useOpenEntry(run.id);
  const toast = useToast();
  const waits = run.waits.some((wait) => wait.entry === entry.path);
  const command = `sous join ${run.id} ${entry.path}`;
  return (
    <div className="pop-actions">
      {run.can.tell || waits ? (
        <button type="button" className="btn" onClick={() => onMessage(entry.path)}>
          Message
        </button>
      ) : null}
      {entry.sessionId ? (
        <>
          <button type="button" className="btn ink" disabled={opening.isPending} onClick={() => opening.mutate(entry.path, { onError: (error) => toast(error.message) })}>
            Join
          </button>
          <CopyButton text={command} label="Copy the join command" done={TOASTS.command} />
        </>
      ) : null}
    </div>
  );
}

/** The panel of the step `found`, beside its box `anchor`. */
export function StepPanel(props: { run: RunView; found: Found; anchor: string; enter: boolean; onClose: () => void; onMessage: (entry: string) => void }) {
  const { run, found, anchor, enter, onClose, onMessage } = props;
  const { step } = found;
  const place = useCardPlace(anchor);
  const titleId = useId();
  const close = () => {
    focusQuiet(() => controlOf(anchor))();
    onClose();
  };
  const shown = shownEntry(step, activePaths(run));
  const avatarEntry = shown?.path ?? `${found.frame.path ? `${found.frame.path}/` : ""}${step.id}.1`;
  const status = (
    <>
      <StateIcon state={step.state} />
      {step.entries.length ? `${step.state}, ${entriesWord(step.entries.length)}` : step.state}
    </>
  );
  return (
    <CardPanel place={place} className="pop step-pop" titleId={titleId} enter={enter} onDismiss={close}>
      <CardHead avatar={<EntryAvatar run={run} entry={avatarEntry} size={28} />} name={step.id} titleId={titleId} status={status} onClose={close} />
      <dl className="kv">
        <dt>Kind</dt>
        <dd>{step.kind}</dd>
        {step.kind === "agent" ? (
          <>
            <dt>Agent</dt>
            <dd>{step.agent ?? "none"}</dd>
            <dt>Model</dt>
            <dd>
              {step.harness ? `${programName(step.harness)}, ` : null}
              {modelText(step.model, step.effort)}
            </dd>
          </>
        ) : null}
        {step.maxEntries ? (
          <>
            <dt>Cap</dt>
            <dd>{entriesWord(step.maxEntries)}</dd>
          </>
        ) : null}
        {step.exits.length ? (
          <>
            <dt>Exits</dt>
            <dd>
              <ul className="exits">
                {step.exits.map((exit) => (
                  <li key={exit.name}>
                    <span className="mono">{exit.name}</span> to <span className="mono">{exit.to}</span>
                    {exit.when ? <span className="muted">, when {exit.when}</span> : null}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        ) : null}
      </dl>
      {step.entries.length ? (
        [...step.entries].reverse().map((entry) => <EntrySection key={entry.path} run={run} step={step} entry={entry} />)
      ) : (
        <p className="muted pop-sec">No entry yet. It starts when an exit leads to it.</p>
      )}
      {shown && step.kind === "agent" ? <Actions run={run} entry={shown} onMessage={onMessage} /> : null}
    </CardPanel>
  );
}
