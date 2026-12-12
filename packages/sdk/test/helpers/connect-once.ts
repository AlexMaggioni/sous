// Connects once and prints the process id of the server it reached, for the test of two processes
// that connect at once. It runs as `node --import tsx connect-once.ts <home> <command...>`.

import { connect } from "../../src/node.js";

const [home, ...command] = process.argv.slice(2);
const sous = await connect({ home, command, version: "1.0.0" });
console.log((await sous.health()).pid);
