import { vi } from "vitest";
import { readFileSync } from "node:fs";
import { App, Menu, Notice, Platform } from "obsidian";
import { obsidianRequestImpl } from "../src/api-request-obsidian";
import { AtlasExplorerView } from "../src/explorer-view";
import { closeHierarchyPopup } from "../src/hierarchy-popup";
import { ViewsManager } from "../src/views";
import { ApiHeadersStore } from "../src/api-headers-store";
import { FolderSourcePathStore } from "../src/folder-source-path-store";
import { ApiSourceController } from "../src/api-source-controller";
import { CsvSourceController } from "../src/csv-source-controller";
import { MarkdownTableSourceController } from "../src/markdown-table-source-controller";
import type { Hierarchy, View, ViewNode } from "../src/types";

/** A small rig for the PR-11 tests that drive a sourced hierarchy's own right-click in the real hierarchy popup
 * (`openHierarchyPopupFor`: Refresh now and Delete) with the real `ViewsManager`, the real API / CSV / Markdown Table
 * controllers and the device-local stores, over the in-memory mock vault. The test file must
 * `vi.mock("../../src/api-request-obsidian", ...)` (HTTP is mocked there: no network) and use fake timers. Only the
 * right-click `Menu` is recorded. A hierarchy is made with `ViewsManager.createSourcedHierarchy` from a draft and then
 * loaded by the popup's own Refresh now, so no + modal is needed. */

type Proto = Record<string, (...args: unknown[]) => unknown>;
const proto = AtlasExplorerView.prototype as unknown as Proto;

export type SourceKind = "api" | "csv" | "markdown-table" | "folder";
export const SOURCE_KINDS: SourceKind[] = ["api", "csv", "markdown-table", "folder"];
export type FillMode = "append" | "merge" | "overwrite";

export const requestMock = vi.mocked(obsidianRequestImpl);
export const BOATS_CSV = readFileSync("tests/fixtures/boats.csv", "utf8");
export const SAMPLE_API = readFileSync("tests/fixtures/sample-api.json", "utf8");
export const BOAT_IDEAS = { kind: "file", path: "Notes/Boat ideas.md" } as const;
export const crewNote = (...people: [string, string][]): string =>
	`# Crew\n\n| id | name |\n| --- | --- |\n${people.map(([id, name]) => `| ${id} | ${name} |\n`).join("")}`;

export interface PopupRig {
	app: App;
	vm: ViewsManager;
	view: View;
	row: ViewNode;
	headers: ApiHeadersStore;
	paths: FolderSourcePathStore;
	flushSave: ReturnType<typeof vi.fn>;
	menus: Menu[];
	/** Every `ViewsManager.onChange` call since the last `listener.mockClear()`: the explorer repaints once per call. */
	listener: ReturnType<typeof vi.fn>;
	vaultFiles: () => string[];
	vaultContents: () => Map<string, string>;
}

/** Sets up the vault (Notes, Projects, FDE Play), the row `Boat ideas` placed in the Default view, and the spies. */
export function setupPopupRig(): PopupRig {
	const app = new App();
	app.vault.seedFolder("FDE Play");
	app.vault.seedFolder("Notes");
	app.vault.seedFolder("Projects");
	for (const name of ["Alpha.md", "Beta.md"]) app.vault.seedFile(`Projects/${name}`);
	app.vault.seedFile("Notes/Boat ideas.md");
	app.vault.seedFile("Notes/boats.csv");
	app.vault.seedFile("Notes/crew.md");
	const contents = () => (app.vault as unknown as { contents: Map<string, string> }).contents;
	contents().set("Notes/boats.csv", BOATS_CSV);
	contents().set("Notes/crew.md", crewNote(["c1", "Ada"], ["c2", "Bo"]));
	const vm = new ViewsManager(app, [], "", () => {});
	const view = vm.getViews()[0];
	const row = vm.placeUnit(view.id, BOAT_IDEAS, null)!;
	const headers = new ApiHeadersStore(app as never);
	const paths = new FolderSourcePathStore(app as never);
	const flushSave = vi.fn(async () => {});
	const listener = vi.fn();
	vm.onChange(listener);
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
	const fake: Record<string, unknown> = { plugin, queueRender: vi.fn(), openHierarchyModals: [], openConfirmDeleteModals: [] };
	for (const name of ["openHierarchyPopupFor", "refreshApiSource", "refreshCsvSource", "refreshMarkdownTableSource", "refreshFolderSource", "refreshHierarchyNow"]) {
		fake[name] = proto[name];
	}
	const menus: Menu[] = [];
	vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		menus.push(this);
	});
	requestMock.mockReset();
	requestMock.mockImplementation(async () => ({ status: 200, text: SAMPLE_API }));
	Notice.reset();
	Platform.isMobile = false;
	const rig: PopupRig = {
		app,
		vm,
		view,
		row,
		headers,
		paths,
		flushSave,
		menus,
		listener,
		vaultFiles: () => app.vault.getFiles().map((f) => f.path).sort(),
		vaultContents: contents,
	};
	rigFakes.set(rig, fake);
	return rig;
}

const rigFakes = new WeakMap<PopupRig, Record<string, unknown>>();

/** Closes the popup and any dialog the test left open, and restores the spies. Call from `afterEach`. */
export async function teardownPopupRig(): Promise<void> {
	Platform.isMobile = false;
	closeHierarchyPopup();
	for (const close of Array.from(document.querySelectorAll<HTMLElement>(".modal-close-button"))) close.click();
	await vi.advanceTimersByTimeAsync(5);
	vi.useRealTimers();
	vi.restoreAllMocks();
	document.body.replaceChildren();
}

export const settle = async (): Promise<void> => {
	await vi.advanceTimersByTimeAsync(5);
};

/** The draft of a sourced hierarchy called `name`, of each type, reading the rig's fixtures. */
export function draftFor(kind: SourceKind, name: string, mode: FillMode = "merge"): Hierarchy {
	const mapping = { idField: "id", labelField: "name" };
	const base = { id: `h-${kind}-${name}`, name, children: [] as ViewNode[] };
	switch (kind) {
		case "api":
			return { ...base, type: "api", apiSource: { type: "api", url: "https://example.test/apps", method: "GET", mapping, mode, refreshOnViewLoad: false } };
		case "csv":
			return { ...base, type: "csv", csvSource: { type: "csv", path: "Notes/boats.csv", mapping, mode } };
		case "markdown-table":
			return { ...base, type: "markdown-table", markdownTableSource: { type: "markdown-table", path: "Notes/crew.md", tableIndex: 0, mapping, mode } };
		case "folder":
			return { ...base, type: "folder", folderSource: { type: "folder", location: "inside", path: "Projects", showFiles: true, showFolders: false, mode } };
	}
}

export const node = (rig: PopupRig): ViewNode => rig.vm.getNode(rig.view.id, rig.row.id)!;
export const stored = (rig: PopupRig): Hierarchy[] => (node(rig).hierarchies ?? []) as Hierarchy[];
export const hierarchyNamed = (rig: PopupRig, name: string): Hierarchy => stored(rig).find((h) => h.name === name)!;

export async function openPopup(rig: PopupRig): Promise<void> {
	const anchor = document.body.createDiv({ cls: "atlas-chevron" });
	(proto.openHierarchyPopupFor as unknown as (...a: unknown[]) => void).call(rigFakes.get(rig), node(rig), rig.view, anchor);
	await vi.advanceTimersByTimeAsync(1);
}

export const entryEl = (name: string): HTMLElement =>
	Array.from(document.querySelectorAll<HTMLElement>(".atlas-hierarchy-entry")).find((el) => el.querySelector(".atlas-hierarchy-label")?.textContent === name)!;
export const rightClick = (el: Element): boolean => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
export const menuTitles = (rig: PopupRig): string[] => rig.menus.at(-1)!.titles();
export const clickMenuItem = (rig: PopupRig, title: string): unknown => rig.menus.at(-1)!.items.find((i) => i.title === title)!.clickHandler!();
export const dialogButton = (label: string): HTMLButtonElement | undefined =>
	Array.from(document.querySelectorAll<HTMLButtonElement>(".modal button")).find((b) => b.textContent === label);
export const dialogText = (): string => Array.from(document.querySelectorAll<HTMLElement>(".modal")).at(-1)?.textContent ?? "";

/** Opens the popup on the row, right-clicks the hierarchy `name` and clicks the menu entry `title`. */
export async function popupAction(rig: PopupRig, name: string, title: string): Promise<void> {
	await openPopup(rig);
	rightClick(entryEl(name));
	clickMenuItem(rig, title);
	await settle();
}

/** Makes the sourced hierarchy `name` of `kind` on the row (shown, per `createSourcedHierarchy`) and loads its rows
 * with the popup's own Refresh now. Throws if the draft is refused. */
export async function addSourced(rig: PopupRig, kind: SourceKind, name = "Src", mode: FillMode = "merge"): Promise<Hierarchy> {
	const made = rig.vm.createSourcedHierarchy(rig.view.id, rig.row.id, draftFor(kind, name, mode));
	if (!made.ok) throw new Error(made.message);
	await popupAction(rig, name, "Refresh now");
	closeHierarchyPopup();
	return hierarchyNamed(rig, name);
}
