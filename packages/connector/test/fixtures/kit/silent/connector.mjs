// The tracker whose report posts nothing: check 7 fails.

import { defineConnector, tracker } from "../tracker.mjs";

defineConnector({ ...tracker, async report() {} });
