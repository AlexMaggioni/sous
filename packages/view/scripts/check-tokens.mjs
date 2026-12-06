// Keeps the view on its tokens. It fails when a file in src/ holds a raw color, such as #fff or
// rgba(...), outside src/styles/tokens.css. Use a token from tokens.css instead. It reads every
// .css, .ts and .tsx file, so a style prop counts too. A comment skips only its own text: the
// check strips each /* ... */ span, and in a .ts or .tsx file each // comment, then checks the rest
// of the line. A /* or // inside a quoted string starts no comment. It checks this package, or the
// folder given.
//
//   node scripts/check-tokens.mjs [folder]

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL("..", import.meta.url));
const src = join(root, "src");
const ALLOWED = new Set(["src/styles/tokens.css"]);
const RAW_COLOR = /#[0-9a-fA-F]{3,8}\b(?![-\w])|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(/g;
const CHECKED = /\.(css|tsx?)$/;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

/**
 * The code of `line` without its comments. `state.block` says whether a /* comment runs on from the
 * line before, and `state.quote` whether a `...` string does; the call leaves each set when it runs
 * on past this line. `slashes` says whether // starts a comment and ` quotes a string, as in a .ts
 * or .tsx file but not in CSS. A /* or // inside a '...', "..." or `...` string starts no comment.
 */
function codeOf(line, state, slashes) {
  let code = "";
  let at = 0;
  while (at < line.length) {
    const char = line[at];
    const pair = line.slice(at, at + 2);
    if (state.block) {
      if (pair === "*/") {
        state.block = false;
        code += " ";
        at += 2;
      } else at += 1;
    } else if (state.quote) {
      code += char;
      if (char === "\\") {
        code += line[at + 1] ?? "";
        at += 2;
        continue;
      }
      if (char === state.quote) state.quote = "";
      at += 1;
    } else if (pair === "/*") {
      state.block = true;
      at += 2;
    } else if (slashes && pair === "//") {
      return code;
    } else {
      if (char === '"' || char === "'" || (slashes && char === "`")) state.quote = char;
      code += char;
      at += 1;
    }
  }
  // A '...' or "..." string ends with its line; a `...` string may run on.
  if (state.quote !== "`") state.quote = "";
  return code;
}

const found = [];
for (const file of walk(src)) {
  const path = relative(root, file).split("\\").join("/");
  if (ALLOWED.has(path) || !CHECKED.test(path)) continue;
  const state = { block: false, quote: "" };
  const slashes = !path.endsWith(".css");
  readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    for (const m of codeOf(line, state, slashes).matchAll(RAW_COLOR)) found.push(`${path}:${i + 1} has a raw color: ${m[0]}`);
  });
}

if (found.length) {
  console.error(`${found.join("\n")}\n\nUse a token from src/styles/tokens.css.`);
  process.exit(1);
}
console.log("check-tokens: every color comes from the tokens.");
