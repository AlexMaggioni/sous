import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useId, useRef, useState, type FormEvent } from "react";
import type { AgentRow, Home, Size, StartRequest, WorkflowRow } from "../api/contract.ts";
import { agentsQuery, homeQuery, placeOf, useStartRun, workflowQuery, workflowsQuery } from "../api/queries.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { PlusIcon, XIcon } from "../ui/icons.tsx";
import { useToast } from "../ui/toast.tsx";
import { StartSelect } from "./start-select.tsx";

// E's pageStart: the size of the run, the project it runs in, and the fields of that size. Start
// posts a StartRequest to /runs and opens the page of the run the answer names (DESIGN.md B5).
// The size, the project and the workflow live in the search, so a link such as a workflow page's
// can fill them.
// A workflow's Start waits for its inputs to load, so a quick click never posts inputs {}. A failed
// read of the inputs counts as none, so Start posts and the server's refusal shows as a toast. A team
// when the project and the user have no agent shows a toast and posts nothing.

const SIZES: Array<{ size: Size; label: string; text: string }> = [
  { size: "session", label: "One session", text: "One agent session from a prompt. Its page shows the session and its thread, no graph." },
  { size: "team", label: "A team of agents", text: "An ad hoc team from agent names, a chain. Its page shows the team graph." },
  { size: "workflow", label: "A workflow", text: "A saved workflow file: a team with routes, gate commands and inputs." },
];

const NO_AGENT = "None, a plain Claude Code session";
type Place = NonNullable<StartRequest["place"]>;
const PLACES: Array<{ place: Place; label: string }> = [
  { place: "worktree", label: "A new worktree" },
  { place: "folder", label: "This folder" },
];
const NO_AGENTS = "No agents found. Add one to .claude/agents.";

/** A row of the user's, or of the project at `dir`, as resolveAgent and findWorkflow read them. */
const usable = (dir: string) => (row: { project?: { dir: string } }) => !row.project || row.project.dir === dir;

/**
 * The workflows a start in `dir` can run, each name once, in the order listed. When the user and the
 * project both have a name, the project's wins, as findWorkflow picks.
 */
function workflowsIn(rows: WorkflowRow[], dir: string): WorkflowRow[] {
  const byName = new Map<string, WorkflowRow>();
  for (const row of rows.filter(usable(dir))) {
    const had = byName.get(row.name);
    if (!had || (!had.project && row.project)) byName.set(row.name, row);
  }
  return [...byName.values()];
}

/** `text` as a sentence, with its full stop. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/** The start page at /start. */
export function StartPage() {
  const search = useSearch({ from: "/start" });
  const navigate = useNavigate();
  const home = useQuery(homeQuery()).data;
  const size = search.size ?? "workflow";
  const pickSize = (values: Size[]) => {
    const [next] = values;
    if (next) void navigate({ to: "/start", search: (prev) => ({ ...prev, size: next }), replace: true });
  };
  return (
    <div className="scroll">
      <div className="page narrow">
        <div className="head">
          <h1>Start a run</h1>
        </div>
        <div className="sec" style={{ marginTop: 20 }}>
          <ToggleGroup className="qbar" aria-label="Size" value={[size]} onValueChange={pickSize}>
            {SIZES.map((each) => (
              <Toggle key={each.size} value={each.size} className={(state) => (state.pressed ? "on" : "")}>
                {each.label}
              </Toggle>
            ))}
          </ToggleGroup>
          <p className="size-desc">{SIZES.find((each) => each.size === size)?.text}</p>
        </div>
        {home ? <StartForm home={home} size={size} /> : null}
      </div>
    </div>
  );
}

/** The project field and the fields of `size`, and Start. */
function StartForm({ home, size }: { home: Home; size: Size }) {
  const search = useSearch({ from: "/start" });
  const navigate = useNavigate();
  const toast = useToast();
  const ids = useId();
  const [prompt, setPrompt] = useState("");
  const [agent, setAgent] = useState<string | null>(null);
  const [team, setTeam] = useState<string[]>([]);
  const [brief, setBrief] = useState("");
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [place, setPlace] = useState<Place | null>(null);
  const promptBox = useRef<HTMLTextAreaElement>(null);
  const briefBox = useRef<HTMLTextAreaElement>(null);
  const addAgent = useRef<HTMLButtonElement>(null);

  const dir = home.projects.some((project) => project.dir === search.project) ? (search.project as string) : home.here.dir;
  // A project with no git commit has no HEAD for a worktree to branch from, so a run there works in the folder.
  const folderOnly = home.projects.find((project) => project.dir === dir)?.folderOnly === true;
  const agentsRead = useQuery(agentsQuery()).data;
  const agentRows = (agentsRead ?? []).filter(usable(dir));
  const agents = [...new Set(agentRows.map((row) => row.name))];
  const flows = workflowsIn(useQuery(workflowsQuery()).data ?? [], dir);
  const flow = flows.find((row) => row.name === search.workflow) ?? flows[0];
  const specRead = useQuery({ ...workflowQuery(flow?.name ?? "", dir), enabled: flow !== undefined });
  const spec = specRead.data;
  // A failed read counts as a spec with no inputs, so Start posts and the server's refusal shows.
  const specLoaded = flow !== undefined && ((spec !== undefined && spec.file === flow.file) || specRead.isError);
  const specs = specLoaded && spec && spec.file === flow.file ? spec.inputs : [];
  const picked = agent !== null && agents.includes(agent) ? agent : null;
  const chosen = team.filter((name) => agents.includes(name));
  // The place shows the folder in a project with no commit, else the person's pick, else the workflow's place line, else a new worktree.
  const shownPlace = folderOnly ? "folder" : (place ?? (size === "workflow" && spec && spec.file === flow?.file ? spec.place : "worktree"));
  const valueOf = (name: string) => inputs[`${flow?.file}:${name}`] ?? specs.find((each) => each.name === name)?.default ?? "";

  const set = (next: { project?: string; workflow?: string }) => void navigate({ to: "/start", search: (prev) => ({ ...prev, ...next }), replace: true });
  const start = useStartRun();

  /**
   * The request of the form, with the place when the person picked one or the project has no commit,
   * or none after it focuses the first field it needs.
   */
  const request = (): StartRequest | undefined => {
    const where = folderOnly || place ? { place: shownPlace } : {};
    if (size === "session") {
      if (!prompt.trim()) return void promptBox.current?.focus();
      return { project: dir, ...where, size, prompt: prompt.trim(), ...(picked ? { agent: picked } : {}) };
    }
    if (size === "team") {
      if (agentsRead && !agents.length) return void toast(NO_AGENTS);
      if (!chosen.length) return void addAgent.current?.focus();
      if (!brief.trim()) return void briefBox.current?.focus();
      return { project: dir, ...where, size, agents: chosen, brief: brief.trim() };
    }
    if (!flow || !specLoaded) return undefined;
    const values: Record<string, string> = {};
    for (const each of specs) {
      const value = valueOf(each.name).trim();
      if (value) values[each.name] = value;
      else if (each.required) return void document.getElementById(`${ids}-in-${each.name}`)?.focus();
    }
    return { project: dir, ...where, size, workflow: flow.name, inputs: values };
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const sent = request();
    if (sent && !start.isPending)
      start.mutate(sent, {
        onSuccess: (answer) => {
          if (answer.run) void navigate({ to: "/runs/$id", params: { id: answer.run } });
          else toast(answer.out.trim() || "sous serve started no run.");
        },
        onError: (error) => toast(error.message),
      });
  };

  /**
   * The avatar of the agent `name` that resolveAgent runs. It checks every Claude folder before any
   * Codex folder, so a Claude row comes before a Codex row, and within a program the picked
   * project's row comes before the user's.
   */
  const avatarOf = (name: string) => {
    const rows = agentRows.filter((row) => row.name === name);
    const rank = (row: AgentRow) => (row.program === "claude" ? 0 : 2) + (row.project ? 0 : 1);
    return rows.reduce<AgentRow | undefined>((best, row) => (!best || rank(row) < rank(best) ? row : best), undefined)?.avatar;
  };
  return (
    <form className="sec" style={{ marginTop: 16 }} onSubmit={submit}>
      <div className="field">
        <StartSelect
          label="Project"
          value={dir}
          choices={home.projects.map((project) => ({ value: project.dir, label: project.name }))}
          onChange={(value) => value && set({ project: value })}
        />
      </div>
      <div className="field">
        <label id={`${ids}-place`}>Where it works</label>
        <div>
          <ToggleGroup
            className="qbar"
            aria-labelledby={`${ids}-place`}
            value={[shownPlace]}
            onValueChange={(values: Place[]) => {
              const [next] = values;
              if (next) setPlace(next);
            }}
          >
            {PLACES.map((each) => (
              <Toggle key={each.place} value={each.place} disabled={folderOnly && each.place === "worktree"} className={(state) => (state.pressed ? "on" : "")}>
                {each.label}
              </Toggle>
            ))}
          </ToggleGroup>
        </div>
        <span className="hint">
          {folderOnly ? (
            "The project has no git commit to branch from, so the run works in this folder."
          ) : (
            <>
              In a new worktree, the run works on a branch <span className="mono">sous/&lt;run&gt;</span> of its own. In this folder, it works on the branch
              the project has checked out.
            </>
          )}
        </span>
      </div>
      {size === "session" ? (
        <>
          <div className="field">
            <label htmlFor={`${ids}-prompt`}>Prompt</label>
            <textarea id={`${ids}-prompt`} ref={promptBox} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Fix the failing date test." />
          </div>
          <div className="field">
            <StartSelect
              label="Agent"
              value={picked}
              choices={[{ value: null, label: NO_AGENT }, ...agents.map((name) => ({ value: name, label: name }))]}
              onChange={setAgent}
            />
          </div>
        </>
      ) : size === "team" ? (
        <>
          <div className="field">
            <label id={`${ids}-agents`}>Agents, in order</label>
            <div>
              <div className="chips" role="group" aria-labelledby={`${ids}-agents`}>
                {chosen.map((name) => (
                  <span key={name} className="chip">
                    {avatarOf(name) ? <AvatarSvg spec={avatarOf(name)!} letter={name.charAt(0).toUpperCase()} size={18} /> : null}
                    {name}
                    <button type="button" className="x" aria-label={`Remove ${name}`} onClick={() => setTeam(chosen.filter((each) => each !== name))}>
                      <XIcon />
                    </button>
                  </span>
                ))}
                <StartSelect
                  label="Add an agent"
                  triggerRef={addAgent}
                  trigger={
                    <>
                      <PlusIcon />
                      Add an agent
                    </>
                  }
                  value={null}
                  disabled={agents.every((name) => chosen.includes(name))}
                  choices={agents.filter((name) => !chosen.includes(name)).map((name) => ({ value: name, label: name }))}
                  onChange={(value) => value && setTeam([...chosen, value])}
                />
              </div>
            </div>
            <span className="hint">Each one hands to the next, and any of them may hand to any other. The last one hands to done.</span>
          </div>
          <div className="field">
            <label htmlFor={`${ids}-brief`}>Brief</label>
            <textarea
              id={`${ids}-brief`}
              ref={briefBox}
              value={brief}
              onChange={(event) => setBrief(event.target.value)}
              placeholder="What the team should do. The first agent gets it."
            />
          </div>
        </>
      ) : (
        <>
          <div className="field">
            <StartSelect
              label="Workflow"
              value={flow?.name ?? null}
              choices={flows.map((row) => ({ value: row.name, label: row.name }))}
              onChange={(value) => value && set({ workflow: value })}
            />
            {flow ? (
              <span className="hint">
                {flow.description ? `${sentence(flow.description)} ` : null}
                <Link to="/workflows/$name" params={{ name: flow.name }} search={{ project: placeOf(flow.project) }} style={{ textDecoration: "underline" }}>
                  See its team
                </Link>
              </span>
            ) : (
              <span className="hint">No workflow in this project or in your workflows folder.</span>
            )}
          </div>
          {specs.map((each) => (
            <div key={each.name} className="field">
              <label htmlFor={`${ids}-in-${each.name}`}>
                {each.name} {each.required ? <span className="req">required</span> : null}
              </label>
              <input
                id={`${ids}-in-${each.name}`}
                value={valueOf(each.name)}
                placeholder={each.description}
                onChange={(event) => setInputs({ ...inputs, [`${flow?.file}:${each.name}`]: event.target.value })}
              />
              {each.description ? <span className="hint">{each.description}</span> : null}
            </div>
          ))}
        </>
      )}
      <div className="form-foot">
        <button type="submit" className="btn ink" disabled={start.isPending || (size === "workflow" && !specLoaded)}>
          Start
        </button>
        <span className="muted">Runs in the background. Its page opens.</span>
      </div>
    </form>
  );
}
