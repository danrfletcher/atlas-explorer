import { afterEach, describe, expect, it, vi } from "vitest";
import { App, Menu } from "obsidian";
import { RemoteContentsModal, type RemoteFolderModalDeps } from "../../src/remote-folder-modal";
import type { RemoteListing, RemoteResult } from "../../src/remote-client";
import type { RemoteEntry } from "../../src/remote-model";
import type { PromoteMenuState } from "../../src/promote-offer";
import { TEPHRA_OFFLINE_TOOLTIP } from "../../src/menu-item-tooltip";

// PR-3 (F4): `Make its own source` on a folder row of `RemoteContentsModal`, and the open modal following Tephra's
// snapshot. The modal is the real one over the shared Obsidian mock; its deps are stand-ins (a tree it lists from,
// a `subscribe` the test fires).

const folder = (relPath: string, over: Partial<RemoteEntry> = {}): RemoteEntry => ({ id: `@drive:${relPath}/`, name: relPath.split("/").pop()!, relPath, isFolder: true, state: null, pinned: false, reason: null, size: null, ...over });
const file = (relPath: string, over: Partial<RemoteEntry> = {}): RemoteEntry => ({ id: `@drive:${relPath}`, name: relPath.split("/").pop()!, relPath, isFolder: false, state: "remote", pinned: false, reason: null, size: 1, ...over });
const ok = (entries: RemoteEntry[]): RemoteResult<RemoteListing> => ({ ok: true, offline: false, entries });
const failure = (reason: string | null): RemoteResult<RemoteListing> => ({ ok: false, reason, message: "nope", transport: false, url: null, kind: null, data: {} });

interface Rig {
	modal: RemoteContentsModal;
	tree: Record<string, RemoteEntry[]>;
	deps: RemoteFolderModalDeps;
	list: ReturnType<typeof vi.fn>;
	makeOwnSource: ReturnType<typeof vi.fn>;
	keepToggle: ReturnType<typeof vi.fn>;
	listeners: Set<() => void>;
	unsubscribed: { count: number };
	promoted: Set<string>;
	online: { value: boolean };
	offered: Set<string>;
	/** Everything `subscribe` has handed out and not yet taken back. */
	fire: () => void;
	menuOf: (relPath: string) => Menu | null;
	rowTexts: () => string[];
	settle: () => Promise<void>;
}

const flush = async () => {
	for (let i = 0; i < 6; i++) await new Promise<void>((resolve) => setTimeout(resolve, 0));
};

let open: RemoteContentsModal | null = null;
afterEach(() => {
	open?.close();
	open = null;
	vi.restoreAllMocks();
	document.body.innerHTML = "";
});

function makeRig(over: { tree?: Record<string, RemoteEntry[]>; folder?: string; withSubscribe?: boolean; offered?: string[]; unfetchable?: string[]; deps?: Partial<RemoteFolderModalDeps> } = {}): Rig {
	const tree: Record<string, RemoteEntry[]> = over.tree ?? {
		Trips: [folder("Trips/2026"), folder("Trips/2025"), file("Trips/plan.md")],
		"Trips/2026": [folder("Trips/2026/Rome"), file("Trips/2026/notes.md")],
		"Trips/2025": [file("Trips/2025/a.md")],
		"": [folder("Trips"), folder("Photos")],
	};
	const listeners = new Set<() => void>();
	const unsubscribed = { count: 0 };
	const promoted = new Set<string>();
	const online = { value: true };
	const offered = new Set<string>(over.offered ?? ["Trips", "Trips/2026", "Trips/2025", "Trips/2026/Rome", "Photos"]);
	const list = vi.fn(async (path: string) => (Object.hasOwn(tree, path) ? ok(tree[path]) : failure("not_found")));
	const makeOwnSource = vi.fn();
	const keepToggle = vi.fn(async () => {});
	const deps: RemoteFolderModalDeps = {
		source: "drive",
		kind: "drive",
		folder: over.folder ?? "Trips",
		title: "Trips",
		list: list as never,
		open: vi.fn(),
		keep: { toggle: keepToggle } as never,
		unfetchable: new Set(over.unfetchable ?? []),
		isOnline: () => online.value,
		isDownloading: () => false,
		makeOwnSourceState: (relPath): PromoteMenuState | null => (offered.has(relPath) ? { offered: true, disabled: !online.value } : null),
		makeOwnSource,
		isPromoted: (relPath) => promoted.has(relPath),
		...(over.withSubscribe === false
			? {}
			: {
					subscribe: (listener: () => void) => {
						listeners.add(listener);
						return () => {
							unsubscribed.count++;
							listeners.delete(listener);
						};
					},
				}),
		...over.deps,
	};
	const modal = new RemoteContentsModal(new App(), deps);
	open = modal;
	const menuOf = (relPath: string): Menu | null => {
		const row = modal.contentEl.querySelector<HTMLElement>(`[data-rel-path="${relPath}"]`);
		if (!row) throw new Error(`no row ${relPath}`);
		let built: Menu | null = null;
		vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
			built = this;
		} as never);
		const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
		row.dispatchEvent(event);
		vi.mocked(Menu.prototype.showAtMouseEvent).mockRestore();
		return built;
	};
	return {
		modal,
		tree,
		deps,
		list,
		makeOwnSource,
		keepToggle,
		listeners,
		unsubscribed,
		promoted,
		online,
		offered,
		fire: () => [...listeners].forEach((listener) => listener()),
		menuOf,
		rowTexts: () => [...modal.contentEl.querySelectorAll<HTMLElement>(".atlas-remote-row")].map((row) => row.dataset.relPath ?? ""),
		settle: flush,
	};
}

const itemOf = (menu: Menu | null, title: string) => menu?.items.find((item) => item.title === title);

describe("right-click menu on a folder row", () => {
	it("a downloaded folder (pinned, with Keep downloaded) and an undownloaded one both offer Make its own source, with the folder-symlink icon", async () => {
		const rig = makeRig({ tree: { Trips: [folder("Trips/2026"), folder("Trips/2025", { pinned: true })] } });
		rig.modal.open();
		await rig.settle();
		for (const relPath of ["Trips/2026", "Trips/2025"]) {
			const menu = rig.menuOf(relPath);
			expect(menu?.items.map((item) => item.title)).toEqual(["Keep downloaded", "Make its own source"]);
			expect(itemOf(menu, "Make its own source")).toMatchObject({ icon: "folder-symlink", disabled: false });
		}
		expect(itemOf(rig.menuOf("Trips/2025"), "Keep downloaded")?.checked).toBe(true);
	});

	it("clicking it asks for the promote of that folder's path inside the source, once, and the modal stays open", async () => {
		const rig = makeRig();
		rig.modal.open();
		await rig.settle();
		itemOf(rig.menuOf("Trips/2026"), "Make its own source")!.clickHandler!();
		expect(rig.makeOwnSource).toHaveBeenCalledTimes(1);
		expect(rig.makeOwnSource).toHaveBeenCalledWith("Trips/2026");
		expect(rig.modal.containerEl.isConnected).toBe(true);
		expect(rig.keepToggle).not.toHaveBeenCalled();
	});

	it("a file row never gets it (Keep downloaded alone), and a file with no Keep downloaded gets no menu at all", async () => {
		const rig = makeRig({ unfetchable: ["@drive:Trips/plan.md"], offered: ["Trips/plan.md", "Trips/2026"] });
		rig.modal.open();
		await rig.settle();
		expect(rig.menuOf("Trips/plan.md")).toBeNull(); // Keep downloaded is refused for it, and Make its own source is for folders only
		const keepRig = makeRig({ offered: ["Trips/plan.md"] });
		open?.close();
		open = keepRig.modal;
		keepRig.modal.open();
		await keepRig.settle();
		expect(keepRig.menuOf("Trips/plan.md")?.items.map((item) => item.title)).toEqual(["Keep downloaded"]);
	});

	it("a folder the offer refuses (a source root, an excluded folder, toggle off) gets only Keep downloaded", async () => {
		const rig = makeRig({ offered: [] });
		rig.modal.open();
		await rig.settle();
		expect(rig.menuOf("Trips/2026")?.items.map((item) => item.title)).toEqual(["Keep downloaded"]);
	});

	it("the menu opens with only Make its own source when Keep downloaded is absent (an unfetchable folder)", async () => {
		const rig = makeRig({ unfetchable: ["@drive:Trips/2026/"] });
		rig.modal.open();
		await rig.settle();
		const menu = rig.menuOf("Trips/2026");
		expect(menu).not.toBeNull();
		expect(menu!.items.map((item) => item.title)).toEqual(["Make its own source"]);
	});

	it("no menu at all when neither item applies", async () => {
		const rig = makeRig({ unfetchable: ["@drive:Trips/2026/"], offered: [] });
		rig.modal.open();
		await rig.settle();
		expect(rig.menuOf("Trips/2026")).toBeNull();
	});

	it("without the PR-3 deps (an older caller) the menu is Keep downloaded alone", async () => {
		const rig = makeRig({ deps: { makeOwnSourceState: undefined, makeOwnSource: undefined } });
		rig.modal.open();
		await rig.settle();
		expect(rig.menuOf("Trips/2026")?.items.map((item) => item.title)).toEqual(["Keep downloaded"]);
	});

	it("E1: offline it is visible but disabled with the Tephra offline tooltip; clicking it does nothing", async () => {
		const rig = makeRig();
		rig.modal.open();
		await rig.settle();
		rig.online.value = false;
		const menu = rig.menuOf("Trips/2026");
		const item = itemOf(menu, "Make its own source")!;
		expect(item.disabled).toBe(true);
		// the Atlas-owned tooltip element appears on hover, as `attachMenuItemTooltip` builds it
		document.body.appendChild(item.dom); // Obsidian's menu puts the item's element in the page
		item.dom.dispatchEvent(new MouseEvent("mouseenter"));
		expect(document.body.querySelector(".atlas-tephra-tooltip")?.textContent).toBe(TEPHRA_OFFLINE_TOOLTIP);
		item.clickHandler!();
		expect(rig.makeOwnSource).not.toHaveBeenCalled();
		expect(itemOf(menu, "Keep downloaded")?.disabled).toBe(true);
		item.dom.dispatchEvent(new MouseEvent("mouseleave"));
		expect(document.body.querySelector(".atlas-tephra-tooltip")).toBeNull();
	});

	it("rows are not draggable: promoting from here is the menu only", async () => {
		const rig = makeRig();
		rig.modal.open();
		await rig.settle();
		const rows = [...rig.modal.contentEl.querySelectorAll<HTMLElement>(".atlas-remote-row")];
		expect(rows.length).toBe(3);
		for (const row of rows) {
			expect(row.draggable).toBe(false);
			expect(row.hasAttribute("draggable")).toBe(false);
		}
	});
});

describe("following Tephra's snapshot", () => {
	it("subscribes in onOpen and unsubscribes in onClose, exactly once", async () => {
		const rig = makeRig();
		expect(rig.listeners.size).toBe(0);
		rig.modal.open();
		await rig.settle();
		expect(rig.listeners.size).toBe(1);
		rig.modal.close();
		expect(rig.listeners.size).toBe(0);
		expect(rig.unsubscribed.count).toBe(1);
		rig.modal.close(); // closing again changes nothing
		expect(rig.unsubscribed.count).toBe(1);
	});

	it("a modal with no subscribe dep still opens, draws and closes", async () => {
		const rig = makeRig({ withSubscribe: false });
		rig.modal.open();
		await rig.settle();
		expect(rig.rowTexts()).toEqual(["Trips/2025", "Trips/2026", "Trips/plan.md"]);
		expect(() => rig.modal.close()).not.toThrow();
	});

	it("an update redraws: a promoted child leaves the tree; siblings, the expanded sub-folders and the scroll position stay", async () => {
		const rig = makeRig();
		rig.modal.open();
		await rig.settle();
		// open Trips/2026 and Trips/2025 (a click on a folder row), then scroll
		for (const relPath of ["Trips/2025", "Trips/2026"]) {
			rig.modal.contentEl.querySelector<HTMLElement>(`[data-rel-path="${relPath}"]`)!.click();
			await rig.settle();
		}
		expect(rig.rowTexts()).toEqual(["Trips/2025", "Trips/2025/a.md", "Trips/2026", "Trips/2026/Rome", "Trips/2026/notes.md", "Trips/plan.md"]);
		rig.modal.modalEl.scrollTop = 137;
		const before = rig.list.mock.calls.length;

		rig.promoted.add("Trips/2026"); // what the source list now says
		rig.fire();
		await rig.settle();

		expect(rig.rowTexts()).toEqual(["Trips/2025", "Trips/2025/a.md", "Trips/plan.md"]);
		expect(rig.modal.modalEl.scrollTop).toBe(137);
		expect(rig.list.mock.calls.length).toBeGreaterThan(before);
		expect(rig.modal.containerEl.isConnected).toBe(true);
		// Trips/2025 is still open (its child is drawn) and its chevron/icon agree
		expect(rig.modal.contentEl.querySelector('[data-rel-path="Trips/2025/a.md"]')).not.toBeNull();
	});

	it("both signals of one check (the change and the check's end) redraw once", async () => {
		const rig = makeRig();
		rig.modal.open();
		await rig.settle();
		const before = rig.list.mock.calls.length;
		rig.fire();
		rig.fire();
		await rig.settle();
		// one redraw lists the open level once (no folder is expanded), plus one parent-listing check
		expect(rig.list.mock.calls.length - before).toBe(2);
	});

	it("a promoted folder is hidden when the modal first draws too (promoted before it was opened)", async () => {
		const rig = makeRig();
		rig.promoted.add("Trips/2025");
		rig.modal.open();
		await rig.settle();
		expect(rig.rowTexts()).toEqual(["Trips/2026", "Trips/plan.md"]);
	});

	it("E5: the open folder promoted -> the modal closes, and is unsubscribed", async () => {
		const rig = makeRig();
		rig.modal.open();
		await rig.settle();
		rig.promoted.add("Trips");
		rig.fire();
		await rig.settle();
		expect(rig.modal.containerEl.isConnected).toBe(false);
		expect(rig.listeners.size).toBe(0);
		expect(rig.unsubscribed.count).toBe(1);
		expect(rig.modal.contentEl.children.length).toBe(0);
	});

	it("E5: the open folder gone from its parent's listing -> the modal closes", async () => {
		const rig = makeRig({ folder: "Trips/2026" });
		rig.modal.open();
		await rig.settle();
		expect(rig.rowTexts()).toEqual(["Trips/2026/Rome", "Trips/2026/notes.md"]);
		rig.tree.Trips = [folder("Trips/2025"), file("Trips/plan.md")]; // 2026 was removed (or promoted away) in its parent
		rig.fire();
		await rig.settle();
		expect(rig.modal.containerEl.isConnected).toBe(false);
		expect(rig.unsubscribed.count).toBe(1);
	});

	it("E5: the open folder can't be listed (not_found) -> the modal closes; a different failure keeps it open with its message", async () => {
		const rig = makeRig();
		rig.modal.open();
		await rig.settle();
		delete rig.tree.Trips; // unit.list now says not_found for it, and the root still lists it
		rig.tree[""] = [folder("Photos")];
		rig.fire();
		await rig.settle();
		expect(rig.modal.containerEl.isConnected).toBe(false);

		const other = makeRig();
		rig.modal.close();
		other.modal.open();
		await other.settle();
		other.list.mockImplementation(async () => failure("rate_limited") as never);
		other.fire();
		await other.settle();
		expect(other.modal.containerEl.isConnected).toBe(true);
		expect(other.modal.contentEl.textContent).toContain("Couldn't list this folder: nope");
	});

	it("a parent that can't be listed does not close the modal (nothing is known)", async () => {
		const rig = makeRig({ folder: "Trips/2026" });
		rig.modal.open();
		await rig.settle();
		delete rig.tree.Trips;
		rig.fire();
		await rig.settle();
		expect(rig.modal.containerEl.isConnected).toBe(true);
		expect(rig.rowTexts()).toEqual(["Trips/2026/Rome", "Trips/2026/notes.md"]);
	});

	it("a modal opened on a source's root (folder '') never closes for its own root", async () => {
		const rig = makeRig({ folder: "" });
		rig.modal.open();
		await rig.settle();
		rig.promoted.add("Photos");
		rig.fire();
		await rig.settle();
		expect(rig.modal.containerEl.isConnected).toBe(true);
		expect(rig.rowTexts()).toEqual(["Trips"]);
	});

	it("a stale draw never overwrites a newer one: an answer held across an update is discarded", async () => {
		const rig = makeRig();
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		let held = true;
		const original = rig.list.getMockImplementation()!;
		rig.list.mockImplementation(async (path: string) => {
			const stale = held && path === "Trips";
			const answer = await original(path);
			if (stale) {
				held = false;
				await gate; // the first answer for Trips (the old tree) arrives last
			}
			return answer;
		});
		rig.modal.open(); // draw 1 is held at the gate with the OLD tree
		await rig.settle();
		rig.tree.Trips = [folder("Trips/2025"), file("Trips/plan.md")]; // 2026 was promoted meanwhile
		rig.promoted.add("Trips/2026");
		rig.fire(); // draw 2 finishes at once
		await rig.settle();
		expect(rig.rowTexts()).toEqual(["Trips/2025", "Trips/plan.md"]);
		release(); // draw 1 resumes with 2026 in its listing
		await rig.settle();
		expect(rig.rowTexts()).toEqual(["Trips/2025", "Trips/plan.md"]);
	});

	it("closing mid-fetch unsubscribes and the late answer touches no DOM", async () => {
		const rig = makeRig();
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const original = rig.list.getMockImplementation()!;
		rig.list.mockImplementation(async (path: string) => {
			const answer = await original(path);
			await gate;
			return answer;
		});
		rig.modal.open();
		await rig.settle();
		rig.modal.close();
		expect(rig.unsubscribed.count).toBe(1);
		const html = rig.modal.contentEl.innerHTML;
		release();
		await rig.settle();
		expect(rig.modal.contentEl.innerHTML).toBe(html);
		expect(rig.modal.contentEl.querySelector(".atlas-remote-row")).toBeNull();
	});

	it("an update that arrives after the modal closed is ignored (no list call, no throw)", async () => {
		const rig = makeRig();
		rig.modal.open();
		await rig.settle();
		const listener = [...rig.listeners][0];
		rig.modal.close();
		const before = rig.list.mock.calls.length;
		listener();
		await rig.settle();
		expect(rig.list.mock.calls.length).toBe(before);
	});
});
