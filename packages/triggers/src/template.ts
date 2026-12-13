// Templates (triggers design 3.3): the workflow file's {{ name }} form, with a dotted path into a
// delivery, such as {{ item }}, {{ actor.name }} or {{ raw.issue.number }}. Pure.

/** A template's {{ path }}, with spaces or none inside the braces. */
const PLACE = /\{\{\s*([^{}\s]+)\s*\}\}/g;

/**
 * The value at a dotted path of `value`, or undefined when a step of it is missing. A step into a
 * list takes the item at that index, so raw.list.0.name works.
 */
export function valueAt(value: unknown, path: string): unknown {
  let at: unknown = value;
  for (const step of path.split(".")) {
    if (typeof at !== "object" || at === null) return undefined;
    if (Array.isArray(at)) at = /^\d+$/.test(step) ? at[Number(step)] : undefined;
    else at = Object.hasOwn(at, step) ? (at as Record<string, unknown>)[step] : undefined;
  }
  return at;
}

/**
 * Fills each {{ path }} of `template` from `value`. Text stays as it is, a number or a boolean
 * becomes its text, and a list or a map is written as JSON. A path with no value, or null, gives
 * empty text and is named once in `empty`, in the order the template names them.
 */
export function fill(template: string, value: unknown, empty: string[] = []): { text: string; empty: string[] } {
  const text = template.replace(PLACE, (_whole, path: string) => {
    const found = valueAt(value, path);
    if (found === undefined || found === null) {
      if (!empty.includes(path)) empty.push(path);
      return "";
    }
    return typeof found === "object" ? JSON.stringify(found) : String(found);
  });
  return { text, empty };
}
