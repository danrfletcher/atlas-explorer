import { Notice } from "obsidian";
import { afterEach, describe, expect, it } from "vitest";
import { AtlasExplorerView } from "../../src/explorer-view";
import { closeHierarchyPopup } from "../../src/hierarchy-popup";
import type { TFolder } from "../mocks/obsidian";
import { DISK_HIERARCHY_ID } from "../../src/hierarchies";
import { unitRefKey, unitToRef } from "../../src/types";
import type { AddedItem, UnitRef, ViewNode } from "../../src/types";
import { MOD, names, rig, rowFor } from "./disk-rig";
import type { Rig } from "./disk-rig";

/** PR-5 (G19, G22, E2, E4): the Disk rows the explorer draws, on the shared rig in `disk-rig.ts`. The rows are read
 * from the vault at render, so a second render after a vault change is the whole "refresh". */

afterEach(() => {
	closeHierarchyPopup();
	document.body.replaceChildren();
});

describe("G22 — what the pane draws for a module showing Disk", () => {
	it("one row per child, folders first then natural name order, files and folders alike", async () => {
		const r = rig([`${MOD}/b.md`, `${MOD}/A.md`, `${MOD}/Item 10.md`, `${MOD}/Item 2.md`, `${MOD}/Reps/x.md`], [MOD, `${MOD}/Reps`]);
		expect(names(await r.render())).toEqual(["Reps", "A.md", "b.md", "Item 2.md", "Item 10.md"]);
	});

	it("lists the interface note, skips a dot-folder and an excluded folder, shows _archive", async () => {
		const r = rig(
			[`${MOD}/${MOD}.md`, `${MOD}/.git/HEAD`, `${MOD}/Private/p.md`, `${MOD}/_archive/o.md`],
			[MOD, `${MOD}/.git`, `${MOD}/Private`, `${MOD}/_archive`],
			{ excluded: [`${MOD}/Private`] }
		);
		expect(names(await r.render())).toEqual(["_archive", `${MOD}.md`]);
	});

	it("leaves a hidden file and a hidden folder out", async () => {
		const r = rig([`${MOD}/a.md`, `${MOD}/b.md`, `${MOD}/sub/c.md`], [MOD, `${MOD}/sub`], { hidden: { [MOD]: [`${MOD}/a.md`, `${MOD}/sub`] } });
		expect(names(await r.render())).toEqual(["b.md"]);
	});

	it("draws nothing, and does not throw, for a module whose folder is gone (E2)", async () => {
		const r = rig([], [], { module: "Gone" });
		expect(names(await r.render())).toEqual([]);
	});

	it("an empty folder draws nothing", async () => {
		const r = rig([], [MOD]);
		expect(names(await r.render())).toEqual([]);
	});

	it("a long folder name and unicode names render as text, not markup", async () => {
		const long = `${"x".repeat(180)}.md`;
		const r = rig([`${MOD}/${long}`, `${MOD}/<b>bold<b>.md`, `${MOD}/日本語.md`], [MOD]);
		const c = await r.render();
		expect(names(c)).toContain(long);
		expect(names(c)).toContain("<b>bold<b>.md");
		expect(c.querySelector("b")).toBeNull();
	});

	it("only the text filter narrows the rows", async () => {
		const r = rig([`${MOD}/Boat.md`, `${MOD}/Plane.md`], [MOD]);
		expect(names(await r.render({ filterText: "boat" }))).toEqual(["Boat.md"]);
	});
});

describe("G22 — live: a change in the vault shows at the next render, with no refresh button", () => {
	it("a created file appears, a deleted file goes, a renamed one changes name", async () => {
		const r = rig([`${MOD}/a.md`], [MOD]);
		expect(names(await r.render())).toEqual(["a.md"]);
		r.app.vault.seedFile(`${MOD}/new.md`);
		expect(names(await r.render())).toEqual(["a.md", "new.md"]);
		const folder = r.app.vault.getAbstractFileByPath(MOD) as TFolder;
		const a = folder.children.find((c) => c.name === "a.md")!;
		folder.children = folder.children.filter((c) => c !== a);
		expect(names(await r.render())).toEqual(["new.md"]);
		const n = folder.children.find((c) => c.name === "new.md")!;
		(n as { name: string }).name = "renamed.md";
		expect(names(await r.render())).toEqual(["renamed.md"]);
	});
});

describe("G19 — independent items", () => {
	it("a status set on a Disk row shows on that row only, and is stored on the module under the file's path", async () => {
		const r = rig([`${MOD}/Boat.md`, `${MOD}/Plane.md`], [MOD]);
		const dots = async () => {
			const c = await r.render();
			return Object.fromEntries(["Boat.md", "Plane.md"].map((n) => [n, rowFor(c, `${MOD}/${n}`).querySelector<HTMLElement>(".atlas-status-dot-circle")?.style.backgroundColor ?? ""]));
		};
		const before = await dots();
		expect(before["Boat.md"]).toBe(before["Plane.md"]); // both the default
		r.vm.setDiskRowStatus(r.view.id, r.node().id, `${MOD}/Boat.md`, "done");
		const after = await dots();
		expect(after["Boat.md"]).not.toBe(after["Plane.md"]);
		expect(after["Plane.md"]).toBe(before["Plane.md"]);
		expect(r.node().rowState?.[DISK_HIERARCHY_ID]).toEqual({ [`${MOD}/Boat.md`]: { explicitStatusId: "done" } });
	});

	it("a stale explicit status falls back to the set default rather than throwing", async () => {
		const r = rig([`${MOD}/Boat.md`], [MOD]);
		const c0 = await r.render();
		const def = rowFor(c0, `${MOD}/Boat.md`).querySelector<HTMLElement>(".atlas-status-dot-circle")?.style.backgroundColor;
		r.vm.setDiskRowStatus(r.view.id, r.node().id, `${MOD}/Boat.md`, "no-such-status");
		const c1 = await r.render();
		expect(rowFor(c1, `${MOD}/Boat.md`).querySelector<HTMLElement>(".atlas-status-dot-circle")?.style.backgroundColor).toBe(def);
	});

	it("a Disk row for a Meta-placed file is a separate item: removing the Meta one leaves the Disk row", async () => {
		const r = rig([`${MOD}/Boat.md`], [MOD]);
		r.vm.switchHierarchy(r.view.id, r.node().id, DISK_HIERARCHY_ID);
		expect(names(await r.render())).toEqual(["Boat.md"]);
		const meta = r.vm.placeUnit(r.view.id, { kind: "file", path: `${MOD}/Boat.md` }, r.node().id)!;
		// Placing under a row that shows Disk lands in its Meta and flips the row to Meta; flip back to look at Disk.
		r.vm.unplaceNode(r.view.id, meta.id);
		r.vm.switchHierarchy(r.view.id, r.node().id, DISK_HIERARCHY_ID);
		expect(names(await r.render())).toEqual(["Boat.md"]);
	});
});

describe("rows are mirrors", () => {
	it("a file row opens the file; a folder row opens Module contents from its chevron and its menu", async () => {
		const r = rig([`${MOD}/a.md`, `${MOD}/Reps/x.md`], [MOD, `${MOD}/Reps`]);
		const c = await r.render();
		rowFor(c, `${MOD}/a.md`).click();
		expect(r.opened).toEqual([`${MOD}/a.md`]);
		const folderRow = rowFor(c, `${MOD}/Reps`);
		folderRow.querySelector<HTMLElement>(".atlas-chevron")!.click();
		expect(r.modalsOpened).toEqual([`${MOD}/Reps`]);
	});

	it("are not draggable, carry no pill, and never expand inline", async () => {
		const r = rig([`${MOD}/Reps/x.md`], [MOD, `${MOD}/Reps`]);
		const c = await r.render();
		const row = rowFor(c, `${MOD}/Reps`);
		expect(row.getAttribute("draggable")).not.toBe("true");
		expect(row.querySelector(".atlas-pill, .atlas-row-pill")).toBeNull();
		expect(c.querySelectorAll(".atlas-row-disk-item")).toHaveLength(1);
	});

	it("rendering writes nothing to the vault", async () => {
		const r = rig([`${MOD}/a.md`], [MOD]);
		const before = r.app.vault.calls.length;
		await r.render();
		r.vm.setDiskRowStatus(r.view.id, r.node().id, `${MOD}/a.md`, "done");
		await r.render();
		expect(r.app.vault.calls.length).toBe(before);
	});
});

/** The unit refs the inbox lists for this view, as keys, the way the inbox draws them. */
const inboxKeys = (r: Rig): string[] => r.vm.getInboxUnits(r.index.getUnits(), r.view.id, "view", r.index).map((u) => unitRefKey(unitToRef(u))).sort();
/** Every ref a node in this view's tree places, as keys: the "placed" set. */
const placedKeys = (r: Rig): string[] => {
	const keys: string[] = [];
	const walk = (nodes: ViewNode[]): void => {
		for (const n of nodes) {
			if (n.ref) keys.push(unitRefKey(n.ref));
			walk(n.children ?? []);
		}
	};
	walk(r.vm.getViews()[0]!.root);
	return keys.sort();
};
const dropOn = (el: Element): Event => {
	const evt = new Event("drop", { bubbles: true, cancelable: true });
	el.dispatchEvent(evt);
	return evt;
};

describe("fence — Disk rows are never placed: the inbox stays as it is", () => {
	const BOAT = `${MOD}/Boat.md`;
	const boatRef: UnitRef = { kind: "file", path: BOAT };
	const added: AddedItem[] = [{ ref: boatRef, tag: "added" }];

	it("an inbox file that is also listed under Disk is still in the inbox, and the module is the only thing placed", async () => {
		const r = rig([BOAT, `${MOD}/Plane.md`], [MOD], { added });
		expect(names(await r.render())).toEqual(["Boat.md", "Plane.md"]);
		expect(inboxKeys(r)).toContain(unitRefKey(boatRef));
		expect(placedKeys(r)).toEqual([unitRefKey({ kind: "folder", path: MOD })]);
		expect((await r.render()).querySelector(".atlas-pill, .atlas-row-pill")).toBeNull();
	});

	it("showing Disk, switching to Meta and back change neither the inbox nor the placed set", async () => {
		const r = rig([BOAT], [MOD], { added });
		const inbox = inboxKeys(r);
		const placed = placedKeys(r);
		expect(r.vm.createHierarchy(r.view.id, r.node().id, "Plan", "meta").ok).toBe(true);
		const meta = r.vm.getHierarchyEntries(r.view.id, r.node().id).find((e) => e.type === "meta")!;
		for (const id of [meta.id, DISK_HIERARCHY_ID, meta.id, DISK_HIERARCHY_ID]) {
			expect(r.vm.switchHierarchy(r.view.id, r.node().id, id)).toBe(true);
			await r.render();
			expect(inboxKeys(r)).toEqual(inbox);
			expect(placedKeys(r)).toEqual(placed);
		}
	});

	it("dropping the inbox file on its own Disk row places nothing and leaves it in the inbox", async () => {
		const r = rig([BOAT], [MOD], { added });
		const section = document.body.createDiv();
		const children = section.createDiv();
		const fake = await r.renderInto(children);
		(fake.makeDropZone as (...a: unknown[]) => void).call(fake, section, { kind: "bucket-root", viewId: r.view.id });
		const inbox = inboxKeys(r);
		const placed = placedKeys(r);

		// Control: the same drop on the bucket root itself does place the file, so the rig can tell the two apart.
		fake.dragPayload = { kind: "inbox", refs: [boatRef] };
		dropOn(section);
		expect(placedKeys(r)).toContain(unitRefKey(boatRef));
		expect(inboxKeys(r)).not.toContain(unitRefKey(boatRef));
		r.vm.unplaceNode(r.view.id, r.vm.getViews()[0]!.root.find((n) => n.ref?.kind === "file")!.id);
		expect(placedKeys(r)).toEqual(placed);

		fake.dragPayload = { kind: "inbox", refs: [boatRef] };
		const row = rowFor(children, BOAT);
		const over = new Event("dragover", { bubbles: true, cancelable: true });
		row.dispatchEvent(over);
		// PR-6 (G9): the drag stays cancelled over a Disk row so the drop event arrives and is refused with a Notice;
		// no highlight, nothing placed.
		expect(over.defaultPrevented).toBe(true);
		expect(section.classList.contains("atlas-drop-target")).toBe(false);
		Notice.reset();
		const evt = dropOn(row);
		expect(evt.defaultPrevented).toBe(true);
		expect(Notice.instances).toHaveLength(1);
		expect(Notice.instances[0].message).toContain("Disk mirrors the folder on disk");
		expect(placedKeys(r)).toEqual(placed);
		expect(inboxKeys(r)).toEqual(inbox);
		expect(inboxKeys(r)).toContain(unitRefKey(boatRef));
		expect(fake.dragPayload).toBeNull();
	});

	it("a drop on the space between Disk rows is ignored the same way", async () => {
		const r = rig([BOAT, `${MOD}/Plane.md`], [MOD], { added });
		const section = document.body.createDiv();
		const children = section.createDiv();
		const fake = await r.renderInto(children);
		(fake.makeDropZone as (...a: unknown[]) => void).call(fake, section, { kind: "bucket-root", viewId: r.view.id });
		const placed = placedKeys(r);
		fake.dragPayload = { kind: "inbox", refs: [boatRef] };
		dropOn(children);
		expect(placedKeys(r)).toEqual(placed);
		expect(inboxKeys(r)).toContain(unitRefKey(boatRef));
	});
});

describe("popup entry — the chevron's popup offers Disk on a module", () => {
	const openPopup = (r: Rig, nodeId: string): string[] => {
		const fake = { plugin: { viewsManager: r.vm, app: r.app } };
		(AtlasExplorerView.prototype as unknown as { openHierarchyPopupFor(...a: unknown[]): void }).openHierarchyPopupFor.call(fake, r.vm.getNode(r.view.id, nodeId), r.vm.getViews()[0], document.body.createDiv());
		return Array.from(document.querySelectorAll(".atlas-hierarchy-entry .atlas-hierarchy-label")).map((el) => el.textContent ?? "");
	};

	it("lists Disk first on a module, then its Meta hierarchy, with a + button", () => {
		const r = rig([`${MOD}/a.md`], [MOD]);
		r.vm.createHierarchy(r.view.id, r.node().id, "Plan", "meta");
		expect(openPopup(r, r.node().id)).toEqual(["Disk", "Plan"]);
		expect(document.querySelector(".atlas-hierarchy-add")).not.toBeNull();
		expect(document.querySelector(".atlas-hierarchy-entry.is-active .atlas-hierarchy-label")?.textContent).toBe("Disk"); // the rig shows Disk
		expect(document.querySelector(".atlas-hierarchy-entry .atlas-hierarchy-lock")).not.toBeNull();
	});

	it("picking Disk shows it on that row, and the row then draws its folder's children", async () => {
		const r = rig([`${MOD}/a.md`, `${MOD}/b.md`], [MOD]);
		r.vm.createHierarchy(r.view.id, r.node().id, "Plan", "meta");
		const planId = r.vm.getHierarchyEntries(r.view.id, r.node().id).find((e) => e.name === "Plan")!.id;
		r.vm.switchHierarchy(r.view.id, r.node().id, planId);
		expect(r.vm.showsDisk(r.view.id, r.node())).toBe(false);
		openPopup(r, r.node().id);
		const entry = Array.from(document.querySelectorAll<HTMLElement>(".atlas-hierarchy-entry")).find((el) => el.textContent?.includes("Disk"))!;
		entry.click();
		expect(r.vm.showsDisk(r.view.id, r.node())).toBe(true);
		expect(names(await r.render())).toEqual(["a.md", "b.md"]);
	});

	it("offers no Disk on a block, a file or an Atlas Folder", () => {
		const r = rig([`${MOD}/a.md`, "Notes/p.md"], [MOD, "Notes"]);
		const block = r.vm.placeUnit(r.view.id, { kind: "block", path: "Notes/p.md", subpath: "^abc" }, null)!;
		const file = r.vm.placeUnit(r.view.id, { kind: "file", path: "Notes/p.md" }, null)!;
		const meta = r.vm.addMetaFolder(r.view.id, null, "Group")!;
		for (const id of [block.id, file.id, meta.id]) {
			closeHierarchyPopup();
			expect(openPopup(r, id)).not.toContain("Disk");
		}
	});
});
