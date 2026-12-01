// What a call on a value runs on, for the graph's reader (flow.ts): the session() or fork() call
// that makes the handle a send() or a fork() is called on, and the room() call that makes the room
// a talk() or a send's `in` names. It reads only the text and the names it sees where it stands.

import { lookup, valueOf, type Scope } from "./flow-scope.js";
import type { AnyNode } from "./syntax.js";

/** How many fork() calls deep the reader follows a handle back to its session(). */
export const MAX_CHAIN = 20;

/** True for <object>.<name>, such as a send() on anything. */
export function isMethod(callee: AnyNode, name: string): boolean {
  return callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier" && callee.property.name === name;
}

/** What a send() or a fork() runs on. The session() or fork() call that makes the handle, when
 *  the text writes it in place or keeps it in a name set once. "none" when the text shows the
 *  target is no handle: an object, an array, a new expression, a literal, a function, or the
 *  result of a call to a function the text does not define, other than session() and fork().
 *  Undefined when the text makes it at run time, such as a parameter, a name assigned more than
 *  once, or the result of a function the text defines. */
export function handleCall(scope: Scope, target: AnyNode, depth = 0): AnyNode | "none" | undefined {
  const unwrapped = target.type === "AwaitExpression" ? (target.argument as AnyNode) : target;
  let node = valueOf(scope, unwrapped);
  if (node.type === "AwaitExpression") node = node.argument as AnyNode;
  switch (node.type) {
    case "CallExpression": {
      const callee = node.callee as AnyNode;
      if (callee.type === "Identifier" && lookup(scope, callee.name)) return undefined;
      if (callee.type === "Identifier" && callee.name === "session") return node;
      if (!isMethod(callee, "fork")) return "none";
      if (depth > MAX_CHAIN) return undefined;
      return handleCall(scope, callee.object, depth + 1) === "none" ? "none" : node;
    }
    case "ObjectExpression":
    case "ArrayExpression":
    case "NewExpression":
    case "Literal":
    case "TemplateLiteral":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
    case "ClassExpression":
      return "none";
    case "Identifier":
      return lookup(scope, node.name) ? "none" : undefined;
    default:
      return undefined;
  }
}

/** What a talk() or a send's `in` names: the room() call that makes the room, when the text
 *  writes it in place or keeps it in a name set once. "none" when the text shows it is no room:
 *  what handleCall says is none, and the result of any other call the text does not define, a
 *  session() included. Undefined when the text makes it at run time. */
export function roomCall(scope: Scope, target: AnyNode): AnyNode | "none" | undefined {
  let node = valueOf(scope, target.type === "AwaitExpression" ? (target.argument as AnyNode) : target);
  if (node.type === "AwaitExpression") node = node.argument as AnyNode;
  if (node.type !== "CallExpression") return handleCall(scope, node);
  const callee = node.callee as AnyNode;
  if (callee.type === "Identifier" && lookup(scope, callee.name)) return undefined;
  return callee.type === "Identifier" && callee.name === "room" ? node : "none";
}
