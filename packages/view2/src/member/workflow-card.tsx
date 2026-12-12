import type { StepView } from "@sous-run/sdk";
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { modelText, programName } from "../format.ts";
import { whenAfter } from "../run/layout.ts";
import { entriesWord } from "../run/model.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { focusQuiet } from "../ui/panel.ts";
import { CardPanel, controlOf, useCardPlace } from "./card-panel.tsx";
import { CardHead } from "./head.tsx";

// The card of a step on a workflow's graph: what the step is, its agent and model, its cap and its
// exits, as a run's step panel shows them before the step has an entry. It sits in the same frame
// as a run's cards. Escape or Close gives focus back to the box, with no scroll, and closes it.

/** The card of `step` on the graph of a workflow at `place`, its project's dir or "~". `onClose` clears the selection. */
export function WorkflowCard({ step, place, onClose }: { step: StepView; place: string; onClose: () => void }) {
  const card = useCardPlace(step.id);
  const titleId = useId();
  const close = () => {
    focusQuiet(() => controlOf(step.id))();
    onClose();
  };
  const avatar = step.kind === "agent" ? (step.avatar ?? { shape: "circle" as const, color: "slate" as const }) : { kind: step.kind };
  return (
    <CardPanel place={card} className="pop step-pop" titleId={titleId} onDismiss={close}>
      <CardHead avatar={<AvatarSvg spec={avatar} letter={(step.agent ?? step.id).charAt(0).toUpperCase()} size={28} />} name={step.id} titleId={titleId} onClose={close} />
      <dl className="kv">
        <dt>Kind</dt>
        <dd>{step.kind}</dd>
        {step.kind === "agent" ? (
          <>
            <dt>Agent</dt>
            <dd>
              {step.agent ? (
                <Link to="/agents/$name" params={{ name: step.agent }} search={{ project: place }}>
                  {step.agent}
                </Link>
              ) : (
                "none, a plain session"
              )}
            </dd>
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
                    {exit.when ? <span className="muted">{whenAfter(exit.when)}</span> : null}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        ) : null}
      </dl>
    </CardPanel>
  );
}
