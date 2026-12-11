import { describe, expect, it, vi } from "vitest";
import { App } from "obsidian";
import AtlasPlugin from "../../src/main";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { UnitIndex } from "../../src/unit-index";
import { ViewsManager } from "../../src/views";
import { StatusesManager } from "../../src/statuses";
import { inboxRowSignature, type InboxListRow } from "../../src/explorer-view";
import type { InboxSection } from "../../src/inbox-sections";
import type { UnitRef } from "../../src/types";

// Atlas-28 (G4, G8): the fold state of the Inbox's source rows. `AtlasPlugin` is built without its constructor (it
// needs a real Obsidian app) the way tests/unit/main-persistence.test.ts does; `persistDebounced` is the one stand-in,
// counted, because what is asserted is how often a change asks for a save.

interface FoldPlugin {
	loadFromData(data: unknown): void;
	persistNow(): Promise<void>;
	isInboxSourceExpanded(key: string): boolean;
	setInboxSourceExpanded(key: string, expanded: boolean): void;
	forgetInboxSource(key: string): void;
	pruneInboxSources(snapshot: { state: string; checked: boolean; sources: readonly { name: string }[] }): void;
}

function makePlugin(data: Record<string, unknown> = {}): { plugin: FoldPlugin; persist: ReturnType<typeof vi.fn> } {
	const plugin = Object.create(AtlasPlugin.prototype) as unknown as FoldPlugin;
	plugin.loadFromData({ settings: DEFAULT_SETTINGS, manualPromotions: [], views: [], activeViewId: "default", expandedModuleFolders: [], statusSets: [], colorPalette: [], ...data });
	const persist = vi.fn();
	Object.assign(plugin, { persistDebounced: persist });
	return { plugin, persist };
}

async function saved(data: Record<string, unknown>): Promise<Record<string, unknown>> {
	const { plugin } = makePlugin(data);
	const app = new App();
	const out: unknown[] = [];
	Object.assign(plugin, {
		unitIndex: new UnitIndex(app, DEFAULT_SETTINGS, [], {}, [], []),
		viewsManager: new ViewsManager(app, [], "default", () => {}),
		statusesManager: new StatusesManager([], [], () => {}),
		saveData: async (d: unknown) => void out.push(d),
	});
	await plugin.persistNow();
	return out[0] as Record<string, unknown>;
}

describe("expandedInboxSources: load and save", () => {
	it("a data.json without the key loads with every source collapsed, `notes` included", () => {
		const { plugin } = makePlugin();
		expect(plugin.isInboxSourceExpanded("notes")).toBe(false);
		expect(plugin.isInboxSourceExpanded("tephra")).toBe(false);
	});

	it("restores what was saved, and saves exactly it back as a top-level list", async () => {
		const { plugin } = makePlugin({ expandedInboxSources: ["notes", "tephra"] });
		expect(plugin.isInboxSourceExpanded("notes")).toBe(true);
		expect(plugin.isInboxSourceExpanded("tephra")).toBe(true);
		expect(plugin.isInboxSourceExpanded("whoop")).toBe(false);
		const data = await saved({ expandedInboxSources: ["notes", "tephra"] });
		expect(data.expandedInboxSources).toEqual(["notes", "tephra"]);
		expect(Object.keys(data)).toContain("expandedModuleFolders"); // beside it, not inside the settings
		expect((data.settings as Record<string, unknown>).expandedInboxSources).toBeUndefined();
	});

	it.each([
		["null", null],
		["a number", 5],
		["a string", "notes"],
		["an object", { notes: true }],
		["undefined", undefined],
	])("sanitizes %s without throwing: nothing unfolded", (_label, value) => {
		expect(() => makePlugin({ expandedInboxSources: value })).not.toThrow();
		expect(makePlugin({ expandedInboxSources: value }).plugin.isInboxSourceExpanded("notes")).toBe(false);
	});

	it("keeps only the strings of a mixed list and counts a repeated key once", async () => {
		const data = await saved({ expandedInboxSources: ["notes", 7, null, "notes", "", "tephra", { a: 1 }] });
		expect(data.expandedInboxSources).toEqual(["notes", "tephra"]);
	});
});

describe("isInboxSourceExpanded / setInboxSourceExpanded", () => {
	it("toggles one key, leaves the others, and asks for one save per real change", () => {
		const { plugin, persist } = makePlugin();
		plugin.setInboxSourceExpanded("tephra", true);
		expect(plugin.isInboxSourceExpanded("tephra")).toBe(true);
		expect(plugin.isInboxSourceExpanded("whoop")).toBe(false);
		expect(persist).toHaveBeenCalledTimes(1);
		plugin.setInboxSourceExpanded("tephra", true); // already unfolded: nothing to write
		expect(persist).toHaveBeenCalledTimes(1);
		plugin.setInboxSourceExpanded("tephra", false);
		expect(plugin.isInboxSourceExpanded("tephra")).toBe(false);
		expect(persist).toHaveBeenCalledTimes(2);
		plugin.setInboxSourceExpanded("tephra", false);
		expect(persist).toHaveBeenCalledTimes(2);
	});

	it("rapid repeated clicks end in a deterministic state: an odd number unfolds, an even number folds", () => {
		const { plugin } = makePlugin();
		const click = (key: string) => plugin.setInboxSourceExpanded(key, !plugin.isInboxSourceExpanded(key));
		for (let i = 0; i < 5; i++) click("tephra");
		expect(plugin.isInboxSourceExpanded("tephra")).toBe(true);
		for (let i = 0; i < 4; i++) click("tephra");
		expect(plugin.isInboxSourceExpanded("tephra")).toBe(true);
		click("tephra");
		expect(plugin.isInboxSourceExpanded("tephra")).toBe(false);
	});
});

describe("pruning: only from an online, checked answer", () => {
	const listed = (...names: string[]) => names.map((name) => ({ name }));
	const keys = async (plugin: FoldPlugin) => ((await saved({ expandedInboxSources: ["notes", "tephra", "whoop"].filter((k) => plugin.isInboxSourceExpanded(k)) })).expandedInboxSources as string[]);

	it("online and checked: a source Tephra no longer lists loses its key; `notes` and the listed ones stay", () => {
		const { plugin, persist } = makePlugin({ expandedInboxSources: ["notes", "tephra", "whoop"] });
		plugin.pruneInboxSources({ state: "online", checked: true, sources: listed("tephra") });
		expect(plugin.isInboxSourceExpanded("whoop")).toBe(false);
		expect(plugin.isInboxSourceExpanded("tephra")).toBe(true);
		expect(plugin.isInboxSourceExpanded("notes")).toBe(true);
		expect(persist).toHaveBeenCalledTimes(1);
	});

	it("online and checked with an empty list: every source key goes, `notes` stays", async () => {
		const { plugin } = makePlugin({ expandedInboxSources: ["notes", "tephra", "whoop"] });
		plugin.pruneInboxSources({ state: "online", checked: true, sources: [] });
		expect(await keys(plugin)).toEqual(["notes"]);
	});

	it("offline: nothing is pruned, whatever the list holds", () => {
		const { plugin, persist } = makePlugin({ expandedInboxSources: ["notes", "tephra", "whoop"] });
		plugin.pruneInboxSources({ state: "offline", checked: true, sources: [] });
		plugin.pruneInboxSources({ state: "offline", checked: true, sources: listed("tephra") });
		for (const key of ["notes", "tephra", "whoop"]) expect(plugin.isInboxSourceExpanded(key)).toBe(true);
		expect(persist).not.toHaveBeenCalled();
	});

	it("before the first check answers: nothing is pruned", () => {
		const { plugin, persist } = makePlugin({ expandedInboxSources: ["notes", "tephra", "whoop"] });
		plugin.pruneInboxSources({ state: "online", checked: false, sources: [] });
		plugin.pruneInboxSources({ state: "offline", checked: false, sources: [] });
		for (const key of ["notes", "tephra", "whoop"]) expect(plugin.isInboxSourceExpanded(key)).toBe(true);
		expect(persist).not.toHaveBeenCalled();
	});

	it("an answer that changes nothing asks for no save", () => {
		const { plugin, persist } = makePlugin({ expandedInboxSources: ["notes", "tephra"] });
		plugin.pruneInboxSources({ state: "online", checked: true, sources: listed("tephra", "whoop") });
		expect(persist).not.toHaveBeenCalled();
	});

	it("forgetInboxSource drops one key (Remove, Return to parent) and saves only when it was there", () => {
		const { plugin, persist } = makePlugin({ expandedInboxSources: ["notes", "whoop"] });
		plugin.forgetInboxSource("whoop");
		expect(plugin.isInboxSourceExpanded("whoop")).toBe(false);
		expect(plugin.isInboxSourceExpanded("notes")).toBe(true);
		expect(persist).toHaveBeenCalledTimes(1);
		plugin.forgetInboxSource("whoop");
		plugin.forgetInboxSource("never-there");
		expect(persist).toHaveBeenCalledTimes(1);
	});
});

describe("inboxRowSignature (G8): a change to any source row, drawn or not, changes the signature", () => {
	const section = (over: Partial<InboxSection> = {}): InboxSection => ({
		key: "source:tephra",
		kind: "source",
		name: "tephra",
		displayName: "tephra",
		foldKey: "tephra",
		missing: false,
		offline: false,
		units: [],
		...over,
	} as InboxSection);
	const source = (s: InboxSection, over: Partial<Extract<InboxListRow, { kind: "source" }>> = {}): InboxListRow => ({ kind: "source", section: s, expanded: false, count: 3, ...over });
	const sig = (row: InboxListRow, remote = "r1") => JSON.stringify(inboxRowSignature(row, () => remote, () => null, () => false));

	it("is the same for the same row and differs for each field the row draws", () => {
		const base = sig(source(section()));
		expect(sig(source(section()))).toBe(base);
		expect(sig(source(section(), { expanded: true }))).not.toBe(base);
		expect(sig(source(section(), { count: 4 }))).not.toBe(base);
		expect(sig(source(section({ missing: true })))).not.toBe(base);
		expect(sig(source(section({ offline: true })))).not.toBe(base);
		expect(sig(source(section({ displayName: "Tephra" })))).not.toBe(base);
		expect(sig(source(section()), "r2")).not.toBe(base); // the remote header key (downloading, cached…)
		expect(sig(source(section({ key: "source:other" })))).not.toBe(base);
	});

	it("a unit row under a source differs from the same unit at the root (its indent is drawn from `child`)", () => {
		const ref: UnitRef = { kind: "file", path: "Sources/tephra/README.md" };
		const unit = (child: boolean): InboxListRow => ({
			kind: "unit",
			ref,
			info: { text: "README", icon: "file", promoted: false, added: false, missing: false } as never,
			unit: { kind: "file", path: ref.path } as never,
			hidden: false,
			sectionKey: "source:tephra",
			child,
		});
		expect(sig(unit(true))).not.toBe(sig(unit(false)));
	});
});
