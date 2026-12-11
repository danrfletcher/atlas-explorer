import { describe, expect, it, vi } from "vitest";
import {
	OUTSIDE_ROOT_KEY,
	canWriteFolderDepth,
	folderChildKey,
	folderDepthMenu,
	folderDepthOf,
	folderRootKey,
	folderRowKey,
	listFolderTree,
	type FolderTreeEntry,
} from "../../src/folder-hierarchy-depth";
import { ROW_CAP } from "../../src/row-cap";

/** PR-12 (G8): the depth of a user-made Folder hierarchy is the Disk rule of PR-7 over keys of the hierarchy's own. */

const INSIDE = { location: "inside" as const, path: "FDE Play/Reps" };
const OUTSIDE = { location: "outside" as const, path: "/Users/someone/Reps" };

describe("folder hierarchy row keys", () => {
	it("an Inside-Vault root is its normalised path, a row its vault path", () => {
		expect(folderRootKey(INSIDE)).toBe("FDE Play/Reps");
		expect(folderRootKey({ location: "inside", path: " ./FDE Play//Reps/ " })).toBe("FDE Play/Reps");
		expect(folderRowKey(INSIDE, "FDE Play/Reps/a")).toBe("FDE Play/Reps/a");
	});

	it("an Outside-Vault key never carries the absolute path", () => {
		expect(folderRootKey(OUTSIDE)).toBe(OUTSIDE_ROOT_KEY);
		expect(folderRowKey(OUTSIDE, "a")).toBe("outside:/a");
		expect(folderChildKey("outside:/a", "b")).toBe("outside:/a/b");
		for (const key of [folderRootKey(OUTSIDE), folderRowKey(OUTSIDE, "a/b")]) expect(key).not.toContain("someone");
	});
});

describe("folderDepthOf", () => {
	it("defaults to One level on the root and Off on a sub-folder, with nothing stored", () => {
		expect(folderDepthOf(undefined, INSIDE, "FDE Play/Reps")).toEqual({ depth: "one", own: false });
		expect(folderDepthOf(undefined, INSIDE, "FDE Play/Reps/a")).toEqual({ depth: "off", own: false });
	});

	it("All levels on the root reaches the whole subtree; a nearer setting wins; a stored Off is own", () => {
		const map = { "FDE Play/Reps": "all", "FDE Play/Reps/a/b": "off" } as const;
		expect(folderDepthOf(map, INSIDE, "FDE Play/Reps/a")).toEqual({ depth: "all", own: false });
		expect(folderDepthOf(map, INSIDE, "FDE Play/Reps/a/b")).toEqual({ depth: "off", own: true });
		expect(folderDepthOf(map, INSIDE, "FDE Play/Reps/a/b/c").depth).toBe("off");
	});

	it("an Outside-Vault hierarchy resolves the same way over its own keys", () => {
		const map = { "outside:": "all" } as const;
		expect(folderDepthOf(map, OUTSIDE, "outside:/a/b")).toEqual({ depth: "all", own: false });
	});

	it("a key outside the hierarchy is Off", () => {
		expect(folderDepthOf({ "FDE Play/Reps": "all" }, INSIDE, "Elsewhere/x").depth).toBe("off");
	});
});

describe("folderDepthMenu", () => {
	it("the root offers One level and All levels, never Off, and Reset only once it has its own setting", () => {
		const fresh = folderDepthMenu(undefined, INSIDE, "FDE Play/Reps");
		expect(fresh.choices).toEqual(["one", "all"]);
		expect(fresh.showReset).toBe(false);
		const set = folderDepthMenu({ "FDE Play/Reps": "all" }, INSIDE, "FDE Play/Reps");
		expect(set.current).toBe("all");
		expect(set.showReset).toBe(true);
	});

	it("a sub-folder offers all three and Reset only with a setting of its own", () => {
		const row = "FDE Play/Reps/a";
		expect(folderDepthMenu({ "FDE Play/Reps": "all" }, INSIDE, row)).toMatchObject({ choices: ["off", "one", "all"], showReset: false });
		expect(folderDepthMenu({ [row]: "one" }, INSIDE, row).showReset).toBe(true);
	});
});

describe("canWriteFolderDepth", () => {
	it("allows the root, its rows and a Reset; refuses Off on the root and a row outside the hierarchy", () => {
		expect(canWriteFolderDepth(INSIDE, "FDE Play/Reps", "all")).toBe(true);
		expect(canWriteFolderDepth(INSIDE, "FDE Play/Reps/a", "off")).toBe(true);
		expect(canWriteFolderDepth(INSIDE, "FDE Play/Reps/a", undefined)).toBe(true);
		expect(canWriteFolderDepth(INSIDE, "FDE Play/Reps", "off")).toBe(false);
		expect(canWriteFolderDepth(INSIDE, "Elsewhere/x", "all")).toBe(false);
	});

	it("the vault root as a path is never writable", () => {
		expect(canWriteFolderDepth({ location: "inside", path: "/" }, "", "all")).toBe(false);
		expect(canWriteFolderDepth({ location: "inside", path: "" }, "x", "all")).toBe(false);
	});
});

/** A tiny tree: Reps/{a/{a1,a2/{deep}}, b, c.md}. */
const TREE: Record<string, { name: string; folder: boolean }[]> = {
	R: [
		{ name: "a", folder: true },
		{ name: "b", folder: true },
		{ name: "c.md", folder: false },
	],
	"R/a": [
		{ name: "a1.md", folder: false },
		{ name: "a2", folder: true },
	],
	"R/a/a2": [{ name: "deep.md", folder: false }],
	"R/b": [{ name: "b1.md", folder: false }],
};

function listOf(key: string, seen?: string[]): FolderTreeEntry[] {
	seen?.push(key);
	return (TREE[key] ?? []).map((e) => ({ key: `${key}/${e.name}`, name: e.name, isFolder: e.folder }));
}

const names = (items: ReturnType<typeof listFolderTree>): string[] => items.map((i) => (i.kind === "row" ? `${"-".repeat(i.level)}${i.entry.name}` : `more:${i.more}`));

describe("listFolderTree", () => {
	const base = { rootKey: "R", fromKey: "R", limitFor: () => ROW_CAP };

	it("One level (the default) lists the direct children and leaves their sub-folders Off", () => {
		const items = listFolderTree({ ...base, map: undefined, list: (k) => listOf(k) });
		expect(names(items)).toEqual(["a", "b", "c.md"]);
		expect(items.every((i) => i.kind === "row" && i.depth === "off")).toBe(true);
	});

	it("All levels lists the whole subtree, indented by level", () => {
		const items = listFolderTree({ ...base, map: { R: "all" }, list: (k) => listOf(k) });
		expect(names(items)).toEqual(["a", "-a1.md", "-a2", "--deep.md", "b", "-b1.md", "c.md"]);
	});

	it("a setting on a sub-folder opens it under a One level root, and Off closes one under All levels", () => {
		expect(names(listFolderTree({ ...base, map: { "R/a": "one" }, list: (k) => listOf(k) }))).toEqual(["a", "-a1.md", "-a2", "b", "c.md"]);
		expect(names(listFolderTree({ ...base, map: { R: "all", "R/a": "off" }, list: (k) => listOf(k) }))).toEqual(["a", "b", "-b1.md", "c.md"]);
	});

	it("Off lists nothing and never reads the folder", () => {
		const seen: string[] = [];
		expect(listFolderTree({ ...base, fromKey: "R/a", map: undefined, list: (k) => listOf(k, seen) })).toEqual([]);
		expect(seen).toEqual([]);
	});

	it("is lazy: a folded sub-folder is not walked and a folder that resolves to Off is not read", () => {
		const seen: string[] = [];
		listFolderTree({ ...base, map: { R: "all" }, list: (k) => listOf(k, seen), isFolded: (k) => k === "R/a" });
		expect(seen).toEqual(["R", "R/b"]);
	});

	it("starts at a displayed sub-folder with its own level", () => {
		const items = listFolderTree({ ...base, fromKey: "R/a", map: { R: "all" }, level: 3, list: (k) => listOf(k) });
		expect(names(items)).toEqual(["---a1.md", "---a2", "----deep.md"]);
	});

	it("caps each folder and ends it with its own 'N more' marker", () => {
		const big = Array.from({ length: 7 }, (_, i): FolderTreeEntry => ({ key: `R/f${i}`, name: `f${i}`, isFolder: false }));
		const limitFor = vi.fn(() => 5);
		const items = listFolderTree({ ...base, map: undefined, list: () => big, limitFor });
		expect(names(items)).toEqual(["f0", "f1", "f2", "f3", "f4", "more:2"]);
		const more = items[items.length - 1]!;
		expect(more).toMatchObject({ kind: "more", folderKey: "R", limit: 5 });
	});
});
