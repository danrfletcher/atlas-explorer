import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { App, Menu, Notice } from "obsidian";

vi.mock("../../src/api-request-obsidian", () => ({ obsidianRequestImpl: vi.fn() }));

import { obsidianRequestImpl } from "../../src/api-request-obsidian";
import { AtlasExplorerView } from "../../src/explorer-view";
import { closeHierarchyPopup } from "../../src/hierarchy-popup";
import { ViewsManager } from "../../src/views";
import { ApiHeadersStore } from "../../src/api-headers-store";
import { FolderSourcePathStore } from "../../src/folder-source-path-store";
import { ApiSourceController } from "../../src/api-source-controller";
import { CsvSourceController } from "../../src/csv-source-controller";
import { MarkdownTableSourceController } from "../../src/markdown-table-source-controller";
import { childrenOf, hierarchyEntriesOf, sourceStoreKey } from "../../src/hierarchies";
import type { Hierarchy, UnitRef, View, ViewNode } from "../../src/types";
import { modals } from "../helpers";

/** PR-10 (G1, G3; GP4, GP10 creation half; E5, E6, E11, E13): the real `openHierarchyPopupFor` (popup, hierarchy modal
 * with the Data source settings, `ViewsManager`, the real API / CSV / Markdown Table controllers and the device-local
 * stores) end to end, with real clicks and typing. Only the right-click `Menu` is recorded, and HTTP is mocked at
 * `api-request-obsidian`: no network. */

type Proto = Record<string, (...args: unknown[]) => unknown>;
const proto = AtlasExplorerView.prototype as unknown as Proto;
const requestMock = vi.mocked(obsidianRequestImpl);
const boatsCsv = readFileSync("tests/fixtures/boats.csv", "utf8");
const sampleApi = readFileSync("tests/fixtures/sample-api.json", "utf8");

const MODULE: UnitRef = { kind: "folder", path: "FDE Play" };
const BOAT_IDEAS: UnitRef = { kind: "file", path: "Notes/Boat ideas.md" };

let app: App;
let vm: ViewsManager;
let view: View;
let headers: ApiHeadersStore;
let paths: FolderSourcePathStore;
let flushSave: ReturnType<typeof vi.fn>;
let fake: Record<string, unknown>;
let menus: Menu[];

beforeEach(() => {
	vi.useFakeTimers();
	app = new App();
	app.vault.seedFolder("FDE Play");
	app.vault.seedFolder("Notes");
	app.vault.seedFolder("Projects");
	for (const name of ["Alpha.md", "Beta.md"]) {
		app.vault.seedFile(`Projects/${name}`);
	}
	app.vault.seedFile("Notes/Boat ideas.md");
	app.vault.seedFile("Notes/boats.csv");
	(app.vault as unknown as { contents: Map<string, string> }).contents.set("Notes/boats.csv", boatsCsv);
	vm = new ViewsManager(app, [], "", () => {});
	view = vm.getViews()[0];
	headers = new ApiHeadersStore(app as never);
	paths = new FolderSourcePathStore(app as never);
	flushSave = vi.fn(async () => {});
	const plugin = {
		app,
		viewsManager: vm,
		flushSave,
		apiHeadersStore: headers,
		folderSourcePathStore: paths,
		apiSourceController: new ApiSourceController(),
		csvSourceController: new CsvSourceController(),
		markdownTableSourceController: new MarkdownTableSourceController(),
		forgetDeviceLocalSourceState: vi.fn(),
		isShowHiddenInModule: () => false,
		setShowHiddenInModule: vi.fn(),
	};
	fake = { plugin, queueRender: vi.fn(), openHierarchyModals: [], openConfirmDeleteModals: [] };
	for (const name of ["openHierarchyModal", "createHierarchyFromModal", "saveHierarchyFromModal", "refreshApiSource", "refreshCsvSource", "refreshMarkdownTableSource", "refreshFolderSource"]) {
		fake[name] = proto[name];
	}
	menus = [];
	vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		menus.push(this);
	});
	requestMock.mockReset();
	requestMock.mockImplementation(async () => ({ status: 200, text: sampleApi }));
	Notice.reset();
});

afterEach(async () => {
	closeHierarchyPopup();
	for (const close of Array.from(document.querySelectorAll<HTMLElement>(".modal-close-button"))) close.click();
	await vi.advanceTimersByTimeAsync(5);
	vi.useRealTimers();
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

const settle = () => vi.advanceTimersByTimeAsync(5);
const node = (n: ViewNode) => vm.getNode(view.id, n.id)!;
const names = (n: ViewNode) => vm.getHierarchyEntries(view.id, n.id).map((e) => e.name);
const stored = (n: ViewNode): Hierarchy[] => (node(n).hierarchies ?? []) as Hierarchy[];
/** The fetched rows of a data-source hierarchy (synthetic API-style rows: they have no ViewNode of their own). */
const rowsOf = (n: ViewNode, name: string) => stored(n).find((h) => h.name === name)?.apiCache?.rows ?? [];

async function openPopup(n: ViewNode): Promise<void> {
	const anchor = document.body.createDiv({ cls: "atlas-chevron" });
	(proto.openHierarchyPopupFor as unknown as (...a: unknown[]) => void).call(fake, node(n), view, anchor);
	await vi.advanceTimersByTimeAsync(1);
}
async function clickPlus(n: ViewNode): Promise<void> {
	await openPopup(n);
	document.querySelector<HTMLElement>(".atlas-hierarchy-add")!.click();
	await vi.advanceTimersByTimeAsync(1);
}
const entryEl = (name: string) =>
	Array.from(document.querySelectorAll<HTMLElement>(".atlas-hierarchy-entry")).find((el) => el.querySelector(".atlas-hierarchy-label")?.textContent === name)!;
const rightClick = (el: Element) => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
const menuTitles = () => menus.at(-1)!.titles();
const clickMenuItem = (title: string) => menus.at(-1)!.items.find((i) => i.title === title)!.clickHandler!();

const nameBox = () => document.querySelector<HTMLInputElement>("input.atlas-hierarchy-modal-name")!;
const typeBox = () => document.querySelector<HTMLSelectElement>(".modal select")!;
const message = () => document.querySelector<HTMLElement>(".atlas-hierarchy-modal-message")!;
const modalButton = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>(".modal button")).find((b) => b.textContent === label)!;
function row(name: string): HTMLElement {
	const found = Array.from(document.querySelectorAll<HTMLElement>(".modal .setting-item")).find((el) => el.querySelector(".setting-item-name")?.textContent === name);
	if (!found) throw new Error(`no setting row "${name}"`);
	return found;
}
function typeInto(el: HTMLInputElement, value: string): void {
	el.value = value;
	el.dispatchEvent(new Event("input", { bubbles: true }));
}
function setNameTo(value: string): void {
	typeInto(nameBox(), value);
}
function pickType(value: string): void {
	typeBox().value = value;
	typeBox().dispatchEvent(new Event("change", { bubbles: true }));
}
function drop(zoneIndex: number, field: string): void {
	const zone = document.querySelectorAll<HTMLElement>(".modal .atlas-api-drop-zone")[zoneIndex];
	const evt = new Event("drop", { bubbles: true, cancelable: true });
	Object.defineProperty(evt, "dataTransfer", { value: { getData: () => field } });
	zone.dispatchEvent(evt);
}
function selectIn(settingName: string, value: string): void {
	const select = row(settingName).querySelector("select")!;
	select.value = value;
	select.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Fills the CSV settings as a user would: type the path, Load sample, drop two fields on ID and Label. */
async function fillCsv(path: string, id = "id", label = "name"): Promise<void> {
	pickType("csv");
	typeInto(row("CSV file").querySelector("input")!, path);
	modalButton("Load sample").click();
	await settle();
	drop(0, id);
	drop(1, label);
}
async function fillApi(url: string): Promise<void> {
	pickType("api");
	typeInto(row("URL").querySelector("input")!, url);
	modalButton("Fetch sample").click();
	await settle();
	drop(0, "id");
	drop(1, "name");
}

function boatIdeas(): ViewNode {
	return vm.placeUnit(view.id, BOAT_IDEAS, null)!;
}

describe("GP10 (creation half): + on a block makes a CSV hierarchy and fetches its rows", () => {
	it("block Boat ideas, +, 'Boats', CSV, boats.csv: Create enables once the settings are complete, then 12 rows appear when it is shown", async () => {
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Boats");
		pickType("csv");
		expect(modalButton("Create").disabled).toBe(true); // incomplete settings
		await fillCsv("Notes/boats.csv");
		expect(modalButton("Create").disabled).toBe(false);
		modalButton("Create").click();
		await settle();

		expect(modals()).toHaveLength(0);
		expect(names(row0)).toContain("Boats");
		const boats = stored(row0).find((h) => h.name === "Boats")!;
		expect(boats.type).toBe("csv");
		expect(boats.csvSource?.path).toBe("Notes/boats.csv");
		expect(node(row0).shownHierarchyId).toBe(boats.id); // its rows are what the row now shows
		expect(rowsOf(row0, "Boats")).toHaveLength(12);
		expect(rowsOf(row0, "Boats")[0]).toMatchObject({ id: "b1", label: "Skiff" });
		expect(flushSave).toHaveBeenCalled();
		expect(document.querySelectorAll(".atlas-hierarchy-popup")).toHaveLength(1); // the popup comes back
	});

	it("Create stays disabled until the file is mapped, and nothing is made by a refused name", async () => {
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Boats");
		pickType("csv");
		typeInto(row("CSV file").querySelector("input")!, "Notes/boats.csv");
		expect(modalButton("Create").disabled).toBe(true);
		setNameTo("   ");
		await fillCsv("Notes/boats.csv");
		modalButton("Create").click();
		await settle();
		expect(message().textContent).toBe("Enter a name");
		expect(modals()).toHaveLength(1);
		expect(stored(row0)).toEqual([]);
	});
});

describe("G1: API, Folder and Markdown Table creation; nothing is left behind by a failure", () => {
	it("API: Create fetches the rows into the new hierarchy; each API hierarchy's token is device-local under its own key and is sent only with its own request", async () => {
		const row0 = boatIdeas();
		const addHeader = (name: string, value: string) => {
			modalButton("Add header").click();
			const inputs = Array.from(document.querySelectorAll<HTMLInputElement>(".modal input"));
			typeInto(inputs.filter((i) => i.placeholder === "Header name").at(-1)!, name);
			typeInto(inputs.filter((i) => i.placeholder === "Value").at(-1)!, value);
		};
		await clickPlus(row0);
		setNameTo("Apps");
		await fillApi("https://example.test/apps");
		addHeader("Authorization", "Bearer first-token");
		modalButton("Create").click();
		await settle();

		expect(modals()).toHaveLength(0);
		const apps = stored(row0).find((h) => h.name === "Apps")!;
		expect(apps.type).toBe("api");
		expect(apps.apiSource?.url).toBe("https://example.test/apps");
		expect(apps.apiCache?.ok).toBe(true);
		expect(rowsOf(row0, "Apps").map((r) => r.label)).toEqual(["Docker", "git"]);
		expect(requestMock.mock.calls.at(-1)![0]).toMatchObject({ url: "https://example.test/apps", headers: { Authorization: "Bearer first-token" } });
		expect(headers.get(row0.id)).toEqual([{ key: "Authorization", value: "Bearer first-token" }]);

		// A second API hierarchy on the same row: its own key, its own token.
		document.querySelector<HTMLElement>(".atlas-hierarchy-add")!.click();
		await vi.advanceTimersByTimeAsync(1);
		setNameTo("More apps");
		await fillApi("https://example.test/more");
		addHeader("Authorization", "Bearer second-token");
		modalButton("Create").click();
		await settle();
		const more = stored(row0).find((h) => h.name === "More apps")!;
		const secondKey = sourceStoreKey(node(row0), more);
		expect(secondKey).not.toBe(row0.id);
		expect(headers.get(secondKey)).toEqual([{ key: "Authorization", value: "Bearer second-token" }]);
		expect(headers.get(row0.id)).toEqual([{ key: "Authorization", value: "Bearer first-token" }]);
		expect(JSON.stringify(vm.getViews())).not.toContain("-token"); // data.json never holds a token

		// Removing the row drops every entry of it.
		headers.deleteAllOf(row0.id);
		expect(headers.get(row0.id)).toEqual([]);
		expect(headers.get(secondKey)).toEqual([]);
	});

	it("API: a failing fetch keeps the modal open with the reason and typed values, and stores no hierarchy, header or path", async () => {
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Apps");
		await fillApi("https://example.test/apps");
		requestMock.mockImplementation(async () => ({ status: 500, text: "boom" }));
		modalButton("Create").click();
		await settle();

		expect(modals()).toHaveLength(1);
		expect(message().textContent).not.toBe("");
		expect(nameBox().value).toBe("Apps");
		expect(stored(row0)).toEqual([]);
		expect(headers.get(row0.id)).toEqual([]);
		expect(JSON.stringify(vm.getViews())).not.toContain("Apps");
	});

	it("E5: a Folder hierarchy pointed at the module itself is created beside Disk, and Disk stays unlocked-free of it", async () => {
		const mod = vm.placeUnit(view.id, MODULE, null)!;
		app.vault.seedFile("FDE Play/Weekly Review.md");
		await clickPlus(mod);
		setNameTo("Self");
		pickType("folder");
		const pathInput = row("Folder").querySelector("input")!;
		typeInto(pathInput, "FDE Play");
		modalButton("Create").click();
		await settle();

		expect(modals()).toHaveLength(0);
		expect(names(mod)).toEqual(["Disk", "Self"]);
		const self = stored(mod).find((h) => h.name === "Self")!;
		expect(self.type).toBe("folder");
		expect(self.folderSource?.path).toBe("FDE Play");
		expect(hierarchyEntriesOf(node(mod)).find((e) => e.name === "Self")!.locked).toBeFalsy();
	});

	it("Markdown Table: Create reads the table into the new hierarchy", async () => {
		app.vault.seedFile("Notes/crew.md");
		(app.vault as unknown as { contents: Map<string, string> }).contents.set("Notes/crew.md", "# Crew\n\n| id | name |\n| --- | --- |\n| c1 | Ada |\n| c2 | Bo |\n");
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Crew");
		pickType("markdown-table");
		typeInto(row("Markdown file").querySelector("input")!, "Notes/crew.md");
		modalButton("Load sample").click();
		await settle();
		drop(0, "id");
		drop(1, "name");
		modalButton("Create").click();
		await settle();
		expect(modals()).toHaveLength(0);
		expect(stored(row0).find((h) => h.name === "Crew")?.type).toBe("markdown-table");
		expect(rowsOf(row0, "Crew").map((r) => r.label)).toEqual(["Ada", "Bo"]);
	});

	it("F6: a Folder path of '/' keeps Create disabled", async () => {
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Root");
		pickType("folder");
		typeInto(row("Folder").querySelector("input")!, "/");
		expect(modalButton("Create").disabled).toBe(true);
		modalButton("Create").click();
		await settle();
		expect(stored(row0)).toEqual([]);
	});

	it("E11: an Outside-Vault Folder hierarchy keeps its absolute path device-local and out of data.json", async () => {
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Elsewhere");
		pickType("folder");
		selectIn("Location", "outside");
		const absolute = "/Users/someone/private-folder";
		const pathInput = Array.from(document.querySelectorAll<HTMLInputElement>(".modal input")).find((i) => (i.placeholder ?? "").includes("/"))!;
		typeInto(pathInput, absolute);
		modalButton("Create").click();
		await settle();

		expect(stored(row0).find((h) => h.name === "Elsewhere")?.folderSource?.location).toBe("outside");
		expect(paths.get(row0.id)).toBe(absolute);
		expect(JSON.stringify(vm.getViews())).not.toContain(absolute);
	});

	it("switching the type before Create leaves nothing behind: no hierarchy, no header, no path", async () => {
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Switchy");
		await fillApi("https://example.test/apps");
		pickType("csv");
		pickType("folder");
		pickType("meta");
		expect(stored(row0)).toEqual([]);
		expect(headers.get(row0.id)).toEqual([]);
		expect(paths.get(row0.id)).toBe("");
		modals()[0].querySelector<HTMLElement>(".modal-close-button")!.click();
		await settle();
		expect(stored(row0)).toEqual([]);
		expect(JSON.stringify(vm.getViews())).not.toContain("Switchy");
	});

	it("closing the modal while the fetch runs makes nothing", async () => {
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Late");
		await fillApi("https://example.test/apps");
		let release: (v: { status: number; text: string }) => void = () => {};
		requestMock.mockImplementation(() => new Promise((resolve) => (release = resolve)));
		modalButton("Create").click();
		await vi.advanceTimersByTimeAsync(1);
		modals()[0].querySelector<HTMLElement>(".modal-close-button")!.click();
		release({ status: 200, text: sampleApi });
		await settle();
		expect(stored(row0)).toEqual([]);
		expect(headers.get(row0.id)).toEqual([]);
	});
});

describe("E6: the name rule on Create", () => {
	it("'meta' beside 'Meta' is refused; 'Disk' is refused on a module and allowed on a block", async () => {
		const mod = vm.placeUnit(view.id, MODULE, null)!;
		vm.placeUnit(view.id, { kind: "file", path: "FDE Play/Weekly Review.md" }, mod.id); // makes the row's Meta
		await clickPlus(mod);
		setNameTo("meta");
		modalButton("Create").click();
		await settle();
		expect(message().textContent).toContain("already has a hierarchy");
		setNameTo("Disk");
		modalButton("Create").click();
		await settle();
		expect(message().textContent).toContain("reserved");
		expect(names(mod)).toEqual(["Disk", "Meta"]);
		modals()[0].querySelector<HTMLElement>(".modal-close-button")!.click();
		await settle();
		closeHierarchyPopup();

		const block = boatIdeas();
		await clickPlus(block);
		setNameTo("Disk");
		modalButton("Create").click();
		await settle();
		expect(modals()).toHaveLength(0);
		expect(names(block)).toContain("Disk");
	});
});

describe("G3: Edit... on a data-source hierarchy", () => {
	async function boatsRow(): Promise<ViewNode> {
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Boats");
		await fillCsv("Notes/boats.csv");
		modalButton("Create").click();
		await settle();
		return row0;
	}

	it("is in the right-click menu of an API, Folder, Markdown Table or CSV hierarchy, and absent for Meta and Disk", async () => {
		const mod = vm.placeUnit(view.id, MODULE, null)!;
		vm.createHierarchy(view.id, mod.id, "Plain", "meta");
		await openPopup(mod);
		rightClick(entryEl("Disk"));
		expect(menuTitles()).not.toContain("Edit...");
		rightClick(entryEl("Plain"));
		expect(menuTitles()).not.toContain("Edit...");
		closeHierarchyPopup();

		const row0 = await boatsRow();
		await openPopup(row0);
		rightClick(entryEl("Boats"));
		expect(menuTitles()).toContain("Edit...");
		closeHierarchyPopup();
		void row0;
	});

	it("opens pre-filled with the name and settings, and the type is fixed", async () => {
		const row0 = await boatsRow();
		await openPopup(row0);
		rightClick(entryEl("Boats"));
		clickMenuItem("Edit...");
		await vi.advanceTimersByTimeAsync(1);

		expect(nameBox().value).toBe("Boats");
		expect(typeBox().value).toBe("csv");
		expect(typeBox().disabled).toBe(true);
		expect(row("CSV file").querySelector("input")!.value).toBe("Notes/boats.csv");
		expect(modalButton("Save")).toBeTruthy();
	});

	it("Save changes the name and config of this hierarchy and refreshes by its Fill mode; Cancel changes nothing; another hierarchy is untouched", async () => {
		const row0 = await boatsRow();
		await openPopup(row0);
		// A second CSV hierarchy on the same row, from another file.
		app.vault.seedFile("Notes/two.csv");
		(app.vault as unknown as { contents: Map<string, string> }).contents.set("Notes/two.csv", "id,name\nx1,One\nx2,Two\n");
		document.querySelector<HTMLElement>(".atlas-hierarchy-add")!.click();
		await vi.advanceTimersByTimeAsync(1);
		setNameTo("Two");
		await fillCsv("Notes/two.csv");
		modalButton("Create").click();
		await settle();
		const before = JSON.stringify(stored(row0).find((h) => h.name === "Boats"));
		const keys = stored(row0).filter((h) => h.csvSource).map((h) => sourceStoreKey(node(row0), h));
		expect(new Set(keys).size).toBe(2); // two sourced hierarchies never share a device-local key
		expect(rowsOf(row0, "Two").map((r) => r.label)).toEqual(["One", "Two"]);
		expect(node(row0).shownHierarchyId).toBe(stored(row0).find((h) => h.name === "Two")!.id); // Two is shown

		// Cancel: opens the Two modal, types, closes: nothing changes.
		rightClick(entryEl("Two"));
		clickMenuItem("Edit...");
		await vi.advanceTimersByTimeAsync(1);
		setNameTo("Renamed but cancelled");
		modalButton("Cancel").click();
		await settle();
		expect(names(row0)).toContain("Two");
		expect(names(row0)).not.toContain("Renamed but cancelled");
		closeHierarchyPopup();

		// Save: Two's file loses a row; with Overwrite, the vanished row goes.
		(app.vault as unknown as { contents: Map<string, string> }).contents.set("Notes/two.csv", "id,name\nx1,One\n");
		await openPopup(row0);
		rightClick(entryEl("Two"));
		clickMenuItem("Edit...");
		await vi.advanceTimersByTimeAsync(1);
		setNameTo("Second");
		selectIn("Fill mode", "overwrite");
		modalButton("Save").click();
		await settle();
		// Overwrite drops the vanished row, and asks before deleting (the same prompt a refresh always raised).
		expect(modals()).toHaveLength(1);
		expect(modals()[0].textContent).toContain("1");
		modalButton("Delete rows").click();
		await settle();
		expect(modals()).toHaveLength(0);
		expect(names(row0)).toContain("Second");
		expect(stored(row0).find((h) => h.name === "Second")?.csvSource?.mode).toBe("overwrite");
		expect(rowsOf(row0, "Second").map((r) => r.label)).toEqual(["One"]);
		expect(JSON.stringify(stored(row0).find((h) => h.name === "Boats"))).toBe(before); // the other hierarchy is untouched
	});

	it("E13: with Merge, a source row that vanished is kept as not found after Edit then refresh", async () => {
		const row0 = await boatsRow();
		(app.vault as unknown as { contents: Map<string, string> }).contents.set("Notes/boats.csv", boatsCsv.split("\n").filter((l) => !l.startsWith("b12,")).join("\n"));
		await openPopup(row0);
		rightClick(entryEl("Boats"));
		clickMenuItem("Edit...");
		await vi.advanceTimersByTimeAsync(1);
		selectIn("Fill mode", "merge");
		modalButton("Save").click();
		await settle();
		const boats = stored(row0).find((h) => h.name === "Boats")!;
		expect(boats.apiCache?.rows ?? []).toHaveLength(11);
		expect(Object.values(boats.apiItemState ?? {}).filter((s) => s.notFound)).toHaveLength(1); // b12 is kept as 'not found'
		expect(boats.apiItemOrder).toContain("b12");
	});

	it("E6: renaming to 'meta' beside 'Meta' is refused on Edit, the modal stays open", async () => {
		const row0 = await boatsRow();
		expect(vm.createHierarchy(view.id, row0.id, "Meta", "meta").ok).toBe(true); // a Meta hierarchy beside Boats
		await openPopup(row0);
		rightClick(entryEl("Boats"));
		clickMenuItem("Edit...");
		await vi.advanceTimersByTimeAsync(1);
		setNameTo("meta");
		modalButton("Save").click();
		await settle();
		expect(modals()).toHaveLength(1);
		expect(message().textContent).toContain("already has a hierarchy");
		expect(names(row0)).toContain("Boats");
	});
});

describe("F12: a hierarchy saves its name, type and config only", () => {
	it("the stored hierarchy carries no keys beyond id, name, type, children, deviceKeyed and its source fields", async () => {
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Boats");
		await fillCsv("Notes/boats.csv");
		modalButton("Create").click();
		await settle();
		const boats = stored(row0).find((h) => h.name === "Boats")!;
		const allowed = new Set(["id", "name", "type", "children", "deviceKeyed", "csvSource", "apiCache", "apiAwaitingConfirmation", "apiItemState", "apiItemOrder", "sort", "sortSetting", "shown"]);
		expect(Object.keys(boats).filter((k) => !allowed.has(k))).toEqual([]);
		expect(boats.apiSource).toBeUndefined();
		expect(boats.folderSource).toBeUndefined();
	});
});

// ---------------------------------------------------------------------------------------------------------------------
// Review round 1 (R3): reload round trip, Edit on every sourced type by its Fill mode, a second Create press, and the
// failures of a missing CSV and a note with no table.
// ---------------------------------------------------------------------------------------------------------------------

async function fillMarkdownTable(path: string): Promise<void> {
	pickType("markdown-table");
	typeInto(row("Markdown file").querySelector("input")!, path);
	modalButton("Load sample").click();
	await settle();
	drop(0, "id");
	drop(1, "name");
}

const vaultContents = () => (app.vault as unknown as { contents: Map<string, string> }).contents;
const crewNote = (...people: [string, string][]) => `# Crew\n\n| id | name |\n| --- | --- |\n${people.map(([id, name]) => `| ${id} | ${name} |\n`).join("")}`;

/** Closes the popup, reopens it on the row and opens Edit... on the named hierarchy. */
async function openEdit(n: ViewNode, name: string): Promise<void> {
	closeHierarchyPopup();
	await openPopup(n);
	rightClick(entryEl(name));
	clickMenuItem("Edit...");
	await vi.advanceTimersByTimeAsync(1);
}

/** What the plugin writes to data.json and reads back at load: the views and the active view, through JSON. */
function reloaded(): ViewsManager {
	const data = JSON.parse(JSON.stringify({ views: vm.getViews(), activeViewId: vm.getActiveViewId() })) as { views: View[]; activeViewId: string };
	return new ViewsManager(app, data.views, data.activeViewId, () => {});
}

describe("Reload after Create or Edit: the hierarchy, its name, type, config and shown state persist", () => {
	it("a Meta, CSV, API, Markdown Table and Folder hierarchy on one row, one renamed by Edit, all come back from data.json as they were", async () => {
		app.vault.seedFile("Notes/crew.md");
		vaultContents().set("Notes/crew.md", crewNote(["c1", "Ada"], ["c2", "Bo"]));
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Example 2");
		modalButton("Create").click();
		await settle();

		const addAnother = async (name: string, fill: () => Promise<void>): Promise<void> => {
			document.querySelector<HTMLElement>(".atlas-hierarchy-add")!.click();
			await vi.advanceTimersByTimeAsync(1);
			setNameTo(name);
			await fill();
			modalButton("Create").click();
			await settle();
			expect(modals()).toHaveLength(0);
		};
		await addAnother("Boats", () => fillCsv("Notes/boats.csv"));
		await addAnother("Apps", () => fillApi("https://example.test/apps"));
		await addAnother("Crew", () => fillMarkdownTable("Notes/crew.md"));
		await addAnother("Proj", async () => {
			pickType("folder");
			typeInto(row("Folder").querySelector("input")!, "Projects");
		});
		expect(names(row0)).toEqual(["Example 2", "Boats", "Apps", "Crew", "Proj"]);

		// Edit renames Boats; the row shows Crew, which is what the user last made.
		await openEdit(row0, "Boats");
		setNameTo("Fleet");
		modalButton("Save").click();
		await settle();
		expect(names(row0)).toEqual(["Example 2", "Fleet", "Apps", "Crew", "Proj"]);
		const shownBefore = node(row0).shownHierarchyId;
		// Loading drops a `notFound: false` flag from a row's state (false is the default); nothing else changes.
		const plain = (views: View[]) => JSON.stringify(views, (key, value) => (key === "notFound" && value === false ? undefined : value));
		const rowsBefore = plain(vm.getViews());

		const back = reloaded();
		const backRow = back.getNode(view.id, row0.id)!;
		expect(back.getHierarchyEntries(view.id, row0.id).map((e) => [e.name, e.type])).toEqual([
			["Example 2", "meta"],
			["Fleet", "csv"],
			["Apps", "api"],
			["Crew", "markdown-table"],
			["Proj", "folder"],
		]);
		expect(backRow.shownHierarchyId).toBe(shownBefore);
		const get = (name: string) => (backRow.hierarchies ?? []).find((h) => h.name === name) as Hierarchy;
		expect(get("Fleet").csvSource?.path).toBe("Notes/boats.csv");
		expect(get("Fleet").apiCache?.rows).toHaveLength(12);
		expect(get("Apps").apiSource?.url).toBe("https://example.test/apps");
		expect(get("Apps").apiCache?.rows.map((r) => r.label)).toEqual(["Docker", "git"]);
		expect(get("Crew").markdownTableSource?.path).toBe("Notes/crew.md");
		expect(get("Crew").apiCache?.rows.map((r) => r.label)).toEqual(["Ada", "Bo"]);
		expect(get("Proj").folderSource?.path).toBe("Projects");
		expect(get("Proj").children.length).toBeGreaterThan(0);
		// Nothing was lost or changed by the round trip, and each sourced hierarchy keeps its own device-local key.
		expect(plain(back.getViews())).toBe(rowsBefore);
		expect((backRow.hierarchies ?? []).filter((h) => h.deviceKeyed).map((h) => h.name)).toEqual((stored(row0)).filter((h) => h.deviceKeyed).map((h) => h.name));
	});

	it("an API token and an Outside-Vault path stay device-local across the reload and out of data.json", async () => {
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Apps");
		await fillApi("https://example.test/apps");
		modalButton("Add header").click();
		const inputs = Array.from(document.querySelectorAll<HTMLInputElement>(".modal input"));
		typeInto(inputs.filter((i) => i.placeholder === "Header name").at(-1)!, "Authorization");
		typeInto(inputs.filter((i) => i.placeholder === "Value").at(-1)!, "Bearer reload-token");
		modalButton("Create").click();
		await settle();
		const other = vm.placeUnit(view.id, { kind: "file", path: "Notes/Other.md" }, null)!;
		closeHierarchyPopup();
		await clickPlus(other);
		setNameTo("Elsewhere");
		pickType("folder");
		selectIn("Location", "outside");
		typeInto(Array.from(document.querySelectorAll<HTMLInputElement>(".modal input")).find((i) => (i.placeholder ?? "").includes("/"))!, "/Users/someone/private-folder");
		modalButton("Create").click();
		await settle();

		const back = reloaded();
		const json = JSON.stringify(back.getViews());
		expect(json).not.toContain("reload-token");
		expect(json).not.toContain("/Users/someone/private-folder");
		expect(new ApiHeadersStore(app as never).get(row0.id)).toEqual([{ key: "Authorization", value: "Bearer reload-token" }]);
		expect(new FolderSourcePathStore(app as never).get(other.id)).toBe("/Users/someone/private-folder");
		expect((back.getNode(view.id, other.id)!.hierarchies ?? []).find((h) => h.name === "Elsewhere")?.folderSource?.location).toBe("outside");
	});
});

describe("G3/E13: Edit... then Save on an API, Markdown Table or Folder hierarchy refreshes by that hierarchy's own Fill mode", () => {
	/** A sourced hierarchy of each type, one row's source made to lose its second row, and the Edit that follows. */
	const sources = {
		api: {
			make: async (row0: ViewNode) => {
				await clickPlus(row0);
				setNameTo("Src");
				await fillApi("https://example.test/apps");
				modalButton("Create").click();
				await settle();
			},
			lose: () => requestMock.mockImplementation(async () => ({ status: 200, text: JSON.stringify(JSON.parse(sampleApi).slice(0, 1)) })),
			kept: ["Docker"],
		},
		"markdown-table": {
			make: async (row0: ViewNode) => {
				app.vault.seedFile("Notes/crew.md");
				vaultContents().set("Notes/crew.md", crewNote(["c1", "Ada"], ["c2", "Bo"]));
				await clickPlus(row0);
				setNameTo("Src");
				await fillMarkdownTable("Notes/crew.md");
				modalButton("Create").click();
				await settle();
			},
			lose: () => vaultContents().set("Notes/crew.md", crewNote(["c1", "Ada"])),
			kept: ["Ada"],
		},
	} as const;
	type Kind = keyof typeof sources;
	const kinds = Object.keys(sources) as Kind[];
	const src = (n: ViewNode) => stored(n).find((h) => h.name === "Src")!;
	const labels = (n: ViewNode) => (src(n).apiCache?.rows ?? []).map((r) => r.label);

	async function editWithMode(row0: ViewNode, mode: string): Promise<void> {
		await openEdit(row0, "Src");
		selectIn("Fill mode", mode);
		modalButton("Save").click();
		await settle();
	}

	it.each(kinds)("%s, Merge: the vanished row is kept as 'not found', nothing is asked", async (kind) => {
		const row0 = boatIdeas();
		await sources[kind].make(row0);
		expect(labels(row0)).toHaveLength(2);
		sources[kind].lose();
		await editWithMode(row0, "merge");
		expect(modals()).toHaveLength(0);
		expect(labels(row0)).toEqual(sources[kind].kept);
		expect(Object.values(src(row0).apiItemState ?? {}).filter((s) => s.notFound)).toHaveLength(1);
		expect(src(row0).apiItemOrder).toHaveLength(2);
	});

	it.each(kinds)("%s, Overwrite: asks, and Delete rows drops the vanished row", async (kind) => {
		const row0 = boatIdeas();
		await sources[kind].make(row0);
		sources[kind].lose();
		await editWithMode(row0, "overwrite");
		expect(modals()).toHaveLength(1);
		modalButton("Delete rows").click();
		await settle();
		expect(modals()).toHaveLength(0);
		expect(src(row0).csvSource ?? src(row0).apiSource ?? src(row0).markdownTableSource).toMatchObject({ mode: "overwrite" });
		expect(labels(row0)).toEqual(sources[kind].kept);
		expect(Object.values(src(row0).apiItemState ?? {}).filter((s) => s.notFound)).toHaveLength(0);
		expect(src(row0).apiItemOrder).toHaveLength(1);
	});

	it.each(kinds)("%s, Overwrite then Cancel on the prompt: nothing is deleted", async (kind) => {
		const row0 = boatIdeas();
		await sources[kind].make(row0);
		sources[kind].lose();
		await editWithMode(row0, "overwrite");
		expect(modals()).toHaveLength(1);
		modalButton("Cancel").click();
		await settle();
		expect(modals()).toHaveLength(0);
		expect(src(row0).apiItemOrder).toHaveLength(2); // the vanished row is still there
		expect(Object.keys(src(row0).apiItemState ?? {})).toHaveLength(2);
	});

	it.each(kinds)("%s: Edit changes only this hierarchy; a Meta and a CSV hierarchy beside it are untouched", async (kind) => {
		const row0 = boatIdeas();
		vm.createHierarchy(view.id, row0.id, "Plain", "meta");
		await sources[kind].make(row0);
		document.querySelector<HTMLElement>(".atlas-hierarchy-add")?.click();
		await vi.advanceTimersByTimeAsync(1);
		setNameTo("Boats");
		await fillCsv("Notes/boats.csv");
		modalButton("Create").click();
		await settle();
		const snapshot = (name: string) => JSON.stringify(stored(row0).find((h) => h.name === name));
		const before = [snapshot("Plain"), snapshot("Boats")];
		sources[kind].lose();
		await editWithMode(row0, "merge");
		expect([snapshot("Plain"), snapshot("Boats")]).toEqual(before);
	});

	it("Folder: Edit re-points the hierarchy, saves its Fill mode and refreshes its rows from the new folder", async () => {
		app.vault.seedFile("Notes/Gamma.md");
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Src");
		pickType("folder");
		typeInto(row("Folder").querySelector("input")!, "Projects");
		modalButton("Create").click();
		await settle();
		const childRefs = () => (src(row0).children ?? []).map((c) => c.ref?.path).sort();
		expect(childRefs()).toEqual(expect.arrayContaining(["Projects/Alpha.md", "Projects/Beta.md"]));

		await openEdit(row0, "Src");
		expect(row("Folder").querySelector("input")!.value).toBe("Projects"); // pre-filled
		typeInto(row("Folder").querySelector("input")!, "Notes");
		selectIn("Fill mode", "append");
		modalButton("Save").click();
		await settle();
		expect(modals()).toHaveLength(0);
		expect(src(row0).folderSource).toMatchObject({ path: "Notes", location: "inside", mode: "append" });
		expect(childRefs()).toEqual(expect.arrayContaining(["Notes/Gamma.md"]));
		expect(src(row0).type).toBe("folder");
	});
});

describe("Pressing Create twice quickly makes one hierarchy", () => {
	it("Meta: two clicks in the same tick", async () => {
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Twice");
		const create = modalButton("Create");
		create.click();
		create.click();
		await settle();
		expect(names(row0).filter((n) => n === "Twice")).toHaveLength(1);
		expect(stored(row0)).toHaveLength(1);
	});

	it("API: a second click while the fetch is still running neither sends a second request nor makes a second hierarchy", async () => {
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Apps");
		await fillApi("https://example.test/apps");
		let release: (v: { status: number; text: string }) => void = () => {};
		requestMock.mockImplementation(() => new Promise((resolve) => (release = resolve)));
		const callsBefore = requestMock.mock.calls.length;
		const create = modalButton("Create");
		create.click();
		await vi.advanceTimersByTimeAsync(1);
		create.click();
		modalButton("Create")?.click();
		await vi.advanceTimersByTimeAsync(1);
		expect(requestMock.mock.calls.length - callsBefore).toBe(1);
		release({ status: 200, text: sampleApi });
		await settle();
		expect(stored(row0).filter((h) => h.name === "Apps")).toHaveLength(1);
		expect(modals()).toHaveLength(0);
	});
});

describe("A source that fails at Create keeps the modal open with the reason and creates nothing", () => {
	it("a CSV file that is gone by the time Create is pressed", async () => {
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Boats");
		await fillCsv("Notes/boats.csv");
		const gone = app.vault.getAbstractFileByPath("Notes/boats.csv")!;
		await app.vault.delete(gone);
		modalButton("Create").click();
		await settle();
		expect(modals()).toHaveLength(1);
		expect(message().textContent).not.toBe("");
		expect(nameBox().value).toBe("Boats");
		expect(stored(row0)).toEqual([]);
		expect(JSON.stringify(vm.getViews())).not.toContain("Boats");
	});

	it("a CSV path that names no file: Load sample says so, Create stays disabled and nothing is made", async () => {
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Boats");
		pickType("csv");
		typeInto(row("CSV file").querySelector("input")!, "Notes/nothing.csv");
		modalButton("Load sample").click();
		await settle();
		expect(Notice.instances.map((n) => n.message)).toContain("Atlas: file not found.");
		expect(modalButton("Create").disabled).toBe(true);
		modalButton("Create").click();
		await settle();
		expect(modals()).toHaveLength(1);
		expect(nameBox().value).toBe("Boats");
		expect(stored(row0)).toEqual([]);
	});

	it("a note with no table: Load sample says so, Create stays disabled and nothing is made", async () => {
		app.vault.seedFile("Notes/plain.md");
		vaultContents().set("Notes/plain.md", "# Plain\n\nNo table here.\n");
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Crew");
		pickType("markdown-table");
		typeInto(row("Markdown file").querySelector("input")!, "Notes/plain.md");
		modalButton("Load sample").click();
		await settle();
		expect(Notice.instances.map((n) => n.message)).toContain("Atlas: no markdown table found in this file.");
		expect(modalButton("Create").disabled).toBe(true);
		modalButton("Create").click();
		await settle();
		expect(modals()).toHaveLength(1);
		expect(nameBox().value).toBe("Crew");
		expect(stored(row0)).toEqual([]);
		expect(JSON.stringify(vm.getViews())).not.toContain("Crew");
	});

	it("a note that is gone by the time Create is pressed keeps the modal open and makes nothing", async () => {
		app.vault.seedFile("Notes/crew.md");
		vaultContents().set("Notes/crew.md", crewNote(["c1", "Ada"]));
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Crew");
		await fillMarkdownTable("Notes/crew.md");
		await app.vault.delete(app.vault.getAbstractFileByPath("Notes/crew.md")!);
		modalButton("Create").click();
		await settle();
		expect(modals()).toHaveLength(1);
		expect(message().textContent).toContain("File not found");
		expect(nameBox().value).toBe("Crew");
		expect(stored(row0)).toEqual([]);
	});

	it("a failed Create can be retried once the source is back, and then makes exactly one hierarchy", async () => {
		const row0 = boatIdeas();
		await clickPlus(row0);
		setNameTo("Apps");
		await fillApi("https://example.test/apps");
		requestMock.mockImplementation(async () => ({ status: 404, text: "nope" }));
		modalButton("Create").click();
		await settle();
		expect(stored(row0)).toEqual([]);
		requestMock.mockImplementation(async () => ({ status: 200, text: sampleApi }));
		modalButton("Create").click();
		await settle();
		expect(modals()).toHaveLength(0);
		expect(stored(row0).filter((h) => h.name === "Apps")).toHaveLength(1);
	});
});
