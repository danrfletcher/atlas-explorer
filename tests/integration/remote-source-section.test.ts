import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, Platform } from "obsidian";
import { makeSourcesRig, rowByKey, rowsUnder, sectionEl, sectionRows, sectionTitles, sourceRowEl, type FakeSourceRow, type SourcesRig } from "../sources-explorer-fixture";
import { unitRefKey } from "../../src/types";
import { promoteOffer } from "../../src/promote-ui";
import { PROMOTE_IN_PROGRESS } from "../../src/source-promote";
import { TEPHRA_OFFLINE_TOOLTIP } from "../../src/menu-item-tooltip";
import { fixture } from "../remote-fixtures";
import { SourceActions } from "../../src/source-actions";
import { unsentWorkOf } from "../../src/remote-client";

// PR-13 (G14, E1, E6, E12, G16): the real explorer, `TephraClient` and `TephraConnection` over a stand-in Tephra
// that answers over HTTP (127.0.0.1, random port, bearer token) with the part-3 fixtures as its `source.list` rows
// and `unit.list` entries. `push()` is a `graph:changed` frame on the push channel.

let rig: SourcesRig | null = null;
afterEach(async () => {
	vi.restoreAllMocks();
	await rig?.teardown();
	rig = null;
});

const row = (name: string, over: Record<string, unknown> = {}): FakeSourceRow => ({ ...fixture(name).row, ...over }) as FakeSourceRow;
const entry = (name: string, over: Record<string, unknown> = {}) => ({ ...fixture(name).entry, ...over });
const headerOf = (r: SourcesRig, source: string) => sectionEl(r.h, source).querySelector<HTMLElement>(".atlas-section-header")!;
const badges = (r: SourcesRig, source: string) => [...headerOf(r, source).querySelectorAll(".atlas-remote-badge")].map((b) => b.textContent);
const statusLine = (r: SourcesRig, source: string) => headerOf(r, source).querySelector(".atlas-section-remote-status")?.textContent ?? null;
const rowsOf = (r: SourcesRig, source: string) => sectionRows(sectionEl(r.h, source));

async function github(over: Partial<Parameters<typeof makeSourcesRig>[0]> = {}) {
	return makeSourcesRig({
		sources: [row("source-list-row-github-active")],
		units: { "github-atlas": [entry("unit-list-entry-remote", { id: "@github-atlas:README.md", name: "README.md", rel_path: "README.md", title: "README" }), entry("unit-list-entry-pinned", { id: "@github-atlas:docs/", name: "docs", rel_path: "docs", kind: "folder", pinned: true })] },
		...over,
	});
}

describe("a GitHub source section", () => {
	it("lists the files Tephra lists, not downloaded, with no badge on a clean header (shot 1)", async () => {
		rig = await github();
		expect(sectionTitles(rig.h)).toContain("[github-atlas]");
		expect(rowsOf(rig, "github-atlas").join("|")).toContain("README");
		expect(rowsOf(rig, "github-atlas").join("|")).toContain("docs");
		expect(badges(rig, "github-atlas")).toEqual([]);
		expect(statusLine(rig, "github-atlas")).toBeNull();
		expect(new Set(rig.daemon.requests.map((r) => r.method))).toEqual(new Set(["source.list", "unit.list"]));
		// listing is a read: Atlas asked for names, never for a download, pin or fetch
		expect(rig.daemon.requests.filter((r) => /fetch|pin|set_cache/.test(r.method))).toEqual([]);
	});

	it("shows the not-downloaded state on a row and 'kept downloaded' on a pinned folder", async () => {
		rig = await github();
		const readme = [...sectionEl(rig.h, "github-atlas").querySelectorAll<HTMLElement>(".atlas-row")].find((el) => el.textContent?.includes("README"))!;
		expect(readme.dataset.remoteState).toBe("remote");
		expect(readme.textContent).toContain("not downloaded");
		const docs = [...sectionEl(rig.h, "github-atlas").querySelectorAll<HTMLElement>(".atlas-row")].find((el) => el.textContent?.includes("docs"))!;
		expect(docs.textContent).toContain("kept downloaded");
	});

	it("a graph:changed that carries a new count updates the header: '1 change not pushed' (shot 4), then gone", async () => {
		rig = await github();
		rig.daemon.sources = [row("source-list-row-github-not-pushed")];
		await rig.push({ source: "github-atlas", paths: [] });
		expect(badges(rig, "github-atlas")).toEqual(["1 change not pushed"]);
		rig.daemon.sources = [row("source-list-row-github-not-pushed", { not_pushed: 3, behind: 2 })];
		await rig.push({ source: "github-atlas", paths: [] });
		expect(badges(rig, "github-atlas")).toEqual(["3 changes not pushed", "behind by 2"]);
		rig.daemon.sources = [row("source-list-row-github-active")];
		await rig.check();
		expect(badges(rig, "github-atlas")).toEqual([]);
	});

	it("clicking a badge does nothing beyond the header's own collapse (F4: no resolve action, no call)", async () => {
		rig = await github({ sources: [row("source-list-row-github-not-pushed")] });
		const before = rig.daemon.requests.length;
		headerOf(rig, "github-atlas").querySelector<HTMLElement>(".atlas-remote-badge")!.click();
		await rig.settle();
		expect(rig.daemon.requests.slice(before).filter((r) => r.method !== "unit.list" && r.method !== "source.list")).toEqual([]);
	});

	it("every source status: the line the header shows", async () => {
		const cases: Array<[string, Record<string, unknown>, RegExp]> = [
			["source-list-row-github-syncing", {}, /^syncing/],
			["source-list-row-github-offline", {}, /^offline$/],
			["source-list-row-github-auth-required", {}, /run tephractl auth github/],
			["source-list-row-github-needs-attention", {}, /^needs attention/],
		];
		for (const [name, over, expected] of cases) {
			rig = await github({ sources: [row(name, over)] });
			expect(statusLine(rig, "github-atlas"), name).toMatch(expected);
			expect(rowsOf(rig, "github-atlas").length, `${name}: files still listed`).toBeGreaterThan(0);
			await rig.teardown();
			rig = null;
		}
	});
});

describe("a Drive source section", () => {
	const driveUnits = { gdrive: [entry("unit-list-entry-needs-attention"), entry("unit-list-entry-pending-upload")] };

	it("'1 pending upload' and '1 needs attention' on the header, and the row states with Tephra's reason as the tooltip (shot 6)", async () => {
		rig = await makeSourcesRig({ sources: [row("source-list-row-drive-needs-attention", { pending_upload: 1 })], units: driveUnits });
		expect(badges(rig, "gdrive")).toEqual(["1 pending upload", "1 needs attention"]);
		const attention = sectionEl(rig.h, "gdrive").querySelector<HTMLElement>('.atlas-row[data-remote-state="needs_attention"]')!;
		expect(attention.querySelector(".atlas-remote-state")!.textContent).toBe("needs attention");
		expect(attention.querySelector(".atlas-remote-state")!.getAttribute("aria-label")).toBe("changed on Drive");
		const pending = sectionEl(rig.h, "gdrive").querySelector<HTMLElement>('.atlas-row[data-remote-state="pending_upload"]')!;
		expect(pending.textContent).toContain("pending upload");
	});

	it("auth_required names the Google command, and a GitHub-only count never shows", async () => {
		rig = await makeSourcesRig({ sources: [row("source-list-row-drive-active", { status: "auth_required", not_pushed: 4 })], units: { gdrive: [] } });
		expect(statusLine(rig, "gdrive")).toContain("tephractl auth google");
		expect(badges(rig, "gdrive")).toEqual([]);
	});

	it("E12: a few hundred files list in one unit.list and trigger nothing else", async () => {
		const many = Array.from({ length: 400 }, (_, i) => entry("unit-list-entry-remote", { id: `@gdrive:f${i}.md`, name: `f${i}.md`, rel_path: `f${i}.md` }));
		rig = await makeSourcesRig({ sources: [row("source-list-row-drive-active")], units: { gdrive: many } });
		expect(sectionEl(rig.h, "gdrive").querySelector(".atlas-count-badge")?.textContent).toBe("400");
		expect(rig.daemon.requests.filter((r) => !["source.list", "unit.list"].includes(r.method))).toEqual([]);
	});
});

describe("offline and back (E1)", () => {
	it("Tephra stops: counts go, '(Tephra offline)' shows, the files stay listed; back online they return", async () => {
		rig = await github({ sources: [row("source-list-row-github-not-pushed")] });
		expect(badges(rig, "github-atlas")).toEqual(["1 change not pushed"]);
		rig.daemon.down = true;
		await rig.check();
		expect(rig.h.panel().textContent).toContain("(Tephra offline)");
		expect(badges(rig, "github-atlas")).toEqual([]);
		expect(statusLine(rig, "github-atlas")).toBeNull();
		expect(rig.h.panel().querySelectorAll(".atlas-remote-state")).toHaveLength(0); // no stale per-row state either
		rig.daemon.down = false;
		await rig.check();
		expect(rig.h.panel().textContent).not.toContain("(Tephra offline)");
		expect(badges(rig, "github-atlas")).toEqual(["1 change not pushed"]);
	});

	it("a source Tephra reports offline still lists its files; no badge claims what the last answer did not give", async () => {
		rig = await github({ sources: [row("source-list-row-github-offline")] });
		expect(statusLine(rig, "github-atlas")).toBe("offline");
		expect(rowsOf(rig, "github-atlas").join("|")).toContain("README");
		expect(badges(rig, "github-atlas")).toEqual([]);
	});
});

describe("E6: a remote source added or removed with tephractl", () => {
	it("appears at graph:changed with its badges, and goes with it (the removal fixture's frame)", async () => {
		rig = await makeSourcesRig({ sources: [], units: {} });
		expect(sectionTitles(rig.h).some((t) => t.startsWith("[github"))).toBe(false);
		rig.daemon.sources = [row("source-list-row-github-not-pushed")];
		rig.daemon.units = { "github-atlas": [entry("unit-list-entry-remote", { id: "@github-atlas:README.md", name: "README.md", rel_path: "README.md" })] };
		await rig.push(fixture("graph-changed-a-remote-change").notification.params);
		expect(sectionTitles(rig.h)).toContain("[github-atlas]");
		expect(badges(rig, "github-atlas")).toEqual(["1 change not pushed"]);
		rig.daemon.sources = [];
		await rig.push(fixture("graph-changed-a-source-removed").notification.params);
		expect(sectionTitles(rig.h)).not.toContain("[github-atlas]");
	});
});

describe("the rig's check() waits for a check it did not start", () => {
	it("a check asked for while another runs is queued behind it; check() returns only after both and the render they queue", async () => {
		rig = await makeSourcesRig({ sources: [], units: {} });
		const r = rig;
		await r.check(); // the push channel opening's own check may still be running: the two below must be the gated ones
		let releaseFirst!: () => void;
		let releaseSecond!: () => void;
		r.daemon.gate = new Promise<void>((resolve) => (releaseFirst = resolve));
		void r.connection.check(); // in flight, held at the gate (as the push channel opening's check can be)
		r.connection.requestCheck(); // a push now: queued to run the moment the first ends
		setTimeout(() => {
			r.daemon.gate = new Promise<void>((resolve) => (releaseSecond = resolve)); // holds the queued check
			releaseFirst(); // the first is answered with no sources: the same as before, so nothing renders
		}, 20);
		setTimeout(() => {
			r.daemon.sources = [row("source-list-row-github-not-pushed")];
			r.daemon.units = { "github-atlas": [entry("unit-list-entry-remote", { id: "@github-atlas:README.md", name: "README.md", rel_path: "README.md" })] };
			releaseSecond(); // well after the ticks a check() that only joined the first one would wait
		}, 60);
		await r.check();
		expect(r.connection.isChecking()).toBe(false);
		expect(sectionTitles(r.h)).toContain("[github-atlas]");
	});
});

describe("G16: with the toggle off none of it exists", () => {
	/** Everything that makes the explorer ask Tephra for something, as the user and Tephra would drive it: a source now
	 * has unpushed changes, a check, a `graph:changed` push, a requested check (focus), a Tephra refresh and a render. */
	async function drive(r: SourcesRig): Promise<void> {
		r.daemon.sources = [row("source-list-row-github-not-pushed")];
		await r.check();
		await r.push({ source: "github-atlas", paths: [] });
		r.connection.requestCheck(); // what a focus or an add/remove asks for
		(r.h.explorer as unknown as { refreshForTephra(): void }).refreshForTephra();
		await r.settle();
		await (r.h.explorer as unknown as { render(): Promise<void> }).render();
		await r.settle();
	}
	const methodsSent = (r: SourcesRig) => [...new Set(r.daemon.requests.map((req) => req.method))].sort();

	it("no remote header, no badge, and of everything Tephra could be asked only the rig's own source.list is sent", async () => {
		rig = await github({ settings: { tephraEnabled: false } });
		await drive(rig);
		expect(rig.h.panel().querySelector(".atlas-remote-badge")).toBeNull();
		expect(rig.h.panel().querySelector(".atlas-inbox-source")).toBeNull();
		// The rig starts a connection whatever the toggle says (`main.ts` has none then), so `source.list` goes out,
		// any number of times. Nothing this PR adds may: no unit.list, unit.fetch, unit.pin, source.set_cache, cache.*.
		expect(methodsSent(rig)).toEqual(["source.list"]);
	});

	it("control: the same drive with the toggle on does ask for units and shows the badge", async () => {
		rig = await github();
		await drive(rig);
		expect(badges(rig, "github-atlas")).toEqual(["1 change not pushed"]);
		expect(methodsSent(rig)).toEqual(["source.list", "unit.list"]);
	});
});

// Atlas-28 (G6, E8): a remote source is a root row of the single Inbox: its icon, its right-click menu, and, unfolded,
// its child rows keep what they had as a section's rows.
describe("Atlas-28: a remote source's root row and its unfolded child rows", () => {
	const menuOn = (el: HTMLElement): Menu => {
		let built: Menu | undefined;
		const show = vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
			built = this;
		} as never);
		el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
		show.mockRestore();
		return built!;
	};
	const iconOf = (r: SourcesRig, source: string) => sourceRowEl(r.h, source)!.querySelector<HTMLElement>(".atlas-source-icon")!.dataset.icon;
	const childNamed = (r: SourcesRig, source: string, text: string) => rowsUnder(r.h, source).find((el) => el.textContent?.includes(text))!;

	it("a GitHub source has the github icon and a Drive source the cloud icon", async () => {
		rig = await github();
		expect(iconOf(rig, "github-atlas")).toBe("github");
		await rig.teardown();
		rig = await makeSourcesRig({ sources: [row("source-list-row-drive-active")], units: { gdrive: [entry("unit-list-entry-remote")] } });
		expect(iconOf(rig, "gdrive")).toBe("cloud");
	});

	it("the badges and status line sit on the source row and follow a graph:changed, without a manual check", async () => {
		rig = await github();
		const rowEl = () => sourceRowEl(rig!.h, "github-atlas")!;
		expect(rowEl().querySelectorAll(".atlas-remote-badge")).toHaveLength(0);
		rig.daemon.sources = [row("source-list-row-github-not-pushed", { not_pushed: 3, behind: 2 })];
		await rig.push({ source: "github-atlas", paths: [] });
		expect([...rowEl().querySelectorAll(".atlas-remote-badge")].map((b) => b.textContent)).toEqual(["3 changes not pushed", "behind by 2"]);
		rig.daemon.sources = [row("source-list-row-github-syncing")];
		await rig.push({ source: "github-atlas", paths: [] });
		expect(rowEl().querySelectorAll(".atlas-remote-badge")).toHaveLength(0);
		expect(rowEl().querySelector(".atlas-section-remote-status")!.textContent).toMatch(/^syncing/);
	});

	it("Cache downloaded files on the source row's menu sends source.set_cache with the opposite of the row's flag", async () => {
		rig = await github({ sources: [row("source-list-row-github-active", { cache: false })], remoteServices: true });
		const item = menuOn(sourceRowEl(rig.h, "github-atlas")!).items.find((i) => i.title === "Cache downloaded files")!;
		expect(item.checked).toBe(false);
		expect(item.disabled).toBe(false);
		item.clickHandler!();
		await vi.waitFor(() => expect(rig!.daemon.requests.filter((r) => r.method === "source.set_cache")).toHaveLength(1));
		expect(rig.daemon.requests.find((r) => r.method === "source.set_cache")!.params).toMatchObject({ name: "github-atlas", cache: true });
	});

	it("an unfolded source's child rows keep their state badges, Keep downloaded, and draggable=false on a file not downloaded", async () => {
		rig = await github({ remoteServices: true });
		const readme = childNamed(rig, "github-atlas", "README");
		const docs = childNamed(rig, "github-atlas", "docs");
		expect(readme.dataset.remoteState).toBe("remote");
		expect(readme.textContent).toContain("not downloaded");
		expect(readme.getAttribute("draggable")).toBe("false"); // a file that is not on disk can't be placed
		expect(docs.textContent).toContain("kept downloaded");
		const keep = (el: HTMLElement) => menuOn(el).items.find((i) => i.title === "Keep downloaded");
		expect(keep(readme)).toMatchObject({ checked: false, disabled: false });
		expect(keep(docs)).toMatchObject({ checked: true, disabled: false });
	});

	it("a child row's state badges: pending upload, needs attention and not pushed show on its row, with Tephra's reason on hover", async () => {
		rig = await makeSourcesRig({
			sources: [row("source-list-row-drive-needs-attention", { pending_upload: 1 })],
			units: { gdrive: [entry("unit-list-entry-needs-attention"), entry("unit-list-entry-pending-upload"), entry("unit-list-entry-not-pushed")] },
		});
		const states = rowsUnder(rig.h, "gdrive").map((el) => el.dataset.remoteState);
		expect(states).toEqual(expect.arrayContaining(["needs_attention", "pending_upload", "not_pushed"]));
		const attention = rowsUnder(rig.h, "gdrive").find((el) => el.dataset.remoteState === "needs_attention")!;
		expect(attention.querySelector(".atlas-remote-state")!.textContent).toBe("needs attention");
		expect(attention.querySelector(".atlas-remote-state")!.getAttribute("aria-label")).toBe("changed on Drive");
	});

	it("an entry Tephra refused to fetch as not_fetchable (a Google Doc) offers no Keep downloaded; the same row before that does", async () => {
		rig = await makeSourcesRig({
			remoteServices: true,
			sources: [row("source-list-row-drive-active")],
			units: { gdrive: [entry("unit-list-entry-remote", { id: "@gdrive:Notes.gdoc", name: "Notes.gdoc", rel_path: "Notes.gdoc", title: "Notes", not_fetchable: true })] },
		});
		const child = childNamed(rig, "gdrive", "Notes");
		expect(child).toBeDefined();
		expect(menuOn(child).items.find((i) => i.title === "Keep downloaded")).toBeDefined();
		(rig.plugin.remote as { opener: { unfetchable: Set<string> } }).opener.unfetchable.add("@gdrive:Notes.gdoc"); // what a refused unit.fetch records
		expect(menuOn(child).items.find((i) => i.title === "Keep downloaded")).toBeUndefined();
	});
});

// E7: the whole-account add replaced the single-repo and single-folder add dialogs, but sources registered with
// `tephractl source add github <name> owner/repo --branch ...` / `source add drive <name> <folder>` are still
// listed by `source.list` (with `repo` set, and `branch` for GitHub) and must work as they did.
describe("E7: single-repo GitHub and single-folder Drive sources added with tephractl still work", () => {
	const menuOn = (el: HTMLElement): Menu => {
		let built: Menu | undefined;
		const show = vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
			built = this;
		} as never);
		el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
		show.mockRestore();
		return built!;
	};
	const unitsFor = {
		"github-atlas": [entry("unit-list-entry-remote", { id: "@github-atlas:README.md", name: "README.md", rel_path: "README.md", title: "README" }), entry("unit-list-entry-pinned", { id: "@github-atlas:docs/", name: "docs", rel_path: "docs", kind: "folder", pinned: true })],
		gdrive: [entry("unit-list-entry-remote", { id: "@gdrive:Plan.md", name: "Plan.md", rel_path: "Plan.md", title: "Plan" })],
	};
	const singles = () => [row("source-list-row-github-active"), row("source-list-row-drive-pending-upload")];

	it("both list as source rows with their icon, badges and files; the row carries the single repo / folder as Tephra sent it", async () => {
		const fixtures = singles();
		expect(fixtures[0]).toMatchObject({ repo: "danrfletcher/atlas", branch: "main", path: "github:danrfletcher/atlas" });
		expect(fixtures[1]).toMatchObject({ kind: "drive", path: expect.stringMatching(/^drive:/) });
		rig = await makeSourcesRig({ sources: [fixtures[0], row("source-list-row-drive-pending-upload", { pending_upload: 1 })], units: unitsFor, remoteServices: true });
		expect(sectionTitles(rig.h)).toEqual(expect.arrayContaining(["[github-atlas]", "[gdrive]"]));
		expect(sourceRowEl(rig.h, "github-atlas")!.querySelector<HTMLElement>(".atlas-source-icon")!.dataset.icon).toBe("github");
		expect(sourceRowEl(rig.h, "gdrive")!.querySelector<HTMLElement>(".atlas-source-icon")!.dataset.icon).toBe("cloud");
		expect(rowsUnder(rig.h, "github-atlas").map((el) => el.dataset.remoteState)).toContain("remote");
		expect([...sourceRowEl(rig.h, "gdrive")!.querySelectorAll(".atlas-remote-badge")].map((b) => b.textContent)).toEqual(["1 pending upload"]);
	});

	it("Keep downloaded on a single-repo file pins it (unit.pin) and on the pinned folder unpins it (unit.unpin)", async () => {
		rig = await makeSourcesRig({
			sources: singles(),
			units: unitsFor,
			remoteServices: true,
			methods: {
				"unit.pin": () => ({ result: fixture("unit-pin").response.result }),
				"unit.unpin": () => ({ result: fixture("unit-unpin").response.result }),
			},
		});
		const child = (text: string) => rowsUnder(rig!.h, "github-atlas").find((el) => el.textContent?.includes(text))!;
		menuOn(child("README")).items.find((i) => i.title === "Keep downloaded")!.clickHandler!();
		await vi.waitFor(() => expect(rig!.daemon.requests.filter((r) => r.method === "unit.pin")).toHaveLength(1));
		expect(rig.daemon.requests.find((r) => r.method === "unit.pin")!.params).toMatchObject({ unit: "@github-atlas:README.md" });
		menuOn(child("docs")).items.find((i) => i.title === "Keep downloaded")!.clickHandler!();
		await vi.waitFor(() => expect(rig!.daemon.requests.filter((r) => r.method === "unit.unpin")).toHaveLength(1));
		expect(rig.daemon.requests.find((r) => r.method === "unit.unpin")!.params).toMatchObject({ unit: "@github-atlas:docs/" });
	});

	it("Cache downloaded files is on the single-folder Drive row's menu and sends source.set_cache", async () => {
		rig = await makeSourcesRig({ sources: [row("source-list-row-drive-active", { cache: false })], units: { gdrive: unitsFor.gdrive }, remoteServices: true });
		const item = menuOn(sourceRowEl(rig.h, "gdrive")!).items.find((i) => i.title === "Cache downloaded files")!;
		expect(item.checked).toBe(false);
		item.clickHandler!();
		await vi.waitFor(() => expect(rig!.daemon.requests.filter((r) => r.method === "source.set_cache")).toHaveLength(1));
		expect(rig.daemon.requests.find((r) => r.method === "source.set_cache")!.params).toMatchObject({ name: "gdrive", cache: true });
	});

	it("Remove on a single-repo row confirms, then sends source.unregister {name}; on a single-folder row with unsent work it asks a second time and only then sends force", async () => {
		const unsent = fixture("source-unregister-refused-unsent-work").response.error;
		let drive = 0;
		rig = await makeSourcesRig({
			sources: singles(),
			units: unitsFor,
			remoteServices: true,
			methods: {
				"source.unregister": (params) => {
					const { name, force } = params as { name: string; force?: boolean };
					if (name === "gdrive" && !force && drive++ === 0) return { error: unsent };
					return { result: null };
				},
			},
		});
		const confirms: Array<{ message: string; label: string; run: () => void }> = [];
		const removeLink = vi.fn(async () => "removed" as const);
		rig.plugin.sourceActions = new SourceActions({
			app: rig.plugin.app,
			getConnection: () => rig!.connection,
			pickFolder: async () => null,
			getVaultPath: () => "/vault",
			fs: { lstat: async () => undefined, readdir: async () => [] } as never,
			realpath: async (p: string) => p,
			sourcesFolder: { removeSource: removeLink },
			confirm: (message, label, run) => void confirms.push({ message, label, run }),
			notify: () => {},
		});
		const unregisters = () => rig!.daemon.requests.filter((r) => r.method === "source.unregister").map((r) => r.params);

		menuOn(sourceRowEl(rig.h, "github-atlas")!).items.find((i) => i.title === "Remove")!.clickHandler!();
		expect(confirms).toHaveLength(1);
		expect(confirms[0].message).toContain("Nothing on GitHub is touched");
		expect(unregisters()).toEqual([]);
		confirms[0].run();
		await vi.waitFor(() => expect(removeLink).toHaveBeenCalledTimes(1));
		expect(unregisters()).toEqual([{ name: "github-atlas" }]);

		menuOn(sourceRowEl(rig.h, "gdrive")!).items.find((i) => i.title === "Remove")!.clickHandler!();
		confirms[1].run();
		await vi.waitFor(() => expect(confirms).toHaveLength(3));
		expect(confirms[2].label).toBe("Remove anyway");
		expect(unregisters()).toEqual([{ name: "github-atlas" }, { name: "gdrive" }]); // nothing forced yet
		confirms[2].run();
		await vi.waitFor(() => expect(removeLink).toHaveBeenCalledTimes(2));
		expect(unregisters()[2]).toEqual({ name: "gdrive", force: true });
		expect(unsentWorkOf({ ok: false, reason: "unsent_work", message: "", transport: false, url: null, kind: null, data: unsent.data })).not.toBeNull();
	});
});

// PR-3 (F4, GP3, E1, E5, E7, E8, N2): "Make its own source" on any remote folder row, in the Inbox and in the open
// `RemoteContentsModal`, which follows Tephra's snapshot. The real explorer, `TephraClient`, `TephraConnection`,
// `SourcePromoter` and the real Source name dialog, over the stand-in daemon; its `source.promote` registers the new
// source and (like Tephra's) answers `unit.list` for it. The account's list is NOT edited: what hides a promoted
// folder in its parent is Atlas's own roots sync.
describe("PR-3: Make its own source on a remote folder row (Inbox and RemoteContentsModal)", () => {
	const VAULT = "/Users/dan/Vault";
	const FOLDER_KEY = (path: string) => unitRefKey({ kind: "folder", path });
	const driveRow = () => row("source-list-row-drive-active", { name: "drive", path: "drive:@drive", repo: "@drive" });
	const folderEntry = (source: string, relPath: string, over: Record<string, unknown> = {}) => entry("unit-list-entry-remote", { id: `@${source}:${relPath}/`, name: relPath.split("/").pop(), rel_path: relPath, kind: "folder", ...over });
	const fileEntry = (source: string, relPath: string) => entry("unit-list-entry-remote", { id: `@${source}:${relPath}`, name: relPath.split("/").pop(), rel_path: relPath, kind: "file" });
	/** One `units` map: the top level is what the Inbox lists, and the deeper rows are what the modal lists by prefix. */
	const driveUnits = () => ({
		drive: [folderEntry("drive", "Trips"), folderEntry("drive", "Photos", { pinned: true }), fileEntry("drive", "Plan.md"), folderEntry("drive", "Trips/2026"), folderEntry("drive", "Trips/2025"), fileEntry("drive", "Trips/plan.md"), fileEntry("drive", "Trips/2025/a.md"), fileEntry("drive", "Trips/2026/b.md")],
	});
	const menuOn = (el: HTMLElement): Menu => {
		let built: Menu | undefined;
		const show = vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
			built = this;
		} as never);
		el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
		show.mockRestore();
		return built!;
	};
	const MAKE = "Make its own source";
	const promoteCalls = (r: SourcesRig) => r.daemon.requests.filter((req) => req.method === "source.promote").map((req) => req.params);
	/** What Atlas may ask Tephra in these flows: lists, and the promote. Never a download or a pin (N2). */
	const methodsSent = (r: SourcesRig) => [...new Set(r.daemon.requests.map((req) => req.method))].sort();

	async function accountRig(options: { sources?: FakeSourceRow[]; units?: Record<string, unknown>; dialog?: "auto" | "manual"; typed?: string } = {}): Promise<SourcesRig> {
		let r!: SourcesRig;
		rig = await makeSourcesRig({
			remoteServices: true,
			promote: { vaultPath: VAULT, dialog: options.dialog ?? "auto", typed: options.typed },
			sources: options.sources ?? [driveRow()],
			units: (options.units ?? driveUnits()) as never,
			methods: {
				"source.promote": (params) => {
					const { name, source, folder } = params as { name: string; source: string; folder: string };
					r.daemon.sources = [...r.daemon.sources, { ...driveRow(), name, path: `drive:${name}`, repo: name, parent: source, folder } as FakeSourceRow];
					r.daemon.units = { ...r.daemon.units, [name]: [fileEntry(name, "notes.md")] } as never;
					return { result: { status: "applied", deferred: 0, kind: "drive", name, parent: source, folder, target: folder, files_changed: 0, skipped: 0, units_moved: 0 } };
				},
			},
		});
		r = rig;
		return r;
	}
	/** Opens `RemoteContentsModal` for a folder row of the Inbox the way a user does: the folder icon. */
	async function openModalFor(r: SourcesRig, path: string): Promise<HTMLElement> {
		const before = document.querySelectorAll(".atlas-remote-modal").length;
		const icon = rowByKey(r.h, FOLDER_KEY(path)).querySelector<HTMLElement>(".atlas-module-icon, .atlas-icon");
		icon!.click();
		await vi.waitFor(() => expect(document.querySelectorAll(".atlas-remote-modal").length).toBe(before + 1));
		const content = [...document.querySelectorAll<HTMLElement>(".atlas-remote-modal")].at(-1)!;
		await vi.waitFor(() => expect(content.querySelector(".atlas-remote-row")).not.toBeNull());
		return content;
	}
	const modalRows = (content: HTMLElement) => [...content.querySelectorAll<HTMLElement>(".atlas-remote-row")].map((el) => el.dataset.relPath);
	const modalRow = (content: HTMLElement, relPath: string) => content.querySelector<HTMLElement>(`[data-rel-path="${relPath}"]`)!;
	afterEach(() => {
		document.body.innerHTML = "";
		Platform.isMobile = false;
	});

	describe("Inbox right-click (GP3)", () => {
		it("an undownloaded and a downloaded folder row both offer it, enabled, beside Keep downloaded; a file row does not; the section layout is unchanged (N4)", async () => {
			await accountRig();
			expect(sectionTitles(rig!.h)).toContain("[drive]");
			for (const path of ["Sources/drive/Trips", "Sources/drive/Photos"]) {
				const menu = menuOn(rowByKey(rig!.h, FOLDER_KEY(path)));
				expect(menu.items.map((i) => i.title)).toEqual(expect.arrayContaining(["Keep downloaded", MAKE]));
				expect(menu.items.find((i) => i.title === MAKE)).toMatchObject({ icon: "folder-symlink", disabled: false });
			}
			const plan = [...sectionEl(rig!.h, "drive").querySelectorAll<HTMLElement>(".atlas-row")].find((el) => el.textContent?.includes("Plan"))!;
			expect(menuOn(plan).items.map((i) => i.title)).not.toContain(MAKE);
			expect(sectionRows(sectionEl(rig!.h, "drive"))).toEqual(["Plan.md", "Photos", "Trips"]);
			// the source's own row (a root row) offers Remove, not Make its own source
			expect(menuOn(sourceRowEl(rig!.h, "drive")!).items.map((i) => i.title)).not.toContain(MAKE);
		});

		it("clicking it on an undownloaded folder opens the shared dialog pre-filled for it, then source.promote { name, source, folder } with no unit.fetch, no unit.pin, and a check that hides it in its parent (N2)", async () => {
			await accountRig();
			menuOn(rowByKey(rig!.h, FOLDER_KEY("Sources/drive/Trips"))).items.find((i) => i.title === MAKE)!.clickHandler!();
			await vi.waitFor(() => expect(promoteCalls(rig!)).toHaveLength(1));
			expect(rig!.dialogs[0]).toMatchObject({ prompt: 'Make "Trips" its own source? It will be hidden in drive.', confirmLabel: "Make source", initialValue: "trips" });
			expect(promoteCalls(rig!)).toEqual([{ name: "trips", source: "drive", folder: "Trips" }]);
			await vi.waitFor(() => expect(sectionTitles(rig!.h)).toContain("[trips]"));
			await rig!.settle();
			expect(sectionRows(sectionEl(rig!.h, "drive"))).toEqual(["Plan.md", "Photos"]);
			expect(methodsSent(rig!)).toEqual(["source.list", "source.promote", "unit.list"]);
			expect(rig!.notices).toEqual([]);
		});

		it("a downloaded (kept) folder promotes the same way", async () => {
			await accountRig();
			menuOn(rowByKey(rig!.h, FOLDER_KEY("Sources/drive/Photos"))).items.find((i) => i.title === MAKE)!.clickHandler!();
			await vi.waitFor(() => expect(promoteCalls(rig!)).toEqual([{ name: "photos", source: "drive", folder: "Photos" }]));
			expect(methodsSent(rig!)).not.toContain("unit.fetch");
		});

		it("E1: offline the item is shown but disabled with the Tephra offline tooltip; clicking sends nothing and opens no dialog", async () => {
			await accountRig();
			rig!.daemon.down = true;
			await rig!.check();
			rig!.daemon.requests.length = 0;
			const item = menuOn(rowByKey(rig!.h, FOLDER_KEY("Sources/drive/Trips"))).items.find((i) => i.title === MAKE)!;
			expect(item.disabled).toBe(true);
			document.body.appendChild(item.dom);
			item.dom.dispatchEvent(new MouseEvent("mouseenter"));
			expect(document.querySelector(".atlas-tephra-tooltip")?.textContent).toBe(TEPHRA_OFFLINE_TOOLTIP);
			item.clickHandler!();
			await rig!.settle();
			expect(rig!.dialogs).toEqual([]);
			expect(promoteCalls(rig!)).toEqual([]);
			expect(rig!.notices).toEqual([]);
		});

		it("the in-flight guard: a second click while the dialog is open adds no dialog and no RPC (PROMOTE_IN_PROGRESS)", async () => {
			await accountRig({ dialog: "manual" });
			const click = () => menuOn(rowByKey(rig!.h, FOLDER_KEY("Sources/drive/Trips"))).items.find((i) => i.title === MAKE)!.clickHandler!();
			click();
			await vi.waitFor(() => expect(document.querySelectorAll(".modal input.atlas-name-input")).toHaveLength(1));
			click();
			click();
			await rig!.settle();
			expect(document.querySelectorAll(".modal input.atlas-name-input")).toHaveLength(1);
			expect(rig!.dialogs).toHaveLength(1);
			expect(rig!.notices).toEqual([`Atlas: ${PROMOTE_IN_PROGRESS}.`, `Atlas: ${PROMOTE_IN_PROGRESS}.`]);
			expect(promoteCalls(rig!)).toEqual([]);
			[...document.querySelectorAll<HTMLButtonElement>(".modal button")].find((b) => b.textContent === "Cancel")!.click();
			await rig!.settle();
		});

		it("E7: a folder of a CLI-added single-repo GitHub source and of a single-folder Drive source offers it in the Inbox", async () => {
			await accountRig({
				sources: [row("source-list-row-github-active", { name: "solo", path: "github:danrfletcher/solo", repo: "danrfletcher/solo" }), row("source-list-row-drive-pending-upload", { name: "shared", path: "drive:fld", repo: "fld" })],
				units: { solo: [folderEntry("solo", "docs"), fileEntry("solo", "README.md")], shared: [folderEntry("shared", "Photos")] },
			});
			for (const path of ["Sources/solo/docs", "Sources/shared/Photos"]) {
				expect(menuOn(rowByKey(rig!.h, FOLDER_KEY(path))).items.map((i) => i.title)).toContain(MAKE);
			}
			menuOn(rowByKey(rig!.h, FOLDER_KEY("Sources/solo/docs"))).items.find((i) => i.title === MAKE)!.clickHandler!();
			await vi.waitFor(() => expect(promoteCalls(rig!)).toEqual([{ name: "docs", source: "solo", folder: "docs" }]));
		});

		it("E8: with the toggle off or on mobile nothing is offered", async () => {
			await accountRig();
			const path = "Sources/drive/Trips";
			expect(promoteOffer(rig!.plugin as never, path, "inbox")).toEqual({ offered: true, disabled: false });
			Platform.isMobile = true;
			expect(promoteOffer(rig!.plugin as never, path, "inbox")).toBeNull();
			Platform.isMobile = false;
			rig!.settings.tephraEnabled = false;
			expect(promoteOffer(rig!.plugin as never, path, "inbox")).toBeNull();
		});
	});

	describe("RemoteContentsModal (GP3, E5)", () => {
		it("right-clicking a child folder offers it; Keep downloaded stays; a file row has no Make its own source; rows are not draggable", async () => {
			await accountRig();
			const content = await openModalFor(rig!, "Sources/drive/Trips");
			expect(modalRows(content)).toEqual(["Trips/2025", "Trips/2026", "Trips/plan.md"]);
			expect(menuOn(modalRow(content, "Trips/2026")).items.map((i) => i.title)).toEqual(["Keep downloaded", MAKE]);
			expect(menuOn(modalRow(content, "Trips/plan.md")).items.map((i) => i.title)).toEqual(["Keep downloaded"]);
			for (const el of content.querySelectorAll<HTMLElement>(".atlas-remote-row")) expect(el.hasAttribute("draggable")).toBe(false);
		});

		it("E5: promoting the nested undownloaded folder opens the dialog without closing the modal, sends source.promote with no unit.fetch, and the open modal then drops it, keeping siblings, the expanded folder and the scroll", async () => {
			await accountRig({ typed: "trips-2026" });
			const content = await openModalFor(rig!, "Sources/drive/Trips");
			modalRow(content, "Trips/2025").click(); // expand a sibling
			await vi.waitFor(() => expect(modalRows(content)).toContain("Trips/2025/a.md"));
			const modalEl = content.closest<HTMLElement>(".modal")!;
			let top = 0; // jsdom has no layout, so `.modal` gets a scroll position that holds what it is given
			Object.defineProperty(modalEl, "scrollTop", { get: () => top, set: (v: number) => (top = v), configurable: true });
			modalEl.scrollTop = 42;

			menuOn(modalRow(content, "Trips/2026")).items.find((i) => i.title === MAKE)!.clickHandler!();
			await vi.waitFor(() => expect(promoteCalls(rig!)).toHaveLength(1));
			expect(rig!.dialogs[0]).toMatchObject({ prompt: 'Make "2026" its own source? It will be hidden in drive.', initialValue: "2026" });
			expect(promoteCalls(rig!)).toEqual([{ name: "trips-2026", source: "drive", folder: "Trips/2026" }]);
			// the check Atlas asked for after the promote is the snapshot update the modal follows
			await vi.waitFor(() => expect(modalRows(content)).not.toContain("Trips/2026"));
			await rig!.push({ source: "drive", paths: [] }); // and so is Tephra's own graph:changed
			await rig!.settle();
			expect(modalRows(content)).toEqual(["Trips/2025", "Trips/2025/a.md", "Trips/plan.md"]);
			expect(modalEl.scrollTop).toBe(42);
			expect(modalEl.isConnected).toBe(true);
			expect(methodsSent(rig!)).toEqual(["source.list", "source.promote", "unit.list"]);
			expect(rig!.settings.tephraRemoteParents).toEqual({ "trips-2026": { parent: "drive", folder: "Trips/2026" } });
		});

		it("a redraw never shows a half-drawn copy under the old rows: no row is on screen twice at any point", async () => {
			await accountRig();
			const content = await openModalFor(rig!, "Sources/drive/Trips");
			let doubled = 0;
			const watch = new MutationObserver(() => {
				const rows = modalRows(content);
				if (new Set(rows).size !== rows.length) doubled++;
			});
			watch.observe(content, { childList: true, subtree: true });
			modalRow(content, "Trips/2025").click(); // draws the folder row, then waits on the listing of `Trips/2025`
			await vi.waitFor(() => expect(modalRows(content)).toEqual(["Trips/2025", "Trips/2025/a.md", "Trips/2026", "Trips/plan.md"]));
			watch.disconnect();
			expect(doubled).toBe(0);
		});

		it("E5: a folder inside an already-promoted remote source is offered too; the promoted folder itself no longer is", async () => {
			await accountRig({ typed: "trips-2026" });
			const content = await openModalFor(rig!, "Sources/drive/Trips");
			menuOn(modalRow(content, "Trips/2026")).items.find((i) => i.title === MAKE)!.clickHandler!();
			await vi.waitFor(() => expect(sectionTitles(rig!.h)).toContain("[trips-2026]"));
			await rig!.settle();
			// a folder inside the promoted source is offered on the real plugin's roots, with nothing in the vault there
			expect(promoteOffer(rig!.plugin as never, "Sources/drive/Trips/2026/Deep", "inbox")).toEqual({ offered: true, disabled: false });
			// the promoted source's own folder is its root now: not offered, in the Inbox or the modal
			expect(promoteOffer(rig!.plugin as never, "Sources/drive/Trips/2026", "module-contents")).toBeNull();
		});

		it("E5: the open folder promoted (from the Inbox) -> the modal closes by itself, with nothing stale left", async () => {
			await accountRig();
			const content = await openModalFor(rig!, "Sources/drive/Trips");
			const modalEl = content.closest<HTMLElement>(".modal")!;
			menuOn(rowByKey(rig!.h, FOLDER_KEY("Sources/drive/Trips"))).items.find((i) => i.title === MAKE)!.clickHandler!();
			await vi.waitFor(() => expect(promoteCalls(rig!)).toHaveLength(1));
			await vi.waitFor(() => expect(modalEl.isConnected).toBe(false));
			expect(content.children).toHaveLength(0);
			expect(document.querySelectorAll(".atlas-remote-modal")).toHaveLength(0);
		});

		it("E5: the open folder removed from its parent (a Tephra snapshot without it) -> the modal closes", async () => {
			await accountRig();
			const content = await openModalFor(rig!, "Sources/drive/Trips");
			const modalEl = content.closest<HTMLElement>(".modal")!;
			rig!.daemon.units = { drive: [folderEntry("drive", "Photos"), fileEntry("drive", "Plan.md")] } as never;
			await rig!.push({ source: "drive", paths: [] });
			await vi.waitFor(() => expect(modalEl.isConnected).toBe(false));
		});

		it("E1: offline it is visible but disabled with the Tephra offline tooltip; clicking sends nothing, queues nothing", async () => {
			await accountRig();
			const content = await openModalFor(rig!, "Sources/drive/Trips");
			rig!.daemon.down = true;
			await rig!.check();
			rig!.daemon.requests.length = 0;
			const item = menuOn(modalRow(content, "Trips/2026")).items.find((i) => i.title === MAKE)!;
			expect(item.disabled).toBe(true);
			document.body.appendChild(item.dom);
			item.dom.dispatchEvent(new MouseEvent("mouseenter"));
			expect(document.querySelector(".atlas-tephra-tooltip")?.textContent).toBe(TEPHRA_OFFLINE_TOOLTIP);
			item.clickHandler!();
			await rig!.settle();
			expect(rig!.dialogs).toEqual([]);
			expect(promoteCalls(rig!)).toEqual([]);
			// offline the modal closes only if its folder is gone: a transport failure leaves it as it was
			expect(content.closest(".modal")!.isConnected).toBe(true);
		});

		it("E7: a subfolder inside a CLI-added single-repo source offers it in its modal, and promotes by that source's own name", async () => {
			await accountRig({
				sources: [row("source-list-row-github-active", { name: "solo", path: "github:danrfletcher/solo", repo: "danrfletcher/solo" })],
				units: { solo: [folderEntry("solo", "docs"), folderEntry("solo", "docs/api"), fileEntry("solo", "docs/index.md")] },
			});
			const content = await openModalFor(rig!, "Sources/solo/docs");
			menuOn(modalRow(content, "docs/api")).items.find((i) => i.title === MAKE)!.clickHandler!();
			await vi.waitFor(() => expect(promoteCalls(rig!)).toEqual([{ name: "api", source: "solo", folder: "docs/api" }]));
		});

		it("closing the modal unsubscribes it from the connection", async () => {
			await accountRig();
			const content = await openModalFor(rig!, "Sources/drive/Trips");
			const before = rig!.daemon.requests.length;
			(rig!.h.explorer as unknown as { openRemoteModal: { close(): void } | null }).openRemoteModal!.close();
			expect(document.querySelectorAll(".atlas-remote-modal")).toHaveLength(0);
			await rig!.check();
			await rig!.check();
			// the checks list the sources (and the Inbox's units), but nothing lists the closed modal's folder
			expect(rig!.daemon.requests.slice(before).every((req) => req.method === "source.list" || (req.method === "unit.list" && !(req.params as { folder?: string }).folder))).toBe(true);
		});
	});
});
