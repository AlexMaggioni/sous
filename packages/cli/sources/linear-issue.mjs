// The linear-issue source of sous: the Linear tickets that meet a trigger's conditions. sous runs
// this file with a request as JSON on stdin and reads the answer from the file $SOUS_RESULT names.
// docs/features/events/DESIGN.md has the contract.
//
// It reads LINEAR_API_KEY, a personal API key (lin_api_...) or an OAuth token, and
// SOUS_LINEAR_API_URL, which defaults to https://api.linear.app/graphql. It uses Node's own
// modules only.

import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** What the source says of itself, for `sous check` and `sous trigger on`. */
export const DESCRIBE = {
  kinds: ["matched", "updated"],
  starts: ["matched"],
  watch: {
    team: "the team, by key (ENG) or name, or a list of teams",
    assignee: 'who it is assigned to: "me", a name, a display name or an email, or a list of them',
    labels: "a label, or a list of labels the ticket has all of",
    states: "a status name, or a list of them. Default: every status but the done, canceled and duplicate ones",
    project: "the project, by name or id, or a list of them",
    priority: "0 to 4 or none, urgent, high, medium, low, or a list of them",
    new: "true to start only on tickets created after the trigger was turned on",
    filter: "a Linear IssueFilter object, added to the other conditions as is",
  },
};

/** The most pages one call reads. A source with more answers more: true. */
export const PAGES_PER_CALL = 10;
/** How long one call reads pages before it answers more: true. sous stops a source after 30
 *  seconds, so a call of slow pages answers with what it read in time. */
export const CALL_BUDGET_MS = 15_000;
/** How far back a poll reads before the last one's time, so a clock that differs loses nothing. */
const OVERLAP_MS = 60_000;
/** Below this many requests left, the source asks sous to wait until Linear's limit resets. */
const LOW_RATE = 100;
/** The state types of a ticket that is closed. */
const CLOSED = ["completed", "canceled", "duplicate"];
const PRIORITIES = { none: 0, urgent: 1, high: 2, medium: 3, normal: 3, low: 4 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A request this source cannot answer, such as an unknown verb. The process exits 64. */
export class RequestError extends Error {}

/** Linear has no ticket by that id, so get can answer that the item is gone. */
class NotFoundError extends Error {}

/** A limit that asks for a wait. The answer is a failure answer, { error, wait }, so sous waits
 *  that many seconds before it calls again. */
export class WaitError extends Error {
  constructor(message, wait) {
    super(message);
    this.wait = wait;
  }
}

const list = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
const anyOf = (parts) => (parts.length === 1 ? parts[0] : { or: parts });

/** The trigger's watch, checked, with every list in one shape. Throws on a wrong value. */
export function parseWatch(watch) {
  if (watch === undefined || watch === null) watch = {};
  if (typeof watch !== "object" || Array.isArray(watch)) throw new Error("watch is not an object");
  const words = (name) => {
    const values = list(watch[name]);
    if (!values.every((value) => typeof value === "string" && value.length > 0)) throw new Error(`watch.${name} takes a word or a list of words`);
    return values;
  };
  const priority = list(watch.priority).map((value) => {
    if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 4) return value;
    if (typeof value === "string" && Object.hasOwn(PRIORITIES, value.toLowerCase())) return PRIORITIES[value.toLowerCase()];
    throw new Error(`watch.priority takes 0 to 4 or none, urgent, high, medium, low, got ${JSON.stringify(value)}`);
  });
  if (watch.new !== undefined && typeof watch.new !== "boolean") throw new Error("watch.new takes true or false");
  if (watch.filter !== undefined && (typeof watch.filter !== "object" || watch.filter === null || Array.isArray(watch.filter))) throw new Error("watch.filter takes a Linear IssueFilter object");
  return {
    team: words("team"),
    assignee: words("assignee"),
    labels: words("labels"),
    states: words("states"),
    project: words("project"),
    priority,
    new: watch.new === true,
    filter: watch.filter,
  };
}

/** The watch as one Linear IssueFilter. Every condition must hold. */
const teamFilter = (watch) => anyOf(watch.team.flatMap((team) => [{ team: { key: { eqIgnoreCase: team } } }, { team: { name: { eqIgnoreCase: team } } }]));

/** The closed tickets a later poll reads to drop them from the known ids: those of the watched
 *  teams, or of every team when the watch names none. */
const closedFilter = (watch) => ({ and: [...(watch.team.length ? [teamFilter(watch)] : []), { state: { type: { in: CLOSED } } }] });

export function issueFilter(watch) {
  const parts = [];
  if (watch.team.length) parts.push(teamFilter(watch));
  if (watch.assignee.length) {
    parts.push(
      anyOf(
        watch.assignee.flatMap((who) =>
          who === "me"
            ? [{ assignee: { isMe: { eq: true } } }]
            : [{ assignee: { email: { eqIgnoreCase: who } } }, { assignee: { name: { eqIgnoreCase: who } } }, { assignee: { displayName: { eqIgnoreCase: who } } }],
        ),
      ),
    );
  }
  for (const label of watch.labels) parts.push({ labels: { some: { name: { eqIgnoreCase: label } } } });
  parts.push(watch.states.length ? anyOf(watch.states.map((state) => ({ state: { name: { eqIgnoreCase: state } } }))) : { state: { type: { nin: CLOSED } } });
  if (watch.project.length) parts.push(anyOf(watch.project.map((project) => (UUID.test(project) ? { project: { id: { eq: project } } } : { project: { name: { eqIgnoreCase: project } } }))));
  if (watch.priority.length) parts.push({ priority: { in: watch.priority } });
  if (watch.filter) parts.push(watch.filter);
  return { and: parts };
}

const same = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();
const either = (words) => words.map((word) => `"${word}"`).join(" or ");

/** Why a ticket fails the watch, as far as the ticket's own fields tell. watch.filter is Linear's to judge. */
export function matchFailure(issue, watch) {
  if (issue.archivedAt) return "it is archived";
  if (!watch.states.length && CLOSED.includes(issue.state?.type)) return `it is ${issue.state?.name ?? "closed"}`;
  if (watch.states.length && !watch.states.some((state) => same(state, issue.state?.name))) return `its status is ${issue.state?.name}, not ${either(watch.states)}`;
  if (watch.team.length && !watch.team.some((team) => same(team, issue.team?.key) || same(team, issue.team?.name))) return `it is in the team ${issue.team?.key}, not ${either(watch.team)}`;
  if (watch.assignee.length) {
    const who = issue.assignee;
    const assigned = who && watch.assignee.some((word) => (word === "me" ? who.isMe : same(word, who.email) || same(word, who.name) || same(word, who.displayName)));
    if (!assigned) return `it is not assigned to ${either(watch.assignee)}`;
  }
  const labels = (issue.labels?.nodes ?? []).map((label) => label.name);
  for (const label of watch.labels) if (!labels.some((name) => same(name, label))) return `it lacks the label "${label}"`;
  if (watch.project.length && !watch.project.some((project) => same(project, issue.project?.id) || same(project, issue.project?.name))) return `it is not in the project ${either(watch.project)}`;
  if (watch.priority.length && !watch.priority.includes(issue.priority)) return `its priority is ${issue.priority}`;
  return undefined;
}

/** Who wrote the ticket, to the person: self, member, outside (a guest), bot or unknown. */
export function actorOf(issue) {
  const creator = issue.creator;
  if (creator) {
    const name = creator.displayName || creator.name || "unknown";
    if (creator.isMe) return { name, trust: "self" };
    if (creator.app) return { name, trust: "bot" };
    if (creator.guest) return { name, trust: "outside" };
    return { name, trust: "member" };
  }
  if (issue.botActor) return { name: issue.botActor.name || issue.botActor.type || "bot", trust: "bot" };
  return { name: "unknown", trust: "unknown" };
}

/** What changes a ticket's `updated`: its status or its description. */
export function signature(issue) {
  return createHash("sha1").update(`${issue.state?.id ?? ""}\n${issue.description ?? ""}`).digest("hex").slice(0, 10);
}

/** The event sous reads for one ticket. */
export function toEvent(issue, kind) {
  return {
    id: `linear-issue-${issue.id}-${kind}-${signature(issue)}`,
    key: `linear/issue/${issue.id}`,
    kind,
    at: issue.updatedAt,
    url: issue.url,
    actor: actorOf(issue),
    item: {
      identifier: issue.identifier ?? "",
      number: issue.number ?? 0,
      team: issue.team?.key ?? "",
      state: issue.state?.name ?? "",
      stateType: issue.state?.type ?? "",
      priority: issue.priority ?? 0,
      labels: (issue.labels?.nodes ?? []).map((label) => label.name),
      assignee: issue.assignee?.displayName ?? issue.assignee?.name ?? "",
      project: issue.project?.name ?? "",
      branch: issue.branchName ?? "",
    },
    text: { title: issue.title ?? "", description: issue.description ?? "" },
  };
}

const ISSUE = `id identifier number title description url createdAt updatedAt archivedAt branchName priority
  team { key name } state { id name type } project { id name }
  assignee { name displayName email isMe }
  labels(first: 20) { nodes { name } }
  creator { name displayName isMe guest app } botActor { name type }`;

const POLL = `query Poll($filter: IssueFilter!, $after: String) {
  issues(filter: $filter, first: 50, after: $after, orderBy: updatedAt, includeArchived: true) { nodes { ${ISSUE} } pageInfo { hasNextPage endCursor } }
}`;

const START = `query Start($filter: IssueFilter!, $after: String) {
  issues(filter: $filter, first: 100, after: $after) { nodes { id description state { id } } pageInfo { hasNextPage endCursor } }
}`;

const ONE = `query One($id: String!) { issue(id: $id) { ${ISSUE} previousIdentifiers } }`;
const MATCHES = `query Matches($filter: IssueFilter!) { issues(filter: $filter, first: 1, includeArchived: true) { nodes { id } } }`;

/** A small Linear client over a fetch, for one key. `clock` gives the time in milliseconds. */
export function linear(env, fetcher, clock = Date.now) {
  const key = env.LINEAR_API_KEY;
  if (!key) throw new Error("LINEAR_API_KEY is not set. Put a Linear API key in ~/.sous/secrets.env");
  const url = env.SOUS_LINEAR_API_URL || "https://api.linear.app/graphql";
  let rate;
  const began = clock();
  return {
    /** Whether this call has read pages for CALL_BUDGET_MS, so it answers with what it has. */
    spent: () => clock() - began >= CALL_BUDGET_MS,
    /** Run one query. Gives its data and the response's time. */
    async query(query, variables, now) {
      const response = await fetcher(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: key.startsWith("lin_api_") ? key : `Bearer ${key}`, "user-agent": "sous" },
        body: JSON.stringify({ query, variables }),
      });
      const remaining = response.headers.get("x-ratelimit-requests-remaining");
      const reset = response.headers.get("x-ratelimit-requests-reset");
      // Only numbers that make a time count, so a bad header never breaks the answer.
      if (remaining !== null && reset !== null && Number.isFinite(Number(remaining)) && Number.isFinite(new Date(Number(reset)).getTime())) {
        rate = { remaining: Number(remaining), reset: Number(reset) };
      }
      const text = await response.text();
      let body;
      try {
        body = text ? JSON.parse(text) : undefined;
      } catch {
        body = undefined;
      }
      const errors = body?.errors ?? [];
      if (response.status === 401 || errors.some((error) => error.extensions?.code === "AUTHENTICATION_ERROR")) {
        throw new Error("Linear refused LINEAR_API_KEY. Check the key in ~/.sous/secrets.env");
      }
      if (response.status === 429 || errors.some((error) => error.extensions?.code === "RATELIMITED")) {
        const retry = Number(response.headers.get("retry-after") ?? NaN);
        const reset = rate ? Math.ceil((rate.reset - Date.now()) / 1000) + 5 : 0;
        const wait = Math.max(60, reset, Number.isFinite(retry) ? retry : 0);
        throw new WaitError(`Linear's rate limit for this key is used up${rate ? ` until ${new Date(rate.reset).toISOString()}` : ""}`, wait);
      }
      if (errors.length) throw new Error(`Linear answered: ${errors.map((error) => error.message).join("; ")}`);
      if (!response.ok || !body?.data) throw new Error(`Linear answered ${response.status} with no data`);
      const at = Date.parse(response.headers.get("date") ?? "");
      return { data: body.data, at: Number.isFinite(at) ? new Date(at) : now };
    },
    /** The seconds to wait before the next poll when few requests are left. */
    next(now) {
      if (!rate || rate.remaining >= LOW_RATE) return undefined;
      return Math.max(60, Math.ceil((rate.reset - now.getTime()) / 1000) + 5);
    },
  };
}

function checkCursor(cursor) {
  if (!cursor || typeof cursor !== "object" || cursor.v !== 1 || !cursor.known || typeof cursor.known !== "object" || (cursor.old !== undefined && !Array.isArray(cursor.old))) {
    throw new Error("the cursor is not one this source wrote. Turn the trigger off and on again");
  }
  return cursor;
}

/**
 * The first poll: the tickets that match now, with their signature, so none gets `matched`. Their
 * ids also go in `old`, so one that closes and opens again later still gets no `matched`.
 */
async function firstPoll(watch, cursor, client, now) {
  const filter = issueFilter(watch);
  const state = cursor ?? { v: 1, start: true, after: null, known: {} };
  const known = { ...state.known };
  let { after, startedAt } = state;
  for (let read = 0; read < PAGES_PER_CALL; read++) {
    const { data, at } = await client.query(START, { filter, after }, now);
    startedAt ??= at.toISOString();
    for (const issue of data.issues.nodes) known[issue.id] = signature(issue);
    if (!data.issues.pageInfo.hasNextPage) {
      const since = new Date(Date.parse(startedAt) - OVERLAP_MS).toISOString();
      return { cursor: { v: 1, startedAt, since, known, old: Object.keys(known) }, events: [], more: false };
    }
    after = data.issues.pageInfo.endCursor;
    if (client.spent()) break;
  }
  return { cursor: { v: 1, start: true, startedAt, after, known }, events: [], more: true };
}

/** Whether a ticket is closed in a status the watch does not name, or archived, so it no longer matches. */
function left(issue, watch) {
  return Boolean(issue.archivedAt) || (CLOSED.includes(issue.state?.type) && !watch.states.some((state) => same(state, issue.state?.name)));
}

/**
 * A later poll: the tickets updated since the cursor's time, newest first, that match the watch
 * or are closed. The closed ones leave the known ids, on every page, so the cursor stays small.
 * A closed ticket in a status the watch names may come from either half of the filter, so one
 * more query asks Linear which of those still match.
 */
async function laterPoll(watch, cursor, client, now) {
  const known = { ...cursor.known };
  const old = new Set(cursor.old ?? []);
  const filter = { and: [{ updatedAt: { gte: cursor.since } }, { or: [issueFilter(watch), closedFilter(watch)] }] };
  const pass = cursor.pass ?? { after: null };
  let { after, since: newSince } = pass;
  const seen = [];
  const gone = new Set();
  let done = false;
  for (let read = 0; read < PAGES_PER_CALL && !done; read++) {
    const first = after === null && newSince === undefined;
    const { data, at } = await client.query(POLL, { filter, after }, now);
    if (first) newSince = new Date(at.getTime() - OVERLAP_MS).toISOString();
    const unsure = data.issues.nodes.filter((issue) => !left(issue, watch) && CLOSED.includes(issue.state?.type)).map((issue) => issue.id);
    if (unsure.length) {
      const check = await client.query(POLL, { filter: { and: [issueFilter(watch), { id: { in: unsure } }] }, after: null }, now);
      const still = new Set(check.data.issues.nodes.map((issue) => issue.id));
      for (const id of unsure) if (!still.has(id)) gone.add(id);
    }
    seen.push(...data.issues.nodes);
    if (data.issues.pageInfo.hasNextPage) after = data.issues.pageInfo.endCursor;
    else done = true;
    if (!done && client.spent()) break;
  }
  const events = [];
  for (const issue of seen.reverse()) {
    if (left(issue, watch) || gone.has(issue.id)) {
      delete known[issue.id];
      continue;
    }
    const event = consider(issue, watch, cursor, known, old);
    if (event) events.push(event);
  }
  const kept = { v: 1, startedAt: cursor.startedAt, known, old: [...old] };
  if (!done) return { cursor: { ...kept, since: cursor.since, pass: { after, since: newSince } }, events, more: true };
  return { cursor: { ...kept, since: newSince }, events, more: false };
}

/**
 * What one updated ticket that matches the watch reports, and the change it makes to the known
 * ids. A ticket that matched at turn-on, closed and opened again is known again with no event.
 * One that first matched after turn-on reports `matched` again, and the claim in sous drops it.
 */
function consider(issue, watch, cursor, known, old) {
  const sig = signature(issue);
  if (Object.hasOwn(known, issue.id)) {
    if (known[issue.id] === sig) return undefined;
    known[issue.id] = sig;
    return toEvent(issue, "updated");
  }
  if (old.has(issue.id)) {
    known[issue.id] = sig;
    return undefined;
  }
  if (watch.new && Date.parse(issue.createdAt) < Date.parse(cursor.startedAt)) return undefined;
  known[issue.id] = sig;
  return toEvent(issue, "matched");
}

/** One ticket by its id or its identifier, such as ENG-12. Throws when Linear has none. */
async function fetchOne(id, client, now) {
  const missing = new NotFoundError(`Linear has no ticket ${id}, or the key cannot read it`);
  let issue;
  try {
    issue = (await client.query(ONE, { id }, now)).data.issue;
  } catch (error) {
    // Linear answers an id it does not know with the error "Entity not found".
    throw /Entity not found/i.test(error.message) ? missing : error;
  }
  if (!issue) throw missing;
  return issue;
}

/**
 * `get`: one ticket by its key or its URL, and whether it meets every condition now. The key's
 * UUID never changes, so it wins over the URL's identifier, which changes when the ticket moves
 * team. A URL given with the key must name the same ticket, now or before a move.
 */
async function getOne(watch, request, client, now) {
  let named;
  if (request.url) {
    const parts = /^https:\/\/linear\.app\/[A-Za-z0-9_-]+\/issue\/([A-Za-z0-9]+-\d+)(?:[/?#].*)?$/.exec(request.url);
    if (!parts) throw new Error(`${request.url} is not a link to a Linear ticket, such as https://linear.app/acme/issue/ENG-12`);
    named = parts[1];
  }
  let uuid;
  if (request.key !== undefined || !named) {
    uuid = /^linear\/issue\/([0-9a-f-]{36})$/i.exec(request.key ?? "")?.[1];
    if (!uuid) throw new Error(`${request.key} is not a key of this source. Its keys are linear/issue/<uuid>`);
  }
  let issue;
  try {
    issue = await fetchOne(uuid ?? named, client, now);
  } catch (error) {
    // A ticket deleted for good is gone. Linear says the same of a ticket the key cannot read,
    // and get only ever skips a claim, which the person can still start by hand.
    if (error instanceof NotFoundError) return { matches: false, why: error.message };
    throw error;
  }
  if (uuid && named && ![issue.identifier, ...(issue.previousIdentifiers ?? [])].some((identifier) => same(identifier, named))) {
    const other = await fetchOne(named, client, now);
    throw new Error(`${request.url} is the ticket ${other.id}, not the item ${request.key}`);
  }
  // A ticket of a team the watch leaves out fails it, and its event stays out of the answer: an
  // agent's dry run may ask, and the key must not read it other teams' words.
  if (watch.team.length && !watch.team.some((team) => same(team, issue.team?.key) || same(team, issue.team?.name))) {
    return { matches: false, why: `it is in the team ${issue.team?.key}, not ${either(watch.team)}` };
  }
  const found = await client.query(MATCHES, { filter: { and: [issueFilter(watch), { id: { eq: issue.id } }] } }, now);
  const matches = found.data.issues.nodes.length > 0 && !issue.archivedAt;
  const why = matches ? undefined : (matchFailure(issue, watch) ?? "it does not meet watch.filter");
  return { event: toEvent(issue, "matched"), matches, ...(why ? { why } : {}) };
}

/** The answer to one request. `fetch` and the clock come in, so a test passes its own. */
export async function answer(request, { env = process.env, fetch: fetcher = globalThis.fetch, now = new Date(), clock = Date.now } = {}) {
  if (!request || typeof request !== "object") throw new RequestError("the request is not a JSON object");
  if (request.verb === "describe") return DESCRIBE;
  if (request.verb !== "poll" && request.verb !== "get") throw new RequestError(`this source answers describe, poll and get, not ${JSON.stringify(request.verb)}`);
  const watch = parseWatch(request.watch);
  const client = linear(env, fetcher, clock);
  let result;
  if (request.verb === "get") result = await getOne(watch, request, client, now);
  else if (request.cursor === null || request.cursor === undefined || request.cursor.start) result = await firstPoll(watch, request.cursor ?? undefined, client, now);
  else result = await laterPoll(watch, checkCursor(request.cursor), client, now);
  const next = client.next(now);
  return next === undefined || request.verb === "get" ? result : { ...result, next };
}

/** Run as a script: read the request on stdin, write the answer to $SOUS_RESULT. */
async function main() {
  let request;
  try {
    request = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    process.stderr.write("linear-issue: the request on stdin is not JSON\n");
    process.exit(64);
  }
  try {
    const result = await answer(request);
    if (!process.env.SOUS_RESULT) throw new Error("SOUS_RESULT is not set, so the answer has nowhere to go");
    writeFileSync(process.env.SOUS_RESULT, JSON.stringify(result));
  } catch (error) {
    if (error instanceof WaitError && process.env.SOUS_RESULT) {
      writeFileSync(process.env.SOUS_RESULT, JSON.stringify({ error: error.message, wait: error.wait }));
      return;
    }
    process.stderr.write(`linear-issue: ${error.message}\n`);
    process.exit(error instanceof RequestError ? 64 : 1);
  }
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(self)) await main();
