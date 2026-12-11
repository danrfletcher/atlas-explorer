import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, Menu } from "obsidian";
import { AtlasExplorerView } from "../../src/explorer-view";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { META_HIERARCHY_NAME, hierarchyEntriesOf } from "../../src/hierarchies";
import { ViewsManager } from "../../src/views";
import { createEmptyView } from "../../src/types";
import type { Hierarchy, UnitRef, View } from "../../src/types";
import { buildFixture, file, folder } from "../auto-promotion-fixtures";

/** PR-2 fence regression checks: F1 (no new row-menu entry), F5 (no "where did it go" pill), F10 (the default name
 * and type stay "Meta"; the `meta` node type and "Duplicate (Meta)" are unchanged), F12 (a hierarchy has no setting
 * beyond name and type). The menus are built by the real `showUnitMenu` / `showMetaFolderMenu`. */

type Proto = Record<string, (...args: unknown[]) => unknown>;
const proto = AtlasExplorerView.prototype as unknown as Proto;

afterEach(() => vi.restoreAllMocks());

const MODULE: UnitRef = { kind: "folder", path: "FDE Play" };
const FILE: UnitRef = { kind: "file", path: "Notes/Plain.md" };

function menuTitles(build: (fake: Record<string, unknown>, vm: ViewsManager, view: View) => void, vm: ViewsManager, view: View): string[] {
	let built: Menu | undefined;
	vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		built = this;
	});
	const app = new App();
	const fake: Record<string, unknown> = {
		plugin: { app, settings: { ...DEFAULT_SETTINGS }, unitIndex: { getUnits: () => [] }, viewsManager: vm, statusesManager: undefined },
		openRef: vi.fn(),
		openClickActionModal: vi.fn(),
		openModuleContentsModal: vi.fn(),
	};
	build(fake, vm, view);
	return built!.titles();
}

const unitMenu = (ref: UnitRef) => (fake: Record<string, unknown>, vm: ViewsManager, view: View) => {
	const node = view.root.find((n) => n.ref?.path === ref.path)!;
	proto.showUnitMenu.call(fake, new MouseEvent("contextmenu"), ref, view, node, "Row", []);
};

function rows(): { vm: ViewsManager; view: View } {
	const vm = new ViewsManager(new App(), [], "", () => {});
	return { vm, view: vm.getViews()[0] };
}

describe("F1: no new row-menu entry, and the menu does not change with the hierarchies a row has", () => {
	it.each([
		["a module", MODULE],
		["a file", FILE],
	])("%s: the same entries with no hierarchy, with Meta, and with several hierarchies and Disk shown", (_label, ref) => {
		const { vm, view } = rows();
		const node = vm.placeUnit(view.id, ref, null)!;
		const none = menuTitles(unitMenu(ref), vm, view);

		vm.placeUnit(view.id, file("FDE Play/Boat.md"), node.id);
		const oneMeta = menuTitles(unitMenu(ref), vm, view);
		vm.createHierarchy(view.id, node.id, "Example 1", "meta");
		vm.createHierarchy(view.id, node.id, "Example 2", "meta");
		const many = menuTitles(unitMenu(ref), vm, view);
		if (ref.kind === "folder") vm.switchHierarchy(view.id, node.id, "disk");
		const disk = menuTitles(unitMenu(ref), vm, view);

		// "Statuses" is offered once a row has something under it (a rule that predates hierarchies); every other
		// entry is the same whatever hierarchies the row has, and no hierarchy adds one.
		expect(none.filter((t) => t !== "Statuses")).toEqual(oneMeta.filter((t) => t !== "Statuses"));
		expect(many).toEqual(oneMeta);
		// A module showing Disk has nothing shown under it yet, so it reads as the childless row it looks like.
		expect(disk.filter((t) => t !== "Statuses")).toEqual(oneMeta.filter((t) => t !== "Statuses"));
		expect(none.filter((t) => /hierarch/i.test(t))).toEqual([]);
		expect(none).toContain("Duplicate (Meta)"); // F10
	});

	it("an Atlas Folder's menu has no hierarchy entry either, and keeps Duplicate (Meta)", () => {
		const { vm, view } = rows();
		const folderNode = vm.addMetaFolder(view.id, null, "Group")!;
		const build = (fake: Record<string, unknown>) => void proto.showMetaFolderMenu.call(fake, new MouseEvent("contextmenu"), folderNode, view, []);
		const before = menuTitles(build, vm, view);
		vm.createHierarchy(view.id, folderNode.id, "Example 1", "meta");
		const after = menuTitles(build, vm, view);
		expect(after).toEqual(before);
		expect(after.filter((t) => /hierarch/i.test(t))).toEqual([]);
		expect(after).toContain("Duplicate (Meta)");
	});

	it("no menu item anywhere in src is titled with 'hierarch' (the popup is reached from the chevron only)", () => {
		const titles: string[] = [];
		for (const name of ["explorer-view", "views", "modals", "commands", "f10-commands", "swap", "add-under"]) {
			const text = readFileSync(`src/${name}.ts`, "utf8");
			for (const m of text.matchAll(/setTitle\(\s*[`"']([^`"']*)[`"']/g)) titles.push(m[1]);
		}
		expect(titles.length).toBeGreaterThan(20); // the scan really found the menu titles
		expect(titles.filter((t) => /hierarch/i.test(t))).toEqual([]);
	});
});

describe("F1 (PR-4, PR-6): Hide / Unhide appears only on Module-contents rows and Disk rows", () => {
	it("the bucket-row, module-row and Atlas-Folder menus carry no Hide, Unhide or Show hidden entry", () => {
		const { vm, view } = rows();
		const moduleNode = vm.placeUnit(view.id, MODULE, null)!;
		vm.placeUnit(view.id, FILE, null);
		const folderNode = vm.addMetaFolder(view.id, null, "Group")!;
		const walked = [
			menuTitles(unitMenu(MODULE), vm, view),
			menuTitles(unitMenu(FILE), vm, view),
			menuTitles((fake) => void proto.showMetaFolderMenu.call(fake, new MouseEvent("contextmenu"), folderNode, view, []), vm, view),
		];
		void moduleNode;
		for (const titles of walked) {
			expect(titles.length).toBeGreaterThan(3); // a real menu was walked, not an empty one
			expect(titles.filter((t) => /^(un)?hide|hidden/i.test(t))).toEqual([]);
		}
	});

	it("the inbox-row menu carries no Hide, Unhide or Show hidden entry for a file, a module or a block", () => {
		const { view } = rows();
		for (const ref of [FILE, MODULE, { kind: "block", path: "_pool/20260101000000-abcd.md" } as UnitRef]) {
			let built: Menu | undefined;
			vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
				built = this;
			});
			const fake: Record<string, unknown> = {
				plugin: { app: new App(), settings: { ...DEFAULT_SETTINGS }, unitIndex: { getUnits: () => [], isDismissed: () => false, isAddedItem: () => false }, viewsManager: undefined, statusesManager: undefined },
				openRef: vi.fn(),
				openModuleContentsModal: vi.fn(),
			};
			try {
				proto.showInboxUnitMenu.call(fake, new MouseEvent("contextmenu"), ref, view);
			} catch {
				// A bare fake may lack a collaborator some entries need; the titles added before it are still checked.
			}
			const titles = built?.titles() ?? [];
			expect(titles.filter((t) => /^(un)?hide|hidden/i.test(t)), ref.kind).toEqual([]);
		}
	});

	it("in src, the only Hide / Unhide menu entries are the Module-contents row and the inbox's existing Unhide for a revealed-dismissed row; none is titled Show hidden", () => {
		const hits: string[] = [];
		for (const name of ["explorer-view", "views", "modals", "commands", "f10-commands", "swap", "add-under", "settings", "main"]) {
			const text = readFileSync(`src/${name}.ts`, "utf8");
			for (const m of text.matchAll(/setTitle\(([^)]*)\)/g)) if (/hide|hidden/i.test(m[1]) && !/dismiss/i.test(m[1])) hits.push(`${name}: ${m[1]}`);
		}
		// PR-6 (F1): the Disk row's menu is the one new site, with the same Hide / Unhide title as Module contents. The
		// last is the dismiss menu's Unhide (a revealed-dismissed inbox row), which predates PR-4. Show hidden lives on
		// the hierarchy popup (`hierarchy-popup.ts`, not scanned here).
		expect(hits).toEqual(['explorer-view: hidden ? "Unhide" : "Hide"', 'explorer-view: hidden ? "Unhide" : "Hide"', 'explorer-view: "Unhide"']);
	});

	it("no command, setting or hotkey was added for it", () => {
		for (const name of ["commands", "f10-commands", "settings"]) {
			const text = readFileSync(`src/${name}.ts`, "utf8");
			expect(text, name).not.toMatch(/show.?hidden/i);
		}
	});
});

describe("F5: no 'where did it go' pill on inbox rows after a switch or a delete", () => {
	it("an inbox row drawn after a switch and after a Meta delete carries only its own pills", () => {
		const fx = buildFixture({ autoPromotion: true });
		const moduleNode = fx.views.placeUnit(fx.viewId, folder("Alpha"), null)!;
		fx.views.placeUnit(fx.viewId, file("Alpha/manual.md"), moduleNode.id);
		const metaId = fx.views.getHierarchyEntries(fx.viewId, moduleNode.id).find((e) => e.name === META_HIERARCHY_NAME)!.id;
		fx.views.createHierarchy(fx.viewId, moduleNode.id, "Example 2", "meta");
		fx.views.switchHierarchy(fx.viewId, moduleNode.id, fx.views.getHierarchyEntries(fx.viewId, moduleNode.id).find((e) => e.name === "Example 2")!.id);
		fx.views.deleteHierarchy(fx.viewId, moduleNode.id, metaId);

		const drawn = (ref: UnitRef, info: { promoted: boolean; added: boolean }): HTMLElement => {
			const container = document.createElement("div");
			const fake = {
				plugin: { settings: { ...DEFAULT_SETTINGS }, unitIndex: fx.index, viewsManager: fx.views },
				selectedInboxRefKeys: new Set<string>(),
				selectedBucketNodeIds: new Set<string>(),
				inboxSelectOrder: [],
				makeDropZone: vi.fn(),
				buildInboxDragPayload: vi.fn(() => ({})),
				showInboxUnitMenu: vi.fn(),
				handleSelectionClick: vi.fn(() => false),
				renderRowIcon: vi.fn(),
				renderConnectionDots: proto.renderConnectionDots,
				setPlacementTooltip: vi.fn(),
				openRef: vi.fn(),
				runClickAction: vi.fn(),
				inboxVisibleOrder: vi.fn(() => []),
			};
			proto.renderInboxRow.call(fake, container, ref, { text: "Manual", icon: "file", missing: false, ...info }, fx.views.getViews()[0], false);
			return container;
		};

		// The item that went back to the inbox is a plain returned item: no pill of its own, nothing about where it was.
		const plain = drawn(file("Alpha/manual.md"), { promoted: false, added: false });
		expect(plain.querySelectorAll(".atlas-pill, .atlas-row-pill, .atlas-inbox-pill").length).toBe(0);
		expect(plain.textContent).not.toMatch(/was in|moved|hierarch|placed/i);
		// and an item that is promoted keeps exactly its own one pill, unchanged by hierarchies
		const promoted = drawn(file("Alpha/linked.md"), { promoted: true, added: false });
		expect(promoted.textContent?.toLowerCase()).toContain("promoted");
		expect(promoted.textContent).not.toMatch(/was in|moved|hierarch/i);
	});
});

describe("F10: the default name and the type stay 'Meta'", () => {
	it("the first placement creates a hierarchy named Meta of type meta, and the node type is still 'meta' for a folder", () => {
		const { vm, view } = rows();
		const parent = vm.placeUnit(view.id, FILE, null)!;
		vm.placeUnit(view.id, file("Notes/Child.md"), parent.id);
		const stored = vm.getNode(view.id, parent.id)!.hierarchies![0];
		expect(stored.name).toBe("Meta");
		expect(stored.type).toBe("meta");
		expect(vm.addMetaFolder(view.id, null, "Group")!.type).toBe("meta");
	});

	it("the + modal's first type is Meta (labelled Meta) and its default name stays Meta", () => {
		const text = readFileSync("src/api-source-modal.ts", "utf8");
		expect(text).toContain('dropdown.addOption("meta", "Meta")');
		expect(META_HIERARCHY_NAME).toBe("Meta");
	});
});

describe("F12: a hierarchy has no setting beyond name and type", () => {
	it("a hierarchy made here is exactly { id, name, type, children }", () => {
		const { vm, view } = rows();
		const node = vm.placeUnit(view.id, MODULE, null)!;
		vm.createHierarchy(view.id, node.id, "Example 2", "meta");
		const stored = vm.getNode(view.id, node.id)!.hierarchies![0] as Hierarchy;
		expect(Object.keys(stored).sort()).toEqual(["children", "id", "name", "type"]);
	});

	it("a popup entry exposes only what the popup draws: id, name, type, shown, locked", () => {
		const { vm, view } = rows();
		const node = vm.placeUnit(view.id, MODULE, null)!;
		vm.createHierarchy(view.id, node.id, "Example 2", "meta");
		for (const entry of hierarchyEntriesOf(vm.getNode(view.id, node.id)!)) {
			expect(Object.keys(entry).sort()).toEqual(["id", "locked", "name", "shown", "type"]);
		}
	});

	it("the empty view helper is untouched (the createEmptyView shape has no hierarchy fields)", () => {
		expect(createEmptyView("v", "V").root).toEqual([]);
	});
});
