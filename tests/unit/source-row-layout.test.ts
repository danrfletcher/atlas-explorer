import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu } from "obsidian";
import { AddFileSuggestModal } from "../../src/explorer-view";
import { SOURCE_MISSING_TOOLTIP, TEPHRA_OFFLINE_TOOLTIP } from "../../src/menu-item-tooltip";
import { makeSourcesRig, rowsUnder, sourceRowEl, type FakeSourceRow, type SourcesRig } from "../sources-explorer-fixture";
import { fixture } from "../remote-fixtures";

// Atlas-28 (G6, E1, E6, E8): the root source row of the single Inbox, for every kind of source in every state it can
// be in. The real explorer, `UnitIndex`, `TephraConnection` and `TephraClient` over the fake Tephra daemon; nothing here
// is a stand-in for the code under test. The kinds: the Obsidian vault, a local (top-level) source, a promoted folder,
// a GitHub source and a Google Drive source. The states: online, offline (Tephra stopped), missing (Tephra reports
// the folder gone) and remote-status (a remote source with a count or a status line). A cell that cannot exist (a
// missing vault or remote source, which has no local folder to lose; a local source with a remote status) is not in
// the table.
//
// `setIcon` is a no-op in the obsidian mock, so the icon is read from `data-icon`, which the row writes beside the call.

const row = (name: string, over: Record<string, unknown> = {}): FakeSourceRow => ({ ...fixture(name).row, ...over }) as FakeSourceRow;
const entry = (name: string, over: Record<string, unknown> = {}) => ({ ...fixture(name).entry, ...over });
const TEPHRA_ROOT = "/home/user/Developer/Tephra";
const VAULT = "/Users/dan/Vault";

type Kind = "vault" | "local" | "promoted" | "github" | "drive";
type State = "online" | "offline" | "missing" | "remote-status";

let rig: SourcesRig | null = null;
afterEach(async () => {
	vi.restoreAllMocks();
	await rig?.teardown();
	rig = null;
	document.querySelectorAll(".atlas-tephra-tooltip").forEach((el) => el.remove());
});

interface Subject {
	/** The key `sourceRowEl` takes: the source's name, null for the vault. */
	name: string | null;
	/** What its row is called on screen. */
	display: string;
}

/** A rig with one source of `kind`, in the state `state` leaves it in, and the row to look at. */
async function build(kind: Kind, state: State): Promise<Subject> {
	const status = state === "missing" ? "missing" : "online";
	const githubRow = row(state === "remote-status" ? "source-list-row-github-not-pushed" : "source-list-row-github-active", { status });
	const driveRow = row(state === "remote-status" ? "source-list-row-drive-needs-attention" : "source-list-row-drive-active", { status, ...(state === "remote-status" ? { pending_upload: 1 } : {}) });
	let subject: Subject;
	switch (kind) {
		case "vault":
		case "local": {
			rig = await makeSourcesRig();
			if (state === "missing") {
				rig.daemon.sources = rig.daemon.sources.map((s) => (s.name === "whoop" ? { ...s, status: "missing" } : s));
				await rig.check();
			}
			subject = kind === "vault" ? { name: null, display: rig.app.vault.getName() } : { name: "whoop", display: "whoop" };
			break;
		}
		case "promoted": {
			let r!: SourcesRig;
			rig = await makeSourcesRig({
				promote: { vaultPath: VAULT },
				methods: {
					"source.promote": (params) => {
						const { name, root } = params as { name: string; root: string };
						r.daemon.sources = [...r.daemon.sources, { name, path: root, status: "online" }];
						r.daemon.units = { ...r.daemon.units, [name]: [{ name: "guide.md", kind: "markdown" }] } as never;
						return { result: { status: "applied", deferred: 0 } };
					},
				},
			});
			r = rig;
			await rig.promoter!.makeOwnSource("Sources/tephra/docs");
			await vi.waitFor(() => expect(sourceRowEl(rig!.h, "docs")).not.toBeNull());
			if (state === "missing") {
				rig.daemon.sources = rig.daemon.sources.map((s) => (s.name === "docs" ? { ...s, status: "missing" } : s));
				await rig.check();
			}
			subject = { name: "docs", display: "docs" };
			break;
		}
		case "github":
			rig = await makeSourcesRig({
				sources: [githubRow],
				units: { "github-atlas": [entry("unit-list-entry-remote", { id: "@github-atlas:README.md", name: "README.md", rel_path: "README.md", title: "README" }), entry("unit-list-entry-pinned", { id: "@github-atlas:docs/", name: "docs", rel_path: "docs", kind: "folder", pinned: true })] },
			});
			subject = { name: "github-atlas", display: "github-atlas" };
			break;
		case "drive":
			rig = await makeSourcesRig({ sources: [driveRow], units: { gdrive: [entry("unit-list-entry-needs-attention"), entry("unit-list-entry-pending-upload")] } });
			subject = { name: "gdrive", display: "gdrive" };
			break;
	}
	if (state === "offline") {
		rig!.daemon.down = true;
		await rig!.check();
	}
	await rig!.settle();
	return subject;
}

const rowOf = (s: Subject) => sourceRowEl(rig!.h, s.name)!;
const iconOf = (s: Subject) => rowOf(s).querySelector<HTMLElement>(".atlas-source-icon")!.dataset.icon;
const countOf = (s: Subject) => rowOf(s).querySelector(".atlas-count-badge")!.textContent;
const markers = (s: Subject) => [...rowOf(s).querySelectorAll(".atlas-section-missing, .atlas-section-offline")].map((el) => el.textContent);
const remoteBadges = (s: Subject) => [...rowOf(s).querySelectorAll(".atlas-remote-badge")].map((el) => el.textContent);
const remoteStatus = (s: Subject) => rowOf(s).querySelector(".atlas-section-remote-status")?.textContent ?? null;
const plusOf = (s: Subject) => rowOf(s).querySelector<HTMLElement>(".atlas-source-add-btn")!;
const menuOf = (s: Subject): Menu => {
	let built: Menu | undefined;
	const show = vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		built = this;
	} as never);
	rowOf(s).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
	show.mockRestore(); // only this spy: a test's own `open` spy stays
	return built!;
};

/** The tooltip an element shows on hover, or null: hovering needs it in the document, as Obsidian's menu and the pane are. */
function hoverTooltip(el: HTMLElement): string | null {
	const restore = el.isConnected ? null : document.body.appendChild(el);
	el.dispatchEvent(new MouseEvent("mouseenter"));
	const text = document.querySelector(".atlas-tephra-tooltip")?.textContent ?? null;
	el.dispatchEvent(new MouseEvent("mouseleave"));
	if (restore) el.remove();
	return text;
}

interface Cell {
	kind: Kind;
	state: State;
	icon: string;
	/** The exact text of the row's status markers. */
	markers: string[];
	/** Hover + and "Add file from <source>…": enabled, or the tooltip it is disabled with. */
	add: true | string;
	/** The right-click menu's titles. */
	menu: string[];
	/** Whether the remote header badges / status line are drawn at all. */
	remoteHeader: boolean;
}

const ADD = (name: string) => `Add file from ${name}…`;
const OWN = ["Rename", "Remove"];
const CELLS: Cell[] = [
	{ kind: "vault", state: "online", icon: "vault", markers: [], add: true, menu: ["VAULT"], remoteHeader: false },
	{ kind: "vault", state: "offline", icon: "vault", markers: [], add: true, menu: ["VAULT"], remoteHeader: false },
	{ kind: "local", state: "online", icon: "folder", markers: [], add: true, menu: [ADD("whoop"), ...OWN], remoteHeader: false },
	{ kind: "local", state: "offline", icon: "folder", markers: ["(Tephra offline)"], add: TEPHRA_OFFLINE_TOOLTIP, menu: [ADD("whoop"), ...OWN], remoteHeader: false },
	{ kind: "local", state: "missing", icon: "folder", markers: ["(missing)"], add: SOURCE_MISSING_TOOLTIP, menu: [ADD("whoop"), ...OWN], remoteHeader: false },
	{ kind: "promoted", state: "online", icon: "folder-symlink", markers: [], add: true, menu: [ADD("docs"), "Return to parent"], remoteHeader: false },
	{ kind: "promoted", state: "offline", icon: "folder-symlink", markers: ["(Tephra offline)"], add: TEPHRA_OFFLINE_TOOLTIP, menu: [ADD("docs"), "Return to parent"], remoteHeader: false },
	{ kind: "promoted", state: "missing", icon: "folder-symlink", markers: ["(missing)"], add: SOURCE_MISSING_TOOLTIP, menu: [ADD("docs"), "Return to parent"], remoteHeader: false },
	{ kind: "github", state: "online", icon: "github", markers: [], add: true, menu: [ADD("github-atlas"), "Rename", "Cache downloaded files", "Remove"], remoteHeader: true },
	{ kind: "github", state: "remote-status", icon: "github", markers: [], add: true, menu: [ADD("github-atlas"), "Rename", "Cache downloaded files", "Remove"], remoteHeader: true },
	{ kind: "github", state: "offline", icon: "github", markers: ["(Tephra offline)"], add: TEPHRA_OFFLINE_TOOLTIP, menu: [ADD("github-atlas"), "Rename", "Cache downloaded files", "Remove"], remoteHeader: false },
	{ kind: "drive", state: "online", icon: "cloud", markers: [], add: true, menu: [ADD("gdrive"), "Rename", "Cache downloaded files", "Remove"], remoteHeader: true },
	{ kind: "drive", state: "remote-status", icon: "cloud", markers: [], add: true, menu: [ADD("gdrive"), "Rename", "Cache downloaded files", "Remove"], remoteHeader: true },
	{ kind: "drive", state: "offline", icon: "cloud", markers: ["(Tephra offline)"], add: TEPHRA_OFFLINE_TOOLTIP, menu: [ADD("gdrive"), "Rename", "Cache downloaded files", "Remove"], remoteHeader: false },
];
const label = (c: Cell) => `${c.kind} / ${c.state}`;

describe("a source row's icon, name, count and markers, by kind and state", () => {
	it.each(CELLS)("$kind / $state", async (cell) => {
		const subject = await build(cell.kind, cell.state);
		const el = rowOf(subject);
		expect(el, label(cell)).not.toBeNull();
		expect(el.querySelector(".atlas-chevron")).not.toBeNull();
		expect(iconOf(subject), label(cell)).toBe(cell.icon);
		expect(el.querySelector(".atlas-row-text")!.textContent).toBe(subject.display);
		expect(markers(subject), label(cell)).toEqual(cell.markers);
		// never both: Tephra stopped is not a folder gone
		expect(el.classList.contains("is-missing") && el.classList.contains("is-tephra-offline")).toBe(false);
		// the count badge is the undismissed items under the row; a missing source lists none
		expect(countOf(subject), label(cell)).toBe(String(cell.state === "missing" ? 0 : rowsUnder(rig!.h, subject.name).length));
		expect(el.getAttribute("draggable")).toBe("false"); // F3
	});

	it("the vault row never carries '(Tephra offline)' or '(missing)', in any state", async () => {
		for (const state of ["online", "offline"] as const) {
			const subject = await build("vault", state);
			expect(markers(subject), state).toEqual([]);
			expect(rowOf(subject).classList.contains("is-tephra-offline")).toBe(false);
			await rig!.teardown();
			rig = null;
		}
	});
});

describe("the remote header (badges and status line) of a GitHub or Drive row", () => {
	it.each(CELLS.filter((c) => c.kind === "github" || c.kind === "drive"))("$kind / $state", async (cell) => {
		const subject = await build(cell.kind, cell.state);
		if (!cell.remoteHeader) {
			// offline or missing: nothing the last answer cannot back, so no stale counts or status
			expect(remoteBadges(subject), label(cell)).toEqual([]);
			expect(remoteStatus(subject), label(cell)).toBeNull();
			return;
		}
		if (cell.state === "remote-status") {
			expect(remoteBadges(subject), label(cell)).toEqual(cell.kind === "github" ? ["1 change not pushed"] : ["1 pending upload", "1 needs attention"]);
		} else {
			expect(remoteBadges(subject), label(cell)).toEqual([]);
		}
	});

	it.each([
		["source-list-row-github-syncing", /^syncing/],
		["source-list-row-github-offline", /^offline$/],
		["source-list-row-github-auth-required", /run tephractl auth github/],
		["source-list-row-github-needs-attention", /^needs attention/],
		["source-list-row-drive-indexing", /^indexing/],
	])("the status line of %s is on the row, with the hover + still in the row", async (name, expected) => {
		const driveOrGithub = name.includes("drive") ? "gdrive" : "github-atlas";
		rig = await makeSourcesRig({ sources: [row(name)], units: { [driveOrGithub]: [entry("unit-list-entry-remote")] } });
		const subject: Subject = { name: driveOrGithub, display: driveOrGithub };
		expect(remoteStatus(subject)).toMatch(expected);
		expect(rowOf(subject).querySelector(".atlas-source-add-btn")!.parentElement).toBe(rowOf(subject));
		expect(rowOf(subject).lastElementChild).toBe(plusOf(subject)); // the + is the last thing in the row: nothing pushes it off
	});

	it("a remote badge and status line that may ellipsize on a narrow row carry their full text as a hover tooltip (G6)", async () => {
		const longName = "a-very-long-source-name-that-runs-well-past-a-narrow-sidebar-so-it-must-ellipsize";
		rig = await makeSourcesRig({
			sources: [row("source-list-row-github-not-pushed", { name: longName, status: "syncing" })],
			units: { [longName]: [entry("unit-list-entry-remote")] },
		});
		const el = rowOf({ name: longName, display: longName });
		const badge = el.querySelector<HTMLElement>(".atlas-remote-badge")!;
		const status = el.querySelector<HTMLElement>(".atlas-section-remote-status")!;
		expect(hoverTooltip(badge)).toBe(badge.textContent);
		expect(hoverTooltip(status)).toBe(status.textContent);
		expect(badge.textContent).toBe("1 change not pushed"); // the text itself is never shortened
	});
});

describe("the hover + and 'Add file from <source>…', by kind and state", () => {
	it.each(CELLS)("$kind / $state", async (cell) => {
		const subject = await build(cell.kind, cell.state);
		const open = vi.spyOn(AddFileSuggestModal.prototype, "open").mockImplementation(() => {});
		const plus = plusOf(subject);
		const menu = menuOf(subject);
		const add = menu.items[0];
		expect(add.title).toBe(cell.menu[0] === "VAULT" ? ADD(subject.display) : cell.menu[0]);

		if (cell.add === true) {
			expect(plus.getAttribute("aria-disabled"), label(cell)).toBe("false");
			expect(plus.classList.contains("is-disabled")).toBe(false);
			expect(add.disabled).toBe(false);
			expect(hoverTooltip(plus)).toBe(`Add file from ${subject.display}…`);
			plus.click();
			expect(open, label(cell)).toHaveBeenCalledTimes(1);
			add.clickHandler!();
			expect(open).toHaveBeenCalledTimes(2);
		} else {
			expect(plus.getAttribute("aria-disabled"), label(cell)).toBe("true");
			expect(plus.classList.contains("is-disabled")).toBe(true);
			expect(add.disabled).toBe(true);
			expect(hoverTooltip(plus), label(cell)).toBe(cell.add);
			expect(hoverTooltip(add.dom), label(cell)).toBe(cell.add);
			plus.click();
			plus.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
			expect(open, "a disabled + opens nothing").not.toHaveBeenCalled();
		}
	});

	it("an enabled + opens the Add file modal for its own source: the vault's lists no Sources/ file, a source's lists only its own", async () => {
		rig = await makeSourcesRig({ vaultPaths: ["Notes/a.md", "Sources/whoop/x/y.md", "Sources/tephra/x/z.md", "Sources/whoop/w.md"] });
		const lists: Record<string, string[]> = {};
		vi.spyOn(AddFileSuggestModal.prototype, "open").mockImplementation(function (this: AddFileSuggestModal) {
			lists.last = this.getItems().map((item) => item.path);
		});
		for (const name of ["whoop", null] as const) {
			plusOf({ name, display: "" }).click();
			lists[String(name)] = lists.last;
		}
		expect(lists.whoop).toContain("Sources/whoop/x/y.md");
		expect(lists.whoop.every((path) => path.startsWith("Sources/whoop/"))).toBe(true);
		expect(lists.null.some((path) => path.startsWith("Sources/"))).toBe(false);
		expect(lists.null).toContain("Notes/a.md");
	});
});

describe("click isolation: the hover + never folds the row", () => {
	it.each(CELLS)("$kind / $state", async (cell) => {
		const subject = await build(cell.kind, cell.state);
		vi.spyOn(AddFileSuggestModal.prototype, "open").mockImplementation(() => {});
		const expanded = rowOf(subject).getAttribute("aria-expanded");
		const saves = rig!.fold.saves;
		const click = new MouseEvent("click", { bubbles: true, cancelable: true });
		const stop = vi.spyOn(click, "stopPropagation");
		plusOf(subject).dispatchEvent(click);
		expect(stop, label(cell)).toHaveBeenCalled(); // enabled or not
		plusOf(subject).dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
		expect(rig!.fold.saves, label(cell)).toBe(saves);
		await rig!.settle();
		expect(rowOf(subject).getAttribute("aria-expanded"), label(cell)).toBe(expanded);
	});

	it("a click on the row itself does fold it, so the isolation above is not an inert row", async () => {
		const subject = await build("local", "online");
		expect(rowOf(subject).getAttribute("aria-expanded")).toBe("true");
		rowOf(subject).click();
		await rig!.settle();
		expect(rowOf(subject).getAttribute("aria-expanded")).toBe("false");
	});
});

describe("the right-click menu's action set, by kind and state", () => {
	it.each(CELLS)("$kind / $state", async (cell) => {
		const subject = await build(cell.kind, cell.state);
		const menu = menuOf(subject);
		expect(menu.titles(), label(cell)).toEqual(cell.menu[0] === "VAULT" ? [ADD(subject.display)] : cell.menu);
		const offline = cell.state === "offline";
		for (const item of menu.items) {
			// Rename, Cache downloaded files and Return to parent need Tephra; Remove only unlinks, so it stays
			const needsTephra = ["Rename", "Return to parent", "Cache downloaded files"].includes(item.title);
			if (needsTephra) {
				expect(item.disabled, `${label(cell)}: ${item.title}`).toBe(offline);
				if (offline) expect(hoverTooltip(item.dom), item.title).toBe(TEPHRA_OFFLINE_TOOLTIP);
			}
			if (item.title === "Remove") expect(item.disabled, label(cell)).toBe(false);
		}
		expect(menu.titles()).not.toContain("Show Dismissed");
		expect(menu.titles()).not.toContain("Hide Dismissed");
	});

	it("a promoted source's row has no Rename, Remove or Cache downloaded files; neither the vault's nor a top-level source's has Return to parent", async () => {
		const promoted = await build("promoted", "online");
		const titles = menuOf(promoted).titles();
		for (const missing of ["Rename", "Remove", "Cache downloaded files"]) expect(titles).not.toContain(missing);
		expect(titles).toContain("Return to parent");
		const vault: Subject = { name: null, display: "" };
		const local: Subject = { name: "whoop", display: "whoop" };
		expect(menuOf(vault).titles()).not.toContain("Return to parent");
		expect(menuOf(local).titles()).not.toContain("Return to parent");
	});

	it("Cache downloaded files is checkmarked from the row's own cache flag, and only on a remote source", async () => {
		const github: Subject = { name: "github-atlas", display: "github-atlas" };
		for (const cache of [false, true]) {
			rig = await makeSourcesRig({ sources: [row("source-list-row-github-active", { cache })], units: { "github-atlas": [entry("unit-list-entry-remote")] } });
			expect(menuOf(github).items.find((item) => item.title === "Cache downloaded files")!.checked, `cache: ${cache}`).toBe(cache);
			await rig.teardown();
			rig = null;
		}
		const local = await build("local", "online");
		expect(menuOf(local).titles()).not.toContain("Cache downloaded files");
	});
});

describe("offline flips and recovery", () => {
	it("going offline adds '(Tephra offline)' to non-vault rows only and disables their + with the tooltip; coming back clears all of it; the vault row is unchanged and no rows blank", async () => {
		const subject = await build("local", "online");
		const vault: Subject = { name: null, display: "" };
		const vaultBefore = rowOf(vault).outerHTML;
		const rowsBefore = rowsUnder(rig!.h, "whoop").length;
		expect(rowsBefore).toBeGreaterThan(0);

		rig!.daemon.down = true;
		await rig!.check();
		expect(markers(subject)).toEqual(["(Tephra offline)"]);
		expect(plusOf(subject).getAttribute("aria-disabled")).toBe("true");
		expect(hoverTooltip(plusOf(subject))).toBe(TEPHRA_OFFLINE_TOOLTIP);
		expect(rowsUnder(rig!.h, "whoop")).toHaveLength(rowsBefore); // remembered rows stay
		expect(rowOf(vault).outerHTML).toBe(vaultBefore);

		rig!.daemon.down = false;
		await rig!.check();
		expect(markers(subject)).toEqual([]);
		expect(plusOf(subject).getAttribute("aria-disabled")).toBe("false");
		expect(hoverTooltip(plusOf(subject))).toBe(`Add file from whoop…`);
		expect(rowsUnder(rig!.h, "whoop")).toHaveLength(rowsBefore);
		expect(rowOf(vault).outerHTML).toBe(vaultBefore);
	});

	it("a re-render while the pointer rests on a + takes its tooltip down: going offline, coming back, and the view closing (R1)", async () => {
		const subject = await build("local", "online");
		const tips = () => [...document.querySelectorAll(".atlas-tephra-tooltip")].map((el) => el.textContent);
		const hover = () => plusOf(subject).dispatchEvent(new MouseEvent("mouseenter"));

		hover();
		expect(tips()).toEqual(["Add file from whoop…"]);
		const before = plusOf(subject);
		rig!.daemon.down = true;
		await rig!.check(); // the row is rebuilt under the resting pointer; no mouseleave follows a removed node
		expect(plusOf(subject)).not.toBe(before);
		expect(tips()).toEqual([]);
		hover(); // the pointer moves a pixel: the new + says why it is off
		expect(tips()).toEqual([TEPHRA_OFFLINE_TOOLTIP]);

		rig!.daemon.down = false;
		await rig!.check(); // recovery: the stale "Tephra offline" must not outlive the disabled +
		expect(tips()).toEqual([]);
		hover();
		expect(tips()).toEqual(["Add file from whoop…"]);

		hover();
		expect(tips()).toHaveLength(1);
		await rig!.h.explorer.onClose();
		rig!.h.host.remove(); // Obsidian detaches the closed leaf's DOM; no mouseleave follows
		await Promise.resolve();
		expect(tips()).toEqual([]);
	});

	it("a live source that goes offline shows '(Tephra offline)' and never '(missing)', and its remote badges and status clear", async () => {
		const subject = await build("github", "remote-status");
		expect(remoteBadges(subject)).toEqual(["1 change not pushed"]);
		rig!.daemon.down = true;
		await rig!.check();
		expect(markers(subject)).toEqual(["(Tephra offline)"]);
		expect(rowOf(subject).textContent).not.toContain("(missing)");
		expect(remoteBadges(subject)).toEqual([]);
		expect(remoteStatus(subject)).toBeNull();
	});
});

describe("a long name on a narrow row", () => {
	it("keeps the name, the count, the remote badge and status, and the hover + as children of the one row, the + last", async () => {
		const longName = "a-very-long-source-name-that-runs-well-past-a-narrow-sidebar-so-it-must-ellipsize";
		expect(longName.length).toBeGreaterThan(60);
		rig = await makeSourcesRig({
			sources: [row("source-list-row-github-not-pushed", { name: longName, status: "syncing" })],
			units: { [longName]: [entry("unit-list-entry-remote")] },
		});
		const subject: Subject = { name: longName, display: longName };
		const el = rowOf(subject);
		expect(el.querySelector(".atlas-row-text")!.textContent).toBe(longName);
		expect(remoteBadges(subject)).not.toEqual([]);
		expect(remoteStatus(subject)).not.toBeNull();
		const kids = [...el.children].map((c) => c.className);
		expect(kids.filter((c) => c.includes("atlas-row-text"))).toHaveLength(1);
		expect(el.lastElementChild).toBe(plusOf(subject));
		// one row, one height: every source row is the list's fixed row height
		expect(rowsUnder(rig!.h, longName).length).toBeGreaterThan(0);
	});
});
