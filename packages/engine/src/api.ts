// The calls of the API (design 9.3). The server reads a request, checks who calls, and gives each
// call under /api/v1 to `answer`, which checks its query and body and calls the engine's functions.
// An error is { error } with a status: 400 for a wrong call, 404 for something that is not there,
// and 409 for a call the run's state refuses.

import type { ApproveRequest, Empty, Project, ShownStatus, Started, TellRequest } from "@sous-run/sdk";
import type { DoctorCheck, NotificationSent } from "@sous-run/sdk";
import { basename, extname, resolve } from "node:path";
import { readArtifact, runArtifacts } from "./artifacts.js";
import { agentView, catalog, mcpView, skillView, workflowView } from "./catalog.js";
import { approveRun, entryPath, holdEntry, recordOf, releaseHold, resumeRun, stopRun, tellRun } from "./control.js";
import { doctor } from "./doctor.js";
import { isEntryPath, readEntry, readTranscript } from "./entries.js";
import { joined, Missing, Problem, Usage } from "./errors.js";
import { readEvents } from "./events.js";
import { userHome, VERSION, type HomePaths } from "./home.js";
import { initProject } from "./init.js";
import { joinableEntry, joinApps, joinOf, openIn, shellWord } from "./join.js";
import { isFolder } from "./place.js";
import { offersOf } from "./programs.js";
import { check, resolvePlan } from "./resolve.js";
import { newRunId } from "./lock.js";
import { notificationsOn, sendNotice } from "./notify.js";
import type { Plan } from "./plan.js";
import { dropStart, fetchStart } from "./remote.js";
import { attachedProblem, discardRun, FROM_FOLDER, startRun, type Launch } from "./runs.js";
import { listRuns, readState, runPaths } from "./store.js";
import { runRows, runView } from "./views.js";

// Imported for the ticket that calls them first. Until then this import is their importer in the
// source, which the architecture test asks of every exported value (design 13).
import { entryDir, recordEndedWith } from "./entries.js";
import { sessionKey } from "./state.js";
import { notesPath } from "./place.js";

/** The body of a call, as a JSON object. A call with no body has {}. */
export type Body = Record<string, unknown>;

/** One call, as the server read it. */
export interface Call {
  method: string;
  /** The parts of the path after /api/v1, each decoded. */
  parts: string[];
  query: URLSearchParams;
  body: Body;
}

/** What a call answers: JSON, or a file's bytes with its type. */
export type Answer = { status: number; json: unknown } | { status: number; type: string; data: Buffer };

/** What the calls need of the server. */
export interface ApiContext {
  home: HomePaths;
  /** The words that start sous, before `join <id> <entry>`, for the line that open types. */
  command: string[];
  /** The checks the server's parts add to GET /doctor. Left out, none. */
  checks?: () => Promise<DoctorCheck[]>;
}

const STATUSES: ShownStatus[] = ["running", "waiting", "blocked", "done", "failed", "stopped", "interrupted"];

/** The type of an artifact, by its file's ending. Any other ending is text/plain. */
const TYPES: Record<string, string> = {
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".json": "application/json",
  ".jsonl": "application/x-ndjson",
  ".yaml": "text/yaml; charset=utf-8",
  ".yml": "text/yaml; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".diff": "text/x-diff; charset=utf-8",
  ".patch": "text/x-diff; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
};

/** The type of a file, by its ending. */
const typeOf = (file: string): string => TYPES[extname(file).toLowerCase()] ?? "text/plain; charset=utf-8";

// ── Reading the query and the body ──────────────────────────────────────────────────────────────

/** A value of the query, or undefined when it is missing or empty. */
const param = (call: Call, name: string): string | undefined => call.query.get(name) || undefined;

/** The project of the query, as an absolute folder. */
const projectParam = (call: Call): string | undefined => {
  const project = param(call, "project");
  return project === undefined ? undefined : resolve(project);
};

/** The tags of the query, each given as tag=<key>=<value>, or undefined when it names none. */
function tagsParam(call: Call): Record<string, string> | undefined {
  const given = call.query.getAll("tag");
  if (!given.length) return undefined;
  const tags: Record<string, string> = {};
  for (const tag of given) {
    const at = tag.indexOf("=");
    if (at < 1) throw new Usage("`tag` must be a key and a value, as tag=<key>=<value>.");
    tags[tag.slice(0, at)] = tag.slice(at + 1);
  }
  return tags;
}

/** A whole number of the query, 0 when it is missing. */
function countParam(call: Call, name: string): number {
  const value = param(call, name);
  if (value === undefined) return 0;
  if (!/^\d+$/.test(value)) throw new Usage(`\`${name}\` must be a whole number of 0 or more.`);
  return Number(value);
}

/** A text of the body, or undefined when it is missing. */
function maybe(body: Body, key: string): string | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Usage(`\`${key}\` must be text.`);
  return value;
}

/** A text of the body that may not be missing or empty. */
function need(body: Body, key: string): string {
  const value = maybe(body, key);
  if (!value?.trim()) throw new Usage(`The body needs \`${key}\`.`);
  return value;
}

/** A list of texts of the body. */
function texts(body: Body, key: string): string[] | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) throw new Usage(`\`${key}\` must be a list of texts.`);
  return value as string[];
}

/** An object of texts of the body. */
function textMap(body: Body, key: string): Record<string, string> | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value) || !Object.values(value).every((item) => typeof item === "string")) throw new Usage(`\`${key}\` must be an object whose values are texts.`);
  return value as Record<string, string>;
}

/** True or false of the body. */
function flag(body: Body, key: string): boolean | undefined {
  const value = body[key];
  if (value === undefined || typeof value === "boolean") return value;
  throw new Usage(`\`${key}\` must be true or false.`);
}

/**
 * The entry of the agent that sends a tell, as SOUS_ENTRY gives it: a whole entry path, whose last
 * part has its number, or the overseer's ~overseer. A bare step names no one entry.
 */
function senderOf(body: Body): string | undefined {
  const by = maybe(body, "by");
  if (by !== undefined && !(isEntryPath(by) && /(?:\.\d+|^~[A-Za-z0-9_-]+)$/.test(by.split("/").at(-1)!))) throw new Usage("`by` must be an entry path, such as fix.1.");
  return by;
}

/** The project folder of the body, which must be a folder. */
function projectOf(body: Body): string {
  const project = resolve(need(body, "project"));
  if (!isFolder(project)) throw new Usage(`The project folder ${project} is not a folder.`);
  return project;
}

/** The fields of a body that are set, for a request whose fields are all optional. */
const only = <T extends object>(fields: T): T => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;

// ── The calls ───────────────────────────────────────────────────────────────────────────────────

/** The first line of a text that is not blank, trimmed. */
const lineOf = (text: string): string => text.split("\n").find((line) => line.trim())?.trim() ?? "";

/** A run's title: the workflow's name and its first input's value, or the prompt's first line. */
function titleOf(workflow: string | undefined, inputs: Record<string, string>, prompt: string | undefined): string {
  if (workflow === undefined) return lineOf(prompt ?? "") || "main";
  const first = Object.values(inputs).map(lineOf).find(Boolean);
  return first ? `${workflow}: ${first}` : workflow;
}

/** True for an object that is no list. */
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The `from` of a start: the remote, and the branch when it names one. */
function fromOf(body: Body): { remote: string; branch?: string } | undefined {
  const from = body.from;
  if (from === undefined) return undefined;
  const shape = "`from` must be an object with the text `remote`, and the text `branch` when it names one.";
  if (!isObject(from)) throw new Usage(shape);
  const { remote, branch } = from;
  if (typeof remote !== "string" || !remote.trim()) throw new Usage(shape);
  if (branch !== undefined && (typeof branch !== "string" || !branch.trim())) throw new Usage(shape);
  return { remote, ...(branch !== undefined ? { branch } : {}) };
}

/** The `files` of a start: each one's name, its text and its about. attachedProblem refuses the names. */
function filesOf(body: Body): Launch["files"] {
  const files = body.files;
  if (files === undefined) return undefined;
  const shape = "`files` must be a list of objects, each with the texts `name` and `text`, and the text `about` when it has one.";
  if (!Array.isArray(files)) throw new Usage(shape);
  const given = files.map((file: unknown) => {
    if (!isObject(file)) throw new Usage(shape);
    const { name, text, about } = file;
    if (typeof name !== "string" || typeof text !== "string" || (about !== undefined && typeof about !== "string")) throw new Usage(shape);
    return { name, text, ...(about !== undefined ? { about } : {}) };
  });
  const bad = attachedProblem(given);
  if (bad !== undefined) throw new Usage(bad);
  return given;
}

/** The `title` of a start, which may not be blank. */
function titleParam(body: Body): string | undefined {
  const title = maybe(body, "title");
  if (title !== undefined && !title.trim()) throw new Usage("`title` must not be empty.");
  return title?.trim();
}

/**
 * Starts the run, and for a run `from` a remote first fetches the remote's branch into a ref of the
 * run's id, awaiting git. startRun makes the worktree from the fetched commit. The ref goes once
 * the run is made or the start failed, so a failed fetch leaves no run and no ref.
 */
async function launched(home: HomePaths, plan: Plan, launch: Launch, from: { remote: string; branch?: string } | undefined): Promise<Started> {
  if (from === undefined) return { id: startRun(home, plan, launch).id };
  const id = newRunId();
  try {
    const fetched = await fetchStart(launch.project, from.remote, from.branch, id);
    return { id: startRun(home, plan, { ...launch, id, from: { remote: from.remote, ...fetched } }).id };
  } finally {
    await dropStart(launch.project, id);
  }
}

/** POST /runs: resolves the workflow or the prompt, and starts the run. */
async function start(home: HomePaths, body: Body): Promise<Started> {
  const project = projectOf(body);
  const workflow = maybe(body, "workflow");
  const prompt = maybe(body, "prompt");
  if ((workflow === undefined) === (prompt === undefined)) throw new Usage("The body names a workflow or a prompt, and not both.");
  const agent = maybe(body, "agent");
  if (agent !== undefined && prompt === undefined) throw new Usage("`agent` goes with a prompt.");
  const inputs = textMap(body, "inputs");
  if (inputs !== undefined && workflow === undefined) throw new Usage("`inputs` go with a workflow.");
  const place = maybe(body, "place");
  if (place !== undefined && place !== "worktree" && place !== "folder") throw new Usage("`place` must be worktree or folder.");
  const overseer = maybe(body, "overseer");
  const envFile = maybe(body, "envFile");
  const handsOff = flag(body, "handsOff");
  const from = fromOf(body);
  if (from !== undefined && place === "folder") throw new Usage(FROM_FOLDER);
  const files = filesOf(body);
  const tags = textMap(body, "tags");
  if (tags !== undefined && Object.keys(tags).some((key) => !key || key.includes("="))) throw new Usage("A key of `tags` must not be empty or hold =.");
  const title = titleParam(body);
  const what = workflow !== undefined ? { workflow } : { prompt: prompt!, ...only({ agent }) };
  const resolved = await resolvePlan({ ...what, inputs: inputs ?? {}, sets: texts(body, "set") ?? [], project, home, offers: offersOf(home), ...only({ overseer }) });
  if (resolved.plan === undefined) throw new Usage(resolved.problems.join("\n"));
  if (from !== undefined && place === undefined && resolved.place === "folder") throw new Usage(FROM_FOLDER);
  const launch: Launch = {
    project,
    title: title ?? titleOf(resolved.workflow?.name, resolved.inputs, prompt),
    inputs: resolved.inputs,
    copy: resolved.copy,
    // A workflow's `place: worktree` is the default, so it leaves startRun to choose: a worktree when the project has a commit.
    ...only({ place: place ?? (resolved.place === "folder" ? "folder" : undefined) }),
    ...only({ workflow: resolved.workflow, setup: resolved.setup, teardown: resolved.teardown, overseer: resolved.overseer }),
    ...(handsOff ? { handsOff } : {}),
    ...(envFile !== undefined ? { envFile: resolve(project, envFile) } : {}),
    ...only({ files, tags }),
  };
  return launched(home, resolved.plan, launch, from);
}

/** GET /runs/<id>/transcript: the lines of an entry's transcript after line `after`. */
function transcript(home: HomePaths, id: string, call: Call) {
  const entry = param(call, "entry");
  if (entry === undefined) throw new Usage("Name the entry, as ?entry=<path>.");
  const after = countParam(call, "after");
  const run = runPaths(home, id);
  recordOf(home, id);
  if (!isEntryPath(entry)) throw new Missing(`Run ${id} has no entry ${entry}.`);
  const path = entryPath(readState(run), entry);
  if (!readEntry(run, path)) throw new Missing(`Run ${id} has no entry ${path}.`);
  return readTranscript(run, path, after);
}

/** A file's bytes, with its type, as a call answers them in place of JSON. */
class Bytes {
  constructor(
    readonly type: string,
    readonly data: Buffer,
  ) {}
}

/** GET /runs/<id>/artifact: a file's bytes, with its type. */
function artifact(home: HomePaths, id: string, call: Call): Bytes {
  const entry = param(call, "entry");
  const file = param(call, "file");
  if (entry === undefined || file === undefined) throw new Usage("Name the entry and the file, as ?entry=<path>&file=<name>.");
  const found = readArtifact(home, id, { entry, file });
  return new Bytes(typeOf(found.path), found.data);
}

/**
 * POST /runs/<id>/open: opens `sous join` for an entry in a terminal app of GET /join-apps
 * (decision 83). It makes the checks of GET /runs/<id>/join first, so it opens nothing for an
 * entry that join refuses.
 */
async function open(context: ApiContext, id: string, body: Body): Promise<Empty> {
  const { home } = context;
  const wanted = need(body, "entry");
  const name = need(body, "app");
  const entry = joinableEntry(home, id, wanted);
  const apps = joinApps();
  const app = apps.find((known) => known.id === name);
  if (!app) throw new Usage(`sous cannot open ${name} here. ${apps.length ? `It can open ${joined(apps.map((known) => known.id))}.` : "No terminal app that sous can open is on this machine."}`);
  const line = [`SOUS_HOME=${shellWord(resolve(home.home))}`, ...context.command.map(shellWord), "join", shellWord(id), shellWord(entry)].join(" ");
  await openIn(app.id, recordOf(home, id).folder, line);
  return {};
}

/** The pid of a hold, a whole number above 0. */
function pidOf(body: Body): number {
  const pid = body.pid;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid < 1) throw new Usage("`pid` must be a process id.");
  return pid;
}

/** A call on one run, by its method and the part after the id. */
type RunCall = (context: ApiContext, id: string, call: Call) => unknown;

const RUN_CALLS: Record<string, RunCall> = {
  "GET ": ({ home }, id) => runView(home, id),
  "DELETE ": ({ home }, id) => discardRun(home, id),
  "GET events": ({ home }, id, call) => {
    const after = countParam(call, "after");
    recordOf(home, id);
    return readEvents(runPaths(home, id), after);
  },
  "POST tell": ({ home }, id, { body }) => (tellRun(home, id, { text: need(body, "text"), ...only({ entry: maybe(body, "entry"), by: senderOf(body) }) } satisfies TellRequest), {}),
  "POST approve": ({ home }, id, { body }) => (approveRun(home, id, only({ entry: maybe(body, "entry"), exit: maybe(body, "exit"), note: maybe(body, "note") }) satisfies ApproveRequest), {}),
  "POST stop": async ({ home }, id) => (await stopRun(home, id), {}),
  "POST resume": async ({ home }, id, { body }) => (await resumeRun(home, id, only({ set: texts(body, "set") }), offersOf(home)), {}),
  "GET transcript": ({ home }, id, call) => transcript(home, id, call),
  "GET artifacts": ({ home }, id) => runArtifacts(home, id),
  "GET artifact": ({ home }, id, call) => artifact(home, id, call),
  "GET join": ({ home }, id, call) => joinOf(home, id, param(call, "entry")),
  "POST hold": ({ home }, id, { body }) => holdEntry(home, id, { entry: need(body, "entry"), pid: pidOf(body) }),
  "DELETE hold": ({ home }, id, { body }) => (releaseHold(home, id, { entry: need(body, "entry") }), {}),
  "POST open": (context, id, { body }) => open(context, id, body),
};

/** The catalog's detail calls, by the first part of their path. */
const DETAILS: Record<string, (home: HomePaths, name: string, project: string | undefined) => unknown> = {
  workflows: workflowView,
  agents: agentView,
  skills: skillView,
  mcp: mcpView,
};

/** The projects the runs come from, each once, the newest run's first. A folder that no longer exists is gone (decision 112). */
function projects(home: HomePaths): Project[] {
  const dirs = [...new Set(listRuns(home).map((record) => record.projectDir))];
  return dirs.map((dir) => ({ name: basename(dir), dir, ...(isFolder(dir) ? {} : { gone: true as const }) }));
}

/** POST /check: a workflow or an agent, by its name or its path. */
async function checkCall(home: HomePaths, body: Body) {
  const project = projectOf(body);
  const name = maybe(body, "name");
  const path = maybe(body, "path");
  if ((name === undefined) === (path === undefined)) throw new Usage("The body names the file by name or by path, and not both.");
  return check(name !== undefined ? { project, name } : { project, path: path! }, { home, offers: offersOf(home) });
}

/** POST /notifications: a desktop notification, sent only while the `notifications` setting is on (triggers design 8.7). */
function notifyCall(home: HomePaths, body: Body): NotificationSent {
  const notice = { title: need(body, "title"), text: need(body, "text") };
  if (!notificationsOn(home)) return { sent: false };
  sendNotice(notice);
  return { sent: true };
}

/** The calls that are one part long, by their method and that part. */
const TOP_CALLS: Record<string, (context: ApiContext, call: Call) => unknown> = {
  "GET health": ({ home }) => ({ name: "sous", version: VERSION, home: home.home, pid: process.pid, userHome: userHome() }),
  "GET runs": ({ home }, call) => {
    const status = param(call, "status");
    if (status !== undefined && !STATUSES.includes(status as ShownStatus)) throw new Usage(`\`status\` must be one of ${joined(STATUSES)}.`);
    return runRows(home, only({ project: projectParam(call), status: status as ShownStatus | undefined, tags: tagsParam(call) }));
  },
  "POST runs": ({ home }, { body }) => start(home, body),
  "GET catalog": ({ home }, call) => catalog(home, projectParam(call)),
  "POST check": ({ home }, { body }) => checkCall(home, body),
  // The server answers this call, so its check is ok.
  "GET doctor": ({ home, checks }) => doctor(home, { name: "Server", state: "ok", text: "ok" }, checks?.()),
  "POST init": (_, { body }) => initProject(projectOf(body)),
  "GET projects": ({ home }) => projects(home),
  "GET join-apps": () => ({ apps: joinApps() }),
  "POST notifications": ({ home }, { body }) => notifyCall(home, body),
};

/** The first part of each call's path, which no part of the server may take as its prefix (triggers design 2.1). */
export const BASE_CALLS: ReadonlySet<string> = new Set(["runs", ...Object.keys(TOP_CALLS).map((key) => key.split(" ")[1]!), ...Object.keys(DETAILS)]);

/** The answer of a call, or undefined when there is no such call. */
async function route(context: ApiContext, call: Call): Promise<unknown> {
  const { method, parts } = call;
  const [first, second, third, ...rest] = parts;
  if (parts.length === 1) return TOP_CALLS[`${method} ${first}`]?.(context, call);
  if (first === "runs" && second !== undefined && rest.length === 0) return RUN_CALLS[`${method} ${third ?? ""}`]?.(context, second, call);
  if (method === "GET" && parts.length === 2 && Object.hasOwn(DETAILS, first!)) return DETAILS[first!]!(context.home, second!, projectParam(call));
  return undefined;
}

/** The status of an error a call threw: 400 for a wrong call, 404 for something not there, 409 for a refusal. Any other error is the server's own. */
function statusOf(error: unknown): number | undefined {
  if (error instanceof Usage) return 400;
  if (error instanceof Missing) return 404;
  if (error instanceof Problem) return 409;
  return undefined;
}

/** Answers one call. An error that is no Usage, Missing or Problem throws, and the server answers 500. */
export async function answer(context: ApiContext, call: Call): Promise<Answer> {
  try {
    const value = await route(context, call);
    if (value === undefined) return { status: 404, json: { error: "There is no such call." } };
    if (value instanceof Bytes) return { status: 200, type: value.type, data: value.data };
    return { status: 200, json: value };
  } catch (error) {
    const status = statusOf(error);
    if (status === undefined) throw error;
    return { status, json: { error: (error as Error).message } };
  }
}
