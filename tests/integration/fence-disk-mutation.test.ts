import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "obsidian";

vi.mock("../../src/api-request-obsidian", () => ({ obsidianRequestImpl: vi.fn() }));

import { obsidianRequestImpl } from "../../src/api-request-obsidian";
import { closeHierarchyPopup } from "../../src/hierarchy-popup";
import { ApiHeadersStore } from "../../src/api-headers-store";
import { FolderSourcePathStore } from "../../src/folder-source-path-store";
import { ApiSourceController } from "../../src/api-source-controller";
import { CsvSourceController } from "../../src/csv-source-controller";
import { MarkdownTableSourceController } from "../../src/markdown-table-source-controller";
import { modals } from "../helpers";
import AtlasPlugin from "../../src/main";
import { DEFAULT_SETTINGS } from "../../src/settings";
import type { AtlasSettings } from "../../src/settings";
import { StatusesManager } from "../../src/statuses";
import { AtlasExplorerView } from "../../src/explorer-view";
import { ViewsManager } from "../../src/views";
import type { ViewNode } from "../../src/types";
import { openRepaintRig, RepaintRig } from "./repaint-rig";
import { buildFixture, inboxKeys, keysOf } from "../auto-promotion-fixtures";
import { BOATS_CSV, SOURCE_KINDS, SourceKind, addSourced, crewNote, dialogButton, dialogText, node, popupAction, requestMock as popupRequestMock, SAMPLE_API as POPUP_SAMPLE_API, setupPopupRig, settle as popupSettle, teardownPopupRig, PopupRig } from "../popup-source-rig";
import type { Fixture } from "../auto-promotion-fixtures";
import { makeFolderRig, proto as folderProto } from "./folder-hierarchy-rig";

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
			expandedInboxSources: new Set<string>(),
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

/** Hierarchies per item (PR-10, F2): Create (every type) and Edit... Save only change Atlas's own data. The real
 * `openHierarchyModal` path (the modal with the Data source settings, the real API / CSV / Markdown Table controllers,
 * `ViewsManager` and the device-local stores) is driven with real typing and clicks over the same in-memory vault,
 * guarded as above: no `create`, `createFolder`, `modify`, `delete`, `rename`, `fileManager.renameFile`, and none of
 * the unimplemented writes. Reads (a CSV, a note's table, a folder) are allowed, and the files and their content
 * stay as they were. HTTP is mocked at `api-request-obsidian`: no network. */
describe("fence F2 (hierarchies): Create (each type) and Edit... Save make no vault write", () => {
	type Proto = Record<string, (...args: unknown[]) => unknown>;
	const proto = AtlasExplorerView.prototype as unknown as Proto;
	const requestMock = vi.mocked(obsidianRequestImpl);
	const SAMPLE_API = JSON.stringify([
		{ id: "1", name: "Docker" },
		{ id: "2", name: "git" },
	]);
	const BOATS_CSV = "id,name\nb1,Skiff\nb2,Dory\nb3,Canoe\n";
	const CREW_MD = "# Crew\n\n| id | name |\n| --- | --- |\n| c1 | Ada |\n| c2 | Bo |\n";

	let app: InstanceType<typeof App>;
	let vm: ViewsManager;
	let view: ReturnType<ViewsManager["getViews"]>[number];
	let fake: Record<string, unknown>;
	let g: ReturnType<typeof guard>;
	let row0: ViewNode;
	let filesBefore: string[];
	let contentsBefore: [string, string][];

	const files = (): string[] => app.vault.getFiles().map((f) => f.path).sort();
	const contents = (): [string, string][] => [...app.vault.contents.entries()].sort(([a], [b]) => a.localeCompare(b));
	const settle = () => vi.advanceTimersByTimeAsync(5);
	const nameBox = () => document.querySelector<HTMLInputElement>("input.atlas-hierarchy-modal-name")!;
	const typeBox = () => document.querySelector<HTMLSelectElement>(".modal select")!;
	const modalButton = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>(".modal button")).find((b) => b.textContent === label)!;
	const settingRow = (name: string): HTMLElement => {
		const found = Array.from(document.querySelectorAll<HTMLElement>(".modal .setting-item")).find((el) => el.querySelector(".setting-item-name")?.textContent === name);
		if (!found) throw new Error(`no setting row "${name}"`);
		return found;
	};
	function typeInto(el: HTMLInputElement, value: string): void {
		el.value = value;
		el.dispatchEvent(new Event("input", { bubbles: true }));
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
	async function mapIdAndName(): Promise<void> {
		await settle();
		drop(0, "id");
		drop(1, "name");
	}
	const node = (): ViewNode => vm.getNode(view.id, row0.id)!;
	const hierarchyNamed = (name: string) => (node().hierarchies ?? []).find((h) => h.name === name);

	async function openModal(mode: "create" | "edit", hierarchyId?: string): Promise<void> {
		(proto.openHierarchyModal as unknown as (...a: unknown[]) => unknown).call(fake, view, node(), mode, hierarchyId);
		await vi.advanceTimersByTimeAsync(1);
	}

	/** One way to fill each type's settings as a user would, then Create. */
	const creators: Record<string, (name: string) => Promise<void>> = {
		meta: async () => {},
		csv: async () => {
			pickType("csv");
			typeInto(settingRow("CSV file").querySelector("input")!, "Notes/boats.csv");
			modalButton("Load sample").click();
			await mapIdAndName();
		},
		api: async () => {
			pickType("api");
			typeInto(settingRow("URL").querySelector("input")!, "https://example.test/apps");
			modalButton("Fetch sample").click();
			await mapIdAndName();
		},
		"markdown-table": async () => {
			pickType("markdown-table");
			typeInto(settingRow("Markdown file").querySelector("input")!, "Notes/crew.md");
			modalButton("Load sample").click();
			await mapIdAndName();
		},
		"folder (inside)": async () => {
			pickType("folder");
			typeInto(settingRow("Folder").querySelector("input")!, "Projects");
		},
		"folder (outside)": async () => {
			pickType("folder");
			const select = settingRow("Location").querySelector("select")!;
			select.value = "outside";
			select.dispatchEvent(new Event("change", { bubbles: true }));
			const pathInput = Array.from(document.querySelectorAll<HTMLInputElement>(".modal input")).find((i) => (i.placeholder ?? "").includes("/"))!;
			typeInto(pathInput, "/Users/someone/private-folder");
		},
	};

	async function create(label: string, name: string): Promise<void> {
		await openModal("create");
		typeInto(nameBox(), name);
		await creators[label](name);
		modalButton("Create").click();
		await settle();
	}

	const expectNoWrite = (): void => {
		expect(g.mutatingCalls()).toEqual([]);
		expect(g.fired()).toEqual([]);
		expect(files()).toEqual(filesBefore);
		expect(contents()).toEqual(contentsBefore);
	};

	beforeEach(() => {
		vi.useFakeTimers();
		app = new App();
		for (const folder of ["Notes", "Projects"]) app.vault.seedFolder(folder);
		app.vault.seedFile("Projects/Alpha.md");
		app.vault.seedFile("Notes/Boat ideas.md");
		for (const [path, text] of [
			["Notes/boats.csv", BOATS_CSV],
			["Notes/crew.md", CREW_MD],
		]) {
			app.vault.seedFile(path);
			app.vault.contents.set(path, text);
		}
		g = guard({ app } as unknown as Fixture);
		vm = new ViewsManager(app as unknown as App, [], "", () => {});
		view = vm.getViews()[0];
		row0 = vm.placeUnit(view.id, { kind: "file", path: "Notes/Boat ideas.md" }, null)!;
		filesBefore = files();
		contentsBefore = contents();
		const plugin = {
			app,
			viewsManager: vm,
			flushSave: vi.fn(async () => {}),
			apiHeadersStore: new ApiHeadersStore(app as never),
			folderSourcePathStore: new FolderSourcePathStore(app as never),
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
		requestMock.mockReset();
		requestMock.mockImplementation(async () => ({ status: 200, text: SAMPLE_API }));
	});

	afterEach(async () => {
		closeHierarchyPopup();
		for (const close of Array.from(document.querySelectorAll<HTMLElement>(".modal-close-button"))) close.click();
		await vi.advanceTimersByTimeAsync(5);
		vi.useRealTimers();
		vi.restoreAllMocks();
		document.body.replaceChildren();
	});

	it.each(Object.keys({ meta: 1, csv: 1, api: 1, "markdown-table": 1, "folder (inside)": 1, "folder (outside)": 1 }))("Create: a %s hierarchy is added to the row's data and nothing is written to the vault", async (label) => {
		await create(label, "Fenced");
		expect(modals()).toHaveLength(0); // it was accepted
		expect(hierarchyNamed("Fenced")).toBeTruthy(); // so the test did drive a real Create
		expectNoWrite();
	});

	it("Create refused (a taken name, a failed fetch) writes nothing either", async () => {
		await create("meta", "Taken");
		await create("meta", "taken"); // case-only clash: refused, the modal stays open
		expect(modals()).toHaveLength(1);
		modalButton("Cancel").click();
		await settle();
		await openModal("create");
		typeInto(nameBox(), "Apps");
		await creators.api("Apps");
		requestMock.mockImplementation(async () => ({ status: 500, text: "boom" })); // the sample worked; Create's own fetch fails
		modalButton("Create").click();
		await settle();
		expect(hierarchyNamed("Apps")).toBeUndefined();
		expectNoWrite();
	});

	it.each(["csv", "api", "markdown-table", "folder (inside)", "folder (outside)"])("Edit... Save: renaming a %s hierarchy and changing its Fill mode refreshes it and writes nothing to the vault", async (label) => {
		await create(label, "Before");
		const id = hierarchyNamed("Before")!.id;
		await openModal("edit", id);
		expect(nameBox().value).toBe("Before"); // the edit modal, pre-filled
		typeInto(nameBox(), "After");
		const fill = Array.from(document.querySelectorAll<HTMLElement>(".modal .setting-item")).find((el) => el.querySelector(".setting-item-name")?.textContent === "Fill mode")?.querySelector("select");
		if (fill) {
			fill.value = "append";
			fill.dispatchEvent(new Event("change", { bubbles: true }));
		}
		modalButton("Save").click();
		await settle();
		expect(modals()).toHaveLength(0);
		expect(hierarchyNamed("After")?.id).toBe(id); // the rename went through
		expectNoWrite();
	});

	it("Edit... Cancel writes nothing and changes nothing", async () => {
		await create("csv", "Boats");
		const before = JSON.stringify(vm.getViews());
		await openModal("edit", hierarchyNamed("Boats")!.id);
		typeInto(nameBox(), "Renamed but cancelled");
		modalButton("Cancel").click();
		await settle();
		expect(JSON.stringify(vm.getViews())).toBe(before);
		expectNoWrite();
	});
});


/** Hierarchies per item (PR-11, F2): Delete and Refresh now on a sourced hierarchy only change Atlas's own data. The
 * real popup (`openHierarchyPopupFor`: right-click Refresh now / Delete and the counted confirmation), the real
 * `ViewsManager`, controllers and device-local stores, over the in-memory vault, guarded as above: no `create`,
 * `createFolder`, `modify`, `delete`, `rename`, `fileManager.renameFile`, none of the unimplemented writes, and the
 * vault's file list and every file's content stay as they were. Reads (the CSV, a note's table, a folder) are allowed.
 * HTTP is mocked at `api-request-obsidian`: no network. */
describe("fence F2 (hierarchies): Delete and Refresh now leave the vault's files untouched", () => {
	let rig: PopupRig;
	let g: ReturnType<typeof guard>;
	let filesBefore: string[];
	let contentsBefore: [string, string][];

	const contents = (): [string, string][] => [...rig.app.vault.contents.entries()].sort(([a], [b]) => a.localeCompare(b));
	/** Snapshots the vault now: call after the test has set the scene (a changed CSV, a new file in the folder). */
	const snapshot = (): void => {
		filesBefore = rig.vaultFiles();
		contentsBefore = contents();
		g = guard({ app: rig.app } as unknown as Fixture);
	};
	const expectNoWrite = (): void => {
		expect(g.mutatingCalls()).toEqual([]);
		expect(g.fired()).toEqual([]);
		expect(rig.vaultFiles()).toEqual(filesBefore);
		expect(contents()).toEqual(contentsBefore);
	};

	beforeEach(() => {
		vi.useFakeTimers();
		rig = setupPopupRig();
	});
	afterEach(() => teardownPopupRig());

	/** Changes what the source reads, so the refresh really has something to do. */
	const changeSource: Record<SourceKind, () => void> = {
		api: () => popupRequestMock.mockImplementation(async () => ({ status: 200, text: JSON.stringify([...JSON.parse(POPUP_SAMPLE_API), { id: "new", name: "Newcomer" }]) })),
		csv: () => rig.vaultContents().set("Notes/boats.csv", `${BOATS_CSV.trimEnd()}\nb99,Brand new\n`),
		"markdown-table": () => rig.vaultContents().set("Notes/crew.md", crewNote(["c1", "Ada"], ["c2", "Bo"], ["c3", "Cy"])),
		folder: () => rig.app.vault.seedFile("Projects/Gamma.md"),
	};

	it.each(SOURCE_KINDS)("Refresh now on a %s hierarchy, with new data and then without, writes nothing to the vault", async (kind) => {
		await addSourced(rig, kind);
		changeSource[kind]();
		snapshot();
		await popupAction(rig, "Src", "Refresh now");
		await popupAction(rig, "Src", "Refresh now");
		expect(JSON.stringify(rig.vm.getViews())).toMatch(/Newcomer|Brand new|Cy|Gamma/); // it did refresh
		expectNoWrite();
	});

	it("Refresh now of a CSV hierarchy whose file is gone writes nothing either", async () => {
		await addSourced(rig, "csv");
		await rig.app.vault.delete(rig.app.vault.getAbstractFileByPath("Notes/boats.csv")!); // the scene's own delete
		snapshot();
		const sceneCalls = g.mutatingCalls();
		expect(sceneCalls).toEqual(["delete"]);
		await popupAction(rig, "Src", "Refresh now");
		expect(g.mutatingCalls()).toEqual(sceneCalls); // the refresh added no write
		expect(g.fired()).toEqual([]);
		expect(rig.vaultFiles()).toEqual(filesBefore);
		expect(contents()).toEqual(contentsBefore);
	});

	it.each(SOURCE_KINDS)("Delete on a %s hierarchy, confirmed, removes its rows and writes nothing to the vault", async (kind) => {
		await addSourced(rig, kind);
		snapshot();
		await popupAction(rig, "Src", "Delete");
		expect(dialogText()).toContain("Delete"); // the counted confirmation is open
		dialogButton("Delete")!.click();
		await popupSettle();
		expect(node(rig).hierarchies).toBeUndefined(); // it did delete
		expectNoWrite();
	});

	it("Delete on a Folder hierarchy that lists vault files leaves every one of them in the vault", async () => {
		await addSourced(rig, "folder");
		const listed = rig.vaultFiles().filter((p) => p.startsWith("Projects/"));
		expect(listed).toEqual(["Projects/Alpha.md", "Projects/Beta.md"]);
		snapshot();
		await popupAction(rig, "Src", "Delete");
		dialogButton("Delete")!.click();
		await popupSettle();
		expect(rig.vaultFiles().filter((p) => p.startsWith("Projects/"))).toEqual(listed);
		expectNoWrite();
	});

	it("Delete on an Outside-Vault Folder hierarchy drops only the stored path and writes nothing to the vault", async () => {
		const made = rig.vm.createSourcedHierarchy(rig.view.id, rig.row.id, { id: "h-out", name: "Out", type: "folder", children: [], folderSource: { location: "outside", path: "", showFiles: true, showFolders: true } });
		expect(made.ok).toBe(true);
		rig.paths.set(rig.row.id, "/Volumes/External/Notes");
		snapshot();
		await popupAction(rig, "Out", "Delete");
		dialogButton("Delete")!.click();
		await popupSettle();
		expect(rig.paths.get(rig.row.id)).toBe("");
		expect(node(rig).hierarchies).toBeUndefined();
		expectNoWrite();
	});

	it("Delete cancelled, and Delete on a Meta hierarchy, write nothing to the vault", async () => {
		await addSourced(rig, "csv");
		rig.vm.createHierarchy(rig.view.id, rig.row.id, "Plain", "meta");
		snapshot();
		await popupAction(rig, "Src", "Delete");
		dialogButton("Cancel")!.click();
		await popupSettle();
		expect(node(rig).hierarchies).toHaveLength(2); // nothing deleted
		await popupAction(rig, "Plain", "Delete"); // empty Meta: no confirmation
		expect(node(rig).hierarchies).toHaveLength(1);
		expectNoWrite();
	});
});

describe("fence (PR-12): a Folder hierarchy's depth makes no vault write", () => {
	it("setting, changing and resetting the depth of its root and of a sub-folder, through the real popup, touches neither the vault nor any note", async () => {
		const rig = makeFolderRig();
		const writes = UNIMPLEMENTED_WRITES.map((name) => {
			const spy = vi.fn();
			(rig.app.vault as unknown as Record<string, unknown>)[name] = spy;
			return spy;
		});
		const fm = rig.app.fileManager as unknown as Record<string, unknown>;
		const fmSpies = ["trashFile", "processFrontMatter"].map((name) => (fm[name] = vi.fn()) as ReturnType<typeof vi.fn>);
		const mutating = (): string[] => rig.app.vault.calls.filter((c) => MUTATING.includes(c));
		const before = mutating();
		const right = (el: Element): void => void el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
		const entry = (): HTMLElement =>
			Array.from(document.querySelectorAll<HTMLElement>(".atlas-hierarchy-entry")).find((el) => el.querySelector(".atlas-hierarchy-label")?.textContent === "Src")!;
		const choose = (title: string): void => void rig.menus.at(-1)!.items.find((i) => i.title === title)!.clickHandler!();
		const subRow = (): HTMLElement => Array.from(rig.pane.querySelectorAll<HTMLElement>(".atlas-row-unit")).find((el) => el.textContent === "Sub")!;
		await rig.paint();
		for (const title of ["All levels", "Off", "One level", "Reset"]) {
			subRow().dispatchEvent(new Event("pointerenter"));
			right(subRow().querySelector(".atlas-chevron")!);
			right(entry());
			choose(title);
			await rig.paint();
		}
		const anchor = document.body.createDiv({ cls: "atlas-chevron" });
		(folderProto.openHierarchyPopupFor as unknown as (...a: unknown[]) => void).call(rig.fake, rig.host(), rig.view, anchor);
		right(entry());
		choose("All levels");
		await rig.paint();
		expect(mutating()).toEqual(before);
		expect(writes.every((spy) => spy.mock.calls.length === 0)).toBe(true);
		expect(fmSpies.every((spy) => spy.mock.calls.length === 0)).toBe(true);
		expect(rig.host().depth).toBeDefined();
	});
});
