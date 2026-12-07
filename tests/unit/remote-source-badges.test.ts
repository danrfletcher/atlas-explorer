import { describe, expect, it } from "vitest";
import { authCommandFor, remoteHeaderBadges, remoteRowLabel, remoteStatusLine } from "../../src/remote-badges";
import { parseRemoteEntry, parseRemoteSourceRow, type RemoteFileState, type RemoteSourceInfo } from "../../src/remote-model";
import { fixture } from "../remote-fixtures";

const github = (over: Record<string, unknown> = {}): RemoteSourceInfo => parseRemoteSourceRow({ ...fixture("source-list-row-github-active").row, ...over })!;
const drive = (over: Record<string, unknown> = {}): RemoteSourceInfo => parseRemoteSourceRow({ ...fixture("source-list-row-drive-active").row, ...over })!;

describe("source rows from source.list", () => {
	it("a vault row and a local source row are not remote", () => {
		expect(parseRemoteSourceRow({ name: "notes", path: "/Users/dan/vault", status: "online" })).toBeNull();
		expect(parseRemoteSourceRow({ name: "tephra", path: "/Users/dan/tephra", status: "online", kind: "local" })).toBeNull();
	});
	it("a GitHub and a Drive row carry their kind, counts and the cache flag", () => {
		expect(github({ not_pushed: 2, behind: 3 })).toMatchObject({ kind: "github", repo: "danrfletcher/atlas", notPushed: 2, behind: 3, cache: true });
		expect(drive()).toMatchObject({ kind: "drive", cache: true });
	});
});

describe("header badges: not pushed, behind (GitHub), pending upload, need attention (Drive)", () => {
	it.each([
		[0, []],
		[1, ["1 change not pushed"]],
		[2, ["2 changes not pushed"]],
		[12, ["12 changes not pushed"]],
	])("not_pushed %i", (n, expected) => {
		expect(remoteHeaderBadges(github({ not_pushed: n }), true).map((b) => b.text)).toEqual(expected);
	});
	it.each([
		[0, []],
		[1, ["behind by 1"]],
		[4, ["behind by 4"]],
	])("behind %i", (n, expected) => {
		expect(remoteHeaderBadges(github({ behind: n }), true).map((b) => b.text)).toEqual(expected);
	});
	it.each([
		[0, []],
		[1, ["1 pending upload"]],
		[3, ["3 pending upload"]],
	])("pending_upload %i", (n, expected) => {
		expect(remoteHeaderBadges(drive({ pending_upload: n }), true).map((b) => b.text)).toEqual(expected);
	});
	it.each([
		[0, []],
		[1, ["1 needs attention"]],
		[2, ["2 need attention"]],
	])("needs_attention %i", (n, expected) => {
		expect(remoteHeaderBadges(drive({ needs_attention: n }), true).map((b) => b.text)).toEqual(expected);
	});
	it("a GitHub source never shows Drive's counts and the reverse", () => {
		expect(remoteHeaderBadges(github({ pending_upload: 2, needs_attention: 2 }), true)).toEqual([]);
		expect(remoteHeaderBadges(drive({ not_pushed: 2, behind: 2 }), true)).toEqual([]);
	});
	it.each([
		["github", () => github({ not_pushed: 5, behind: 5 })],
		["drive", () => drive({ pending_upload: 5, needs_attention: 5 })],
	])("%s: offline, no count shows (no stale number)", (_kind, make) => {
		expect(remoteHeaderBadges(make(), true).length).toBeGreaterThan(0);
		expect(remoteHeaderBadges(make(), false)).toEqual([]);
	});
	it("the fixture rows read as the spec says", () => {
		expect(remoteHeaderBadges(parseRemoteSourceRow(fixture("source-list-row-github-not-pushed").row)!, true).map((b) => b.text)).toEqual(["1 change not pushed"]);
		expect(remoteHeaderBadges(parseRemoteSourceRow(fixture("source-list-row-drive-pending-upload").row)!, true).map((b) => b.text)).toEqual(["1 pending upload"]);
		expect(remoteHeaderBadges(parseRemoteSourceRow(fixture("source-list-row-drive-needs-attention").row)!, true).map((b) => b.text)).toEqual(["1 needs attention"]);
	});
});

describe("the status line for each source status", () => {
	it("active shows nothing", () => {
		expect(remoteStatusLine(github(), true)).toBeNull();
	});
	it("indexing shows index_done/index_total", () => {
		expect(remoteStatusLine(parseRemoteSourceRow(fixture("source-list-row-drive-indexing").row)!, true)).toMatch(/^indexing \d+\/\d+$/);
	});
	it("syncing shows the retry time from status_reason when it has one", () => {
		expect(remoteStatusLine(github({ status: "syncing", status_reason: "rate limited; retry at 14:32 UTC" }), true)).toBe("syncing, retry at 14:32 UTC");
		expect(remoteStatusLine(github({ status: "syncing" }), true)).toBe("syncing");
	});
	it("offline", () => {
		expect(remoteStatusLine(parseRemoteSourceRow(fixture("source-list-row-github-offline").row)!, true)).toBe("offline");
	});
	it.each([
		["github", "tephractl auth github"],
		["drive", "tephractl auth google"],
	] as const)("auth_required on a %s source names the command", (kind, command) => {
		const info = kind === "github" ? github({ status: "auth_required" }) : drive({ status: "auth_required" });
		expect(authCommandFor(kind)).toBe(command);
		expect(remoteStatusLine(info, true)).toContain(`run ${command}`);
	});
	it("needs_attention carries Tephra's reason", () => {
		const info = parseRemoteSourceRow(fixture("source-list-row-github-needs-attention").row)!;
		expect(remoteStatusLine(info, true)).toMatch(/^needs attention/);
		if (info.statusReason) expect(remoteStatusLine(info, true)).toContain(info.statusReason);
	});
	it("with Tephra offline no status line shows: the header says (Tephra offline) itself", () => {
		expect(remoteStatusLine(github({ status: "auth_required" }), false)).toBeNull();
	});
});

describe("per-row state mapping, all eight states", () => {
	const states: Array<[RemoteFileState, string | null, boolean]> = [
		["remote", "not downloaded", false],
		["downloading", "downloading…", false],
		["cached", null, false],
		["pinned", "kept downloaded", false],
		["pending_upload", "pending upload", false],
		["not_pushed", "not pushed", false],
		["needs_attention", "needs attention", true],
		["missing", "missing", false],
	];
	it.each(states)("%s", (state, text, attention) => {
		const label = remoteRowLabel(state, "because");
		if (text === null) expect(label).toBeNull();
		else expect(label).toMatchObject({ text, attention });
	});
	it("a needs_attention row's tooltip is Tephra's reason", () => {
		const entry = parseRemoteEntry("gdrive", fixture("unit-list-entry-needs-attention").entry)!;
		expect(entry.state).toBe("needs_attention");
		expect(remoteRowLabel(entry.state, entry.reason)).toEqual({ text: "needs attention", tooltip: "changed on Drive", attention: true });
	});
	it("every state of the unit.list fixtures parses", () => {
		for (const name of ["remote", "downloading", "cached", "pinned", "pending-upload", "not-pushed", "needs-attention", "missing"]) {
			expect(parseRemoteEntry("s", fixture(`unit-list-entry-${name}`).entry), name).not.toBeNull();
		}
	});
});

describe("source kind × connection", () => {
	const rows: Array<[string, RemoteSourceInfo | null]> = [
		["vault", null],
		["local", null],
		["github", github({ not_pushed: 1 })],
		["drive", drive({ pending_upload: 1 })],
	];
	it.each(rows.flatMap(([kind, info]) => [[kind, info, true] as const, [kind, info, false] as const]))("%s, online=%s", (kind, info, online) => {
		const badges = info === null ? [] : remoteHeaderBadges(info, online);
		expect(badges.length).toBe(info !== null && online ? 1 : 0);
	});
});
