// A connector with no dependencies, for the npm install tests. It answers describe from its own
// package.json, and fails every other verb.
import { readFileSync } from "node:fs";

const { name, version } = JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8"));
const verb = process.argv[2];
if (verb === "describe") {
  process.stdout.write(`${JSON.stringify({ name, version, verbs: ["poll"], secrets: [] })}\n`);
} else {
  process.stdout.write(`${JSON.stringify({ error: `This connector answers only describe, not ${verb}.` })}\n`, () => process.exit(1));
}
