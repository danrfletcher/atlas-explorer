import { setIcon } from "obsidian";
import { isHierarchyPopupOpenFor } from "./hierarchy-popup";
import { attachLongPress } from "./long-press";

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
 * Under `pointerType === "touch"` or `(hover: none)` no hover chevron is drawn and neither click is taken, so a
 * touch tap on the slot goes on to the row as it did before. A touch or pen press-and-hold on the slot (G16, PR-9)
 * opens the same popup through the same `openPopup(chevron)` call the right-click makes, whether or not the
 * chevron is drawn, so the slot is a hit target even on a row with no hierarchy. The hold swallows the click on
 * its release (a row is never folded by it) and the `contextmenu` the OS raises for the same long press; a
 * `contextmenu` that arrives before the hold completes cancels the hold and is the right-click route's. Either
 * order ends with one popup. A mouse hold does nothing extra.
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

/** The modifier class on a wired slot that has a popup: no iOS callout or selection loupe during the hold, and a
 * hit area even while the slot is empty. Scoped to this class, never to the shared `.atlas-chevron` rule. */
export const HOLD_CHEVRON_CLASS = "atlas-chevron-hold";

function hoverIsAvailable(win: Window): boolean {
	return !(typeof win.matchMedia === "function" && win.matchMedia("(hover: none)").matches);
}

/** Every wired slot's disposer, so a render that replaces the rows, or the view closing, can tear the holds down. */
const liveHolds = new Map<HTMLElement, () => void>();

/** Disposes the holds of slots that are no longer in the document (their row was re-rendered away, or their staging
 * pane thrown away). Called when a render finishes. A render still building has its rows in an attached, hidden
 * staging pane, so those slots are connected and are left alone. */
export function disposeDetachedChevronHolds(): void {
	for (const [chevron, dispose] of [...liveHolds]) if (!chevron.isConnected) dispose();
}

/** Disposes every hold whose slot sits inside `root` (the view closing), pending timers included, and ends the
 * compat-mousedown guard. */
export function disposeChevronHoldsIn(root: HTMLElement): void {
	for (const [chevron, dispose] of [...liveHolds]) if (root.contains(chevron)) dispose();
	compatGuardOff?.();
}

/** How long after the hold's release the compat `mousedown` guard stays up. The browser sends the compat mouse
 * events straight after the release; this only has to outlast that. */
export const COMPAT_MOUSEDOWN_GRACE_MS = 1000;

let compatGuardOff: (() => void) | null = null;

/**
 * Some browsers send a compat `mousedown` for a touch when it is released, and the popup closes on a `mousedown`
 * outside it, so that one would shut the popup the hold just opened (T1: it did in about a third of holds in the
 * Obsidian container). The hold's release can be many seconds after the popup opens, and the compat events can
 * come with or without a `pointerdown` of mouse type before them, and can land on a slot that a render has
 * since replaced. So the guard is not tied to one slot or to the pointer events: from the moment the hold fires
 * until `COMPAT_MOUSEDOWN_GRACE_MS` after the pointer is released or cancelled, a `mousedown` on any chevron slot
 * is kept from the popup's own capture listener (this one is registered first, so it sees the event first). A new
 * touch or pen press ends it at once, so the next real press closes the popup as ever, as does a view closing.
 * Mouse-type pointers do not end it: the compat ones are indistinguishable from a real mouse's. Only a `mousedown`
 * on a chevron slot is kept back, so every other press reaches the app as ever. */
function armCompatMouseGuard(doc: Document): void {
	compatGuardOff?.();
	let timer: number | null = null;
	const win = doc.defaultView ?? window;
	const onMouseDown = (evt: MouseEvent): void => {
		if (!(evt.target instanceof Element) || !evt.target.closest(".atlas-chevron")) return;
		evt.stopImmediatePropagation();
	};
	const onPointerDown = (evt: Event): void => {
		const type = (evt as PointerEvent).pointerType;
		if (type === "touch" || type === "pen") off();
	};
	const onRelease = (): void => {
		if (timer !== null) win.clearTimeout(timer);
		timer = win.setTimeout(off, COMPAT_MOUSEDOWN_GRACE_MS);
	};
	const off = (): void => {
		if (timer !== null) win.clearTimeout(timer);
		doc.removeEventListener("mousedown", onMouseDown, true);
		doc.removeEventListener("pointerdown", onPointerDown, true);
		doc.removeEventListener("pointerup", onRelease, true);
		doc.removeEventListener("pointercancel", onRelease, true);
		if (compatGuardOff === off) compatGuardOff = null;
	};
	doc.addEventListener("mousedown", onMouseDown, true);
	doc.addEventListener("pointerdown", onPointerDown, true);
	doc.addEventListener("pointerup", onRelease, true);
	doc.addEventListener("pointercancel", onRelease, true);
	compatGuardOff = off;
}

/** Wires the slot and returns the disposer that removes the hold's listeners and its pending timer (it is also
 * registered, so `disposeDetachedChevronHolds` and `disposeChevronHoldsIn` reach it). The compat-mousedown guard a
 * fired hold arms is not the slot's and outlives the disposer (see `armCompatMouseGuard`). The row's
 * own listeners go with the row when it is re-rendered; the disposer is for the hold's. */
export function wireHierarchyChevron(o: HierarchyChevronOptions): () => void {
	const { chevron, row } = o;
	const win = row.ownerDocument.defaultView ?? window;
	/** What the last pointer to touch the slot was: a touch must not be taken as a click or a hover. */
	let lastPointerType = "mouse";
	const touchLike = (): boolean => lastPointerType === "touch" || !hoverIsAvailable(win);
	const track = (evt: Event): void => {
		lastPointerType = (evt as PointerEvent).pointerType || "mouse";
	};
	chevron.addEventListener("pointerdown", track);

	// A right-click, or the OS menu a touch raises before the hold completes: both are the right-click route. (The
	// one a completed hold raises never gets here: the hold's capture listener swallows it.)
	chevron.addEventListener("contextmenu", (evt) => {
		if (!o.openPopup) return;
		evt.preventDefault();
		evt.stopPropagation();
		o.openPopup(chevron);
	});

	const disposeHold = o.openPopup ? wireHold(chevron, o.openPopup) : () => {};
	if (o.shows) return disposeHold;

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
	return disposeHold;
}

/** The touch/pen press-and-hold on the slot. Threshold, slop, cancel rules and the click and contextmenu swallow are
 * `attachLongPress`'s (so they cannot drift from the row-body hold); this only says who may start one: a touch or pen
 * press on the slot itself, mouse never. */
function wireHold(chevron: HTMLElement, openPopup: (anchor: HTMLElement) => void): () => void {
	chevron.addClass(HOLD_CHEVRON_CLASS);
	const detach = attachLongPress(
		chevron,
		() => {
			// Holding the slot of a row whose popup is already open leaves that popup as it is.
			if (isHierarchyPopupOpenFor(chevron)) return;
			armCompatMouseGuard(chevron.ownerDocument);
			openPopup(chevron);
		},
		undefined,
		undefined,
		undefined,
		{ ignoredTargets: null, touchOnly: true }
	);
	const dispose = (): void => {
		// The compat-mousedown guard is not this slot's: a render can replace the slot between the hold and its
		// release, and the compat mousedown then lands on the new one. It ends on its own (see below).
		liveHolds.delete(chevron);
		detach();
		chevron.removeClass(HOLD_CHEVRON_CLASS);
	};
	liveHolds.set(chevron, dispose);
	return dispose;
}
