import { describe, expect, it } from "vitest";
import { buildFixture, file, folder, inboxKeys } from "../auto-promotion-fixtures";
import type { Fixture } from "../auto-promotion-fixtures";

/** PR-2 (G10, GP7, F5): an item in any Meta hierarchy counts as placed, so switching hierarchies never changes the
 * inbox, and deleting a Meta gives its items back to it. Real `UnitIndex` and `ViewsManager`. */

const MODE = ["view", "global"] as const;

function setup(): { fx: Fixture; moduleId: string; ids: { a: string; b: string } } {
	const fx = buildFixture({ autoPromotion: true });
	const moduleNode = fx.views.placeUnit(fx.viewId, folder("Alpha"), null)!;
	const a = fx.views.placeUnit(fx.viewId, file("Alpha/manual.md"), moduleNode.id)!;
	const b = fx.views.placeUnit(fx.viewId, file("Alpha/both.md"), moduleNode.id)!;
	return { fx, moduleId: moduleNode.id, ids: { a: a.id, b: b.id } };
}

const entryId = (fx: Fixture, nodeId: string, name: string): string => fx.views.getHierarchyEntries(fx.viewId, nodeId).find((e) => e.name === name)!.id;

describe.each(MODE)("the inbox, %s mode", (mode) => {
	it("holds neither placed item, and the module itself is placed too", () => {
		const { fx } = setup();
		const keys = inboxKeys(fx, mode);
		expect(keys).not.toContain("file:Alpha/manual.md");
		expect(keys).not.toContain("file:Alpha/both.md");
		expect(keys).not.toContain("folder:Alpha");
		expect(keys).toContain("file:Beta/addedOnly.md");
	});

	it("is identical before and after switching to a blank hierarchy, to Disk, and back", () => {
		const { fx, moduleId } = setup();
		const before = inboxKeys(fx, mode);
		fx.views.createHierarchy(fx.viewId, moduleId, "Example 2", "meta");
		expect(inboxKeys(fx, mode)).toEqual(before);
		fx.views.switchHierarchy(fx.viewId, moduleId, entryId(fx, moduleId, "Example 2"));
		expect(inboxKeys(fx, mode)).toEqual(before); // the items in Meta are out of sight but still placed
		fx.views.switchHierarchy(fx.viewId, moduleId, "disk");
		expect(inboxKeys(fx, mode)).toEqual(before);
		fx.views.switchHierarchy(fx.viewId, moduleId, entryId(fx, moduleId, "Meta"));
		expect(inboxKeys(fx, mode)).toEqual(before);
	});

	it("an item in a second Meta hierarchy counts as placed while that one is not shown", () => {
		const { fx, moduleId } = setup();
		fx.views.createHierarchy(fx.viewId, moduleId, "Example 2", "meta");
		fx.views.switchHierarchy(fx.viewId, moduleId, entryId(fx, moduleId, "Example 2"));
		fx.views.placeUnit(fx.viewId, file("Alpha/dup.md"), moduleId);
		const withDup = inboxKeys(fx, mode);
		expect(withDup).not.toContain("file:Alpha/dup.md");
		fx.views.switchHierarchy(fx.viewId, moduleId, entryId(fx, moduleId, "Meta"));
		expect(inboxKeys(fx, mode)).toEqual(withDup);
	});

	it("GP7: deleting a Meta returns exactly its items to the inbox, and nothing else changes", () => {
		const { fx, moduleId } = setup();
		fx.views.createHierarchy(fx.viewId, moduleId, "Example 2", "meta");
		fx.views.switchHierarchy(fx.viewId, moduleId, entryId(fx, moduleId, "Example 2"));
		fx.views.placeUnit(fx.viewId, file("Alpha/dup.md"), moduleId);
		const before = inboxKeys(fx, mode);
		fx.views.deleteHierarchy(fx.viewId, moduleId, entryId(fx, moduleId, "Example 2"));
		const after = inboxKeys(fx, mode);
		expect(after.filter((k) => !before.includes(k))).toEqual(["file:Alpha/dup.md"]);
		expect(before.filter((k) => !after.includes(k))).toEqual([]);
		// the items of the Meta hierarchy the row now shows are still placed
		expect(after).not.toContain("file:Alpha/manual.md");
		expect(fx.views.getHierarchyEntries(fx.viewId, moduleId).find((e) => e.shown)?.name).toBe("Meta");
	});

	it("deleting the Meta that holds the items returns them all", () => {
		const { fx, moduleId } = setup();
		fx.views.deleteHierarchy(fx.viewId, moduleId, entryId(fx, moduleId, "Meta"));
		const keys = inboxKeys(fx, mode);
		expect(keys).toContain("file:Alpha/manual.md");
		expect(keys).toContain("file:Alpha/both.md");
	});
});
