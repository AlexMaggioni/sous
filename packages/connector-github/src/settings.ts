// The trigger's settings for the GitHub connector, read and checked. A missing or wrong setting is
// an error with a sentence that says the form it takes.

import type { Settings } from "@sous-run/connector";

/** GitHub's own API address, the default of the api setting. */
export const GITHUB_API = "https://api.github.com";

/** A repository as owner/name. GitHub allows letters, digits and dashes in an owner, and dots and underscores in a name too. */
const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

/** The api setting without its trailing slashes, or GitHub's address. It must be an http or https address. */
export function apiOf(settings: Settings): string {
  const api = settings.api ?? GITHUB_API;
  if (typeof api !== "string" || !/^https?:\/\/\S+$/.test(api)) {
    throw new Error(`The setting api must be an http or https address, such as ${GITHUB_API}, not ${JSON.stringify(api)}.`);
  }
  return api.replace(/\/+$/, "");
}

/** The repo setting, which poll needs, as owner/name. */
export function repoOf(settings: Settings): string {
  const repo = settings.repo;
  if (repo === undefined) throw new Error("The GitHub connector needs the setting repo, the repository as owner/name, such as acme/app.");
  if (typeof repo !== "string" || !REPO.test(repo)) {
    throw new Error(`The setting repo must be a repository as owner/name, such as acme/app, not ${JSON.stringify(repo)}.`);
  }
  return repo;
}

/**
 * The self setting, as a list: the logins whose events count as a bot's, such as the user of the
 * token that posts the reports. Webhooks carry no token, so receive learns that user from here.
 */
export function selfOf(settings: Settings): string[] {
  const self = settings.self ?? [];
  if (typeof self === "string") return [self];
  if (Array.isArray(self) && self.every((login) => typeof login === "string")) return self;
  throw new Error(`The setting self must be a login, or a list of logins, such as sous-bot, not ${JSON.stringify(self)}.`);
}
