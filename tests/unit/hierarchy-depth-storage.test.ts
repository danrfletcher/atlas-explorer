import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { App, debounce } from "obsidian";
import AtlasPlugin from "../../src/main";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { StatusesManager } from "../../src/statuses";
import { UnitIndex } from "../../src/unit-index";
import { ViewsManager } from "../../src/views";
import { DISK_HIERARCHY_ID, depthMapOf, sanitizeDepth } from "../../src/hierarchies";
import type { View, ViewNode } from "../../src/types";

/** PR-7 (G7, E2, E5, E16, F3): the sparse depth map on a module row, through the real `ViewsManager`, the real
 * `persistNow` and a reload built the way `onload` builds it. Fixture: one module shown in two views. */

const fixture = JSON.parse(readFileSync(join(__dirname, "../fixtures/data-disk-depth-two-views.json"), "utf8")) as { views: View[]; activeViewId: string };
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const MOD = "FDE Play";
const REPS = `${MOD}/Reps`;
const APPS = `${REPS}/Applications`;

function load(views: View[] = clone(fixture.views), persist: () => void = () => {}) {
	const vm = new ViewsManager(new App(), views, fixture.activeViewId, persist);
	const node = (viewId: string): ViewNode => vm.getView(viewId)!.root[0]!;
	return { vm, node, a: () => node("view-a"), b: () => node("view-b") };
}

/** What the real `persistNow` writes for these views. */
async function persisted(vm: ViewsManager): Promise<{ views: View[]; activeViewId: string }> {
	const plugin = Object.create(AtlasPlugin.prototype) as AtlasPlugin;
	const saved: unknown[] = [];
	Object.assign(plugin, {
		settings: DEFAULT_SETTINGS,
		unitIndex: new UnitIndex(new App(), DEFAULT_SETTINGS, [], {}, [], []),
		viewsManager: vm,
		statusesManager: new StatusesManager([], [], () => {}),
		expandedModuleFolders: new Set<string>(),
		expandedInboxSources: new Set<string>(),
		saveData: async (data: unknown) => void saved.push(clone(data)),
	});
	await (plugin as unknown as { persistNow(): Promise<void> }).persistNow();
	return saved[0] as { views: View[]; activeViewId: string };
}

describe("G7 — the sparse map keyed by hierarchy id and row", () => {
	it("loads the fixture and reads each view's own setting (E16)", () => {
		const r = load();
		expect(r.vm.getDiskDepth("view-a", "mod-a", MOD)).toEqual({ depth: "one", own: true });
		expect(r.vm.getDiskDepth("view-a", "mod-a", REPS)).toEqual({ depth: "all", own: true });
		expect(r.vm.getDiskDepth("view-a", "mod-a", APPS)).toEqual({ depth: "off", own: true });
		expect(r.vm.getDiskDepth("view-b", "mod-b", MOD)).toEqual({ depth: "all", own: true });
		expect(r.vm.getDiskDepth("view-b", "mod-b", REPS)).toEqual({ depth: "all", own: false });
	});

	it("round-trips through persistNow and a reload unchanged", async () => {
		const r = load();
		r.vm.setDiskDepth("view-a", "mod-a", `${REPS}/Games`, "one");
		const saved = await persisted(r.vm);
		expect(saved.views[0]!.root[0]!.depth).toEqual({ [DISK_HIERARCHY_ID]: { [MOD]: "one", [REPS]: "all", [APPS]: "off", [`${REPS}/Games`]: "one" } });
		const reloaded = load(clone(saved.views));
		expect(reloaded.vm.getDiskDepth("view-a", "mod-a", `${REPS}/Games`)).toEqual({ depth: "one", own: true });
		expect(reloaded.vm.getDiskDepth("view-b", "mod-b", MOD)).toEqual({ depth: "all", own: true });
		expect(await persisted(reloaded.vm)).toEqual(saved);
	});

	it("stores nothing for a module nobody set a depth on", async () => {
		const vm = new ViewsManager(new App(), [], "", () => {});
		const view = vm.getViews()[0]!;
		const placed = vm.placeUnit(view.id, { kind: "folder", path: MOD }, null)!;
		vm.switchHierarchy(view.id, placed.id, DISK_HIERARCHY_ID);
		expect((await persisted(vm)).views[0]!.root[0]!.depth).toBeUndefined();
	});

	it("setting a row writes only that row's entry: no descendant is stamped, and a change on an ancestor leaves descendants byte-identical", async () => {
		const r = load();
		const descendantsBefore = { [REPS]: r.a().depth![DISK_HIERARCHY_ID]![REPS], [APPS]: r.a().depth![DISK_HIERARCHY_ID]![APPS] };
		expect(r.vm.setDiskDepth("view-a", "mod-a", MOD, "all")).toBe(true);
		const after = (await persisted(r.vm)).views[0]!.root[0]!.depth![DISK_HIERARCHY_ID]!;
		expect(after).toEqual({ [MOD]: "all", [REPS]: "all", [APPS]: "off" });
		expect(JSON.stringify({ [REPS]: after[REPS], [APPS]: after[APPS] })).toBe(JSON.stringify(descendantsBefore));
		expect(Object.keys(after)).toEqual([MOD, REPS, APPS]); // no key was added or removed
	});

	it("a module with nothing under it gets no entries for folders it was never asked about", () => {
		const vm = new ViewsManager(new App(), [], "", () => {});
		const view = vm.getViews()[0]!;
		const placed = vm.placeUnit(view.id, { kind: "folder", path: MOD }, null)!;
		vm.switchHierarchy(view.id, placed.id, DISK_HIERARCHY_ID);
		vm.setDiskDepth(view.id, placed.id, MOD, "all");
		expect(vm.getNode(view.id, placed.id)!.depth).toEqual({ [DISK_HIERARCHY_ID]: { [MOD]: "all" } });
	});

	it("Reset removes the key (not a stored default), and an emptied map is dropped", () => {
		const r = load();
		expect(r.vm.setDiskDepth("view-a", "mod-a", APPS, undefined)).toBe(true);
		expect(Object.keys(r.a().depth![DISK_HIERARCHY_ID]!)).toEqual([MOD, REPS]);
		expect(r.vm.getDiskDepth("view-a", "mod-a", APPS)).toEqual({ depth: "all", own: false });
		r.vm.setDiskDepth("view-a", "mod-a", REPS, undefined);
		r.vm.setDiskDepth("view-a", "mod-a", MOD, undefined);
		expect(r.a().depth).toBeUndefined();
		expect(r.vm.getDiskDepth("view-a", "mod-a", MOD)).toEqual({ depth: "one", own: false });
	});

	it("a repeated or no-op choice writes nothing and saves nothing", () => {
		const saves = vi.fn();
		const r = load(clone(fixture.views), saves);
		expect(r.vm.setDiskDepth("view-a", "mod-a", REPS, "all")).toBe(false);
		expect(r.vm.setDiskDepth("view-a", "mod-a", `${REPS}/Nothing`, undefined)).toBe(false);
		expect(saves).not.toHaveBeenCalled();
	});

	it("two views of the same module hold their own settings: changing one leaves the other's data untouched (E16)", () => {
		const r = load();
		const otherBefore = JSON.stringify(r.vm.getView("view-b"));
		r.vm.setDiskDepth("view-a", "mod-a", MOD, "all");
		r.vm.setDiskDepth("view-a", "mod-a", REPS, undefined);
		expect(JSON.stringify(r.vm.getView("view-b"))).toBe(otherBefore);
		expect(r.vm.getDiskDepth("view-b", "mod-b", MOD).depth).toBe("all");
	});

	it("a duplicate of the row gets its own copy of the map (editing one never edits the other)", () => {
		const r = load();
		const copy = r.vm.duplicateNode("view-a", "mod-a");
		expect(copy).toBeTruthy();
		const copyNode = r.vm.getView("view-a")!.root.find((n) => n.id !== "mod-a")!;
		expect(copyNode.depth).toEqual(r.a().depth);
		expect(copyNode.depth).not.toBe(r.a().depth);
		expect(copyNode.depth![DISK_HIERARCHY_ID]).not.toBe(r.a().depth![DISK_HIERARCHY_ID]);
		r.vm.setDiskDepth("view-a", copyNode.id, REPS, "one");
		expect(r.vm.getDiskDepth("view-a", "mod-a", REPS).depth).toBe("all");
	});
});

describe("G7 — refusals: what setDiskDepth will not write", () => {
	it("Off on the module's own Disk", () => {
		const r = load();
		expect(r.vm.setDiskDepth("view-b", "mod-b", MOD, "off")).toBe(false);
		expect(r.vm.getDiskDepth("view-b", "mod-b", MOD).depth).toBe("all");
	});

	it("a path outside the module (a sibling sharing the name as a prefix, another tree, the vault root)", () => {
		const r = load();
		const before = JSON.stringify(r.vm.getViews());
		for (const path of [`${MOD} Two/Reps`, "Elsewhere", "", "/", `${MOD}x`]) expect(r.vm.setDiskDepth("view-a", "mod-a", path, "all")).toBe(false);
		expect(JSON.stringify(r.vm.getViews())).toBe(before);
	});

	it("a value that is not one of the three states", () => {
		const r = load();
		for (const bad of [2, "2", null, "ALL", {}] as unknown[]) expect(r.vm.setDiskDepth("view-a", "mod-a", REPS, bad as never)).toBe(false);
		expect(r.vm.getDiskDepth("view-a", "mod-a", REPS).depth).toBe("all");
	});

	it("a row that is not a module, and a row that is gone", () => {
		const vm = new ViewsManager(new App(), [], "", () => {});
		const view = vm.getViews()[0]!;
		const plain = vm.placeUnit(view.id, { kind: "file", path: "Notes/Plain.md" }, null)!;
		expect(vm.setDiskDepth(view.id, plain.id, "Notes/Plain.md", "all")).toBe(false);
		expect(vm.setDiskDepth(view.id, "no-such-node", MOD, "all")).toBe(false);
		expect(vm.getDiskDepth(view.id, plain.id, "Notes/Plain.md")).toEqual({ depth: "off", own: false });
		expect(vm.getNode(view.id, plain.id)!.depth).toBeUndefined();
	});
});

describe("F3 / E5 — the loader drops corrupt or foreign values and does not guess", () => {
	const withDepth = (depth: unknown): ViewNode => {
		const views = clone(fixture.views);
		(views[0]!.root[0] as { depth?: unknown }).depth = depth;
		return load(views).a();
	};

	it("drops a number, a string like \"2\", null, an unknown state and a nested object", () => {
		const node = withDepth({ [DISK_HIERARCHY_ID]: { [MOD]: 2, [REPS]: "2", [APPS]: null, [`${MOD}/A`]: "ALL", [`${MOD}/B`]: {}, [`${MOD}/C`]: "one", [`${MOD}/D`]: true } });
		expect(node.depth).toEqual({ [DISK_HIERARCHY_ID]: { [`${MOD}/C`]: "one" } });
	});

	it("resolves what it dropped to the default, and does not write a guess in its place", async () => {
		const r = (() => {
			const views = clone(fixture.views);
			(views[0]!.root[0] as { depth?: unknown }).depth = { [DISK_HIERARCHY_ID]: { [MOD]: 3, [REPS]: "2" } };
			return load(views);
		})();
		expect(r.vm.getDiskDepth("view-a", "mod-a", MOD)).toEqual({ depth: "one", own: false });
		expect(r.vm.getDiskDepth("view-a", "mod-a", REPS)).toEqual({ depth: "off", own: false });
		expect(r.a().depth).toBeUndefined();
		expect((await persisted(r.vm)).views[0]!.root[0]!).not.toHaveProperty("depth");
	});

	it("drops the whole map when it is not an object of objects", () => {
		for (const bad of ["all", 3, null, true, [], ["one"], { [DISK_HIERARCHY_ID]: "all" }, { [DISK_HIERARCHY_ID]: ["one"] }, { [DISK_HIERARCHY_ID]: null }]) {
			expect(withDepth(bad).depth, JSON.stringify(bad)).toBeUndefined();
		}
	});

	it("drops an unknown row key on the module's Disk (a path that is not the module or under it), and Off on the module itself", () => {
		const node = withDepth({ [DISK_HIERARCHY_ID]: { "Elsewhere/Reps": "all", [`${MOD} Two`]: "all", "": "all", [MOD]: "off", [REPS]: "all" } });
		expect(node.depth).toEqual({ [DISK_HIERARCHY_ID]: { [REPS]: "all" } });
	});

	it("a row that is not a module has no Disk slice", () => {
		const vm = new ViewsManager(new App(), [{ id: "v", name: "v", inboxMode: "view", root: [{ id: "f", type: "unit", ref: { kind: "file", path: "A.md" }, depth: { [DISK_HIERARCHY_ID]: { "A.md": "all" } } }] }], "v", () => {});
		expect(vm.getNode("v", "f")!.depth).toBeUndefined();
	});

	it("keeps another hierarchy's slice apart from Disk's: the same path in it is neither read nor written by Disk (E5)", () => {
		const node = withDepth({ [DISK_HIERARCHY_ID]: { [MOD]: "one" }, "h-folder": { [MOD]: "all", [REPS]: "all" } });
		const views = clone(fixture.views);
		(views[0]!.root[0] as { depth?: unknown }).depth = { [DISK_HIERARCHY_ID]: { [MOD]: "one" }, "h-folder": { [MOD]: "all", [REPS]: "all" } };
		const r = load(views);
		expect(node.depth!["h-folder"]).toEqual({ [MOD]: "all", [REPS]: "all" });
		expect(r.vm.getDiskDepth("view-a", "mod-a", MOD)).toEqual({ depth: "one", own: true });
		expect(r.vm.getDiskDepth("view-a", "mod-a", REPS)).toEqual({ depth: "off", own: false });
		r.vm.setDiskDepth("view-a", "mod-a", REPS, "all");
		expect(r.a().depth!["h-folder"]).toEqual({ [MOD]: "all", [REPS]: "all" });
		r.vm.setDiskDepth("view-a", "mod-a", REPS, undefined);
		expect(r.a().depth!["h-folder"]).toEqual({ [MOD]: "all", [REPS]: "all" });
		expect(depthMapOf(r.a(), DISK_HIERARCHY_ID)).toEqual({ [MOD]: "one" });
	});

	it("never builds a prototype-polluting key", () => {
		const node = withDepth(JSON.parse(`{"__proto__":{"${MOD}":"all"},"${DISK_HIERARCHY_ID}":{"__proto__":"all","${MOD}":"all"}}`));
		expect(node.depth).toEqual({ [DISK_HIERARCHY_ID]: { [MOD]: "all" } });
		expect(({} as Record<string, unknown>)[MOD]).toBeUndefined();
	});

	it("sanitizeDepth leaves a well-formed map as it was", () => {
		const node = clone(fixture.views[0]!.root[0]!);
		const before = clone(node.depth);
		sanitizeDepth(node);
		expect(node.depth).toEqual(before);
	});
});

describe("E2 — a rename Obsidian saw rewrites the keys; a deleted folder leaves them as inert refs", () => {
	it("a rename of a folder under the module rewrites that key and the keys below it, in every view", () => {
		const r = load();
		expect(r.vm.remapPathPrefix(REPS, `${MOD}/Representatives`)).toBe(true);
		expect(r.a().depth![DISK_HIERARCHY_ID]).toEqual({ [MOD]: "one", [`${MOD}/Representatives`]: "all", [`${MOD}/Representatives/Applications`]: "off" });
		expect(r.vm.getDiskDepth("view-a", "mod-a", `${MOD}/Representatives/Applications`)).toEqual({ depth: "off", own: true });
		expect(r.b().depth).toEqual({ [DISK_HIERARCHY_ID]: { [MOD]: "all" } });
	});

	it("a rename of the module's own folder moves the module's key and the module's ref together", () => {
		const r = load();
		r.vm.remapPathPrefix(MOD, "Play");
		expect(r.a().ref!.path).toBe("Play");
		expect(r.a().depth![DISK_HIERARCHY_ID]).toEqual({ Play: "one", "Play/Reps": "all", "Play/Reps/Applications": "off" });
		expect(r.vm.getDiskDepth("view-a", "mod-a", "Play/Reps")).toEqual({ depth: "all", own: true });
		expect(r.b().depth![DISK_HIERARCHY_ID]).toEqual({ Play: "all" });
	});

	it("a rename of a path that is not a prefix of any key changes nothing, and saves nothing", () => {
		const saves = vi.fn();
		const r = load(clone(fixture.views), saves);
		const before = JSON.stringify(r.vm.getViews());
		expect(r.vm.remapPathPrefix("Elsewhere", "Anywhere")).toBe(false);
		expect(r.vm.remapPathPrefix(`${MOD}/Rep`, `${MOD}/R`)).toBe(false); // a name prefix is not a path prefix
		expect(JSON.stringify(r.vm.getViews())).toBe(before);
		expect(saves).not.toHaveBeenCalled();
	});

	it("a folder that is deleted keeps its entry (nothing removes it), and it still reads back", () => {
		const r = load();
		// Nothing in ViewsManager reacts to a delete: the entry for a vanished folder is an inert ref.
		expect(r.a().depth![DISK_HIERARCHY_ID]![APPS]).toBe("off");
		expect(r.vm.getDiskDepth("view-a", "mod-a", APPS)).toEqual({ depth: "off", own: true });
	});
});

describe("G7 — rapid repeated changes on one row settle on the last choice with one persisted write", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it("through the plugin's debounced persist", async () => {
		const saved: unknown[] = [];
		const plugin = Object.create(AtlasPlugin.prototype) as AtlasPlugin;
		const persistDebounced = debounce(() => void (plugin as unknown as { persistNow(): Promise<void> }).persistNow(), 500, true);
		const vm = new ViewsManager(new App(), clone(fixture.views), fixture.activeViewId, () => persistDebounced());
		Object.assign(plugin, {
			persistDebounced,
			settings: DEFAULT_SETTINGS,
			unitIndex: new UnitIndex(new App(), DEFAULT_SETTINGS, [], {}, [], []),
			viewsManager: vm,
			statusesManager: new StatusesManager([], [], () => {}),
			expandedModuleFolders: new Set<string>(),
			expandedInboxSources: new Set<string>(),
			saveData: async (data: unknown) => void saved.push(clone(data)),
		});
		const choices = ["one", "all", "off", "all", "one", "off", "all", "one"] as const;
		for (let i = 0; i < 40; i++) {
			vm.setDiskDepth("view-a", "mod-a", REPS, choices[i % choices.length]);
			vm.setDiskDepth("view-a", "mod-a", REPS, i % 5 === 0 ? undefined : choices[(i + 3) % choices.length]);
			await vi.advanceTimersByTimeAsync(20);
		}
		vm.setDiskDepth("view-a", "mod-a", REPS, "one");
		expect(saved).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(600);
		expect(saved).toHaveLength(1);
		const slice = (saved[0] as { views: View[] }).views[0]!.root[0]!.depth![DISK_HIERARCHY_ID]!;
		expect(slice[REPS]).toBe("one");
		expect(Object.keys(slice).sort()).toEqual([MOD, REPS, APPS].sort());
	});
});
