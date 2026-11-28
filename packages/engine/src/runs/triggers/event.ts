// The checks on an event before sous uses it. A source is a script, and other people write the
// items it reads, so every field is checked or cleaned here. Other people's words reach a run only
// under args.event.text, and nothing else in the event can carry a shell command or a sentence.

import { redactKnownCredentials } from "../../redact.js";

export type Trust = "self" | "member" | "outside" | "bot" | "unknown";

type ItemValue = string | number | boolean | Array<string | number | boolean>;

/** An event as a run gets it in args.event. */
export interface CheckedEvent {
  id: string;
  key: string;
  kind: string;
  at: string;
  url?: string;
  actor: { name?: string; trust: Trust };
  item: Record<string, ItemValue>;
  text: Record<string, string>;
}

// A name starts with a letter, a digit or . _ : @, so it never reads as an option, a comment or
// an agent's slash command.
const NAME = /^[A-Za-z0-9._:@][A-Za-z0-9._\-/:@#+]{0,199}$/;
const URL = /^https:\/\/[A-Za-z0-9._\-/:@#+%=?]{1,1990}$/;
/** An event's URL, when sous may show it and put it in a command. A URL with a name before an @
 *  in its host part reads as one host and opens another, and a URL that holds a credential, such as
 *  ?token=, would leak it into claims, logs and commands, so either is left out. */
export const urlOf = (value: unknown): string | undefined =>
  typeof value === "string" && URL.test(value) && !/^https:\/\/[^/?#]*@/.test(value) && redactKnownCredentials(value) === value ? value : undefined;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;
const TRUST = new Set<Trust>(["self", "member", "outside", "bot", "unknown"]);
const TEXT_MAX = 20_000;
const EVENT_MAX = 100_000;

/** A key, an id or a kind as sous takes it: letters, digits and . _ - / : @ # +, 200 at most,
 *  and no "-", "+", "#" or "/" first. */
export function isEventName(value: unknown): value is string {
  return typeof value === "string" && NAME.test(value);
}

/** Every character outside the safe set, and a leading "-", "+", "#" or "/", becomes "_". Cut to
 *  200. A leading "-" or "+" could read as an option to a command that gets the value, a shell
 *  reads the rest of its line after a leading "#" as a comment, and an agent reads a prompt that
 *  starts with "/" as a slash command. */
function cleanWord(value: string, extra = ""): string {
  const allowed = new RegExp(`[^A-Za-z0-9._\\-/:@#+${extra}]`, "g");
  return value.slice(0, 200).replace(allowed, "_").replace(/^[-+#/]/, "_");
}

const NAME_CHAR = /^[A-Za-z0-9._\-/:@#+[\]]$/;
const NAME_MAX = 200;

/** The UTF-8 bytes of one code point as %XX escapes. A lone surrogate gets the three bytes its
 *  number would have, so it stays apart from U+FFFD. */
function escapeChar(char: string): string {
  const code = char.codePointAt(0)!;
  const bytes = code < 0x80 ? [code] : code < 0x800 ? [0xc0 | (code >> 6), 0x80 | (code & 63)] : code < 0x10000 ? [0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63)] : [0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63)];
  return bytes.map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`).join("");
}

/**
 * A name written with the safe characters alone, and no two names written the same. Every other
 * character, "%" too, becomes the %XX escapes of its UTF-8 bytes, and so does a leading "-" or
 * "+", which could read as an option, a leading "#", which a shell reads as a comment, and a
 * leading "/", which an agent reads as a slash command. A name such as dependabot[bot] keeps its
 * brackets. With a
 * `max`, a longer result is cut at a character and ends in "%%", which no whole name can hold, so a
 * cut name never equals a name in `from`.
 */
export function writeName(name: string, max = Infinity): string {
  let out = "";
  let fits = "";
  for (const char of name) {
    out += NAME_CHAR.test(char) && !(out === "" && "-+#/".includes(char)) ? char : escapeChar(char);
    if (out.length > max) return `${fits}%%`;
    if (out.length <= max - 2) fits = out;
  }
  return out;
}

/** An author's name as the event holds it: written by writeName and cut to 200. */
const cleanName = (name: string) => writeName(name, NAME_MAX);

/** A name as writeName writes it: safe characters and %XX escapes, no "-", "+", "#" or "/" first, at
 *  most 200 long, and "%%" at the end of a cut one. */
const WRITTEN_NAME = /^(?![-+#/])(?:[A-Za-z0-9._\-/:@#+[\]]|%[0-9A-F]{2})*(?:%%)?$/;

/** The name of an event sous checked before, as a claim keeps it. writeName escapes "%" too, so
 *  writing a written name again would change it. A name that is not in the written form is
 *  written. */
const keepName = (name: string) => (name.length <= NAME_MAX && WRITTEN_NAME.test(name) ? name : cleanName(name));

/** Control characters other than a newline and a tab, removed. So are the characters a reader
 *  cannot see: every format character and every character Unicode says to show as nothing, which
 *  covers zero-width ones, the marks that turn the direction of text, tag characters, fillers and
 *  variation selectors. Each can carry words a person never reads. */
const HIDDEN = /(?![\n\t])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

/** Text with the characters a reader cannot see removed, as an event's text loses them. */
const withoutHidden = (value: string): string => value.replace(HIDDEN, "");

/**
 * The first `2 * max` units of a text, with its hidden characters removed. When that cut falls
 * inside the text, the word it splits goes too. Hidden characters count toward the cut and then
 * go, so padding can move the cut into the words a reader sees, and the part of a credential it
 * leaves would no longer have the shape the redaction knows. A credential holds no space, so the
 * whole split piece goes.
 */
function firstPart(value: string, max: number): string {
  const kept = withoutHidden(cut(value, max * 2));
  return value.length > max * 2 ? kept.replace(/\S*$/, "") : kept;
}

/** Hidden characters removed and credentials with a known shape hidden, then cut to TEXT_MAX. The
 *  last cut comes after the redaction, so it never leaves part of a credential the redaction no
 *  longer knows. */
function cleanText(value: string): string {
  return cut(redactKnownCredentials(firstPart(value, TEXT_MAX)), TEXT_MAX);
}

/** The most a source's own note may hold: the `why` of a get and the `gap` of a poll. */
const NOTE_MAX = 2_000;

/** A source's note, cleaned as an event's text is and cut to NOTE_MAX. It can carry outside words,
 *  such as a status name or a service's error, so no character in it may redraw a line or hide
 *  words. A note is one line: sous prints it inside its own lines, so a line break or a tab in it
 *  turns into a space, and a source cannot print a line that looks like one sous wrote. */
export function cleanNote(value: string): string {
  return cut(redactKnownCredentials(firstPart(value, NOTE_MAX).replace(/[\n\t\u2028\u2029]+/g, " ")), NOTE_MAX);
}

/** The first `length` UTF-16 units of a string, one fewer when the cut would split a pair. */
function cut(value: string, length: number): string {
  const end = length > 0 && length < value.length && /[\uD800-\uDBFF]/.test(value[length - 1]!) ? length - 1 : length;
  return value.slice(0, end);
}

/** A name a plain object can hold as its own field. "__proto__" would set the object's prototype. */
const fieldName = (name: string) => name !== "__proto__";

/** A number below zero is left out, since its "-" could read as an option. */
function itemValue(value: unknown): ItemValue | undefined {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : undefined;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return cleanWord(value);
  if (Array.isArray(value)) {
    const list = value.slice(0, 100).map((entry) => (Array.isArray(entry) ? undefined : itemValue(entry))).filter((entry) => entry !== undefined);
    return list as Array<string | number | boolean>;
  }
  return undefined;
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/**
 * Check one event of a source. An event whose key, id, kind or time is wrong is a source error,
 * and the poll that brought it changes nothing. The rest is cleaned: a bad URL is left out, an
 * unknown trust is "unknown", and item and text values lose what is not allowed. An event sous
 * checked before, as a claim keeps it, is checked again with `from` "checked", which keeps its
 * author's name as written. Every other cleaning gives the same result a second time.
 */
/** A bad value of an event, quoted for its error. The error reaches the cursor, the trigger log and
 *  the service log, so it goes on one line with no hidden character or credential, as a note does. */
const quoted = (value: unknown): string => cut(cleanNote(JSON.stringify(value) ?? "undefined"), 80);

export function checkEvent(raw: unknown, from: "source" | "checked" = "source"): { event: CheckedEvent } | { error: string } {
  const value = record(raw);
  for (const field of ["key", "id", "kind"] as const) {
    if (!isEventName(value[field])) return { error: `the event's ${field} must be 1 to 200 letters, digits or . _ - / : @ # +, not starting with - + # or /, got ${quoted(value[field])}` };
  }
  if (typeof value.at !== "string" || !ISO.test(value.at) || Number.isNaN(Date.parse(value.at))) {
    return { error: `the event's at must be an ISO time, got ${quoted(value.at)}` };
  }
  const actor = record(value.actor);
  const trust = TRUST.has(actor.trust as Trust) ? (actor.trust as Trust) : "unknown";
  const item: Record<string, ItemValue> = {};
  for (const [name, entry] of Object.entries(record(value.item)).slice(0, 100)) {
    const cleaned = itemValue(entry);
    if (cleaned !== undefined && fieldName(cleanWord(name))) item[cleanWord(name)] = cleaned;
  }
  const text: Record<string, string> = {};
  for (const [name, entry] of Object.entries(record(value.text)).slice(0, 100)) if (typeof entry === "string" && fieldName(cleanWord(name))) text[cleanWord(name)] = cleanText(entry);
  const url = urlOf(value.url);
  const event: CheckedEvent = {
    id: value.id as string,
    key: value.key as string,
    kind: value.kind as string,
    at: value.at,
    ...(url ? { url } : {}),
    actor: { ...(typeof actor.name === "string" && actor.name ? { name: from === "checked" ? keepName(actor.name) : cleanName(actor.name) } : {}), trust },
    item,
    text,
  };
  return { event: fitEvent(event) };
}

/**
 * Cut the longest text in half until the whole event is under 100 KB. When the texts are empty and
 * the event is still too big, the largest item fields go, one at a time. The size is counted once
 * and then kept up to date by each change, so a large event costs one pass over its fields, not
 * one per cut.
 */
function fitEvent(event: CheckedEvent): CheckedEvent {
  const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
  let size = bytes(event);
  const textBytes = new Map(Object.entries(event.text).map(([name, value]) => [name, bytes(value)]));
  while (size > EVENT_MAX) {
    let longest: string | undefined;
    for (const name of textBytes.keys()) if (event.text[name]!.length > (longest === undefined ? 0 : event.text[longest]!.length)) longest = name;
    if (longest === undefined) break;
    const half = cut(event.text[longest]!, Math.floor(event.text[longest]!.length / 2));
    event.text[longest] = half;
    const after = bytes(half);
    size -= textBytes.get(longest)! - after;
    textBytes.set(longest, after);
  }
  const itemLength = new Map(Object.entries(event.item).map(([name, value]) => [name, JSON.stringify(value).length]));
  while (size > EVENT_MAX && itemLength.size) {
    let largest: string | undefined;
    for (const [name, length] of itemLength) if (largest === undefined || length > itemLength.get(largest)!) largest = name;
    // The field's name, its colon, its value, and the comma beside it when another field stays.
    size -= bytes(largest!) + 1 + bytes(event.item[largest!]) + (itemLength.size > 1 ? 1 : 0);
    itemLength.delete(largest!);
    delete event.item[largest!];
  }
  return event;
}
