import { describe, expect, it } from "vitest";
import { View, ViewNode } from "../../src/types";
import {
	McpAmbiguousNodeIdError,
	McpAmbiguousPathError,
	McpNodeNotFoundError,
	McpRowVisibility,
	apiItemAddress,
	describeMcpTarget,
	extractMcpAddress,
	pseudoNodeForApiItem,
	pseudoNodeForTarget,
	resolveMcpAddress,
} from "../../src/mcp-node-resolver";
import { diskRowAddress, parseDiskRowAddress } from "../../src/mcp-hierarchy-listing";
import { DISK_HIERARCHY_ID } from "../../src/hierarchies";

/**
 * PR-2.F1: `resolveMcpAddress`/`extractMcpAddress` are the one shared addressing rule every status
 * tool (`get_node_status`/`set_node_status`/`list_nodes`'s `parentNodeId`) uses — node-id lookup,
 * unique-path lookup across file/folder/block `UnitRef`s, ambiguous-path refusal (G7/E6), unknown
 * id/path (E3). Built entirely from hand-made `View`/`ViewNode` fixtures, no real `App`.
 */

function makeView(root: ViewNode[], overrides: Partial<View> = {}): View {
	return { id: "view-1", name: "Job Hunt", inboxMode: "view", root, ...overrides };
}

function unitNode(id: string, ref: ViewNode["ref"], children: ViewNode[] = []): ViewNode {
	return { id, type: "unit", ref, children };
}

describe("resolveMcpAddress — node-id lookup", () => {
	it("finds a top-level unit node by id, with the view itself as its nearest ancestor", () => {
		const node = unitNode("n1", { kind: "file", path: "Recruiting/Datadog.md" });
		const view = makeView([node]);

		const target = resolveMcpAddress(view, view.name, { nodeId: "n1" });

		expect(target.kind).toBe("node");
		expect(target.id).toBe("n1");
		expect(target.ancestors[0]).toBe(view);
	});

	it("finds a nested unit node by id, with its real parent as the nearest ancestor (not the view)", () => {
		const child = unitNode("child", { kind: "file", path: "Recruiting/Datadog.md" });
		const parent: ViewNode = { id: "parent", type: "meta", label: "Recruiting", children: [child] };
		const view = makeView([parent]);

		const target = resolveMcpAddress(view, view.name, { nodeId: "child" });

		expect(target.kind).toBe("node");
		expect(target.ancestors[0]).toBe(parent);
		expect(target.ancestors[1]).toBe(view);
	});

	it("finds a meta (folder) node by id", () => {
		const meta: ViewNode = { id: "meta-1", type: "meta", label: "Recruiting", children: [] };
		const view = makeView([meta]);

		const target = resolveMcpAddress(view, view.name, { nodeId: "meta-1" });
		expect(target.kind).toBe("node");
		if (target.kind === "node") expect(target.node.type).toBe("meta");
	});

	it("R1 fix: finds an API/CSV/markdown-table placeholder row by its owner-qualified composite id, never a real ViewNode", () => {
		const owner: ViewNode = {
			id: "owner",
			type: "meta",
			label: "Leads",
			children: [],
			apiItemOrder: ["row-1"],
			apiItemState: { "row-1": { id: "row-1", label: "Acme Inc", kind: "placeholder" } },
		};
		const view = makeView([owner]);

		const target = resolveMcpAddress(view, view.name, { nodeId: apiItemAddress("owner", "row-1") });

		expect(target.kind).toBe("api-item");
		if (target.kind === "api-item") {
			expect(target.item.label).toBe("Acme Inc");
			expect(target.owner).toBe(owner);
			// G8: the placeholder row's ancestors are the same chain its owner's real children get —
			// the owner itself is the nearest governor, not the view.
			expect(target.ancestors[0]).toBe(owner);
		}
	});

	it("R1 fix: a placeholder row's bare (non-composite) item id is no longer addressable on its own", () => {
		const owner: ViewNode = {
			id: "owner",
			type: "meta",
			label: "Leads",
			children: [],
			apiItemOrder: ["row-1"],
			apiItemState: { "row-1": { id: "row-1", label: "Acme Inc", kind: "placeholder" } },
		};
		const view = makeView([owner]);
		expect(() => resolveMcpAddress(view, view.name, { nodeId: "row-1" })).toThrow(McpNodeNotFoundError);
	});

	it("R1 fix: two different owners sharing the same raw row id resolve to two distinct composite addresses, not a collision", () => {
		const ownerA: ViewNode = {
			id: "owner-a",
			type: "meta",
			label: "Leads A",
			children: [],
			apiItemOrder: ["1"],
			apiItemState: { "1": { id: "1", label: "Acme Inc", kind: "placeholder" } },
		};
		const ownerB: ViewNode = {
			id: "owner-b",
			type: "meta",
			label: "Leads B (duplicate)",
			children: [],
			apiItemOrder: ["1"],
			apiItemState: { "1": { id: "1", label: "Acme Inc (dup)", kind: "placeholder" } },
		};
		const view = makeView([ownerA, ownerB]);

		const targetA = resolveMcpAddress(view, view.name, { nodeId: apiItemAddress("owner-a", "1") });
		const targetB = resolveMcpAddress(view, view.name, { nodeId: apiItemAddress("owner-b", "1") });

		expect(targetA.kind).toBe("api-item");
		expect(targetB.kind).toBe("api-item");
		if (targetA.kind === "api-item" && targetB.kind === "api-item") {
			expect(targetA.owner).toBe(ownerA);
			expect(targetB.owner).toBe(ownerB);
			expect(targetA.item.label).toBe("Acme Inc");
			expect(targetB.item.label).toBe("Acme Inc (dup)");
		}
	});

	it("E3: an unknown node id is refused with a descriptive error naming the view searched", () => {
		const view = makeView([unitNode("n1", { kind: "file", path: "a.md" })]);
		expect(() => resolveMcpAddress(view, view.name, { nodeId: "nope" })).toThrow(McpNodeNotFoundError);
		try {
			resolveMcpAddress(view, view.name, { nodeId: "nope" });
			expect.unreachable();
		} catch (err) {
			expect((err as Error).message).toContain("nope");
			expect((err as Error).message).toContain("Job Hunt");
		}
	});

	it("R1 fix: a node id that still (corrupt state) matches more than one target is refused, not silently resolved to the first", () => {
		// Two real ViewNodes sharing one id should never happen in practice, but the belt-and-
		// suspenders refusal exists precisely so a corrupt/hand-edited tree never silently writes
		// to the wrong one — it is refused exactly like an ambiguous path is.
		const dup1 = unitNode("dup", { kind: "file", path: "a.md" });
		const dup2 = unitNode("dup", { kind: "file", path: "b.md" });
		const view = makeView([dup1, dup2]);

		expect(() => resolveMcpAddress(view, view.name, { nodeId: "dup" })).toThrow(McpAmbiguousNodeIdError);
		try {
			resolveMcpAddress(view, view.name, { nodeId: "dup" });
			expect.unreachable();
		} catch (err) {
			const ambiguous = err as InstanceType<typeof McpAmbiguousNodeIdError>;
			expect(ambiguous.matches).toHaveLength(2);
		}
	});
});

describe("resolveMcpAddress — unique-path lookup across file/folder/block UnitRefs", () => {
	it("resolves a unique file path", () => {
		const node = unitNode("n1", { kind: "file", path: "Recruiting/Datadog.md" });
		const view = makeView([node]);
		const target = resolveMcpAddress(view, view.name, { path: "Recruiting/Datadog.md" });
		expect(target.id).toBe("n1");
	});

	it("resolves a unique folder path", () => {
		const node = unitNode("n1", { kind: "folder", path: "Recruiting" });
		const view = makeView([node]);
		const target = resolveMcpAddress(view, view.name, { path: "Recruiting" });
		expect(target.id).toBe("n1");
	});

	it("resolves a unique block path as path#subpath", () => {
		const node = unitNode("n1", { kind: "block", path: "Notes/Idea.md", subpath: "^abc123" });
		const view = makeView([node]);
		const target = resolveMcpAddress(view, view.name, { path: "Notes/Idea.md#^abc123" });
		expect(target.id).toBe("n1");
	});

	it("a path that happens to equal a file's path never matches a block ref pointing into a different subpath", () => {
		const node = unitNode("n1", { kind: "block", path: "Notes/Idea.md", subpath: "^abc123" });
		const view = makeView([node]);
		expect(() => resolveMcpAddress(view, view.name, { path: "Notes/Idea.md" })).toThrow(McpNodeNotFoundError);
	});

	it("E6: a path matching more than one node anywhere in the view is refused, listing every match's node id", () => {
		const first = unitNode("stripe-1", { kind: "file", path: "Recruiting/Stripe.md" });
		const second = unitNode("stripe-2", { kind: "file", path: "Recruiting/Stripe.md" });
		const view = makeView([first, second]);

		expect(() => resolveMcpAddress(view, view.name, { path: "Recruiting/Stripe.md" })).toThrow(McpAmbiguousPathError);
		try {
			resolveMcpAddress(view, view.name, { path: "Recruiting/Stripe.md" });
			expect.unreachable();
		} catch (err) {
			const ambiguous = err as InstanceType<typeof McpAmbiguousPathError>;
			expect(ambiguous.matches).toHaveLength(2);
			expect(ambiguous.matches.map((m) => m.id).sort()).toEqual(["stripe-1", "stripe-2"]);
			expect(ambiguous.message).toContain("stripe-1");
			expect(ambiguous.message).toContain("stripe-2");
			expect(ambiguous.message).toContain("Job Hunt");
		}
	});

	it("E6 across nested placements too: a duplicated unit nested at different depths is still refused", () => {
		const leafA = unitNode("stripe-a", { kind: "file", path: "Recruiting/Stripe.md" });
		const leafB = unitNode("stripe-b", { kind: "file", path: "Recruiting/Stripe.md" });
		const folder: ViewNode = { id: "folder", type: "meta", label: "Recruiting", children: [leafB] };
		const view = makeView([leafA, folder]);

		expect(() => resolveMcpAddress(view, view.name, { path: "Recruiting/Stripe.md" })).toThrow(McpAmbiguousPathError);
	});

	it("E3: a path with zero matches in the view is refused with a descriptive error naming the view searched", () => {
		const view = makeView([unitNode("n1", { kind: "file", path: "a.md" })]);
		try {
			resolveMcpAddress(view, view.name, { path: "nowhere.md" });
			expect.unreachable();
		} catch (err) {
			expect(err).toBeInstanceOf(McpNodeNotFoundError);
			expect((err as Error).message).toContain("nowhere.md");
			expect((err as Error).message).toContain("Job Hunt");
		}
	});
});

describe("extractMcpAddress — exactly one of nodeId/path", () => {
	it("accepts nodeId alone", () => {
		expect(extractMcpAddress({ nodeId: "abc" })).toEqual({ nodeId: "abc" });
	});
	it("accepts path alone", () => {
		expect(extractMcpAddress({ path: "a.md" })).toEqual({ path: "a.md" });
	});
	it("refuses when neither is given", () => {
		expect(() => extractMcpAddress({})).toThrow(/nodeId.*path/i);
	});
	it("refuses when both are given", () => {
		expect(() => extractMcpAddress({ nodeId: "abc", path: "a.md" })).toThrow(/not both/i);
	});
	it("ignores a blank string as if it were absent", () => {
		expect(() => extractMcpAddress({ nodeId: "" })).toThrow();
		expect(extractMcpAddress({ nodeId: "", path: "a.md" })).toEqual({ path: "a.md" });
	});
});

describe("pseudoNodeForApiItem / pseudoNodeForTarget", () => {
	it("builds a throwaway unit-typed pseudo-node carrying the item's own explicitStatusId", () => {
		const pseudo = pseudoNodeForApiItem({ id: "row-1", label: "Acme", kind: "placeholder", explicitStatusId: "s-applied" });
		expect(pseudo).toEqual({ id: "row-1", type: "unit", explicitStatusId: "s-applied" });
	});

	it("pseudoNodeForTarget returns the real node unchanged for a 'node' target", () => {
		const node = unitNode("n1", { kind: "file", path: "a.md" });
		const view = makeView([node]);
		const target = resolveMcpAddress(view, view.name, { nodeId: "n1" });
		expect(pseudoNodeForTarget(target)).toBe(node);
	});
});

describe("describeMcpTarget — ancestry breadcrumb for ambiguity errors", () => {
	it("includes the view name and every ancestor label/path down to the node itself", () => {
		const child = unitNode("child", { kind: "file", path: "Recruiting/Datadog.md" });
		const parent: ViewNode = { id: "parent", type: "meta", label: "Recruiting", children: [child] };
		const view = makeView([parent]);
		const target = resolveMcpAddress(view, view.name, { nodeId: "child" });

		const description = describeMcpTarget(target);
		expect(description).toContain("Job Hunt");
		expect(description).toContain("Recruiting");
		expect(description).toContain("Recruiting/Datadog.md");
	});
});

describe("R3 fix — resolveMcpAddress/visibleChildRows apply the same row-visibility rule the explorer does", () => {
	function visibilityOf(hiddenIds: string[], unresolvedOutsideIds: string[] = []): McpRowVisibility {
		return {
			isHidden: (node) => hiddenIds.includes(node.id),
			isUnresolvedOutside: (node) => unresolvedOutsideIds.includes(node.id),
		};
	}

	it("a hidden row is not itself addressable, but resolves lifted children with the hidden row appended as the furthest ancestor", () => {
		const child = unitNode("child", { kind: "file", path: "Recruiting/Hidden/Child.md" });
		const hiddenRow: ViewNode = { id: "hidden-row", type: "meta", label: "Hidden Folder", children: [child] };
		const view = makeView([hiddenRow]);
		const visibility = visibilityOf(["hidden-row"]);

		expect(() => resolveMcpAddress(view, view.name, { nodeId: "hidden-row" }, visibility)).toThrow(McpNodeNotFoundError);

		const target = resolveMcpAddress(view, view.name, { nodeId: "child" }, visibility);
		expect(target.kind).toBe("node");
		// The hidden row is appended at the *end* (the furthest governor), matching
		// `ExplorerView.visibleFolderSourceRows`'s `liftedAncestors = [...ancestors, node]` — a
		// closer, visible governor would still win over it.
		expect(target.ancestors[0]).toBe(view);
		expect(target.ancestors[target.ancestors.length - 1]).toBe(hiddenRow);
	});

	it("a lifted child that is itself hidden/unresolved is dropped outright, bug-compatible with the explorer's one-level lift", () => {
		const grandchild = unitNode("grandchild", { kind: "file", path: "a.md" });
		const doublyHiddenChild: ViewNode = { id: "doubly-hidden", type: "meta", label: "Also hidden", children: [grandchild] };
		const hiddenRow: ViewNode = { id: "hidden-row", type: "meta", label: "Hidden Folder", children: [doublyHiddenChild] };
		const view = makeView([hiddenRow]);
		const visibility = visibilityOf(["hidden-row", "doubly-hidden"]);

		expect(() => resolveMcpAddress(view, view.name, { nodeId: "doubly-hidden" }, visibility)).toThrow(McpNodeNotFoundError);
		expect(() => resolveMcpAddress(view, view.name, { nodeId: "grandchild" }, visibility)).toThrow(McpNodeNotFoundError);
	});

	it("an unresolved Outside-Vault-managed row and its whole subtree are skipped, not just the row itself", () => {
		const child = unitNode("child", { kind: "file", path: "/outside/child.md" });
		const unresolvedRow: ViewNode = { id: "unresolved-row", type: "meta", label: "Outside Folder", children: [child] };
		const view = makeView([unresolvedRow]);
		const visibility = visibilityOf([], ["unresolved-row"]);

		expect(() => resolveMcpAddress(view, view.name, { nodeId: "unresolved-row" }, visibility)).toThrow(McpNodeNotFoundError);
		// Unlike a hidden row, an unresolved Outside-Vault row's children are not lifted — the
		// whole subtree renders "as if it doesn't exist" (ExplorerView.isOutsideManagedAndUnresolved).
		expect(() => resolveMcpAddress(view, view.name, { nodeId: "child" }, visibility)).toThrow(McpNodeNotFoundError);
	});

	it("defaults to alwaysVisible when no visibility is supplied, matching this module's pre-R3 behaviour", () => {
		const node = unitNode("n1", { kind: "file", path: "a.md" });
		const view = makeView([node]);
		const target = resolveMcpAddress(view, view.name, { nodeId: "n1" });
		expect(target.kind).toBe("node");
	});
});

describe("PR-13 (G12) — addressing across the hierarchies of one item", () => {
	const hierarchy = (id: string, name: string, children: ViewNode[]) => ({ id, name, type: "meta" as const, children });
	const diskRows = (rows: { id: string; path: string; isFolder: boolean }[]): McpRowVisibility => ({
		isHidden: () => false,
		isUnresolvedOutside: () => false,
		diskRowsOf: () => rows,
	});

	/** A module that holds Disk, a shown Meta and a second Meta that is not shown, each with one placed file. */
	function module(): { view: View; mod: ViewNode } {
		const mod: ViewNode = {
			...unitNode("mod", { kind: "folder", path: "Proj" }),
			hierarchies: [
				hierarchy("h-meta", "Meta", [unitNode("in-meta", { kind: "file", path: "Proj/a.md" })]),
				hierarchy("h-ex2", "Example 2", [unitNode("in-ex2", { kind: "file", path: "loose.md" })]),
			],
			shownHierarchyId: "h-meta",
		};
		return { view: makeView([mod]), mod };
	}

	it("a row of a hierarchy that is not shown resolves by id and by path, naming its hierarchy", () => {
		const { view } = module();
		const byId = resolveMcpAddress(view, view.name, { nodeId: "in-ex2" });
		expect(byId.kind).toBe("node");
		expect(byId.hierarchy).toBe("Example 2");
		expect(resolveMcpAddress(view, view.name, { path: "loose.md" }).id).toBe("in-ex2");
		// Its ancestors are the module and the view, so the module's own status settings govern it.
		expect(byId.ancestors[0].id).toBe("mod");
	});

	it("a path matching a Disk row and a Meta row of the same file is ambiguous, and the refusal lists each id with its hierarchy", () => {
		const { view, mod } = module();
		const diskId = diskRowAddress(mod.id, DISK_HIERARCHY_ID, "Proj/a.md");
		const visibility = diskRows([{ id: diskId, path: "Proj/a.md", isFolder: false }]);
		let error: Error | undefined;
		try {
			resolveMcpAddress(view, view.name, { path: "Proj/a.md" }, visibility);
		} catch (err) {
			error = err as Error;
		}
		expect(error).toBeInstanceOf(McpAmbiguousPathError);
		expect(error!.message).toContain('nodeId "in-meta"');
		expect(error!.message).toContain(`nodeId "${diskId}"`);
		expect(error!.message).toContain('in hierarchy "Meta"');
		expect(error!.message).toContain('in hierarchy "Disk"');
		// Either id on its own is unambiguous.
		expect(resolveMcpAddress(view, view.name, { nodeId: diskId }, visibility).kind).toBe("disk-row");
		expect(resolveMcpAddress(view, view.name, { nodeId: "in-meta" }, visibility).kind).toBe("node");
	});

	it("a Disk row with no placed twin resolves by path to a disk-row target owned by the module", () => {
		const { view, mod } = module();
		const diskId = diskRowAddress(mod.id, DISK_HIERARCHY_ID, "Proj/b.md");
		const target = resolveMcpAddress(view, view.name, { path: "Proj/b.md" }, diskRows([{ id: diskId, path: "Proj/b.md", isFolder: false }]));
		expect(target).toMatchObject({ kind: "disk-row", id: diskId, hierarchyId: DISK_HIERARCHY_ID, path: "Proj/b.md", isFolder: false, hierarchy: "Disk" });
		if (target.kind === "disk-row") expect(target.owner).toBe(mod);
	});

	it("only a module has a Disk: a folder-less unit never asks for its Disk rows", () => {
		const file = unitNode("f", { kind: "file", path: "Proj/x.md" });
		const view = makeView([file]);
		let asked = 0;
		const visibility: McpRowVisibility = { isHidden: () => false, isUnresolvedOutside: () => false, diskRowsOf: () => (asked++, []) };
		expect(() => resolveMcpAddress(view, view.name, { nodeId: "nope" }, visibility)).toThrow(McpNodeNotFoundError);
		expect(asked).toBe(0);
	});

	describe("the composite Disk-row id, built like apiItemAddress", () => {
		it("round-trips owner, hierarchy and path, whatever characters they hold", () => {
			const id = diskRowAddress("own:er", "h::1", "Boats & 船/Sub #1/a b.md");
			expect(id.split("::")).toHaveLength(3);
			expect(parseDiskRowAddress(id)).toEqual({ ownerId: "own:er", hierarchyId: "h::1", path: "Boats & 船/Sub #1/a b.md" });
		});

		it("is unique by owner, by hierarchy and by path", () => {
			const ids = new Set([
				diskRowAddress("a", DISK_HIERARCHY_ID, "P/x.md"),
				diskRowAddress("b", DISK_HIERARCHY_ID, "P/x.md"),
				diskRowAddress("a", "h-src", "P/x.md"),
				diskRowAddress("a", DISK_HIERARCHY_ID, "P/y.md"),
			]);
			expect(ids.size).toBe(4);
		});

		it("two modules listing the same path give two distinct ids, so a bare path between them is ambiguous", () => {
			const one: ViewNode = unitNode("m1", { kind: "folder", path: "A" });
			const two: ViewNode = unitNode("m2", { kind: "folder", path: "B" });
			const view = makeView([one, two]);
			const visibility: McpRowVisibility = {
				isHidden: () => false,
				isUnresolvedOutside: () => false,
				diskRowsOf: (owner) => [{ id: diskRowAddress(owner.id, DISK_HIERARCHY_ID, "Shared/x.md"), path: "Shared/x.md", isFolder: false }],
			};
			expect(() => resolveMcpAddress(view, view.name, { path: "Shared/x.md" }, visibility)).toThrow(McpAmbiguousPathError);
			expect(resolveMcpAddress(view, view.name, { nodeId: diskRowAddress("m2", DISK_HIERARCHY_ID, "Shared/x.md") }, visibility)).toMatchObject({ kind: "disk-row", owner: two });
		});

		it("is neither an API item address (two parts) nor a node id: parseDiskRowAddress refuses both", () => {
			expect(parseDiskRowAddress(apiItemAddress("owner", "row-1"))).toBeNull();
			expect(parseDiskRowAddress("plain-node-id")).toBeNull();
			expect(parseDiskRowAddress("a::b::%E0%A4%A")).toBeNull();
		});

		it("an unknown Disk-row id is not found, naming the view", () => {
			const { view } = module();
			expect(() => resolveMcpAddress(view, view.name, { nodeId: diskRowAddress("mod", DISK_HIERARCHY_ID, "Proj/missing.md") }, diskRows([]))).toThrow(/view "Job Hunt"/);
		});
	});
});
