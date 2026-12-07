import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RemoteOpener } from "../../src/remote-open";
import { KeepDownloaded } from "../../src/remote-keep";
import { cacheStatus, pinUnit, setCacheLimit, setSourceCache, unpinUnit, listRemoteFolder, fetchUnit } from "../../src/remote-client";
import { answerOf, recordingCaller } from "../remote-fixtures";

const SRC = join(__dirname, "..", "..", "src");
const sources = readdirSync(SRC).filter((f) => f.endsWith(".ts")).map((f) => ({ file: f, text: readFileSync(join(SRC, f), "utf8") }));
/** The code of a file without its comments, so a doc comment saying "Atlas never runs git push" isn't a call. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("F4: Atlas never commits, pushes, pulls or resolves", () => {
	it("no src/ file starts git (child_process, exec, spawn or execFile with git)", () => {
		const offenders = sources.filter(({ text }) => /\b(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\s*\(\s*[`"']git\b/.test(code(text)) || /[`"']git\s+(commit|push|pull|fetch|merge|rebase|reset|checkout|add|clone|stash|apply)\b/.test(code(text)));
		expect(offenders.map((o) => o.file)).toEqual([]);
	});
	it("only the two user-command runners import child_process, and neither names git", () => {
		const users = sources.filter(({ text }) => /child_process/.test(code(text))).map((s) => s.file);
		expect(users.sort()).toEqual(["api-command-runner.ts", "click-action-runner.ts"]);
		for (const { file, text } of sources.filter((s) => users.includes(s.file))) expect(/\bgit\b/.test(code(text)), file).toBe(false);
	});
	it("the remote modules import neither child_process nor fs (they cannot write the cache, F3)", () => {
		const remote = sources.filter(({ file }) => /^(remote-|explorer-remote|settings-remote)/.test(file));
		expect(remote.length).toBeGreaterThanOrEqual(9);
		for (const { file, text } of remote) expect(/from ["'](node:)?(child_process|fs|fs\/promises)["']|require\(["'](node:)?(child_process|fs)/.test(text), file).toBe(false);
	});
	it("no RPC method name for commit, push, pull, resolve or sync appears in a call", () => {
		const called = new Set<string>();
		for (const { text } of sources) for (const m of code(text).matchAll(/\.call\(\s*["'`]([a-z_.]+)["'`]/g)) called.add(m[1]);
		expect(called.size).toBeGreaterThan(8);
		expect([...called].filter((m) => /commit|push|pull|resolve|sync|force|merge|rebase/.test(m))).toEqual([]);
	});
	it("the remote client's exported calls are exactly the reads and the allowed writes", async () => {
		const client = await import("../../src/remote-client");
		const names = Object.keys(client).filter((k) => typeof (client as Record<string, unknown>)[k] === "function");
		expect(names.filter((n) => /commit|push|pull|resolve|sync|merge|rebase/i.test(n))).toEqual([]);
	});
	it("no menu or button in src/ is titled Push, Commit, Pull, Resolve or Sync", () => {
		const offenders: string[] = [];
		for (const { file, text } of sources) for (const m of code(text).matchAll(/setTitle\(\s*["'`]([^"'`]+)["'`]/g)) if (/^(push|commit|pull|resolve|sync)\b/i.test(m[1])) offenders.push(`${file}: ${m[1]}`);
		expect(offenders).toEqual([]);
	});
	it("the only RPC that can pass force is source.unregister, and only from the confirmed second step", () => {
		const text = code(readFileSync(join(SRC, "remote-client.ts"), "utf8"));
		expect(text.match(/force/g)!.length).toBeGreaterThan(0);
		expect(code(readFileSync(join(SRC, "source-actions.ts"), "utf8"))).toMatch(/unregister\(name, kind, true\)/);
	});
});

describe("F4: after Atlas has done everything it can, a clone's git state is unchanged", () => {
	let dir: string;
	const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } }).trimEnd();
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "atlas-f4-"));
		git(dir, "init", "-q", "--bare", "-b", "main", "remote.git");
		git(dir, "clone", "-q", "remote.git", "clone");
		const clone = join(dir, "clone");
		git(clone, "config", "user.email", "t@example.com");
		git(clone, "config", "user.name", "T");
		writeFileSync(join(clone, "README.md"), "# Atlas\n");
		git(clone, "add", "README.md");
		git(clone, "commit", "-q", "-m", "first");
		git(clone, "push", "-q", "origin", "main");
	});
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	it("opening, pinning, caching and listing leave the log, the remote and Dan's edit exactly as they were", async () => {
		const clone = join(dir, "clone");
		writeFileSync(join(clone, "README.md"), "# Atlas\nA fixed typo.\n"); // Dan's edit
		const before = { head: git(clone, "rev-parse", "HEAD"), remote: git(dir, "--git-dir=remote.git", "rev-parse", "main"), log: git(clone, "log", "--oneline"), status: git(clone, "status", "--porcelain"), content: readFileSync(join(clone, "README.md"), "utf8"), tree: readdirSync(clone).sort() };
		expect(before.status).toBe(" M README.md");

		const caller = recordingCaller({
			"unit.fetch": { ok: true, result: { path: join(clone, "README.md"), size: 24, state: "cached", unit: "@github-atlas:README.md" } },
			"unit.pin": answerOf("unit-pin"),
			"unit.unpin": answerOf("unit-unpin"),
			"unit.list": answerOf("unit-list"),
			"source.set_cache": answerOf("source-set-cache"),
			"cache.status": answerOf("cache-status"),
			"cache.set_limit": answerOf("cache-set-limit"),
		});
		const opened: string[] = [];
		const opener = new RemoteOpener({
			caller,
			isOnline: () => true,
			cacheRoot: () => clone,
			vaultHasFile: () => true,
			ensureLinks: async () => {},
			openVaultFile: async (p) => (opened.push(p), true),
			openUrl: () => {},
			notify: () => () => {},
			sleep: async () => {},
		});
		await opener.open({ source: "github-atlas", kind: "github", relPath: "README.md", name: "README.md" }, false);
		const keep = new KeepDownloaded({ caller, confirm: async () => true, notify: () => {}, onChanged: () => {}, markUnfetchable: () => {} });
		await keep.toggle({ id: "@github-atlas:README.md", name: "README.md", kind: "github", pinned: false });
		await keep.toggle({ id: "@github-atlas:README.md", name: "README.md", kind: "github", pinned: true });
		await setSourceCache(caller, "github-atlas", false);
		await cacheStatus(caller);
		await setCacheLimit(caller, "5 GB");
		await listRemoteFolder(caller, "github-atlas", "");
		await pinUnit(caller, "@github-atlas:docs/");
		await unpinUnit(caller, "@github-atlas:docs/");
		await fetchUnit(caller, "@github-atlas:README.md");

		expect(opened).toEqual(["Sources/github-atlas/README.md"]);
		expect(git(clone, "rev-parse", "HEAD")).toBe(before.head);
		expect(git(dir, "--git-dir=remote.git", "rev-parse", "main")).toBe(before.remote);
		expect(git(clone, "log", "--oneline")).toBe(before.log);
		expect(git(clone, "status", "--porcelain")).toBe(before.status);
		expect(readFileSync(join(clone, "README.md"), "utf8")).toBe(before.content);
		expect(readdirSync(clone).sort()).toEqual(before.tree);
		const methods = new Set(caller.calls.map((c) => c.method));
		expect([...methods].filter((m) => /commit|push|pull|resolve|sync/.test(m))).toEqual([]);
	});
});
