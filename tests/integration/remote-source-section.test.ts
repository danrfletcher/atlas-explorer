import { afterEach, describe, expect, it, vi } from "vitest";
import { makeSourcesRig, sectionEl, sectionRows, sectionTitles, type FakeSourceRow, type SourcesRig } from "../sources-explorer-fixture";
import { fixture } from "../remote-fixtures";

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
