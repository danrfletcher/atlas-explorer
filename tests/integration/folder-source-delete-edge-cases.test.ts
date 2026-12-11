import { describe, expect, it, vi } from "vitest";
import type { App, TFile } from "obsidian";
import { App as MockApp } from "../mocks/obsidian";
import { ViewsManager } from "../../src/views";
import { FolderSourceConfig } from "../../src/types";
import { YamlFilterRule } from "../../src/folder-filter";

import { childrenOf, sourceFieldsOf } from "../../src/hierarchies";
/** PR-1.F2 integration, E4: a note deleted while it is hidden or "filtered out" follows the mode's
 * existing delete rule, unchanged by the filter. Merge keeps a "not found, last seen" placeholder,
 * append keeps the row as a placeholder, and overwrite removes it. The file is really removed from the
 * vault, and the plugin's delete handler (`onVaultDelete`) runs on it, as it does in Obsidian. */

type CacheEntry = { frontmatter?: Record<string, unknown> } | null;
type Mode = FolderSourceConfig["mode"];
type Cause = "hidden-at-save" | "live-drop-out";

const RULES: YamlFilterRule[] = [{ key: "status", value: "active" }];

function source(mode: Mode, rules?: YamlFilterRule[]): FolderSourceConfig {
	return {
		type: "folder",
		location: "inside",
		path: "Jobs",
		showFiles: true,
		showFolders: false,
		mode,
		...(rules ? { filters: { files: { yaml: { rules } } } } : {}),
	};
}

async function setup(mode: Mode, cause: Cause) {
	const app = new MockApp();
	app.vault.seedFolder("Jobs");
	const cache = new Map<string, CacheEntry>([
		["Jobs/acme.md", { frontmatter: { status: "active" } }],
		["Jobs/beta.md", { frontmatter: { status: "done" } }],
	]);
	for (const path of cache.keys()) app.vault.seedFile(path);
	app.metadataCache.getFileCache = ((file: TFile) => cache.get(file.path) ?? null) as unknown as typeof app.metadataCache.getFileCache;

	const vm = new ViewsManager(app as unknown as App, [], "", () => {});
	const viewId = vm.getViews()[0].id;
	const folder = vm.addMetaFolder(viewId, null, "Job search")!;
	vm.setFolderSource(viewId, folder.id, source(mode));
	vm.refreshFolderSource(viewId, folder.id);
	vm.onMetadataResolved();

	// The subject is beta (not matching) for a hidden-at-save row, and acme for a live drop-out.
	const subjectPath = cause === "hidden-at-save" ? "Jobs/beta.md" : "Jobs/acme.md";
	vm.setFolderSource(viewId, folder.id, source(mode, RULES));
	vm.onMetadataResolved();
	if (cause === "live-drop-out") {
		cache.set("Jobs/acme.md", { frontmatter: { status: "done" } });
		vm.onMetadataResolved();
	}

	const subject = () => childrenOf(vm.getNode(viewId, folder.id)).find((c) => c.ref?.path === subjectPath);
	return { app, vm, viewId, folderId: folder.id, subjectPath, subject, cache };
}

/** Removes the subject's file from the vault, then runs the plugin's delete handler on it. */
async function deleteSubject(f: Awaited<ReturnType<typeof setup>>): Promise<void> {
	const file = f.app.vault.getAbstractFileByPath(f.subjectPath)!;
	await f.app.vault.delete(file);
	f.vm.onVaultDelete(f.subjectPath);
}

function placeholderFor(f: Awaited<ReturnType<typeof setup>>, label: string) {
	const folder = f.vm.getNode(f.viewId, f.folderId)!;
	return Object.values(sourceFieldsOf(folder).apiItemState ?? {}).find((item) => item.label === label);
}

describe("E4: deleting a hidden or filtered-out note follows the existing mode delete rule", () => {
	for (const cause of ["hidden-at-save", "live-drop-out"] as Cause[]) {
		const label = cause === "hidden-at-save" ? "beta" : "acme";

		it(`merge × ${cause}: the row becomes a "not found, last seen" placeholder`, async () => {
			const f = await setup("merge", cause);
			await deleteSubject(f);
			expect(f.subject()).toBeUndefined();
			const placeholder = placeholderFor(f, label);
			expect(placeholder?.notFound).toBe(true);
			expect(placeholder?.lastSeenAt).toEqual(expect.any(String));
		});

		it(`append × ${cause}: the row is kept as a placeholder`, async () => {
			const f = await setup("append", cause);
			expect(f.subject()).toBeDefined();
			await deleteSubject(f);
			expect(f.subject()).toBeUndefined();
			const placeholder = placeholderFor(f, label);
			expect(placeholder).toBeDefined();
			expect(placeholder?.notFound).toBeUndefined();
			// The placeholder's noteRef is cleared in the same call by the existing clear-noteRef mechanism.
			expect(placeholder?.noteRef).toBeUndefined();
		});

		it(`overwrite × ${cause}: the row is removed outright`, async () => {
			const f = await setup("overwrite", cause);
			await deleteSubject(f);
			expect(f.subject()).toBeUndefined();
			expect(placeholderFor(f, label)).toBeUndefined();
		});
	}

	it("F4: the delete writes no removedRefs in any mode, and the filter changes none of it", async () => {
		for (const mode of ["merge", "append", "overwrite"] as Mode[]) {
			const f = await setup(mode, "live-drop-out");
			await deleteSubject(f);
			const folder = f.vm.getNode(f.viewId, f.folderId)!;
			expect(sourceFieldsOf(folder).folderSource?.removedRefs ?? []).toEqual([]);
		}
	});

	it("a deleted note is not revived by a later refresh, because the file is gone from the vault", async () => {
		const f = await setup("merge", "hidden-at-save");
		await deleteSubject(f);
		f.vm.refreshFolderSource(f.viewId, f.folderId);
		expect(f.subject()).toBeUndefined();
	});
});


/** PR-11 (G4, E13): the Fill-mode rule above governs a vanished file while the hierarchy exists. Deleting the Folder
 * hierarchy itself has one rule for every mode and for hidden or filtered-out rows: the rows, the 'not found'
 * placeholders and their state all go, nothing is kept as a plain row, and a vault delete (or a refresh) arriving
 * afterwards finds no source, resurrects nothing, and saves nothing. */
describe("PR-11: deleting the Folder hierarchy drops its placeholders and hidden rows, whatever the mode", () => {
	const folderHierarchyId = (f: Awaited<ReturnType<typeof setup>>) => f.vm.getHierarchyEntries(f.viewId, f.folderId).find((e) => e.type === "folder")!.id;
	const everythingStored = (f: Awaited<ReturnType<typeof setup>>) => JSON.stringify(f.vm.getViews());

	for (const mode of ["merge", "append", "overwrite"] as Mode[]) {
		for (const cause of ["hidden-at-save", "live-drop-out"] as Cause[]) {
			it(`${mode} × ${cause}: after the file is deleted, deleting the hierarchy leaves no row, placeholder or state behind`, async () => {
				const f = await setup(mode, cause);
				await deleteSubject(f);
				const files = f.app.vault.getFiles().map((file) => file.path).sort();

				const result = f.vm.deleteHierarchy(f.viewId, f.folderId, folderHierarchyId(f));

				expect(result).not.toBeNull();
				expect(f.vm.getNode(f.viewId, f.folderId)).toBeTruthy(); // the row stays; only the hierarchy goes
				expect(f.subject()).toBeUndefined();
				expect(placeholderFor(f, cause === "hidden-at-save" ? "beta" : "acme")).toBeUndefined();
				const stored = everythingStored(f);
				for (const word of ["acme", "beta", "apiItemState", "folderSourceManaged", "folderSourceHiddenAtSave", "removedRefs"]) expect(stored, word).not.toContain(word);
				// The remaining vault file is still there: deleting a hierarchy never deletes a note.
				expect(f.app.vault.getFiles().map((file) => file.path).sort()).toEqual(files);
			});
		}
	}

	it("a vault delete and a refresh after the hierarchy is gone resurrect nothing, throw nothing and save nothing", async () => {
		const f = await setup("merge", "live-drop-out");
		f.vm.deleteHierarchy(f.viewId, f.folderId, folderHierarchyId(f));
		const repaints = vi.fn();
		f.vm.onChange(repaints);

		await deleteSubject(f); // acme.md is removed from the vault afterwards, as a live watch event would
		expect(f.vm.refreshFolderSource(f.viewId, f.folderId)).toBe(false);
		f.vm.onMetadataResolved();

		expect(repaints).not.toHaveBeenCalled();
		expect(everythingStored(f)).not.toContain("acme");
		expect(f.vm.getNode(f.viewId, f.folderId)?.hierarchies).toBeUndefined();
	});

	it("deleting the hierarchy saves once", async () => {
		const f = await setup("merge", "hidden-at-save");
		const repaints = vi.fn();
		f.vm.onChange(repaints);
		f.vm.deleteHierarchy(f.viewId, f.folderId, folderHierarchyId(f));
		expect(repaints).toHaveBeenCalledTimes(1);
	});
});
