import { describe, expect, it } from "vitest";
import { prunedRemoteParents, withoutRemoteParent, withRemoteParent } from "../../src/remote-parents";
import { normalizeTephraRemoteParents } from "../../src/settings";
import type { RemoteParentLinks } from "../../src/source-roots";

// PR-2 (F3): the record of where promoted GitHub and Drive sources came from. Tephra's `source.list` gives a remote
// source no parent, so Atlas writes the link itself, keeps it in `data.json`, and edits it only through these.

const LINKS: RemoteParentLinks = {
	atlas: { parent: "github", folder: "danrfletcher/atlas" },
	"atlas-docs": { parent: "atlas", folder: "docs" },
	"trips-2026": { parent: "drive", folder: "My Drive/Trips/2026" },
};

describe("withRemoteParent", () => {
	it("adds one link and leaves the input alone", () => {
		const before = JSON.stringify(LINKS);
		const next = withRemoteParent(LINKS, "notes-x", { parent: "drive", folder: "My Drive/X" });
		expect(next["notes-x"]).toEqual({ parent: "drive", folder: "My Drive/X" });
		expect(Object.keys(next)).toHaveLength(4);
		expect(JSON.stringify(LINKS)).toBe(before);
	});
});

describe("withoutRemoteParent (Return to parent)", () => {
	it("drops the source's link", () => {
		expect(withoutRemoteParent(LINKS, "trips-2026")).toEqual({ atlas: LINKS.atlas, "atlas-docs": LINKS["atlas-docs"] });
	});

	it("moves a source promoted out of it up to its parent, with the folder joined (Tephra's rule)", () => {
		expect(withoutRemoteParent(LINKS, "atlas")).toEqual({
			"atlas-docs": { parent: "github", folder: "danrfletcher/atlas/docs" },
			"trips-2026": LINKS["trips-2026"],
		});
	});

	it("is null when the source has no link (nothing changes)", () => {
		expect(withoutRemoteParent(LINKS, "github")).toBeNull();
		expect(withoutRemoteParent({}, "atlas")).toBeNull();
	});
});

describe("prunedRemoteParents", () => {
	it("keeps links whose source and parent are both listed; null when nothing goes", () => {
		expect(prunedRemoteParents(LINKS, ["github", "drive", "atlas", "atlas-docs", "trips-2026"])).toBeNull();
	});

	it("drops a link whose source is gone, and one whose parent is gone", () => {
		expect(prunedRemoteParents(LINKS, ["github", "drive", "atlas", "atlas-docs"])).toEqual({ atlas: LINKS.atlas, "atlas-docs": LINKS["atlas-docs"] });
		expect(prunedRemoteParents(LINKS, ["drive", "atlas", "atlas-docs", "trips-2026"])).toEqual({ "atlas-docs": LINKS["atlas-docs"], "trips-2026": LINKS["trips-2026"] });
	});
});

describe("normalizeTephraRemoteParents (a hand-edited data.json)", () => {
	it("keeps good entries as a fresh object", () => {
		const out = normalizeTephraRemoteParents(LINKS);
		expect(out).toEqual(LINKS);
		expect(out).not.toBe(LINKS);
	});

	it.each([
		["not an object", "x"],
		["null", null],
		["an array", [{ parent: "a", folder: "b" }]],
	])("%s gives {}", (_label, raw) => {
		expect(normalizeTephraRemoteParents(raw)).toEqual({});
	});

	it("drops unusable names, a self-parent, and a folder that is empty, absolute or has a `..` or empty segment", () => {
		const raw = {
			ok: { parent: "github", folder: "o/r" },
			"bad/name": { parent: "github", folder: "o/r" },
			self: { parent: "self", folder: "o/r" },
			noparent: { folder: "o/r" },
			badparent: { parent: "a/b", folder: "o/r" },
			empty: { parent: "github", folder: "" },
			abs: { parent: "github", folder: "/o/r" },
			dots: { parent: "github", folder: "o/../r" },
			gap: { parent: "github", folder: "o//r" },
			num: { parent: "github", folder: 4 },
			nul: null,
		};
		expect(normalizeTephraRemoteParents(raw)).toEqual({ ok: { parent: "github", folder: "o/r" } });
	});
});
