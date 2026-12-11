import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AtlasExplorerView } from "../../src/explorer-view";
import {
	COMPAT_MOUSEDOWN_GRACE_MS,
	HOLD_CHEVRON_CLASS,
	disposeChevronHoldsIn,
	disposeDetachedChevronHolds,
	wireHierarchyChevron,
} from "../../src/hierarchy-chevron";
import { closeHierarchyPopup, openHierarchyPopup } from "../../src/hierarchy-popup";
import { LONG_PRESS_MS, LONG_PRESS_SLOP_PX, LONG_PRESS_SWALLOW_MS } from "../../src/long-press";

/** G16 (PR-9): the press-and-hold on a row's chevron slot, driven through the real `wireHierarchyChevron` (which
 * wires the real `attachLongPress`) with real pointer, contextmenu and click events and fake timers. The opener is
 * a spy (or, where the popup itself matters, the real `openHierarchyPopup`). */

const downAs = (el: Element, pointerType: string, x = 10, y = 10, button = 0): void => {
	const evt = new MouseEvent("pointerdown", { bubbles: true, clientX: x, clientY: y, button });
	Object.defineProperty(evt, "pointerType", { value: pointerType });
	el.dispatchEvent(evt);
};
const move = (el: Element, x: number, y: number): void => void el.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: x, clientY: y }));
const up = (el: Element): void => void el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
const contextMenu = (el: Element): MouseEvent => {
	const evt = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
	el.dispatchEvent(evt);
	return evt;
};

interface Rig {
	row: HTMLElement;
	chevron: HTMLElement;
	openPopup: ReturnType<typeof vi.fn>;
	fold: ReturnType<typeof vi.fn>;
	rowClick: ReturnType<typeof vi.fn>;
	rowMenu: ReturnType<typeof vi.fn>;
	dispose: () => void;
}

function rig(over: { shows?: boolean; isModule?: boolean; openPopup?: (anchor: HTMLElement) => void } = {}): Rig {
	const row = document.body.appendChild(document.createElement("div"));
	row.className = "atlas-row";
	const chevron = row.appendChild(document.createElement("div"));
	chevron.className = "atlas-chevron";
	const openPopup = vi.fn(over.openPopup ?? (() => {}));
	const rowClick = vi.fn();
	const rowMenu = vi.fn();
	row.addEventListener("click", rowClick);
	row.addEventListener("contextmenu", rowMenu);
	const dispose = wireHierarchyChevron({
		chevron,
		row,
		shows: over.shows ?? true,
		isModule: over.isModule ?? false,
		openPopup,
		openModuleContents: vi.fn(),
	});
	// The fold handler, registered after the wiring, as `renderFoldableChildren` registers it on the real chevron.
	const fold = vi.fn();
	chevron.addEventListener("click", fold);
	return { row, chevron, openPopup, fold, rowClick, rowMenu, dispose };
}

beforeEach(() => {
	vi.useFakeTimers();
	window.matchMedia = vi.fn(() => ({ matches: false })) as never;
});
afterEach(() => {
	closeHierarchyPopup();
	vi.runOnlyPendingTimers();
	vi.useRealTimers();
	document.body.replaceChildren();
	disposeDetachedChevronHolds();
	disposeChevronHoldsIn(document.body); // ends a compat-mousedown guard a test left up
});

describe("G16 timing: the hold reuses LONG_PRESS_MS and LONG_PRESS_SLOP_PX", () => {
	it("the constants are the spec's", () => {
		expect(LONG_PRESS_MS).toBe(500);
		expect(LONG_PRESS_SLOP_PX).toBe(5);
		expect(LONG_PRESS_SWALLOW_MS).toBe(250);
	});

	it.each(["touch", "pen"])("%s: not at 499 ms, opens at 500 ms, once, with the chevron as the anchor", (pointerType) => {
		const r = rig();
		downAs(r.chevron, pointerType);
		vi.advanceTimersByTime(LONG_PRESS_MS - 1);
		expect(r.openPopup).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
		expect(r.openPopup).toHaveBeenCalledWith(r.chevron);
		vi.advanceTimersByTime(5000);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
	});

	it("the hold opens through the same call the right-click makes: same function, same single argument", () => {
		const r = rig();
		contextMenu(r.chevron);
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		expect(r.openPopup.mock.calls).toEqual([[r.chevron], [r.chevron]]);
	});

	it("a mouse press-and-hold never fires, and its release folds as today", () => {
		const r = rig();
		downAs(r.chevron, "mouse");
		vi.advanceTimersByTime(5000);
		up(r.chevron);
		r.chevron.click();
		expect(r.openPopup).not.toHaveBeenCalled();
		expect(r.fold).toHaveBeenCalledTimes(1);
		expect(r.rowClick).toHaveBeenCalledTimes(1);
	});

	it("a press with no pointerType (a plain mouse event) never fires either", () => {
		const r = rig();
		r.chevron.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
		vi.advanceTimersByTime(5000);
		expect(r.openPopup).not.toHaveBeenCalled();
	});

	it.each(["touch", "pen"])("%s: primary button only", (pointerType) => {
		const r = rig();
		downAs(r.chevron, pointerType, 10, 10, 2);
		vi.advanceTimersByTime(5000);
		expect(r.openPopup).not.toHaveBeenCalled();
	});

	it("moving up to the slop does not cancel; one pixel more does", () => {
		const r = rig();
		downAs(r.chevron, "touch", 10, 10);
		move(r.chevron, 13, 14); // 5 px: exactly the slop
		vi.advanceTimersByTime(LONG_PRESS_MS);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
		const s = rig();
		downAs(s.chevron, "touch", 10, 10);
		move(s.chevron, 10, 16); // 6 px
		vi.advanceTimersByTime(5000);
		expect(s.openPopup).not.toHaveBeenCalled();
	});
});

describe("G16 the slot is a hit target even when the chevron is invisible", () => {
	it.each([
		["a row with no hierarchy (slot empty, not drawn)", { shows: false, isModule: false }],
		["a module with no hierarchy", { shows: false, isModule: true }],
		["a row that shows a hierarchy", { shows: true, isModule: false }],
	])("%s: the hold opens the popup", (_label, over) => {
		const r = rig(over);
		expect(r.chevron.childElementCount).toBe(0);
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
	});

	it("a hold that starts on something inside the slot (the drawn icon) counts: the whole slot is the target", () => {
		const r = rig({ shows: true });
		const icon = r.chevron.appendChild(document.createElement("span"));
		downAs(icon, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
	});

	it("a press on the row outside the slot (its dots, its text) starts no popup hold", () => {
		const r = rig();
		const dot = r.row.appendChild(document.createElement("span"));
		dot.className = "atlas-status-dot";
		downAs(dot, "touch");
		downAs(r.row, "touch");
		vi.advanceTimersByTime(5000);
		expect(r.openPopup).not.toHaveBeenCalled();
	});

	it("a slot with no popup of its own (a Disk row) wires no hold and takes no class", () => {
		const row = document.body.appendChild(document.createElement("div"));
		const chevron = row.appendChild(document.createElement("div"));
		wireHierarchyChevron({ chevron, row, shows: true, isModule: true, openModuleContents: vi.fn() });
		downAs(chevron, "touch");
		vi.advanceTimersByTime(5000);
		expect(chevron.classList.contains(HOLD_CHEVRON_CLASS)).toBe(false);
	});
});

describe("G16 cancel table: after each, waiting well past 500 ms opens nothing", () => {
	const cancels: Array<[string, (r: Rig) => void]> = [
		["release before 500 ms", (r) => up(r.chevron)],
		["a move past the slop", (r) => move(r.chevron, 40, 10)],
		["pointercancel (a touch that turns into a scroll)", (r) => void r.chevron.dispatchEvent(new Event("pointercancel", { bubbles: true }))],
		["pointerleave", (r) => void r.chevron.dispatchEvent(new Event("pointerleave"))],
		["dragstart (a touch-drag of the row)", (r) => void r.chevron.dispatchEvent(new Event("dragstart", { bubbles: true }))],
	];
	it.each(cancels)("%s", (_label, cancel) => {
		for (const pointerType of ["touch", "pen"]) {
			const r = rig();
			downAs(r.chevron, pointerType);
			vi.advanceTimersByTime(300);
			cancel(r);
			vi.advanceTimersByTime(5000);
			expect(r.openPopup, pointerType).not.toHaveBeenCalled();
		}
	});

	it("a dragstart that bubbles up from the row cancels it too", () => {
		const r = rig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(300);
		r.chevron.dispatchEvent(new Event("dragstart", { bubbles: true }));
		vi.advanceTimersByTime(5000);
		expect(r.openPopup).not.toHaveBeenCalled();
	});
});

describe("G16 one popup per hold: contextmenu in both orders", () => {
	it("contextmenu AFTER the hold fired is swallowed: the right-click route never runs a second time, the row menu never opens", () => {
		for (const pointerType of ["touch", "pen"]) {
			const r = rig();
			downAs(r.chevron, pointerType);
			vi.advanceTimersByTime(LONG_PRESS_MS);
			expect(r.openPopup).toHaveBeenCalledTimes(1);
			const evt = contextMenu(r.chevron);
			expect(evt.defaultPrevented, pointerType).toBe(true);
			expect(r.rowMenu, pointerType).not.toHaveBeenCalled();
			expect(r.openPopup, pointerType).toHaveBeenCalledTimes(1);
		}
	});

	it("the swallow stops the right-click handler registered on the same element (stopImmediatePropagation)", () => {
		const r = rig();
		const sibling = vi.fn();
		r.chevron.addEventListener("contextmenu", sibling);
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		contextMenu(r.chevron);
		expect(sibling).not.toHaveBeenCalled();
	});

	it("contextmenu BEFORE 500 ms cancels the hold, and the right-click route alone opens the popup", () => {
		const r = rig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(300);
		const evt = contextMenu(r.chevron);
		expect(evt.defaultPrevented).toBe(true);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(5000);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
		expect(r.rowMenu).not.toHaveBeenCalled(); // taken at the chevron, as for a mouse right-click
	});

	it("a mouse right-click is the right-click route as before, and a mouse hold does not swallow it", () => {
		const r = rig();
		downAs(r.chevron, "mouse");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		contextMenu(r.chevron);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
	});

	it("with the real popup: both orders leave exactly one popup in the document", () => {
		const open = (anchor: HTMLElement): void =>
			openHierarchyPopup({
				anchor,
				getEntries: () => [{ id: "m", name: "Meta", type: "meta", shown: true, locked: false }],
				onSwitch: vi.fn(),
				onCreate: vi.fn(async () => false),
				validateRename: vi.fn(() => ({ valid: true as const })),
				onRename: vi.fn(),
				onDelete: vi.fn(),
				canDelete: () => true,
			});
		const after = rig({ openPopup: open });
		downAs(after.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		contextMenu(after.chevron);
		expect(document.querySelectorAll(".atlas-hierarchy-popup")).toHaveLength(1);
		closeHierarchyPopup();
		const before = rig({ openPopup: open });
		downAs(before.chevron, "touch");
		vi.advanceTimersByTime(200);
		contextMenu(before.chevron);
		vi.advanceTimersByTime(5000);
		expect(document.querySelectorAll(".atlas-hierarchy-popup")).toHaveLength(1);
	});
});

describe("G16 the release of a fired hold does not fold the row", () => {
	it("the swallowed click runs neither the chevron's fold handler nor the row's click handler", () => {
		const r = rig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		up(r.chevron);
		r.chevron.click();
		expect(r.openPopup).toHaveBeenCalledTimes(1);
		expect(r.fold).not.toHaveBeenCalled();
		expect(r.rowClick).not.toHaveBeenCalled();
	});

	it("the swallow is one click: a real tap right after folds", () => {
		const r = rig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		up(r.chevron);
		r.chevron.click();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(100);
		up(r.chevron);
		r.chevron.click();
		expect(r.fold).toHaveBeenCalledTimes(1);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
	});

	it("the swallow disarms 250 ms after the release: a click inside the window is eaten, one at 250 ms is not", () => {
		const r = rig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		up(r.chevron); // no click arrives
		vi.advanceTimersByTime(LONG_PRESS_SWALLOW_MS - 1);
		r.chevron.click();
		expect(r.fold).not.toHaveBeenCalled();

		const s = rig();
		downAs(s.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		up(s.chevron);
		vi.advanceTimersByTime(LONG_PRESS_SWALLOW_MS);
		s.chevron.click();
		expect(s.fold).toHaveBeenCalledTimes(1);
	});

	it("a click on the icon inside the slot is swallowed too", () => {
		const r = rig();
		const icon = r.chevron.appendChild(document.createElement("span"));
		const iconClick = vi.fn();
		icon.addEventListener("click", iconClick);
		downAs(icon, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		up(icon);
		icon.click();
		expect(iconClick).not.toHaveBeenCalled();
		expect(r.fold).not.toHaveBeenCalled();
	});
});

describe("G16 a tap and a mouse press keep today's meaning", () => {
	it("a touch tap (released at 100 ms) on an existing chevron folds and opens no popup, even long after", () => {
		const r = rig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(100);
		up(r.chevron);
		r.chevron.click();
		vi.advanceTimersByTime(5000);
		expect(r.fold).toHaveBeenCalledTimes(1);
		expect(r.openPopup).not.toHaveBeenCalled();
	});

	it("a pen tap folds too", () => {
		const r = rig();
		downAs(r.chevron, "pen");
		vi.advanceTimersByTime(499);
		up(r.chevron);
		r.chevron.click();
		expect(r.fold).toHaveBeenCalledTimes(1);
		expect(r.openPopup).not.toHaveBeenCalled();
	});

	it("a mouse left-click on an empty slot of a non-module row still opens the popup, once (the PR-2 route)", () => {
		const r = rig({ shows: false });
		downAs(r.chevron, "mouse");
		up(r.chevron);
		r.chevron.click();
		expect(r.openPopup).toHaveBeenCalledTimes(1);
	});
});

describe("G16 the row-body hold keeps its meaning", () => {
	/** The module row as `wireModuleRow` really builds it, with a wired chevron slot in it. */
	function moduleRow() {
		const open = vi.fn();
		const r = rig({ shows: false, isModule: true });
		const icon = r.row.appendChild(document.createElement("span"));
		icon.className = "atlas-icon";
		const stub = { openModuleContentsModal: open, dragPayload: null } as Record<string, unknown>;
		(AtlasExplorerView.prototype as unknown as Record<string, (...a: unknown[]) => void>).wireModuleRow.call(stub, r.row, icon, "Mod");
		return { ...r, icon, open };
	}

	it("a hold on the module row outside the chevron opens Module Contents and not the popup", () => {
		const m = moduleRow();
		downAs(m.icon, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		expect(m.open).toHaveBeenCalledTimes(1);
		expect(m.open).toHaveBeenCalledWith("Mod");
		expect(m.openPopup).not.toHaveBeenCalled();
	});

	it("a hold on the chevron opens the popup and not Module Contents", () => {
		const m = moduleRow();
		downAs(m.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		expect(m.openPopup).toHaveBeenCalledTimes(1);
		expect(m.open).not.toHaveBeenCalled();
	});

	it("after a popup hold, the row-body hold still works for the next press", () => {
		const m = moduleRow();
		downAs(m.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		up(m.chevron);
		m.chevron.click();
		downAs(m.icon, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		expect(m.open).toHaveBeenCalledTimes(1);
		expect(m.openPopup).toHaveBeenCalledTimes(1);
	});
});

describe("G16 holding while the popup is already open for that row", () => {
	function realPopupRig() {
		const opened = vi.fn();
		const r = rig({
			openPopup: (anchor) => {
				opened();
				openHierarchyPopup({
					anchor,
					getEntries: () => [{ id: "m", name: "Meta", type: "meta", shown: true, locked: false }],
					onSwitch: vi.fn(),
					onCreate: vi.fn(async () => false),
					validateRename: vi.fn(() => ({ valid: true as const })),
					onRename: vi.fn(),
					onDelete: vi.fn(),
					canDelete: () => true,
				});
			},
		});
		return { ...r, opened };
	}

	it("a second hold on the same chevron leaves the one popup as it is", () => {
		const r = realPopupRig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		const first = document.querySelector(".atlas-hierarchy-popup");
		up(r.chevron);
		r.chevron.click();
		vi.advanceTimersByTime(LONG_PRESS_SWALLOW_MS);
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		expect(r.opened).toHaveBeenCalledTimes(1);
		expect(document.querySelectorAll(".atlas-hierarchy-popup")).toHaveLength(1);
		expect(document.querySelector(".atlas-hierarchy-popup")).toBe(first);
	});

	it("after the popup closes, a hold opens it again", () => {
		const r = realPopupRig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		up(r.chevron);
		closeHierarchyPopup();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		expect(r.opened).toHaveBeenCalledTimes(2);
		expect(document.querySelectorAll(".atlas-hierarchy-popup")).toHaveLength(1);
	});

	it("a hold on another row's chevron opens that row's popup, replacing the first (still one in the document)", () => {
		const a = realPopupRig();
		const b = realPopupRig();
		downAs(a.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		up(a.chevron);
		downAs(b.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		expect(b.opened).toHaveBeenCalledTimes(1);
		expect(document.querySelectorAll(".atlas-hierarchy-popup")).toHaveLength(1);
	});

	it("the compat mousedown a browser sends on the release does not close the popup the hold opened", () => {
		const r = realPopupRig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		vi.advanceTimersByTime(1); // the popup arms its outside-click listener a tick later
		up(r.chevron);
		r.chevron.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
		expect(document.querySelectorAll(".atlas-hierarchy-popup")).toHaveLength(1);
		// The next real press starts with a pointerdown: from then on an outside press closes it as ever.
		downAs(document.body, "touch");
		document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
		expect(document.querySelectorAll(".atlas-hierarchy-popup")).toHaveLength(0);
	});

	// T1: the compat mousedown closed the popup in about a third of holds in the Obsidian container.
	const popups = (): number => document.querySelectorAll(".atlas-hierarchy-popup").length;
	const mouseDown = (el: Element): void => void el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

	it("T1: a mouse-type pointerdown before the compat mousedown does not drop the guard", () => {
		const r = realPopupRig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS + 1);
		up(r.chevron);
		downAs(r.chevron, "mouse");
		mouseDown(r.chevron);
		expect(popups()).toBe(1);
	});

	it("T1: a hold released seconds after the popup opened still has its compat mousedown kept from the popup", () => {
		const r = realPopupRig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS + 5000);
		up(r.chevron);
		vi.advanceTimersByTime(COMPAT_MOUSEDOWN_GRACE_MS - 1);
		mouseDown(r.chevron);
		expect(popups()).toBe(1);
	});

	it("T1: a render that replaces the slot between the hold and the release does not expose the popup to the compat mousedown", () => {
		const r = realPopupRig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS + 1);
		const replacement = document.body.appendChild(document.createElement("div"));
		replacement.className = "atlas-chevron";
		r.chevron.remove();
		disposeDetachedChevronHolds();
		up(replacement);
		mouseDown(replacement);
		expect(popups()).toBe(1);
	});

	it("T1: the guard ends once the grace after the release has passed, so a press on the slot closes the popup again", () => {
		const r = realPopupRig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS + 1);
		up(r.chevron);
		vi.advanceTimersByTime(COMPAT_MOUSEDOWN_GRACE_MS);
		mouseDown(r.chevron);
		expect(popups()).toBe(0);
	});

	it("T1: a mousedown that is not on a chevron slot closes the popup even while the guard is up", () => {
		const r = realPopupRig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS + 1);
		up(r.chevron);
		mouseDown(document.body);
		expect(popups()).toBe(0);
	});

	it("T1: the view closing ends the guard", () => {
		const r = realPopupRig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS + 1);
		up(r.chevron);
		disposeChevronHoldsIn(document.body);
		mouseDown(r.chevron);
		expect(popups()).toBe(0);
	});
});

describe("G16 cleanup: the disposer removes the listeners and any pending timer", () => {
	it("the disposer returned by the wiring clears a pending hold and removes every listener", () => {
		const r = rig();
		downAs(r.chevron, "touch");
		expect(vi.getTimerCount()).toBe(1);
		r.dispose();
		expect(vi.getTimerCount()).toBe(0);
		vi.advanceTimersByTime(5000);
		expect(r.openPopup).not.toHaveBeenCalled();
		downAs(r.chevron, "touch");
		expect(vi.getTimerCount()).toBe(0);
		vi.advanceTimersByTime(5000);
		expect(r.openPopup).not.toHaveBeenCalled();
		expect(r.chevron.classList.contains(HOLD_CHEVRON_CLASS)).toBe(false);
	});

	it("the disposer also clears the click swallow, so the next click is not eaten", () => {
		const r = rig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		up(r.chevron);
		r.dispose();
		vi.advanceTimersByTime(COMPAT_MOUSEDOWN_GRACE_MS); // the compat-mousedown guard's own timer, not the hold's
		expect(vi.getTimerCount()).toBe(0);
		r.chevron.click();
		expect(r.fold).toHaveBeenCalledTimes(1);
	});

	it("a row re-rendered away (its chevron off the page) has its pending hold disposed by the next sweep, and no timer fires", () => {
		const r = rig();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(200);
		r.row.remove(); // the render swap replaced the row
		disposeDetachedChevronHolds();
		expect(vi.getTimerCount()).toBe(0);
		vi.advanceTimersByTime(5000);
		expect(r.openPopup).not.toHaveBeenCalled();
	});

	it("the sweep leaves a slot that is still on the page alone", () => {
		const r = rig();
		disposeDetachedChevronHolds();
		downAs(r.chevron, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
	});

	it("the view closing disposes every hold inside its pane, and only that pane's", () => {
		const pane = document.body.appendChild(document.createElement("div"));
		const other = document.body.appendChild(document.createElement("div"));
		const mine = rig();
		pane.appendChild(mine.row);
		const theirs = rig();
		other.appendChild(theirs.row);
		downAs(mine.chevron, "touch");
		downAs(theirs.chevron, "touch");
		expect(vi.getTimerCount()).toBe(2);
		disposeChevronHoldsIn(pane);
		expect(vi.getTimerCount()).toBe(1);
		vi.advanceTimersByTime(LONG_PRESS_MS);
		expect(mine.openPopup).not.toHaveBeenCalled();
		expect(theirs.openPopup).toHaveBeenCalledTimes(1);
	});

	it("the disposer is safe to call twice", () => {
		const r = rig();
		r.dispose();
		expect(() => r.dispose()).not.toThrow();
	});
});
