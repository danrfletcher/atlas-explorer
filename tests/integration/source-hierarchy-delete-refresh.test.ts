import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { App, Menu, Notice, Platform } from "obsidian";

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
import { DISK_HIERARCHY_ID, flatChildren, sourceStoreKey } from "../../src/hierarchies";
import type { Hierarchy, UnitRef, View, ViewNode } from "../../src/types";
import { modals } from "../helpers";

/** PR-11 (G4, G9, G11; GP10 second half; E13; F2, F4): a sourced hierarchy's own right-click in the real popup
 * (`openHierarchyPopupFor`): Refresh now and Delete, with the real `ViewsManager`, the real API / CSV / Markdown
 * Table controllers and the device-local stores. Only the right-click `Menu` is recorded, and HTTP is mocked at
 * `api-request-obsidian`: no network. */

type Proto = Record<string, (...args: unknown[]) => unknown>;
const proto = AtlasExplorerView.prototype as unknown as Proto;
const requestMock = vi.mocked(obsidianRequestImpl);
const boatsCsv = readFileSync("tests/fixtures/boats.csv", "utf8");
const sampleApi = readFileSync("tests/fixtures/sample-api.json", "utf8");

const BOAT_IDEAS: UnitRef = { kind: "file", path: "Notes/Boat ideas.md" };
const MODULE: UnitRef = { kind: "folder", path: "FDE Play" };

let app: App;
let vm: ViewsManager;
let view: View;
let headers: ApiHeadersStore;
let paths: FolderSourcePathStore;
let flushSave: ReturnType<typeof vi.fn>;
let forgetState: ReturnType<typeof vi.fn>;
let fake: Record<string, unknown>;
let menus: Menu[];

const vaultContents = () => (app.vault as unknown as { contents: Map<string, string> }).contents;
const crewNote = (...people: [string, string][]) => `# Crew\n\n| id | name |\n| --- | --- |\n${people.map(([id, name]) => `| ${id} | ${name} |\n`).join("")}`;
const vaultFiles = (): string[] => app.vault.getFiles().map((f) => f.path).sort();

beforeEach(() => {
	vi.useFakeTimers();
	app = new App();
	app.vault.seedFolder("FDE Play");
	app.vault.seedFolder("Notes");
	app.vault.seedFolder("Projects");
	for (const name of ["Alpha.md", "Beta.md"]) app.vault.seedFile(`Projects/${name}`);
	app.vault.seedFile("Notes/Boat ideas.md");
	app.vault.seedFile("Notes/boats.csv");
	app.vault.seedFile("Notes/crew.md");
	vaultContents().set("Notes/boats.csv", boatsCsv);
	vaultContents().set("Notes/crew.md", crewNote(["c1", "Ada"], ["c2", "Bo"]));
	vm = new ViewsManager(app, [], "", () => {});
	view = vm.getViews()[0];
	headers = new ApiHeadersStore(app as never);
	paths = new FolderSourcePathStore(app as never);
	flushSave = vi.fn(async () => {});
	forgetState = vi.fn();
	const plugin = {
		app,
		viewsManager: vm,
		flushSave,
		apiHeadersStore: headers,
		folderSourcePathStore: paths,
		apiSourceController: new ApiSourceController(),
		csvSourceController: new CsvSourceController(),
		markdownTableSourceController: new MarkdownTableSourceController(),
		forgetDeviceLocalSourceState: forgetState,
		isShowHiddenInModule: () => false,
		setShowHiddenInModule: vi.fn(),
	};
	fake = { plugin, queueRender: vi.fn(), openHierarchyModals: [], openConfirmDeleteModals: [] };
	for (const name of ["openHierarchyModal", "createHierarchyFromModal", "saveHierarchyFromModal", "refreshApiSource", "refreshCsvSource", "refreshMarkdownTableSource", "refreshFolderSource", "refreshHierarchyNow"]) {
		fake[name] = proto[name];
	}
	menus = [];
	vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		menus.push(this);
	});
	requestMock.mockReset();
	requestMock.mockImplementation(async () => ({ status: 200, text: sampleApi }));
	Notice.reset();
	Platform.isMobile = false;
});

afterEach(async () => {
	Platform.isMobile = false;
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
const src = (n: ViewNode, name = "Src") => stored(n).find((h) => h.name === name)!;
const labels = (n: ViewNode, name = "Src") => (src(n, name).apiCache?.rows ?? []).map((r) => r.label);

async function openPopup(n: ViewNode): Promise<void> {
	const anchor = document.body.createDiv({ cls: "atlas-chevron" });
	(proto.openHierarchyPopupFor as unknown as (...a: unknown[]) => void).call(fake, node(n), view, anchor);
	await vi.advanceTimersByTimeAsync(1);
}
const entryEl = (name: string) =>
	Array.from(document.querySelectorAll<HTMLElement>(".atlas-hierarchy-entry")).find((el) => el.querySelector(".atlas-hierarchy-label")?.textContent === name)!;
const rightClick = (el: Element) => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
const menuTitles = () => menus.at(-1)!.titles();
const clickMenuItem = (title: string) => menus.at(-1)!.items.find((i) => i.title === title)!.clickHandler!();
const button = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>(".modal button")).find((b) => b.textContent === label)!;
const dialogText = () => modals().at(-1)!.textContent ?? "";

async function popupAction(n: ViewNode, hierarchy: string, title: string): Promise<void> {
	await openPopup(n);
	rightClick(entryEl(hierarchy));
	clickMenuItem(title);
	await settle();
}

const boatIdeas = (): ViewNode => vm.placeUnit(view.id, BOAT_IDEAS, null)!;

/** Makes one sourced hierarchy called "Src" on the row, of each type, through the real + modal. */
const makers = {
	csv: (row0: ViewNode) => makeSourced(row0, "csv", () => fillPath("CSV file", "Notes/boats.csv", true)),
	api: (row0: ViewNode) =>
		makeSourced(row0, "api", async () => {
			typeInto(row("URL").querySelector("input")!, "https://example.test/apps");
			button("Fetch sample").click();
			await settle();
			drop(0, "id");
			drop(1, "name");
		}),
	"markdown-table": (row0: ViewNode) => makeSourced(row0, "markdown-table", () => fillPath("Markdown file", "Notes/crew.md", false)),
	folder: (row0: ViewNode) =>
		makeSourced(row0, "folder", async () => {
			typeInto(row("Folder").querySelector("input")!, "Projects");
		}),
} as const;
type Kind = keyof typeof makers;
const kinds = Object.keys(makers) as Kind[];

function typeInto(el: HTMLInputElement, value: string): void {
	el.value = value;
	el.dispatchEvent(new Event("input", { bubbles: true }));
}
function row(name: string): HTMLElement {
	const found = Array.from(document.querySelectorAll<HTMLElement>(".modal .setting-item")).find((el) => el.querySelector(".setting-item-name")?.textContent === name);
	if (!found) throw new Error(`no setting row "${name}"`);
	return found;
}
function drop(zoneIndex: number, field: string): void {
	const zone = document.querySelectorAll<HTMLElement>(".modal .atlas-api-drop-zone")[zoneIndex];
	const evt = new Event("drop", { bubbles: true, cancelable: true });
	Object.defineProperty(evt, "dataTransfer", { value: { getData: () => field } });
	zone.dispatchEvent(evt);
}
async function fillPath(settingName: string, path: string, _csv: boolean): Promise<void> {
	typeInto(row(settingName).querySelector("input")!, path);
	button("Load sample").click();
	await settle();
	drop(0, "id");
	drop(1, "name");
}
async function makeSourced(row0: ViewNode, type: string, fill: () => Promise<void>): Promise<void> {
	await openPopup(row0);
	document.querySelector<HTMLElement>(".atlas-hierarchy-add")!.click();
	await vi.advanceTimersByTimeAsync(1);
	typeInto(document.querySelector<HTMLInputElement>("input.atlas-hierarchy-modal-name")!, "Src");
	const select = document.querySelector<HTMLSelectElement>(".modal select")!;
	select.value = type;
	select.dispatchEvent(new Event("change", { bubbles: true }));
	await fill();
	button("Create").click();
	await settle();
	closeHierarchyPopup();
}

describe("G11: Refresh now is on a sourced hierarchy's right-click, for all four types, never on Meta or Disk", () => {
	it.each(kinds)("%s: Refresh now and Delete are offered; Meta and Disk have no Refresh now, and Disk no Delete", async (kind) => {
		const row0 = boatIdeas();
		vm.createHierarchy(view.id, row0.id, "Plain", "meta");
		await makers[kind](row0);
		await openPopup(row0);
		rightClick(entryEl("Src"));
		expect(menuTitles()).toContain("Refresh now");
		expect(menuTitles()).toContain("Delete");
		rightClick(entryEl("Plain"));
		expect(menuTitles()).not.toContain("Refresh now");
		expect(menuTitles()).toContain("Delete");
	});

	it("Disk's right-click has neither Refresh now nor Delete, and no route deletes it", async () => {
		const mod = vm.placeUnit(view.id, MODULE, null)!;
		vm.createHierarchy(view.id, mod.id, "Plain", "meta");
		await openPopup(mod);
		rightClick(entryEl("Disk"));
		expect(menuTitles()).not.toContain("Refresh now");
		expect(menuTitles()).not.toContain("Delete");
		expect(vm.deleteHierarchy(view.id, mod.id, DISK_HIERARCHY_ID)).toBeNull();
		expect(vm.describeHierarchyDelete(view.id, mod.id, DISK_HIERARCHY_ID)).toBeNull();
		expect(names(mod)).toContain("Disk");
	});

	it("API: Refresh now fetches again with the trigger 'manual', for this hierarchy only", async () => {
		const row0 = boatIdeas();
		await makers.api(row0);
		const before = requestMock.mock.calls.length;
		requestMock.mockImplementation(async () => ({ status: 200, text: JSON.stringify([...JSON.parse(sampleApi), { id: "new", name: "Newcomer" }]) }));
		await popupAction(row0, "Src", "Refresh now");
		expect(requestMock.mock.calls.length).toBe(before + 1);
		expect(labels(row0)).toContain("Newcomer");
	});

	it("API on mobile: shows the notice and fetches nothing", async () => {
		const row0 = boatIdeas();
		await makers.api(row0);
		const before = requestMock.mock.calls.length;
		Platform.isMobile = true;
		await popupAction(row0, "Src", "Refresh now");
		expect(requestMock.mock.calls.length).toBe(before);
		expect(Notice.instances.map((n) => n.message)).toContain("Refreshing isn't available on mobile — showing cached rows.");
	});

	it("CSV: Refresh now re-reads the file", async () => {
		const row0 = boatIdeas();
		await makers.csv(row0);
		expect(labels(row0)).toHaveLength(12);
		vaultContents().set("Notes/boats.csv", `${boatsCsv.trimEnd()}\nb99,Brand new\n`);
		await popupAction(row0, "Src", "Refresh now");
		expect(labels(row0)).toHaveLength(13);
		expect(labels(row0)).toContain("Brand new");
	});

	it("Markdown Table: Refresh now re-reads the table", async () => {
		const row0 = boatIdeas();
		await makers["markdown-table"](row0);
		vaultContents().set("Notes/crew.md", crewNote(["c1", "Ada"], ["c2", "Bo"], ["c3", "Cy"]));
		await popupAction(row0, "Src", "Refresh now");
		expect(labels(row0)).toEqual(["Ada", "Bo", "Cy"]);
	});

	it("Folder: Refresh now picks up a file added to the folder since", async () => {
		const row0 = boatIdeas();
		await makers.folder(row0);
		const managed = () => flatChildren(node(row0)).map((n) => n.ref?.path);
		expect(managed()).toEqual(["Projects/Alpha.md", "Projects/Beta.md"]);
		app.vault.seedFile("Projects/Gamma.md");
		await popupAction(row0, "Src", "Refresh now");
		expect(managed()).toContain("Projects/Gamma.md");
	});

	it("Refresh now of one hierarchy leaves a second sourced hierarchy of the row alone", async () => {
		const row0 = boatIdeas();
		await makers.csv(row0);
		stored(row0)[0].name = "Boats";
		await makers["markdown-table"](row0);
		vaultContents().set("Notes/boats.csv", `${boatsCsv.trimEnd()}\nb99,Brand new\n`);
		await popupAction(row0, "Src", "Refresh now");
		expect(labels(row0, "Boats")).toHaveLength(12); // the CSV one did not re-read
	});
});

describe("E13: a refresh from the popup follows the hierarchy's own Fill mode after a row vanished", () => {
	const vanish = {
		api: () => requestMock.mockImplementation(async () => ({ status: 200, text: JSON.stringify(JSON.parse(sampleApi).slice(0, 1)) })),
		csv: () => vaultContents().set("Notes/boats.csv", boatsCsv.split("\n").slice(0, 2).join("\n") + "\n"),
		"markdown-table": () => vaultContents().set("Notes/crew.md", crewNote(["c1", "Ada"])),
	} as const;
	const sourceOf = (h: Hierarchy) => h.apiSource ?? h.csvSource ?? h.markdownTableSource!;

	it.each(Object.keys(vanish) as (keyof typeof vanish)[])("%s, Merge: the vanished row is kept as 'not found', with its status and note", async (kind) => {
		const row0 = boatIdeas();
		await makers[kind](row0);
		const h = src(row0);
		sourceOf(h).mode = "merge";
		const [firstId, secondId] = h.apiItemOrder!;
		h.apiItemState![secondId].explicitStatusId = "done";
		h.apiItemState![secondId].noteRef = { kind: "file", path: "Notes/Boat ideas.md" };
		vanish[kind]();
		await popupAction(row0, "Src", "Refresh now");
		await settle();
		expect(src(row0).apiItemOrder).toContain(firstId);
		expect(src(row0).apiItemState![secondId]).toMatchObject({ notFound: true, explicitStatusId: "done", noteRef: { kind: "file", path: "Notes/Boat ideas.md" } });
	});

	it.each(Object.keys(vanish) as (keyof typeof vanish)[])("%s, Overwrite: the vanished row is deleted", async (kind) => {
		const row0 = boatIdeas();
		await makers[kind](row0);
		const total = src(row0).apiItemOrder!.length;
		sourceOf(src(row0)).mode = "overwrite";
		sourceOf(src(row0)).confirmBeforeDelete = false;
		vanish[kind]();
		await popupAction(row0, "Src", "Refresh now");
		await settle();
		expect(src(row0).apiItemOrder!.length).toBeLessThan(total);
		expect(Object.values(src(row0).apiItemState ?? {}).filter((s) => s.notFound)).toHaveLength(0);
	});
});

describe("G4 (GP10, second half): deleting a sourced hierarchy deletes its rows, statuses and notes", () => {
	async function boatsWithStatuses(): Promise<ViewNode> {
		const row0 = boatIdeas();
		await makers.csv(row0);
		const h = src(row0);
		h.name = "Boats";
		for (const id of h.apiItemOrder!.slice(0, 3)) h.apiItemState![id].explicitStatusId = "done";
		return row0;
	}

	it("GP10: the confirmation says '12 rows, 3 with statuses'; after Delete the rows are gone and the row has no hierarchy", async () => {
		const row0 = await boatsWithStatuses();
		const files = vaultFiles();
		await popupAction(row0, "Boats", "Delete");
		expect(modals()).toHaveLength(1);
		expect(dialogText()).toContain("12 rows, 3 with statuses");
		expect(dialogText()).not.toContain("placed");
		expect(names(row0)).toContain("Boats"); // not yet
		button("Delete").click();
		await settle();
		expect(names(row0)).toEqual([]);
		expect(node(row0).hierarchies).toBeUndefined();
		expect(node(row0).shownHierarchyId).toBeUndefined();
		expect(flushSave).toHaveBeenCalled();
		expect(vaultFiles()).toEqual(files); // F2: nothing on disk
	});

	it("Cancel changes nothing: rows, statuses and the shown hierarchy stay", async () => {
		const row0 = await boatsWithStatuses();
		const before = JSON.stringify(vm.getViews());
		await popupAction(row0, "Boats", "Delete");
		button("Cancel").click();
		await settle();
		expect(modals()).toHaveLength(0);
		expect(JSON.stringify(vm.getViews())).toBe(before);
	});

	it("a second Delete on the same hierarchy while its confirmation is open opens no second dialog, and Delete acts once", async () => {
		const row0 = await boatsWithStatuses();
		await openPopup(row0);
		rightClick(entryEl("Boats"));
		clickMenuItem("Delete");
		clickMenuItem("Delete");
		await settle();
		expect(modals()).toHaveLength(1);
		const savesBefore = flushSave.mock.calls.length;
		button("Delete").click();
		await settle();
		expect(flushSave.mock.calls.length).toBe(savesBefore + 1);
		expect(names(row0)).toEqual([]);
	});

	it("a Delete after the confirmation was cancelled asks again", async () => {
		const row0 = await boatsWithStatuses();
		await popupAction(row0, "Boats", "Delete");
		button("Cancel").click();
		await settle();
		await popupAction(row0, "Boats", "Delete");
		expect(modals()).toHaveLength(1);
	});

	it.each(kinds)("%s: Delete always asks, deletes the hierarchy, and leaves a Meta hierarchy beside it with its items", async (kind) => {
		const row0 = boatIdeas();
		const meta = vm.createHierarchy(view.id, row0.id, "Plain", "meta");
		expect(meta).toBeTruthy();
		const plainId = vm.getHierarchyEntries(view.id, row0.id).find((e) => e.name === "Plain")!.id;
		vm.switchHierarchy(view.id, row0.id, plainId);
		vm.placeUnit(view.id, { kind: "file", path: "Projects/Alpha.md" }, row0.id);
		await makers[kind](row0);
		const files = vaultFiles();
		expect(node(row0).shownHierarchyId).toBe(src(row0).id);
		await popupAction(row0, "Src", "Delete");
		expect(modals()).toHaveLength(1);
		button("Delete").click();
		await settle();
		expect(names(row0)).toEqual(["Plain"]);
		expect(node(row0).shownHierarchyId).toBe(plainId); // falls back by the PR-2 rule
		expect(flatChildren(node(row0)).map((n) => n.ref?.path)).toEqual(["Projects/Alpha.md"]);
		expect(vaultFiles()).toEqual(files);
	});

	it("API: Delete drops the headers entry; nothing else's headers go", async () => {
		const row0 = boatIdeas();
		await makers.api(row0);
		const key = sourceStoreKey(node(row0), src(row0));
		headers.set(key, [{ key: "Authorization", value: "Bearer t" }]);
		headers.set("other-row", [{ key: "X", value: "y" }]);
		await popupAction(row0, "Src", "Delete");
		button("Delete").click();
		await settle();
		expect(headers.get(key)).toEqual([]);
		expect(headers.get("other-row")).toEqual([{ key: "X", value: "y" }]);
		expect(JSON.stringify(vm.getViews())).not.toContain("Bearer");
	});

	it("an Outside-Vault Folder hierarchy: Delete drops the stored path, and says so", async () => {
		const row0 = boatIdeas();
		const made = vm.createSourcedHierarchy(view.id, row0.id, { id: "h-out", name: "Out", type: "folder", children: [], folderSource: { location: "outside", path: "", showFiles: true, showFolders: true } });
		expect(made.ok).toBe(true);
		paths.set(row0.id, "/Volumes/External/Notes");
		await popupAction(row0, "Out", "Delete");
		expect(dialogText()).toContain("saved headers and folder path on this device are deleted");
		button("Delete").click();
		await settle();
		expect(paths.get(row0.id)).toBe("");
		expect(names(row0)).toEqual([]);
	});

	it("Folder: items placed under its rows go to the inbox and are counted; a row dragged out earlier (plain Meta) and its child stay", async () => {
		const row0 = boatIdeas();
		await makers.folder(row0);
		const [alpha, beta] = flatChildren(node(row0));
		// An item placed under a managed row, and a row the user placed outside the source (a plain row, not managed).
		vm.placeUnit(view.id, { kind: "file", path: "Notes/crew.md" }, alpha.id);
		const draggedOut = vm.placeUnit(view.id, { kind: "file", path: "Notes/boats.csv" }, null)!;
		vm.placeUnit(view.id, { kind: "file", path: "Notes/Elsewhere.md" }, draggedOut.id);
		expect(beta.folderSourceManaged).toBe(true);
		const files = vaultFiles();

		await popupAction(row0, "Src", "Delete");
		expect(dialogText()).toContain("2 rows");
		expect(dialogText()).toContain("1 placed item goes to the inbox");
		button("Delete").click();
		await settle();

		expect(names(row0)).toEqual([]);
		expect(vm.isPlaced(view.id, { kind: "file", path: "Notes/crew.md" })).toBe(false); // back in the inbox
		expect(vm.getNode(view.id, draggedOut.id)).toBeTruthy();
		expect(vm.isPlaced(view.id, { kind: "file", path: "Notes/Elsewhere.md" })).toBe(true);
		expect(vm.getNode(view.id, alpha.id)).toBeNull();
		expect(vaultFiles()).toEqual(files);
	});
});

describe("E13: a refresh that outlives its hierarchy writes nothing back", () => {
	it("an API refresh in flight when its hierarchy is deleted leaves the row with no hierarchy and no rows", async () => {
		const row0 = boatIdeas();
		await makers.api(row0);
		const holder = src(row0);
		let release!: () => void;
		requestMock.mockImplementation(() => new Promise((resolve) => (release = () => resolve({ status: 200, text: sampleApi }))));
		await openPopup(row0);
		rightClick(entryEl("Src"));
		clickMenuItem("Refresh now");
		await vi.advanceTimersByTimeAsync(1);
		closeHierarchyPopup();

		expect(vm.deleteHierarchy(view.id, row0.id, holder.id)).not.toBeNull();
		release();
		await settle();

		expect(node(row0).hierarchies).toBeUndefined();
		expect(holder.apiCache).toBeUndefined();
		expect(holder.apiItemState).toBeUndefined();
		expect(JSON.stringify(vm.getViews())).not.toContain("Docker");
	});

	it("a Folder-watch refresh after the hierarchy is deleted resurrects no rows", async () => {
		const row0 = boatIdeas();
		await makers.folder(row0);
		const id = src(row0).id;
		vm.deleteHierarchy(view.id, row0.id, id);
		app.vault.seedFile("Projects/Late.md");
		expect(vm.refreshFolderSource(view.id, row0.id)).toBe(false);
		expect(node(row0).hierarchies).toBeUndefined();
		expect(flatChildren(node(row0))).toEqual([]);
	});
});

describe("F4/G11: nothing keeps rows after the hierarchy goes, and no Detach or row-level data-source route is left", () => {
	const walk = (dir: string): string[] =>
		readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
	const sources = walk("src").filter((f) => f.endsWith(".ts"));

	it("no menu item, command or setting is titled Detach, Data source… or Remove data source", () => {
		const offenders = sources.filter((f) => /(setTitle|setName|name:)\s*\(?\s*["'`](Detach|Remove data source|Data source…)/.test(readFileSync(f, "utf8")));
		expect(offenders).toEqual([]);
	});

	it("no setter removes a source: the four setters take a config, not undefined", () => {
		const text = readFileSync("src/views.ts", "utf8");
		for (const name of ["setApiSource", "setCsvSource", "setMarkdownTableSource", "setFolderSource"]) {
			const sig = text.match(new RegExp(`\\t${name}\\(([^)]*)\\)`))![1];
			expect(sig, name).not.toMatch(/\| undefined/);
		}
	});
});
