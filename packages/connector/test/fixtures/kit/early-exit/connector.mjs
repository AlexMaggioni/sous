// A program that exits with 3 before it reads its request, for every verb but describe.

import { defineConnector, tracker } from "../tracker.mjs";

if (process.argv[2] !== "describe") process.exit(3);
defineConnector(tracker);
