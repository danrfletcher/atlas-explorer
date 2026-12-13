import { afterEach, describe, expect, it, vi } from "vitest";
import { Notice } from "obsidian";
import { makeSourcesRig, rowsUnder, sourceRowEl, type SourcesRig } from "../sources-explorer-fixture";
import { unitRefKey, type UnitRef } from "../../src/types";
import { fixture } from "../remote-fixtures";

// PR-4: an undownloaded remote folder (or file) never rides a drag into a View, alone or in a multi-select. The
// real explorer, `TephraClient` and `TephraConnection` over the stand-in Tephra (part-3 fixtures as `source.list` /
// `unit.list`). Promoting such a folder is the right-click "Make its own source" (PR-3); there is no drag to a gap.

let rig: SourcesRig | null = null;
afterEach(async () => {
	vi.restoreAllMocks();
	await rig?.teardown();
	rig = null;
});

const entry = (name: string, over: Record<string, unknown> = {}) => ({ ...fixture(name).entry, ...over });

interface Peek {
	dragPayload: { kind: string; refs?: UnitRef[] } | null;
	selectedInboxRefKeys: Set<string>;
	inboxDragRowEl: HTMLElement | null;
}
const peek = (r: SourcesRig): Peek => r.h.explorer as unknown as Peek;

// GitHub: a folder (docs) and a file (README.md) in `github-atlas`; Drive: a folder (Plans) in `gdrive`.
const SOURCES = [fixture("source-list-row-github-active").row, fixture("source-list-row-drive-active").row];
const UNITS = {
	"github-atlas": [
		entry("unit-list-entry-remote", { id: "@github-atlas:README.md", name: "README.md", rel_path: "README.md", title: "README" }),
		entry("unit-list-entry-remote", { id: "@github-atlas:docs/", name: "docs", rel_path: "docs", kind: "folder", title: "docs" }),
	],
	gdrive: [entry("unit-list-entry-remote", { id: "@gdrive:Plans/", name: "Plans", rel_path: "Plans", kind: "folder", title: "Plans" })],
};

async function make(vaultPaths?: string[]) {
	rig = await makeSourcesRig({ sources: SOURCES as never, units: UNITS as never, vaultPaths, remoteServices: true });
	return rig;
}

const rowOf = (r: SourcesRig, source: string, text: string) => rowsUnder(r.h, source).find((el) => el.querySelector(".atlas-row-text")?.textContent?.startsWith(text))!;
const localRow = (r: SourcesRig) => r.h.panel().querySelector<HTMLElement>('.atlas-inbox [data-select-key="file:README.md"]')!;
const ctrlClick = (el: HTMLElement) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
const bucketRoot = (r: SourcesRig) => r.h.panel().querySelector<HTMLElement>(".atlas-bucket .atlas-meta-children-inner")!;
const placedPaths = (r: SourcesRig) => [...r.viewsManager.placedRefKeys()];

describe("an undownloaded remote row in the Inbox", () => {
	it("a folder and a file of a GitHub source and a folder of a Drive source are draggable=false", async () => {
		const r = await make();
		expect(rowOf(r, "github-atlas", "docs").getAttribute("draggable")).toBe("false");
		expect(rowOf(r, "github-atlas", "README").getAttribute("draggable")).toBe("false");
		expect(rowOf(r, "gdrive", "Plans").getAttribute("draggable")).toBe("false");
		expect(localRow(r).getAttribute("draggable")).toBe("true");
	});

	it("a drag started on the undownloaded folder's row starts nothing and places nothing in a View", async () => {
		const r = await make();
		const docs = rowOf(r, "github-atlas", "docs");
		// Even a drag that a browser would not start (a synthetic dragstart) must never carry the folder into a View.
		docs.dispatchEvent(new Event("dragstart", { bubbles: true }));
		expect(peek(r).dragPayload?.refs ?? []).toEqual([]);
		bucketRoot(r).dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
		await r.settle();
		expect(placedPaths(r)).toEqual([]);
	});
});

describe("a multi-select that mixes a local row with undownloaded remote rows", () => {
	it("drags only the local row: the undownloaded folders (GitHub and Drive) and the file are filtered out of the payload", async () => {
		const r = await make();
		ctrlClick(localRow(r));
		await r.settle();
		ctrlClick(rowOf(r, "github-atlas", "docs"));
		await r.settle();
		ctrlClick(rowOf(r, "gdrive", "Plans"));
		await r.settle();
		ctrlClick(rowOf(r, "github-atlas", "README"));
		await r.settle();
		expect(peek(r).selectedInboxRefKeys.size).toBe(4); // the selection itself is untouched

		localRow(r).dispatchEvent(new Event("dragstart", { bubbles: true }));
		expect(peek(r).dragPayload).toEqual({ kind: "inbox", refs: [{ kind: "file", path: "README.md" }] });
	});

	it("dropping it on the View places the local row and none of the undownloaded ones, with no remote call", async () => {
		const r = await make();
		ctrlClick(localRow(r));
		await r.settle();
		ctrlClick(rowOf(r, "github-atlas", "docs"));
		await r.settle();
		ctrlClick(rowOf(r, "gdrive", "Plans"));
		await r.settle();

		localRow(r).dispatchEvent(new Event("dragstart", { bubbles: true }));
		bucketRoot(r).dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
		bucketRoot(r).dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
		await r.settle();

		expect(placedPaths(r)).toEqual([unitRefKey({ kind: "file", path: "README.md" })]);
		expect(peek(r).dragPayload).toBeNull();
		expect(r.daemon.requests.filter((q) => /fetch|pin|set_cache|promote/.test(q.method))).toEqual([]);
	});

	it("a selection that is only undownloaded rows, dragged from one of them, places nothing", async () => {
		const r = await make();
		ctrlClick(rowOf(r, "github-atlas", "docs"));
		await r.settle();
		ctrlClick(rowOf(r, "gdrive", "Plans"));
		await r.settle();
		rowOf(r, "github-atlas", "docs").dispatchEvent(new Event("dragstart", { bubbles: true }));
		expect(peek(r).dragPayload).toEqual({ kind: "inbox", refs: [] });
		bucketRoot(r).dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
		await r.settle();
		expect(placedPaths(r)).toEqual([]);
	});
});

describe("an Inbox drag with nothing left to place", () => {
	const dragOver = (el: HTMLElement) => {
		const evt = new Event("dragover", { bubbles: true, cancelable: true });
		el.dispatchEvent(evt);
		return evt;
	};

	// A View holding a unit row, a meta-folder row, and a meta folder sorted A-Z with two children (its child rows are
	// the sorted list's rows), plus the Inbox area. Every one is a real drop zone: a local drag over each is accepted
	// (the control below).
	async function viewWithEveryTarget() {
		const r = await make(["README.md", "a.md", "b.md", "c.md"]);
		const vm = r.viewsManager;
		const viewId = vm.getActiveViewId();
		vm.placeUnit(viewId, { kind: "file", path: "README.md" }, null);
		const plain = vm.addMetaFolder(viewId, null, "Plain")!;
		const sorted = vm.addMetaFolder(viewId, null, "Ordered")!;
		vm.placeUnit(viewId, { kind: "file", path: "a.md" }, sorted.id);
		vm.placeUnit(viewId, { kind: "file", path: "b.md" }, sorted.id);
		vm.updateStatusGovernance(viewId, sorted.id, { sortMode: "alphabetical" });
		await r.settle();
		const bucketRow = (attr: string, value: string) => r.h.panel().querySelector<HTMLElement>(`.atlas-bucket [${attr}="${value}"]`)!;
		const targets: Array<[string, HTMLElement]> = [
			["View root", bucketRoot(r)],
			["View unit row", bucketRow("data-ref-key", "file:README.md")],
			["View meta-folder row", bucketRow("data-select-key", plain.id)],
			["sorted View list row", bucketRow("data-ref-key", "file:a.md")],
			// The Inbox's own list is a drop zone too (`inbox-area`): the same zero-ref refusal applies to it.
			["Inbox area", r.h.panel().querySelector<HTMLElement>(".atlas-inbox .atlas-node-list")!],
		];
		return { r, viewId, targets };
	}

	it("the View root, a unit row, a meta-folder row, a sorted list row and the Inbox area are all real, rendered drop targets", async () => {
		const { r, targets } = await viewWithEveryTarget();
		for (const [name, el] of targets) expect(el, name).not.toBeNull();
		// Control: a normal local drag is accepted by every one of them, so the refusals below are not vacuous.
		r.h.panel().querySelector<HTMLElement>('.atlas-inbox [data-select-key="file:c.md"]')!.dispatchEvent(new Event("dragstart", { bubbles: true }));
		expect(peek(r).dragPayload).toEqual({ kind: "inbox", refs: [{ kind: "file", path: "c.md" }] });
		for (const [name, el] of targets) expect(dragOver(el).defaultPrevented, name).toBe(true);
	});

	it("a selection that is only undownloaded rows neither highlights nor accepts a drop on any View target or the Inbox area", async () => {
		const { r, viewId, targets } = await viewWithEveryTarget();
		ctrlClick(rowOf(r, "github-atlas", "docs"));
		await r.settle();
		ctrlClick(rowOf(r, "gdrive", "Plans"));
		await r.settle();
		const place = vi.spyOn(r.viewsManager, "placeUnit");
		const move = vi.spyOn(r.viewsManager, "moveNode");
		const before = JSON.stringify(r.viewsManager.getView(viewId));
		Notice.reset();

		for (const [name, el] of targets) {
			rowOf(r, "github-atlas", "docs").dispatchEvent(new Event("dragstart", { bubbles: true }));
			expect(peek(r).dragPayload, name).toEqual({ kind: "inbox", refs: [] });

			expect(dragOver(el).defaultPrevented, name).toBe(false);
			expect(el.classList.contains("atlas-drop-target"), name).toBe(false);
			expect(r.h.panel().querySelector(".atlas-drop-indicator, .atlas-drop-target, .atlas-sorted-drop-outline"), name).toBeNull();

			el.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
			await r.settle();
			expect(place, name).not.toHaveBeenCalled();
			expect(move, name).not.toHaveBeenCalled();
			expect(Notice.instances.map((n) => n.message), name).toEqual([]);
			expect(JSON.stringify(r.viewsManager.getView(viewId)), name).toBe(before);
			rowOf(r, "github-atlas", "docs").dispatchEvent(new Event("dragend", { bubbles: true }));
		}
		expect(r.daemon.requests.filter((q) => /fetch|pin|set_cache|promote/.test(q.method))).toEqual([]);
	});

	it("a normal inbox drag still highlights the View root and is accepted", async () => {
		const r = await make();
		localRow(r).dispatchEvent(new Event("dragstart", { bubbles: true }));
		const evt = dragOver(bucketRoot(r));
		expect(evt.defaultPrevented).toBe(true);
		expect(bucketRoot(r).classList.contains("atlas-drop-target")).toBe(true);
	});

	it("an abandoned drag of such a selection leaves no payload behind after dragend", async () => {
		const r = await make();
		ctrlClick(rowOf(r, "github-atlas", "docs"));
		await r.settle();
		ctrlClick(rowOf(r, "gdrive", "Plans"));
		await r.settle();
		rowOf(r, "github-atlas", "docs").dispatchEvent(new Event("dragstart", { bubbles: true }));
		expect(peek(r).dragPayload).not.toBeNull();
		rowOf(r, "github-atlas", "docs").dispatchEvent(new Event("dragend", { bubbles: true }));
		expect(peek(r).dragPayload).toBeNull();
		expect(peek(r).inboxDragRowEl).toBeNull();
	});
});

describe("a downloaded remote folder", () => {
	it("drags as before: it is draggable, joins a multi-select payload and places in a View", async () => {
		const r = await make(["README.md", "Sources/github-atlas/docs/guide.md"]);
		const docs = rowOf(r, "github-atlas", "docs");
		expect(docs.getAttribute("draggable")).toBe("true");
		ctrlClick(localRow(r));
		await r.settle();
		ctrlClick(rowOf(r, "github-atlas", "docs"));
		await r.settle();
		ctrlClick(rowOf(r, "gdrive", "Plans")); // still not downloaded
		await r.settle();

		localRow(r).dispatchEvent(new Event("dragstart", { bubbles: true }));
		expect(peek(r).dragPayload?.refs).toEqual([
			{ kind: "file", path: "README.md" },
			{ kind: "folder", path: "Sources/github-atlas/docs" },
		]);
		bucketRoot(r).dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
		await r.settle();
		expect(placedPaths(r)).toEqual([unitRefKey({ kind: "file", path: "README.md" }), unitRefKey({ kind: "folder", path: "Sources/github-atlas/docs" })]);
		expect(peek(r).selectedInboxRefKeys.size).toBe(0);
	});

	it("a folder downloaded between the render and the drag is no longer filtered out", async () => {
		const r = await make();
		ctrlClick(localRow(r));
		await r.settle();
		ctrlClick(rowOf(r, "github-atlas", "docs"));
		await r.settle();
		// Tephra fetched it after the last render: the vault now has it, the Inbox has not redrawn yet.
		const app = r.app as unknown as { vault: { getAbstractFileByPath: (p: string) => unknown } };
		const original = app.vault.getAbstractFileByPath.bind(app.vault);
		vi.spyOn(app.vault, "getAbstractFileByPath").mockImplementation((p: string) => (p === "Sources/github-atlas/docs" ? ({ path: p } as never) : original(p)));
		localRow(r).dispatchEvent(new Event("dragstart", { bubbles: true }));
		expect(peek(r).dragPayload?.refs).toEqual([
			{ kind: "file", path: "README.md" },
			{ kind: "folder", path: "Sources/github-atlas/docs" },
		]);
	});
});

describe("nothing here sends a remote request, and no gap is drawn", () => {
	it("a drag never calls unit.fetch, unit.pin, source.set_cache or source.promote, and no .atlas-inbox-gap exists", async () => {
		const r = await make();
		ctrlClick(localRow(r));
		await r.settle();
		ctrlClick(rowOf(r, "github-atlas", "docs"));
		await r.settle();
		localRow(r).dispatchEvent(new Event("dragstart", { bubbles: true }));
		rowOf(r, "github-atlas", "docs").dispatchEvent(new Event("dragend", { bubbles: true }));
		expect(r.h.panel().querySelector(".atlas-inbox-gap")).toBeNull();
		expect(new Set(r.daemon.requests.map((q) => q.method))).toEqual(new Set(["source.list", "unit.list"]));
		expect(sourceRowEl(r.h, "github-atlas")).not.toBeNull();
	});
});
