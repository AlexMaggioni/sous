import { connect } from "@sous-run/sdk/node";

const sous = await connect();
const { id } = await sous.runs.start({ project: process.cwd(), workflow: "ticket", inputs: { ticket: "Fix the empty count" } });
const run = await sous.runs.wait(id);
if (run.waits[0]?.kind === "approval") await sous.runs.approve(id, { note: "Go." });
const files = await sous.artifacts.list(id);
