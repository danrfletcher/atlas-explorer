import { setIcon } from "obsidian";

/**
 * How a bucket row's chevron reaches the hierarchy popup (PR-2 of "Hierarchies per item").
 *
 * Two kinds of row, by what the row shows:
 *  - A row that SHOWS a hierarchy keeps its normal chevron, and left-click folds it (that handler is the fold
 *    code's, not this file's). Right-click on the chevron opens the popup.
 *  - A row with NO hierarchy gets a hover-only chevron slot. The slot is there on every such row (it keeps the
 *    icons aligned, as it did before) but draws nothing until the pointer is over the row. Right-click on it opens
 *    the popup, and so does left-click, except on a module, where left-click opens "View module contents" (a module
 *    with no Meta shows no hierarchy and must look and behave as it does today). Nothing is stored by opening it.
 *
 * Desktop only: under `pointerType === "touch"` or `(hover: none)` no hover chevron is drawn and neither click
 * is taken, so a touch tap or hold on the slot goes on to the row as it did before. Opening the popup on touch
 * (press-and-hold) is a later PR's.
 *
 * The right-click is taken here and goes no further, so the row's own menu does not open under the popup and
 * gets no new entry: the popup is reached from the chevron only.
 */
export interface HierarchyChevronOptions {
	chevron: HTMLElement;
	row: HTMLElement;
	/** The row shows a hierarchy (so its chevron is the fold chevron). */
	shows: boolean;
	/** A module (a real folder row): its left-click on an empty slot opens Module contents, not the popup. */
	isModule: boolean;
	/** Opens the popup under `anchor`. Absent on a row that has no popup of its own (a Disk row, which is a mirror):
	 * its right-click then goes on to the row's menu, and its left-click opens Module contents on a module only. */
	openPopup?: (anchor: HTMLElement) => void;
	/** Opens "View module contents". Only called when `isModule` and the row shows no hierarchy. */
	openModuleContents: () => void;
}

/** The class the hover chevron carries while it is drawn. */
export const HOVER_CHEVRON_CLASS = "atlas-chevron-hover";

function hoverIsAvailable(win: Window): boolean {
	return !(typeof win.matchMedia === "function" && win.matchMedia("(hover: none)").matches);
}

export function wireHierarchyChevron(o: HierarchyChevronOptions): void {
	const { chevron, row } = o;
	const win = row.ownerDocument.defaultView ?? window;
	/** What the last pointer to touch the slot was: a touch must not be taken as a click or a hover. */
	let lastPointerType = "mouse";
	const touchLike = (): boolean => lastPointerType === "touch" || !hoverIsAvailable(win);
	const track = (evt: Event): void => {
		lastPointerType = (evt as PointerEvent).pointerType || "mouse";
	};
	chevron.addEventListener("pointerdown", track);

	chevron.addEventListener("contextmenu", (evt) => {
		if (!o.openPopup || touchLike()) return;
		evt.preventDefault();
		evt.stopPropagation();
		o.openPopup(chevron);
	});

	if (o.shows) return;

	row.addEventListener("pointerenter", (evt) => {
		track(evt);
		if (touchLike()) return;
		chevron.addClass(HOVER_CHEVRON_CLASS);
		setIcon(chevron, "chevron-right");
	});
	row.addEventListener("pointerleave", () => {
		chevron.removeClass(HOVER_CHEVRON_CLASS);
		chevron.empty();
	});
	chevron.addEventListener("click", (evt) => {
		if (touchLike()) return;
		evt.stopPropagation();
		if (o.isModule) o.openModuleContents();
		else o.openPopup?.(chevron);
	});
}
