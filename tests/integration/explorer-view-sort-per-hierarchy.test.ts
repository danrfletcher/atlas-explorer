import { describe, expect, it, vi } from "vitest";
import { Menu } from "obsidian";
import { callRenderNodeList, makeFakeExplorer, makeStatusesManager, proto, realNode, rowOrder, view } from "../unit/explorer-view-sort-truncate-helpers";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { ViewsManager } from "../../src/views";
import { childrenOf, withShownSort } from "../../src/hierarchies";
import type { App } from "obsidian";
import type { ViewNode } from "../../src/types";

/** Hierarchies per item (PR-3): Sort children… is per hierarchy, driven through the real menu, the real
 * `ViewsManager` writes and the real render pass (`renderNodeList`). */

function folder(): ViewNode {
	return {
		id: "folder",
		type: "meta",
		label: "Folder",
		statusEnabled: true,
		statusSetId: "S",
		shownHierarchyId: "h-a",
		hierarchies: [
			{ id: "h-a", name: "Meta", type: "meta", children: [realNode("a-done", { explicitStatusId: "done" }), realNode("a-todo", { explicitStatusId: "todo" }), realNode("a-doing", { explicitStatusId: "doing" })] },
			{ id: "h-b", name: "Example 2", type: "meta", children: [realNode("b-done", { explicitStatusId: "done" }), realNode("b-todo", { explicitStatusId: "todo" })] },
		],
	} as unknown as ViewNode;
}

function rig() {
	const v = { id: "v1", name: "Default", inboxMode: "view" as const, root: [folder()] };
	const vm = new ViewsManager({} as App, [v], "v1", () => {});
	const sm = makeStatusesManager();
	const plugin = { viewsManager: vm, statusesManager: sm, settings: DEFAULT_SETTINGS, app: {}, unitIndex: { getUnits: () => [] } };
	const host = { plugin, openClickActionModal: vi.fn() };
	const row = () => vm.getNode("v1", "folder")!;

	/** The rows the explorer renders under the folder, in order, for whichever hierarchy it shows now. */
	async function rendered(): Promise<string[]> {
		const fake = makeFakeExplorer(sm, {
			plugin: { statusesManager: sm, settings: DEFAULT_SETTINGS, viewsManager: { setApiItemStatus: vi.fn(), managedRowFilterState: vi.fn(() => "shown") } },
		} as never);
		Object.assign(fake, { selectedBucketNodeIds: new Set<string>() });
		const container = document.createElement("div");
		await callRenderNodeList(fake, childrenOf(row()), container, view, 1, [row()], row());
		return rowOrder(container);
	}

	/** Opens the folder's real menu, then its Sort children… chooser, and returns the chooser's items. */
	function chooser(): Menu {
		let built: Menu | undefined;
		const show = vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
			built = this;
		});
		(proto.showMetaFolderMenu as unknown as (evt: MouseEvent, node: ViewNode, v: unknown) => void).call(host, new MouseEvent("contextmenu"), row(), vm.getView("v1")!);
		show.mockRestore();
		built!.items.find((i) => i.title === "Sort children…")!.clickHandler!();
		return Menu.shownAtPosition[Menu.shownAtPosition.length - 1];
	}
	const ticked = (menu: Menu): string[] => menu.items.filter((i) => i.checked).map((i) => i.title);
	const pick = (menu: Menu, title: string) => menu.items.find((i) => i.title === title)!.clickHandler!();
	return { vm, row, rendered, chooser, ticked, pick };
}

describe("Sort children… is per hierarchy: the real menu and the real render", () => {
	it("a sort picked on one hierarchy orders that hierarchy only, and the ticks and order follow a switch", async () => {
		const { vm, rendered, chooser, ticked, pick } = rig();
		// Shown: Meta, no sort yet → build order, Manual ticked.
		expect(await rendered()).toEqual(["a-done", "a-todo", "a-doing"]);
		expect(ticked(chooser())).toContain("Manual");

		pick(chooser(), "Status");
		expect(await rendered()).toEqual(["a-todo", "a-doing", "a-done"]);
		expect(ticked(chooser())).toContain("Status");

		// Reverse flips the shown hierarchy's direction.
		pick(chooser(), "Reverse order");
		expect(await rendered()).toEqual(["a-done", "a-doing", "a-todo"]);

		// Switch to Example 2: its own list, still in build order, Manual ticked, Reverse unticked.
		vm.switchHierarchy("v1", "folder", "h-b");
		expect(await rendered()).toEqual(["b-done", "b-todo"]);
		const other = chooser();
		expect(ticked(other)).toEqual(["Manual"]);
		expect(other.items.find((i) => i.title === "Reverse order")!.disabled).toBe(true);

		// Sort Example 2 alphabetical-by-status without touching Meta's.
		pick(other, "Status");
		expect(await rendered()).toEqual(["b-todo", "b-done"]);

		// Back to Meta: its own sort (Status, reversed) is still there.
		vm.switchHierarchy("v1", "folder", "h-a");
		expect(await rendered()).toEqual(["a-done", "a-doing", "a-todo"]);
		const back = chooser();
		expect(ticked(back)).toEqual(expect.arrayContaining(["Status", "Reverse order"]));
	});

	it("the status the row governs stays on the row whichever hierarchy is shown", async () => {
		const { vm, row, rendered, pick, chooser } = rig();
		pick(chooser(), "Status");
		vm.switchHierarchy("v1", "folder", "h-b");
		// Status sorting still ranks by the row's status set although this hierarchy has no sort of its own.
		pick(chooser(), "Status");
		expect(await rendered()).toEqual(["b-todo", "b-done"]);
		expect(row().statusSetId).toBe("S");
		expect(row().sortMode).toBeUndefined();
	});

	it("the sort indicator on the row reads the shown hierarchy", () => {
		const { vm, row, pick, chooser } = rig();
		const indicator = (): boolean => {
			const rowEl = document.createElement("div");
			const sm = makeStatusesManager();
			const fake = makeFakeExplorer(sm, { plugin: { statusesManager: sm, settings: DEFAULT_SETTINGS, viewsManager: {} } } as never);
			const governor = sm.findSortGovernor([row()]);
			(proto.renderSortIndicator as unknown as (el: HTMLElement, node: ViewNode, governor: unknown) => void).call(fake, rowEl, withShownSort(row()), governor);
			return rowEl.querySelector(".atlas-sort-indicator") !== null;
		};
		expect(indicator()).toBe(false);
		pick(chooser(), "Status");
		expect(indicator()).toBe(true);
		vm.switchHierarchy("v1", "folder", "h-b");
		expect(indicator()).toBe(false);
	});
});
