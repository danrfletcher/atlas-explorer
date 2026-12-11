import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Menu, Modal, Notice } from "obsidian";
import { rig } from "../integration/disk-rig";
import type { Rig } from "../integration/disk-rig";
import { renderDiskMoreRow } from "../../src/disk-more-row";
import { callRenderNodeList, folderGovernor, makeFakeExplorer, makeStatusesManager, proto, realNode, rowOrder, view } from "./explorer-view-sort-truncate-helpers";

/** PR-8 (F11): the "N more. Show 500 more" row is a plain row, never a unit. Every rule here runs against the real
 * Disk renderer (`renderDiskRows`, `renderDiskMoreRow`) over the real `ViewsManager` and `UnitIndex`, with real DOM
 * events, on a module of 600 files so the row really renders (500 drawn, "100 more"). */

const MID = "Mid";
const FILES = Array.from({ length: 600 }, (_, i) => `${MID}/m-${String(i + 1).padStart(3, "0")}.md`);

let r: Rig;
let pane: HTMLElement;
let fake: Record<string, unknown>;

const moreRow = (): HTMLElement => pane.querySelector<HTMLElement>(".atlas-row-disk-more")!;
const event = (type: string): Event => new Event(type, { bubbles: true, cancelable: true });

beforeEach(async () => {
	r = rig(FILES, [MID], { module: MID });
	pane = document.body.createDiv();
	fake = await r.renderInto(pane);
});

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
	Notice.reset();
});

describe("F11 — the row is a plain row: no dot, no chevron, no icon, no status", () => {
	it("exists once, last, reading '100 more. Show 500 more'", () => {
		expect(pane.querySelectorAll(".atlas-row-disk-more")).toHaveLength(1);
		expect(pane.lastElementChild).toBe(moreRow());
		expect(moreRow().textContent).toBe("100 more. Show 500 more");
	});

	it("draws no status dot, chevron or icon even though a status governor sits above the folder", () => {
		expect(r.node().statusEnabled).toBe(true); // the module governs its rows: a normal row gets a dot
		expect(pane.querySelector(".atlas-row-disk-item .atlas-status-dot")).not.toBeNull();
		const row = moreRow();
		expect(row.querySelector(".atlas-status-dot, .atlas-status-dot-circle, .atlas-chevron, .atlas-icon, svg")).toBeNull();
		expect(Array.from(row.children).map((el) => el.className)).toEqual(["atlas-row-text atlas-disk-more-text"]);
	});

	it("resolveNodeStatus is never asked about it: every status question is about a real Disk row", () => {
		const resolve = vi.spyOn(r.plugin.statusesManager, "resolveNodeStatus");
		const governing = vi.spyOn(r.plugin.statusesManager, "findGoverningAncestor");
		pane.replaceChildren();
		return (r.renderInto(pane) as Promise<unknown>).then(() => {
			const asked = [...resolve.mock.calls, ...governing.mock.calls].map((call) => (call[1] as { id: string }).id);
			expect(asked.length).toBeGreaterThan(0);
			expect(asked.every((id) => id.startsWith("disk:") && FILES.includes(id.slice("disk:".length)))).toBe(true);
			expect(asked.filter((id) => id.startsWith("disk:") && !FILES.includes(id.slice(5)))).toEqual([]);
			expect(pane.querySelectorAll(".atlas-row-disk-item")).toHaveLength(500);
		});
	});

	it("gives the row no id of any kind: no data-select-key, no data-disk-path, no node id", () => {
		const row = moreRow();
		expect(row.dataset.selectKey).toBeUndefined();
		expect(row.dataset.diskPath).toBeUndefined();
		expect(row.dataset.nodeId).toBeUndefined();
		expect(row.classList.contains("atlas-row-unit")).toBe(false);
		expect(row.classList.contains("atlas-row-disk-item")).toBe(false);
	});
});

describe("F11 — no drag, no drop target, not selectable", () => {
	it("has no draggable=\"true\" attribute (it is draggable=\"false\") and a dragstart records no payload and is cancelled", () => {
		const row = moreRow();
		expect(row.getAttribute("draggable")).not.toBe("true");
		expect(row.getAttribute("draggable")).toBe("false");
		const start = event("dragstart");
		row.dispatchEvent(start);
		expect(start.defaultPrevented).toBe(true);
		expect(fake.dragPayload).toBeNull();
	});

	it("a drop onto it is refused the way a drop onto any Disk row is: one Notice naming Disk, nothing moves", () => {
		const weekly = r.vm.placeUnit(r.view.id, { kind: "file", path: "Elsewhere.md" }, null);
		void weekly;
		const snapshot = JSON.stringify(r.vm.getViews());
		fake.dragPayload = { kind: "inbox", refs: [{ kind: "file", path: `${MID}/m-001.md` }] };
		const over = event("dragover");
		moreRow().dispatchEvent(over);
		expect(over.defaultPrevented).toBe(true); // the refusal is the same one a Disk row gets: the drop is delivered, then refused
		moreRow().dispatchEvent(event("drop"));
		expect(Notice.instances).toHaveLength(1);
		expect(Notice.instances[0]!.message).toContain("Disk");
		expect(fake.dragPayload).toBeNull();
		expect(JSON.stringify(r.vm.getViews())).toBe(snapshot);
		expect(r.app.vault.calls).toEqual([]);
	});

	it("is absent from bucketVisibleOrder, so a shift-click range skips it", () => {
		const keyed = pane.createDiv();
		keyed.dataset.selectKey = "node-1";
		const restore = HTMLElement.prototype.getBoundingClientRect;
		HTMLElement.prototype.getBoundingClientRect = () => ({ height: 20, width: 100, top: 0, left: 0, right: 100, bottom: 20, x: 0, y: 0, toJSON: () => ({}) });
		try {
			const order = (proto.bucketVisibleOrder as unknown as (this: unknown) => string[]).call({ bucketListEl: pane });
			expect(order).toEqual(["node-1"]); // the mechanism works, and neither a Disk row nor the "N more" row is in it
			expect(order.some((key) => key.includes("more"))).toBe(false);
		} finally {
			HTMLElement.prototype.getBoundingClientRect = restore;
		}
	});

	it("clicking it never selects anything", () => {
		const selected = fake.selectedBucketNodeIds as Set<string>;
		moreRow().click();
		expect(selected.size).toBe(0);
		expect((fake.selectedInboxRefKeys as Set<string>).size).toBe(0);
		expect(moreRow().classList.contains("is-selected")).toBe(false);
	});
});

describe("F11 — no menu, no Delete, no F2, nothing stored", () => {
	it("a right-click opens no menu, is cancelled, and does not reach a row behind it", () => {
		const shown = vi.spyOn(Menu.prototype, "showAtMouseEvent");
		const reached = vi.fn();
		pane.addEventListener("contextmenu", reached);
		const evt = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
		moreRow().dispatchEvent(evt);
		expect(evt.defaultPrevented).toBe(true);
		expect(shown).not.toHaveBeenCalled();
		expect(reached).not.toHaveBeenCalled();
		expect(Menu.shownAtPosition.length).toBe(0);
	});

	it("Delete and F2 do nothing on it: not cancelled, no modal, the views and the vault untouched", () => {
		const opened = vi.spyOn(Modal.prototype, "open");
		const snapshot = JSON.stringify(r.vm.getViews());
		for (const key of ["Delete", "Backspace", "F2"]) {
			const evt = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
			moreRow().dispatchEvent(evt);
			expect(evt.defaultPrevented).toBe(false);
		}
		expect(opened).not.toHaveBeenCalled();
		expect(JSON.stringify(r.vm.getViews())).toBe(snapshot);
		expect(r.app.vault.calls).toEqual([]);
	});

	it("is never stored: the views hold no trace of it before or after a reveal", () => {
		const before = JSON.stringify(r.vm.getViews());
		expect(before).not.toMatch(/more|Show 500/);
		moreRow().click();
		expect(JSON.stringify(r.vm.getViews())).toBe(before);
		expect(r.persistDebounced).not.toHaveBeenCalled();
	});
});

describe("F11 — the row's own builder, on its own", () => {
	it("renders one span with the shared row-text class, calls onReveal once per click, and ignores other keys", () => {
		const host = document.createElement("div");
		const onReveal = vi.fn();
		const row = renderDiskMoreRow(host, 3, 7, onReveal);
		expect(row.style.paddingLeft).toBe("48px");
		expect(row.textContent).toBe("7 more. Show 500 more");
		expect(row.querySelector(".atlas-row-text")).not.toBeNull();
		row.click();
		row.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		row.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
		expect(onReveal).toHaveBeenCalledTimes(2);
	});
});

describe("F11 — truncation counts never include it", () => {
	it("a folder with two Done rows and a truncation-enabled Done status still groups only the two Done rows, with the row in the same list", async () => {
		const sm = makeStatusesManager();
		const folder = folderGovernor({ truncatedStatuses: { done: { enabled: true } } });
		const done1 = realNode("done-1", { explicitStatusId: "done" });
		const done2 = realNode("done-2", { explicitStatusId: "done" });
		const todo = realNode("todo-1", { explicitStatusId: "todo" });
		const list = makeFakeExplorer(sm);
		const container = document.createElement("div");
		await callRenderNodeList(list, [done1, todo, done2], container, view, 1, [folder], folder);
		renderDiskMoreRow(container, 1, 40, () => undefined);
		expect(rowOrder(container).slice(0, 2)).toEqual(["group:node:folder:done", "todo-1"]); // the group sits at its first member
		expect(list.renderTruncationGroupHeader).toHaveBeenCalledTimes(1);
		expect(list.renderTruncationGroupHeader.mock.calls[0]![5]).toBe(2); // the count: the two Done rows, not three
		expect(container.querySelector(".atlas-row-disk-more")).not.toBeNull();
	});

	it("a Disk folder whose default status is truncation-enabled never feeds the row into a group header", async () => {
		r.vm.updateStatusGovernance(r.view.id, r.node().id, { truncatedStatuses: { todo: { enabled: true } } });
		const headers = vi.fn();
		const kept = r.kept();
		kept.renderTruncationGroupHeader = headers;
		pane.replaceChildren();
		await r.renderKept(pane);
		expect(headers).not.toHaveBeenCalled(); // Disk rows are listed one by one; the row is no group member either
		expect(pane.querySelectorAll(".atlas-row-disk-more")).toHaveLength(1);
		expect(pane.querySelectorAll(".atlas-row-disk-item")).toHaveLength(500);
	});
});
