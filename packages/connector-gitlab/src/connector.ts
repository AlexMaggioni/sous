// The GitLab connector's definition for defineConnector: poll, receive and report
// (docs/features/triggers/DESIGN.md 6.5). It talks to GitLab's REST API with fetch, at
// settings.api, and reads its secrets from the helper's call.

import type { ConnectorDefinition } from "@sous-run/connector";

/** GitLab's API address, when settings.api is left out. */
export const DEFAULT_API = "https://gitlab.com/api/v4";

/** The most pages of 100 a poll reads from one list. */
export const PAGES = 10;

/** The definition main.ts hands to defineConnector. */
export const connector: ConnectorDefinition = {
  name: "gitlab",
  version: "0.2.0",
  secrets: { poll: ["GITLAB_TOKEN"], receive: ["GITLAB_WEBHOOK_SECRET"], report: ["GITLAB_TOKEN"] },
  async poll() {
    throw new Error("Not built yet.");
  },
  async receive() {
    throw new Error("Not built yet.");
  },
  async report() {
    throw new Error("Not built yet.");
  },
};
