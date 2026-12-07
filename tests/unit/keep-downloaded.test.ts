import { describe, expect, it, vi } from "vitest";
import { Menu } from "obsidian";
import { KeepDownloaded, formatBytes, pinConfirmText } from "../../src/remote-keep";
import { addKeepDownloadedItem } from "../../src/remote-menu";
import { offersKeepDownloaded } from "../../src/remote-badges";
import { parseRemoteEntry, type RemoteEntry } from "../../src/remote-model";
import { setSourceCache } from "../../src/remote-client";
import { answerOf, fixture, recordingCaller } from "../remote-fixtures";

function keep(answers: Parameters<typeof recordingCaller>[0], agree = true) {
	const caller = recordingCaller(answers);
	const asked: string[] = [];
	const notices: string[] = [];
	const changed = vi.fn();
	const unfetchable: string[] = [];
	const controller = new KeepDownloaded({
		caller,
		confirm: async (message) => (asked.push(message), agree),
		notify: (m) => void notices.push(m),
		onChanged: changed,
		markUnfetchable: (id) => void unfetchable.push(id),
	});
	return { controller, caller, asked, notices, changed, unfetchable };
}
const folder = { id: "@gdrive:Trip Plans/", name: "Trip Plans", kind: "drive" as const, pinned: false };

describe("pin and unpin", () => {
	it("Keep downloaded off → unit.pin, and the rows redraw", async () => {
		const t = keep({ "unit.pin": answerOf("unit-pin") });
		await t.controller.toggle({ ...folder, id: "@github-atlas:docs/", kind: "github" });
		expect(t.caller.calls).toEqual([{ method: "unit.pin", params: { unit: "@github-atlas:docs/" } }]);
		expect(t.changed).toHaveBeenCalledTimes(1);
		expect(t.asked).toEqual([]);
	});
	it("Keep downloaded on → unit.unpin", async () => {
		const t = keep({ "unit.unpin": answerOf("unit-unpin") });
		await t.controller.toggle({ ...folder, pinned: true });
		expect(t.caller.calls.map((c) => c.method)).toEqual(["unit.unpin"]);
		expect(t.changed).toHaveBeenCalledTimes(1);
	});
	it("a file kept by its folder says so and changes nothing", async () => {
		const t = keep({ "unit.unpin": { ok: true, result: { kind: "file", status: "not_pinned", unit: "@gdrive:Trip Plans/a.md", covered_by: "@gdrive:Trip Plans/" } } });
		await t.controller.toggle({ ...folder, id: "@gdrive:Trip Plans/a.md", name: "a.md", pinned: true });
		expect(t.notices[0]).toContain("kept downloaded by its folder");
		expect(t.changed).not.toHaveBeenCalled();
	});
	it("two clicks at once send one request", async () => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const t = keep({ "unit.pin": async () => (await gate, answerOf("unit-pin")) });
		const a = t.controller.toggle(folder);
		const b = t.controller.toggle(folder);
		release();
		await Promise.all([a, b]);
		expect(t.caller.calls).toHaveLength(1);
	});
});

describe("needs_confirm", () => {
	it("shows the file count and total size, and pins again with confirm: true only after Dan agrees", async () => {
		let n = 0;
		const t = keep({ "unit.pin": () => (n++ === 0 ? answerOf("unit-pin-needs-confirm") : answerOf("unit-pin")) });
		await t.controller.toggle(folder);
		expect(t.asked).toHaveLength(1);
		expect(t.asked[0]).toContain("40 files");
		expect(t.asked[0]).toContain("3 GB");
		expect(t.asked[0]).toContain("10 GB");
		expect(t.asked[0]).toContain("2 gsheet");
		expect(t.caller.calls.map((c) => c.params)).toEqual([{ unit: "@gdrive:Trip Plans/" }, { unit: "@gdrive:Trip Plans/", confirm: true }]);
		expect(t.changed).toHaveBeenCalledTimes(1);
	});
	it("declining sends nothing more and changes nothing", async () => {
		const t = keep({ "unit.pin": answerOf("unit-pin-needs-confirm") }, false);
		await t.controller.toggle(folder);
		expect(t.caller.calls).toHaveLength(1);
		expect(t.changed).not.toHaveBeenCalled();
	});
	it("the first pin never carries confirm", async () => {
		const t = keep({ "unit.pin": answerOf("unit-pin-needs-confirm") }, false);
		await t.controller.toggle(folder);
		expect(t.caller.calls[0].params).not.toHaveProperty("confirm");
	});
	it("a refusal of the confirmed pin rolls back with Tephra's reason", async () => {
		let n = 0;
		const t = keep({ "unit.pin": () => (n++ === 0 ? answerOf("unit-pin-needs-confirm") : { ok: false, error: { kind: "rpc", message: "Tephra error: no", code: -32011, data: { reason: "not_found" } } }) });
		await t.controller.toggle(folder);
		expect(t.notices[0]).toContain("Couldn't keep Trip Plans downloaded");
		expect(t.changed).not.toHaveBeenCalled();
	});
	it("text for one file, and sizes", () => {
		expect(pinConfirmText("a", { status: "needs_confirm", files: 1, totalBytes: 1500, capBytes: 5000, skipped: {}, warning: null } as never)).toContain("1 file,");
		expect([formatBytes(0), formatBytes(29), formatBytes(1500), formatBytes(3_000_000_000)]).toEqual(["0 B", "29 B", "1.5 KB", "3 GB"]);
	});
});

describe("warning and rejection", () => {
	it("a warning (pins past the cache limit) is shown, and the pin still counts", async () => {
		const t = keep({ "unit.pin": { ok: true, result: { ...fixture("unit-pin").response.result, warning: "pinned files take 12 GB of a 10 GB limit" } } });
		await t.controller.toggle(folder);
		expect(t.notices).toEqual(["pinned files take 12 GB of a 10 GB limit"]);
		expect(t.changed).toHaveBeenCalledTimes(1);
	});
	it("a rejection shows Tephra's reason and redraws nothing (no state Tephra rejected)", async () => {
		const t = keep({ "unit.pin": { ok: false, error: { kind: "rpc", message: "Tephra error: x", code: -32011, data: { reason: "not_fetchable", kind: "gdoc", url: "https://docs.google.com/document/d/d1/edit" } } } });
		await t.controller.toggle(folder);
		expect(t.notices[0]).toContain("Couldn't keep Trip Plans downloaded");
		expect(t.changed).not.toHaveBeenCalled();
		expect(t.unfetchable).toEqual(["@gdrive:Trip Plans/"]);
	});
	it("Tephra unreachable says so", async () => {
		const t = keep({ "unit.pin": { ok: false, error: { kind: "network", message: "Tephra is unreachable" } } });
		await t.controller.toggle(folder);
		expect(t.notices[0]).toBe("Couldn't keep Trip Plans downloaded: Tephra is unreachable");
	});
});

describe("which rows offer Keep downloaded", () => {
	const entry = (name: string): RemoteEntry => parseRemoteEntry("s", fixture(name).entry)!;
	it("files in any state but missing, and folders", () => {
		for (const n of ["remote", "downloading", "cached", "pinned", "pending-upload", "not-pushed", "needs-attention"]) expect(offersKeepDownloaded(entry(`unit-list-entry-${n}`), new Set()), n).toBe(true);
		expect(offersKeepDownloaded(entry("unit-list-entry-missing"), new Set())).toBe(false);
		expect(offersKeepDownloaded({ id: "@s:docs/", state: null, isFolder: true }, new Set())).toBe(true);
	});
	it("a not_fetchable row (a Google Doc) has none", () => {
		const e = entry("unit-list-entry-remote");
		expect(offersKeepDownloaded(e, new Set([e.id]))).toBe(false);
	});
	function menuTitles(e: RemoteEntry, online = true, unfetchable = new Set<string>()) {
		const menu = new Menu();
		const keepCtl = new KeepDownloaded({ caller: recordingCaller({}), confirm: async () => true, notify: () => {}, onChanged: () => {}, markUnfetchable: () => {} });
		const added = addKeepDownloadedItem(menu, { source: "s", kind: "github", entry: e, online, unfetchable, keep: keepCtl });
		return { added, items: (menu as any).items as Array<{ title: string; checked: boolean; disabled: boolean }> };
	}
	it("the menu item is checkmarked when unit.list says pinned: true", () => {
		const pinned = menuTitles(entry("unit-list-entry-pinned"));
		expect(pinned.added).toBe(true);
		expect(pinned.items[0]).toMatchObject({ title: "Keep downloaded", checked: true, disabled: false });
		expect(menuTitles(entry("unit-list-entry-remote")).items[0]).toMatchObject({ checked: false });
	});
	it("offline it is disabled, not hidden", () => {
		expect(menuTitles(entry("unit-list-entry-remote"), false).items[0]).toMatchObject({ disabled: true });
	});
	it("no item at all for a not_fetchable row", () => {
		const e = entry("unit-list-entry-remote");
		const r = menuTitles(e, true, new Set([e.id]));
		expect(r.added).toBe(false);
		expect(r.items).toHaveLength(0);
	});
});

describe("Cache downloaded files: source.set_cache", () => {
	it("sends {name, cache} and reads the acknowledged state", async () => {
		const caller = recordingCaller({ "source.set_cache": answerOf("source-set-cache") });
		const answer = await setSourceCache(caller, "github-atlas", false);
		expect(caller.calls).toEqual([{ method: "source.set_cache", params: { name: "github-atlas", cache: false } }]);
		expect(answer).toMatchObject({ ok: true, cache: fixture("source-set-cache").response.result.cache });
	});
	it("a refusal is returned with its reason, not an acknowledged state", async () => {
		const caller = recordingCaller({ "source.set_cache": { ok: false, error: { kind: "rpc", message: "Tephra error: x", code: -32011, data: { reason: "not_remote" } } } });
		expect(await setSourceCache(caller, "notes", true)).toMatchObject({ ok: false, reason: "not_remote" });
	});
});
