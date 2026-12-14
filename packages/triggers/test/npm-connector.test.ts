// npm connectors (design 6.2 and choice 39): `sous trigger on` installs `name@1.2.3` once into
// ~/.sous/connectors/, without install scripts, and the trigger then finds its entry. A stand-in
// npm registry serves a package that the test packs with `npm pack`, so no test reaches the
// network. npm finds the registry through npm_config_registry, which its child inherits. Each test
// gives npm a new cache, so a tarball an earlier test fetched is fetched again. Every npm the tests
// start sends what is not for 127.0.0.1 to a stand-in proxy, which answers nothing, and each test
// fails when that proxy got a request.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { TriggerRow } from "@sous-run/sdk";
import { connectorEntry } from "../src/connector-entry.js";
import { triggersPart } from "../src/index.js";
import { installConnector } from "../src/install.js";
import { callConnector, connectorEnv } from "../src/runner.js";
import { setup, type Setup } from "./helpers/part.js";
import { tempFolder } from "./helpers/stand-in.js";

const FIXTURE = fileURLToPath(new URL("./fixtures/npm-connector/", import.meta.url));
const AT = new Date("2027-01-04T10:00:30.000Z");

/** A stand-in proxy that keeps the address of each request it gets, and answers none. */
interface Guard {
  url: string;
  requests: string[];
  close(): Promise<void>;
}

async function guard(): Promise<Guard> {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.writeHead(403).end();
  });
  server.on("connect", (request: { url?: string }, socket: { destroy(): void }) => {
    requests.push(`CONNECT ${request.url}`);
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/**
 * The environment names that point an npm at the registry `registry`, the new cache `cache` and the
 * proxy `proxy` for every address but 127.0.0.1 and localhost. They leave npm's update check as it
 * is, so the tests see an install that does not turn it off.
 */
function npmNames(registry: string, cache: string, proxy: string): Record<string, string> {
  const local = "127.0.0.1,localhost";
  return {
    npm_config_registry: `${registry}/`,
    npm_config_cache: cache,
    npm_config_proxy: proxy,
    npm_config_https_proxy: proxy,
    npm_config_noproxy: local,
    HTTP_PROXY: proxy,
    HTTPS_PROXY: proxy,
    http_proxy: proxy,
    https_proxy: proxy,
    NO_PROXY: local,
    no_proxy: local,
  };
}

interface Registry {
  url: string;
  /** The path of every request the registry got, in order. */
  requests: string[];
  close(): Promise<void>;
}

/** Packs the fixture connector as the package `name` at `version`, with npm behind `proxy`, and gives the tarball's bytes. */
async function pack(name: string, version: string, proxy: string): Promise<Buffer> {
  const folder = join(tempFolder(), "package");
  cpSync(FIXTURE, folder, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as Record<string, unknown>;
  writeFileSync(join(folder, "package.json"), JSON.stringify({ ...manifest, name, version }, null, 2));
  const out = tempFolder();
  const env = { ...process.env, ...npmNames(proxy, tempFolder(), proxy), npm_config_update_notifier: "false" };
  await promisify(execFile)("npm", ["pack", "--ignore-scripts", "--pack-destination", out], { cwd: folder, env });
  const [file] = readdirSync(out);
  return readFileSync(join(out, file!));
}

/**
 * A stand-in npm registry that serves each package of `packages` at the one version packed. Its
 * documents say not to cache them, so every npm run asks for the document again.
 */
async function registry(packages: Array<{ name: string; version: string }>, proxy: string): Promise<Registry> {
  const tarballs = new Map<string, Buffer>();
  for (const { name, version } of packages) tarballs.set(`${name}@${version}`, await pack(name, version, proxy));
  const requests: string[] = [];
  const server = createServer((request, response) => {
    const path = decodeURIComponent((request.url ?? "/").split("?")[0]!);
    requests.push(path);
    const send = (status: number, body: Buffer | string, type = "application/json") => response.writeHead(status, { "content-type": type, "cache-control": "no-store" }).end(body);
    const tarball = /^\/tarballs\/(.+)\.tgz$/.exec(path);
    if (tarball) {
      const bytes = tarballs.get(tarball[1]!);
      return bytes ? send(200, bytes, "application/octet-stream") : send(404, JSON.stringify({ error: "Not found" }));
    }
    const name = path.slice(1);
    const versions: Record<string, unknown> = {};
    for (const { name: packed, version } of packages) {
      if (packed !== name) continue;
      const bytes = tarballs.get(`${name}@${version}`)!;
      versions[version] = {
        name,
        version,
        sousConnector: "main.mjs",
        scripts: { postinstall: "node -e \"require('fs').writeFileSync('postinstall-ran', '')\"" },
        dist: {
          tarball: `${url}/tarballs/${name}@${version}.tgz`,
          shasum: createHash("sha1").update(bytes).digest("hex"),
          integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}`,
        },
      };
    }
    const latest = Object.keys(versions).at(-1);
    if (!latest) return send(404, JSON.stringify({ error: "Not found" }));
    send(200, JSON.stringify({ name, "dist-tags": { latest }, versions }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    requests,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/** A trigger file with one trigger, `ticket`, on the connector `connector`. */
const fileOf = (connector: string) => `triggers:
  ticket:
    connector: "${connector}"
    workflow: implement-ticket
`;

/**
 * Runs the body on a fresh setup and a registry that serves `packages`, with the npm names of the
 * environment set for the npm that the part starts, then puts the environment back and closes
 * them. It fails when an npm sent a request anywhere but the registry.
 */
async function within(connector: string, packages: Array<{ name: string; version: string }>, body: (s: Setup, r: Registry) => Promise<void>): Promise<void> {
  const proxy = await guard();
  const r = await registry(packages, proxy.url);
  const names = npmNames(r.url, tempFolder(), proxy.url);
  const before = Object.fromEntries(Object.keys(names).map((name) => [name, process.env[name]]));
  Object.assign(process.env, names);
  const s = await setup(triggersPart, fileOf(connector), AT);
  try {
    await body(s, r);
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await s.close();
    await r.close();
    await proxy.close();
  }
  assert.deepEqual(proxy.requests, [], "an npm sent a request past the stand-in registry");
}

const turnOn = (s: Setup) => s.call("POST", ["on"], { body: { project: s.project, names: ["ticket"] } });

/** Whether the trigger `ticket` is on. */
async function isOn(s: Setup): Promise<boolean> {
  const { json } = await s.call("GET", [], { query: { project: s.project } });
  return (json as TriggerRow[]).find((row) => row.name === "ticket")?.on === true;
}

/** The names in the home's connectors folder, or none when it does not exist. */
const installed = (s: Setup) => (existsSync(join(s.home, "connectors")) ? readdirSync(join(s.home, "connectors")) : []);

test("on installs name@1.2.3 without its install scripts, and the trigger then finds its entry", async () => {
  await within("sous-test-connector@1.2.3", [{ name: "sous-test-connector", version: "1.2.3" }], async (s, r) => {
    const turned = await turnOn(s);
    assert.equal(turned.status, 200, JSON.stringify(turned.json));
    assert.equal(await isOn(s), true);
    assert.deepEqual(installed(s), ["sous-test-connector@1.2.3"]);
    assert.deepEqual(r.requests, ["/sous-test-connector", "/tarballs/sous-test-connector@1.2.3.tgz"]);
    const found = connectorEntry("sous-test-connector@1.2.3", s.project, s.home, "ticket");
    assert.ok("entry" in found, JSON.stringify(found));
    assert.ok(found.entry.startsWith(join(s.home, "connectors", "sous-test-connector@1.2.3")), found.entry);
    assert.equal(existsSync(join(found.entry, "..", "postinstall-ran")), false, "the package's postinstall script ran");
    const described = await callConnector({ entry: found.entry, verb: "describe", request: {}, env: connectorEnv(process.env, {}) });
    assert.deepEqual(described, { name: "sous-test-connector", version: "1.2.3", verbs: ["poll"], secrets: [] });
  });
});

test("a second on installs nothing, and the registry sees no second request", async () => {
  await within("sous-test-connector@1.2.3", [{ name: "sous-test-connector", version: "1.2.3" }], async (s, r) => {
    assert.equal((await turnOn(s)).status, 200);
    const seen = r.requests.length;
    assert.ok(seen > 0);
    assert.equal((await turnOn(s)).status, 200);
    assert.equal((await s.call("POST", ["off"], { body: { project: s.project, names: ["ticket"] } })).status, 200);
    assert.equal((await turnOn(s)).status, 200);
    assert.deepEqual(r.requests.slice(seen), []);
    assert.deepEqual(installed(s), ["sous-test-connector@1.2.3"]);
  });
});

test("two on calls at once install the package once", async () => {
  await within("sous-test-connector@1.2.3", [{ name: "sous-test-connector", version: "1.2.3" }], async (s, r) => {
    const both = await Promise.all([turnOn(s), turnOn(s)]);
    assert.deepEqual(
      both.map((one) => one.status),
      [200, 200],
    );
    assert.deepEqual(r.requests, ["/sous-test-connector", "/tarballs/sous-test-connector@1.2.3.tgz"]);
    assert.deepEqual(installed(s), ["sous-test-connector@1.2.3"]);
  });
});

test("a scoped name installs, and its folder keeps the scope", async () => {
  await within("@acme/test-connector@1.2.3", [{ name: "@acme/test-connector", version: "1.2.3" }], async (s) => {
    const turned = await turnOn(s);
    assert.equal(turned.status, 200, JSON.stringify(turned.json));
    const [folder, ...more] = installed(s);
    assert.deepEqual(more, []);
    assert.match(folder!, /^@acme.test-connector@1\.2\.3$/);
    const found = connectorEntry("@acme/test-connector@1.2.3", s.project, s.home, "ticket");
    assert.ok("entry" in found, JSON.stringify(found));
    assert.ok(found.entry.startsWith(join(s.home, "connectors", folder!)), found.entry);
    assert.ok(existsSync(found.entry));
  });
});

test("a version the registry lacks fails on with npm's last lines, and leaves no folder", async () => {
  await within("sous-test-connector@9.9.9", [{ name: "sous-test-connector", version: "1.2.3" }], async (s) => {
    const turned = await turnOn(s);
    assert.equal(turned.status, 400);
    const { error } = turned.json as { error: string };
    assert.ok(error.includes("sous-test-connector@9.9.9"), error);
    assert.match(error, /ETARGET|No matching version/);
    assert.equal(await isOn(s), false);
    assert.deepEqual(installed(s), []);
  });
});

test("a range is refused, and the registry sees no request", async () => {
  await within("sous-test-connector@^1.2.0", [{ name: "sous-test-connector", version: "1.2.3" }], async (s, r) => {
    const turned = await turnOn(s);
    assert.equal(turned.status, 400);
    assert.match((turned.json as { error: string }).error, /exact version/);
    assert.equal(await isOn(s), false);
    assert.deepEqual(r.requests, []);
    assert.deepEqual(installed(s), []);
  });
});

test("a connector at a version not installed gives the not-installed sentence, with the trigger to turn on again", () => {
  const home = tempFolder();
  const found = connectorEntry("sous-test-connector@2.0.0", tempFolder(), home, "ticket");
  assert.ok("problem" in found, JSON.stringify(found));
  assert.ok(found.problem.includes("sous-test-connector@2.0.0"), found.problem);
  assert.match(found.problem, /is not installed/);
  assert.match(found.problem, /sous trigger on ticket/);
});

test("with no npm on the PATH, the install says sous needs npm", async () => {
  const home = tempFolder();
  await assert.rejects(installConnector({ home, setting: "sous-test-connector@1.2.3", npm: "sous-no-such-npm" }), (error: Error) => {
    assert.match(error.message, /sous needs npm to install/);
    assert.ok(error.message.includes("sous-test-connector@1.2.3"), error.message);
    return true;
  });
  assert.equal(existsSync(join(home, "connectors", "sous-test-connector@1.2.3")), false);
});

test("an npm that takes longer than the limit is stopped, and leaves no folder", async () => {
  const home = tempFolder();
  const npm = join(tempFolder(), "slow-npm");
  writeFileSync(npm, "#!/bin/sh\nsleep 30\n");
  chmodSync(npm, 0o755);
  await assert.rejects(installConnector({ home, setting: "sous-test-connector@1.2.3", npm, timeoutMs: 300 }), (error: Error) => {
    assert.ok(error.message.includes("sous-test-connector@1.2.3"), error.message);
    assert.match(error.message, /did not finish within/);
    return true;
  });
  assert.deepEqual(existsSync(join(home, "connectors")) ? readdirSync(join(home, "connectors")) : [], []);
});
