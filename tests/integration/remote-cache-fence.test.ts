import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, TFile } from "obsidian";
import { unitRefKey } from "../../src/types";
import { makeSourcesRig, rowByKey, type SourcesRig } from "../sources-explorer-fixture";
import { sourcesVaultPaths } from "../sources-vault";
import { fixture } from "../remote-fixtures";

// PR-13 (F3): Atlas never writes into `<data dir>/remote/`. A remote file that is cached (so it is in the vault under
// `Sources/<name>/`) must offer no "Create interface note" on its folder and must not be moved by the module icon's
// drop, nor receive a file that way. Same rows through a local source are the control: they still do both.
// The real explorer, row menu, icon events and `handleAddToModule`; Obsidian's vault is the shared mock.

let rig: SourcesRig | null = null;
afterEach(async () => {
	vi.restoreAllMocks();
	await rig?.teardown();
	rig = null;
});

const FILE = (path: string) => unitRefKey({ kind: "file", path });
const FOLDER = (path: string) => unitRefKey({ kind: "folder", path });
const entry = (name: string, over: Record<string, unknown> = {}) => ({ ...fixture(name).entry, ...over });

async function makeRig(): Promise<SourcesRig> {
	return makeSourcesRig({
		vaultPaths: [...sourcesVaultPaths(), "Mod/Mod.md", "Mod/note.md", "Sources/github-atlas/README.md", "Sources/github-atlas/docs/Guide.md", "Sources/whoop/Plans/p.md"],
		sources: [{ ...fixture("source-list-row-github-active").row }, { name: "whoop", path: "/home/user/Documents/Whoop", status: "online" }],
		units: {
			"github-atlas": [
				entry("unit-list-entry-cached", { id: "@github-atlas:README.md", name: "README.md", rel_path: "README.md", title: "README" }),
				entry("unit-list-entry-pinned", { id: "@github-atlas:docs/", name: "docs", rel_path: "docs", kind: "folder", pinned: true }),
			],
			whoop: [{ name: "Plans", kind: "folder" }],
		},
	});
}

function menuOf(row: HTMLElement): string[] {
	let built: Menu | undefined;
	vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		built = this;
	});
	row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
	vi.restoreAllMocks();
	return built!.items.map((item) => item.title);
}

/** Starts dragging `row`, then hovers a module's icon with the drag: whether the icon took it as a drop zone for a
 * move (it marks itself `atlas-drop-target`). The row's own zone, which only nests in a view, still takes the drag. */
function iconTakesDrag(row: HTMLElement, icon: HTMLElement): boolean {
	row.dispatchEvent(new Event("dragstart", { bubbles: true }));
	icon.dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
	const taken = icon.classList.contains("atlas-drop-target");
	icon.dispatchEvent(new Event("dragleave", { bubbles: true }));
	row.dispatchEvent(new Event("dragend", { bubbles: true }));
	return taken;
}

describe("the folder menu", () => {
	it("a cached remote folder has no 'Create interface note'; the same menu on a local source's folder still does", async () => {
		rig = await makeRig();
		const remote = menuOf(rowByKey(rig.h, FOLDER("Sources/github-atlas/docs")));
		expect(remote).toContain("Open");
		expect(remote).not.toContain("Create interface note");
		expect(menuOf(rowByKey(rig.h, FOLDER("Sources/whoop/Plans")))).toContain("Create interface note");
		expect(rig.app.vault.getAbstractFileByPath("Sources/github-atlas/docs/docs.md")).toBeNull(); // and nothing was written
	});
});

// R6: Tephra not running when Obsidian starts (Atlas never starts it, F7): no `source.list` has been answered, so the
// live source list is empty. The `Sources/github-atlas` link made last session is still recorded in
// `settings.tephraLinks` and still points into `<data dir>/remote/`, and that alone must keep the fence up.
describe("with Tephra down since Obsidian started", () => {
	const DATA = "/scratch-xdg";
	const CLONE = `${DATA}/tephra/remote/github-atlas/clone`;
	let savedXdg: string | undefined;
	afterEach(() => {
		placed.clear();
		if (savedXdg === undefined) delete process.env.XDG_DATA_HOME;
		else process.env.XDG_DATA_HOME = savedXdg;
	});

	/** Down from the start the Inbox has no remote rows, so the units sit in the Default view (the bucket); a bucket row's
	 * `data-select-key` is its node id. */
	const placed = new Map<string, string>();
	async function makeDownRig(links: Record<string, string>): Promise<SourcesRig> {
		savedXdg = process.env.XDG_DATA_HOME;
		process.env.XDG_DATA_HOME = DATA;
		const r = await makeSourcesRig({
			down: true,
			settings: { tephraLinks: links },
			vaultPaths: [...sourcesVaultPaths(), "Mod/Mod.md", "Mod/note.md", "Sources/github-atlas/README.md", "Sources/github-atlas/docs/Guide.md", "Sources/whoop/Plans/p.md"],
		});
		expect(r.connection.isOnline()).toBe(false);
		expect(r.connection.getLastSources()).toBeNull(); // Tephra has not answered once
		const view = r.viewsManager.getActiveView();
		for (const ref of [
			{ kind: "folder", path: "Sources/github-atlas/docs" },
			{ kind: "file", path: "Sources/github-atlas/README.md" },
			{ kind: "folder", path: "Mod" },
			{ kind: "file", path: "Mod/note.md" },
			{ kind: "folder", path: "Sources/whoop/Plans" },
		] as const) {
			const node = r.viewsManager.placeUnit(view.id, ref, null);
			expect(node).not.toBeNull();
			placed.set(unitRefKey(ref), node!.id);
		}
		await r.h.render();
		await r.settle();
		return r;
	}
	const move = (r: SourcesRig, from: string, into: string) => (r.h.explorer as unknown as { handleAddToModule(ref: unknown, folder: string, skipConfirm: boolean): Promise<void> }).handleAddToModule({ kind: "file", path: from }, into, true);
	const renames = (r: SourcesRig) => r.app.vault.calls.filter((c) => c === "fileManager.renameFile");
	const bucketRow = (r: SourcesRig, key: string): HTMLElement => {
		const row = r.h.panel().querySelector<HTMLElement>(`.atlas-bucket [data-select-key="${placed.get(key)}"]`);
		expect(row).not.toBeNull();
		return row!;
	};
	const icon = (r: SourcesRig, key: string) => bucketRow(r, key).querySelector<HTMLElement>(".atlas-module-icon")!;

	it("a cached remote file is not moved out of the clone, and no module icon takes the drag", async () => {
		rig = await makeDownRig({ "github-atlas": CLONE });
		await move(rig, "Sources/github-atlas/README.md", "Mod");
		expect(renames(rig)).toEqual([]);
		expect(rig.app.vault.getAbstractFileByPath("Sources/github-atlas/README.md")).toBeInstanceOf(TFile);
		expect(rig.app.vault.getAbstractFileByPath("Mod/README.md")).toBeNull();
		expect(iconTakesDrag(bucketRow(rig, FILE("Sources/github-atlas/README.md")), icon(rig, FOLDER("Mod")))).toBe(false);
	});

	it("a note is not moved into the cached remote folder, and its icon takes no drag", async () => {
		rig = await makeDownRig({ "github-atlas": CLONE });
		await move(rig, "Mod/note.md", "Sources/github-atlas/docs");
		expect(renames(rig)).toEqual([]);
		expect(rig.app.vault.getAbstractFileByPath("Mod/note.md")).toBeInstanceOf(TFile);
		expect(iconTakesDrag(bucketRow(rig, FILE("Mod/note.md")), icon(rig, FOLDER("Sources/github-atlas/docs")))).toBe(false);
	});

	it("control: a link into the user's own folder (not under <data dir>/remote/) is a local source and still takes both", async () => {
		rig = await makeDownRig({ "github-atlas": "/home/user/Developer/not-a-cache", whoop: "/home/user/Documents/Whoop" });
		await move(rig, "Mod/note.md", "Sources/whoop/Plans");
		expect(renames(rig)).toEqual(["fileManager.renameFile"]);
		await move(rig, "Sources/github-atlas/README.md", "Mod");
		expect(renames(rig)).toHaveLength(2);
		// and the drag side: a vault note over a module's icon still lands, so the refusals above are not a dead icon
		expect(iconTakesDrag(bucketRow(rig, FILE("Mod/note.md")), icon(rig, FOLDER("Sources/whoop/Plans")))).toBe(true);
		expect(iconTakesDrag(bucketRow(rig, FILE("Sources/github-atlas/README.md")), icon(rig, FOLDER("Mod")))).toBe(true);
	});

	it("a link target that climbs out of remote/ with '..' does not count as a cache", async () => {
		rig = await makeDownRig({ "github-atlas": `${DATA}/tephra/remote/../elsewhere` });
		await move(rig, "Sources/github-atlas/README.md", "Mod");
		expect(renames(rig)).toEqual(["fileManager.renameFile"]);
	});
});

describe("the module icon's drop (a real move on disk)", () => {
	const move = (r: SourcesRig, from: string, into: string) => (r.h.explorer as unknown as { handleAddToModule(ref: unknown, folder: string, skipConfirm: boolean): Promise<void> }).handleAddToModule({ kind: "file", path: from }, into, true);
	const renames = (r: SourcesRig) => r.app.vault.calls.filter((c) => c === "fileManager.renameFile");

	it("a cached remote file is not moved out of the cache into a module", async () => {
		rig = await makeRig();
		await move(rig, "Sources/github-atlas/README.md", "Mod");
		expect(renames(rig)).toEqual([]);
		expect(rig.app.vault.getAbstractFileByPath("Sources/github-atlas/README.md")).toBeInstanceOf(TFile);
		expect(rig.app.vault.getAbstractFileByPath("Mod/README.md")).toBeNull();
	});

	it("a note is not moved into a cached remote folder either", async () => {
		rig = await makeRig();
		await move(rig, "Mod/note.md", "Sources/github-atlas/docs");
		expect(renames(rig)).toEqual([]);
		expect(rig.app.vault.getAbstractFileByPath("Mod/note.md")).toBeInstanceOf(TFile);
	});

	it("control: a note moves into a local source's folder as before", async () => {
		rig = await makeRig();
		await move(rig, "Mod/note.md", "Sources/whoop/Plans");
		expect(renames(rig)).toEqual(["fileManager.renameFile"]);
		expect(rig.app.vault.getAbstractFileByPath("Sources/whoop/Plans/note.md")).toBeInstanceOf(TFile);
	});

	it("the icon takes no drag of a remote file, and none over a remote folder; a vault note over a module still lands", async () => {
		rig = await makeRig();
		const icon = (key: string) => rowByKey(rig!.h, key).querySelector<HTMLElement>(".atlas-module-icon")!;
		const readme = rowByKey(rig.h, FILE("Sources/github-atlas/README.md"));
		const note = rowByKey(rig.h, FILE("Leg Day.md"));
		expect(iconTakesDrag(readme, icon(FOLDER("Mod")))).toBe(false);
		expect(iconTakesDrag(note, icon(FOLDER("Sources/github-atlas/docs")))).toBe(false);
		expect(iconTakesDrag(note, icon(FOLDER("Mod")))).toBe(true);
	});
});
