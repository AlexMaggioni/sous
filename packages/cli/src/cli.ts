#!/usr/bin/env node
// The sous command's entry. It builds to dist/cli.js, the package's bin.

import { main } from "./main.js";

process.exitCode = await main(process.argv.slice(2));
