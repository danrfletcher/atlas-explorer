import { afterEach, describe, expect, it } from "vitest";
import { Platform, TFile, TFolder } from "obsidian";
import { canMakeOwnSource, canReturnToParent, parentSourceOf, promoteMenuState, promoteRemoteFolder, promoteRootPath, type PromoteRow } from "../../src/promote-offer";
import { promoteOffer } from "../../src/promote-ui";
import { computeSourceRoots, type RemoteParentLinks } from "../../src/source-roots";
import { parseRemoteSourceRow, type RemoteKind } from "../../src/remote-model";
import type { TephraSource } from "../../src/tephra-client";
import type AtlasPlugin from "../../src/main";
import { fixture } from "../remote-fixtures";

// PR-12 (G6, E10): where "Make its own source" and "Return to parent" are offered, and their words.

const roots = computeSourceRoots(
	[
		{ name: "tephra", path: "/dev/Tephra", status: "online" },
		{ name: "tephrad", path: "/dev/Tephra/crates/tephrad", status: "online" },
		{ name: "atlas", path: "/Users/dan/Vault/Projects/Atlas", status: "online" },
	],
	"/Users/dan/Vault"
);
const ctx = { roots, isExcluded: (p: string) => p === "_pool" || p.startsWith("_pool/") };
const row = (over: Partial<PromoteRow>): PromoteRow => ({ kind: "folder", path: "Sources/tephra/docs", surface: "inbox", ...over });

describe("canMakeOwnSource", () => {
	it.each<[string, Partial<PromoteRow>, boolean]>([
		["a folder in a source's Inbox section", {}, true],
		["a folder in Module Contents", { surface: "module-contents" }, true],
		["a folder of the vault proper", { path: "Projects/Notes" }, true],
		["a folder inside a promoted source", { path: "Sources/tephra/crates/tephrad/src" }, true],
		["a file", { kind: "file" }, false],
		["a free block", { kind: "free-block" }, false],
		["a block", { kind: "block" }, false],
		["a data-source row (API / Folder / Table / CSV)", { kind: "data-source" }, false],
		["a View (bucket) row", { surface: "view" }, false],
		["a source's section header", { kind: "section-header" }, false],
		["a top-level source's own folder", { path: "Sources/tephra" }, false],
		["a promoted source's own folder (already a source)", { path: "Sources/tephra/crates/tephrad" }, false],
		["a promoted vault folder (already a source)", { path: "Projects/Atlas" }, false],
		["the `Sources` folder", { path: "Sources" }, false],
		["the pool folder", { path: "_pool" }, false],
		["a folder inside the pool", { path: "_pool/x" }, false],
		["a `Sources/x` folder no listed source owns", { path: "Sources/ghost/dir" }, false],
		["an empty path", { path: "" }, false],
	])("%s: %s", (_label, over, expected) => {
		expect(canMakeOwnSource(row(over), ctx)).toBe(expected);
	});
});

describe("parentSourceOf / promoteRootPath", () => {
	it("a folder's parent is its owning source, or the vault", () => {
		expect(parentSourceOf("Sources/tephra/docs", roots)).toBe("tephra");
		expect(parentSourceOf("Sources/tephra/crates/tephrad/src", roots)).toBe("tephrad");
		expect(parentSourceOf("Projects/Notes", roots)).toBe("notes");
	});
	it("the root sent to Tephra is the folder's absolute path on disk", () => {
		expect(promoteRootPath("Sources/tephra/docs", roots, "/Users/dan/Vault")).toBe("/dev/Tephra/docs");
		expect(promoteRootPath("Sources/tephra/crates/tephrad/src", roots, "/Users/dan/Vault")).toBe("/dev/Tephra/crates/tephrad/src");
		expect(promoteRootPath("Projects/Notes", roots, "/Users/dan/Vault")).toBe("/Users/dan/Vault/Projects/Notes");
		expect(promoteRootPath("Projects/Notes", roots, "/Users/dan/Vault/")).toBe("/Users/dan/Vault/Projects/Notes");
	});
	it("no root when the vault's path is unknown, or the folder is in a `Sources/` no source owns", () => {
		expect(promoteRootPath("Projects/Notes", roots, null)).toBeNull();
		expect(promoteRootPath("Projects/Notes", roots, "")).toBeNull();
		expect(promoteRootPath("Sources/ghost/dir", roots, "/Users/dan/Vault")).toBeNull();
	});
});

describe("canReturnToParent", () => {
	it("only a promoted source's header offers it", () => {
		expect(canReturnToParent("tephrad", roots)).toBe(true);
		expect(canReturnToParent("atlas", roots)).toBe(true);
		expect(canReturnToParent("tephra", roots)).toBe(false); // top-level
		expect(canReturnToParent("notes", roots)).toBe(false); // the vault
		expect(canReturnToParent(null, roots)).toBe(false); // the vault's Inbox header
		expect(canReturnToParent("nope", roots)).toBe(false);
	});
});

describe("promoteMenuState: offline greys the item out, never queues", () => {
	it("offered + online -> enabled; offered + offline -> disabled; not offered -> neither", () => {
		expect(promoteMenuState(true, true)).toEqual({ offered: true, disabled: false });
		expect(promoteMenuState(true, false)).toEqual({ offered: true, disabled: true });
		expect(promoteMenuState(false, false)).toEqual({ offered: false, disabled: false });
	});
});

// PR-3 (F4): any folder row inside any remote source is offered, downloaded or not, with nothing on disk to read.

const remoteSrc = (name: string, kind: RemoteKind, path: string): TephraSource => {
	const row = fixture(kind === "github" ? "source-list-row-github-active" : "source-list-row-drive-active").row;
	return { name, path, status: "online", remote: parseRemoteSourceRow(row)! };
};
const LINKS: RemoteParentLinks = {
	"github-atlas": { parent: "github", folder: "danrfletcher/atlas" },
	"drive-trips": { parent: "drive", folder: "My Drive/Trips" },
};
const remoteSources = (): TephraSource[] => [
	remoteSrc("github", "github", "github:@account"), // a whole GitHub account
	remoteSrc("drive", "drive", "drive:@drive"), // a whole Drive
	remoteSrc("github-atlas", "github", "github:danrfletcher/atlas"), // promoted out of the account
	remoteSrc("drive-trips", "drive", "drive:abc"), // promoted out of the Drive
	remoteSrc("solo", "github", "github:danrfletcher/solo"), // a CLI-added single repo
	remoteSrc("shared", "drive", "drive:def"), // a CLI-added single folder
	{ name: "tephra", path: "/dev/Tephra", status: "online" },
];
const remoteRoots = computeSourceRoots(remoteSources(), "/Users/dan/Vault", LINKS);
const remoteCtx = { roots: remoteRoots, isExcluded: (p: string) => p === "_pool" || p.startsWith("_pool/") };

describe("canMakeOwnSource: remote folder rows (PR-3, F4)", () => {
	it.each<[string, string, boolean]>([
		["a top-level repo of a whole-account GitHub source", "Sources/github/danrfletcher", true],
		["a repo's sub-directory", "Sources/github/danrfletcher/tephra/docs", true],
		["a Drive folder at depth one", "Sources/drive/My Drive", true],
		["a Drive folder at depth three", "Sources/drive/My Drive/Trips/2026", true],
		["a folder of a single-repo source added with tephractl", "Sources/solo/docs", true],
		["a nested folder of a single-repo source", "Sources/solo/docs/api/v1", true],
		["a folder of a single-folder Drive source", "Sources/shared/Photos", true],
		["a folder inside a promoted GitHub source", "Sources/github/danrfletcher/atlas/docs", true],
		["a folder inside a promoted Drive source", "Sources/drive/My Drive/Trips/2026", true],
		["a promoted GitHub source's own folder (already a source)", "Sources/github/danrfletcher/atlas", false],
		["a promoted Drive source's own folder (already a source)", "Sources/drive/My Drive/Trips", false],
		["a whole-account source's own root", "Sources/github", false],
		["a single-repo source's own root", "Sources/solo", false],
		["a single-folder source's own root", "Sources/shared", false],
		["the Sources folder", "Sources", false],
		["an unowned Sources/ghost/dir", "Sources/ghost/dir", false],
		["an excluded folder", "_pool/x", false],
		["an empty path", "", false],
		["a path ending in a slash", "Sources/github/danrfletcher/", false],
		["a path starting with a slash", "/Sources/github/x", false],
	])("%s (%s) -> %s", (_label, path, expected) => {
		expect(canMakeOwnSource({ kind: "folder", path, surface: "inbox" }, remoteCtx)).toBe(expected);
		// the same answer from the open modal (Module Contents of a remote folder)
		expect(canMakeOwnSource({ kind: "folder", path, surface: "module-contents" }, remoteCtx)).toBe(expected);
	});

	it.each<[PromoteRow["kind"]]>([["file"], ["block"], ["free-block"], ["data-source"], ["bucket-row"], ["section-header"]])("a remote %s row is never offered", (kind) => {
		expect(canMakeOwnSource({ kind, path: "Sources/github/danrfletcher/tephra/docs", surface: "inbox" }, remoteCtx)).toBe(false);
	});
	it("a View surface is never offered, whatever the path", () => {
		expect(canMakeOwnSource({ kind: "folder", path: "Sources/github/danrfletcher/tephra", surface: "view" }, remoteCtx)).toBe(false);
	});
	it("the parent a remote folder leaves is its owning source, and it is promoted by source + folder, not by a disk path", () => {
		expect(parentSourceOf("Sources/drive/My Drive/Trips/2026", remoteRoots)).toBe("drive-trips");
		expect(promoteRemoteFolder("Sources/drive/My Drive/Trips/2026", remoteRoots)).toEqual({ source: "drive-trips", folder: "2026" });
		expect(promoteRemoteFolder("Sources/solo/docs", remoteRoots)).toEqual({ source: "solo", folder: "docs" });
		expect(promoteRootPath("Sources/solo/docs", remoteRoots, "/Users/dan/Vault")).toBeNull();
	});
});

describe("promoteOffer: remote folders need no TFolder; local non-folders still return null (PR-3, F4)", () => {
	const restore = Platform.isMobile;
	afterEach(() => {
		(Platform as { isMobile: boolean }).isMobile = restore;
	});
	/** A plugin with only what `promoteOffer` reads: the vault's own entries and the connection's source list. */
	function plugin(over: { tephraEnabled?: boolean; online?: boolean; vault?: Record<string, "folder" | "file"> } = {}): AtlasPlugin {
		const entries = over.vault ?? {};
		const lookup = (path: string) => {
			const kind = entries[path];
			if (kind === undefined) return null;
			const entry = kind === "folder" ? new TFolder() : new TFile();
			entry.path = path;
			return entry;
		};
		const sources = remoteSources();
		return {
			settings: { tephraEnabled: over.tephraEnabled ?? true, poolFolder: "_pool", excludedFolders: ["Archive"] },
			app: { vault: { getAbstractFileByPath: lookup } },
			getVaultBasePath: () => "/Users/dan/Vault",
			tephraConnection: {
				getSnapshot: () => ({ state: over.online === false ? "offline" : "online", sources: over.online === false ? [] : sources }),
				getLastSources: () => sources,
			},
		} as unknown as AtlasPlugin;
	}
	const links = LINKS;
	const withLinks = (p: AtlasPlugin): AtlasPlugin => {
		(p.settings as { tephraRemoteParents?: RemoteParentLinks }).tephraRemoteParents = links;
		return p;
	};

	it("an undownloaded remote folder (nothing in the vault at that path) is offered, enabled while online", () => {
		expect(promoteOffer(withLinks(plugin()), "Sources/github/danrfletcher/tephra", "inbox")).toEqual({ offered: true, disabled: false });
		expect(promoteOffer(withLinks(plugin()), "Sources/drive/My Drive/Trips/2026", "module-contents")).toEqual({ offered: true, disabled: false });
		expect(promoteOffer(withLinks(plugin()), "Sources/solo/docs", "inbox")).toEqual({ offered: true, disabled: false });
	});
	it("a downloaded remote folder (a TFolder in the vault) is offered too", () => {
		expect(promoteOffer(withLinks(plugin({ vault: { "Sources/github/danrfletcher/tephra": "folder" } })), "Sources/github/danrfletcher/tephra", "inbox")).toEqual({ offered: true, disabled: false });
	});
	it("offline it is offered but disabled (the sources are the last list Tephra gave)", () => {
		expect(promoteOffer(withLinks(plugin({ online: false })), "Sources/github/danrfletcher/tephra", "inbox")).toEqual({ offered: true, disabled: true });
	});
	it("a downloaded remote FILE (a TFile in the vault) is not offered", () => {
		expect(promoteOffer(withLinks(plugin({ vault: { "Sources/github/danrfletcher/tephra/README.md": "file" } })), "Sources/github/danrfletcher/tephra/README.md", "inbox")).toBeNull();
	});
	it("a local path that is not a folder in the vault is not offered: a file, a missing path, the pool, an excluded folder", () => {
		const p = plugin({ vault: { "Projects/Notes": "folder", "Projects/a.md": "file", "_pool/x": "folder", Archive: "folder" } });
		expect(promoteOffer(p, "Projects/Notes", "inbox")).toEqual({ offered: true, disabled: false });
		expect(promoteOffer(p, "Projects/a.md", "inbox")).toBeNull();
		expect(promoteOffer(p, "Projects/Missing", "inbox")).toBeNull();
		expect(promoteOffer(p, "_pool/x", "inbox")).toBeNull();
		expect(promoteOffer(p, "Archive", "inbox")).toBeNull();
		expect(promoteOffer(p, "Sources/ghost/dir", "inbox")).toBeNull();
	});
	it("a source's own root and `Sources` are not offered, even though no folder is needed", () => {
		const p = withLinks(plugin());
		expect(promoteOffer(p, "Sources/github", "inbox")).toBeNull();
		expect(promoteOffer(p, "Sources/github/danrfletcher/atlas", "inbox")).toBeNull();
		expect(promoteOffer(p, "Sources", "inbox")).toBeNull();
	});
	it("E8: with the Tephra toggle off, or on mobile, nothing is offered", () => {
		expect(promoteOffer(withLinks(plugin({ tephraEnabled: false })), "Sources/github/danrfletcher/tephra", "inbox")).toBeNull();
		(Platform as { isMobile: boolean }).isMobile = true;
		expect(promoteOffer(withLinks(plugin()), "Sources/github/danrfletcher/tephra", "inbox")).toBeNull();
	});
});
