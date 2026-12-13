// The filter (triggers design 4.3): `when` maps a path of the delivery to a condition, and every
// condition must hold. Pure.

import { valueAt } from "./template.js";

/** A value a condition compares with. */
export type Scalar = string | number | boolean;

/** A condition of `when`, as the trigger file gives it. */
export type Condition = Scalar | Scalar[] | { contains: Scalar } | { starts: string } | { matches: string } | { exists: boolean } | { not: Condition };

/**
 * Whether a value equals a scalar of the file. A text, number or boolean compares as its text
 * (choice 40), so `3` equals `"3"`. Nothing else equals a scalar.
 */
const equals = (value: unknown, expected: Scalar) => ["string", "number", "boolean"].includes(typeof value) && String(value) === String(expected);

/** Whether `condition` holds for `value`, the delivery's value at the condition's path. */
function holds(condition: Condition, value: unknown): boolean {
  if (Array.isArray(condition)) return condition.some((one) => equals(value, one));
  if (typeof condition !== "object") return equals(value, condition);
  if ("contains" in condition) {
    if (Array.isArray(value)) return value.some((item) => equals(item, condition.contains));
    return typeof value === "string" && value.includes(String(condition.contains));
  }
  if ("starts" in condition) return typeof value === "string" && value.startsWith(condition.starts);
  if ("matches" in condition) return typeof value === "string" && new RegExp(condition.matches, "u").test(value);
  if ("exists" in condition) return (value !== undefined && value !== null) === condition.exists;
  return !holds(condition.not, value);
}

/**
 * The first path of `when`, in its order, whose condition does not hold for the delivery, or
 * undefined when every one holds. No `when` matches every delivery.
 */
export function failingPath(when: Record<string, Condition> | undefined, delivery: unknown): string | undefined {
  for (const [path, condition] of Object.entries(when ?? {})) if (!holds(condition, valueAt(delivery, path))) return path;
  return undefined;
}
