import { Notice } from "obsidian";
import { childrenOf, readOnlyDropNoticeText, readOnlyListHolding, readOnlyShownHierarchy, type ReadOnlyHierarchy } from "./hierarchies";
import { DropZone } from "./drop-zones";
import { ViewNode } from "./types";
import type { ViewsManager } from "./views";

// PR-6 of "Hierarchies per item" (G9/E9): Disk and a data-source hierarchy are read-only. These are module-level
// functions, not explorer methods, so a row renderer that wires one needs nothing beyond the element and its hooks.

/** What a refused drop says, shown once and nothing else: nothing is moved, placed, saved or rendered. */
export function refuseReadOnlyDrop(hierarchy: ReadOnlyHierarchy): void {
	new Notice(readOnlyDropNoticeText(hierarchy));
}

function findInTree(nodes: ViewNode[], id: string, parent: ViewNode | null): { node: ViewNode; parent: ViewNode | null } | null {
	for (const node of nodes) {
		if (node.id === id) return { node, parent };
		const found = findInTree(childrenOf(node), id, node);
		if (found) return found;
	}
	return null;
}

/** The read-only hierarchy a drop at node `nodeId` / `zone` of `viewId` would land in, or `null` when it would land
 * in a Meta list (or nowhere). A nest drop lands in the hierarchy the target row SHOWS, so a row showing its own
 * Meta still takes it even when it is itself a row of a sourced hierarchy, and a row showing Disk or a source does
 * not. An edge drop lands in the child list that holds the target, so it is refused beside a row of a sourced
 * hierarchy. A row is searched through every stored child list (as `findNodeAnywhere` does), shown or not. */
export function readOnlyDropTarget(vm: ViewsManager, viewId: string, nodeId: string, zone: DropZone): ReadOnlyHierarchy | null {
	const view = vm.getView(viewId);
	if (!view) return null;
	const found = findInTree(view.root, nodeId, null);
	if (!found) return null;
	if (zone === "nest") return readOnlyShownHierarchy(found.node);
	return found.parent ? readOnlyListHolding(found.parent, found.node) : null;
}

/** True for a node, looked up by id, that a Folder source manages (Inside or Outside the vault). A row of a sourced
 * hierarchy never leaves it by drag. */
export function isSourceManagedNodeId(vm: ViewsManager, viewId: string, nodeId: string): boolean {
	const node = vm.getNode(viewId, nodeId);
	return !!node && node.folderSourceManaged === true && !!node.folderSourceOwnerId;
}

export interface ReadOnlyDropHooks {
	/** True while an Atlas drag is live (the explorer's `dragPayload`). */
	isDragging: () => boolean;
	/** Clears the drop line and highlights a bucket row would have drawn. */
	clearIndicators: () => void;
	/** Called when a drop lands, after the Notice: ends the drag. */
	endDrag: () => void;
}

/** A row or container drawn by a read-only hierarchy is a mirror, never a drop target. Without this a drop on it
 * bubbles to the bucket-root zone and places the dragged inbox file at the view root. `dragover` is stopped, and
 * cancelled while a drag is live so the browser delivers the `drop`; the drop is then stopped and refused with a
 * Notice naming the hierarchy. */
export function wireReadOnlyDropRefusal(el: HTMLElement, hierarchy: ReadOnlyHierarchy, hooks: ReadOnlyDropHooks): void {
	el.addEventListener("dragover", (evt) => {
		evt.stopPropagation();
		if (hooks.isDragging()) evt.preventDefault();
		hooks.clearIndicators();
	});
	el.addEventListener("drop", (evt) => {
		evt.preventDefault();
		evt.stopPropagation();
		if (!hooks.isDragging()) return;
		refuseReadOnlyDrop(hierarchy);
		hooks.endDrag();
	});
}
