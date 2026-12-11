import { afterEach, describe, expect, it, vi } from "vitest";
import { Platform } from "obsidian";
import { AtlasExplorerView } from "../../src/explorer-view";
import { makeSectionHarness, SectionHarness } from "../explorer-header-fixtures";
import { sectionEl, sectionTitles, sourceRowEl } from "../sources-explorer-fixture";
import type { TephraSource } from "../../src/tephra-client";
import type { TephraCallResult } from "../../src/tephra-client";

// PR-4 (G1, E5, E12), Atlas-28 (G2, G4, G8): the real `AtlasExplorerView.render()` with the Tephra toggle on and a
// stand-in connection. The harness stubs only the bucket rows, the toolbar and the unit lookups; the one Inbox section,
// its root source rows (the vault's among them), the single virtual window and the fold wiring are the shipped code.
// The stand-in plugin keeps the fold state as `AtlasPlugin` keeps `expandedInboxSources`, with every source unfolded
// to start with unless a test says otherwise.

const entry = (name: string, kind: "folder" | "markdown") => ({ id: name, name, rel_path: name, kind, size: 1, mtime: 1 });

interface Fake {
	sources: TephraSource[];
	listings: Record<string, unknown>;
	calls: Array<{ method: string; params: unknown }>;
	state: "online" | "offline";
}

const VAULT = "Vault";

/** `folded` lists the fold keys that start folded. Returns the fold state and the writes made to it. */
function plug(h: SectionHarness, fake: Fake, folded: string[] = []): { folded: Set<string>; writes: Array<[string, boolean]> } {
	const plugin = (h.explorer as unknown as { plugin: Record<string, unknown> }).plugin;
	plugin.settings = { tephraEnabled: true };
	plugin.getVaultBasePath = () => ""; // where a source sits (`sourceRootsOf`) is read for each source row's icon
	(plugin.app as { vault: Record<string, unknown> }).vault.getName = () => VAULT;
	const fold = { folded: new Set(folded), writes: [] as Array<[string, boolean]> };
	plugin.isInboxSourceExpanded = (key: string) => !fold.folded.has(key);
	plugin.setInboxSourceExpanded = (key: string, expanded: boolean) => {
		fold.writes.push([key, expanded]);
		if (expanded) fold.folded.delete(key);
		else fold.folded.add(key);
	};
	plugin.tephraConnection = {
		getSnapshot: () => ({ state: fake.state, checked: true, sources: fake.state === "online" ? fake.sources : [] }),
		call: async (method: string, params: unknown): Promise<TephraCallResult> => {
			fake.calls.push({ method, params });
			const name = (params as { source: string }).source;
			if (!(name in fake.listings)) return { ok: false, error: { kind: "rpc", message: "no such source" } } as unknown as TephraCallResult;
			return { ok: true, result: fake.listings[name] } as unknown as TephraCallResult;
		},
	};
	// The harness's `getInboxUnits` ignores its input and returns the vault's units. A real one filters what it is
	// given, so for the listed units (a different array) it hands them straight back.
	const vm = (plugin.viewsManager as { getInboxUnits: (units: unknown[]) => unknown[] });
	const vaultUnits = h.state.units;
	vm.getInboxUnits = (units) => (units === vaultUnits ? vaultUnits : units);
	return fold;
}

const listing = (...entries: ReturnType<typeof entry>[]) => ({ source: "x", folder: "", recursive: false, offline: false, needs_rescan: false, entries });
const titles = sectionTitles;
/** Every root source row of the Inbox, vault included, top to bottom. */
const rootNames = (h: SectionHarness) => [...h.panel().querySelectorAll(".atlas-row-inbox-source > .atlas-row-text")].map((el) => el.textContent);
/** A click re-renders with an unawaited `void this.render()`; let it finish before reading the DOM. */
const settle = async (h: SectionHarness) => {
	await (h.explorer as unknown as { awaitRenderSettled: () => Promise<void> }).awaitRenderSettled();
};
/** The unit rows drawn under one root row (`null`: the vault's), as their text. */
const rowsOf = (h: SectionHarness, name: string | null) => sectionEl(h, name).rows.map((el) => el.textContent ?? "");
const allRows = (h: SectionHarness) => [...h.panel().querySelectorAll(".atlas-inbox-spacer .atlas-row")].map((el) => el.textContent ?? "");

let h: SectionHarness | null = null;
afterEach(() => {
	vi.restoreAllMocks();
	h?.teardown();
	h = null;
	Platform.isMobile = false;
});

describe("Inbox root source rows (G1, Atlas-28 G2/G4)", () => {
	it("toggle on: one Inbox section whose root rows are the vault and the sources, A-Z, rows from unit.list", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 4 });
		const fake: Fake = {
			state: "online",
			calls: [],
			sources: [
				{ name: "tephra", path: "/t", status: "online" },
				{ name: "notes", path: "/vault", status: "online" },
				{ name: "alpha", path: "/a", status: "online" },
			],
			listings: { tephra: listing(entry("README.md", "markdown"), entry("crates", "folder")), alpha: listing() },
		};
		plug(h, fake);
		await h.render();

		expect(titles(h)).toEqual(["Inbox", "[alpha]", "[tephra]"]);
		expect(rootNames(h)).toEqual(["alpha", "tephra", VAULT]);
		expect(h.panel().querySelectorAll(".atlas-inbox")).toHaveLength(1);
		expect(h.panel().querySelector(".atlas-inbox-source")).toBeNull();
		expect(rowsOf(h, null)).toHaveLength(4);
		expect(rowsOf(h, "alpha")).toEqual([]);
		expect(rowsOf(h, "tephra").join("|")).toContain("README.md");
		expect(rowsOf(h, "tephra").join("|")).toContain("crates");
		// one `unit.list` per listed source, none for the vault ("notes")
		expect(fake.calls.map((c) => (c.params as { source: string }).source).sort()).toEqual(["alpha", "tephra"]);
		expect(fake.calls.every((c) => c.method === "unit.list")).toBe(true);
	});

	it("the Inbox header counts the root rows and keeps the This view/Global toggle; a source row has its own count and no toggle", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 2 });
		plug(h, { state: "online", calls: [], sources: [{ name: "tephra", path: "/t", status: "online" }], listings: { tephra: listing(entry("a.md", "markdown"), entry("b.md", "markdown")) } });
		await h.render();
		const header = h.inboxHeader();
		expect(header.querySelector(".atlas-inbox-mode-btn")).not.toBeNull();
		expect(header.querySelector(".atlas-count-badge")?.textContent).toBe("2"); // the vault and tephra
		const source = sourceRowEl(h, "tephra")!;
		expect(source.querySelector(".atlas-inbox-mode-btn")).toBeNull();
		expect(source.querySelector(".atlas-count-badge")?.textContent).toBe("2");
		expect(source.dataset.sourceKey).toBe("source:tephra");
	});

	it("clicking a source row folds it and a second click unfolds it; the others stay as they were and the state goes to the plugin store", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 2 });
		const fold = plug(h, { state: "online", calls: [], sources: [{ name: "tephra", path: "/t", status: "online" }], listings: { tephra: listing(entry("a.md", "markdown")) } });
		await h.render();
		expect(rowsOf(h, "tephra")).toHaveLength(1);
		sourceRowEl(h, "tephra")!.click();
		await settle(h);
		expect(fold.writes).toEqual([["tephra", false]]);
		expect(sourceRowEl(h, "tephra")!.getAttribute("aria-expanded")).toBe("false");
		expect(rowsOf(h, "tephra")).toEqual([]);
		expect(rowsOf(h, null)).toHaveLength(2);
		// a re-render (a change anywhere) keeps the fold
		await h.render();
		expect(rowsOf(h, "tephra")).toEqual([]);
		sourceRowEl(h, "tephra")!.click();
		await settle(h);
		expect(fold.writes).toEqual([["tephra", false], ["tephra", true]]);
		expect(rowsOf(h, "tephra")).toHaveLength(1);
	});

	it("E5: a source Tephra lists as missing keeps its row, says so, and has no rows and no unit.list call", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 1 });
		const fake: Fake = { state: "online", calls: [], sources: [{ name: "gone", path: "/gone", status: "missing" }], listings: { gone: listing(entry("old.md", "markdown")) } };
		plug(h, fake);
		await h.render();
		const source = sourceRowEl(h, "gone")!;
		expect(source.querySelector(".atlas-row-text")?.textContent).toBe("gone");
		expect(source.textContent).toContain("(missing)");
		expect(source.classList.contains("is-missing")).toBe(true);
		expect(rowsOf(h, "gone")).toEqual([]);
		expect(fake.calls).toEqual([]);
	});

	it("E5: a unit.list answer that says offline (folder gone since the last scan) is shown the same way", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 1 });
		plug(h, { state: "online", calls: [], sources: [{ name: "x", path: "/x", status: "online" }], listings: { x: { entries: [], offline: true } } });
		await h.render();
		expect(sourceRowEl(h, "x")!.textContent).toContain("(missing)");
		expect(rowsOf(h, "x")).toEqual([]);
	});

	it("Tephra not running and no source known yet: just the vault's root row, nothing marked missing", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 2 });
		plug(h, { state: "offline", calls: [], sources: [{ name: "tephra", path: "/t", status: "online" }], listings: {} });
		await h.render();
		expect(titles(h)).toEqual(["Inbox"]);
		expect(rootNames(h)).toEqual([VAULT]);
		expect(h.panel().textContent).not.toContain("(missing)");
	});

	it("a unit.list that fails gives the source an empty row, not an error or a missing mark", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 1 });
		plug(h, { state: "online", calls: [], sources: [{ name: "broken", path: "/b", status: "online" }], listings: {} });
		await h.render();
		expect(rowsOf(h, "broken")).toEqual([]);
		expect(sourceRowEl(h, "broken")!.textContent).not.toContain("(missing)");
	});

	it("the vault source name `notes` (any case) never gets a row of its own, and a source called `..` is ignored (E4)", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 1 });
		const fake: Fake = { state: "online", calls: [], sources: [{ name: "notes", path: "/v", status: "online" }, { name: "Notes", path: "/v2", status: "online" }, { name: "..", path: "/x", status: "online" }], listings: {} };
		plug(h, fake);
		await h.render();
		expect(titles(h)).toEqual(["Inbox"]);
		expect(rootNames(h)).toEqual([VAULT]);
		expect(fake.calls).toEqual([]);
	});

	it("mobile: Tephra is never asked, the Inbox is the plain one with no source rows (G1)", async () => {
		Platform.isMobile = true;
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 1 });
		const fake: Fake = { state: "online", calls: [], sources: [{ name: "tephra", path: "/t", status: "online" }], listings: { tephra: listing(entry("a.md", "markdown")) } };
		plug(h, fake);
		await h.render();
		expect(titles(h)).toEqual(["Inbox"]);
		expect(rootNames(h)).toEqual([]);
		expect(fake.calls).toEqual([]);
	});

	it("E12: the one list draws only its own window; a long source does not render all its rows", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 1 });
		const many = Array.from({ length: 500 }, (_, i) => entry(`f${String(i).padStart(3, "0")}.md`, "markdown"));
		plug(h, { state: "online", calls: [], sources: [{ name: "big", path: "/b", status: "online" }], listings: { big: listing(...many) } });
		await h.render();
		const drawn = allRows(h).length;
		expect(drawn).toBeGreaterThan(0);
		expect(drawn).toBeLessThan(100);
		expect(sourceRowEl(h, "big")!.querySelector(".atlas-count-badge")?.textContent).toBe("500");
	});

	it("a render keeps nothing between calls: a changed listing shows at the next render", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 1 });
		const fake: Fake = { state: "online", calls: [], sources: [{ name: "tephra", path: "/t", status: "online" }], listings: { tephra: listing(entry("a.md", "markdown")) } };
		plug(h, fake);
		await h.render();
		expect(sourceRowEl(h, "tephra")!.querySelector(".atlas-count-badge")?.textContent).toBe("1");
		fake.listings.tephra = listing(entry("a.md", "markdown"), entry("b.md", "markdown"));
		await h.render();
		expect(sourceRowEl(h, "tephra")!.querySelector(".atlas-count-badge")?.textContent).toBe("2");
		expect(fake.calls).toHaveLength(2);
	});

	it("with the toggle on but no sources the Inbox is the vault's one root row over the same units the toggle-off Inbox lists", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 5 });
		await h.render();
		const off = allRows(h);
		expect(rootNames(h)).toEqual([]);
		plug(h, { state: "online", calls: [], sources: [], listings: {} });
		await h.render();
		expect(rootNames(h)).toEqual([VAULT]);
		expect(h.inboxHeader().querySelector(".atlas-count-badge")?.textContent).toBe("1");
		expect(rowsOf(h, null)).toEqual(off);
	});

	it("F1/G16: with the toggle off Tephra is never called, even with a connection present", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 2 });
		const fake: Fake = { state: "online", calls: [], sources: [{ name: "tephra", path: "/t", status: "online" }], listings: { tephra: listing(entry("a.md", "markdown")) } };
		plug(h, fake);
		const plugin = (h.explorer as unknown as { plugin: { settings: { tephraEnabled: boolean }; tephraConnection: { getSnapshot: () => unknown } } }).plugin;
		plugin.settings.tephraEnabled = false;
		const snapshotSpy = vi.spyOn(plugin.tephraConnection, "getSnapshot");
		await h.render();
		expect(titles(h)).toEqual(["Inbox"]);
		expect(rootNames(h)).toEqual([]);
		expect(fake.calls).toEqual([]);
		expect(snapshotSpy).not.toHaveBeenCalled();
	});

	it("two sources with a README.md each: both rows show, with separate selection keys by full vault path", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 0 });
		plug(h, {
			state: "online",
			calls: [],
			sources: [{ name: "tephra", path: "/t", status: "online" }, { name: "docs", path: "/d", status: "online" }],
			listings: { tephra: listing(entry("README.md", "markdown")), docs: listing(entry("README.md", "markdown")) },
		});
		await h.render();
		const keys = [...h.panel().querySelectorAll<HTMLElement>(".atlas-inbox .atlas-row-unit")].map((el) => el.dataset.selectKey);
		expect(keys.sort()).toEqual(["file:Sources/docs/README.md", "file:Sources/tephra/README.md"]);
	});

	it("shift-click selects a range inside one source and never crosses into another", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 0 });
		plug(h, {
			state: "online",
			calls: [],
			sources: [{ name: "a", path: "/a", status: "online" }, { name: "b", path: "/b", status: "online" }],
			listings: {
				a: listing(entry("a1.md", "markdown"), entry("a2.md", "markdown"), entry("a3.md", "markdown")),
				b: listing(entry("b1.md", "markdown"), entry("b2.md", "markdown")),
			},
		});
		await h.render();
		const row = (path: string) => h.panel().querySelector<HTMLElement>(`[data-select-key="file:${path}"]`)!;
		const click = (el: HTMLElement, shiftKey = false) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey, ctrlKey: !shiftKey }));
		click(row("Sources/a/a1.md")); // ctrl-click sets the anchor
		await settle(h);
		click(row("Sources/a/a3.md"), true);
		await settle(h);
		const selected = () => [...h.panel().querySelectorAll<HTMLElement>(".atlas-row.is-selected")].map((el) => el.dataset.selectKey).sort();
		expect(selected()).toEqual(["file:Sources/a/a1.md", "file:Sources/a/a2.md", "file:Sources/a/a3.md"]);
		// a shift-click in the other source, anchor still in `a`: a range never crosses sources, so the selection
		// starts again from the clicked row alone (Atlas-28 G8), and that row is the new anchor
		click(row("Sources/b/b2.md"), true);
		await settle(h);
		expect(selected()).toEqual(["file:Sources/b/b2.md"]);
		click(row("Sources/b/b1.md"), true);
		await settle(h);
		expect(selected()).toEqual(["file:Sources/b/b1.md", "file:Sources/b/b2.md"]);
	});

	it("shift-click from a source's rows toward the vault's starts a fresh single selection on the clicked row", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 3 });
		plug(h, {
			state: "online",
			calls: [],
			sources: [{ name: "a", path: "/a", status: "online" }],
			listings: { a: listing(entry("a1.md", "markdown"), entry("a2.md", "markdown"), entry("a3.md", "markdown")) },
		});
		await h.render();
		const row = (path: string) => h.panel().querySelector<HTMLElement>(`[data-select-key="file:${path}"]`)!;
		const click = (el: HTMLElement, shiftKey = false) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey, ctrlKey: !shiftKey }));
		click(row("Sources/a/a2.md"));
		await settle(h);
		click(row("inbox/00001.md"), true);
		await settle(h);
		const selected = [...h.panel().querySelectorAll<HTMLElement>(".atlas-row.is-selected")].map((el) => el.dataset.selectKey).sort();
		expect(selected).toEqual(["file:inbox/00001.md"]);
	});

	describe("selection scoping and the source rows themselves (Atlas-28 G5, G8, F3)", () => {
		const twoSources = (): Fake => ({
			state: "online",
			calls: [],
			sources: [{ name: "a", path: "/a", status: "online" }, { name: "b", path: "/b", status: "online" }],
			listings: {
				a: listing(entry("a1.md", "markdown"), entry("a2.md", "markdown"), entry("a3.md", "markdown")),
				b: listing(entry("b1.md", "markdown"), entry("b2.md", "markdown")),
			},
		});
		const view = () => h!.explorer as unknown as {
			selectedInboxRefKeys: Set<string>;
			sourceSelectOrders: Map<string, string[]>;
			selectionAnchor: string | null;
			dragPayload: unknown;
			buildInboxDragPayload: (ref: { kind: "file"; path: string }) => { kind: string; refs: Array<{ path: string }> };
		};
		const row = (path: string) => h!.panel().querySelector<HTMLElement>(`[data-select-key="file:${path}"]`)!;
		const ctrl = (el: HTMLElement) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
		const selectedKeys = () => [...view().selectedInboxRefKeys].sort();

		it("folding a source takes its rows out of the selection and the drag payload, and leaves the other source's alone", async () => {
			h = makeSectionHarness({ bucketRows: 3, inboxRows: 0 });
			plug(h, twoSources());
			await h.render();
			ctrl(row("Sources/a/a1.md"));
			await settle(h);
			ctrl(row("Sources/b/b1.md"));
			await settle(h);
			ctrl(row("Sources/b/b2.md"));
			await settle(h);
			expect(selectedKeys()).toEqual(["file:Sources/a/a1.md", "file:Sources/b/b1.md", "file:Sources/b/b2.md"]);
			// one multi-source payload while both are unfolded
			expect(view().buildInboxDragPayload({ kind: "file", path: "Sources/a/a1.md" }).refs.map((r) => r.path).sort()).toEqual(["Sources/a/a1.md", "Sources/b/b1.md", "Sources/b/b2.md"]);

			sourceRowEl(h, "b")!.click();
			await settle(h);
			expect(selectedKeys()).toEqual(["file:Sources/a/a1.md"]);
			expect(h.panel().querySelector(".is-selected[data-select-key^='file:Sources/b/']")).toBeNull();
			// the payload built from what is left never holds a row of the folded source
			expect(view().buildInboxDragPayload({ kind: "file", path: "Sources/a/a1.md" }).refs.map((r) => r.path)).toEqual(["Sources/a/a1.md"]);
		});

		it("folding the source the anchor sits in clears the anchor, so the next shift-click starts fresh instead of ranging from a hidden row", async () => {
			h = makeSectionHarness({ bucketRows: 3, inboxRows: 0 });
			plug(h, twoSources());
			await h.render();
			ctrl(row("Sources/b/b1.md"));
			await settle(h);
			expect(view().selectionAnchor).toBe("file:Sources/b/b1.md");
			sourceRowEl(h, "b")!.click();
			await settle(h);
			expect(view().selectionAnchor).toBeNull();
			expect(selectedKeys()).toEqual([]);
			// unfolding does not bring the old selection back
			sourceRowEl(h, "b")!.click();
			await settle(h);
			expect(selectedKeys()).toEqual([]);
		});

		it("GP-S1: shift range in A, shift-click in B resets to that one row, folding B clears it", async () => {
			h = makeSectionHarness({ bucketRows: 3, inboxRows: 0 });
			plug(h, twoSources());
			await h.render();
			const click = (el: HTMLElement, shiftKey = false) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey, ctrlKey: !shiftKey }));
			click(row("Sources/a/a1.md"));
			await settle(h);
			click(row("Sources/a/a3.md"), true);
			await settle(h);
			expect(selectedKeys()).toEqual(["file:Sources/a/a1.md", "file:Sources/a/a2.md", "file:Sources/a/a3.md"]);
			click(row("Sources/b/b2.md"), true);
			await settle(h);
			expect(selectedKeys()).toEqual(["file:Sources/b/b2.md"]);
			sourceRowEl(h, "b")!.click();
			await settle(h);
			expect(selectedKeys()).toEqual([]);
			expect([...h.panel().querySelectorAll(".atlas-row.is-selected")]).toEqual([]);
		});

		it("F3: a source row is draggable=false, carries no select key, and no click on or across it selects it", async () => {
			h = makeSectionHarness({ bucketRows: 3, inboxRows: 0 });
			plug(h, twoSources());
			await h.render();
			const rowsOfSources = [...h.panel().querySelectorAll<HTMLElement>(".atlas-row-inbox-source")];
			expect(rowsOfSources).toHaveLength(3); // the vault's, a, b
			for (const source of rowsOfSources) {
				expect(source.getAttribute("draggable")).toBe("false");
				expect(source.dataset.selectKey).toBeUndefined();
				expect(source.hasAttribute("data-select-key")).toBe(false);
			}
			// ctrl-click, shift-click after an anchor in another source, and a plain click, all on source rows
			const fire = (el: HTMLElement, init: MouseEventInit) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
			ctrl(row("Sources/a/a1.md"));
			await settle(h);
			fire(sourceRowEl(h, "b")!, { ctrlKey: true });
			await settle(h);
			fire(sourceRowEl(h, "b")!, { shiftKey: true });
			await settle(h);
			fire(sourceRowEl(h, "a")!, {});
			await settle(h);
			expect(selectedKeys().every((key) => key.startsWith("file:"))).toBe(true);
			expect(selectedKeys().some((key) => key.includes("source"))).toBe(false);
			for (const orderKeys of view().sourceSelectOrders.values()) expect(orderKeys.every((key) => key.startsWith("file:"))).toBe(true);
			expect(view().sourceSelectOrders.has("source:a") || view().sourceSelectOrders.has("source:b")).toBe(true);
			expect([...view().sourceSelectOrders.keys()].every((key) => key.startsWith("source:"))).toBe(true);
		});

		it("F3: a dragstart on a source row starts no drag and places nothing", async () => {
			h = makeSectionHarness({ bucketRows: 3, inboxRows: 0 });
			plug(h, twoSources());
			await h.render();
			const plugin = (h.explorer as unknown as { plugin: { viewsManager: Record<string, unknown> } }).plugin;
			const place = vi.fn();
			plugin.viewsManager.placeUnit = place;
			for (const name of [null, "a", "b"] as const) {
				sourceRowEl(h, name)!.dispatchEvent(new Event("dragstart", { bubbles: true }));
				expect(view().dragPayload).toBeNull();
			}
			expect(place).not.toHaveBeenCalled();
		});
	});

	it("overlapping renders: a superseded render draws no Inbox and the later one wins", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 1 });
		const fake: Fake = { state: "online", calls: [], sources: [{ name: "slow", path: "/s", status: "online" }], listings: { slow: listing(entry("old.md", "markdown")) } };
		plug(h, fake);
		const plugin = (h.explorer as unknown as { plugin: { tephraConnection: { call: (m: string, p: unknown) => Promise<unknown> } } }).plugin;
		const realCall = plugin.tephraConnection.call;
		let release: () => void = () => {};
		const gate = new Promise<void>((resolve) => (release = resolve));
		let reachTephra: () => void = () => {};
		const firstCallMade = new Promise<void>((resolve) => (reachTephra = resolve));
		let first = true;
		plugin.tephraConnection.call = async (method, params) => {
			if (first) {
				first = false;
				const answer = await realCall(method, params); // the old listing
				reachTephra();
				await gate; // this render's unit.list is still in flight
				return answer;
			}
			return realCall(method, params);
		};
		const drawn = vi.spyOn(h.explorer as unknown as { renderInboxSection: () => Promise<void> }, "renderInboxSection");
		const firstRender = h.render();
		await firstCallMade;
		fake.listings.slow = listing(entry("new.md", "markdown"));
		await h.render(); // supersedes the first one, which is still waiting on Tephra
		release();
		await firstRender;
		// only the second render drew the Inbox; the superseded one never got that far
		expect(drawn).toHaveBeenCalledTimes(1);
		expect(h.panel().querySelectorAll(".atlas-inbox")).toHaveLength(1);
		expect(rowsOf(h, "slow").join("|")).toContain("new.md");
		expect(rowsOf(h, "slow").join("|")).not.toContain("old.md");
	});

	it("a source appearing in Tephra's list shows on the next render without a reload, keeping the scroll position", async () => {
		h = makeSectionHarness({ bucketRows: 60, inboxRows: 25 });
		const fake: Fake = { state: "online", calls: [], sources: [{ name: "tephra", path: "/t", status: "online" }], listings: { tephra: listing(entry("a.md", "markdown")), later: listing() } };
		plug(h, fake);
		await h.render();
		h.scrollTo(400);
		fake.sources.push({ name: "later", path: "/l", status: "online" });
		await h.render();
		expect(titles(h)).toEqual(["Inbox", "[later]", "[tephra]"]);
		expect(h.body().scrollTop).toBe(400);
	});

	it("a source's folder coming back (status missing to online) turns its rows on again by itself", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 0 });
		const fake: Fake = { state: "online", calls: [], sources: [{ name: "x", path: "/x", status: "missing" }], listings: { x: listing(entry("a.md", "markdown")) } };
		plug(h, fake);
		await h.render();
		expect(h.panel().textContent).toContain("(missing)");
		fake.sources[0].status = "online";
		await h.render();
		expect(h.panel().textContent).not.toContain("(missing)");
		expect(rowsOf(h, "x")).toHaveLength(1);
	});

	// E12. The spec's "a scroll frame stays under 16 ms" is checked as the work a frame does, not as wall-clock
	// time: a timer assertion under a loaded full-suite run measured 49 ms for the same code that takes well under
	// 1 ms alone, so it failed for reasons that had nothing to do with the code. A frame's cost here is the rows it
	// builds (each `renderInboxRow` call is one row of DOM), and that is what is bounded.
	// PR-12 (R4): these build 800 rows' worth of DOM several times, which takes ~1 s alone and over the default 5 s
	// under the full suite on a loaded machine. An explicit timeout, not a looser assertion: the bounds stay as they were.
	const SLOW_FRAME_TEST_MS = 30_000;
	const WINDOW_ROWS = Math.ceil(300 / 28) + 1 + 2 * 8; // the harness's 300 px body, 28 px rows, 8 rows of overscan each side

	/** Scrolls an N-item source end to end in 97 px frames; the rows each frame built, and the most rows ever drawn. */
	async function scrollSource(total: number) {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 0 });
		const many = Array.from({ length: total }, (_, i) => entry(`item-${String(i).padStart(4, "0")}.md`, "markdown"));
		plug(h, { state: "online", calls: [], sources: [{ name: "big", path: "/b", status: "online" }], listings: { big: listing(...many) } });
		const built = vi.spyOn(AtlasExplorerView.prototype as unknown as { renderInboxRow: (...args: unknown[]) => HTMLElement }, "renderInboxRow");
		await h.render();
		// The harness clamps a scroll to its first list's length, so write the position the way a browser would.
		const scrollBody = h.body() as HTMLElement & { _scrollTop?: number };
		const scrollTo = (top: number) => {
			scrollBody._scrollTop = top;
			scrollBody.dispatchEvent(new Event("scroll"));
		};
		const maxScroll = (total + 2) * 28 - 300; // the root rows (the vault's and the source's), then the units
		const perFrame: number[] = [];
		let mostDrawn = 0;
		for (let top = 0; top <= maxScroll; top += 97) {
			const before = built.mock.calls.length;
			scrollTo(top);
			perFrame.push(built.mock.calls.length - before);
			mostDrawn = Math.max(mostDrawn, allRows(h).length);
		}
		scrollTo(maxScroll);
		return { perFrame, mostDrawn, scrollTo, maxScroll };
	}

	it("E12: scrolling an 800-item source builds at most one window of rows per frame and never draws more than a window", async () => {
		const { perFrame, mostDrawn } = await scrollSource(800);
		expect(perFrame.length).toBeGreaterThan(50);
		expect(Math.max(...perFrame)).toBeLessThanOrEqual(WINDOW_ROWS);
		expect(mostDrawn).toBeLessThanOrEqual(WINDOW_ROWS);
		// the last rows are reached with no gap at the end
		expect(allRows(h!).join("|")).toContain("item-0799.md");
	}, SLOW_FRAME_TEST_MS);

	it("E12: a frame's work does not grow with the source - 800 items cost each frame what 80 do", async () => {
		const small = await scrollSource(80);
		h!.teardown();
		const large = await scrollSource(800);
		expect(Math.max(...large.perFrame)).toBeLessThanOrEqual(Math.max(...small.perFrame));
		expect(large.mostDrawn).toBeLessThanOrEqual(small.mostDrawn);
	}, SLOW_FRAME_TEST_MS);

	it("E12: a scroll that stays inside the drawn window builds no rows", async () => {
		const { perFrame, scrollTo } = await scrollSource(800);
		const built = vi.spyOn(AtlasExplorerView.prototype as unknown as { renderInboxRow: (...args: unknown[]) => HTMLElement }, "renderInboxRow");
		built.mockClear();
		scrollTo(2000);
		const afterJump = built.mock.calls.length;
		scrollTo(2001); // one pixel: the same rows are wanted
		expect(built.mock.calls.length).toBe(afterJump);
		expect(perFrame.some((n) => n === 0)).toBe(true);
	}, SLOW_FRAME_TEST_MS);
});

// PR-9 (G13/E1): Tephra isn't answering. The source rows stay, marked "(Tephra offline)", with the last list the
// connection kept in memory; nothing is marked missing and nothing is asked of Tephra.
describe("Inbox source rows while Tephra is offline (G13/E1)", () => {
	/** `plug`, plus the in-memory lists the real connection keeps (`rememberUnits` and friends). */
	function plugRemembering(harness: SectionHarness, fake: Fake, links: Record<string, string> = {}) {
		plug(harness, fake);
		const plugin = (harness.explorer as unknown as { plugin: Record<string, unknown> }).plugin;
		(plugin.settings as Record<string, unknown>).tephraLinks = links;
		const connection = plugin.tephraConnection as Record<string, unknown>;
		const units = new Map<string, unknown[]>();
		let last: TephraSource[] | null = null;
		const getSnapshot = connection.getSnapshot as () => { state: string; sources: TephraSource[] };
		connection.getSnapshot = () => {
			const snapshot = getSnapshot();
			if (snapshot.state === "online") last = snapshot.sources;
			return snapshot;
		};
		connection.rememberUnits = (name: string, list: unknown[]) => void units.set(name, list);
		connection.getRememberedUnits = (name: string) => units.get(name) ?? null;
		connection.getLastSources = () => last;
	}

	const sources: TephraSource[] = [
		{ name: "tephra", path: "/t", status: "online" },
		{ name: "whoop", path: "/w", status: "online" },
	];

	it("online then offline: each source keeps its row and its last units, marked '(Tephra offline)', no unit.list call", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 2 });
		const fake: Fake = { state: "online", calls: [], sources, listings: { tephra: listing(entry("README.md", "markdown")), whoop: listing(entry("sleep.csv", "markdown")) } };
		plugRemembering(h, fake);
		await h.render();
		expect(titles(h)).toEqual(["Inbox", "[tephra]", "[whoop]"]);
		expect(h.panel().textContent).not.toContain("(Tephra offline)");

		fake.state = "offline";
		fake.calls.length = 0;
		await h.render();
		expect(titles(h)).toEqual(["Inbox", "[tephra]", "[whoop]"]);
		expect(sectionEl(h, null).textContent).not.toContain("(Tephra offline)");
		expect(rowsOf(h, null)).toHaveLength(2);
		for (const name of ["tephra", "whoop"]) {
			const row = sourceRowEl(h, name)!;
			expect(row.textContent).toContain("(Tephra offline)");
			expect(row.textContent).not.toContain("(missing)");
			expect(row.classList.contains("is-tephra-offline")).toBe(true);
			expect(row.classList.contains("is-missing")).toBe(false);
		}
		expect(rowsOf(h, "tephra").join("|")).toContain("README.md");
		expect(rowsOf(h, "whoop").join("|")).toContain("sleep.csv");
		expect(fake.calls).toEqual([]);
	});

	it("coming back online clears the marker and fetches the lists again", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 1 });
		const fake: Fake = { state: "online", calls: [], sources, listings: { tephra: listing(entry("README.md", "markdown")), whoop: listing() } };
		plugRemembering(h, fake);
		await h.render();
		fake.state = "offline";
		await h.render();
		expect(h.panel().textContent).toContain("(Tephra offline)");
		fake.state = "online";
		fake.listings.tephra = listing(entry("NEW.md", "markdown"));
		await h.render();
		expect(h.panel().textContent).not.toContain("(Tephra offline)");
		expect(rowsOf(h, "tephra").join("|")).toContain("NEW.md");
		expect(rowsOf(h, "tephra").join("|")).not.toContain("README.md");
	});

	it("started with Tephra down: source rows come from the Sources/ links Atlas made earlier, row only", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 1 });
		plugRemembering(h, { state: "offline", calls: [], sources: [], listings: {} }, { whoop: "/vault/Sources/whoop", tephra: "/vault/Sources/tephra" });
		await h.render();
		expect(titles(h)).toEqual(["Inbox", "[tephra]", "[whoop]"]);
		for (const name of ["tephra", "whoop"]) {
			expect(sourceRowEl(h, name)!.textContent).toContain("(Tephra offline)");
			expect(rowsOf(h, name)).toEqual([]);
		}
	});

	it("offline is not missing: a source that was reported missing online reads '(Tephra offline)' once Tephra drops", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 1 });
		const fake: Fake = { state: "online", calls: [], sources: [{ name: "gone", path: "/g", status: "missing" }], listings: {} };
		plugRemembering(h, fake);
		await h.render();
		expect(h.panel().textContent).toContain("(missing)");
		fake.state = "offline";
		await h.render();
		expect(h.panel().textContent).toContain("(Tephra offline)");
		expect(h.panel().textContent).not.toContain("(missing)");
	});

	it("nothing about it is written to data.json: no save call, no settings change", async () => {
		h = makeSectionHarness({ bucketRows: 3, inboxRows: 1 });
		const fake: Fake = { state: "online", calls: [], sources, listings: { tephra: listing(entry("README.md", "markdown")), whoop: listing() } };
		plugRemembering(h, fake, { tephra: "/vault/Sources/tephra" });
		const plugin = (h.explorer as unknown as { plugin: { settings: unknown } }).plugin;
		const before = JSON.stringify(plugin.settings);
		await h.render();
		fake.state = "offline";
		await h.render();
		expect(JSON.stringify(plugin.settings)).toBe(before);
	});
});
