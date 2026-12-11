import { describe, expect, it } from "vitest";
import { App } from "obsidian";
import { ViewsManager } from "../../src/views";

import { childrenOf, ensureMetaHierarchy, flatChildren } from "../../src/hierarchies";
import { isSourceManagedNodeId, readOnlyDropTarget } from "../../src/read-only-drops";
import type { ViewNode } from "../../src/types";
/** PR-1 T5 (updated by PR-3 of "Hierarchies per item"): removing a Folder-source owner (via "Remove from view", the Delete key or drag-to-inbox,
 * all of which end up in `ViewsManager.unplaceNode`) used to promote its managed children up one
 * level along with any ordinary ones — exactly the same rule `deleteMetaFolder` uses for a meta
 * folder's children. A managed child has no identity without its owner (an Outside-Vault one's
 * `ref.path` isn't even a real vault path without the owner's "never open/drag/rename" guard still
 * active), so it must be dropped with the owner instead of surfacing as a broken top-level row. A
 * Since PR-3 the one removal rule decides what happens to a hand-placed item: with a sourced hierarchy shown nothing
 * lifts, so an item the user kept in the owner's Meta hierarchy goes back to the inbox (it is no longer placed)
 * instead of being promoted, and is never deleted. */
describe("PR-1 T5 — removing a Folder-source owner drops its own managed children, not just the owner", () => {
	it("Remove from view (unplaceNode) on an Outside-Vault-sourced unit drops its managed child and sends a Meta item to the inbox", () => {
		const app = new App();
		const vm = new ViewsManager(app, [], "", () => {});
		const view = vm.getViews()[0];

		// The owner is a `unit`, matching T5's own example ("an Outside-Vault-sourced unit").
		vm.placeUnit(view.id, { kind: "file", path: "Owner.md" }, null);
		const owner = vm.getNode(view.id, vm.getViews()[0].root[0].id)!;
		vm.setFolderSource(view.id, owner.id, { location: "outside", path: "", showFiles: true, showFolders: true });

		vm.placeUnit(view.id, { kind: "file", path: "ExternalNote.md" }, owner.id);
		const managedChild = childrenOf(vm.getNode(view.id, owner.id)!)[0];
		managedChild.folderSourceManaged = true;
		managedChild.folderSourceOwnerId = owner.id;

		// A hand-placed item lives in the owner's Meta hierarchy, never inside the sourced one.
		ensureMetaHierarchy(vm.getNode(view.id, owner.id)!).children.push({ id: "manual-1", type: "unit", ref: { kind: "file", path: "ManuallyNested.md" }, placedAt: 0 });

		vm.unplaceNode(view.id, owner.id);

		const root = vm.getViews()[0].root;
		expect(vm.getNode(view.id, owner.id)).toBeNull();
		expect(vm.getNode(view.id, managedChild.id)).toBeNull();
		expect(root.some((n) => n.ref?.kind === "file" && n.ref.path === "ExternalNote.md")).toBe(false);
		expect(root.some((n) => n.ref?.kind === "file" && n.ref.path === "ManuallyNested.md")).toBe(false);
		expect(vm.getNode(view.id, "manual-1")).toBeNull();
		expect(vm.isPlaced(view.id, { kind: "file", path: "ManuallyNested.md" })).toBe(false);
	});

	it("control: removing a node with only manually-placed (non-managed) children still promotes all of them, unaffected", () => {
		const app = new App();
		const vm = new ViewsManager(app, [], "", () => {});
		const view = vm.getViews()[0];

		vm.placeUnit(view.id, { kind: "file", path: "Owner.md" }, null);
		const owner = vm.getNode(view.id, vm.getViews()[0].root[0].id)!;
		vm.placeUnit(view.id, { kind: "file", path: "ChildA.md" }, owner.id);
		vm.placeUnit(view.id, { kind: "file", path: "ChildB.md" }, owner.id);

		vm.unplaceNode(view.id, owner.id);

		const root = vm.getViews()[0].root;
		expect(root.some((n) => n.ref?.kind === "file" && n.ref.path === "ChildA.md")).toBe(true);
		expect(root.some((n) => n.ref?.kind === "file" && n.ref.path === "ChildB.md")).toBe(true);
	});

	it("deleteMetaFolder on an Atlas folder that owns a Folder source drops its managed child and sends a Meta item to the inbox the same way", () => {
		const app = new App();
		const vm = new ViewsManager(app, [], "", () => {});
		const view = vm.getViews()[0];

		const owner = vm.addMetaFolder(view.id, null, "Outside Source")!;
		vm.setFolderSource(view.id, owner.id, { location: "outside", path: "", showFiles: true, showFolders: true });

		vm.placeUnit(view.id, { kind: "file", path: "ExternalNote.md" }, owner.id);
		const managedChild = childrenOf(vm.getNode(view.id, owner.id)!)[0];
		managedChild.folderSourceManaged = true;
		managedChild.folderSourceOwnerId = owner.id;

		// A hand-placed item lives in the owner's Meta hierarchy, never inside the sourced one.
		ensureMetaHierarchy(vm.getNode(view.id, owner.id)!).children.push({ id: "manual-1", type: "unit", ref: { kind: "file", path: "ManuallyNested.md" }, placedAt: 0 });

		vm.deleteMetaFolder(view.id, owner.id);

		const root = vm.getViews()[0].root;
		expect(vm.getNode(view.id, owner.id)).toBeNull();
		expect(vm.getNode(view.id, managedChild.id)).toBeNull();
		expect(root.some((n) => n.ref?.kind === "file" && n.ref.path === "ManuallyNested.md")).toBe(false);
		expect(vm.getNode(view.id, "manual-1")).toBeNull();
		expect(vm.isPlaced(view.id, { kind: "file", path: "ManuallyNested.md" })).toBe(false);
	});
});


/** PR-11 (G4, G9; F4): a Folder hierarchy has no Detach. Deleting it, or removing the row that owns it, deletes the
 * rows it manages, and nothing is left managed by a source that is gone. A row that was already dragged out of the
 * source and carries the user's own children is a plain Meta row (the migration turned it into one) and is never
 * touched; a managed row itself cannot be dragged out, so nothing about it ever moves. Real `ViewsManager`, a real
 * Folder hierarchy made by `createSourcedHierarchy` and filled by `refreshFolderSource`, over the in-memory vault. */
describe("PR-11: deleting a Folder hierarchy or its owner deletes the managed rows and leaves plain Meta rows alone", () => {
	function setup() {
		const app = new App();
		app.vault.seedFolder("Projects");
		for (const name of ["Alpha.md", "Beta.md", "Gamma.md"]) app.vault.seedFile(`Projects/${name}`);
		app.vault.seedFile("Owner.md");
		app.vault.seedFile("Mine.md");
		app.vault.seedFile("Mine child.md");
		app.vault.seedFile("Beside.md");
		const vm = new ViewsManager(app, [], "", () => {});
		const view = vm.getViews()[0];
		const owner = vm.placeUnit(view.id, { kind: "file", path: "Owner.md" }, null)!;
		// A row the user dragged out of the source earlier, with a child of their own: plain Meta, not managed.
		const draggedOut = vm.placeUnit(view.id, { kind: "file", path: "Projects/Gamma.md" }, null)!;
		const draggedOutChild = vm.placeUnit(view.id, { kind: "file", path: "Mine child.md" }, draggedOut.id)!;
		const made = vm.createSourcedHierarchy(view.id, owner.id, { id: "h-folder", name: "Projects", type: "folder", children: [], folderSource: { type: "folder", location: "inside", path: "Projects", showFiles: true, showFolders: false, mode: "merge" } });
		expect(made.ok).toBe(true);
		vm.refreshFolderSource(view.id, owner.id);
		// A hand-placed item in the owner's own Meta hierarchy, beside the sourced one.
		vm.createHierarchy(view.id, owner.id, "Plain", "meta");
		const plainId = vm.getHierarchyEntries(view.id, owner.id).find((e) => e.name === "Plain")!.id;
		vm.switchHierarchy(view.id, owner.id, plainId);
		const beside = vm.placeUnit(view.id, { kind: "file", path: "Beside.md" }, owner.id)!;
		vm.switchHierarchy(view.id, owner.id, "h-folder");
		const managed = (): ViewNode[] => flatChildren(vm.getNode(view.id, owner.id)!).filter((n) => n.folderSourceManaged);
		const everyNode = (): ViewNode[] => {
			const out: ViewNode[] = [];
			const walk = (nodes: ViewNode[]): void => nodes.forEach((n) => {
				out.push(n);
				for (const list of [childrenOf(n), ...(n.hierarchies ?? []).map((h) => h.children)]) walk(list);
			});
			walk(vm.getViews()[0].root);
			return out;
		};
		return { app, vm, view, owner, draggedOut, draggedOutChild, beside, managed, everyNode, files: () => app.vault.getFiles().map((f) => f.path).sort() };
	}

	it("the managed rows are the owner's source rows and cannot be dragged out; the dragged-out row is free to move", () => {
		const t = setup();
		const rows = t.managed();
		expect(rows.map((n) => n.ref?.path).sort()).toEqual(["Projects/Alpha.md", "Projects/Beta.md", "Projects/Gamma.md"]);
		for (const row of rows) {
			expect(isSourceManagedNodeId(t.vm, t.view.id, row.id)).toBe(true);
			expect(readOnlyDropTarget(t.vm, t.view.id, row.id, "after")).not.toBeNull(); // no drop beside it either
		}
		expect(isSourceManagedNodeId(t.vm, t.view.id, t.draggedOut.id)).toBe(false);
		expect(readOnlyDropTarget(t.vm, t.view.id, t.draggedOut.id, "after")).toBeNull();
	});

	it("Delete on the Folder hierarchy deletes every managed row, keeps the plain Meta row with its child, and leaves nothing managed", () => {
		const t = setup();
		const managedIds = t.managed().map((n) => n.id);
		const before = t.files();

		const result = t.vm.deleteHierarchy(t.view.id, t.owner.id, "h-folder");

		expect(result?.removedNodeIds.sort()).toEqual([...managedIds].sort());
		for (const id of managedIds) expect(t.vm.getNode(t.view.id, id)).toBeNull();
		// No managed row surfaced anywhere (nothing was lifted to the root), and none is marked as managed any more.
		expect(t.vm.getViews()[0].root.map((n) => n.id)).toEqual([t.owner.id, t.draggedOut.id]);
		expect(t.everyNode().filter((n) => n.folderSourceManaged || n.folderSourceOwnerId)).toEqual([]);
		// The row dragged out earlier is plain Meta: still there, same place, own child intact, untouched.
		const draggedOut = t.vm.getNode(t.view.id, t.draggedOut.id)!;
		expect(draggedOut.ref?.path).toBe("Projects/Gamma.md");
		expect(childrenOf(draggedOut).map((n) => n.id)).toEqual([t.draggedOutChild.id]);
		expect(isSourceManagedNodeId(t.vm, t.view.id, draggedOut.id)).toBe(false);
		// The owner's own Meta hierarchy and its item are not part of the source.
		expect(t.vm.getNode(t.view.id, t.beside.id)).toBeTruthy();
		expect(t.vm.isPlaced(t.view.id, { kind: "file", path: "Beside.md" })).toBe(true);
		expect(t.vm.getNode(t.view.id, t.owner.id)?.hierarchies?.map((h) => h.type)).toEqual(["meta"]);
		expect(t.files()).toEqual(before);
	});

	it("a refresh after the Delete brings no managed row back", () => {
		const t = setup();
		t.vm.deleteHierarchy(t.view.id, t.owner.id, "h-folder");
		expect(t.vm.refreshFolderSource(t.view.id, t.owner.id)).toBe(false);
		expect(t.managed()).toEqual([]);
		expect(t.everyNode().filter((n) => n.folderSourceManaged)).toEqual([]);
	});

	it("Remove from view on the owner drops its managed rows with it, keeps the plain Meta row, and sends the Meta item to the inbox", () => {
		const t = setup();
		const managedIds = t.managed().map((n) => n.id);

		t.vm.unplaceNode(t.view.id, t.owner.id);

		expect(t.vm.getNode(t.view.id, t.owner.id)).toBeNull();
		for (const id of managedIds) expect(t.vm.getNode(t.view.id, id)).toBeNull();
		expect(t.vm.getViews()[0].root.map((n) => n.id)).toEqual([t.draggedOut.id]);
		expect(childrenOf(t.vm.getNode(t.view.id, t.draggedOut.id)!).map((n) => n.id)).toEqual([t.draggedOutChild.id]);
		expect(t.vm.isPlaced(t.view.id, { kind: "file", path: "Beside.md" })).toBe(false);
		expect(t.everyNode().filter((n) => n.folderSourceManaged || n.folderSourceOwnerId)).toEqual([]);
	});
});
