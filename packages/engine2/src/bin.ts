#!/usr/bin/env node
// The sous2 command's entry.

import { main } from "./cli.js";

process.exitCode = await main(process.argv.slice(2));
