import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Menu } from "obsidian";
import { afterEach, describe, expect, it, vi } from "vitest";
import { closeHierarchyPopup } from "../../src/hierarchy-popup";
import { DISK_HIERARCHY_ID } from "../../src/hierarchies";
import { AtlasExplorerView } from "../../src/explorer-view";
import { App } from "../mocks/obsidian";
import { ViewsManager } from "../../src/views";
import { DEPTH_LABELS, DEPTH_STATES } from "../../src/hierarchy-depth";
import type { HierarchyDepth } from "../../src/types";
import { MOD, rig, rowFor } from "../integration/disk-rig";

/** PR-7 fence: F1 (no new menu items outside the Disk popup entry's own right-click), F2 (depth is plugin data only),
 * F3 (three states, no number), F8 (no Disk or depth entry on blocks, files or Atlas Folders). Patterned on
 * add-under-fence.test.ts (static text) and fence-disk-mutation.test.ts (vault call log). */

const read = (path: string): string => readFileSync(resolve(__dirname, "../../", path), "utf8");
const DISK_WRITE_CALL = /\.(create|createFolder|createBinary|modifyBinary|modify|append|delete|trash|rename|copy)\s*\(|renameFile\s*\(|fileManager\s*\./;

/** The text of a top-level function or a class method, from its signature to the next top-level or sibling member. */
function sliceOf(source: string, signature: string, endMarker: RegExp): string {
	const start = source.indexOf(signature);
	expect(start, `${signature} not found`).toBeGreaterThan(-1);
	const rest = source.slice(start + signature.length);
	const end = rest.search(endMarker);
	return signature + (end === -1 ? rest : rest.slice(0, end));
}

afterEach(() => {
	closeHierarchyPopup();
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

describe("F1 — the only new menu items are in the Disk popup entry's own right-click", () => {
	const view = read("src/explorer-view.ts");

	it("renderDiskRow's own menu code never mentions depth, One level, All levels, Off or Reset", () => {
		const body = sliceOf(view, "private renderDiskRow(entry: TAbstractFile", /\n\t\/\*\* R18:/);
		expect(body).not.toMatch(/setDiskDepth|DEPTH_LABELS|["'`](?:One level|All levels|Off|Reset)["'`]/);
		expect(body).toContain("diskFolderState"); // reads the resolved depth to draw, never to offer
	});

	it("the depth titles are written in one place only: hierarchy-depth.ts and the popup that shows them", () => {
		for (const path of ["src/explorer-view.ts", "src/views.ts", "src/hierarchies.ts", "src/commands.ts", "src/f10-commands.ts", "src/main.ts", "src/modals.ts", "src/settings.ts"]) {
			expect(read(path), path).not.toMatch(/["'`](?:One level|All levels)["'`]/);
		}
		expect(read("src/hierarchy-popup.ts")).not.toMatch(/["'`](?:One level|All levels)["'`]/); // it reads the labels, it does not write them
		expect(read("src/hierarchy-depth.ts")).toContain("One level");
	});

	it("no command, hotkey or toolbar entry for depth", () => {
		for (const path of ["src/main.ts", "src/commands.ts", "src/f10-commands.ts"]) expect(read(path), path).not.toMatch(/depth/i);
	});

	it("a Disk row's right-click is exactly what PR-6 left it: no depth entry", async () => {
		const r = rig([`${MOD}/Reps/x.md`, `${MOD}/a.md`], [MOD, `${MOD}/Reps`]);
		const menus: Menu[] = [];
		vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
			menus.push(this);
			return this;
		});
		const pane = document.body.createDiv();
		await r.renderInto(pane);
		for (const path of [`${MOD}/Reps`, `${MOD}/a.md`]) {
			rowFor(pane, path).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
		}
		expect(menus).toHaveLength(2);
		for (const menu of menus) expect(menu.items.map((i) => i.title).some((t) => /level|^off$|reset/i.test(t))).toBe(false);
	});

	it("the popup has exactly one title containing the word hidden, and the depth titles come from DEPTH_LABELS", () => {
		const popup = read("src/hierarchy-popup.ts");
		const titles = [...popup.matchAll(/setTitle\(([^)]*)\)/g)].map((m) => m[1]!);
		expect(titles.filter((t) => /hidden/i.test(t))).toHaveLength(1);
		expect(popup).toContain("DEPTH_LABELS[choice]");
	});
});

describe("F2 — setting or resetting depth never writes to the vault or a note", () => {
	const SOURCES = ["src/hierarchy-depth.ts"];

	it.each(SOURCES)("%s makes no vault call at all", (path) => {
		expect(read(path)).not.toMatch(DISK_WRITE_CALL);
	});

	it("the depth section of hierarchies.ts and getDiskDepth / setDiskDepth in views.ts make no vault call", () => {
		const hier = read("src/hierarchies.ts");
		const section = hier.slice(hier.indexOf("--- depth settings (PR-7"));
		expect(section.length).toBeGreaterThan(200);
		expect(sliceOf(section, "export function depthMapOf", /\nexport function (?!depthMapOf|setStoredDepth|sanitizeDepth|rewriteDepthPaths)/)).not.toMatch(DISK_WRITE_CALL);
		const views = read("src/views.ts");
		const methods = sliceOf(views, "getDiskDepth(", /\n\t(?:private )?(?:getDiskRowState|setDiskRowState|setDiskRowCollapsed|setDiskRowStatus|remapPathPrefix)\(/);
		expect(methods).toContain("setDiskDepth");
		expect(methods).not.toMatch(DISK_WRITE_CALL);
	});

	it("diskDepthMenu and openDiskFolderPopup (the two functions the menu calls) make no vault call", () => {
		const view = read("src/explorer-view.ts");
		const a = sliceOf(view, "function diskDepthMenu(", /\n}\n/);
		const b = sliceOf(view, "function openDiskFolderPopup(", /\n}\n/);
		expect(a).not.toMatch(DISK_WRITE_CALL);
		expect(b).not.toMatch(DISK_WRITE_CALL);
		// PR-12: the menu writes through the scope's setter, which is `setDiskDepth` for Disk and `setFolderDepth` for a Folder hierarchy.
		expect(a).toContain("scopeSetDepth");
		const setter = sliceOf(view, "function scopeSetDepth(", /\n}\n/);
		expect(setter).toContain("setDiskDepth");
		expect(setter).toContain("setFolderDepth");
		expect(setter).not.toMatch(DISK_WRITE_CALL);
	});

	it("driving every choice from the real menu on the module and on folder rows leaves the vault call log empty and every file's content as it was", async () => {
		const r = rig([`${MOD}/Reps/Applications/a.md`, `${MOD}/Reps/n.md`, `${MOD}/f.md`], [MOD, `${MOD}/Reps`, `${MOD}/Reps/Applications`]);
		for (const path of [`${MOD}/f.md`, `${MOD}/Reps/n.md`, `${MOD}/Reps/Applications/a.md`]) r.app.vault.contents.set(path, `body of ${path}`);
		const contentsBefore = JSON.stringify([...r.app.vault.contents.entries()].sort());
		const pathsBefore = r.app.vault.getAllLoadedFiles?.().map((f) => f.path).sort() ?? [];
		const callsBefore = r.app.vault.calls.length;
		const spies = ["trash", "process", "append", "createBinary", "modifyBinary", "copy"].map((name) => {
			const spy = vi.fn();
			(r.app.vault as unknown as Record<string, unknown>)[name] = spy;
			return spy;
		});
		const fm = r.app.fileManager as unknown as Record<string, unknown>;
		const fmSpies = ["trashFile", "processFrontMatter"].map((name) => (fm[name] = vi.fn()) as ReturnType<typeof vi.fn>);
		for (const [path, depth] of [[MOD, "all"], [`${MOD}/Reps`, "off"], [`${MOD}/Reps/Applications`, "one"], [`${MOD}/Reps`, undefined], [MOD, "one"], [`${MOD}/Reps/Applications`, undefined]] as const) {
			r.vm.setDiskDepth(r.view.id, r.node().id, path, depth);
			await r.render();
		}
		expect(r.app.vault.calls.slice(callsBefore).filter((c) => c !== "read" && c !== "cachedRead")).toEqual([]);
		expect([...spies, ...fmSpies].every((s) => s.mock.calls.length === 0)).toBe(true);
		expect(JSON.stringify([...r.app.vault.contents.entries()].sort())).toBe(contentsBefore);
		expect(r.app.vault.getAllLoadedFiles?.().map((f) => f.path).sort() ?? []).toEqual(pathsBefore);
	});
});

describe("F3 — three states, no number", () => {
	it("the resolver's states are off, one and all, with labels that carry no digit", () => {
		expect([...DEPTH_STATES]).toEqual(["off", "one", "all"]);
		const labels: Record<HierarchyDepth, string> = DEPTH_LABELS;
		expect(Object.values(labels).some((l) => /\d|levels? \w* ?deep|\bN\b/.test(l))).toBe(false);
	});

	it("the type admits only the three states", () => {
		expect(read("src/types.ts")).toMatch(/export type HierarchyDepth = "off" \| "one" \| "all";/);
	});

	it("no numeric depth input exists: no depth setting in settings.ts or modals.ts, and no input in the popup", () => {
		expect(read("src/settings.ts")).not.toMatch(/depth/i);
		expect(read("src/modals.ts")).not.toMatch(/depth/i);
		expect(read("src/hierarchy-popup.ts")).not.toMatch(/type:\s*["']number["']|inputmode/i);
		expect(read("src/hierarchy-depth.ts")).not.toMatch(/parseInt|parseFloat|Number\(/);
	});

	it("a numeric depth is refused when set, and dropped when loaded", () => {
		const r = rig([`${MOD}/Reps/x.md`], [MOD, `${MOD}/Reps`]);
		for (const bad of [1, 2, 0, -1, 1.5, NaN, "1", "2", "two"] as unknown[]) expect(r.vm.setDiskDepth(r.view.id, r.node().id, `${MOD}/Reps`, bad as never)).toBe(false);
		expect(r.node().depth).toBeUndefined();
		const loaded = new ViewsManager(new App() as never, [{ id: "v", name: "v", inboxMode: "view", root: [{ id: "m", type: "unit", ref: { kind: "folder", path: MOD }, depth: { [DISK_HIERARCHY_ID]: { [`${MOD}/Reps`]: 2, [MOD]: 1 } } as never }] }], "v", () => {});
		expect(loaded.getNode("v", "m")!.depth).toBeUndefined();
	});
});

describe("F8 — no Disk or depth entry on blocks, files or Atlas Folders", () => {
	it("setDiskDepth refuses a file, a block and an Atlas Folder, and stores nothing on them", () => {
		const vm = new ViewsManager(new App() as never, [], "", () => {});
		const view = vm.getViews()[0]!;
		const file = vm.placeUnit(view.id, { kind: "file", path: "Notes/A.md" }, null)!;
		const block = vm.placeUnit(view.id, { kind: "block", path: "_pool/20260101000000-abcd.md", subpath: "^abcd" }, null)!;
		const meta = vm.addMetaFolder(view.id, null, "Folder");
		for (const n of [file, block]) {
			expect(vm.setDiskDepth(view.id, n.id, n.ref!.path, "all")).toBe(false);
			expect(vm.getNode(view.id, n.id)!.depth).toBeUndefined();
		}
		expect(meta).not.toBeNull();
		expect(vm.setDiskDepth(view.id, meta!.id, "Folder", "all")).toBe(false);
		expect(vm.getNode(view.id, meta!.id)!.depth).toBeUndefined();
	});

	it("the popup the hover chevron opens on a file or a block offers no Disk entry", () => {
		const vm = new ViewsManager(new App() as never, [], "", () => {});
		const view = vm.getViews()[0]!;
		const proto = AtlasExplorerView.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
		const fake = { plugin: { app: new App(), viewsManager: vm, flushSave: vi.fn(async () => {}), isShowHiddenInModule: () => false, setShowHiddenInModule: vi.fn() }, queueRender: vi.fn() };
		for (const ref of [{ kind: "file", path: "Notes/A.md" }, { kind: "block", path: "_pool/20260101000000-abcd.md", subpath: "^abcd" }] as const) {
			closeHierarchyPopup();
			const node = vm.placeUnit(view.id, ref, null)!;
			const anchor = document.body.createDiv({ cls: "atlas-chevron" });
			proto.openHierarchyPopupFor!.call(fake, vm.getNode(view.id, node.id), view, anchor);
			const labels = Array.from(document.querySelectorAll(".atlas-hierarchy-label")).map((el) => el.textContent);
			expect(labels, ref.kind).not.toContain("Disk");
		}
	});

	it("the folder-row popup is built only for a Disk folder row, from a function nothing else calls", () => {
		const view = read("src/explorer-view.ts");
		const calls = [...view.matchAll(/openDiskFolderPopup\(/g)];
		// PR-12: the definition, the hover chevron of a Disk or Folder-hierarchy folder row (renderDiskRow), and the two
		// places an Outside-Vault Folder hierarchy's sub-folder gets one (renderNode for the managed row, renderOutsideFolderRows below it).
		expect(calls).toHaveLength(4);
		expect(sliceOf(view, "private renderDiskRow(entry: TAbstractFile", /\n\t\/\*\* R18:/)).toContain("openDiskFolderPopup(");
		expect(sliceOf(view, "private async renderOutsideFolderRows(", /\n\t}\n/)).toContain("openDiskFolderPopup(");
	});
});
