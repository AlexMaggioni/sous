// The tracker whose report posts the text without the link: check 7 fails.

import { comment, defineConnector, tracker } from "../tracker.mjs";

defineConnector({
  ...tracker,
  async report({ settings, item, text, secrets }) {
    await comment(settings, item.split(":")[1], text, secrets.TRACKER_TOKEN);
  },
});
