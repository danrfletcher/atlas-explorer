import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeSectionHarness, SectionHarness } from "../explorer-header-fixtures";
import { LONG_PRESS_MS } from "../../src/long-press";
import { wireHierarchyChevron } from "../../src/hierarchy-chevron";
import { bucketRows, drawBucketRows, flush, openExplorer, pointer, PressEnv } from "./explorer-view-press-helpers";

/** Atlas #16 PR-1 (E1, E2, E8, F1): how a held press ends. Each path releases the held render once;
 * with a context menu open the press is not released yet. Real `onOpen` listeners, fake timers. */

let h: SectionHarness;
let env: PressEnv;
let row: HTMLElement;
let rowCount: number;

beforeEach(async () => {
	vi.useFakeTimers();
	rowCount = 1;
	h = makeSectionHarness({ bucketRows: 1, inboxRows: 1 });
	env = await openExplorer(h);
	drawBucketRows(env.ex, () => rowCount);
	await env.ex.render();
	env.renderNow.mockClear();
	row = bucketRows()[0];
});

afterEach(() => {
	env.teardown();
	h.teardown();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

/** Presses the row and requests a render, which must stay held. */
async function pressAndRequest(init: Parameters<typeof pointer>[2] = { buttons: 1 }): Promise<void> {
	pointer("pointerdown", row, init);
	env.ex.refresh();
	await vi.advanceTimersByTimeAsync(50);
	expect(env.renderNow).not.toHaveBeenCalled();
}

/** Obsidian's context menu: a `.menu` element appended straight to the body. */
function openMenu(): HTMLElement {
	return document.body.appendChild(Object.assign(document.createElement("div"), { className: "menu" }));
}

describe("Atlas #16 — release paths", () => {
	it("pointerup releases the held render once", async () => {
		await pressAndRequest();
		pointer("pointerup", row);
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1);
	});

	it("dragend releases the held render once", async () => {
		await pressAndRequest();
		window.dispatchEvent(new Event("dragend"));
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1);
	});

	it("E1: pointerup never arrives — the next pointermove with no button held releases it", async () => {
		await pressAndRequest();
		pointer("pointermove", document.body, { buttons: 1 }); // still held down: nothing yet
		await vi.advanceTimersByTimeAsync(50);
		expect(env.renderNow).not.toHaveBeenCalled();

		pointer("pointermove", document.body, { buttons: 0 });
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1);
	});

	it("a touch pointercancel (a scroll took over) releases it; a mouse pointercancel (drag start) does not", async () => {
		await pressAndRequest();
		pointer("pointercancel", row, { pointerType: "mouse" });
		await vi.advanceTimersByTimeAsync(50);
		expect(env.renderNow).not.toHaveBeenCalled();

		pointer("pointercancel", row, { pointerType: "touch" });
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1);
	});

	it("several release events for one press (pointerup, pointermove, dragend) give one render", async () => {
		await pressAndRequest();
		pointer("pointerup", row);
		pointer("pointermove", document.body, { buttons: 0 });
		window.dispatchEvent(new Event("dragend"));
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1); // dragend's own backstop repaint merges with it
	});
});

describe("Atlas #16 (E2) — a drag that starts while a render is held", () => {
	it("keeps its drag state through the hold, and the held render and the drop's repaint merge into one after dragend", async () => {
		const inboxRow = document.querySelector<HTMLElement>(".atlas-inbox .atlas-row-unit")!;
		expect(inboxRow).not.toBeNull();
		pointer("pointerdown", inboxRow, { buttons: 1 });
		env.fireUnitIndexChange(); // a background change while the press is down
		inboxRow.dispatchEvent(new Event("dragstart", { bubbles: true }));
		await vi.advanceTimersByTimeAsync(50);
		expect(env.ex.dragPayload).not.toBeNull();
		expect(env.ex.inboxDragRowEl).toBe(inboxRow);
		expect(env.renderNow).not.toHaveBeenCalled();

		// The drop's own repaint (the real `handleDrop`) waits for the end of the drag too.
		env.ex.handleDrop({ kind: "inbox-area" });
		await vi.advanceTimersByTimeAsync(50);
		expect(env.renderNow).not.toHaveBeenCalled();
		expect(inboxRow.isConnected).toBe(true);
		expect(env.ex.inboxDragRowEl).toBe(inboxRow);

		window.dispatchEvent(new Event("dragend"));
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1);
	});

	it("a bucket row's drag survives too, and the list updates after dragend", async () => {
		pointer("pointerdown", row, { buttons: 1 });
		row.dispatchEvent(new Event("dragstart", { bubbles: true }));
		env.ex.bucketDragRowEl = row; // what the real bucket row's dragstart handler records
		rowCount = 4;
		env.fireViewsChange(true);
		await vi.advanceTimersByTimeAsync(50);
		expect(env.ex.bucketDragRowEl).toBe(row);
		expect(env.renderNow).not.toHaveBeenCalled();

		window.dispatchEvent(new Event("dragend"));
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1);
		expect(bucketRows()).toHaveLength(4);
	});
});

describe("Atlas #16 (E8) — right-click keeps the hold while the context menu is open", () => {
	it("menu open: contextmenu, pointerup and menu-open pointermoves release nothing; closing it and moving does, once", async () => {
		await pressAndRequest({ buttons: 2, button: 2 });
		pointer("contextmenu", row, { buttons: 2, button: 2 });
		const menu = openMenu(); // the row's own handler opens it right after the capture listener
		pointer("pointerup", row, { button: 2 });
		pointer("pointermove", document.body, { buttons: 0 });
		await vi.advanceTimersByTimeAsync(50);
		expect(env.renderNow).not.toHaveBeenCalled();
		expect(row.isConnected).toBe(true);

		menu.remove(); // dismissed
		pointer("pointermove", document.body, { buttons: 0 });
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1);
	});

	it("menu closed with the keyboard (no pointer event after): the held render still runs, once", async () => {
		await pressAndRequest({ buttons: 2, button: 2 });
		pointer("contextmenu", row, { buttons: 2, button: 2 });
		const menu = openMenu();
		pointer("pointerup", row, { button: 2 });
		await vi.advanceTimersByTimeAsync(50);
		expect(env.renderNow).not.toHaveBeenCalled();

		menu.remove(); // Escape: Obsidian removes the menu, and nothing moves the pointer
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1);
	});

	it("a render requested after the menu was closed with the keyboard is not held (Tephra coming back)", async () => {
		pointer("pointerdown", row, { buttons: 2, button: 2 });
		pointer("contextmenu", row, { buttons: 2, button: 2 });
		const menu = openMenu();
		pointer("pointerup", row, { button: 2 });
		await vi.advanceTimersByTimeAsync(0);
		menu.remove();
		await vi.advanceTimersByTimeAsync(0);

		env.ex.refreshForTephra();
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1);
	});

	it("a menu closing after a newer press began does not cut that press short", async () => {
		pointer("pointerdown", row, { buttons: 2, button: 2 });
		pointer("contextmenu", row, { buttons: 2, button: 2 });
		const menu = openMenu();
		await vi.advanceTimersByTimeAsync(0); // the watcher has seen the menu open
		await pressAndRequest({ buttons: 1 }); // a new press inside the pane; the render stays held
		menu.remove();
		await vi.advanceTimersByTimeAsync(50);
		expect(env.renderNow).not.toHaveBeenCalled();

		pointer("pointerup", row);
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1);
	});

	it("menu closed (a row with no menu): pointerup after contextmenu releases at once", async () => {
		await pressAndRequest({ buttons: 2, button: 2 });
		pointer("contextmenu", row, { buttons: 2, button: 2 });
		pointer("pointerup", row, { button: 2 });
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1);
	});

	it("a press on a menu item ends the right-click press, so the item's own action is never left waiting", async () => {
		await pressAndRequest({ buttons: 2, button: 2 });
		pointer("contextmenu", row, { buttons: 2, button: 2 });
		const menu = openMenu();
		const item = menu.appendChild(document.createElement("div"));
		pointer("pointerdown", item, { buttons: 1 });
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1);
	});

	it("a context menu left open from an earlier press does not hold a later plain click", async () => {
		pointer("pointerdown", row, { buttons: 2, button: 2 });
		pointer("contextmenu", row, { buttons: 2, button: 2 });
		openMenu();
		pointer("pointerdown", row, { buttons: 1 }); // a new press resets the context-menu mark
		env.ex.refresh();
		pointer("pointerup", row);
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1);
	});
});

describe("Atlas #16 (F1) — shift, Cmd/Ctrl and middle presses share the same hold", () => {
	const presses: [string, Parameters<typeof pointer>[2]][] = [
		["shift-click", { buttons: 1, shiftKey: true }],
		["Cmd-click", { buttons: 1, metaKey: true }],
		["Ctrl-click", { buttons: 1, ctrlKey: true }],
		["middle-click", { buttons: 4, button: 1 }],
	];
	for (const [name, init] of presses) {
		it(`${name}: held until release, then one render`, async () => {
			await pressAndRequest(init);
			pointer("pointerup", row, { button: init?.button });
			await flush(env);
			expect(env.renderNow).toHaveBeenCalledTimes(1);
		});
	}
});

describe("Atlas #16 — closing the view during a press", () => {
	it("leaves no held render to fire on the closed view, and settles what was awaiting it", async () => {
		pointer("pointerdown", row, { buttons: 1 });
		const pending = env.ex.render();
		const settled = env.ex.awaitRenderSettled();
		env.fireUnitIndexChange();
		await env.ex.onClose();
		await Promise.all([pending, settled]); // neither hangs

		pointer("pointerup", row);
		pointer("pointermove", document.body, { buttons: 0 });
		await vi.advanceTimersByTimeAsync(100);
		expect(env.renderNow).not.toHaveBeenCalled();
	});

	it("a release timer already queued does not render on the closed view", async () => {
		await pressAndRequest();
		pointer("pointerup", row); // queues the render for the next tick
		await env.ex.onClose();
		await vi.advanceTimersByTimeAsync(100);
		expect(env.renderNow).not.toHaveBeenCalled();
	});
});

/** G16 (PR-9): a render requested while a touch hold on a chevron slot is under way. Real `onOpen` listeners, the
 * real `wireHierarchyChevron` on the stub rows' chevrons, fake timers. */
describe("G16 — a render requested mid-hold waits for the release", () => {
	let opener: ReturnType<typeof vi.fn>;
	let disposers: Array<() => void>;
	let draws = 0;

	/** The bucket stub draws rows whose chevron slot is wired exactly as a unit row's is. */
	function drawWiredRows(): void {
		env.ex.renderNodeList = async (_nodes, container) => {
			const r = container.createDiv({ cls: "atlas-row atlas-row-unit" });
			r.dataset.selectKey = "row-0";
			r.createSpan({ text: `draw ${++draws}` }); // a different row each time, so the render is not skipped as unchanged
			const chevron = r.createDiv({ cls: "atlas-chevron" });
			disposers.push(wireHierarchyChevron({ chevron, row: r, shows: false, isModule: false, openPopup: (a) => opener(a), openModuleContents: vi.fn() }));
		};
	}
	const chevron = (): HTMLElement => bucketRows()[0].querySelector<HTMLElement>(".atlas-chevron")!;

	beforeEach(async () => {
		opener = vi.fn();
		disposers = [];
		drawWiredRows();
		await env.ex.render();
		env.renderNow.mockClear();
	});

	it("the popup opens once at 500 ms, the render stays held, and the release runs the one render", async () => {
		const held = chevron();
		pointer("pointerdown", held, { buttons: 1, pointerType: "touch" });
		env.ex.refresh();
		await vi.advanceTimersByTimeAsync(LONG_PRESS_MS - 1);
		expect(opener).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(opener).toHaveBeenCalledTimes(1);
		expect(opener).toHaveBeenCalledWith(held);
		expect(env.renderNow).not.toHaveBeenCalled(); // the chevron is still under the finger
		expect(chevron()).toBe(held);

		pointer("pointerup", held, { pointerType: "touch" });
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1);
		expect(opener).toHaveBeenCalledTimes(1);
		expect(chevron()).not.toBe(held); // replaced only after the release
	});

	it("a scroll that cancels the touch releases the held render and opens nothing", async () => {
		pointer("pointerdown", chevron(), { buttons: 1, pointerType: "touch" });
		env.ex.refresh();
		await vi.advanceTimersByTimeAsync(200);
		expect(env.renderNow).not.toHaveBeenCalled();
		pointer("pointercancel", chevron(), { pointerType: "touch" });
		await flush(env);
		expect(env.renderNow).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(2000);
		expect(opener).not.toHaveBeenCalled();
	});

	it("a render that replaced the row disposes its hold: no timer survives on the detached chevron", async () => {
		const old = chevron();
		pointer("pointerdown", old, { buttons: 1, pointerType: "touch" });
		pointer("pointerup", old, { pointerType: "touch" }); // a tap: the hold is cancelled, the render requested next goes through
		env.ex.refresh();
		await flush(env);
		expect(chevron()).not.toBe(old);
		// The old slot is off the page and was swept: pressing it now starts nothing.
		const before = vi.getTimerCount();
		pointer("pointerdown", old, { buttons: 1, pointerType: "touch" });
		expect(vi.getTimerCount()).toBe(before);
	});

	it("closing the view mid-hold clears the pending hold, so no popup opens on a closed view", async () => {
		pointer("pointerdown", chevron(), { buttons: 1, pointerType: "touch" });
		await vi.advanceTimersByTimeAsync(200);
		await env.ex.onClose();
		await vi.advanceTimersByTimeAsync(2000);
		expect(opener).not.toHaveBeenCalled();
	});
});
