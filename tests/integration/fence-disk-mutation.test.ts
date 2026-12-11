import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import AtlasPlugin from "../../src/main";
import { DEFAULT_SETTINGS } from "../../src/settings";
import type { AtlasSettings } from "../../src/settings";
import { StatusesManager } from "../../src/statuses";
import { AtlasExplorerView } from "../../src/explorer-view";
import { ViewsManager } from "../../src/views";
import type { ViewNode } from "../../src/types";
import { openRepaintRig, RepaintRig } from "./repaint-rig";
import { buildFixture, inboxKeys, keysOf } from "../auto-promotion-fixtures";
import type { Fixture } from "../auto-promotion-fixtures";

/** PR-1 (F1): the auto-promotion switch never writes to the vault. Every mutating call the mock
 * vault records (`create`, `createFolder`, `modify`, `delete`, `rename`, `fileManager.renameFile`) is
 * compared before and after; the mutating Obsidian calls the mock vault doesn't implement
 * (`trash`, `process`, `append`, `createBinary`, `modifyBinary`, `copy`, `fileManager.trashFile`,
 * `fileManager.processFrontMatter`) are installed as spies that must never fire. */

const UNIMPLEMENTED_WRITES = ["trash", "process", "append", "createBinary", "modifyBinary", "copy"] as const;
const MUTATING = ["create", "createFolder", "modify", "delete", "rename", "fileManager.renameFile"];

function guard(fx: Fixture) {
	const spies = UNIMPLEMENTED_WRITES.map((name) => {
		const spy = vi.fn();
		(fx.app.vault as unknown as Record<string, unknown>)[name] = spy;
		return { name: `vault.${name}`, spy };
	});
	const fileManager = fx.app.fileManager as unknown as Record<string, unknown>;
	for (const name of ["trashFile", "processFrontMatter"]) {
		const spy = vi.fn();
		fileManager[name] = spy;
		spies.push({ name: `fileManager.${name}`, spy });
	}
	return {
		mutatingCalls: () => fx.app.vault.calls.filter((c) => MUTATING.includes(c)),
		/** Names of the guarded calls that fired. */
		fired: () => spies.filter((s) => s.spy.mock.calls.length > 0).map((s) => s.name),
	};
}

describe("fence F1: no vault mutation from the auto-promotion switch", () => {
	it.each(["view", "global"] as const)("filtering the inbox (%s mode) with the switch on and off makes no vault write", (mode) => {
		const fx = buildFixture();
		const g = guard(fx);
		const before = fx.app.vault.calls.length;
		for (const value of [false, true, false, true]) {
			fx.settings.autoPromotion = value;
			inboxKeys(fx, mode);
			keysOf(fx.views.getDismissedInboxUnits(fx.index.getUnits(), fx.viewId, mode, fx.index));
		}
		expect(g.mutatingCalls()).toEqual([]);
		expect(g.fired()).toEqual([]);
		expect(fx.app.vault.calls.length).toBe(before); // not even a read: classification is index-only
	});

	it("rebuilding and recomputing the index under either setting makes no vault write", () => {
		const fx = buildFixture();
		const g = guard(fx);
		for (const value of [false, true]) {
			fx.settings.autoPromotion = value;
			fx.index.rebuild();
			fx.index.onMetadataResolved();
		}
		expect(g.mutatingCalls()).toEqual([]);
		expect(g.fired()).toEqual([]);
	});

	it("the link-only classification and the inbox rule make no vault call at all", () => {
		const fx = buildFixture();
		const g = guard(fx);
		const before = fx.app.vault.calls.length;
		for (const unit of fx.index.getUnits()) {
			fx.index.isLinkOnlyPromotion(unit);
			fx.index.isSuppressedFromInbox(unit);
		}
		expect(fx.app.vault.calls.length).toBe(before);
		expect(g.fired()).toEqual([]);
	});

	it("flipping the switch does not rename, delete or move a file that exists in the vault", () => {
		const fx = buildFixture();
		const paths = () => fx.app.vault.getFiles().map((f) => f.path).sort();
		const before = paths();
		fx.settings.autoPromotion = true;
		inboxKeys(fx, "view");
		fx.settings.autoPromotion = false;
		inboxKeys(fx, "view");
		expect(paths()).toEqual(before);
		expect(fx.app.vault.contents.size).toBe(0); // nothing was written to any file either
	});

	describe("through the real explorer pane", () => {
		let rig: RepaintRig;
		beforeEach(() => vi.useFakeTimers());
		afterEach(() => {
			rig?.close();
			vi.useRealTimers();
		});

		it("rendering the inbox as the switch flips makes no vault write", async () => {
			const fx = buildFixture();
			const g = guard(fx);
			rig = await openRepaintRig({ unitIndex: fx.index, viewsManager: fx.views, realLabels: { app: fx.app as unknown as App, settings: fx.settings } });
			const explorer = rig.h.explorer as unknown as AtlasExplorerView;
			for (const value of [true, false, true]) {
				fx.settings.autoPromotion = value;
				explorer.refresh();
				await rig.settle();
			}
			expect(g.mutatingCalls()).toEqual([]);
			expect(g.fired()).toEqual([]);
		});
	});

	it("saving the setting writes only the plugin's own data.json (saveData), never the vault", async () => {
		const fx = buildFixture();
		const g = guard(fx);
		const plugin = Object.create(AtlasPlugin.prototype) as AtlasPlugin;
		const saved: { settings: AtlasSettings }[] = [];
		Object.assign(plugin, {
			settings: fx.settings,
			unitIndex: fx.index,
			viewsManager: fx.views,
			statusesManager: new StatusesManager([], [], () => {}),
			expandedModuleFolders: new Set<string>(),
			saveData: async (data: { settings: AtlasSettings }) => {
				saved.push(data);
			},
		});
		const before = fx.app.vault.calls.length;
		fx.settings.autoPromotion = true;
		await plugin.saveSettings();
		expect(saved).toHaveLength(1);
		expect(saved[0].settings.autoPromotion).toBe(true);
		expect(fx.app.vault.calls.length).toBe(before);
		expect(g.mutatingCalls()).toEqual([]);
		expect(g.fired()).toEqual([]);
		expect(DEFAULT_SETTINGS.autoPromotion).toBe(false);
	});
});

/** Hierarchies per item (PR-3, F2): removal, Duplicate (Meta) and Sort children… only rearrange Atlas's own data.
 * They never write to the vault or edit a note, whichever hierarchy is shown. The same guard as above, driven
 * through the real `ViewsManager` over a Folder with Meta, a second Meta, an API and a CSV hierarchy, and a
 * module that shows Disk. */
describe("fence F2 (hierarchies): removal, Duplicate and Sort make no vault write", () => {
	const unitRow = (id: string, path: string): ViewNode => ({ id, type: "unit", ref: { kind: "file", path }, children: [] }) as ViewNode;
	const folderRow = (id: string, shown: string): ViewNode =>
		({
			id,
			type: "meta",
			label: id,
			shownHierarchyId: shown,
			hierarchies: [
				{ id: `${id}-m`, name: "Meta", type: "meta", children: [unitRow(`${id}-a`, "A.md")] },
				{ id: `${id}-x`, name: "Example 2", type: "meta", children: [unitRow(`${id}-b`, "B.md")] },
				{ id: `${id}-api`, name: "API", type: "api", children: [], apiSource: { type: "api", url: "https://x.test/i", method: "GET", mapping: { idField: "id", labelField: "n" }, mode: "merge", refreshOnViewLoad: false } },
				{ id: `${id}-csv`, name: "CSV", type: "csv", children: [], csvSource: { type: "csv", path: "Boats.csv", mapping: { idField: "id", labelField: "n" }, mode: "merge" } },
			],
		}) as unknown as ViewNode;
	const moduleRow: ViewNode = { id: "mod", type: "unit", ref: { kind: "folder", path: "FDE Play" }, children: [], shownHierarchyId: "disk" } as unknown as ViewNode;

	function rig() {
		const fx = buildFixture();
		const g = guard(fx);
		for (const path of ["A.md", "B.md", "Boats.csv"]) if (!fx.app.vault.getAbstractFileByPath(path)) fx.app.vault.seedFile(path);
		const view = { id: "fence", name: "Fence", inboxMode: "view" as const, root: [folderRow("f-meta", "f-meta-m"), folderRow("f-api", "f-api-api"), folderRow("f-csv", "f-csv-csv"), moduleRow] };
		const vm = new ViewsManager(fx.app as unknown as App, [view], "fence", () => {});
		return { fx, g, vm, files: () => fx.app.vault.getFiles().map((f) => f.path).sort() };
	}

	it("Remove from view and Delete folder on every shown hierarchy, and on a module showing Disk, write nothing", () => {
		const { fx, g, vm, files } = rig();
		const before = files();
		const calls = fx.app.vault.calls.length;
		vm.unplaceNode("fence", "f-meta");
		vm.deleteMetaFolder("fence", "f-api");
		vm.unplaceNode("fence", "f-csv");
		vm.unplaceNode("fence", "mod");
		expect(g.mutatingCalls()).toEqual([]);
		expect(g.fired()).toEqual([]);
		expect(fx.app.vault.calls.length).toBe(calls);
		expect(files()).toEqual(before);
		expect(fx.app.vault.contents.size).toBe(0);
	});

	it("Duplicate on every shown hierarchy writes nothing", () => {
		const { fx, g, vm, files } = rig();
		const before = files();
		const calls = fx.app.vault.calls.length;
		for (const id of ["f-meta", "f-api", "f-csv", "mod"]) vm.duplicateNode("fence", id);
		expect(g.mutatingCalls()).toEqual([]);
		expect(g.fired()).toEqual([]);
		expect(fx.app.vault.calls.length).toBe(calls);
		expect(files()).toEqual(before);
		expect(fx.app.vault.contents.size).toBe(0);
	});

	it("Sort children… on every hierarchy, switching between them, writes nothing", () => {
		const { fx, g, vm, files } = rig();
		const before = files();
		const calls = fx.app.vault.calls.length;
		for (const hid of ["f-meta-m", "f-meta-x", "f-meta-api", "f-meta-csv"]) {
			vm.switchHierarchy("fence", "f-meta", hid);
			vm.updateStatusGovernance("fence", "f-meta", { sortMode: "alphabetical", sortReverse: true });
			vm.updateStatusGovernance("fence", "f-meta", { sortMode: undefined });
		}
		vm.updateStatusGovernance("fence", "mod", { sortMode: "modified" });
		expect(g.mutatingCalls()).toEqual([]);
		expect(g.fired()).toEqual([]);
		expect(fx.app.vault.calls.length).toBe(calls);
		expect(files()).toEqual(before);
		expect(fx.app.vault.contents.size).toBe(0);
	});
});
