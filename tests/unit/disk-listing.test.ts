import { describe, expect, it } from "vitest";
import { App, TFolder } from "obsidian";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { UnitIndex } from "../../src/unit-index";
import { listDiskEntries, listModuleEntries, orderDiskEntries } from "../../src/module-listing";
import { seedRoot } from "../helpers";

/** PR-5 (G22/E4): the one listing that feeds both Module contents and a module's Disk hierarchy. Run against the
 * real `UnitIndex` (its excluded-folder rule and its hide predicate), over an in-memory vault. The hide list's
 * effect on the inbox (a file hidden in a link-promoted module stays out of it) is not re-tested here: it is the
 * existing `isItemHiddenInAnyModule` rule, covered by `module-contents-hide-unhide.test.ts` (G2), which this PR
 * leaves unchanged. */

interface Rig {
	app: App;
	index: UnitIndex;
	disk: (modulePath: string) => string[];
	modal: (modulePath: string, leaveHiddenOut?: boolean) => string[];
}

function rig(files: string[], folders: string[], opts: { hidden?: Record<string, string[]>; excluded?: string[] } = {}): Rig {
	const app = new App();
	seedRoot(app, files, folders);
	const settings = { ...DEFAULT_SETTINGS, excludedFolders: opts.excluded ?? [] };
	const index = new UnitIndex(app, settings, [], {}, [], [], opts.hidden ?? {});
	index.rebuild();
	const folder = (path: string): TFolder => app.vault.getAbstractFileByPath(path) as TFolder;
	return {
		app,
		index,
		disk: (modulePath) =>
			listDiskEntries(app.vault, modulePath, {
				isHidden: (p) => index.isItemHiddenInAnyModule(p),
				isExcluded: (p) => index.isExcludedPath(p),
			}).map((e) => e.path),
		modal: (modulePath, leaveHiddenOut = true) =>
			listModuleEntries(folder(modulePath), { isHidden: (p) => index.isItemHiddenInAnyModule(p), leaveHiddenOut }).entries.map((l) => l.entry.path),
	};
}

describe("G22/E4 — what Disk lists, one rule at a time", () => {
	const cases: { name: string; files: string[]; folders: string[]; opts?: Parameters<typeof rig>[2]; expected: string[] }[] = [
		{ name: "files and folders both show", files: ["Mod/a.md", "Mod/b.png"], folders: ["Mod", "Mod/Reps"], expected: ["Mod/a.md", "Mod/b.png", "Mod/Reps"] },
		{ name: "the interface note shows, as in Module contents", files: ["Mod/Mod.md", "Mod/a.md"], folders: ["Mod"], expected: ["Mod/Mod.md", "Mod/a.md"] },
		{ name: "a dot-folder is skipped", files: ["Mod/a.md", "Mod/.git/HEAD"], folders: ["Mod", "Mod/.git"], expected: ["Mod/a.md"] },
		{ name: "a folder named _archive shows", files: ["Mod/_archive/old.md"], folders: ["Mod", "Mod/_archive"], expected: ["Mod/_archive"] },
		{ name: "an excluded folder is skipped", files: ["Mod/a.md"], folders: ["Mod", "Mod/Private"], opts: { excluded: ["Mod/Private"] }, expected: ["Mod/a.md"] },
		{ name: "a file in the hide list is left out", files: ["Mod/a.md", "Mod/b.md"], folders: ["Mod"], opts: { hidden: { Mod: ["Mod/a.md"] } }, expected: ["Mod/b.md"] },
		{ name: "a hidden folder is left out", files: ["Mod/a.md"], folders: ["Mod", "Mod/sub"], opts: { hidden: { Mod: ["Mod/sub"] } }, expected: ["Mod/a.md"] },
		{ name: "an empty module lists nothing", files: [], folders: ["Mod"], expected: [] },
		{
			name: "unicode, spaces and a leading underscore all list",
			files: ["Mod/_draft.md", "Mod/Weekly Review.md", "Mod/Ünï ço dé.md", "Mod/日本語.md"],
			folders: ["Mod"],
			expected: ["Mod/_draft.md", "Mod/Weekly Review.md", "Mod/Ünï ço dé.md", "Mod/日本語.md"],
		},
		{ name: "two names differing only by case both show", files: ["Mod/Note.md", "Mod/note.md"], folders: ["Mod"], expected: ["Mod/Note.md", "Mod/note.md"] },
		{ name: "a grandchild never shows: one level only", files: ["Mod/sub/deep.md"], folders: ["Mod", "Mod/sub"], expected: ["Mod/sub"] },
	];
	it.each(cases)("$name", ({ files, folders, opts, expected }) => {
		const r = rig(files, folders, opts);
		expect(r.disk("Mod").sort()).toEqual([...expected].sort());
	});

	it("a module whose folder is gone lists nothing and does not throw (E2)", () => {
		const r = rig(["Mod/a.md"], ["Mod"]);
		expect(r.disk("Gone")).toEqual([]);
		expect(r.disk("Mod/a.md")).toEqual([]); // a file path is not a folder
	});

	it("skips a dot-folder the vault stub returns, though Obsidian's own getRoot().children never lists one", () => {
		const r = rig(["Mod/a.md", "Mod/.obsidian/app.json"], ["Mod", "Mod/.obsidian"]);
		const folder = r.app.vault.getAbstractFileByPath("Mod") as TFolder;
		expect(folder.children.map((c) => c.name)).toContain(".obsidian"); // the stub does return it
		expect(r.disk("Mod")).toEqual(["Mod/a.md"]);
	});

	it("skips a promoted source root, as Module contents skips it", () => {
		const r = rig(["Mod/a.md"], ["Mod", "Mod/Src"]);
		const listed = listDiskEntries(r.app.vault, "Mod", { isHidden: () => false, isExcluded: () => false, isPromotedRoot: (p) => p === "Mod/Src" });
		expect(listed.map((e) => e.path)).toEqual(["Mod/a.md"]);
	});

	it("re-reads the vault on every call: a file created or deleted shows at the next listing, no refresh needed", () => {
		const r = rig(["Mod/a.md"], ["Mod"]);
		expect(r.disk("Mod")).toEqual(["Mod/a.md"]);
		r.app.vault.seedFile("Mod/new.md");
		expect(r.disk("Mod").sort()).toEqual(["Mod/a.md", "Mod/new.md"]);
		const gone = r.app.vault.getAbstractFileByPath("Mod/a.md")!;
		(gone.parent as TFolder).children = (gone.parent as TFolder).children.filter((c) => c !== gone);
		expect(r.disk("Mod")).toEqual(["Mod/new.md"]);
	});
});

describe("G22 — Module contents and Disk are one listing", () => {
	const FILES = ["Mod/Mod.md", "Mod/a.md", "Mod/b.md", "Mod/Reps/r1.md", "Mod/_archive/x.md", "Mod/.git/HEAD", "Mod/Private/p.md"];
	const FOLDERS = ["Mod", "Mod/Reps", "Mod/_archive", "Mod/.git", "Mod/Private"];

	it("differ only by the dot-folder and the excluded folder", () => {
		const r = rig(FILES, FOLDERS, { excluded: ["Mod/Private"] });
		const modal = r.modal("Mod");
		const disk = r.disk("Mod");
		expect(modal.filter((p) => !disk.includes(p)).sort()).toEqual(["Mod/.git", "Mod/Private"]);
		expect(disk.filter((p) => !modal.includes(p))).toEqual([]);
	});

	it("differ by nothing at all when there is no dot-folder or excluded folder", () => {
		const r = rig(["Mod/a.md", "Mod/b.md", "Mod/sub/c.md"], ["Mod", "Mod/sub"]);
		expect(r.disk("Mod")).toEqual(r.modal("Mod"));
	});

	it("agree on the hide list, including a hidden folder", () => {
		const r = rig(FILES, FOLDERS, { hidden: { Mod: ["Mod/a.md", "Mod/Reps"] } });
		const modal = r.modal("Mod");
		const disk = r.disk("Mod");
		for (const list of [modal, disk]) {
			expect(list).not.toContain("Mod/a.md");
			expect(list).not.toContain("Mod/Reps");
		}
		expect(modal.filter((p) => !disk.includes(p)).sort()).toEqual(["Mod/.git"]);
	});

	it("a hidden folder takes what is under it with it: neither list reaches the folder or anything below it", () => {
		const r = rig(["Mod/a.md", "Mod/sub/c.md"], ["Mod", "Mod/sub"], { hidden: { Mod: ["Mod/sub"] } });
		for (const list of [r.modal("Mod"), r.disk("Mod")]) {
			expect(list).toEqual(["Mod/a.md"]);
		}
	});

	it("with Show hidden on, Module contents returns the hidden entry flagged, which Disk never does", () => {
		const r = rig(["Mod/a.md", "Mod/b.md"], ["Mod"], { hidden: { Mod: ["Mod/a.md"] } });
		const folder = r.app.vault.getAbstractFileByPath("Mod") as TFolder;
		const isHidden = (p: string) => r.index.isItemHiddenInAnyModule(p);
		const shown = listModuleEntries(folder, { isHidden, leaveHiddenOut: false });
		expect(shown.entries.map((l) => [l.entry.path, l.hidden])).toEqual([
			["Mod/a.md", true],
			["Mod/b.md", false],
		]);
		expect(shown.leftOut).toBe(0);
		expect(listModuleEntries(folder, { isHidden, leaveHiddenOut: true }).leftOut).toBe(1);
	});
});

describe("Disk order", () => {
	const names = (entries: { name: string }[]) => entries.map((e) => e.name);
	it("puts folders first, then natural case-insensitive name order", () => {
		const r = rig(["Mod/Item 10.md", "Mod/item 2.md", "Mod/_z.md", "Mod/B.md", "Mod/a.md", "Mod/sub/x.md"], ["Mod", "Mod/sub"]);
		const folder = r.app.vault.getAbstractFileByPath("Mod") as TFolder;
		expect(names(orderDiskEntries(folder.children))).toEqual(["sub", "_z.md", "a.md", "B.md", "item 2.md", "Item 10.md"]);
	});

	it("keeps both of two names that differ only by case, in a fixed order whichever the input order", () => {
		const r = rig(["Mod/note.md", "Mod/Note.md"], ["Mod"]);
		const folder = r.app.vault.getAbstractFileByPath("Mod") as TFolder;
		const forward = names(orderDiskEntries(folder.children));
		const backward = names(orderDiskEntries([...folder.children].reverse()));
		expect(forward).toEqual(backward);
		expect([...forward].sort()).toEqual(["Note.md", "note.md"]);
	});

	it("does not mutate the vault's own children array", () => {
		const r = rig(["Mod/b.md", "Mod/a.md"], ["Mod"]);
		const folder = r.app.vault.getAbstractFileByPath("Mod") as TFolder;
		const before = folder.children.map((c) => c.name);
		orderDiskEntries(folder.children);
		expect(folder.children.map((c) => c.name)).toEqual(before);
	});
});
