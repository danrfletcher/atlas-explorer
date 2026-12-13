import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RemoteOpener, type RemoteOpenDeps, type RemoteOpenTarget } from "../../src/remote-open";
import { remoteCacheRoot, vaultPathOfCachedFile, withRemoteLinkRoots } from "../../src/remote-paths";
import { answerOf, fixture, networkDown, recordingCaller } from "../remote-fixtures";
import { RemoteServices } from "../../src/remote-services";
import { ExplorerRemote } from "../../src/explorer-remote";
import { parseRemoteSourceRow, remoteUnitId, type RemoteEntry } from "../../src/remote-model";
import type { PromotedRootLike } from "../../src/source-links";
import type { TephraSource } from "../../src/tephra-client";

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
	it("a GitHub source that is a folder of a repo (no git_bytes in source.list) has no clone/ slot", () => {
		const { git_bytes: _omitted, ...folderRow } = fixture("source-list-row-github-active").row;
		expect(parseRemoteSourceRow(folderRow)!.noCloneSlot).toBe(true);
		expect(parseRemoteSourceRow(fixture("source-list-row-github-active").row)!.noCloneSlot).toBe(false); // git_bytes: 0 is a whole repo
		expect(parseRemoteSourceRow(fixture("source-list-row-drive-active").row)!.noCloneSlot).toBe(false);
		const { git_bytes: _drive, ...driveRow } = fixture("source-list-row-drive-active").row;
		expect(parseRemoteSourceRow(driveRow)!.noCloneSlot).toBe(false); // a Drive source never has a clone slot to lack
		expect(remoteCacheRoot(DATA, "atlas-docs", "github", true)).toBe("/data/tephra/remote/atlas-docs");
		expect(remoteCacheRoot(DATA, "atlas", "github", false)).toBe("/data/tephra/remote/atlas/clone");
	});
	it("the Sources link of a folder-of-a-repo source targets remote/<name>/, and of a whole repo remote/<name>/clone/", () => {
		const { git_bytes: _omitted, ...folderRow } = fixture("source-list-row-github-active").row;
		const sources: TephraSource[] = [
			{ name: "atlas-docs", path: "github:danrfletcher/atlas/docs", status: "online", remote: parseRemoteSourceRow(folderRow)! },
			{ name: "atlas", path: "github:danrfletcher/atlas", status: "online", remote: parseRemoteSourceRow(fixture("source-list-row-github-active").row)! },
		];
		const existing = new Set(["/data/tephra/remote/atlas-docs", "/data/tephra/remote/atlas/clone"]);
		expect(withRemoteLinkRoots(sources, DATA, (p) => existing.has(p)).map((s) => [s.name, s.path])).toEqual([
			["atlas-docs", "/data/tephra/remote/atlas-docs"],
			["atlas", "/data/tephra/remote/atlas/clone"],
		]);
	});
	it("maps only paths inside the cache root, and refuses ..", () => {
		const root = remoteCacheRoot(DATA, "github-atlas", "github");
		expect(vaultPathOfCachedFile("github-atlas", root, `${root}/docs/Guide.md`)).toBe("Sources/github-atlas/docs/Guide.md");
		expect(vaultPathOfCachedFile("github-atlas", root, `${root}/../x.md`)).toBeNull();
		expect(vaultPathOfCachedFile("github-atlas", root, "/data/tephra/remote/other/x.md")).toBeNull();
		expect(vaultPathOfCachedFile("github-atlas", root, root)).toBeNull();
	});
});

// PR-2 (F3): a promoted GitHub repo or Drive folder is shown at its folder inside its parent, but it is a source of its
// own: its name, its kind and Tephra's cache of it, never the parent's.
describe("promoted remote rows resolve to their own source", () => {
	const remoteSource = (name: string, kind: "github" | "drive", path: string): TephraSource => ({
		name,
		path,
		status: "online",
		remote: parseRemoteSourceRow(fixture(kind === "github" ? "source-list-row-github-active" : "source-list-row-drive-active").row)!,
	});
	// A promoted folder of a repo: Tephra's row for it has no `git_bytes` (no clone slot).
	const folderOfRepoSource = (name: string, path: string): TephraSource => {
		const { git_bytes: _omitted, ...row } = fixture("source-list-row-github-active").row;
		return { name, path, status: "online", remote: parseRemoteSourceRow(row)! };
	};
	const SOURCES: TephraSource[] = [
		remoteSource("github", "github", "github:@account"),
		remoteSource("drive", "drive", "drive:@drive"),
		remoteSource("atlas", "github", "github:danrfletcher/atlas"),
		folderOfRepoSource("atlas-docs", "github:danrfletcher/atlas/docs"), // Tephra lists it with no git_bytes: no clone slot
		remoteSource("trips-2026", "drive", "drive:1AbC"),
		{ name: "tephra", path: "/dev/Tephra", status: "online" },
	];
	const ROOTS: PromotedRootLike[] = [
		{ name: "atlas", vaultPath: "Sources/github/danrfletcher/atlas" },
		{ name: "atlas-docs", vaultPath: "Sources/github/danrfletcher/atlas/docs" },
		{ name: "trips-2026", vaultPath: "Sources/drive/My Drive/Trips/2026" },
		{ name: "tephrad", vaultPath: "Sources/tephra/crates/tephrad", absRoot: "/dev/Tephra/crates/tephrad" }, // a local promotion
	];
	function explorer(opts: { online?: boolean; sources?: TephraSource[]; links?: Record<string, string> } = {}) {
		const online = opts.online ?? true;
		const sources = opts.sources ?? SOURCES;
		return new ExplorerRemote({
			tephraConnection: { getSnapshot: () => ({ state: online ? "online" : "offline", sources: online ? sources : [] }), getLastSources: () => sources },
			settings: { tephraLinks: opts.links ?? {} },
			promotedRoots: () => ROOTS,
		});
	}

	it.each([
		["Sources/github/danrfletcher/atlas/README.md", { source: "atlas", kind: "github", relPath: "README.md" }],
		["Sources/github/danrfletcher/atlas", { source: "atlas", kind: "github", relPath: "" }],
		["Sources/github/danrfletcher/atlas/docs/api/x.md", { source: "atlas-docs", kind: "github", relPath: "api/x.md" }], // the longest root
		["Sources/github/danrfletcher/atlas/docs2/x.md", { source: "atlas", kind: "github", relPath: "docs2/x.md" }],
		["Sources/github/danrfletcher/atlas2/x.md", { source: "github", kind: "github", relPath: "danrfletcher/atlas2/x.md" }], // not inside `atlas`
		["Sources/github/danrfletcher/other/x.md", { source: "github", kind: "github", relPath: "danrfletcher/other/x.md" }],
		["Sources/drive/My Drive/Trips/2026/Rome.md", { source: "trips-2026", kind: "drive", relPath: "Rome.md" }],
		["Sources/drive/My Drive/Trips/2027/Rome.md", { source: "drive", kind: "drive", relPath: "My Drive/Trips/2027/Rome.md" }],
		["Sources/atlas/README.md", { source: "atlas", kind: "github", relPath: "README.md" }], // its own `Sources/<name>` link
	])("targetForPath(%s)", (path, expected) => {
		expect(explorer().targetForPath(path)).toEqual(expected);
	});

	it("RemoteServices.cacheRoot, as main wires it, gives a folder-of-a-repo source remote/<name>/ and a whole repo remote/<name>/clone/", () => {
		const services = new RemoteServices({
			getConnection: () => null,
			dataDir: () => DATA,
			noCloneSlot: (name) => SOURCES.find((s) => s.name === name)?.remote?.noCloneSlot === true,
			vaultHasFile: () => false,
			ensureLinks: async () => {},
			openVaultFile: async () => false,
			openUrl: () => {},
			notify: () => () => {},
			confirm: async () => true,
			sleep: async () => {},
			refresh: () => {},
		});
		expect(services.cacheRoot("atlas-docs", "github")).toBe("/data/tephra/remote/atlas-docs");
		expect(services.cacheRoot("atlas", "github")).toBe("/data/tephra/remote/atlas/clone");
		expect(services.cacheRoot("trips-2026", "drive")).toBe("/data/tephra/remote/trips-2026");
	});

	it("a local promoted folder, a vault path and a path outside Sources are not remote", () => {
		const remote = explorer();
		expect(remote.targetForPath("Sources/tephra/crates/tephrad/src/x.rs")).toBeNull();
		expect(remote.targetForPath("Notes/a.md")).toBeNull();
	});

	it("a promoted root whose source Tephra does not list as remote (removed) resolves to nothing", () => {
		const remote = explorer({ sources: SOURCES.filter((s) => s.name !== "atlas") });
		expect(remote.targetForPath("Sources/github/danrfletcher/atlas/README.md")).toEqual({ source: "github", kind: "github", relPath: "danrfletcher/atlas/README.md" });
	});

	it("metaForPath gives the promoted source's own entry (its state and `Keep downloaded` target), not the parent's", () => {
		const remote = explorer();
		const entry = (source: string, relPath: string, state: RemoteEntry["state"]): RemoteEntry =>
			({ id: remoteUnitId(source, relPath, false), source, relPath, name: relPath, isFolder: false, state, pinned: false }) as unknown as RemoteEntry;
		remote.record("github", [entry("github", "danrfletcher/atlas/README.md", "cached")]);
		remote.record("atlas", [entry("atlas", "README.md", "pinned")]);
		const meta = remote.metaForPath("Sources/github/danrfletcher/atlas/README.md");
		expect(meta?.source).toBe("atlas");
		expect(meta?.relPath).toBe("README.md");
		expect(meta?.entry?.id).toBe("@atlas:README.md");
		expect(meta?.entry?.state).toBe("pinned");
	});

	it("isCachePath holds for a promoted remote root with Tephra up and down, and for a local promoted folder only by its link", () => {
		for (const online of [true, false]) {
			const remote = explorer({ online, sources: online ? SOURCES : [], links: { github: "/data/tephra/remote/github/clone" } });
			expect(remote.isCachePath("Sources/github/danrfletcher/atlas/docs/x.md"), `online=${online}`).toBe(true);
		}
		const down = new ExplorerRemote({ tephraConnection: null, settings: { tephraLinks: {} }, promotedRoots: () => ROOTS, remote: { dataDir: () => "/data/tephra" } as never });
		expect(down.isCachePath("Sources/drive/My Drive/Trips/2026/Rome.md")).toBe(true); // no `absRoot`: only a remote source's
		expect(down.isCachePath("Sources/tephra/crates/tephrad/src/x.rs")).toBe(false);
	});

	it("RemoteOpener fetches `@<promoted>:<rel>` and opens the file from the promoted source's cache, not the parent's", async () => {
		const remote = explorer();
		const t = remote.targetForPath("Sources/github/danrfletcher/atlas/docs/Guide.md")!;
		expect(t).toEqual({ source: "atlas-docs", kind: "github", relPath: "Guide.md" });
		const target: RemoteOpenTarget = { ...t, name: "Guide.md" };
		const fetched = (abs: string) => ({ ok: true as const, result: { path: abs, size: 1, state: "cached", unit: "@atlas-docs:Guide.md" } });

		const noCloneSlot = (name: string) => SOURCES.find((s) => s.name === name)?.remote?.noCloneSlot === true;
		const own = setup({ "unit.fetch": fetched("/data/tephra/remote/atlas-docs/Guide.md") }, { cacheRoot: (x) => remoteCacheRoot(DATA, x.source, x.kind, noCloneSlot(x.source)) });
		own.vault.add("Sources/atlas-docs/Guide.md");
		await own.opener.open(target, false);
		expect(own.caller.calls).toEqual([{ method: "unit.fetch", params: { unit: "@atlas-docs:Guide.md" } }]);
		expect(own.opened).toEqual([{ path: "Sources/atlas-docs/Guide.md", newTab: false }]);

		// What the parent's cache holds for the same file is not this source's: it is never opened.
		const parent = setup({ "unit.fetch": fetched("/data/tephra/remote/github/clone/danrfletcher/atlas/docs/Guide.md") }, { cacheRoot: (x) => remoteCacheRoot(DATA, x.source, x.kind, noCloneSlot(x.source)) });
		await parent.opener.open(target, false);
		expect(parent.opened).toEqual([]);
		expect(parent.notices.at(-1)!.text).toMatch(/outside atlas-docs's cache folder/);
	});

	it("a promoted Drive folder's cache root has no clone/ and its own name", () => {
		const t = explorer().targetForPath("Sources/drive/My Drive/Trips/2026/Rome.md")!;
		expect(remoteCacheRoot(DATA, t.source, t.kind)).toBe("/data/tephra/remote/trips-2026");
	});
});
