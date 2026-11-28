// The github-pr source of sous: the open pull requests of one GitHub repository that meet a
// trigger's conditions. sous runs this file with a request as JSON on stdin and reads the answer
// from the file $SOUS_RESULT names. docs/features/events/DESIGN.md has the contract.
//
// It reads SOUS_GITHUB_TOKEN, a token that can read the repository's pull requests, and
// SOUS_GITHUB_API_URL, which defaults to https://api.github.com. It uses Node's own modules only.

import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** What the source says of itself, for `sous check` and `sous trigger on`. */
export const DESCRIBE = {
  kinds: ["matched", "updated"],
  starts: ["matched"],
  watch: {
    repo: "the repository, as owner/name. Required",
    base: "the branch the pull request merges into, or a list of branches",
    labels: "a label, or a list of labels the pull request has all of",
    author: 'who opened it: "me", a login, or a list of them',
    assignee: 'who it is assigned to: "me", a login, or a list of them',
    reviewRequested: 'whose review it asks for: "me", a login, an org/team, or a list of them',
    draft: 'false (the default) for ready pull requests, true for drafts, "any" for both',
    new: "true to start only on pull requests opened after the trigger was turned on",
  },
};

/** The most pages of 100 pull requests one call reads. A source with more answers more: true. */
export const PAGES_PER_CALL = 10;
/**
 * The most reads of the open list a first poll makes before it gives up. sous calls a first poll
 * at most 50 times, and each call reads at most PAGES_PER_CALL pages, so five reads fit a
 * repository of about 10,000 open pull requests.
 */
export const FIRST_POLL_PASSES = 5;
/** How long one call reads pages before it answers more: true. sous stops a source after 30
 *  seconds, so a call of slow pages answers with what it read in time. */
export const CALL_BUDGET_MS = 15_000;
/** How far back a poll reads before the last one's time, so a clock that differs loses nothing. */
const OVERLAP_MS = 60_000;
/** Below this many calls left, the source asks sous to wait until GitHub's limit resets. */
const LOW_RATE = 100;

/** A request this source cannot answer, such as an unknown verb. The process exits 64. */
export class RequestError extends Error {}

/** GitHub's 404, so get can tell a pull request that is gone from a repository it cannot read. */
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

/** The trigger's watch, checked, with every list in one shape. Throws on a wrong value. */
export function parseWatch(watch) {
  if (!watch || typeof watch !== "object" || Array.isArray(watch)) throw new Error("watch is not an object");
  if (typeof watch.repo !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(watch.repo)) {
    throw new Error('watch.repo takes one repository as owner/name, such as "acme/api". A trigger that watches two repositories has one on entry for each');
  }
  const words = (name) => {
    const values = list(watch[name]);
    if (!values.every((value) => typeof value === "string" && value.length > 0)) throw new Error(`watch.${name} takes a word or a list of words`);
    return values;
  };
  const draft = watch.draft ?? false;
  if (draft !== true && draft !== false && draft !== "any") throw new Error('watch.draft takes true, false or "any"');
  if (watch.new !== undefined && typeof watch.new !== "boolean") throw new Error("watch.new takes true or false");
  return {
    repo: watch.repo,
    owner: watch.repo.split("/")[0],
    base: words("base"),
    labels: words("labels"),
    author: words("author"),
    assignee: words("assignee"),
    reviewRequested: words("reviewRequested"),
    draft,
    new: watch.new === true,
  };
}

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/**
 * Throws when GitHub gives the watched repository another name. After a rename or a transfer,
 * GitHub still answers at the old path, and every pull request carries the new name. Each one
 * would then fail the repo condition while the polls look healthy, so the source stops there.
 */
function checkName(pr, watch) {
  const name = pr.base?.repo?.full_name;
  if (typeof name === "string" && name && !same(name, watch.repo)) {
    throw new Error(`GitHub now names the repository ${name}, not ${watch.repo}. It was renamed or moved to another owner. Change watch.repo to "${name}"`);
  }
}
const person = (word, me) => (word === "me" ? me : word);
const either = (words) => words.map((word) => `"${word}"`).join(" or ");

/** Why an open pull request fails the watch, or undefined when it meets every condition. */
export function matchFailure(pr, watch, me) {
  const repo = pr.base?.repo?.full_name ?? "";
  if (!same(repo, watch.repo)) return `it is in ${repo}, not ${watch.repo}`;
  if (watch.draft === false && pr.draft) return "it is a draft";
  if (watch.draft === true && !pr.draft) return "it is not a draft";
  if (watch.base.length && !watch.base.some((base) => base === pr.base?.ref)) return `it merges into ${pr.base?.ref}, not ${either(watch.base)}`;
  const labels = (pr.labels ?? []).map((label) => label.name);
  for (const label of watch.labels) if (!labels.some((name) => same(name, label))) return `it lacks the label "${label}"`;
  const author = pr.user?.login ?? "";
  if (watch.author.length && !watch.author.some((word) => same(person(word, me), author))) return `${author} opened it, not ${either(watch.author)}`;
  const assignees = (pr.assignees ?? []).map((user) => user.login);
  if (watch.assignee.length && !watch.assignee.some((word) => assignees.some((login) => same(login, person(word, me))))) return `it is not assigned to ${either(watch.assignee)}`;
  if (watch.reviewRequested.length) {
    const asked = [...(pr.requested_reviewers ?? []).map((user) => user.login), ...(pr.requested_teams ?? []).map((team) => `${watch.owner}/${team.slug}`)];
    if (!watch.reviewRequested.some((word) => asked.some((name) => same(name, person(word, me))))) return `it asks no review of ${either(watch.reviewRequested)}`;
  }
  return undefined;
}

/** Who the author is to the person: self, bot, member, outside or unknown. */
export function trustOf(pr, me) {
  const user = pr.user ?? {};
  if (me && same(user.login ?? "", me)) return "self";
  if (user.type === "Bot") return "bot";
  const association = pr.author_association;
  if (["OWNER", "MEMBER", "COLLABORATOR"].includes(association)) return "member";
  if (["CONTRIBUTOR", "FIRST_TIME_CONTRIBUTOR", "FIRST_TIMER", "NONE"].includes(association)) return "outside";
  return "unknown";
}

const short = (sha) => String(sha ?? "").slice(0, 7);

/** The host of a pull request's web page, as GitHub gives it in html_url, else `fallback`. */
function hostOf(pr, fallback) {
  try {
    return new URL(pr.html_url).hostname.toLowerCase() || fallback;
  } catch {
    return fallback;
  }
}

/**
 * The key of a pull request. Each GitHub Enterprise host numbers its pull requests on its own, so a
 * key outside github.com names the host of the pull request's page, and pull requests of two hosts
 * never share a claim. A key on github.com stays github/pull/<id>.
 */
export function keyOf(pr, fallback = "github.com") {
  const host = hostOf(pr, fallback);
  return host === "github.com" ? `github/pull/${pr.id}` : `github/${host}/pull/${pr.id}`;
}

/** The event sous reads for one pull request. `host` is the trigger's web host, for a pull request with no html_url. */
export function toEvent(pr, kind, me, host = "github.com") {
  const key = keyOf(pr, host);
  return {
    id: `${key.replaceAll("/", "-")}-${kind}-${short(pr.head?.sha)}`,
    key,
    kind,
    at: pr.updated_at,
    url: pr.html_url,
    actor: { name: pr.user?.login ?? "ghost", trust: trustOf(pr, me) },
    item: {
      repo: pr.base?.repo?.full_name ?? "",
      number: pr.number,
      head: pr.head?.sha ?? "",
      branch: pr.head?.ref ?? "",
      base: pr.base?.ref ?? "",
      draft: pr.draft === true,
      labels: (pr.labels ?? []).map((label) => label.name),
      author: pr.user?.login ?? "ghost",
      fork: pr.head?.repo?.full_name !== pr.base?.repo?.full_name,
    },
    text: { title: pr.title ?? "", body: pr.body ?? "" },
  };
}

/** A small GitHub client over a fetch, for one token. `clock` gives the time in milliseconds. */
export function github(env, fetcher, clock = Date.now) {
  const token = env.SOUS_GITHUB_TOKEN;
  if (!token) throw new Error("SOUS_GITHUB_TOKEN is not set. Put a token that can read the repository's pull requests in ~/.sous/secrets.env");
  const base = (env.SOUS_GITHUB_API_URL || "https://api.github.com").replace(/\/+$/, "");
  let rate;
  const began = clock();
  return {
    /** Whether this call has read pages for CALL_BUDGET_MS, so it answers with what it has. */
    spent: () => clock() - began >= CALL_BUDGET_MS,
    /** The host of the pull requests' web pages: github.com, or the host of GitHub Enterprise. */
    webHost: webHostOf(base),
    /** GET a path. Gives the status, the JSON body and the headers. A 304 has no body. */
    async get(path, etag) {
      const headers = { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "user-agent": "sous", "x-github-api-version": "2022-11-28" };
      if (etag) headers["if-none-match"] = etag;
      const response = await fetcher(`${base}${path}`, { headers });
      const remaining = Number(response.headers.get("x-ratelimit-remaining"));
      const reset = Number(response.headers.get("x-ratelimit-reset"));
      if (Number.isFinite(remaining) && Number.isFinite(reset) && response.headers.get("x-ratelimit-remaining") !== null) rate = { remaining, reset };
      if (response.status === 304) return { status: 304, body: undefined, headers: response.headers };
      const text = await response.text();
      let body;
      try {
        body = text ? JSON.parse(text) : undefined;
      } catch {
        body = undefined;
      }
      if (response.ok) return { status: response.status, body, headers: response.headers };
      const said = body && typeof body.message === "string" ? `: ${body.message}` : "";
      if (response.status === 401) throw new Error(`GitHub refused SOUS_GITHUB_TOKEN (401${said}). Check the token in ~/.sous/secrets.env`);
      if ((response.status === 403 || response.status === 429) && rate?.remaining === 0) {
        throw new WaitError(`GitHub's rate limit for this token is used up until ${new Date(rate.reset * 1000).toISOString()}`, Math.max(60, Math.ceil(rate.reset - Date.now() / 1000) + 5));
      }
      // GitHub's secondary limit says how long to wait in Retry-After, or only in its message.
      const retryAfter = response.headers.get("retry-after");
      const retry = retryAfter !== null && Number.isFinite(Number(retryAfter)) ? Number(retryAfter) : undefined;
      if ((response.status === 403 || response.status === 429) && (retry !== undefined || /secondary rate limit/i.test(said))) {
        throw new WaitError(`GitHub's secondary rate limit asks this token to wait ${retry ?? 60} seconds${said}`, Math.max(60, retry ?? 60));
      }
      if (response.status === 404) throw new NotFoundError(`GitHub found nothing at ${path} (404). The repository may not exist, or the token cannot read it`);
      throw new Error(`GitHub answered ${response.status} for ${path}${said}`);
    },
    /** The seconds to wait before the next poll when few calls are left. */
    next(now) {
      if (!rate || rate.remaining >= LOW_RATE) return undefined;
      return Math.max(60, Math.ceil(rate.reset - now.getTime() / 1000) + 5);
    },
  };
}

/** The web host of an API URL: api.github.com gives github.com, api.acme.ghe.com gives acme.ghe.com,
 *  and a GitHub Enterprise Server at https://ghe.example.com/api/v3 gives ghe.example.com. */
function webHostOf(apiUrl) {
  try {
    const host = new URL(apiUrl).hostname.toLowerCase();
    return host.startsWith("api.") ? host.slice(4) : host;
  } catch {
    return "github.com";
  }
}

/** The time a response gives in its Date header, or the clock's. */
const timeOf = (headers, now) => {
  const at = Date.parse(headers.get("date") ?? "");
  return Number.isFinite(at) ? new Date(at) : now;
};

const hasNext = (headers) => /rel="next"/.test(headers.get("link") ?? "");

/** The body of a 2xx answer to a list call. A body that is not a JSON array, such as a proxy's
 *  HTML page, throws, so the cursor never moves past pull requests the source did not read. */
function listIn({ status, body }, path) {
  if (!Array.isArray(body)) throw new Error(`GitHub answered ${status} for ${path}, but not with a JSON list. A proxy or a sign-in page may have answered in its place`);
  return body;
}

/** The body of a 2xx answer for one thing, which must be a JSON object. */
function objectIn({ status, body }, path) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error(`GitHub answered ${status} for ${path}, but not with a JSON object. A proxy or a sign-in page may have answered in its place`);
  return body;
}

/**
 * The path of one page of the list. Only the open list of a first poll filters by base. A pull
 * request whose base changes leaves a list filtered by base, and every one after it moves up a
 * place, so a page read after that would miss one. A list of every state with no filter loses no
 * pull request, and matchFailure checks the base.
 */
const pullsPath = (watch, state, page) => {
  const base = state === "open" && watch.base.length === 1 ? `&base=${encodeURIComponent(watch.base[0])}` : "";
  const sort = state === "all" ? "&sort=updated&direction=desc" : "";
  return `/repos/${watch.repo}/pulls?state=${state}${sort}${base}&per_page=100&page=${page}`;
};

/** The login of the token's owner. */
async function whoAmI(gh) {
  const answer = await gh.get("/user");
  const { headers } = answer;
  const body = objectIn(answer, "/user");
  if (typeof body.login !== "string") throw new Error("GitHub gave no login for the token's owner");
  return { me: body.login, headers };
}

function checkCursor(cursor) {
  if (!cursor || typeof cursor !== "object" || cursor.v !== 1 || !cursor.known || typeof cursor.known !== "object" || (cursor.old !== undefined && !Array.isArray(cursor.old))) {
    throw new Error("the cursor is not one this source wrote. Turn the trigger off and on again");
  }
  return cursor;
}

/**
 * The first poll: where the repository stands now. It reads every open pull request and keeps
 * the ids of those that match, with their head commit, so that none of them gets `matched`. The
 * cursor also keeps those ids in `old`, so one that closes and opens again gets no `matched`
 * either.
 *
 * A read of the open list goes page by page. When a pull request on a page already read closes,
 * every one after it moves up a place, and the one at the next page's edge is on no page read. A
 * read misses nothing that stayed open through it when no pull request it read left the list
 * during it. So the first poll reads the whole list again and again, and stops once every id of
 * one read is in the next. `known` then takes the matching pull requests of that last read. The
 * state of the reads stays in the cursor across calls: the read's number, its next page, the ids
 * it found so far in `ids`, and the ids of the read before in `last`.
 */
async function firstPoll(watch, cursor, gh, now) {
  let state = cursor;
  if (!state) {
    const { me, headers } = await whoAmI(gh);
    state = { v: 1, start: true, me, startedAt: timeOf(headers, now).toISOString(), pass: 1, page: 1, ids: [], known: {} };
  }
  let pass = state.pass ?? 1;
  let page = state.page ?? 1;
  let last = state.last;
  const ids = new Set(state.ids ?? []);
  let known = { ...state.known };
  for (let read = 0; read < PAGES_PER_CALL; read++) {
    const path = pullsPath(watch, "open", page);
    const answer = await gh.get(path);
    const pulls = listIn(answer, path);
    for (const pr of pulls) {
      checkName(pr, watch);
      ids.add(String(pr.id));
      if (!matchFailure(pr, watch, state.me)) known[pr.id] = short(pr.head?.sha);
    }
    if (hasNext(answer.headers) && pulls.length) {
      page++;
      if (gh.spent()) break;
      continue;
    }
    if (last && last.every((id) => ids.has(id))) {
      const since = new Date(Date.parse(state.startedAt) - OVERLAP_MS).toISOString();
      return { cursor: { v: 1, me: state.me, startedAt: state.startedAt, since, known, old: Object.keys(known) }, events: [], more: false };
    }
    if (pass >= FIRST_POLL_PASSES) {
      throw new Error(`a pull request of ${watch.repo} closed or left the list during each of ${FIRST_POLL_PASSES} reads of its open pull requests, so the source cannot tell which were open at turn-on. Turn the trigger on again when fewer pull requests close`);
    }
    last = [...ids];
    ids.clear();
    known = {};
    pass++;
    page = 1;
    if (gh.spent()) break;
  }
  return { cursor: { v: 1, start: true, me: state.me, startedAt: state.startedAt, pass, page, ids: [...ids], ...(last ? { last } : {}), known }, events: [], more: true };
}

/**
 * A later poll: the pull requests updated since the cursor's time, newest first, page by page.
 * The first page sends the ETag of the last read, and GitHub's 304 costs no rate limit.
 */
async function laterPoll(watch, cursor, gh, now) {
  const known = { ...cursor.known };
  const old = new Set(cursor.old ?? []);
  const pass = cursor.pass ?? { page: 1 };
  const seen = [];
  let { since: newSince, etag } = pass;
  let done = false;
  let page = pass.page;
  for (let read = 0; read < PAGES_PER_CALL && !done; read++, page++) {
    const first = page === 1;
    const path = pullsPath(watch, "all", page);
    const answer = await gh.get(path, first ? cursor.etag : undefined);
    if (answer.status === 304) return { cursor, events: [], more: false };
    const { headers } = answer;
    const body = listIn(answer, path);
    for (const pr of body) checkName(pr, watch);
    if (first) {
      newSince = new Date(timeOf(headers, now).getTime() - OVERLAP_MS).toISOString();
      etag = headers.get("etag") ?? undefined;
    }
    for (const pr of body) {
      if (Date.parse(pr.updated_at) < Date.parse(cursor.since)) {
        done = true;
        break;
      }
      seen.push(pr);
    }
    if (!hasNext(headers) || !body.length) done = true;
    else if (gh.spent()) {
      page++;
      break;
    }
  }
  const events = [];
  for (const pr of seen.reverse()) {
    const event = consider(pr, watch, cursor, known, old, gh.webHost);
    if (event) events.push(event);
  }
  const kept = { v: 1, me: cursor.me, startedAt: cursor.startedAt, known, old: [...old] };
  if (!done) return { cursor: { ...kept, since: cursor.since, ...(cursor.etag ? { etag: cursor.etag } : {}), pass: { page, since: newSince, ...(etag ? { etag } : {}) } }, events, more: true };
  return { cursor: { ...kept, since: newSince, ...(etag ? { etag } : {}) }, events, more: false };
}

/**
 * What one updated pull request reports, and the change it makes to the known ids. A closed pull
 * request leaves `known`, so the cursor does not grow without end. One that matched at turn-on
 * stays in `old` until it is merged, since only a merged pull request cannot open again.
 */
function consider(pr, watch, cursor, known, old, host) {
  const id = String(pr.id);
  if (pr.state !== "open") {
    delete known[id];
    if (pr.merged_at) old.delete(id);
    return undefined;
  }
  const why = matchFailure(pr, watch, cursor.me);
  const sha = short(pr.head?.sha);
  if (Object.hasOwn(known, id)) {
    if (known[id] === sha) return undefined;
    known[id] = sha;
    return why ? undefined : toEvent(pr, "updated", cursor.me, host);
  }
  // A pull request that matched at turn-on and opened again is known once more, with no event.
  if (old.has(id)) {
    known[id] = sha;
    return undefined;
  }
  if (why) return undefined;
  if (watch.new && Date.parse(pr.created_at) < Date.parse(cursor.startedAt)) return undefined;
  known[id] = sha;
  return toEvent(pr, "matched", cursor.me, host);
}

/** `get`: one pull request by its URL or key, and whether it meets every condition now. */
async function getOne(watch, request, gh) {
  let pr;
  if (request.url) {
    const parts = /^https:\/\/([A-Za-z0-9.-]+)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)(?:[/?#].*)?$/.exec(request.url);
    const host = parts?.[1].toLowerCase();
    if (!parts || (host !== "github.com" && host !== gh.webHost)) throw new Error(`${request.url} is not a link to a GitHub pull request, such as https://${gh.webHost}/acme/api/pull/12`);
    const [, , owner, name, number] = parts;
    // fetch reads "." and ".." as path steps, so /repos/acme/../pulls/12 would ask for another path.
    if ([owner, name].some((part) => part === "." || part === "..")) throw new Error(`${request.url} is not a link to a GitHub pull request, such as https://${gh.webHost}/acme/api/pull/12`);
    const path = `/repos/${owner}/${name}/pulls/${number}`;
    try {
      pr = objectIn(await gh.get(path), path);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
      // The repository answers, so the pull request is gone. A repository the token cannot read
      // throws here too, and the claim waits for the token rather than being skipped.
      await gh.get(`/repos/${owner}/${name}`);
      return { matches: false, why: `GitHub has no pull request ${owner}/${name}#${number} now` };
    }
    // A link to the watched repository that comes back with another name means it was renamed. A
    // pull request of another repository fails the watch, and its event stays out of the answer: an
    // agent's dry run may ask, and the token must not read it other repositories' words.
    if (same(`${owner}/${name}`, watch.repo)) checkName(pr, watch);
    else if (!same(pr.base?.repo?.full_name ?? "", watch.repo)) return { matches: false, why: `it is in ${owner}/${name}, not ${watch.repo}` };
    // The same owner, name and number on another host is another pull request, such as a github.com
    // link that the API of a GitHub Enterprise trigger answers with its own.
    const on = hostOf(pr, gh.webHost);
    if (on !== host) throw new Error(`${request.url} is on ${host}, but this trigger reads the pull requests of ${on}`);
    if (request.key && request.key !== keyOf(pr, gh.webHost)) throw new Error(`${request.url} is pull request ${pr.id}, not the item ${request.key}`);
  } else {
    const id = /^github\/(?:[a-z0-9.-]+\/)?pull\/(\d+)$/.exec(request.key ?? "")?.[1];
    if (!id) throw new Error(`${request.key} is not a key of this source. Its keys are github/pull/<id>, or github/<host>/pull/<id> outside github.com`);
    for (let page = 1; page <= PAGES_PER_CALL && !pr; page++) {
      const path = pullsPath(watch, "all", page);
      const answer = await gh.get(path);
      const pulls = listIn(answer, path);
      for (const each of pulls) checkName(each, watch);
      pr = pulls.find((each) => keyOf(each, gh.webHost) === request.key);
      if (!hasNext(answer.headers)) break;
    }
    if (!pr) throw new Error(`no pull request with id ${id} is among the ${PAGES_PER_CALL * 100} last updated in ${watch.repo}. Give its URL instead`);
  }
  const { me } = await whoAmI(gh);
  const why = pr.state !== "open" ? (pr.merged_at ? "it is merged" : "it is closed") : matchFailure(pr, watch, me);
  return { event: toEvent(pr, "matched", me, gh.webHost), matches: !why, ...(why ? { why } : {}) };
}

/** The answer to one request. `fetch` and the clock come in, so a test passes its own. */
export async function answer(request, { env = process.env, fetch: fetcher = globalThis.fetch, now = new Date(), clock = Date.now } = {}) {
  if (!request || typeof request !== "object") throw new RequestError("the request is not a JSON object");
  if (request.verb === "describe") return DESCRIBE;
  if (request.verb !== "poll" && request.verb !== "get") throw new RequestError(`this source answers describe, poll and get, not ${JSON.stringify(request.verb)}`);
  const watch = parseWatch(request.watch);
  const gh = github(env, fetcher, clock);
  let result;
  if (request.verb === "get") result = await getOne(watch, request, gh);
  else if (request.cursor === null || request.cursor === undefined || request.cursor.start) result = await firstPoll(watch, request.cursor ?? undefined, gh, now);
  else result = await laterPoll(watch, checkCursor(request.cursor), gh, now);
  const next = gh.next(now);
  return next === undefined || request.verb === "get" ? result : { ...result, next };
}

/** Run as a script: read the request on stdin, write the answer to $SOUS_RESULT. */
async function main() {
  let request;
  try {
    request = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    process.stderr.write("github-pr: the request on stdin is not JSON\n");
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
    process.stderr.write(`github-pr: ${error.message}\n`);
    process.exit(error instanceof RequestError ? 64 : 1);
  }
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(self)) await main();
