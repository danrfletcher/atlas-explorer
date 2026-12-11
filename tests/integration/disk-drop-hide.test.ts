import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, Notice } from "obsidian";
import { MOD, names, rig, rowFor } from "./disk-rig";
import type { Rig } from "./disk-rig";

/** PR-6 (G9, G20, G21, F2, F13): the real Disk rows (`renderDiskRows` / `renderDiskRow` over the real `ViewsManager`,
 * `UnitIndex` and `AtlasPlugin` hide methods), driven with real DOM events. The spec's setup: the module `FDE Play`
 * with `_drafts`, `Reps` and `Applications`, plus `Weekly Review` and `Boat` placed next to it. */

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
	Notice.reset();
});

const FILES = [`${MOD}/Boat.md`, `${MOD}/_drafts/d.md`, `${MOD}/Reps/r1.md`, `${MOD}/Applications/a1.md`, "Weekly Review.md"];
const FOLDERS = [MOD, `${MOD}/_drafts`, `${MOD}/Reps`, `${MOD}/Applications`];

async function drawn(r: Rig) {
	const container = document.body.createDiv();
	const fake = (await r.renderInto(container)) as { dragPayload: unknown };
	return { container, fake };
}
const event = (type: string) => new Event(type, { bubbles: true, cancelable: true });
function menuOf(row: HTMLElement): string[] {
	const seen: string[][] = [];
	vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		seen.push((this as unknown as { items: { title: string }[] }).items.map((i) => i.title));
		return this;
	});
	row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
	vi.restoreAllMocks();
	return seen[0] ?? [];
}

describe("G9/F13 — no drag out of Disk, no drop into it, on real rows", () => {
	it("every Disk row is draggable=false and a dragstart on it records no payload", async () => {
		const r = rig(FILES, FOLDERS);
		const { container, fake } = await drawn(r);
		const rows = Array.from(container.querySelectorAll<HTMLElement>(".atlas-row-disk-item"));
		expect(rows.length).toBe(4);
		for (const row of rows) {
			expect(row.getAttribute("draggable")).toBe("false");
			row.dispatchEvent(event("dragstart"));
		}
		expect(fake.dragPayload).toBeNull();
	});

	it("dropping a placed node, an inbox file and a meta node on a Disk row each shows one Notice naming Disk and changes nothing", async () => {
		const r = rig(FILES, FOLDERS);
		const weekly = r.vm.placeUnit(r.view.id, { kind: "file", path: "Weekly Review.md" }, null)!;
		const meta = r.vm.addMetaFolder(r.view.id, null, "Plans")!;
		const { container, fake } = await drawn(r);
		const payloads = [
			{ kind: "node", nodeIds: [weekly.id], viewId: r.view.id },
			{ kind: "inbox", refs: [{ kind: "file", path: `${MOD}/Boat.md` }] },
			{ kind: "node", nodeIds: [meta.id], viewId: r.view.id },
		];
		const snapshot = JSON.stringify(r.vm.getViews());
		const row = rowFor(container, `${MOD}/Reps`);
		for (const payload of payloads) {
			Notice.reset();
			fake.dragPayload = payload;
			const over = event("dragover");
			row.dispatchEvent(over);
			expect(over.defaultPrevented).toBe(true);
			row.dispatchEvent(event("drop"));
			expect(Notice.instances).toHaveLength(1);
			expect(Notice.instances[0].message).toContain("Disk");
			expect(fake.dragPayload).toBeNull();
			expect(JSON.stringify(r.vm.getViews())).toBe(snapshot);
		}
		expect(r.app.vault.calls).toEqual([]);
	});
});

describe("G20/G21/F2 — hide, unhide and Show hidden on real rows write only plugin data", () => {
	it("Hide, Show hidden, Unhide in turn: rows follow, the menu title follows, and the vault is never written", async () => {
		const r = rig(FILES, FOLDERS);
		let { container } = await drawn(r);
		expect(menuOf(rowFor(container, `${MOD}/_drafts`))).toEqual(["View module contents", "Reveal in native explorer", "Hide"]);

		r.plugin.setModuleItemHidden(MOD, `${MOD}/_drafts`, true);
		expect(names(await r.render())).toEqual(["Applications", "Reps", "Boat.md"]);

		r.plugin.setShowHiddenInModule(r.view.id, MOD, true);
		container = (await drawn(r)).container;
		expect(names(container)).toEqual(["_drafts", "Applications", "Reps", "Boat.md"]);
		expect(rowFor(container, `${MOD}/_drafts`).classList.contains("atlas-row-disk-hidden")).toBe(true);
		expect(menuOf(rowFor(container, `${MOD}/_drafts`))).toEqual(["View module contents", "Reveal in native explorer", "Unhide"]);

		r.plugin.setModuleItemHidden(MOD, `${MOD}/_drafts`, false);
		r.plugin.setShowHiddenInModule(r.view.id, MOD, false);
		expect(names(await r.render())).toEqual(["_drafts", "Applications", "Reps", "Boat.md"]);
		expect(r.app.vault.calls).toEqual([]);
	});

	it("a refused drop on a dimmed (hidden) row is refused the same way", async () => {
		const r = rig(FILES, FOLDERS, { hidden: { [MOD]: [`${MOD}/Reps`] } });
		r.plugin.setShowHiddenInModule(r.view.id, MOD, true);
		const { container, fake } = await drawn(r);
		fake.dragPayload = { kind: "inbox", refs: [{ kind: "file", path: "Weekly Review.md" }] };
		rowFor(container, `${MOD}/Reps`).dispatchEvent(event("drop"));
		expect(Notice.instances).toHaveLength(1);
		expect(r.app.vault.calls).toEqual([]);
	});
});
