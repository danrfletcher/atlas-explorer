import type { Menu, MenuItem } from "obsidian";

/** The text on a disabled source-menu item while Tephra is offline (G13/E1). */
export const TEPHRA_OFFLINE_TOOLTIP = "Tephra offline";

/** Atlas-28 (G6): the text on a disabled "Add file from <source>…" of a source whose folder is gone. */
export const SOURCE_MISSING_TOOLTIP = "Source folder is missing";

/**
 * PR-11: hover/focus text for a menu item, as an Atlas-owned element rather than `aria-label`, `setTooltip` or
 * Obsidian's own popover: Obsidian owns those and closes its tooltip when a menu opens. The element carries the
 * `atlas-tephra-tooltip` class (fixed position, above everything), sits in `document.body`, shows on pointer enter
 * and focus, and goes on leave, blur, when the menu hides, and when the item leaves the DOM.
 *
 * Obsidian doesn't type `MenuItem.dom`; it is there at runtime, and a missing one just means no tooltip.
 */
export function attachMenuItemTooltip(menu: Menu, item: MenuItem, text: string): void {
	const dom = (item as unknown as { dom?: HTMLElement }).dom;
	if (!dom) return;
	const hide = attachElementTooltip(dom, text, "right");
	(menu as unknown as { onHide?: (callback: () => void) => void }).onHide?.(hide);
}

/**
 * Atlas-28 (G6): the same Atlas-owned hover/focus element for any DOM element (a source row's hover "+"). `side`
 * is where the text sits: `right` of the element (a menu item), or `below` it, its right edge lined up with the
 * element's (a control at a narrow sidebar's right edge, where text to its right would run off screen). Returns
 * the function that removes it, which also runs on pointer leave, blur and when the element leaves the DOM.
 */
export function attachElementTooltip(dom: HTMLElement, text: string, side: "right" | "below" = "below"): () => void {
	let tip: HTMLElement | null = null;
	// A re-render removes the element under a resting pointer, and no `mouseleave` follows a removed node. While
	// the tip is up, watch the document and take it down the moment the element is no longer connected.
	let watcher: MutationObserver | null = null;
	const hide = (): void => {
		watcher?.disconnect();
		watcher = null;
		tip?.remove();
		tip = null;
	};
	const show = (): void => {
		if (!dom.isConnected) return hide();
		if (!tip) {
			tip = document.createElement("div");
			tip.className = "atlas-tephra-tooltip";
			tip.setAttribute("role", "tooltip");
			document.body.appendChild(tip);
		}
		if (!watcher && typeof MutationObserver !== "undefined") {
			watcher = new MutationObserver(() => {
				if (!dom.isConnected) hide();
			});
			watcher.observe(document.body, { childList: true, subtree: true });
		}
		tip.textContent = text;
		const rect = dom.getBoundingClientRect();
		if (side === "right") {
			tip.style.left = `${Math.max(0, Math.round(rect.right + 6))}px`;
			tip.style.top = `${Math.max(0, Math.round(rect.top))}px`;
		} else {
			tip.style.right = `${Math.max(0, Math.round(window.innerWidth - rect.right))}px`;
			tip.style.top = `${Math.max(0, Math.round(rect.bottom + 4))}px`;
		}
	};
	dom.addEventListener("mouseenter", show);
	dom.addEventListener("focus", show);
	dom.addEventListener("mouseleave", hide);
	dom.addEventListener("blur", hide);
	dom.addEventListener("click", hide); // a click redraws or leaves the row; no `mouseleave` follows a removed node
	return hide;
}
