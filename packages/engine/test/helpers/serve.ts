// A process that runs the server of server.ts on SOUS_HOME until SIGINT or SIGTERM, for a test that
// needs the server in a process of its own. Usage: serve.ts serve --no-open, the words the SDK's
// connect adds to the command it starts. The engine has no command of its own, and a test of the
// engine never starts the CLI's `sous2 serve`, which is in another package.

import { serve } from "../../src/server.js";

const words = process.argv.slice(2).join(" ");
if (words !== "serve --no-open") throw new Error(`serve.ts takes serve --no-open, not ${words}.`);
await (await serve()).closed;
