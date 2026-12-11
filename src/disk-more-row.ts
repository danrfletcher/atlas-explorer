import { moreRowLabel } from "./row-cap";

/**
 * The "N more. Show 500 more" row that closes a capped Disk folder listing (PR-8, G17/F11). A plain row and nothing
 * else: no `ViewNode`, no status dot, no chevron, no icon, no `data-select-key` (so `bucketVisibleOrder` never lists
 * it), `draggable="false"` and a `dragstart` that does nothing, and a right-click that neither opens an Atlas menu nor
 * reaches a row or background menu behind it. It is never stored. A drop onto it is refused by the Disk drop refusal
 * wired on the list's container, the same as a drop onto any Disk row.
 *
 * `onReveal` is the only thing it does. Whoever draws the row builds the new limit from the limit THIS row was drawn
 * with, so a double click on one drawn row asks for the same limit twice and reveals one step.
 */
export function renderDiskMoreRow(container: HTMLElement, depth: number, more: number, onReveal: () => void): HTMLElement {
	const row = container.createDiv({ cls: "atlas-row atlas-row-disk-more" });
	row.style.paddingLeft = `${depth * 16}px`;
	row.setAttr("draggable", "false");
	row.setAttr("role", "button");
	row.setAttr("tabindex", "0");
	row.dataset.diskMore = String(more);
	row.createSpan({ cls: "atlas-row-text atlas-disk-more-text", text: moreRowLabel(more) });
	row.addEventListener("dragstart", (evt) => {
		evt.preventDefault();
		evt.stopPropagation();
	});
	row.addEventListener("contextmenu", (evt) => {
		evt.preventDefault();
		evt.stopPropagation();
	});
	row.addEventListener("click", (evt) => {
		evt.stopPropagation();
		onReveal();
	});
	row.addEventListener("keydown", (evt) => {
		if (evt.key !== "Enter" && evt.key !== " ") return;
		evt.preventDefault();
		evt.stopPropagation();
		onReveal();
	});
	return row;
}
