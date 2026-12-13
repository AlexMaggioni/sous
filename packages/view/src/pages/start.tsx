import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { type InputView, type Project, SousError, type StartRequest, type WorkflowRow } from "@sous-run/sdk";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { projectCatalogQuery, projectsQuery, useStartRun } from "../api/queries.ts";
import type { StartSize } from "../router.tsx";
import { useToast } from "../ui/toast.tsx";
import { StartSelect } from "./start-select.tsx";

// E's pageStart: what the run starts, the project it runs in, and the fields of that start. Start
// posts a StartRequest to POST /runs and opens the page of the run the answer names (design 9.3).
// The size, the project and the workflow live in the search, so a link such as a workflow page's
// can fill them. The projects are those of GET /projects, the folders runs came from, the newest
// run's first, so Start picks that one first (decision 97). "Another folder" takes any folder by
// its path, as a first run needs. The workflows and agents are those GET /catalog lists for the
// project or the folder typed: its own, and the user's it does not shadow.

const SIZES: Array<{ size: StartSize; label: string; text: string }> = [
  { size: "session", label: "One session", text: "One agent session from a prompt. Its page shows the session and its transcript." },
  { size: "workflow", label: "A workflow", text: "A saved workflow file: its steps, the exits between them and its inputs." },
];

const NO_AGENT = "None, a plain session";
const ANOTHER = "Another folder";
type Place = NonNullable<StartRequest["place"]>;
const PLACES: Array<{ place: Place; label: string }> = [
  { place: "worktree", label: "A new worktree" },
  { place: "folder", label: "This folder" },
];

/** How long, in ms, a typed folder stays the same before Start reads its catalog. */
const SETTLE_MS = 300;

/** `value` once it has stayed the same for SETTLE_MS, so a folder being typed is read once the person pauses. */
function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

/** The hands-off box: style.css gives a field's input the field's whole width, which a checkbox does not take. */
const CHECKBOX = { width: "auto", padding: 0, marginTop: 10 } as const;

/** `text` as a sentence, with its full stop. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * The ?project of a workflow's page: the project's dir when the workflow's file is in it, else "~"
 * for the user's workflow.
 */
const placeIn = (row: WorkflowRow, dir: string) => (dir && row.file.startsWith(`${dir.replace(/\/+$/, "")}/`) ? dir : "~");

/** The start page at /start. */
export function StartPage() {
  const search = useSearch({ from: "/start" });
  const navigate = useNavigate();
  const projects = useQuery(projectsQuery());
  const size = search.size ?? "workflow";
  const pickSize = (values: StartSize[]) => {
    const [next] = values;
    if (next) void navigate({ to: "/start", search: (prev) => ({ ...prev, size: next }), replace: true });
  };
  // A failed read of the projects leaves Another folder alone, so a run can still start.
  const known = projects.data ?? (projects.isError ? [] : undefined);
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
        {known ? <StartForm projects={known} size={size} /> : null}
      </div>
    </div>
  );
}

/** The fields of a workflow's inputs, each with its default until the person types. */
function InputFields({ ids, inputs, valueOf, onChange }: { ids: string; inputs: InputView[]; valueOf: (name: string) => string; onChange: (name: string, value: string) => void }) {
  return inputs.map((each) => (
    <div key={each.name} className="field">
      <label htmlFor={`${ids}-in-${each.name}`}>
        {each.name} {each.required ? <span className="req">required</span> : null}
      </label>
      <input id={`${ids}-in-${each.name}`} value={valueOf(each.name)} placeholder={each.description} onChange={(event) => onChange(each.name, event.target.value)} />
      {each.description ? <span className="hint">{each.description}</span> : null}
    </div>
  ));
}

/**
 * The project of the form: a known project's dir from ?project, else the first project whose folder
 * is there (decisions 97 and 112). A ?project that names no known project starts on Another folder
 * with that path, and with no ?project and no project that is there, it starts on Another folder.
 */
function useProject(projects: Project[]) {
  const search = useSearch({ from: "/start" });
  const navigate = useNavigate();
  const isKnown = (dir?: string) => projects.some((project) => project.dir === dir);
  const first = projects.find((project) => !project.gone)?.dir;
  const [other, setOther] = useState(() => (search.project !== undefined ? !isKnown(search.project) : first === undefined));
  const [folder, setFolder] = useState(() => (search.project !== undefined && !isKnown(search.project) ? search.project : ""));
  const known = isKnown(search.project) ? (search.project as string) : (first ?? "");
  const pick = (value: string | null) => {
    if (value === null) return setOther(true);
    setOther(false);
    void navigate({ to: "/start", search: (prev) => ({ ...prev, project: value }), replace: true });
  };
  return { other, folder, setFolder, dir: other ? folder.trim() : known, picked: other ? null : known, pick };
}

/** The project field and the fields of `size`, the place, hands-off, and Start. */
function StartForm({ projects, size }: { projects: Project[]; size: StartSize }) {
  const search = useSearch({ from: "/start" });
  const navigate = useNavigate();
  const toast = useToast();
  const ids = useId();
  const [prompt, setPrompt] = useState("");
  const [agent, setAgent] = useState<string | null>(null);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [place, setPlace] = useState<Place | null>(null);
  const [handsOff, setHandsOff] = useState(false);
  const promptBox = useRef<HTMLTextAreaElement>(null);
  const folderBox = useRef<HTMLInputElement>(null);
  const project = useProject(projects);
  const { dir } = project;

  // Another folder reads the catalog of the folder typed, once the typing pauses, so a fresh
  // project's own workflows and agents show. With no folder yet, it reads the user's.
  const typed = useSettled(project.other ? dir : "");
  // A project that GET /projects marks gone is not asked for its catalog (decision 112).
  const marked = !project.other && projects.some((each) => each.dir === dir && each.gone);
  // The form keeps the catalog it shows while the next one loads, so it does not blink as the folder changes.
  const read = useQuery({ ...projectCatalogQuery(project.other ? typed || undefined : dir), enabled: !marked, placeholderData: keepPreviousData });
  // A folder that is not there answers 404, and Start says so under Folder, or under Project for a
  // project picked from the list, and does not start there (decision 103). A project marked gone
  // says the same without asking.
  const gone = marked ? `There is no folder at ${dir}.` : read.error instanceof SousError && read.error.status === 404 ? read.error.message : undefined;
  // A gone folder lists no workflows or agents, not even the ones the last project kept (decision 112).
  const catalog = gone ? undefined : read.data;
  const agents = (catalog?.agents ?? []).map((row) => row.name);
  const flows = catalog?.workflows ?? [];
  const flow = flows.find((row) => row.name === search.workflow) ?? flows[0];
  const specs = flow?.inputs ?? [];
  const picked = agent !== null && agents.includes(agent) ? agent : null;
  const valueOf = (name: string) => inputs[`${flow?.file}:${name}`] ?? specs.find((each) => each.name === name)?.default ?? "";

  const start = useStartRun();

  /** The request of the form, or none after it focuses the first field it needs. */
  const request = (): StartRequest | undefined => {
    if (!dir) return void folderBox.current?.focus();
    // A folder typed since the last read is not known to be gone yet.
    if (gone && (!project.other || typed === dir)) return void toast(gone);
    const base = { project: dir, ...(place ? { place } : {}), ...(handsOff ? { handsOff: true } : {}) };
    if (size === "session") {
      if (!prompt.trim()) return void promptBox.current?.focus();
      return { ...base, prompt: prompt.trim(), ...(picked ? { agent: picked } : {}) };
    }
    if (!flow) return void toast("There is no workflow to start here.");
    const values: Record<string, string> = {};
    for (const each of specs) {
      const value = valueOf(each.name).trim();
      if (value) values[each.name] = value;
      else if (each.required) return void document.getElementById(`${ids}-in-${each.name}`)?.focus();
    }
    return { ...base, workflow: flow.name, inputs: values };
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const sent = request();
    if (sent && !start.isPending)
      start.mutate(sent, {
        onSuccess: (answer) => void navigate({ to: "/runs/$id", params: { id: answer.id } }),
        onError: (error) => toast(error.message),
      });
  };

  return (
    <form className="sec" style={{ marginTop: 16 }} onSubmit={submit}>
      <div className="field">
        <StartSelect
          label="Project"
          value={project.picked}
          choices={[...projects.map((each) => ({ value: each.dir, label: each.name })), { value: null, label: ANOTHER }]}
          onChange={project.pick}
        />
        {gone && !project.other ? <span className="hint bad">{gone}</span> : null}
      </div>
      {project.other ? (
        <div className="field">
          <label htmlFor={`${ids}-folder`}>Folder</label>
          <input id={`${ids}-folder`} ref={folderBox} className="mono" value={project.folder} placeholder="/path/to/project" onChange={(event) => project.setFolder(event.target.value)} />
          <span className="hint">The full path of the folder the run works in.</span>
          {gone ? <span className="hint bad">{gone}</span> : null}
        </div>
      ) : null}
      <div className="field">
        <label id={`${ids}-place`}>Where it works</label>
        <div>
          <ToggleGroup
            className="qbar"
            aria-labelledby={`${ids}-place`}
            value={place ? [place] : []}
            onValueChange={(values: Place[]) => setPlace(values[0] ?? null)}
          >
            {PLACES.map((each) => (
              <Toggle key={each.place} value={each.place} className={(state) => (state.pressed ? "on" : "")}>
                {each.label}
              </Toggle>
            ))}
          </ToggleGroup>
        </div>
        <span className="hint">
          In a new worktree, the run works on a branch <span className="mono">sous/&lt;run&gt;</span> of its own. In this folder, it works on the branch the
          project has checked out. With neither picked, the workflow's place line decides, else a new worktree when the folder has a git commit.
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
      ) : (
        <>
          <div className="field">
            <StartSelect
              label="Workflow"
              value={flow?.name ?? null}
              choices={flows.map((row) => ({ value: row.name, label: row.name }))}
              onChange={(value) => value && void navigate({ to: "/start", search: (prev) => ({ ...prev, workflow: value }), replace: true })}
            />
            {flow ? (
              <span className="hint">
                {flow.description ? `${sentence(flow.description)} ` : null}
                <Link to="/workflows/$name" params={{ name: flow.name }} search={{ project: placeIn(flow, dir) }} style={{ textDecoration: "underline" }}>
                  See its steps
                </Link>
              </span>
            ) : catalog ? (
              <span className="hint">No workflow in this project or in your workflows folder.</span>
            ) : null}
          </div>
          <InputFields ids={ids} inputs={specs} valueOf={valueOf} onChange={(name, value) => setInputs({ ...inputs, [`${flow?.file}:${name}`]: value })} />
        </>
      )}
      <div className="field">
        <label htmlFor={`${ids}-hands-off`}>Hands-off</label>
        <div>
          <input id={`${ids}-hands-off`} type="checkbox" style={CHECKBOX} checked={handsOff} onChange={(event) => setHandsOff(event.target.checked)} />
        </div>
        <span className="hint">Nobody answers questions in this run: each step that asks hears that nobody is available, and decides itself.</span>
      </div>
      <div className="form-foot">
        <button type="submit" className="btn ink" disabled={start.isPending || (size === "workflow" && read.isPending)}>
          Start
        </button>
        <span className="muted">Runs in the background. Its page opens.</span>
      </div>
    </form>
  );
}
