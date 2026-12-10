import type { MemberView, Run, RunStatus } from "../api/contract.ts";
import { programName } from "../format.ts";
import { JoinActions } from "../member/join.tsx";
import { AvatarSvg } from "../ui/avatar.tsx";
import { MemberIcon } from "../ui/icons.tsx";

// E's soloCard: a session's one member in place of the team graph (decision 8). It names the
// member's agent, or when no agent file started it, the program it runs on: "a plain Claude Code
// session" or "a plain Codex session". While the run has not ended, it has the member's Message and
// Join actions, as the member card does.

/** The statuses of a run that has ended. Its cards have no Join. */
export const ENDED: RunStatus[] = ["done", "failed", "stopped", "interrupted"];

/** E's memberLine: what the member does now, in a few words. The graph's nodes and the member card show it too. */
export function memberLine(run: Run, member: MemberView): string {
  if (member.state === "joined") return "you are in this session";
  if (member.state === "working") return member.now || "working";
  if (member.state === "asking") {
    const need = run.needs.find((each) => each.member === member.name);
    return need?.kind === "approval" ? "waits for your approval" : "asks you a question";
  }
  if (member.state === "failed") return "its handoff failed";
  return member.state;
}

/**
 * The card of a session's member: its first member that is neither setup nor the overseer, else its
 * first member. Message calls `onMessage` with the member's name.
 */
export function SoloCard({ run, onMessage }: { run: Run; onMessage?: (member: string) => void }) {
  const member = run.members.find((each) => !each.setup && each.name !== "overseer") ?? run.members[0];
  if (!member) return null;
  return (
    <div className="solo">
      <div className="solo-top">
        <AvatarSvg spec={member.avatar} letter={member.name.charAt(0).toUpperCase()} size={36} />
        <div>
          <div className="solo-n">
            {member.name}{" "}
            <span className="muted">{member.agentFile ? `the ${member.agent} agent` : `a plain ${programName(member.program)} session`}</span>
          </div>
          <div className="solo-now">
            <MemberIcon state={member.state} />
            <span>{memberLine(run, member)}</span>
          </div>
        </div>
      </div>
      <div className="lbl" style={{ marginTop: 14 }}>
        Last text
      </div>
      <div className="quote">{member.last || "Nothing yet."}</div>
      {ENDED.includes(run.status) ? null : (
        <div className="pop-actions">
          <JoinActions join={member.join} joined={member.state === "joined"} onMessage={onMessage ? () => onMessage(member.name) : undefined} />
        </div>
      )}
    </div>
  );
}
