import { describe, expect, it } from "vitest";
import { App } from "obsidian";
import { RemoteSwitcherModal, remoteSearchHits } from "../../src/remote-quick-switcher";
import type { RemoteKind } from "../../src/remote-model";
import { recordingCaller } from "../remote-fixtures";

// The shape of `unit.search` with scope names, from Tephra's dispatch.rs: a bare array of
// {id, source, title, kind, score, offline}.
const hit = (id: string, source: string, over: Record<string, unknown> = {}) => ({ id, source, title: "T", kind: "prose", score: 1, offline: false, ...over });
const kinds = new Map<string, RemoteKind>([["github-atlas", "github"], ["gdrive", "drive"]]);

describe("remote search hits", () => {
	it("keeps files of remote sources only, best first as Tephra sent them", () => {
		const hits = remoteSearchHits([hit("@github-atlas:docs/Guide.md", "github-atlas", { title: "Guide" }), hit("@notes:a.md", "notes"), hit("@gdrive:Plan.md", "gdrive", { offline: true })], kinds);
		expect(hits.map((h) => h.where)).toEqual(["github-atlas/docs/Guide.md", "gdrive/Plan.md"]);
		expect(hits[0]).toMatchObject({ title: "Guide", target: { source: "github-atlas", kind: "github", relPath: "docs/Guide.md", name: "Guide.md" } });
		expect(hits[1].offline).toBe(true);
	});
	it("skips folders and ids that are not @source:path", () => {
		expect(remoteSearchHits([hit("@gdrive:Trips/", "gdrive", { kind: "folder" }), hit("gdrive:x.md", "gdrive"), hit("@gdrive:", "gdrive"), null, 3], kinds)).toEqual([]);
	});
	it("anything that is not an array gives none", () => {
		expect(remoteSearchHits({ results: [hit("@gdrive:a.md", "gdrive")] }, kinds)).toEqual([]);
		expect(remoteSearchHits(null, kinds)).toEqual([]);
	});
});

describe("the switcher", () => {
	const modal = (answer: unknown, remoteKinds = kinds, opened: unknown[] = []) => {
		const caller = recordingCaller({ "unit.search": answer === null ? { ok: false, error: { kind: "network", message: "x" } } : { ok: true, result: answer } });
		return { caller, opened, m: new RemoteSwitcherModal(new App(), { caller, remoteKinds: () => remoteKinds, open: (t) => void opened.push(t) }) };
	};
	it("searches names and offers the remote hits; choosing one opens it", async () => {
		const t = modal([hit("@github-atlas:README.md", "github-atlas")]);
		const found = await t.m.getSuggestions("read");
		expect(t.caller.calls).toEqual([{ method: "unit.search", params: { query: "read", scope: "names", limit: 50 } }]);
		t.m.onChooseSuggestion(found[0]);
		expect(t.opened).toEqual([{ source: "github-atlas", kind: "github", relPath: "README.md", name: "README.md" }]);
	});
	it("sends nothing for a blank query, a #/^ query, or with no remote source", async () => {
		const t = modal([]);
		expect(await t.m.getSuggestions("  ")).toEqual([]);
		expect(await t.m.getSuggestions("#x")).toEqual([]);
		expect(await modal([], new Map()).m.getSuggestions("a")).toEqual([]);
		expect(t.caller.calls).toEqual([]);
	});
	it("a failed search gives no rows", async () => {
		expect(await modal(null).m.getSuggestions("a")).toEqual([]);
	});
});
