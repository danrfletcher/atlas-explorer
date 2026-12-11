/** Hierarchies per item (PR-3): the three-hierarchy fixture (Meta + second Meta + CSV, a sort on each Meta hierarchy)
 * through the real `ViewsManager`: the sorts stay per hierarchy, Duplicate copies all three with new ids, and one
 * removal follows the one rule. */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { App } from "../mocks/obsidian";
import { ViewsManager } from "../../src/views";
import { childrenOf, sortFieldsOf } from "../../src/hierarchies";
import type { View } from "../../src/types";

function load(): ViewsManager {
	const data = JSON.parse(readFileSync(join(__dirname, "../fixtures/data-three-hierarchies.json"), "utf8")) as { views: View[]; activeViewId: string };
	return new ViewsManager(new App() as never, data.views, data.activeViewId, () => {});
}

describe("three-hierarchy fixture", () => {
	it("each Meta hierarchy reads its own sort, the CSV one reads none", () => {
		const vm = load();
		const read = (hid: string) => {
			vm.switchHierarchy("default", "trip", hid);
			return sortFieldsOf(vm.getNode("default", "trip")!);
		};
		expect(read("h-meta")).toEqual({ sortMode: "alphabetical" });
		expect(read("h-ex2")).toEqual({ sortMode: "status", sortReverse: true });
		expect(read("h-boats")).toEqual({});
	});

	it("Duplicate copies all three hierarchies with new ids, their sorts and the CSV config, and not the rows", () => {
		const vm = load();
		const clone = vm.duplicateNode("default", "trip")!;
		const original = vm.getNode("default", "trip")!;
		expect(clone.id).not.toBe("trip");
		expect(clone.hierarchies!.map((h) => [h.name, h.type, h.sortMode, h.sortReverse])).toEqual([
			["Meta", "meta", "alphabetical", undefined],
			["Example 2", "meta", "status", true],
			["Boats", "csv", undefined, undefined],
		]);
		const ids = new Set([...original.hierarchies!.map((h) => h.id), ...clone.hierarchies!.map((h) => h.id)]);
		expect(ids.size).toBe(6);
		expect(clone.hierarchies![2].csvSource).toMatchObject({ type: "csv", path: "Data/boats.csv" });
		expect(Object.keys(clone.hierarchies![2].apiItemState ?? {})).toEqual([]);
		expect(childrenOf(clone).map((c) => c.ref && (c.ref as { path: string }).path)).toEqual(["Trip/A.md", "Trip/B.md"]);
		expect(childrenOf(clone).map((c) => c.id)).not.toEqual(["trip-a", "trip-b"]);
	});

	it("removing the row (Meta shown) lifts A and B, sends C to the inbox, and drops the CSV rows", () => {
		const vm = load();
		const result = vm.unplaceNode("default", "trip")!;
		expect(result.liftedIds).toEqual(["trip-a", "trip-b"]);
		expect(vm.getView("default")!.root.map((n) => n.id)).toEqual(["trip-a", "trip-b"]);
		expect(vm.isPlaced("default", { kind: "file", path: "Trip/C.md" })).toBe(false);
		expect(vm.getNode("default", "trip")).toBeNull();
	});

	it("removing the row with the CSV hierarchy shown lifts nothing", () => {
		const vm = load();
		vm.switchHierarchy("default", "trip", "h-boats");
		const result = vm.unplaceNode("default", "trip")!;
		expect(result.liftedIds).toEqual([]);
		expect(vm.getView("default")!.root).toEqual([]);
	});
});
