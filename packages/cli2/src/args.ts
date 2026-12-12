// The words of a sous2 call: its options, its positionals and the inputs of a workflow. A wrong
// call throws Usage, and sous2 exits 2 with its sentence before it reaches a server.

/** A call whose words are wrong. sous2 prints its sentence and exits 2. */
export class Usage extends Error {}

/** The options a command knows: false for a flag, true for one value, "many" for a value that may come again. */
export type Known = Record<string, boolean | "many">;

/** An option the command does not know, kept as a workflow's input. */
export interface Other {
  flag: string;
  name: string;
  value?: string;
}

/** A call's words, read. */
export interface Parsed {
  positionals: string[];
  options: Record<string, string | true>;
  lists: Record<string, string[]>;
  others: Other[];
}

/**
 * Reads a call's words. `--name value` and `--name=value` give a value, a flag takes none, and
 * `--` ends the options. With `others`, an unknown `--name` is kept with the word after it, as a
 * workflow's input. Without it, an unknown option is a wrong call.
 */
export function parse(args: string[], known: Known, others = false): Parsed {
  const parsed: Parsed = { positionals: [], options: {}, lists: {}, others: [] };
  for (let at = 0; at < args.length; at++) {
    const arg = args[at]!;
    if (arg === "--") {
      parsed.positionals.push(...args.slice(at + 1));
      break;
    }
    const option = /^--?([A-Za-z][A-Za-z-]*)(?:=([\s\S]*))?$/.exec(arg);
    if (!option) {
      parsed.positionals.push(arg);
      continue;
    }
    const name = option[1]!;
    const inline = option[2];
    if (!Object.hasOwn(known, name)) {
      const input = /^--([^=]+)/.exec(arg);
      if (!others || !input) throw new Usage(`Unknown option ${arg}.`);
      const value = inline ?? args[++at];
      parsed.others.push({ flag: `--${input[1]!}`, name: input[1]!, ...(value !== undefined ? { value } : {}) });
      continue;
    }
    if (!known[name]) {
      if (inline !== undefined) throw new Usage(`${arg.slice(0, arg.indexOf("="))} takes no value.`);
      parsed.options[name] = true;
      continue;
    }
    const value = inline ?? args[++at];
    if (value === undefined) throw new Usage(`${arg} needs a value.`);
    if (known[name] === "many") (parsed.lists[name] ??= []).push(value);
    else parsed.options[name] = value;
  }
  return parsed;
}

/** The value of a known option that takes one. */
export const valueOf = (parsed: Parsed, name: string): string | undefined => {
  const value = parsed.options[name];
  return typeof value === "string" ? value : undefined;
};

/** The --timeout in milliseconds, or undefined for none. */
export function timeoutOf(parsed: Parsed): number | undefined {
  const value = valueOf(parsed, "timeout");
  if (value === undefined) return undefined;
  const seconds = Number(value);
  if (value.trim() === "" || !(seconds >= 0)) throw new Usage("--timeout takes a number of seconds.");
  return seconds * 1000;
}

/** The one run id of a command that takes one, or a wrong call. */
export function oneRun(parsed: Parsed, command: string): string {
  if (parsed.positionals.length !== 1) throw new Usage(`${command} takes one run id.`);
  return parsed.positionals[0]!;
}

/** A command that takes no words but its options. */
export function noArguments(parsed: Parsed, command: string): void {
  if (parsed.positionals.length) throw new Usage(`${command} takes no arguments.`);
}

/** Names joined as a sentence says them: "a", "a and b", "a, b and c". */
export function joined(names: string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}`;
}
