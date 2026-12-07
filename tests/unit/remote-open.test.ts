import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RemoteOpener, type RemoteOpenDeps, type RemoteOpenTarget } from "../../src/remote-open";
import { remoteCacheRoot, vaultPathOfCachedFile } from "../../src/remote-paths";
import { answerOf, fixture, networkDown, recordingCaller } from "../remote-fixtures";

const DATA = "/data/tephra";
const readme: RemoteOpenTarget = { source: "github-atlas", kind: "github", relPath: "README.md", name: "README.md" };
const sheet: RemoteOpenTarget = { source: "gdrive", kind: "drive", relPath: "Budget.gsheet", name: "Budget.gsheet" };

function setup(answers: Parameters<typeof recordingCaller>[0], over: Partial<RemoteOpenDeps> = {}) {
	const caller = recordingCaller(answers);
	const vault = new Set<string>();
	const notices: Array<{ text: string; sticky: boolean; hidden: boolean }> = [];
	const opened: Array<{ path: string; newTab: boolean }> = [];
	const urls: string[] = [];
	let online = true;
	let linked = 0;
	const deps: RemoteOpenDeps = {
		caller,
		isOnline: () => online,
		cacheRoot: (t) => remoteCacheRoot(DATA, t.source, t.kind),
		vaultHasFile: (p) => vault.has(p),
		ensureLinks: async () => {
			linked += 1;
			vault.add("Sources/github-atlas/README.md"); // the link job makes the cached file visible to Obsidian
		},
		openVaultFile: async (path, newTab) => {
			opened.push({ path, newTab });
			return true;
		},
		openUrl: (u) => void urls.push(u),
		notify: (text, sticky = false) => {
			const n = { text, sticky, hidden: false };
			notices.push(n);
			return () => void (n.hidden = true);
		},
		sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
		...over,
	};
	return { opener: new RemoteOpener(deps), caller, vault, notices, opened, urls, setOnline: (v: boolean) => void (online = v), linked: () => linked };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("opening a remote file", () => {
	it("calls unit.fetch, shows downloading… while it runs, then opens the path Tephra returned", async () => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const t = setup({ "unit.fetch": async () => (await gate, answerOf("unit-fetch")) });
		const done = t.opener.open(readme, false);
		await vi.advanceTimersByTimeAsync(0);
		expect(t.caller.calls).toEqual([{ method: "unit.fetch", params: { unit: "@github-atlas:README.md" } }]);
		expect(t.notices).toEqual([{ text: "Downloading README.md…", sticky: true, hidden: false }]);
		expect(t.opener.isDownloading("@github-atlas:README.md")).toBe(true);
		expect(t.opened).toEqual([]);
		release();
		await vi.advanceTimersByTimeAsync(0);
		await done;
		expect(t.notices[0].hidden).toBe(true);
		expect(t.opener.isDownloading("@github-atlas:README.md")).toBe(false);
		expect(t.opened).toEqual([{ path: "Sources/github-atlas/README.md", newTab: false }]);
		expect(t.linked()).toBe(1);
	});

	it("a cached file already in the vault opens without waiting for the link job, but is still fetched (E5)", async () => {
		const t = setup({ "unit.fetch": answerOf("unit-fetch") });
		t.vault.add("Sources/github-atlas/README.md");
		await t.opener.open(readme, true);
		expect(t.caller.calls.map((c) => c.method)).toEqual(["unit.fetch"]);
		expect(t.opened).toEqual([{ path: "Sources/github-atlas/README.md", newTab: true }]);
		expect(t.linked()).toBe(0);
	});

	it("E5: a file Tephra evicted while open is fetched again on the next open, and Atlas never restores it", async () => {
		const t = setup({ "unit.fetch": answerOf("unit-fetch") });
		t.vault.add("Sources/github-atlas/README.md");
		await t.opener.open(readme, false);
		t.vault.delete("Sources/github-atlas/README.md"); // evicted: it vanishes from Sources/<name>/
		expect(t.notices.filter((n) => !n.sticky)).toEqual([]); // no error for the vanish
		await t.opener.open(readme, false);
		expect(t.caller.calls.filter((c) => c.method === "unit.fetch")).toHaveLength(2);
		expect(t.opened).toHaveLength(2);
	});

	it("opening the same file twice at once shares one fetch and both opens land", async () => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const t = setup({ "unit.fetch": async () => (await gate, answerOf("unit-fetch")) });
		const first = t.opener.open(readme, false);
		const second = t.opener.open(readme, true);
		await vi.advanceTimersByTimeAsync(0);
		release();
		await Promise.all([first, second]);
		expect(t.caller.calls).toHaveLength(1);
		expect(t.notices).toHaveLength(1);
		expect(t.opened.map((o) => o.newTab).sort()).toEqual([false, true]);
	});

	it("waits for Obsidian to index the new file, in steps, then gives up with a notice", async () => {
		const t = setup({ "unit.fetch": answerOf("unit-fetch") }, { ensureLinks: async () => {} });
		const done = t.opener.open(readme, false);
		await vi.advanceTimersByTimeAsync(60_000);
		await done;
		expect(t.opened).toEqual([]);
		expect(t.notices.at(-1)!.text).toMatch(/Obsidian hasn't picked it up yet/);
	});

	it("a path Tephra returns outside the source's cache folder is never opened", async () => {
		const t = setup({ "unit.fetch": { ok: true, result: { path: "/etc/passwd", size: 1, state: "cached", unit: "@github-atlas:README.md" } } });
		await t.opener.open(readme, false);
		expect(t.opened).toEqual([]);
		expect(t.notices.at(-1)!.text).toMatch(/outside github-atlas's cache folder/);
	});
});

describe("a fetch that fails", () => {
	it.each([
		["unit-fetch-refused-unknown-unit", /Couldn't download README.md from github-atlas: /],
	])("%s gives the notice with the reason, and no downloading… is left", async (name, text) => {
		const t = setup({ "unit.fetch": answerOf(name) });
		await t.opener.open(readme, false);
		expect(t.notices.at(-1)!.text).toMatch(text);
		expect(t.notices.filter((n) => n.sticky).every((n) => n.hidden)).toBe(true);
		expect(t.opener.isDownloading("@github-atlas:README.md")).toBe(false);
		expect(t.opened).toEqual([]);
	});

	it.each([
		["unit-fetch-refused-offline", "offline", "Tephra can't reach the remote"],
		["unit-fetch-refused-rate-limited", "rate_limited", "the remote is rate limiting Tephra; try again in a few minutes"],
		["unit-fetch-refused-auth-required", "auth_required", "sign in first: run tephractl auth github"],
		["unit-fetch-refused-disk-full", "disk_full", "the disk is full"],
		["unit-fetch-refused-remote-missing", "remote_missing", "the file is no longer on the remote"],
	])("fixture %s (reason %s) is said in words", async (name, reason, words) => {
		expect(fixture(name).response.error.data.reason).toBe(reason);
		const t = setup({ "unit.fetch": answerOf(name) });
		await t.opener.open(readme, false);
		expect(t.notices.at(-1)!.text).toBe(`Couldn't download README.md from github-atlas: ${words}`);
		expect(t.notices.filter((n) => n.sticky).every((n) => n.hidden)).toBe(true);
		expect(t.opener.isDownloading("@github-atlas:README.md")).toBe(false);
		expect(t.opened).toEqual([]);
	});

	it("a timeout is a failure notice too, with the downloading… notice hidden", async () => {
		const t = setup({ "unit.fetch": { ok: false, error: { kind: "timeout", message: "Tephra didn't answer in time" } } });
		await t.opener.open(readme, false);
		expect(t.notices.at(-1)!.text).toBe("Couldn't download README.md from github-atlas: Tephra didn't answer in time");
		expect(t.notices[0].hidden).toBe(true);
	});

	it("a failure does not poison the next open", async () => {
		let n = 0;
		const t = setup({ "unit.fetch": () => (n++ === 0 ? networkDown : answerOf("unit-fetch")) });
		await t.opener.open(readme, false);
		t.vault.add("Sources/github-atlas/README.md");
		await t.opener.open(readme, false);
		expect(t.opened).toHaveLength(1);
	});
});

describe("not_fetchable", () => {
	it("a Google Doc opens the url Tephra gave in the browser and nothing else", async () => {
		const t = setup({ "unit.fetch": answerOf("unit-fetch-refused-not-fetchable-google-doc") });
		await t.opener.open({ ...sheet, relPath: "Meeting.md", name: "Meeting.md" }, false);
		expect(t.urls).toEqual([fixture("unit-fetch-refused-not-fetchable-google-doc").response.error.data.url]);
		expect(t.opened).toEqual([]);
		expect(t.opener.unfetchable.has("@gdrive:Meeting.md")).toBe(true);
	});
	it("a Google Sheet likewise", async () => {
		const t = setup({ "unit.fetch": answerOf("unit-fetch-refused-not-fetchable-google-sheet") });
		await t.opener.open(sheet, false);
		expect(t.urls).toHaveLength(1);
		expect(t.urls[0]).toMatch(/^https:\/\/docs\.google\.com\//);
	});
	it("a url that isn't Google's is never opened (shortcut, symlink, submodule, LFS pointer give a notice)", async () => {
		for (const kind of ["shortcut", "symlink", "submodule", "lfs_pointer"]) {
			const t = setup({ "unit.fetch": { ok: false, error: { kind: "rpc", message: "Tephra error: no", code: -32011, data: { reason: "not_fetchable", kind, url: "https://evil.example/x" } } } });
			await t.opener.open(readme, false);
			expect(t.urls, kind).toEqual([]);
			expect(t.notices.at(-1)!.text, kind).toContain("can't be downloaded");
		}
	});
});

describe("Tephra offline (F7)", () => {
	it("an already-cached file still opens, with no call", async () => {
		const t = setup({});
		t.setOnline(false);
		t.vault.add("Sources/github-atlas/README.md");
		await t.opener.open(readme, false);
		expect(t.caller.calls).toEqual([]);
		expect(t.opened).toHaveLength(1);
	});
	it("an uncached file gives the notice and makes no call: Atlas never starts Tephra", async () => {
		const t = setup({});
		t.setOnline(false);
		await t.opener.open(readme, false);
		expect(t.caller.calls).toEqual([]);
		expect(t.notices.at(-1)!.text).toBe("Couldn't download README.md from github-atlas: Tephra isn't running");
	});
});

describe("cache paths", () => {
	it("a GitHub source's files are under clone/, a Drive source's under its own folder", () => {
		expect(remoteCacheRoot(DATA, "github-atlas", "github")).toBe("/data/tephra/remote/github-atlas/clone");
		expect(remoteCacheRoot(DATA, "gdrive", "drive")).toBe("/data/tephra/remote/gdrive");
	});
	it("maps only paths inside the cache root, and refuses ..", () => {
		const root = remoteCacheRoot(DATA, "github-atlas", "github");
		expect(vaultPathOfCachedFile("github-atlas", root, `${root}/docs/Guide.md`)).toBe("Sources/github-atlas/docs/Guide.md");
		expect(vaultPathOfCachedFile("github-atlas", root, `${root}/../x.md`)).toBeNull();
		expect(vaultPathOfCachedFile("github-atlas", root, "/data/tephra/remote/other/x.md")).toBeNull();
		expect(vaultPathOfCachedFile("github-atlas", root, root)).toBeNull();
	});
});
