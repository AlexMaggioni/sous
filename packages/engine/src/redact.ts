// Credential redaction and code-point-safe UTF-8 truncation for text the engine shows a host.
// This module stays free of Node globals.

const TRUNCATED_SUFFIX = "…[truncated]";

// A name and its value. The match starts only where a name starts, and the name's word is checked
// after, so a long run of names with no = backtracks once, not once per word. A pattern with the
// word between two open runs took minutes on a 40,000-character text of "token.token.".
const ASSIGNMENT = /(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]+)\s*([:=])\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/g;
// A name and its value in a URL's query, such as ?token=... or &api_key=... ASSIGNMENT reads a
// URL's scheme as a name, so its value runs over the whole URL and never looks inside the query.
const QUERY_PAIR = /([?&])([A-Za-z0-9_.-]+)=([^\s&#"']*)/g;
const SENSITIVE_NAME = /password|passwd|secret|token|api[_-]?key|credential|authorization|cookie|private[_-]?key/i;
// A key whose END line a cut took away is hidden to the end of the text, so no part of its body stays.
const PEM_PRIVATE_KEY = /-----BEGIN [^-\r\n]*PRIVATE KEY-----(?:[\s\S]*?-----END [^-\r\n]*PRIVATE KEY-----|[\s\S]*$)/gi;
const AUTH_CREDENTIAL = /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+\/-]+=*/gi;
// A scheme is short, and the bound keeps a long run of letters with no :// from backtracking once
// per letter.
const URL_USER_INFO = /\b([A-Za-z][A-Za-z0-9+.-]{0,31}:\/\/)[^\s/@]+@/gi;
const JWT = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?![A-Za-z0-9_-])/g;
const KNOWN_CREDENTIAL =
  /(?<![A-Za-z0-9_-])(?:github_pat_|sk-proj-|ghp_|gho_|ghu_|ghs_|xoxb-|xoxp-|sk-|AKIA|ASIA)[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])/g;
const OPAQUE_TOKEN =
  /(?<![A-Za-z0-9+/_=-])(?=[A-Za-z0-9+/_=-]{32,}(?![A-Za-z0-9+/_=-]))(?=[A-Za-z0-9+/_=-]*[A-Za-z])(?=[A-Za-z0-9+/_=-]*\d)[A-Za-z0-9+/_=-]{32,}(?![A-Za-z0-9+/_=-])/g;

const hideQueryPair = (match: string, mark: string, key: string): string => (SENSITIVE_NAME.test(key) ? `${mark}${key}=[REDACTED]` : match);
const hideAssignment = (match: string, key: string, separator: string): string => (SENSITIVE_NAME.test(key) ? `${key}${separator}[REDACTED]` : match);

function replaceAndTrack(value: string, pattern: RegExp, replacement: string | ((...args: string[]) => string)) {
  let changed = false;
  const output = value.replace(pattern, (...args: string[]) => {
    const next = typeof replacement === "string" ? replacement : replacement(...args);
    changed ||= next !== args[0];
    return next;
  });
  return { output, changed };
}

/** Redact credential-shaped text without offering a raw escape hatch. */
export function redactText(value: string): { value: string; redacted: boolean } {
  let output = value;
  let redacted = false;
  const apply = (pattern: RegExp, replacement: string | ((...args: string[]) => string)) => {
    const result = replaceAndTrack(output, pattern, replacement);
    output = result.output;
    redacted ||= result.changed;
  };

  apply(PEM_PRIVATE_KEY, "[REDACTED]");
  apply(AUTH_CREDENTIAL, "[REDACTED]");
  apply(URL_USER_INFO, (_match, scheme) => `${scheme}[REDACTED]@`);
  apply(JWT, "[REDACTED]");
  apply(QUERY_PAIR, hideQueryPair);
  apply(ASSIGNMENT, hideAssignment);
  apply(KNOWN_CREDENTIAL, "[REDACTED]");
  apply(OPAQUE_TOKEN, "[REDACTED]");
  return { value: output, redacted };
}

const SIGNED_TOKEN = /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?![A-Za-z0-9_-])/g;

/**
 * Hide only the credentials that have a known shape: a private key, a Bearer or Basic header, a
 * password in a URL, a signed token that starts with eyJ, a secret assigned to a name such as
 * token=, also in a URL's query, and the prefixes of known keys such as ghp_. Other people's text keeps its version
 * numbers, file names, domains and commit hashes, which redactText would hide too.
 */
export function redactKnownCredentials(value: string): string {
  return value
    .replace(PEM_PRIVATE_KEY, "[REDACTED]")
    .replace(AUTH_CREDENTIAL, "[REDACTED]")
    .replace(URL_USER_INFO, (_match, scheme: string) => `${scheme}[REDACTED]@`)
    .replace(SIGNED_TOKEN, "[REDACTED]")
    .replace(QUERY_PAIR, hideQueryPair)
    .replace(ASSIGNMENT, hideAssignment)
    .replace(KNOWN_CREDENTIAL, "[REDACTED]");
}

// WHATWG TextEncoder rather than a Node-only byte counter so this stays runnable in a browser; the two agree
// byte-for-byte on every string (lone surrogates encode as U+FFFD, three bytes, in both).
const utf8 = new TextEncoder();
const byteLength = (value: string): number => utf8.encode(value).length;

/** Shorten UTF-8 text without splitting a Unicode code point. */
export function truncateUtf8(value: string, maxBytes: number, suffix = TRUNCATED_SUFFIX): string {
  if (byteLength(value) <= maxBytes) return value;
  const suffixBytes = byteLength(suffix);
  if (suffixBytes >= maxBytes) {
    let shortSuffix = "";
    for (const point of suffix) {
      if (byteLength(shortSuffix + point) > maxBytes) break;
      shortSuffix += point;
    }
    return shortSuffix;
  }
  let kept = "";
  for (const point of value) {
    if (byteLength(kept + point) + suffixBytes > maxBytes) break;
    kept += point;
  }
  return kept + suffix;
}
