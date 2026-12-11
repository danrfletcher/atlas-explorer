import { afterEach, describe, expect, it, vi } from "vitest";
import { Platform } from "obsidian";
import { makeSectionHarness, SectionHarness } from "../explorer-header-fixtures";
import { sourceRowEl } from "../sources-explorer-fixture";
import type { TephraCallResult, TephraSource } from "../../src/tephra-client";

// Atlas-28 (G5, G7, G8, F3, E5): the filter's source matching, the filter session's transient folds, the selection
// scoping and the source-row guards, on the real `AtlasExplorerView.render()` over the section harness. The stand-in
// plugin keeps the fold state in memory with a write spy, and the stand-in Tephra connection answers `unit.list`, so
// `resolveRef` and `matchesFilter` are the shipped code. Table-driven where the rule is a table.

const VAULT = "Meadow";
const entry = (name: string) => ({ id: name, name, rel_path: name, kind: "markdown" as const, size: 1, mtime: 1 });
const listing = (...names: string[]) => ({ source: "x", folder: "", recursive: false, offline: false, needs_rescan: false, entries: names.map(entry) });

interface Rig {
	h: SectionHarness;
	/** Fold keys that are folded; every source starts unfolded unless a test passes `folded`. */
	folded: Set<string>;
	writes: Array<[string, boolean]>;
	saves: ReturnType<typeof vi.fn>;
}

interface Sources {
	[name: string]: { status?: "online" | "missing"; files: string[] };
}

let rig: Rig | null = null;
afterEach(() => {
	rig?.h.teardown();
	rig = null;
	Platform.isMobile = false;
	vi.restoreAllMocks();
});

async function makeRig(sources: Sources, opts: { folded?: string[]; vaultNames?: string[]; tephra?: boolean } = {}): Promise<Rig> {
	const h = makeSectionHarness({ bucketRows: 3, inboxRows: (opts.vaultNames ?? ["Alpha note", "Beta note"]).length });
	// the harness stubs `matchesFilter` as always-true; drop the stub so the shipped matcher runs
	delete (h.explorer as unknown as { matchesFilter?: unknown }).matchesFilter;
	(opts.vaultNames ?? ["Alpha note", "Beta note"]).forEach((label, i) => h.state.labels.set(h.state.units[i].path, label));
	const plugin = (h.explorer as unknown as { plugin: Record<string, unknown> }).plugin;
	plugin.settings = { tephraEnabled: opts.tephra ?? true };
	plugin.getVaultBasePath = () => "";
	(plugin.app as { vault: Record<string, unknown> }).vault.getName = () => VAULT;
	const folded = new Set(opts.folded ?? []);
	const writes: Array<[string, boolean]> = [];
	const saves = vi.fn();
	plugin.isInboxSourceExpanded = (key: string) => !folded.has(key);
	plugin.setInboxSourceExpanded = (key: string, expanded: boolean) => {
		writes.push([key, expanded]);
		if (expanded) folded.delete(key);
		else folded.add(key);
	};
	plugin.saveData = saves;
	plugin.flushSave = saves;
	plugin.persistDebounced = saves;
	const list: TephraSource[] = Object.entries(sources).map(([name, s]) => ({ name, path: `/${name}`, status: s.status ?? "online" }));
	plugin.tephraConnection = {
		getSnapshot: () => ({ state: "online", checked: true, sources: list }),
		call: async (_method: string, params: unknown): Promise<TephraCallResult> => {
			const src = sources[(params as { source: string }).source];
			if (!src) return { ok: false, error: { kind: "rpc", message: "no such source" } } as unknown as TephraCallResult;
			return { ok: true, result: listing(...src.files) } as unknown as TephraCallResult;
		},
	};
	const vm = plugin.viewsManager as { getInboxUnits: (units: unknown[]) => unknown[] };
	const vaultUnits = h.state.units;
	vm.getInboxUnits = (units) => (units === vaultUnits ? vaultUnits : units);
	await h.render();
	rig = { h, folded, writes, saves };
	return rig;
}

const view = (r: Rig) =>
	r.h.explorer as unknown as {
		filterText: string;
		selectedInboxRefKeys: Set<string>;
		sourceSelectOrders: Map<string, string[]>;
		selectionAnchor: string | null;
		dragPayload: unknown;
		filterFoldOverrides: Map<string, boolean>;
		buildInboxDragPayload: (ref: { kind: "file"; path: string }) => { refs: Array<{ path: string }> };
		awaitRenderSettled: () => Promise<void>;
	};
const settle = (r: Rig) => view(r).awaitRenderSettled();
/** The section harness stubs the toolbar, so the filter box is not there: set the query the way its input handler
 * does and render (the box itself, Escape included, is exercised in explorer-source-sections-fixture.test.ts). */
const type = async (r: Rig, text: string) => {
	view(r).filterText = text;
	await r.h.render();
	await settle(r);
};
/** Every root source row now drawn: [vault shown as VAULT or the source name, aria-expanded, badge]. */
const roots = (r: Rig) =>
	[...r.h.panel().querySelectorAll<HTMLElement>(".atlas-row-inbox-source")].map((el) => [el.querySelector(".atlas-row-text")?.textContent, el.getAttribute("aria-expanded"), el.querySelector(".atlas-count-badge")?.textContent]);
/** The unit rows drawn, by text. */
const unitRows = (r: Rig) => [...r.h.panel().querySelectorAll(".atlas-inbox-spacer .atlas-row-unit .atlas-row-text")].map((el) => el.textContent);
const row = (r: Rig, path: string) => r.h.panel().querySelector<HTMLElement>(`[data-select-key="file:${path}"]`)!;
const click = (el: HTMLElement, init: MouseEventInit) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
const selected = (r: Rig) => [...view(r).selectedInboxRefKeys].sort();

const SOURCES: Sources = {
	tephra: { files: ["README.md", "Cargo.toml", "guide.md"] },
	whoop: { files: ["Leg Day.md", "Plan.md"] },
	empty: { files: [] },
};

describe("filter matching: source display name vs child text", () => {
	// [query, roots expected as [name, expanded, badge], unit rows expected]
	const table: Array<[string, string, Array<[string, string, string]>, string[]]> = [
		["a source name shows that source with every item", "whoop", [["whoop", "true", "2"]], ["Sources/whoop/Leg Day.md", "Sources/whoop/Plan.md"]],
		["case-insensitive on the source name", "WHOOP", [["whoop", "true", "2"]], ["Sources/whoop/Leg Day.md", "Sources/whoop/Plan.md"]],
		["a child's text shows only the sources holding it, with their matching rows and counts", "readme", [["tephra", "true", "1"]], ["Sources/tephra/README.md"]],
		["a text in both the vault and a source", "note", [[VAULT, "true", "2"]], ["Alpha note", "Beta note"]],
		["the vault's display name, not the internal `notes` key", "meadow", [[VAULT, "true", "2"]], ["Alpha note", "Beta note"]],
		["the internal key matches nothing the user sees", "notes", [], []],
		["no match anywhere lists no source", "zzz", [], []],
		["an empty source matches by its name only: row kept, 0 rows, badge 0", "empty", [["empty", "true", "0"]], []],
	];
	it.each(table)("%s", async (_name, query, expectedRoots, expectedRows) => {
		const r = await makeRig(SOURCES, { folded: ["notes", "tephra", "whoop", "empty"] }); // all folded to start
		await type(r, query);
		expect(roots(r)).toEqual(expectedRoots);
		expect(unitRows(r).sort()).toEqual([...expectedRows].sort());
	});

	it("a whitespace-only query is no filter: the persisted folds apply and no override is made", async () => {
		const r = await makeRig(SOURCES, { folded: ["tephra"] });
		await type(r, "   ");
		expect(roots(r).map((root) => [root[0], root[1]])).toEqual([["empty", "true"], [VAULT, "true"], ["tephra", "false"], ["whoop", "true"]]);
		expect(view(r).filterFoldOverrides.size).toBe(0);
	});

	it("a (missing) source named by the query keeps its row with 0 rows and the mark", async () => {
		const r = await makeRig({ ...SOURCES, gone: { status: "missing", files: ["x.md"] } });
		await type(r, "gone");
		const el = sourceRowEl(r.h, "gone")!;
		expect(el.textContent).toContain("(missing)");
		expect(el.querySelector(".atlas-count-badge")?.textContent).toBe("0");
	});
});

describe("transient filter fold lifecycle (E5)", () => {
	it("a click folds for the session only; a re-render keeps it; a new query resets it; clearing restores the persisted folds; zero writes throughout", async () => {
		const r = await makeRig(SOURCES, { folded: ["tephra"] }); // persisted: tephra folded, the rest unfolded
		await type(r, "e"); // matches in several sources
		const state = (name: string | null) => sourceRowEl(r.h, name)!.getAttribute("aria-expanded");
		expect(state("tephra")).toBe("true"); // auto-expanded over its persisted fold
		sourceRowEl(r.h, "tephra")!.click();
		await settle(r);
		expect(state("tephra")).toBe("false");
		await r.h.render(); // a re-render of any cause
		expect(state("tephra")).toBe("false");
		sourceRowEl(r.h, "whoop")!.click();
		await settle(r);
		sourceRowEl(r.h, "whoop")!.click();
		await settle(r);
		expect(state("whoop")).toBe("true");

		await type(r, "ea"); // another query: fresh auto-expansion
		expect(state("tephra")).toBe("true");

		sourceRowEl(r.h, "tephra")!.click();
		await settle(r);
		await type(r, ""); // cleared: persisted state exactly
		expect(roots(r).map((root) => [root[0], root[1]])).toEqual([["empty", "true"], [VAULT, "true"], ["tephra", "false"], ["whoop", "true"]]);
		expect(r.writes).toEqual([]);
		expect([...r.folded]).toEqual(["tephra"]);
		expect(r.saves).not.toHaveBeenCalled();
		expect(view(r).filterFoldOverrides.size).toBe(0);
	});

	it("the unfiltered click still toggles and persists the source's fold", async () => {
		const r = await makeRig(SOURCES);
		sourceRowEl(r.h, "whoop")!.click();
		await settle(r);
		expect(r.writes).toEqual([["whoop", false]]);
		expect(r.folded.has("whoop")).toBe(true);
	});
});

describe("selection scoping (G8)", () => {
	it("fold removes only that source's keys and clears an anchor inside it; the payload never holds a hidden row", async () => {
		const r = await makeRig(SOURCES);
		click(row(r, "Sources/tephra/README.md"), { ctrlKey: true });
		await settle(r);
		click(row(r, "Sources/whoop/Plan.md"), { ctrlKey: true });
		await settle(r);
		expect(selected(r)).toEqual(["file:Sources/tephra/README.md", "file:Sources/whoop/Plan.md"]);
		expect(view(r).selectionAnchor).toBe("file:Sources/whoop/Plan.md");
		sourceRowEl(r.h, "whoop")!.click();
		await settle(r);
		expect(selected(r)).toEqual(["file:Sources/tephra/README.md"]);
		expect(view(r).selectionAnchor).toBeNull();
		expect(view(r).buildInboxDragPayload({ kind: "file", path: "Sources/tephra/README.md" }).refs.map((ref) => ref.path)).toEqual(["Sources/tephra/README.md"]);
	});

	it("a fold elsewhere leaves the anchor alone", async () => {
		const r = await makeRig(SOURCES);
		click(row(r, "Sources/tephra/README.md"), { ctrlKey: true });
		await settle(r);
		sourceRowEl(r.h, "whoop")!.click();
		await settle(r);
		expect(view(r).selectionAnchor).toBe("file:Sources/tephra/README.md");
		expect(selected(r)).toEqual(["file:Sources/tephra/README.md"]);
	});

	it("shift-click: within a source selects the contiguous range; into another source starts a fresh single selection", async () => {
		const r = await makeRig(SOURCES);
		// tephra rows in the drawn order: Cargo.toml, guide.md, README.md
		const order = view(r).sourceSelectOrders.get("source:tephra")!;
		expect(order).toHaveLength(3);
		click(row(r, order[0].replace(/^file:/, "")), { ctrlKey: true });
		await settle(r);
		click(row(r, order[2].replace(/^file:/, "")), { shiftKey: true });
		await settle(r);
		expect(selected(r)).toEqual([...order].sort());
		const other = view(r).sourceSelectOrders.get("source:whoop")![1];
		click(row(r, other.replace(/^file:/, "")), { shiftKey: true });
		await settle(r);
		expect(selected(r)).toEqual([other]);
		expect(view(r).selectionAnchor).toBe(other);
	});
});

describe("source rows are never draggable, selectable or placeable (G5, F3)", () => {
	it("draggable=false, no select key, no source key in the selection or the select orders, dragstart is inert", async () => {
		const r = await makeRig(SOURCES);
		const place = vi.fn();
		((r.h.explorer as unknown as { plugin: { viewsManager: Record<string, unknown> } }).plugin.viewsManager).placeUnit = place;
		const sourceRows = [...r.h.panel().querySelectorAll<HTMLElement>(".atlas-row-inbox-source")];
		expect(sourceRows).toHaveLength(4);
		click(row(r, "Sources/tephra/README.md"), { ctrlKey: true });
		await settle(r);
		for (const el of sourceRows) {
			expect(el.getAttribute("draggable")).toBe("false");
			expect(el.hasAttribute("data-select-key")).toBe(false);
			el.dispatchEvent(new Event("dragstart", { bubbles: true }));
			expect(view(r).dragPayload).toBeNull();
		}
		for (const init of [{ ctrlKey: true }, { shiftKey: true }, {}]) {
			click(sourceRowEl(r.h, "whoop")!, init);
			await settle(r);
		}
		expect(selected(r).every((key) => key.startsWith("file:"))).toBe(true);
		for (const keys of view(r).sourceSelectOrders.values()) expect(keys.every((key) => key.startsWith("file:"))).toBe(true);
		expect(place).not.toHaveBeenCalled();
	});
});

describe("Tephra off and mobile: the flat vault Inbox", () => {
	it.each([
		["tephraEnabled false", () => undefined, false],
		["Platform.isMobile", () => (Platform.isMobile = true), true],
	])("%s: filter, selection and fold state behave as before, with no source rows", async (_name, setup, tephra) => {
		setup();
		const r = await makeRig(SOURCES, { tephra: tephra ? true : false });
		expect(r.h.panel().querySelectorAll(".atlas-row-inbox-source")).toHaveLength(0);
		await type(r, "alpha");
		expect(unitRows(r)).toEqual(["Alpha note"]);
		await type(r, "");
		const first = r.h.state.units[0].path;
		click(row(r, first), { ctrlKey: true });
		await settle(r);
		expect(selected(r)).toEqual([`file:${first}`]);
		expect(view(r).filterFoldOverrides.size).toBe(0);
		expect(r.writes).toEqual([]);
	});
});
