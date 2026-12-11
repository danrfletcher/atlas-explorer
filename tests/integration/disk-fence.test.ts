import { App, TAbstractFile, TFile, TFolder } from "obsidian";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AtlasPlugin from "../../src/main";
import { FolderLiveRefresh } from "../../src/folder-live-refresh";
import { ExternalMoveDetector } from "../../src/external-move";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { ViewsManager } from "../../src/views";
import { DISK_HIERARCHY_ID } from "../../src/hierarchies";
import type { View, ViewNode } from "../../src/types";
import { App as MockApp } from "../mocks/obsidian";
import { MOD, names, rig } from "./disk-rig";

/** PR-5 fence: a module showing Disk repaints live when a file is created, deleted or renamed directly in its folder,
 * through the one debounce Folder sources already use, and nothing about Disk ever writes to the vault or refreshes
 * a Folder source. Drives the real `AtlasPlugin` vault handlers against a real `ViewsManager`, fake timers only. */

class FakeVault {
	private entries = new Map<string, TAbstractFile>();
	/** Every call that would change the vault. Must stay empty. */
	writes: string[] = [];
	getAbstractFileByPath(path: string): TAbstractFile | null {
		return this.entries.get(path) ?? null;
	}
	put(entry: TAbstractFile): void {
		this.entries.set(entry.path, entry);
	}
	create = (): void => void this.writes.push("create");
	createFolder = (): void => void this.writes.push("createFolder");
	modify = (): void => void this.writes.push("modify");
	delete = (): void => void this.writes.push("delete");
	rename = (): void => void this.writes.push("rename");
}

function fileAt(path: string): TFile {
	const file = new TFile();
	file.path = path;
	file.name = path.split("/").pop() ?? path;
	return file;
}

function folderAt(path: string): TFolder {
	const folder = new TFolder();
	folder.path = path;
	folder.name = path.split("/").pop() ?? path;
	folder.children = [];
	return folder;
}

const moduleNode = (id: string, path: string, shown?: string): ViewNode => ({ id, type: "unit", ref: { kind: "folder", path }, ...(shown ? { shownHierarchyId: shown } : {}) });

function setup(root: ViewNode[]) {
	const vault = new FakeVault();
	vault.put(folderAt("Mod"));
	vault.put(folderAt("Other"));
	const app = { vault, workspace: { getLeavesOfType: () => [] } } as unknown as App;
	const view: View = { id: "v1", name: "v1", root, inboxMode: "view" };
	const viewsManager = new ViewsManager(app, [view], "v1", () => {});
	const plugin = Object.create(AtlasPlugin.prototype) as AtlasPlugin & Record<string, unknown>;
	Object.assign(plugin, {
		app,
		viewsManager,
		settings: { ...DEFAULT_SETTINGS, noAutoPromoteFolders: [] },
		unitIndex: { onVaultCreate: vi.fn(), onVaultDelete: vi.fn(), pruneHiddenModuleItems: () => false, onVaultRename: () => false },
		graduation: { handleDelete: vi.fn(), handleRename: vi.fn(), handleModify: vi.fn(), dispose: vi.fn() },
		onModuleFolderRename: () => false,
		persistDebounced: Object.assign(vi.fn(), { run: vi.fn() }),
		externalMoveDetector: new ExternalMoveDetector(),
	});
	plugin.folderLiveRefresh = new FolderLiveRefresh((nodeId) => (plugin as unknown as { refreshInsideFolderSource(id: string): void }).refreshInsideFolderSource(nodeId));
	const repaints = vi.fn();
	viewsManager.onChange(repaints);
	const folderRefresh = vi.spyOn(viewsManager, "refreshFolderSource");
	return { plugin, vault, viewsManager, repaints, folderRefresh };
}

const settle = (): void => void vi.advanceTimersByTime(2000);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("a module showing Disk repaints live", () => {
	it.each([
		["a file created in its folder", (p: AtlasPlugin) => p.onVaultCreateEvent(fileAt("Mod/new.md"))],
		["a file deleted from its folder", (p: AtlasPlugin) => p.onVaultDeleteEvent(fileAt("Mod/gone.md"))],
		["a file renamed inside its folder", (p: AtlasPlugin) => p.onVaultRenameEvent(fileAt("Mod/b.md"), "Mod/a.md")],
		["a file moved into its folder", (p: AtlasPlugin) => p.onVaultRenameEvent(fileAt("Mod/a.md"), "Elsewhere/a.md")],
		["a file moved out of its folder", (p: AtlasPlugin) => p.onVaultRenameEvent(fileAt("Elsewhere/a.md"), "Mod/a.md")],
	])("%s", (_name, fire) => {
		const { plugin, repaints, folderRefresh } = setup([moduleNode("m", "Mod", DISK_HIERARCHY_ID)]);
		repaints.mockClear();
		fire(plugin);
		expect(repaints).not.toHaveBeenCalled(); // debounced: never inline
		settle();
		expect(repaints).toHaveBeenCalledTimes(1);
		expect(folderRefresh).not.toHaveBeenCalled(); // nothing to refresh in a Folder source, only a repaint
	});

	it("a burst of creates is one repaint", () => {
		const { plugin, repaints } = setup([moduleNode("m", "Mod", DISK_HIERARCHY_ID)]);
		repaints.mockClear();
		for (let i = 0; i < 40; i++) plugin.onVaultCreateEvent(fileAt(`Mod/f${i}.md`));
		settle();
		expect(repaints).toHaveBeenCalledTimes(1);
	});

	it("a grandchild, a sibling folder and a content edit do not repaint", () => {
		const { plugin, repaints } = setup([moduleNode("m", "Mod", DISK_HIERARCHY_ID)]);
		repaints.mockClear();
		plugin.onVaultCreateEvent(fileAt("Mod/Deep/Grand.md"));
		plugin.onVaultCreateEvent(fileAt("Other/x.md"));
		plugin.onVaultModifyEvent(fileAt("Mod/a.md"));
		settle();
		expect(repaints).not.toHaveBeenCalled();
	});

	it("a module not showing Disk is left alone", () => {
		const { plugin, repaints } = setup([moduleNode("m", "Mod"), moduleNode("n", "Mod", "some-meta-id")]);
		repaints.mockClear();
		plugin.onVaultCreateEvent(fileAt("Mod/new.md"));
		settle();
		expect(repaints).not.toHaveBeenCalled();
	});

	it("a nested module showing Disk repaints too", () => {
		const outer: ViewNode = { id: "o", type: "meta", label: "Group", children: [moduleNode("m", "Mod", DISK_HIERARCHY_ID)] };
		const { plugin, repaints } = setup([outer]);
		repaints.mockClear();
		plugin.onVaultCreateEvent(fileAt("Mod/new.md"));
		settle();
		expect(repaints).toHaveBeenCalledTimes(1);
	});

	it("a Folder source and a Disk module on the same folder each get their own refresh", () => {
		const source: ViewNode = { id: "src", type: "meta", label: "src", children: [], folderSource: { location: "inside", path: "Mod", showFiles: true, showFolders: true } };
		const { plugin, folderRefresh, repaints } = setup([source, moduleNode("m", "Mod", DISK_HIERARCHY_ID)]);
		repaints.mockClear();
		plugin.onVaultCreateEvent(fileAt("Mod/new.md"));
		settle();
		expect(folderRefresh.mock.calls.map((c) => c[1])).toEqual(["src"]);
		expect(repaints).toHaveBeenCalled();
	});
});

describe("fence — Disk never writes", () => {
	it("showing Disk, setting a row state, and every vault event leave the vault unwritten and the data stored only when held", () => {
		const { plugin, vault, viewsManager } = setup([moduleNode("m", "Mod")]);
		expect(viewsManager.switchHierarchy("v1", "m", DISK_HIERARCHY_ID)).toBe(true);
		viewsManager.setDiskRowStatus("v1", "m", "Mod/a.md", "done");
		plugin.onVaultCreateEvent(fileAt("Mod/new.md"));
		plugin.onVaultRenameEvent(fileAt("Mod/b.md"), "Mod/a.md");
		plugin.onVaultDeleteEvent(fileAt("Mod/b.md"));
		settle();
		expect(vault.writes).toEqual([]);
		expect(viewsManager.getDiskRowState("v1", "m", "Mod/b.md")).toEqual({ explicitStatusId: "done" }); // followed the rename
		expect(viewsManager.getNode("v1", "m")!.rowState).toEqual({ [DISK_HIERARCHY_ID]: { "Mod/b.md": { explicitStatusId: "done" } } });
	});
});

describe("F2 — showing, switching to and away from Disk writes nothing to the vault", () => {
	const WRITES = ["create", "createFolder", "modify", "delete", "rename", "fileManager.renameFile"];

	it("renders, sets a row state, switches to Meta and back, and renders again with no vault write and no note edit", async () => {
		const r = rig([`${MOD}/a.md`, `${MOD}/b.md`, `${MOD}/Reps/x.md`], [MOD, `${MOD}/Reps`]);
		// The mutating calls the in-memory vault does not log are spies that must stay silent.
		const unlogged = ["trash", "process", "append", "createBinary", "modifyBinary", "copy"].map((name) => {
			const spy = vi.fn();
			(r.app.vault as unknown as Record<string, unknown>)[name] = spy;
			return spy;
		});
		const fm = r.app.fileManager as unknown as Record<string, unknown>;
		for (const name of ["trashFile", "processFrontMatter"]) unlogged.push((fm[name] = vi.fn()) as ReturnType<typeof vi.fn>);
		const before = r.app.vault.calls.length;

		expect(names(await r.render())).toEqual(["Reps", "a.md", "b.md"]); // Disk is shown
		r.vm.setDiskRowStatus(r.view.id, r.node().id, `${MOD}/a.md`, "done");
		expect(r.vm.createHierarchy(r.view.id, r.node().id, "Plan", "meta").ok).toBe(true);
		const planId = r.vm.getHierarchyEntries(r.view.id, r.node().id).find((e) => e.name === "Plan")!.id;
		for (const id of [planId, DISK_HIERARCHY_ID, planId, DISK_HIERARCHY_ID]) {
			expect(r.vm.switchHierarchy(r.view.id, r.node().id, id)).toBe(true);
			if (r.vm.showsDisk(r.view.id, r.node())) await r.render();
		}
		expect(r.vm.showsDisk(r.view.id, r.node())).toBe(true);

		expect(r.app.vault.calls.slice(before).filter((c) => WRITES.includes(c))).toEqual([]);
		expect(r.app.vault.calls.length).toBe(before);
		for (const spy of unlogged) expect(spy).not.toHaveBeenCalled();
	});
});

describe("F8 — Disk is offered only on real on-disk folders", () => {
	const unit = (id: string, ref: ViewNode["ref"]): ViewNode => ({ id, type: "unit", ref });
	const make = (root: ViewNode[]): ViewsManager => new ViewsManager(new MockApp() as never, [{ id: "v", name: "v", root, inboxMode: "view" }], "v", () => {});

	it.each([
		["a block", unit("n", { kind: "block", path: "Notes/p.md", subpath: "^abc" })],
		["a file", unit("n", { kind: "file", path: "Notes/p.md" })],
		["an Atlas Folder (meta)", { id: "n", type: "meta", label: "Group", children: [] } as ViewNode],
		["a meta folder that holds a module", { id: "n", type: "meta", label: "Group", children: [unit("c", { kind: "folder", path: "Mod" })] } as ViewNode],
		["the vault root", unit("n", { kind: "folder", path: "" })],
		["the vault root as a slash", unit("n", { kind: "folder", path: "/" })],
	])("%s has no Disk entry, cannot be switched to Disk and keeps no Disk state", (_name, node) => {
		const vm = make([node]);
		expect(vm.getHierarchyEntries("v", "n").map((e) => e.id)).not.toContain(DISK_HIERARCHY_ID);
		expect(vm.isDiskOffered(vm.getView("v")!, vm.getNode("v", "n")!)).toBe(false);
		expect(vm.switchHierarchy("v", "n", DISK_HIERARCHY_ID)).toBe(false);
		vm.setDiskRowStatus("v", "n", "Mod/a.md", "done");
		const after = vm.getNode("v", "n")!;
		expect(after.shownHierarchyId).toBeUndefined();
		expect(after.rowState).toBeUndefined();
		expect(vm.showsDisk("v", after)).toBe(false);
	});

	it("a placeholder row (an API item, which has no node) has no popup entries at all", () => {
		const vm = make([{ id: "n", type: "meta", label: "API", children: [], apiItemOrder: ["item-1"] } as ViewNode]);
		expect(vm.getHierarchyEntries("v", "item-1")).toEqual([]);
		expect(vm.switchHierarchy("v", "item-1", DISK_HIERARCHY_ID)).toBe(false);
	});

	it("a module (a vault folder placed in the view) is offered Disk, and only there", () => {
		const vm = make([unit("n", { kind: "folder", path: "Mod" })]);
		expect(vm.getHierarchyEntries("v", "n").map((e) => e.id)).toEqual([DISK_HIERARCHY_ID]);
		expect(vm.switchHierarchy("v", "n", DISK_HIERARCHY_ID)).toBe(true);
	});
});

describe("E11 — a row an Outside-Vault Folder source manages is never offered Disk", () => {
	const owner = (location: "inside" | "outside"): ViewNode => ({
		id: "src",
		type: "meta",
		label: "src",
		folderSource: { location, path: location === "outside" ? "/Users/me/elsewhere" : "Mod", showFiles: true, showFolders: true },
		children: [{ id: "m", type: "unit", ref: { kind: "folder", path: "Sub" }, folderSourceManaged: true, folderSourceOwnerId: "src" }],
	} as ViewNode);
	const make = (root: ViewNode[]): ViewsManager => new ViewsManager(new MockApp() as never, [{ id: "v", name: "v", root, inboxMode: "view" }], "v", () => {});

	it("outside the vault: no Disk entry, and switching to Disk is refused", () => {
		const vm = make([owner("outside")]);
		expect(vm.getNode("v", "m")).not.toBeNull(); // the managed row is found, so the refusal below is the rule's and not a lookup miss
		expect(vm.getHierarchyEntries("v", "m").map((e) => e.id)).not.toContain(DISK_HIERARCHY_ID);
		expect(vm.switchHierarchy("v", "m", DISK_HIERARCHY_ID)).toBe(false);
		expect(vm.showsDisk("v", vm.getNode("v", "m")!)).toBe(false);
	});

	it("inside the vault: a folder a Folder source manages is a real vault folder, so Disk is offered", () => {
		const vm = make([owner("inside")]);
		expect(vm.getHierarchyEntries("v", "m").map((e) => e.id)).toContain(DISK_HIERARCHY_ID);
		expect(vm.switchHierarchy("v", "m", DISK_HIERARCHY_ID)).toBe(true);
	});

	it("a stored Disk choice on an outside-managed row does not draw Disk", () => {
		const root = owner("outside");
		root.children![0]!.shownHierarchyId = DISK_HIERARCHY_ID;
		const vm = make([root]);
		expect(vm.showsDisk("v", vm.getNode("v", "m")!)).toBe(false);
	});
});
