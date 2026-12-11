import { afterEach, beforeEach, describe, expect, it } from "vitest";
import AtlasPlugin from "../../src/main";
import { StatusesManager } from "../../src/statuses";
import type { UnitRef } from "../../src/types";
import { rig } from "./disk-rig";
import type { Rig } from "./disk-rig";

/** PR-8 (F11): the "N more" row is never in the inbox or the placed set, and nothing about it reaches `data.json`
 * through a cap, a reveal and a reload. Real `ViewsManager`, real `UnitIndex`, real `persistNow` / `loadFromData`; the
 * Disk list is drawn by the real renderer. Module `Mid` has 600 files (500 drawn, "100 more"), and two loose files sit
 * outside it so the inbox is not empty. */

const MID = "Mid";
const MID_FILES = Array.from({ length: 600 }, (_, i) => `${MID}/m-${String(i + 1).padStart(3, "0")}.md`);
const LOOSE = ["Loose one.md", "Loose two.md"];

let r: Rig;
let pane: HTMLElement;

const moreRow = (): HTMLElement | null => pane.querySelector<HTMLElement>(".atlas-row-disk-more");
const inboxUnits = () => r.vm.getInboxUnits(r.index.getUnits(), r.view.id, "view", r.index);
const inboxKeys = (): string[] => inboxUnits().map((u) => `${u.type}:${u.path}`).sort();
const probes: UnitRef[] = [
	{ kind: "folder", path: MID },
	...MID_FILES.slice(0, 5).map((path) => ({ kind: "file", path }) as UnitRef),
	...LOOSE.map((path) => ({ kind: "file", path }) as UnitRef),
	{ kind: "file", path: "100 more. Show 500 more" },
];
const placedAnswers = (): boolean[] => probes.map((ref) => r.vm.isPlacedAnywhere(ref));

async function persisted(): Promise<Record<string, unknown>> {
	const saved: Record<string, unknown>[] = [];
	const plugin = r.plugin as unknown as { statusesManager: unknown; saveData: unknown; persistNow(): Promise<void> };
	const held = { statusesManager: plugin.statusesManager, saveData: plugin.saveData };
	Object.assign(plugin, { statusesManager: new StatusesManager([], [], () => {}), saveData: async (d: Record<string, unknown>) => void saved.push(d) });
	try {
		await plugin.persistNow();
	} finally {
		Object.assign(plugin, held); // the drawing below keeps the rig's own manager
	}
	return JSON.parse(JSON.stringify(saved[0])) as Record<string, unknown>;
}

async function paint(): Promise<void> {
	pane?.remove();
	pane = document.body.createDiv();
	await r.renderKept(pane);
}

beforeEach(() => {
	r = rig([...MID_FILES, ...LOOSE], [MID], { module: MID });
	pane = document.body.createDiv();
});

afterEach(() => {
	document.body.replaceChildren();
});

describe("F11 — the inbox and the placed set do not change when the row renders or is clicked", () => {
	it("the inbox list, its count and isPlacedAnywhere are identical before the row, with it, and after Show 500 more", async () => {
		const inboxBefore = inboxKeys();
		const placedBefore = placedAnswers();
		const placedSetBefore = [...r.vm.placedRefKeys()].sort();
		expect(inboxBefore.length).toBeGreaterThan(0); // the loose files are there to be counted

		await paint();
		expect(moreRow()?.textContent).toBe("100 more. Show 500 more");
		expect(inboxKeys()).toEqual(inboxBefore);
		expect(inboxKeys()).toHaveLength(inboxBefore.length);
		expect(placedAnswers()).toEqual(placedBefore);
		expect([...r.vm.placedRefKeys()].sort()).toEqual(placedSetBefore);

		moreRow()!.click();
		await paint();
		expect(moreRow()).toBeNull();
		expect(pane.querySelectorAll(".atlas-row-disk-item")).toHaveLength(600);
		expect(inboxKeys()).toEqual(inboxBefore);
		expect(placedAnswers()).toEqual(placedBefore);
		expect([...r.vm.placedRefKeys()].sort()).toEqual(placedSetBefore);
	});

	it("Disk rows are mirrors: the folder is placed, its files are not, whether or not the row is drawn", async () => {
		expect(r.vm.isPlacedAnywhere({ kind: "folder", path: MID })).toBe(true);
		await paint();
		expect(MID_FILES.slice(0, 5).some((path) => r.vm.isPlacedAnywhere({ kind: "file", path }))).toBe(false);
		expect(inboxKeys().some((key) => key.includes("more"))).toBe(false);
	});

	it("the inbox never lists an entry for the row, whatever it is called", async () => {
		await paint();
		expect(inboxUnits().some((u) => /more|Show 500/i.test(u.path))).toBe(false);
		expect(r.index.getUnits().some((u) => /more|Show 500/i.test(u.path))).toBe(false);
	});
});

describe("F11 — nothing about a cap, a reveal or a reload is written to data.json", () => {
	it("the saved data is identical before the cap, with the row drawn, and after the reveal that draws the rest", async () => {
		const before = await persisted();
		await paint();
		expect(await persisted()).toEqual(before);
		moreRow()!.click();
		await paint();
		expect(moreRow()).toBeNull(); // 600 files: one reveal draws them all
		expect(await persisted()).toEqual(before);
		expect(JSON.stringify(before)).not.toMatch(/more\.|Show 500|reveal|limit/i);
		expect(r.persistDebounced).not.toHaveBeenCalled();
	});

	it("after a reload the data loads as saved, and a fresh view draws the first 500 again: a reveal is session-only", async () => {
		await paint();
		moreRow()!.click();
		await paint();
		expect(pane.querySelectorAll(".atlas-row-disk-item")).toHaveLength(600);
		const onDisk = await persisted();

		const reloaded = Object.create(AtlasPlugin.prototype) as AtlasPlugin;
		(reloaded as unknown as { loadFromData(d: unknown): void }).loadFromData(onDisk);
		expect(onDisk.views).toEqual(JSON.parse(JSON.stringify(r.vm.getViews())));
		expect((reloaded as unknown as { manualPromotions: unknown }).manualPromotions).toEqual(onDisk.manualPromotions);

		// A new view instance (what a reload makes) draws with a new reveal store: first 500 and the row again.
		pane.remove();
		pane = document.body.createDiv();
		await r.renderInto(pane);
		expect(pane.querySelectorAll(".atlas-row-disk-item")).toHaveLength(500);
		expect(moreRow()?.textContent).toBe("100 more. Show 500 more");
		expect(await persisted()).toEqual(onDisk);
	});

	it("the hierarchy storage of the module holds no row, id or count for it", async () => {
		await paint();
		moreRow()!.click();
		const node = JSON.stringify(r.node());
		expect(node).not.toMatch(/more|Show 500|reveal/i);
	});
});
