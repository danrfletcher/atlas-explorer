import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "obsidian";

vi.mock("../../src/api-request-obsidian", () => ({ obsidianRequestImpl: vi.fn() }));

import { AtlasExplorerView } from "../../src/explorer-view";
import { CsvSourceController } from "../../src/csv-source-controller";
import { MarkdownTableSourceController } from "../../src/markdown-table-source-controller";
import { ApiSourceController } from "../../src/api-source-controller";
import { ViewsManager } from "../../src/views";
import { Hierarchy, View, ViewNode } from "../../src/types";
import { flatChildren } from "../../src/hierarchies";
import { BOATS_CSV, SAMPLE_API, SOURCE_KINDS, SourceKind, addSourced, clickMenuItem, crewNote, entryEl, openPopup, rightClick, hierarchyNamed, node, popupAction, requestMock, setupPopupRig, settle, teardownPopupRig, PopupRig, FillMode } from "../popup-source-rig";

/** PR-2 (S3): a data-source refresh that finds the same data tells the explorer nothing, so the list
 * does not repaint on every view load / focus regain. These call the real `refreshCsvSource`,
 * `refreshMarkdownTableSource` and `refreshApiSource` on `AtlasExplorerView` with the real controllers
 * and a real `ViewsManager`, and count what its change listeners hear. */

type ProtoMethods = Record<string, (...args: unknown[]) => unknown>;
const proto = AtlasExplorerView.prototype as unknown as ProtoMethods;

function setup(node: ViewNode) {
	const app = new App();
	const view: View = { id: "v1", name: "Default", inboxMode: "view", root: [node] };
	const persist = vi.fn();
	const viewsManager = new ViewsManager(app, [view], "v1", persist);
	const listener = vi.fn();
	viewsManager.onChange(listener);
	const csvSourceController = new CsvSourceController();
	const markdownTableSourceController = new MarkdownTableSourceController();
	const apiSourceController = new ApiSourceController();
	const refresh = (method: string, spy: { mock: { results: { value: unknown }[] } }) => {
		const fake = {
			plugin: {
				app,
				viewsManager,
				csvSourceController,
				markdownTableSourceController,
				apiSourceController,
				apiHeadersStore: { get: () => [] },
			},
			openConfirmDeleteModals: [],
		};
		proto[method].call(fake, view, node, "automatic");
		return spy.mock.results[spy.mock.results.length - 1].value as Promise<void>;
	};
	return { app, viewsManager, persist, listener, csvSourceController, markdownTableSourceController, apiSourceController, refresh };
}

describe("PR-2 (S3): an unchanged CSV refresh does not repaint", () => {
	it("the first refresh notifies and saves; an identical one afterwards neither", async () => {
		const node: ViewNode = {
			id: "n1",
			type: "meta",
			label: "CSV folder",
			children: [],
			csvSource: { path: "data.csv", mapping: { idField: "id", labelField: "name" }, mode: "merge" },
		};
		const t = setup(node);
		await t.app.vault.create("data.csv", "id,name\n1,One\n2,Two\n");
		const spy = vi.spyOn(t.csvSourceController, "refresh");

		await t.refresh("refreshCsvSource", spy);
		expect(t.listener).toHaveBeenCalledTimes(1);
		expect(t.persist).toHaveBeenCalledTimes(1);
		t.listener.mockClear();
		t.persist.mockClear();

		await t.refresh("refreshCsvSource", spy);
		await t.refresh("refreshCsvSource", spy);

		expect(t.listener).not.toHaveBeenCalled();
		expect(t.persist).not.toHaveBeenCalled();
	});

	it("a refresh that finds a changed file still notifies", async () => {
		const node: ViewNode = {
			id: "n1",
			type: "meta",
			label: "CSV folder",
			children: [],
			csvSource: { path: "data.csv", mapping: { idField: "id", labelField: "name" }, mode: "merge" },
		};
		const t = setup(node);
		const file = await t.app.vault.create("data.csv", "id,name\n1,One\n");
		const spy = vi.spyOn(t.csvSourceController, "refresh");
		await t.refresh("refreshCsvSource", spy);
		t.listener.mockClear();

		await t.app.vault.modify(file, "id,name\n1,One\n2,Two\n");
		await t.refresh("refreshCsvSource", spy);

		expect(t.listener).toHaveBeenCalledTimes(1);
	});
});

describe("PR-2 (S3): an unchanged Markdown-table refresh does not repaint", () => {
	it("the first refresh notifies; an identical one afterwards does not", async () => {
		const node: ViewNode = {
			id: "n1",
			type: "meta",
			label: "Table folder",
			children: [],
			markdownTableSource: { path: "table.md", tableIndex: 0, mapping: { idField: "id", labelField: "name" }, mode: "merge" },
		};
		const t = setup(node);
		await t.app.vault.create("table.md", "| id | name |\n|---|---|\n| 1 | One |\n");
		const spy = vi.spyOn(t.markdownTableSourceController, "refresh");

		await t.refresh("refreshMarkdownTableSource", spy);
		expect(t.listener).toHaveBeenCalledTimes(1);
		t.listener.mockClear();

		await t.refresh("refreshMarkdownTableSource", spy);

		expect(t.listener).not.toHaveBeenCalled();
		expect(t.persist).toHaveBeenCalledTimes(1); // only the first refresh saved
	});
});

describe("PR-2 (S3): a changed Markdown-table refresh notifies once", () => {
	const tableNode = (): ViewNode => ({
		id: "n1",
		type: "meta",
		label: "Table folder",
		children: [],
		markdownTableSource: { path: "table.md", tableIndex: 0, mapping: { idField: "id", labelField: "name" }, mode: "merge" },
	});

	it("an edited table cell notifies exactly once, and the refresh after it notifies nobody", async () => {
		const t = setup(tableNode());
		const file = await t.app.vault.create("table.md", "| id | name |\n|---|---|\n| 1 | One |\n");
		const spy = vi.spyOn(t.markdownTableSourceController, "refresh");
		await t.refresh("refreshMarkdownTableSource", spy);
		t.listener.mockClear();

		await t.app.vault.modify(file, "| id | name |\n|---|---|\n| 1 | Uno |\n");
		await t.refresh("refreshMarkdownTableSource", spy);
		expect(t.listener).toHaveBeenCalledTimes(1);
		expect(Object.values(t.viewsManager.getViews()[0].root[0].apiItemState ?? {}).map((item) => item.label)).toContain("Uno");

		await t.refresh("refreshMarkdownTableSource", spy);
		expect(t.listener).toHaveBeenCalledTimes(1);
	});

	it("an added table row notifies exactly once", async () => {
		const t = setup(tableNode());
		const file = await t.app.vault.create("table.md", "| id | name |\n|---|---|\n| 1 | One |\n");
		const spy = vi.spyOn(t.markdownTableSourceController, "refresh");
		await t.refresh("refreshMarkdownTableSource", spy);
		t.listener.mockClear();

		await t.app.vault.modify(file, "| id | name |\n|---|---|\n| 1 | One |\n| 2 | Two |\n");
		await t.refresh("refreshMarkdownTableSource", spy);

		expect(t.listener).toHaveBeenCalledTimes(1);
	});
});

describe("PR-2 (S3): an unchanged API refresh does not repaint", () => {
	it("the first refresh notifies; an identical one afterwards does not", async () => {
		const node: ViewNode = {
			id: "n1",
			type: "meta",
			label: "API folder",
			children: [],
			apiSource: { url: "https://example.test/items", method: "GET", mapping: { idField: "id", labelField: "name" }, mode: "merge", refreshOnViewLoad: false },
		};
		const t = setup(node);
		// The explorer calls the module-level `obsidianRequestImpl`; the controller is what takes it, so
		// the real controller is wrapped to hand it a canned response instead.
		const real = t.apiSourceController.refresh.bind(t.apiSourceController);
		const spy = vi.spyOn(t.apiSourceController, "refresh").mockImplementation((n, source, headers, persist, deps) =>
			real(n, source, headers, persist, { ...deps, requestImpl: async () => ({ status: 200, text: JSON.stringify([{ id: "1", name: "One" }]) }) }),
		);

		await t.refresh("refreshApiSource", spy);
		expect(t.listener).toHaveBeenCalledTimes(1);
		t.listener.mockClear();

		await t.refresh("refreshApiSource", spy);
		await t.refresh("refreshApiSource", spy);

		expect(t.listener).not.toHaveBeenCalled();
	});
});


/** PR-11 (G11, E13): the popup's own Refresh now, for all four types. It repaints the explorer once when the data
 * changed and not at all when it did not, and a row that vanished from the source follows the hierarchy's Fill mode,
 * unchanged: Merge keeps it as 'not found' with its status and note, Append keeps it and clears its link, Overwrite
 * deletes it. In-memory vault fixtures and a mocked HTTP layer (`api-request-obsidian`): no network. */
describe("PR-11: Refresh now from the popup repaints once", () => {
	let rig: PopupRig;
	beforeEach(() => {
		vi.useFakeTimers();
		rig = setupPopupRig();
	});
	afterEach(() => teardownPopupRig());

	/** What the hierarchy shows: its rows' labels and the paths of its managed rows (timestamps left out). */
	const shownRows = (): string => JSON.stringify([flatLabels(hierarchyNamed(rig, "Src")), flatChildren(node(rig)).map((n) => n.ref?.path)]);

	const change: Record<SourceKind, () => void> = {
		api: () => requestMock.mockImplementation(async () => ({ status: 200, text: JSON.stringify([...JSON.parse(SAMPLE_API), { id: "new", name: "Newcomer" }]) })),
		csv: () => rig.vaultContents().set("Notes/boats.csv", `${BOATS_CSV.trimEnd()}\nb99,Brand new\n`),
		"markdown-table": () => rig.vaultContents().set("Notes/crew.md", crewNote(["c1", "Ada"], ["c2", "Bo"], ["c3", "Cy"])),
		folder: () => rig.app.vault.seedFile("Projects/Gamma.md"),
	};

	it.each(SOURCE_KINDS)("%s: a refresh that finds new data notifies once; the next one, finding the same data, notifies nobody", async (kind) => {
		await addSourced(rig, kind);
		rig.listener.mockClear();
		rig.flushSave.mockClear();

		change[kind]();
		await popupAction(rig, "Src", "Refresh now");
		expect(rig.listener).toHaveBeenCalledTimes(1);
		const rows = shownRows();
		expect(rows).toMatch(/Newcomer|Brand new|Cy|Gamma/);

		rig.listener.mockClear();
		await popupAction(rig, "Src", "Refresh now");
		await popupAction(rig, "Src", "Refresh now");
		expect(rig.listener).not.toHaveBeenCalled();
		expect(shownRows()).toBe(rows);
	});

	it("a rapid double click on Refresh now of a CSV hierarchy repaints once", async () => {
		await addSourced(rig, "csv");
		rig.listener.mockClear();
		change.csv();
		await openPopup(rig);
		rightClick(entryEl("Src"));
		clickMenuItem(rig, "Refresh now");
		clickMenuItem(rig, "Refresh now"); // before the first refresh has finished
		await settle();
		expect(rig.listener).toHaveBeenCalledTimes(1);
		expect(flatLabels(hierarchyNamed(rig, "Src"))).toHaveLength(13);
	});
});

const flatLabels = (h: Hierarchy): string[] => (h.apiCache?.rows ?? []).map((r) => r.label);

describe("PR-11 (E13): a refresh from the popup follows the hierarchy's Fill mode after a row vanished", () => {
	let rig: PopupRig;
	beforeEach(() => {
		vi.useFakeTimers();
		rig = setupPopupRig();
	});
	afterEach(() => teardownPopupRig());

	/** Makes the second row of the source disappear from where it comes from. */
	const vanish: Record<SourceKind, () => void> = {
		api: () => requestMock.mockImplementation(async () => ({ status: 200, text: JSON.stringify(JSON.parse(SAMPLE_API).slice(0, 1)) })),
		csv: () => rig.vaultContents().set("Notes/boats.csv", BOATS_CSV.split("\n").slice(0, 2).join("\n") + "\n"),
		"markdown-table": () => rig.vaultContents().set("Notes/crew.md", crewNote(["c1", "Ada"])),
		folder: () => {
			// As in Obsidian: the file goes, and the plugin's delete handler runs on it; Refresh now comes after.
			const file = rig.app.vault.getAbstractFileByPath("Projects/Beta.md")!;
			void rig.app.vault.delete(file);
			rig.vm.onVaultDelete("Projects/Beta.md");
		},
	};
	const NOTE = { kind: "file", path: "Notes/Boat ideas.md" } as const;

	/** The rows of the hierarchy after a refresh, the vanished one's state, and whether it is still listed. */
	function outcome(h: Hierarchy, kind: SourceKind) {
		if (kind === "folder") {
			const placeholder = Object.values(h.apiItemState ?? {}).find((s) => s.label === "Beta");
			return { listed: flatChildren(node(rig)).some((n) => n.ref?.path === "Projects/Beta.md") || !!placeholder, state: placeholder };
		}
		const secondId = h.apiItemOrder!.find((id) => h.apiItemState?.[id]?.label !== undefined && id === secondIds.get(kind));
		return { listed: secondId !== undefined, state: secondId ? h.apiItemState![secondId] : undefined };
	}
	const secondIds = new Map<SourceKind, string>();

	async function prepare(kind: SourceKind, mode: FillMode): Promise<Hierarchy> {
		const h = await addSourced(rig, kind, "Src", mode);
		if (kind === "folder") return h;
		const sourceOf = h.apiSource ?? h.csvSource ?? h.markdownTableSource!;
		sourceOf.confirmBeforeDelete = false;
		const second = h.apiItemOrder![1];
		secondIds.set(kind, second);
		h.apiItemState![second].explicitStatusId = "done";
		h.apiItemState![second].noteRef = NOTE;
		return h;
	}

	it.each(SOURCE_KINDS)("%s, Merge: the vanished row is kept as 'not found'", async (kind) => {
		await prepare(kind, "merge");
		vanish[kind]();
		await popupAction(rig, "Src", "Refresh now");
		const { listed, state } = outcome(hierarchyNamed(rig, "Src"), kind);
		expect(listed).toBe(true);
		expect(state).toMatchObject({ notFound: true });
		expect(state?.lastSeenAt).toEqual(expect.any(String));
		if (kind !== "folder") expect(state).toMatchObject({ explicitStatusId: "done", noteRef: NOTE });
	});

	// Append never marks a row. A Folder row's link is the file that is now gone, so it is cleared; an API, CSV or
	// Markdown Table row is kept exactly as it was (`mergeApiItems`: "a row no longer reported is kept ... never marked").
	it.each(SOURCE_KINDS)("%s, Append: the vanished row is kept, never marked, and a Folder row's link to the gone file is cleared", async (kind) => {
		await prepare(kind, "append");
		vanish[kind]();
		await popupAction(rig, "Src", "Refresh now");
		const { listed, state } = outcome(hierarchyNamed(rig, "Src"), kind);
		expect(listed).toBe(true);
		expect(state?.notFound).toBeFalsy();
		if (kind === "folder") expect(state?.noteRef).toBeUndefined();
		else expect(state).toMatchObject({ explicitStatusId: "done", noteRef: NOTE });
	});

	it.each(SOURCE_KINDS)("%s, Overwrite: the vanished row is deleted", async (kind) => {
		await prepare(kind, "overwrite");
		vanish[kind]();
		await popupAction(rig, "Src", "Refresh now");
		const { listed, state } = outcome(hierarchyNamed(rig, "Src"), kind);
		expect(listed).toBe(false);
		expect(state).toBeUndefined();
		expect(Object.values(hierarchyNamed(rig, "Src").apiItemState ?? {}).filter((s) => s.notFound)).toHaveLength(0);
	});
});
