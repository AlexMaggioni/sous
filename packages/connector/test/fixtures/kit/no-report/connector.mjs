// The tracker without report, while the recordings have a report case: check 1 fails.

import { defineConnector, tracker } from "../tracker.mjs";

const { report, ...rest } = tracker;
defineConnector({ ...rest, secrets: { poll: ["TRACKER_TOKEN"], receive: ["TRACKER_HOOK_SECRET"] } });
