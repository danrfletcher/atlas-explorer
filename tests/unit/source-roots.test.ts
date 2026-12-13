import { describe, expect, it } from "vitest";
import { absolutePathOf, computeSourceRoots, isPromotedRootPath, owningRoot, promotedRootsOf, type RemoteParentLinks } from "../../src/source-roots";
import { parseRemoteSourceRow, type RemoteKind } from "../../src/remote-model";
import type { TephraSource } from "../../src/tephra-client";
import { fixture } from "../remote-fixtures";

// PR-12 (G6): where each listed source sits in the vault's path space. A promoted source gets no link of its own;
// its vault path is its parent's vault path plus the folder's path under the parent's root.

const src = (name: string, path: string, status: TephraSource["status"] = "online"): TephraSource => ({ name, path, status });
const VAULT = "/Users/dan/Vault";

describe("computeSourceRoots", () => {
	it("a top-level source's vault path is its `Sources/<name>` link, with no parent", () => {
		const roots = computeSourceRoots([src("tephra", "/dev/Tephra"), src("whoop", "/docs/Whoop")], VAULT);
		expect(roots).toEqual([
			{ name: "tephra", absRoot: "/dev/Tephra", vaultPath: "Sources/tephra", parent: null, status: "online" },
			{ name: "whoop", absRoot: "/docs/Whoop", vaultPath: "Sources/whoop", parent: null, status: "online" },
		]);
		expect(promotedRootsOf(roots)).toEqual([]);
	});

	it("a source rooted inside another source is promoted: no link, the parent's path plus the relative folder", () => {
		const roots = computeSourceRoots([src("tephra", "/dev/Tephra"), src("tephrad", "/dev/Tephra/crates/tephrad")], VAULT);
		const tephrad = roots.find((r) => r.name === "tephrad")!;
		expect(tephrad).toMatchObject({ vaultPath: "Sources/tephra/crates/tephrad", parent: "tephra", absRoot: "/dev/Tephra/crates/tephrad" });
		expect(promotedRootsOf(roots)).toEqual([{ name: "tephrad", vaultPath: "Sources/tephra/crates/tephrad", absRoot: "/dev/Tephra/crates/tephrad" }]);
	});

	it("a source rooted inside the vault is promoted out of the vault (`notes`), at its own vault path", () => {
		const roots = computeSourceRoots([src("atlas", `${VAULT}/Projects/Atlas`)], VAULT);
		expect(roots).toEqual([{ name: "atlas", absRoot: `${VAULT}/Projects/Atlas`, vaultPath: "Projects/Atlas", parent: "notes", status: "online" }]);
	});

	it("a promoted source inside a promoted source: its parent is the longest root that holds it", () => {
		const roots = computeSourceRoots([src("tephra", "/dev/Tephra"), src("tephrad", "/dev/Tephra/crates/tephrad"), src("core", "/dev/Tephra/crates/tephrad/src/core")], VAULT);
		expect(roots.find((r) => r.name === "core")).toMatchObject({ parent: "tephrad", vaultPath: "Sources/tephra/crates/tephrad/src/core" });
	});

	it("a list given deepest-first gives the same answer", () => {
		const list = [src("core", "/dev/Tephra/crates/tephrad/src/core"), src("tephrad", "/dev/Tephra/crates/tephrad"), src("tephra", "/dev/Tephra")];
		expect(computeSourceRoots(list, VAULT)).toEqual(computeSourceRoots([...list].reverse(), VAULT));
	});

	it("a folder whose name only shares a prefix is not inside the other (`tephrad2` vs `tephrad`)", () => {
		const roots = computeSourceRoots([src("tephra", "/dev/Tephra"), src("a", "/dev/Tephra/crates/tephrad"), src("b", "/dev/Tephra/crates/tephrad2")], VAULT);
		expect(roots.find((r) => r.name === "b")?.parent).toBe("tephra");
	});

	it("without the vault's path, a vault folder can't be recognised (it stays a top-level source); a source nested in a listed source still is promoted", () => {
		const roots = computeSourceRoots([src("tephra", "/dev/Tephra"), src("tephrad", "/dev/Tephra/crates/tephrad"), src("atlas", `${VAULT}/Projects/Atlas`)], null);
		expect(roots.find((r) => r.name === "tephrad")?.parent).toBe("tephra");
		expect(roots.find((r) => r.name === "atlas")?.parent).toBeNull();
	});

	it("an unusable name and a second name on one root are left out; the first name keeps the root", () => {
		const roots = computeSourceRoots([src("a", "/dev/X"), src("b", "/dev/X"), src("bad/name", "/dev/Y")], VAULT);
		expect(roots.map((r) => r.name)).toEqual(["a"]);
	});

	it("carries the status through, so an offline promoted source stays listed", () => {
		const roots = computeSourceRoots([src("tephra", "/dev/Tephra"), src("tephrad", "/dev/Tephra/crates/tephrad", "offline")], VAULT);
		expect(roots.find((r) => r.name === "tephrad")?.status).toBe("offline");
	});
});

describe("owningRoot / absolutePathOf: the longest root wins, whole segments", () => {
	const roots = computeSourceRoots([src("tephra", "/dev/Tephra"), src("tephrad", "/dev/Tephra/crates/tephrad"), src("atlas", `${VAULT}/Projects/Atlas`)], VAULT);

	it.each([
		["Sources/tephra/Cargo.toml", "tephra"],
		["Sources/tephra/crates/tephrad/src/registry.rs", "tephrad"],
		["Sources/tephra/crates/tephrad", "tephrad"],
		["Sources/tephra/crates/tephrad2/x.rs", "tephra"],
		["Projects/Atlas/Plan.md", "atlas"],
		["Projects/Atlas2/x.md", null],
		["Weekly.md", null],
	])("%s is in %s", (path, name) => {
		expect(owningRoot(path, roots)?.name ?? null).toBe(name);
	});

	it("maps a vault path back to the disk path Tephra's `root` wants", () => {
		expect(absolutePathOf("Sources/tephra/crates/tephrad/src", roots)).toBe("/dev/Tephra/crates/tephrad/src");
		expect(absolutePathOf("Sources/tephra/crates/tephrad", roots)).toBe("/dev/Tephra/crates/tephrad");
		expect(absolutePathOf("Sources/tephra/docs", roots)).toBe("/dev/Tephra/docs");
		expect(absolutePathOf("Projects/Atlas/deep", roots)).toBe(`${VAULT}/Projects/Atlas/deep`);
		expect(absolutePathOf("Weekly", roots)).toBeNull(); // the vault proper: the caller adds the vault's own path
	});
});

// PR-2 (F3): GitHub and Drive sources. Their `path` is `github:…` / `drive:…`, not a folder, so they never took part
// in the disk-root rules before; a top-level one sits at `Sources/<name>`, a promoted one at its folder inside its
// parent (the link Atlas keeps), and the same "longest matching root" rule covers both.

/** A remote source as `parseTephraSources` builds it, with the row's `remote` half from a real Tephra fixture. */
const remoteSrc = (name: string, kind: RemoteKind, path: string): TephraSource => {
	const row = fixture(kind === "github" ? "source-list-row-github-active" : "source-list-row-drive-active").row;
	return { name, path, status: "online", remote: parseRemoteSourceRow(row)! };
};
const github = (name: string, path = `github:@account`) => remoteSrc(name, "github", path);
const drive = (name: string, path = "drive:@drive") => remoteSrc(name, "drive", path);
const LINKS: RemoteParentLinks = {
	atlas: { parent: "github", folder: "danrfletcher/atlas" },
	"atlas-docs": { parent: "atlas", folder: "docs" },
	"trips-2026": { parent: "drive", folder: "My Drive/Trips/2026" },
};

describe("computeSourceRoots with remote sources", () => {
	it("a top-level remote source sits at `Sources/<name>` with no parent and keeps Tephra's target as its root", () => {
		const roots = computeSourceRoots([github("github"), drive("drive"), src("whoop", "/docs/Whoop")], VAULT);
		expect(roots).toEqual([
			{ name: "drive", absRoot: "drive:@drive", vaultPath: "Sources/drive", parent: null, status: "online", remote: "drive" },
			{ name: "github", absRoot: "github:@account", vaultPath: "Sources/github", parent: null, status: "online", remote: "github" },
			{ name: "whoop", absRoot: "/docs/Whoop", vaultPath: "Sources/whoop", parent: null, status: "online" },
		]);
		expect(promotedRootsOf(roots)).toEqual([]);
	});

	it("a remote source with no link stays top-level, even when it is the same repo a whole account holds (a CLI-added single repo)", () => {
		const roots = computeSourceRoots([github("github"), github("atlas", "github:danrfletcher/atlas")], VAULT);
		expect(roots.map((r) => [r.name, r.parent])).toEqual([["atlas", null], ["github", null]]);
	});

	it("a promoted GitHub repo and a promoted Drive folder sit at their folder inside the parent, with their parent and folder", () => {
		const roots = computeSourceRoots([github("github"), drive("drive"), github("atlas", "github:danrfletcher/atlas"), drive("trips-2026", "drive:1AbC")], VAULT, LINKS);
		expect(roots.find((r) => r.name === "atlas")).toEqual({ name: "atlas", absRoot: "github:danrfletcher/atlas", vaultPath: "Sources/github/danrfletcher/atlas", parent: "github", status: "online", remote: "github", folder: "danrfletcher/atlas" });
		expect(roots.find((r) => r.name === "trips-2026")).toMatchObject({ vaultPath: "Sources/drive/My Drive/Trips/2026", parent: "drive", remote: "drive", folder: "My Drive/Trips/2026" });
		// The resolver gets the promoted ones only, and with no `absRoot`: there is no folder on disk for a delete to be probed against.
		expect(promotedRootsOf(roots)).toEqual([
			{ name: "atlas", vaultPath: "Sources/github/danrfletcher/atlas" },
			{ name: "trips-2026", vaultPath: "Sources/drive/My Drive/Trips/2026" },
		]);
	});

	it("a promoted remote source inside a promoted remote source is nested in it", () => {
		const roots = computeSourceRoots([github("github"), github("atlas", "github:danrfletcher/atlas"), github("atlas-docs", "github:danrfletcher/atlas")], VAULT, LINKS);
		expect(roots.find((r) => r.name === "atlas-docs")).toMatchObject({ vaultPath: "Sources/github/danrfletcher/atlas/docs", parent: "atlas", folder: "docs" });
	});

	it("takes the longest root as the parent even when the link names a shallower one", () => {
		const links: RemoteParentLinks = { atlas: { parent: "github", folder: "danrfletcher/atlas" }, "atlas-docs": { parent: "github", folder: "danrfletcher/atlas/docs" } };
		const roots = computeSourceRoots([github("github"), github("atlas"), github("atlas-docs")], VAULT, links);
		expect(roots.find((r) => r.name === "atlas-docs")).toMatchObject({ parent: "atlas", folder: "docs", vaultPath: "Sources/github/danrfletcher/atlas/docs" });
	});

	it("gives the same roots whatever the order of the source list and of the links", () => {
		const list = [github("github"), drive("drive"), github("atlas"), github("atlas-docs"), drive("trips-2026"), src("whoop", "/docs/Whoop")];
		const reversed = [...list].reverse();
		const reorderedLinks = Object.fromEntries(Object.entries(LINKS).reverse());
		const first = computeSourceRoots(list, VAULT, LINKS);
		expect(computeSourceRoots(reversed, VAULT, reorderedLinks)).toEqual(first);
		expect(first.map((r) => r.name)).toEqual(["atlas", "atlas-docs", "drive", "github", "trips-2026", "whoop"]); // alphabetical
	});

	it("a link to a source that isn't listed (its parent was removed), to itself, or with an unusable folder is ignored: the source is top-level", () => {
		const links: RemoteParentLinks = { a: { parent: "gone", folder: "x/y" }, b: { parent: "b", folder: "x/y" }, c: { parent: "github", folder: "../x" }, d: { parent: "github", folder: "/abs" }, e: { parent: "github", folder: "" }, f: { parent: "github", folder: "a//b" } };
		const roots = computeSourceRoots([github("github"), ...["a", "b", "c", "d", "e", "f"].map((n) => github(n))], VAULT, links);
		for (const name of ["a", "b", "c", "d", "e", "f"]) expect(roots.find((r) => r.name === name), name).toMatchObject({ parent: null, vaultPath: `Sources/${name}` });
	});

	it("a loop of links is cut at its alphabetically first member, whatever the order", () => {
		const links: RemoteParentLinks = { a: { parent: "b", folder: "fa" }, b: { parent: "a", folder: "fb" } };
		const list = [github("a"), github("b")];
		const first = computeSourceRoots(list, VAULT, links);
		expect(computeSourceRoots([...list].reverse(), VAULT, links)).toEqual(first);
		expect(first.find((r) => r.name === "a")).toMatchObject({ parent: null, vaultPath: "Sources/a" });
		expect(first.find((r) => r.name === "b")).toMatchObject({ parent: "a", vaultPath: "Sources/a/fb" });
	});

	it("two sources on one path: the first by name keeps it", () => {
		const links: RemoteParentLinks = { x: { parent: "github", folder: "o/r" }, y: { parent: "github", folder: "o/r" } };
		const roots = computeSourceRoots([github("github"), github("y"), github("x")], VAULT, links);
		expect(roots.map((r) => r.name)).toEqual(["github", "x"]);
	});

	it("an unusable remote name and a remote `notes` get no root", () => {
		expect(computeSourceRoots([github("bad/name"), github("notes")], VAULT)).toEqual([]);
	});

	it("coexists with local disk roots: a local promotion is unchanged and a remote link never reads a local root as a parent", () => {
		const links: RemoteParentLinks = { atlas: { parent: "tephra", folder: "crates/tephrad" } };
		const roots = computeSourceRoots([src("tephra", "/dev/Tephra"), src("tephrad", "/dev/Tephra/crates/tephrad"), github("github"), github("atlas")], VAULT, links);
		expect(roots.find((r) => r.name === "tephrad")).toMatchObject({ parent: "tephra", vaultPath: "Sources/tephra/crates/tephrad", absRoot: "/dev/Tephra/crates/tephrad" });
		expect(roots.find((r) => r.name === "atlas")).toMatchObject({ parent: null, vaultPath: "Sources/atlas", remote: "github" });
	});

	it("the status of a remote source is carried through", () => {
		const offline: TephraSource = { ...github("github"), status: "offline" };
		expect(computeSourceRoots([offline], VAULT)[0].status).toBe("offline");
	});
});

describe("owningRoot / isPromotedRootPath / absolutePathOf with remote roots", () => {
	const links: RemoteParentLinks = { ...LINKS, "repo-2": { parent: "github", folder: "o/repo-2" }, repo: { parent: "github", folder: "o/repo" } };
	const roots = computeSourceRoots([github("github"), drive("drive"), github("atlas"), github("atlas-docs"), drive("trips-2026"), github("repo"), github("repo-2")], VAULT, links);

	it.each([
		["Sources/github/danrfletcher/other/x.md", "github"],
		["Sources/github/danrfletcher/atlas/README.md", "atlas"],
		["Sources/github/danrfletcher/atlas", "atlas"],
		["Sources/github/danrfletcher/atlas/docs/api/x.md", "atlas-docs"],
		["Sources/github/danrfletcher/atlas/docs2/x.md", "atlas"], // `docs2` is not inside `docs`
		["Sources/github/danrfletcher/atlas2/x.md", "github"], // `atlas2` is not inside `atlas`
		["Sources/github/o/repo/a.md", "repo"],
		["Sources/github/o/repo-2/a.md", "repo-2"], // `repo-2` is not inside `repo`, and `repo` not inside `repo-2`
		["Sources/github/o/repo-22/a.md", "github"],
		["Sources/drive/My Drive/Trips/2026/Rome.md", "trips-2026"],
		["Sources/drive/My Drive/Trips/2027/Rome.md", "drive"],
		["Sources/atlas/x.md", null], // the `Sources/<name>` link of a promoted source is not a root of its own
	])("%s is in %s", (path, name) => {
		expect(owningRoot(path, roots)?.name ?? null).toBe(name);
	});

	it("isPromotedRootPath answers for a promoted remote folder only, whole path", () => {
		expect(isPromotedRootPath("Sources/github/danrfletcher/atlas", roots)?.name).toBe("atlas");
		expect(isPromotedRootPath("Sources/github/danrfletcher/atlas/docs", roots)?.name).toBe("atlas-docs");
		expect(isPromotedRootPath("Sources/github/o/repo", roots)?.name).toBe("repo");
		expect(isPromotedRootPath("Sources/github/o/repo-2", roots)?.name).toBe("repo-2");
		expect(isPromotedRootPath("Sources/github/o/repo-", roots)).toBeNull();
		expect(isPromotedRootPath("Sources/github/danrfletcher/atlas/docs/api", roots)).toBeNull();
		expect(isPromotedRootPath("Sources/github", roots)).toBeNull(); // a top-level source is not a promoted root
	});

	it("has no disk path for anything in a remote source (Tephra's `root` is never built from one)", () => {
		expect(absolutePathOf("Sources/github/danrfletcher/other", roots)).toBeNull();
		expect(absolutePathOf("Sources/github/danrfletcher/atlas/docs", roots)).toBeNull();
	});
});
