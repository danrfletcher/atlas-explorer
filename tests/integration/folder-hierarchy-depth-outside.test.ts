import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeHierarchyPopup } from "../../src/hierarchy-popup";
import { childrenOf } from "../../src/hierarchies";
import type { FolderSourceConfig } from "../../src/types";
import { makeFolderRig, proto } from "./folder-hierarchy-rig";
import type { FolderRig } from "./folder-hierarchy-rig";

/** PR-12 (G8, F7): an Outside-Vault Folder hierarchy supports depth too. Its rows come from a real temp folder on this
 * device, are keyed `outside:/<relative path>` (never the absolute root), and are never draggable. */

const OUTSIDE: FolderSourceConfig = { type: "folder", location: "outside", path: "", showFiles: true, showFolders: true, mode: "merge" };
let root: string;
let r: FolderRig;

beforeEach(() => {
	const media = vi.fn(() => ({ matches: false }));
	vi.stubGlobal("matchMedia", media);
	window.matchMedia = media as never;
	root = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), "atlas-outside-depth-"));
	fs.mkdirSync(path.join(root, "Sub", "Deep"), { recursive: true });
	fs.writeFileSync(path.join(root, "top.md"), "x");
	fs.writeFileSync(path.join(root, "Sub", "s1.md"), "x");
	fs.writeFileSync(path.join(root, "Sub", "Deep", "d1.md"), "x");
});
afterEach(() => {
	closeHierarchyPopup();
	document.body.replaceChildren();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	fs.rmSync(root, { recursive: true, force: true });
});

const rowText = (el: HTMLElement): string => el.querySelector(".atlas-row-text")?.textContent ?? "";
const unitRow = (name: string): HTMLElement => Array.from(r.pane.querySelectorAll<HTMLElement>(".atlas-row-unit")).find((el) => rowText(el) === name)!;
const outsideEls = (): HTMLElement[] => Array.from(r.pane.querySelectorAll<HTMLElement>("[data-outside-path]"));
const outsidePaths = (): string[] => outsideEls().map((el) => el.dataset.outsidePath!);
const rightClick = (el: Element): void => void el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
const entryNamed = (name: string): HTMLElement =>
	Array.from(document.querySelectorAll<HTMLElement>(".atlas-hierarchy-entry")).find((el) => el.querySelector(".atlas-hierarchy-label")?.textContent === name)!;
const choose = (title: string): void => void r.menus.at(-1)!.items.find((i) => i.title === title)!.clickHandler!();
const storedDepth = (): Record<string, string> | undefined => (r.host().depth as Record<string, Record<string, string>> | undefined)?.[r.hierarchyId];

async function setRowDepth(row: HTMLElement, title: string): Promise<void> {
	row.dispatchEvent(new Event("pointerenter"));
	rightClick(row.querySelector(".atlas-chevron")!);
	rightClick(entryNamed("Src"));
	choose(title);
	await r.paint();
}

describe("an Outside-Vault Folder hierarchy's depth", () => {
	it("the managed rows are the folder's direct children; a sub-folder is Off until the user sets it", async () => {
		r = makeFolderRig({ source: OUTSIDE, outsideRoot: root });
		await r.paint();
		expect(childrenOf(r.host()).map((n) => n.ref?.path).sort()).toEqual(["Sub", "top.md"]);
		expect(outsidePaths()).toEqual([]);
		expect(r.host().depth).toBeUndefined();
	});

	it("One level lists the sub-folder's direct children, All levels the whole subtree, keyed outside:/...", async () => {
		r = makeFolderRig({ source: OUTSIDE, outsideRoot: root });
		await r.paint();
		await setRowDepth(unitRow("Sub"), "One level");
		expect(outsidePaths()).toEqual(["outside:/Sub/Deep", "outside:/Sub/s1.md"]);
		await setRowDepth(unitRow("Sub"), "All levels");
		expect(outsidePaths()).toEqual(["outside:/Sub/Deep", "outside:/Sub/Deep/d1.md", "outside:/Sub/s1.md"]);
		expect(storedDepth()).toEqual({ "outside:/Sub": "all" });
	});

	it("no absolute path reaches the stored data, and the listed rows are not draggable", async () => {
		r = makeFolderRig({ source: OUTSIDE, outsideRoot: root });
		await r.paint();
		await setRowDepth(unitRow("Sub"), "All levels");
		expect(JSON.stringify(r.vm.getViews())).not.toContain(root);
		expect(outsideEls().length).toBeGreaterThan(0);
		for (const el of outsideEls()) expect(el.getAttribute("draggable")).toBe("false");
		expect(unitRow("Sub").getAttribute("draggable")).toBe("false");
	});

	it("a listed sub-folder gets its own depth from its chevron, and Reset removes only it", async () => {
		r = makeFolderRig({ source: OUTSIDE, outsideRoot: root });
		await r.paint();
		await setRowDepth(unitRow("Sub"), "All levels");
		const deep = outsideEls().find((el) => el.dataset.outsidePath === "outside:/Sub/Deep")!;
		await setRowDepth(deep, "Off");
		expect(outsidePaths()).toEqual(["outside:/Sub/Deep", "outside:/Sub/s1.md"]);
		expect(storedDepth()).toEqual({ "outside:/Sub": "all", "outside:/Sub/Deep": "off" });
		const again = outsideEls().find((el) => el.dataset.outsidePath === "outside:/Sub/Deep")!;
		await setRowDepth(again, "Reset");
		expect(storedDepth()).toEqual({ "outside:/Sub": "all" });
		expect(outsidePaths()).toContain("outside:/Sub/Deep/d1.md");
	});

	it("an unplugged or unresolved folder lists nothing and keeps the stored setting", async () => {
		r = makeFolderRig({ source: OUTSIDE, outsideRoot: root });
		await r.paint();
		await setRowDepth(unitRow("Sub"), "All levels");
		fs.rmSync(path.join(root, "Sub"), { recursive: true, force: true });
		await r.paint();
		expect(outsidePaths()).toEqual([]);
		expect(storedDepth()).toEqual({ "outside:/Sub": "all" });
	});

	it("never writes to the folder it reads", async () => {
		r = makeFolderRig({ source: OUTSIDE, outsideRoot: root });
		const before = fs.readdirSync(root, { recursive: true }).sort();
		await r.paint();
		await setRowDepth(unitRow("Sub"), "All levels");
		expect(fs.readdirSync(root, { recursive: true }).sort()).toEqual(before);
	});
});
void proto;
