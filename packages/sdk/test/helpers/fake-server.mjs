// A stand-in for `sous serve`, for the tests of connect. connect starts it as
//
//   node fake-server.mjs <version> <delay ms> serve --no-open
//
// with SOUS_HOME set. It adds its process id to <home>/starts.log, waits <delay ms>, listens on a
// free port of 127.0.0.1 and writes <home>/server.json as the real server does. It answers
// GET /api/v1/health with its version when the call gives the token, and 401 when not. SIGTERM
// and SIGINT remove server.json and end it.

import { randomBytes } from "node:crypto";
import { appendFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

const [version = "0.0.0", delay = "0"] = process.argv.slice(2);
const home = process.env.SOUS_HOME;
if (!home) {
  console.error("The fake server needs SOUS_HOME.");
  process.exit(2);
}
appendFileSync(join(home, "starts.log"), `${process.pid}\n`);
const token = randomBytes(16).toString("hex");

const server = createServer((request, response) => {
  if (request.headers.authorization !== `Bearer ${token}`) {
    response.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "The token is missing or wrong." }));
    return;
  }
  if (request.method === "GET" && request.url === "/api/v1/health") {
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ name: "sous", version, home, pid: process.pid }));
    return;
  }
  response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "There is no such call." }));
});

function stop() {
  rmSync(join(home, "server.json"), { force: true });
  server.close();
  process.exit(0);
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

setTimeout(() => {
  server.listen(0, "127.0.0.1", () => {
    const url = `http://127.0.0.1:${server.address().port}`;
    const file = { pid: process.pid, url, token, version, startedAt: new Date().toISOString() };
    writeFileSync(join(home, "server.json"), `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
  });
}, Number(delay));
