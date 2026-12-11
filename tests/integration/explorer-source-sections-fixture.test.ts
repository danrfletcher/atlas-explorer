import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, Platform, TFile, TFolder } from "obsidian";
import { AddFileSuggestModal } from "../../src/explorer-view";
import { unitRefKey, type ViewNode } from "../../src/types";
import { makeSourcesRig, rowByKey, sectionEl, sectionRows, sectionTitles, sourceRowEl, type SourcesRig } from "../sources-explorer-fixture";
import { sourcesVaultPaths } from "../sources-vault";

import { childrenOf } from "../../src/hierarchies";
// PR-4 (G1, E5): the real explorer over `tests/fixtures/sources-vault/` and a fake Tephra answering over HTTP
// (`tests/sources-explorer-fixture.ts` says what is real and what stands in). Everything a user does here goes
// through the shipped row, header, menu and drop handlers; what is asserted is the DOM and the stored state.

let rig: SourcesRig | null = null;
afterEach(async () => {
	vi.restoreAllMocks();
	vi.useRealTimers();
	await rig?.teardown();
	rig = null;
	Platform.isMobile = false;
});

const KEY = (path: string) => unitRefKey({ kind: "file", path });
const FOLDER_KEY = (path: string) => unitRefKey({ kind: "folder", path });

/** Right-click `row`; the items of the menu the row's own handler built. */
function menuOf(row: HTMLElement): Menu {
	let built: Menu | undefined;
	vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		built = this;
	});
	row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
	vi.restoreAllMocks();
	return built!;
}
const itemTitles = (menu: Menu) => menu.items.map((item) => item.title);
const click = (menu: Menu, title: string) => menu.items.find((item) => item.title === title)!.clickHandler!();

/** Drags `row` (its real dragstart) and drops it on `target` (the real drop zone's own listener). */
function dragTo(row: HTMLElement, target: HTMLElement): void {
	row.dispatchEvent(new Event("dragstart", { bubbles: true }));
	target.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
}
const bucketDrop = (r: SourcesRig) => r.h.panel().querySelector<HTMLElement>(".atlas-bucket .atlas-meta-children-inner")!;
const bucketRowTexts = (r: SourcesRig) => [...r.h.panel().querySelectorAll(".atlas-bucket .atlas-row-text")].map((el) => el.textContent);
const flatNodes = (nodes: ViewNode[]): ViewNode[] => nodes.flatMap((node) => [node, ...flatNodes(childrenOf(node) ?? [])]);

describe("GP1: the fixture vault's Inbox sections", () => {
	it("the vault's Inbox first (its notes, nothing from Sources/), then [tephra] and [whoop] A-Z, each with its own top-level rows", async () => {
		rig = await makeSourcesRig();
		expect(sectionTitles(rig.h)).toEqual(["Inbox", "[tephra]", "[whoop]"]);
		expect(sectionRows(sectionEl(rig.h, null))).toEqual(["Leg Day", "README", "Weekly Review"]);
		// Tephra's top level for the fixture: Cargo.toml, README.md, and the folders crates/, docs/, scripts/.
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual(["Cargo", "README", "crates", "docs", "scripts"]);
		expect(sectionRows(sectionEl(rig.h, "whoop"))).toEqual(["Leg Day", "Workout Plan"]);
		// The Inbox header counts its root rows (the vault's and the two sources'); each source row counts its own units.
		expect(rig.h.inboxHeader().querySelector(".atlas-count-badge")?.textContent).toBe("3");
		const badge = (name: string | null) => sourceRowEl(rig!.h, name)!.querySelector(".atlas-count-badge")?.textContent;
		expect([badge(null), badge("tephra"), badge("whoop")]).toEqual(["3", "5", "2"]);
		// What came over the wire: one source.list per check and one unit.list per listed source.
		expect(rig.daemon.requests.filter((r) => r.method === "unit.list").map((r) => (r.params as { source: string }).source).sort()).toEqual(expect.arrayContaining(["tephra", "whoop"]));
	});

	it("a folder row is a module (its icon is the module icon), a file row is not; selection keys are by full Sources/<name>/ path", async () => {
		rig = await makeSourcesRig();
		for (const folder of ["crates", "docs", "scripts"]) {
			const row = rowByKey(rig.h, FOLDER_KEY(`Sources/tephra/${folder}`));
			expect(row, folder).toBeTruthy();
			expect(row.querySelector(".atlas-icon")!.classList.contains("atlas-module-icon"), folder).toBe(true);
		}
		for (const file of ["Cargo.toml", "README.md"]) {
			const row = rowByKey(rig.h, KEY(`Sources/tephra/${file}`));
			expect(row.querySelector(".atlas-icon")!.classList.contains("atlas-module-icon"), file).toBe(false);
		}
		// The vault's README and the source's README are two rows, told apart by path.
		expect(rowByKey(rig.h, KEY("README.md"))).toBeTruthy();
		expect(rowByKey(rig.h, KEY("Sources/tephra/README.md"))).toBeTruthy();
		expect(sectionEl(rig.h, "whoop").rows).toContain(rowByKey(rig.h, KEY("Sources/whoop/Leg Day.md")));
	});

	it("long-press on a source module opens Module Contents on Sources/<name>/<folder>", async () => {
		rig = await makeSourcesRig();
		const row = rowByKey(rig.h, FOLDER_KEY("Sources/tephra/crates"));
		vi.useFakeTimers();
		row.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 4, clientY: 4, button: 0 }));
		vi.advanceTimersByTime(500);
		vi.useRealTimers();
		const modal = (rig.h.explorer as unknown as { openModuleModal: { folder: TFolder } | null }).openModuleModal;
		expect(modal?.folder).toBeInstanceOf(TFolder);
		expect(modal!.folder.path).toBe("Sources/tephra/crates");
		expect(document.querySelector(".modal-title")!.textContent).toBe("crates");
	});

	it("clicking a module's icon opens the same Module Contents", async () => {
		rig = await makeSourcesRig();
		rowByKey(rig.h, FOLDER_KEY("Sources/tephra/docs")).querySelector<HTMLElement>(".atlas-module-icon")!.click();
		expect((rig.h.explorer as unknown as { openModuleModal: { folder: TFolder } }).openModuleModal.folder.path).toBe("Sources/tephra/docs");
	});
});

describe("placing a source row in a view", () => {
	it("dragging it into the bucket stores the Sources/<name>/ path, and the row leaves its section and shows in the bucket", async () => {
		rig = await makeSourcesRig();
		const key = KEY("Sources/tephra/README.md");
		dragTo(rowByKey(rig.h, key), bucketDrop(rig));
		await rig.settle();
		const stored = flatNodes(rig.viewsManager.getActiveView().root).filter((node) => node.type === "unit");
		expect(stored.map((node) => node.ref)).toEqual([{ kind: "file", path: "Sources/tephra/README.md" }]);
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual(["Cargo", "crates", "docs", "scripts"]);
		expect(rig.h.panel().querySelector(`.atlas-inbox [data-select-key="${key}"]`)).toBeNull();
		// The vault's own README is a different unit and stays.
		expect(sectionRows(sectionEl(rig.h, null))).toContain("README");
		expect(bucketRowTexts(rig)).toEqual(["README"]);
	});

	it("\"Place in view…\" on a module row stores the folder's Sources/<name>/ path too", async () => {
		rig = await makeSourcesRig();
		const menu = menuOf(rowByKey(rig.h, FOLDER_KEY("Sources/tephra/crates")));
		expect(itemTitles(menu)).toContain("Place in view…");
		dragTo(rowByKey(rig.h, FOLDER_KEY("Sources/tephra/crates")), bucketDrop(rig));
		await rig.settle();
		const stored = flatNodes(rig.viewsManager.getActiveView().root).filter((node) => node.type === "unit");
		expect(stored.map((node) => node.ref)).toEqual([{ kind: "folder", path: "Sources/tephra/crates" }]);
		expect(sectionRows(sectionEl(rig.h, "tephra"))).not.toContain("crates");
	});
});

describe("a status on a placed source unit (G1)", () => {
	const SRC_PATH = "Sources/tephra/README.md";
	const bucketRow = (r: SourcesRig, text: string) => [...r.h.panel().querySelectorAll<HTMLElement>(".atlas-bucket .atlas-row")].find((row) => row.querySelector(".atlas-row-text")?.textContent === text)!;

	it("a source unit dropped under a status governor shows the governor's default, and a pick is stored on the node keyed by the Sources/<name>/ path", async () => {
		rig = await makeSourcesRig();
		const view = rig.viewsManager.getActiveView();
		const governor = rig.viewsManager.addMetaFolder(view.id, null, "Tasks")!;
		rig.viewsManager.setNodeStatus(view.id, governor.id, true, "S");
		await rig.settle();
		dragTo(rowByKey(rig.h, KEY(SRC_PATH)), bucketRow(rig, "Tasks"));
		await rig.settle();

		const placed = () => flatNodes(rig!.viewsManager.getActiveView().root).find((node) => node.type === "unit")!;
		expect(placed().ref).toEqual({ kind: "file", path: SRC_PATH });
		expect(placed().explicitStatusId).toBeUndefined();

		const dot = bucketRow(rig, "README").querySelector<HTMLElement>(".atlas-status-dot-circle")!;
		expect(dot).not.toBeNull();
		// the set's default (Todo, #888888)
		expect(dot.style.backgroundColor).toBe("rgb(136, 136, 136)");

		// Pick "Doing" in the real popup.
		dot.click();
		const items = [...document.body.querySelectorAll<HTMLElement>(".atlas-choice-popup-item")];
		expect(items.map((el) => el.textContent)).toEqual(["Todo", "Doing", "Done", "Cancelled"]);
		items.find((el) => el.textContent === "Doing")!.click();
		await rig.settle();
		expect(placed().explicitStatusId).toBe("doing");
		expect(placed().ref).toEqual({ kind: "file", path: SRC_PATH });
		expect(bucketRow(rig, "README").querySelector<HTMLElement>(".atlas-status-dot-circle")!.style.backgroundColor).toBe("rgb(0, 136, 255)");

		// It is keyed by the vault path: a re-render from stored state, and a Tephra change, keep it.
		await rig.push();
		expect(placed().explicitStatusId).toBe("doing");
		expect(bucketRow(rig, "README").querySelector<HTMLElement>(".atlas-status-dot-circle")!.style.backgroundColor).toBe("rgb(0, 136, 255)");
		// and the vault's own README is a different unit with no status
		expect(sectionRows(sectionEl(rig.h, null))).toContain("README");
	});
});

describe("dismiss and unhide a source row", () => {
	it("Dismiss takes it out of its section only; Show Dismissed brings it back marked Unhide; Unhide puts it back for good", async () => {
		rig = await makeSourcesRig();
		const key = KEY("Sources/tephra/Cargo.toml");
		const menu = menuOf(rowByKey(rig.h, key));
		expect(itemTitles(menu)).toContain("Dismiss");
		click(menu, "Dismiss");
		await rig.settle();
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual(["README", "crates", "docs", "scripts"]);
		expect(sectionRows(sectionEl(rig.h, null))).toEqual(["Leg Day", "README", "Weekly Review"]); // another section is untouched
		expect(rig.unitIndex.isDismissed({ kind: "file", path: "Sources/tephra/Cargo.toml" }, "view", rig.viewsManager.getActiveView().id)).toBe(true);

		// "Show Dismissed" from the Inbox header's menu (a source row's menu has none: the toggle is the whole Inbox's).
		const header = rig.h.inboxHeader();
		click(menuOf(header), "Show Dismissed");
		await rig.settle();
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toContain("Cargo");
		const revealed = menuOf(rowByKey(rig.h, key));
		expect(itemTitles(revealed)).toContain("Unhide");
		expect(itemTitles(revealed)).not.toContain("Dismiss");
		click(revealed, "Unhide");
		await rig.settle();
		click(menuOf(header), "Hide Dismissed");
		await rig.settle();
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual(["Cargo", "README", "crates", "docs", "scripts"]);
		expect(rig.unitIndex.isDismissed({ kind: "file", path: "Sources/tephra/Cargo.toml" }, "view", rig.viewsManager.getActiveView().id)).toBe(false);
	});
});

describe("filter and sort inside each section", () => {
	const type = async (r: SourcesRig, text: string) => {
		const input = r.h.panel().querySelector<HTMLInputElement>("input.atlas-filter")!;
		input.value = text;
		input.dispatchEvent(new Event("input", { bubbles: true }));
		await r.settle();
	};

	it("the filter box narrows every source by its own rows, never mixing them; a source with no match is not listed", async () => {
		rig = await makeSourcesRig();
		await type(rig, "readme");
		expect(sectionRows(sectionEl(rig.h, null))).toEqual(["README"]);
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual(["README"]);
		expect(sourceRowEl(rig.h, "whoop")).toBeNull();
		expect(sectionEl(rig.h, "tephra").rows).toContain(rowByKey(rig.h, KEY("Sources/tephra/README.md")));

		await type(rig, "leg");
		expect(sectionRows(sectionEl(rig.h, null))).toEqual(["Leg Day"]);
		expect(sourceRowEl(rig.h, "tephra")).toBeNull();
		expect(sectionRows(sectionEl(rig.h, "whoop"))).toEqual(["Leg Day"]);

		await type(rig, "");
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toHaveLength(5);
		expect(sourceRowEl(rig.h, "whoop")).not.toBeNull();
	});

	it("GP-F1: a source's name filters to that source, unfolded with all its items and its undismissed count, with every source collapsed to start", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		expect(sectionRows(sectionEl(rig.h, "whoop"))).toEqual([]); // collapsed: no rows
		await type(rig, "WHO"); // case-insensitive, and nothing under whoop has these letters in its text
		expect(sourceRowEl(rig.h, "tephra")).toBeNull();
		expect(sourceRowEl(rig.h, null)).toBeNull();
		expect(sourceRowEl(rig.h, "whoop")!.getAttribute("aria-expanded")).toBe("true");
		expect(sectionRows(sectionEl(rig.h, "whoop"))).toEqual(["Leg Day", "Workout Plan"]);
		expect(sourceRowEl(rig.h, "whoop")!.querySelector(".atlas-count-badge")?.textContent).toBe("2");
		expect(rig.fold.saves).toBe(0);
	});

	it("the vault row matches by the vault's display name (not its internal `notes` key), and shows all its notes", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		(rig.app.vault as unknown as { name: string }).name = "Meadow";
		await type(rig, "meadow");
		expect(sourceRowEl(rig.h, null)!.querySelector(".atlas-row-text")?.textContent).toBe("Meadow");
		expect(sectionRows(sectionEl(rig.h, null))).toEqual(["Leg Day", "README", "Weekly Review"]);
		expect(sourceRowEl(rig.h, "tephra")).toBeNull();
		await type(rig, "notes"); // the internal key matches nothing the user can see
		expect(sourceRowEl(rig.h, null)).toBeNull();
	});

	it("GP-F2: a child's text unfolds only the sources holding it, with matching rows and counts; a click folds one for this filter only; clearing restores the persisted folds exactly", async () => {
		rig = await makeSourcesRig({ expanded: ["whoop"] }); // persisted: only whoop unfolded
		await type(rig, "readme");
		expect(sectionRows(sectionEl(rig.h, null))).toEqual(["README"]);
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual(["README"]);
		expect(sourceRowEl(rig.h, "whoop")).toBeNull();
		const badge = (name: string | null) => sourceRowEl(rig!.h, name)!.querySelector(".atlas-count-badge")?.textContent;
		expect([badge(null), badge("tephra")]).toEqual(["1", "1"]);

		sourceRowEl(rig.h, "tephra")!.click();
		await rig.settle();
		expect(sourceRowEl(rig.h, "tephra")!.getAttribute("aria-expanded")).toBe("false");
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual([]);
		expect(badge("tephra")).toBe("1"); // the matching count, folded or not
		expect(rig.fold.saves).toBe(0);
		expect([...rig.fold.expanded]).toEqual(["whoop"]);

		await type(rig, "");
		expect([...rig.h.panel().querySelectorAll<HTMLElement>(".atlas-row-inbox-source")].map((el) => [el.dataset.sourceKey, el.getAttribute("aria-expanded")])).toEqual([
			["inbox", "false"],
			["source:tephra", "false"],
			["source:whoop", "true"],
		]);
		expect(sectionRows(sectionEl(rig.h, "whoop"))).toEqual(["Leg Day", "Workout Plan"]);
		expect(rig.fold.saves).toBe(0);
		expect([...rig.fold.expanded]).toEqual(["whoop"]);
	});

	it("E5: a transient fold survives a Tephra push, a check, a vault-driven render and a sort flip, until the query changes", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		await type(rig, "readme");
		sourceRowEl(rig.h, "tephra")!.click();
		await rig.settle();
		const folded = () => sourceRowEl(rig!.h, "tephra")!.getAttribute("aria-expanded");
		expect(folded()).toBe("false");
		await rig.push();
		expect(folded()).toBe("false");
		await rig.check();
		expect(folded()).toBe("false");
		await rig.h.render(); // what a vault metadata change queues
		expect(folded()).toBe("false");
		rig.h.panel().querySelector<HTMLElement>('.atlas-toolbar-btn[aria-label="Sort: manual / A–Z"]')!.click();
		await rig.settle();
		expect(folded()).toBe("false");
		// the same click again unfolds it, still without a write
		sourceRowEl(rig.h, "tephra")!.click();
		await rig.settle();
		expect(folded()).toBe("true");
		sourceRowEl(rig.h, "tephra")!.click();
		await rig.settle();
		expect(folded()).toBe("false");
		expect(rig.fold.saves).toBe(0);

		// a different query starts from fresh auto-expansion
		await type(rig, "cargo");
		expect(sourceRowEl(rig.h, "tephra")!.getAttribute("aria-expanded")).toBe("true");
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual(["Cargo"]);
		expect(rig.fold.saves).toBe(0);
	});

	it("E5: a whitespace-only query is no filter, and Escape in the filter box, like emptying it, restores the persisted folds", async () => {
		rig = await makeSourcesRig({ expanded: ["tephra"] });
		await type(rig, "   ");
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toHaveLength(5);
		expect(sourceRowEl(rig.h, "whoop")!.getAttribute("aria-expanded")).toBe("false"); // persisted state, no auto-expansion
		await type(rig, "leg");
		sourceRowEl(rig.h, "whoop")!.click(); // transient fold of an auto-expanded source
		await rig.settle();
		expect(sourceRowEl(rig.h, "whoop")!.getAttribute("aria-expanded")).toBe("false");
		const input = rig.h.panel().querySelector<HTMLInputElement>("input.atlas-filter")!;
		input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
		await rig.settle();
		expect(input.value).toBe("");
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toHaveLength(5);
		expect(sourceRowEl(rig.h, "whoop")!.getAttribute("aria-expanded")).toBe("false");
		expect(sourceRowEl(rig.h, null)!.getAttribute("aria-expanded")).toBe("false");
		expect(rig.fold.saves).toBe(0);
		// the same query typed again starts fresh: whoop is unfolded again, the earlier fold forgotten
		await type(rig, "leg");
		expect(sourceRowEl(rig.h, "whoop")!.getAttribute("aria-expanded")).toBe("true");
	});

	it("a source named by the filter that has nothing to list (a missing one) keeps its row, with 0 rows and its (missing) mark", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		rig.daemon.sources = rig.daemon.sources.map((s) => (s.name === "tephra" ? { ...s, status: "missing" as const } : s));
		await rig.check();
		await type(rig, "tephra");
		const row = sourceRowEl(rig.h, "tephra")!;
		expect(row.textContent).toContain("(missing)");
		expect(row.querySelector(".atlas-count-badge")?.textContent).toBe("0");
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual([]);
	});

	it("Show Dismissed + filter: a dismissed match shows inline with the hidden badge and does not count; with it off the source is not listed", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		const view = rig.viewsManager.getActiveView();
		rig.unitIndex.setDismissed({ kind: "file", path: "Sources/tephra/Cargo.toml" }, "view", true, view.id);
		await rig.h.render();
		await type(rig, "cargo");
		expect(sourceRowEl(rig.h, "tephra")).toBeNull(); // dismissed, and not revealed

		const header = rig.h.inboxHeader();
		click(menuOf(header), "Show Dismissed");
		await rig.settle();
		const row = sourceRowEl(rig.h, "tephra")!;
		expect(row.getAttribute("aria-expanded")).toBe("true");
		expect(row.querySelector(".atlas-count-badge")?.textContent).toBe("0");
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual(["Cargo"]);
		expect([...rowByKey(rig.h, KEY("Sources/tephra/Cargo.toml")).querySelectorAll(".atlas-badge")].map((el) => el.textContent)).toContain("hidden");

		click(menuOf(header), "Hide Dismissed");
		await rig.settle();
		expect(sourceRowEl(rig.h, "tephra")).toBeNull();
	});

	it("Tephra off: the filter, selection and Show Dismissed are the flat vault Inbox's, with no source rows and no fold state touched", async () => {
		rig = await makeSourcesRig({ settings: { tephraEnabled: false } });
		await type(rig, "readme");
		expect(rig.h.panel().querySelectorAll(".atlas-row-inbox-source")).toHaveLength(0);
		const flat = [...rig.h.panel().querySelectorAll(".atlas-inbox .atlas-row-unit .atlas-row-text")].map((el) => el.textContent);
		expect(flat).toEqual(["README"]);
		await type(rig, "");
		const key = [...rig.h.panel().querySelectorAll<HTMLElement>(".atlas-inbox .atlas-row-unit")][0].dataset.selectKey!;
		rowByKey(rig.h, key).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
		await rig.settle();
		expect(rowByKey(rig.h, key).classList.contains("is-selected")).toBe(true);
		expect(rig.fold.saves).toBe(0);
	});

	it("A-Z sorts each section's own rows (modules among the files), and flipping back restores the default order", async () => {
		rig = await makeSourcesRig();
		const sortButton = rig.h.panel().querySelector<HTMLElement>('.atlas-toolbar-btn[aria-label="Sort: manual / A–Z"]')!;
		const before = sectionRows(sectionEl(rig.h, "tephra"));
		expect(before).toEqual(["Cargo", "README", "crates", "docs", "scripts"]); // files by recency, then modules by name
		sortButton.click();
		await rig.settle();
		const alphabetical = sectionRows(sectionEl(rig.h, "tephra"));
		expect(alphabetical).toEqual(["Cargo", "crates", "docs", "README", "scripts"]);
		expect(sectionRows(sectionEl(rig.h, "whoop"))).toEqual(["Leg Day", "Workout Plan"]);
		expect(sectionRows(sectionEl(rig.h, null))).toEqual(["Leg Day", "README", "Weekly Review"]);
		rig.h.panel().querySelector<HTMLElement>('.atlas-toolbar-btn[aria-label="Sort: manual / A–Z"]')!.click();
		await rig.settle();
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual(before);
	});
});

describe("dropping onto the Inbox, source rows included (Atlas-28 G5)", () => {
	const TEPHRA_README = { kind: "file" as const, path: "Sources/tephra/README.md" };
	const WHOOP_LEG = { kind: "file" as const, path: "Sources/whoop/Leg Day.md" };
	const badge = (r: SourcesRig, name: string | null) => sourceRowEl(r.h, name)!.querySelector(".atlas-count-badge")?.textContent;
	const state = (r: SourcesRig, name: string | null) => sourceRowEl(r.h, name)!.getAttribute("aria-expanded");
	const bucketRow = (r: SourcesRig, text: string) => [...r.h.panel().querySelectorAll<HTMLElement>(".atlas-bucket .atlas-row")].find((row) => row.querySelector(".atlas-row-text")?.textContent === text)!;
	const dropOn = (target: HTMLElement) => target.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));

	it("GP-D1: a placed unit dropped on a collapsed source row goes back to its owning source: its badge counts it, and the source stays collapsed and unwritten", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		rig.viewsManager.placeUnit(rig.viewsManager.getActiveView().id, TEPHRA_README, null);
		await rig.settle();
		expect(badge(rig, "tephra")).toBe("4");

		bucketRow(rig, "README").dispatchEvent(new Event("dragstart", { bubbles: true }));
		dropOn(sourceRowEl(rig.h, "tephra")!);
		await rig.settle();
		expect(rig.viewsManager.getActiveView().root).toEqual([]);
		expect(badge(rig, "tephra")).toBe("5");
		expect(state(rig, "tephra")).toBe("false");
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual([]);
		expect(rig.fold.saves).toBe(0);
		expect(rig.fold.expanded.size).toBe(0);
	});

	it("dropped on an unfolded source row it unplaces too, and the source stays as it was", async () => {
		rig = await makeSourcesRig({ expanded: ["whoop"] });
		rig.viewsManager.placeUnit(rig.viewsManager.getActiveView().id, WHOOP_LEG, null);
		await rig.settle();
		expect(badge(rig, "whoop")).toBe("1");
		bucketRow(rig, "Leg Day").dispatchEvent(new Event("dragstart", { bubbles: true }));
		dropOn(sourceRowEl(rig.h, "whoop")!);
		await rig.settle();
		expect(badge(rig, "whoop")).toBe("2");
		expect(state(rig, "whoop")).toBe("true");
		expect(sectionRows(sectionEl(rig.h, "whoop"))).toEqual(["Leg Day", "Workout Plan"]);
	});

	it("a multi-selected batch owned by two collapsed sources is unplaced whole, each badge counts its own, and neither expands", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		const view = rig.viewsManager.getActiveView();
		rig.viewsManager.placeUnit(view.id, TEPHRA_README, null);
		rig.viewsManager.placeUnit(view.id, WHOOP_LEG, null);
		await rig.settle();
		expect([badge(rig, "tephra"), badge(rig, "whoop")]).toEqual(["4", "1"]);
		const ctrlClick = (el: HTMLElement) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
		ctrlClick(bucketRow(rig, "README"));
		await rig.settle();
		ctrlClick(bucketRow(rig, "Leg Day"));
		await rig.settle();
		bucketRow(rig, "README").dispatchEvent(new Event("dragstart", { bubbles: true }));
		dropOn(sourceRowEl(rig.h, "whoop")!); // dropped on a different source's row than either owner's
		await rig.settle();
		expect(rig.viewsManager.getActiveView().root).toEqual([]);
		expect([badge(rig, "tephra"), badge(rig, "whoop")]).toEqual(["5", "2"]);
		expect([state(rig, "tephra"), state(rig, "whoop"), state(rig, null)]).toEqual(["false", "false", "false"]);
		expect(rig.fold.saves).toBe(0);
	});

	it("a placed folder of the View (a meta-folder) dropped on a source row is a safe no-op", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		const view = rig.viewsManager.getActiveView();
		const folder = rig.viewsManager.addMetaFolder(view.id, null, "Plans")!;
		rig.viewsManager.placeUnit(view.id, TEPHRA_README, folder.id);
		await rig.settle();
		const before = JSON.stringify(rig.viewsManager.getActiveView().root);
		bucketRow(rig, "Plans").dispatchEvent(new Event("dragstart", { bubbles: true }));
		dropOn(sourceRowEl(rig.h, "tephra")!);
		await rig.settle();
		expect(JSON.stringify(rig.viewsManager.getActiveView().root)).toBe(before);
		expect(badge(rig, "tephra")).toBe("4");
		expect(state(rig, "tephra")).toBe("false");
	});

	it("a Module Contents item dropped on a collapsed source row is marked added in its owning source, which stays collapsed", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		const ref = { kind: "file" as const, path: "Sources/tephra/docs/guide.md" };
		expect(badge(rig, "tephra")).toBe("5");
		(rig.h.explorer as unknown as { dragPayload: unknown }).dragPayload = { kind: "module-item", ref };
		dropOn(sourceRowEl(rig.h, "tephra")!);
		await rig.settle();
		expect(rig.unitIndex.isAdded(ref)).toBe(true);
		expect(badge(rig, "tephra")).toBe("6");
		expect(state(rig, "tephra")).toBe("false");
		expect(rig.fold.saves).toBe(0);
	});

	it("a drop on the Inbox's empty space (the list itself) behaves the same", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		rig.viewsManager.placeUnit(rig.viewsManager.getActiveView().id, TEPHRA_README, null);
		await rig.settle();
		bucketRow(rig, "README").dispatchEvent(new Event("dragstart", { bubbles: true }));
		dropOn(rig.h.panel().querySelector<HTMLElement>(".atlas-inbox .atlas-node-list")!);
		await rig.settle();
		expect(badge(rig, "tephra")).toBe("5");
		expect(state(rig, "tephra")).toBe("false");
	});
});

describe("collapse", () => {
	it("a source row folds and unfolds on its own, the others stay, and the fold survives a Tephra-driven re-render", async () => {
		rig = await makeSourcesRig();
		const row = (name: string | null) => sourceRowEl(rig!.h, name)!;
		const unfolded = (name: string | null) => sectionEl(rig!.h, name).rows.length > 0;
		row("tephra").querySelector<HTMLElement>(".atlas-chevron")!.click();
		await rig.settle();
		expect(unfolded("tephra")).toBe(false);
		expect(row("tephra").getAttribute("aria-expanded")).toBe("false");
		expect(unfolded("whoop")).toBe(true);
		expect(unfolded(null)).toBe(true);
		await rig.check(); // a check -> refreshForTephra -> render
		expect(unfolded("tephra")).toBe(false);
		row("tephra").click(); // the row itself toggles as well as the chevron
		await rig.settle();
		expect(unfolded("tephra")).toBe(true);
	});
});

describe("missing and recover (E5), through the real connection", () => {
	it("a source Tephra reports missing gets a grey (missing) header and no rows; it comes back on the next check", async () => {
		rig = await makeSourcesRig();
		rig.daemon.sources = rig.daemon.sources.map((s) => (s.name === "tephra" ? { ...s, status: "missing" as const } : s));
		await rig.check();
		const header = sectionEl(rig.h, "tephra").querySelector(".atlas-section-header")!;
		expect(header.classList.contains("is-missing")).toBe(true);
		expect(header.textContent).toContain("(missing)");
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual([]);
		expect(sectionRows(sectionEl(rig.h, "whoop"))).toEqual(["Leg Day", "Workout Plan"]);

		rig.daemon.requests.length = 0;
		rig.daemon.sources = rig.daemon.sources.map((s) => ({ ...s, status: "online" as const }));
		await rig.check();
		expect(sectionEl(rig.h, "tephra").querySelector(".atlas-section-header")!.classList.contains("is-missing")).toBe(false);
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual(["Cargo", "README", "crates", "docs", "scripts"]);
		expect(rig.daemon.requests.some((r) => r.method === "unit.list" && (r.params as { source: string }).source === "tephra")).toBe(true);
	});

	it("a listing the daemon answers from its cache with the folder gone (offline) is shown as missing too", async () => {
		rig = await makeSourcesRig();
		rig.daemon.units.tephra = { entries: [{ name: "README.md", kind: "markdown" }], offline: true };
		// `source.list` is unchanged, so the connection fires nothing: this is the render the next vault event would queue.
		await rig.h.render();
		expect(sectionEl(rig.h, "tephra").textContent).toContain("(missing)");
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual([]);
	});
});

describe("graph:changed and the source list changing (G1), through refreshExplorersOnTephraChange", () => {
	it("a pushed graph:changed that finds a new source adds its section without a reload", async () => {
		rig = await makeSourcesRig({ sources: [{ name: "tephra", path: "/t", status: "online" }] });
		expect(sectionTitles(rig.h)).toEqual(["Inbox", "[tephra]"]);
		rig.daemon.sources = [...rig.daemon.sources, { name: "whoop", path: "/w", status: "online" }];
		await rig.push();
		expect(sectionTitles(rig.h)).toEqual(["Inbox", "[tephra]", "[whoop]"]);
		expect(sectionRows(sectionEl(rig.h, "whoop"))).toEqual(["Leg Day", "Workout Plan"]);
	});

	it("a source Tephra stops listing loses its section on the next check; the other sections stay", async () => {
		rig = await makeSourcesRig();
		rig.daemon.sources = rig.daemon.sources.filter((s) => s.name !== "whoop");
		await rig.check();
		expect(sectionTitles(rig.h)).toEqual(["Inbox", "[tephra]"]);
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toHaveLength(5);
	});

	it("Tephra turning unreachable leaves the vault's Inbox alone; coming back restores the sections", async () => {
		rig = await makeSourcesRig();
		rig.daemon.sources = [];
		await rig.check();
		expect(sectionTitles(rig.h)).toEqual(["Inbox"]);
		rig.daemon.sources = [{ name: "tephra", path: "/t", status: "online" }];
		await rig.check();
		expect(sectionTitles(rig.h)).toEqual(["Inbox", "[tephra]"]);
	});

	it("with the toggle off, a Tephra change draws nothing and Tephra's listings are never asked for", async () => {
		rig = await makeSourcesRig({ settings: { tephraEnabled: false } });
		rig.daemon.requests.length = 0;
		await rig.check();
		expect(sectionTitles(rig.h)).toEqual(["Inbox"]);
		expect(rig.daemon.requests.filter((r) => r.method === "unit.list")).toEqual([]);
	});
});

describe("the scoped \"+\" (G1)", () => {
	/** Atlas-28: the Inbox's "+" no longer offers "Add file…" and a source row has no "+" of its own, so there is no
	 * click that reaches the scoped modal yet (PR-2 gives the source rows a menu item for it). The modal's own
	 * candidate lists are still the shipped code, so they are read by calling the method the entry point will call. */
	function openAdd(r: SourcesRig, name: string | null): AddFileSuggestModal {
		let opened: AddFileSuggestModal | undefined;
		const open = vi.spyOn(AddFileSuggestModal.prototype, "open").mockImplementation(function (this: AddFileSuggestModal) {
			opened = this;
		});
		(r.h.explorer as unknown as { openAddFileModal: (source: string | null) => void }).openAddFileModal(name);
		open.mockRestore();
		return opened!;
	}
	const offered = (modal: AddFileSuggestModal) => modal.getItems().map((item) => (item instanceof TFolder ? `${item.path}/` : item.path)).sort();

	it("the vault's + with the toggle on offers nothing under Sources/ (and with it off, the same list does)", async () => {
		rig = await makeSourcesRig();
		expect(offered(openAdd(rig, null)).filter((path) => path.startsWith("Sources/"))).toEqual([]);

		await rig.teardown();
		rig = await makeSourcesRig({ settings: { tephraEnabled: false } });
		// Control: the same vault with the toggle off does offer Sources/ paths, so the empty list above means something.
		expect(offered(openAdd(rig, null)).some((path) => path.startsWith("Sources/"))).toBe(true);
	});

	it("a source's + offers only deeper entries under its own Sources/<name>/, minus excluded paths", async () => {
		rig = await makeSourcesRig({ settings: { tephraExcludes: { tephra: ["Sources/tephra/scripts"] } } });
		const list = offered(openAdd(rig, "tephra"));
		expect(list).toContain("Sources/tephra/docs/guide.md");
		expect(list).toContain("Sources/tephra/crates/tephrad/");
		expect(list).toContain("Sources/tephra/crates/tephrad/src/registry.rs");
		// Top-level entries are rows already; other sources and the vault's own notes are out of scope; excluded paths are hidden.
		expect(list.every((path) => path.startsWith("Sources/tephra/"))).toBe(true);
		expect(list).not.toContain("Sources/tephra/README.md");
		expect(list).not.toContain("Sources/tephra/docs/");
		expect(list).not.toContain("Sources/tephra/crates/");
		expect(list.some((path) => path.startsWith("Sources/tephra/scripts"))).toBe(false);
		expect(list.some((path) => path.startsWith("Sources/whoop"))).toBe(false);
		const whoopList = offered(openAdd(rig, "whoop"));
		expect(whoopList.every((path) => path.startsWith("Sources/whoop/"))).toBe(true);
	});

	it("picking one marks it added, and it shows in that source's section with the 'added' pill (and not in another)", async () => {
		rig = await makeSourcesRig();
		const modal = openAdd(rig, "tephra");
		const pick = modal.getSuggestions("guide.md")[0].item as TFile;
		expect(pick.path).toBe("Sources/tephra/docs/guide.md");
		(modal as unknown as { onChooseSuggestion: (m: { item: TFile }, e: unknown) => void }).onChooseSuggestion({ item: pick }, null);
		await rig.settle();
		expect(rig.unitIndex.isAdded({ kind: "file", path: "Sources/tephra/docs/guide.md" })).toBe(true);
		const row = rowByKey(rig.h, KEY("Sources/tephra/docs/guide.md"));
		expect(sectionEl(rig.h, "tephra").rows).toContain(row);
		expect([...row.querySelectorAll(".atlas-badge")].map((el) => el.textContent)).toEqual(["added"]);
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toContain("guide");
		// Once added it is no longer on offer.
		expect(offered(openAdd(rig, "tephra"))).not.toContain("Sources/tephra/docs/guide.md");
	});
});
