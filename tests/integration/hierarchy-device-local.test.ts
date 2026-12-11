import { beforeEach, describe, expect, it } from "vitest";
import { App } from "obsidian";
import { ViewsManager, collectApiSourceNodeIdPairs } from "../../src/views";
import { ApiHeadersStore } from "../../src/api-headers-store";
import { newSourceHierarchy, sanitizeHierarchyShape, sourceStoreKey } from "../../src/hierarchies";
import type { ApiSourceConfig, Hierarchy, UnitRef, View, ViewNode } from "../../src/types";

/** PR-10: a data-source hierarchy made with the + modal keeps its device-local token under `<rowId>#<hierarchyId>`
 * (the row's first source keeps the row id), so two API hierarchies on one item never share a token; Duplicate copies
 * each token to the clone's own key and removing the row deletes them all. Real `ViewsManager`, real store. */

const api = (url: string): ApiSourceConfig => ({ url, method: "GET", mapping: { idField: "id", labelField: "name" }, mode: "merge", refreshOnViewLoad: false });
const BLOCK: UnitRef = { kind: "file", path: "Notes/Boat ideas.md" };

let vm: ViewsManager;
let view: View;
let row: ViewNode;
let store: ApiHeadersStore;

function addApi(name: string, url: string): Hierarchy {
	const draft = newSourceHierarchy(name, "api");
	draft.apiSource = api(url);
	const made = vm.createSourcedHierarchy(view.id, row.id, draft);
	if (!made.ok) throw new Error(made.message);
	return vm.getNode(view.id, row.id)!.hierarchies!.find((h) => h.id === made.id) as Hierarchy;
}

beforeEach(() => {
	const app = new App();
	vm = new ViewsManager(app, [], "", () => {});
	view = vm.getViews()[0];
	row = vm.placeUnit(view.id, BLOCK, null)!;
	store = new ApiHeadersStore(app as never);
});

describe("device-local keys of several data-source hierarchies", () => {
	it("the first keeps the row id, later ones get their own key, and the flag is the only trace in data.json", () => {
		const first = addApi("One", "https://example.test/one");
		const second = addApi("Two", "https://example.test/two");
		const live = vm.getNode(view.id, row.id)!;
		expect(sourceStoreKey(live, first)).toBe(row.id);
		expect(sourceStoreKey(live, second)).toBe(`${row.id}#${second.id}`);
		expect(second.deviceKeyed).toBe(true);
		expect(first.deviceKeyed).toBeUndefined();
	});

	it("Duplicate copies each hierarchy's token to the clone's own key", () => {
		const first = addApi("One", "https://example.test/one");
		const second = addApi("Two", "https://example.test/two");
		const live = vm.getNode(view.id, row.id)!;
		store.set(sourceStoreKey(live, first), [{ key: "Authorization", value: "Bearer one" }]);
		store.set(sourceStoreKey(live, second), [{ key: "Authorization", value: "Bearer two" }]);

		const clone = vm.duplicateNode(view.id, row.id)!;
		for (const pair of collectApiSourceNodeIdPairs(live, clone)) store.set(pair.cloneId, store.get(pair.originalId));

		const cloneHierarchies = (vm.getNode(view.id, clone.id)!.hierarchies ?? []) as Hierarchy[];
		const cloneKeys = cloneHierarchies.filter((h) => h.apiSource).map((h) => sourceStoreKey(vm.getNode(view.id, clone.id)!, h));
		expect(cloneKeys).toHaveLength(2);
		expect(new Set(cloneKeys).size).toBe(2);
		expect(cloneKeys.map((k) => store.get(k)[0].value).sort()).toEqual(["Bearer one", "Bearer two"]);
		expect(cloneKeys.some((k) => [row.id, `${row.id}#${first.id}`, `${row.id}#${second.id}`].includes(k))).toBe(false);
	});

	it("removing the row drops every entry of it and none of another row's", () => {
		const first = addApi("One", "https://example.test/one");
		const second = addApi("Two", "https://example.test/two");
		const live = vm.getNode(view.id, row.id)!;
		store.set(sourceStoreKey(live, first), [{ key: "A", value: "1" }]);
		store.set(sourceStoreKey(live, second), [{ key: "A", value: "2" }]);
		store.set(`${row.id}x`, [{ key: "A", value: "other row, a longer id with the same start" }]);
		store.deleteAllOf(row.id);
		expect(store.get(row.id)).toEqual([]);
		expect(store.get(`${row.id}#${second.id}`)).toEqual([]);
		expect(store.get(`${row.id}x`)).toHaveLength(1);
	});

	it("a stray deviceKeyed flag on a Meta hierarchy, or a non-true one, is dropped when the row is sanitized", () => {
		const meta = { id: "m1", name: "Plain", type: "meta", children: [], deviceKeyed: true };
		const csv = { id: "c1", name: "Csv", type: "csv", children: [], deviceKeyed: "yes" };
		const ok = { id: "a1", name: "Api", type: "api", children: [], deviceKeyed: true };
		const stray = { id: "n1", type: "unit", hierarchies: [meta, csv, ok] } as unknown as ViewNode;
		sanitizeHierarchyShape(stray);
		const kept = stray.hierarchies as Hierarchy[];
		expect(kept.map((h) => [h.id, h.deviceKeyed])).toEqual([["m1", undefined], ["c1", undefined], ["a1", true]]);
	});
});
