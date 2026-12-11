import { McpTool } from "./mcp-protocol";
import {
	McpAncestorChain,
	McpRowVisibility,
	apiItemAddress,
	extractMcpAddress,
	pseudoNodeForApiItem,
	pseudoNodeForTarget,
	resolveMcpAddress,
	visibleChildRows,
} from "./mcp-node-resolver";
import { resolveOutsidePath } from "./folder-source-outside";
import { StatusesManager } from "./statuses";
import { ApiItemState, View, ViewNode } from "./types";
import { ViewsManager, nodeHasApiRows } from "./views";
import { DISK_HIERARCHY_ID, META_HIERARCHY_NAME, childrenOf, depthMapOf, folderSourceOf, hierarchyEntriesOf, hierarchyListOf, isLegacyRow, showsHierarchy, type HierarchyEntry, type HierarchyLike } from "./hierarchies";
import { McpDiskEnv, McpHierarchySummary, McpNodeSummary, MirrorScope, diskScopeFor, flattenMirrorRows, folderScopeFor, hierarchySortOf, listMirrorRows, listStoredFolderRows, statusSummary } from "./mcp-hierarchy-listing";
import { McpHierarchyError, McpResolvedTarget, optionalHierarchyArg, selectHierarchyEntry } from "./mcp-node-resolver";
import { resolveDepth } from "./hierarchy-depth";
import { folderRowKey } from "./folder-hierarchy-depth";

/**
 * PR-2.F1: the read and status-write MCP tools built on top of PR-1.S1's HTTP/JSON-RPC scaffold —
 * `list_views`, `list_nodes`, `list_status_sets`, `get_node_status`, `set_node_status`. No file,
 * folder or node-placement mutation lives here (the PR's own fence, F2): every write only ever
 * assigns `ViewNode.explicitStatusId` (via the existing `ViewsManager.setExplicitStatus`) or an
 * API/CSV/markdown-table row's `apiItemState[rowId].explicitStatusId` (via the existing
 * `ViewsManager.setApiItemStatus`) — both already go through `ViewsManager`'s own save path
 * (`save()` -> `persist()` + `notifyChange()`), so a status write here re-renders and saves
 * exactly the way clicking a status dot in the explorer already does.
 */

export interface McpStatusToolsContext {
	getViewsManager: () => ViewsManager;
	getStatusesManager: () => StatusesManager;
	/** Q5: every reply names the vault this server is attached to, so an agent that reaches the
	 * wrong vault's server (several vaults, one device, each its own port) notices immediately. */
	getVaultName: () => string;
	getVaultPath: () => string;
	/** R3 fix: the device-local Outside-Vault Folder source path for a node id (same store the
	 * explorer's own `isOutsideManagedAndUnresolved` reads, `plugin.folderSourcePathStore`) — needed
	 * so these tools can skip an unresolved Outside-Vault row exactly as the explorer does. Returns
	 * `""` for a node with no stored path, matching `FolderSourcePathStore.get`'s own default. */
	getFolderSourcePath: (nodeId: string) => string;
	/** PR-13 (G12): what listing a module's Disk needs (the vault's folder cache, the hide list, Show hidden). Without
	 * it a Disk lists nothing, as a bare unit-test fixture with no vault would. */
	getDiskEnv?: () => McpDiskEnv;
}

export interface VaultIdentity {
	name: string;
	path: string;
}

/** Exported (PR-3.F1): the arranging tools in `mcp-arrange-tools.ts` name the same vault in every
 * reply as these status/read tools do — this is the one place that shape is built, so the two
 * modules can never drift on it. Typed over just the two getters it needs, so it structurally
 * accepts an `McpArrangeToolsContext` too without either context type depending on the other. */
export function vaultIdentity(ctx: Pick<McpStatusToolsContext, "getVaultName" | "getVaultPath">): VaultIdentity {
	return { name: ctx.getVaultName(), path: ctx.getVaultPath() };
}

export function viewIdentity(view: View): { id: string; name: string } {
	return { id: view.id, name: view.name };
}

/** Case/whitespace-insensitive view lookup by id first (exact), then by name — `view: "Job Hunt"`
 * in every spec example is a name, not an id, but accepting either costs nothing and matches how
 * every other address in this file (node id or path) already accepts more than one kind of key.
 * Exported (PR-3.F1) so the arranging tools resolve a view the same way, rather than growing a
 * second, possibly-divergent lookup. */
export function findView(viewsManager: ViewsManager, viewArg: string): View | null {
	const byId = viewsManager.getView(viewArg);
	if (byId) return byId;
	const lower = viewArg.trim().toLowerCase();
	return viewsManager.getViews().find((v) => v.name.trim().toLowerCase() === lower) ?? null;
}

/** Q3: read tools default to the open view when `view` is omitted. */
function resolveViewForRead(viewsManager: ViewsManager, viewArg: unknown): View {
	if (typeof viewArg === "string" && viewArg.trim().length > 0) {
		const view = findView(viewsManager, viewArg);
		if (!view) throw new Error(`No view named or with id "${viewArg}" was found.`);
		return view;
	}
	return viewsManager.getActiveView();
}

/** E7: write tools never fall back to the active view — a missing `view` argument is refused
 * outright, not silently defaulted. Exported (PR-3.F1) so every write tool (status writes here,
 * arranging writes in `mcp-arrange-tools.ts`) shares this one rule; `toolName` only changes the
 * wording of the refusal message, never the rule itself. */
export function resolveViewForWrite(viewsManager: ViewsManager, viewArg: unknown, toolName: string): View {
	if (typeof viewArg !== "string" || viewArg.trim().length === 0) {
		throw new Error(`${toolName} requires a "view" argument naming the view to write to; unlike the read tools, it never falls back to the active view.`);
	}
	const view = findView(viewsManager, viewArg);
	if (!view) throw new Error(`No view named or with id "${viewArg}" was found.`);
	return view;
}

/** What listing a Disk or a Folder hierarchy's derived rows reads: the plugin's `getDiskEnv`, with the device-local
 * Outside-Vault root lookup the status context already has. Without a `getDiskEnv` nothing of either is listed. */
function diskEnvOf(ctx: McpStatusToolsContext): McpDiskEnv | undefined {
	const env = ctx.getDiskEnv?.();
	return env ? { outsideRoot: ctx.getFolderSourcePath, ...env } : undefined;
}

/** PR-13 (G12, R1): the rows a user-made Folder hierarchy derives under one of its sub-folder rows, by the depth rule
 * (`ExplorerView.renderNode`: a row the hierarchy's source manages, that is a folder with nothing of its own under it,
 * lists its children when its depth is One level or All levels). `undefined` for any other row. */
function derivedFolderScope(viewsManager: ViewsManager, view: View, env: McpDiskEnv, node: ViewNode): { scope: MirrorScope; fromKey: string } | undefined {
	if (node.ref?.kind !== "folder" || !node.folderSourceManaged) return undefined;
	if (childrenOf(node).length > 0 || nodeHasApiRows(node) || showsHierarchy(node)) return undefined;
	const found = viewsManager.getFolderScopeOf(view.id, node);
	if (!found) return undefined;
	const scope = folderScopeFor(view, found, found.source.location === "outside" ? (env.outsideRoot?.(found.host.id) ?? "") : "");
	const fromKey = folderRowKey(found.source, node.ref.path);
	if (resolveDepth(depthMapOf(found.host, found.hierarchyId), scope.rootKey, fromKey) === "off") return undefined;
	return { scope, fromKey };
}

/** The rows under one row of a Disk, or of the rows a Folder hierarchy derives, addressed by its own id. The sort that
 * governs them is the module's Disk sort, or the sort of the sub-folder row the derived rows hang from (the first
 * of the ancestors a derived row is given). */
function listDiskRowChildren(w: ListWalk, target: Extract<McpResolvedTarget, { kind: "disk-row" }>): { rows: McpNodeSummary[]; truncated?: true; omitted?: number } {
	if (!w.env) return { rows: [] };
	if (target.hierarchyId === DISK_HIERARCHY_ID) {
		return listMirrorRows(w.env, diskScopeFor(w.view, target.owner), hierarchySortOf(target.owner, DISK_HIERARCHY_ID), target.ancestors, target.path, w.sm);
	}
	const subFolder = target.ancestors[0] as ViewNode;
	const derived = derivedFolderScope(w.viewsManager, w.view, w.env, subFolder);
	return derived ? listMirrorRows(w.env, derived.scope, subFolder, target.ancestors, target.path, w.sm) : { rows: [] };
}

/** The Folder hierarchy entry a sub-folder row lists its derived rows under, with those rows. */
function summarizeDerivedFolder(w: ListWalk, node: ViewNode, ancestors: McpAncestorChain): { entry: HierarchyEntry; summary: McpHierarchySummary } | undefined {
	const derived = w.env ? derivedFolderScope(w.viewsManager, w.view, w.env, node) : undefined;
	if (!w.env || !derived) return undefined;
	const listing = listMirrorRows(w.env, derived.scope, node, [node, ...ancestors], derived.fromKey, w.sm);
	const { scope } = derived;
	const entry: HierarchyEntry = { id: scope.hierarchyId, name: scope.hierarchyName, type: "folder", shown: true, locked: true };
	return { entry, summary: { name: entry.name, type: "folder", shown: true, children: listing.rows, ...(listing.truncated ? { truncated: true as const, omitted: listing.omitted } : {}) } };
}

/** R3 fix: builds the same two visibility checks the explorer applies before a row ever renders
 * (`ViewsManager.managedRowFilterState` for a YAML-hidden Folder-source row, `resolveOutsidePath`
 * against the device-local path for an unresolved Outside-Vault row) — bound to one `view` so every
 * resolver/summarizer call for that view sees an identical, render-accurate node tree instead of
 * each tool re-deriving its own notion of "which rows exist". */
function buildRowVisibility(ctx: McpStatusToolsContext, view: View): McpRowVisibility {
	const viewsManager = ctx.getViewsManager();
	const sm = ctx.getStatusesManager();
	return {
		diskRowsOf: (owner, ancestors) => {
			const env = diskEnvOf(ctx);
			if (!env || !viewsManager.isDiskOffered(view, owner)) return [];
			return flattenMirrorRows(listMirrorRows(env, diskScopeFor(view, owner), hierarchySortOf(owner, DISK_HIERARCHY_ID), ancestors, owner.ref?.path ?? "", sm).rows);
		},
		folderRowsOf: (node, ancestors) => {
			const env = diskEnvOf(ctx);
			const derived = env ? derivedFolderScope(viewsManager, view, env, node) : undefined;
			if (!env || !derived) return [];
			const rows = flattenMirrorRows(listMirrorRows(env, derived.scope, node, [node, ...ancestors], derived.fromKey, sm).rows);
			return rows.map((row) => ({ ...row, hierarchyId: derived.scope.hierarchyId, hierarchy: derived.scope.hierarchyName, host: derived.scope.host }));
		},
		isHidden: (node) => viewsManager.managedRowFilterState(view.id, node) === "hidden",
		isUnresolvedOutside: (node) => {
			if (!node.folderSourceManaged || !node.folderSourceOwnerId) return false;
			const owner = viewsManager.getNode(view.id, node.folderSourceOwnerId);
			if (!owner || folderSourceOf(owner)?.location !== "outside") return false;
			return !resolveOutsidePath(ctx.getFolderSourcePath(owner.id));
		},
	};
}

export type { McpHierarchySummary, McpNodeSummary };

/** What one `list_nodes` walk reads from: the view, the managers, the row-visibility rules and the Disk environment. */
interface ListWalk {
	view: View;
	viewsManager: ViewsManager;
	sm: StatusesManager;
	visibility: McpRowVisibility;
	env: McpDiskEnv | undefined;
}

function summarizeApiItem(item: ApiItemState, ownerId: string, ancestors: McpAncestorChain, sm: StatusesManager): McpNodeSummary {
	const pseudo = pseudoNodeForApiItem(item);
	const governor = sm.findGoverningAncestor(ancestors, pseudo);
	const resolved = governor ? sm.resolveNodeStatus(ancestors, pseudo) : null;
	return {
		id: apiItemAddress(ownerId, item.id),
		type: "api-item",
		label: item.label,
		explicitStatusId: item.explicitStatusId ?? null,
		resolvedStatus: resolved ? statusSummary(resolved) : null,
		hierarchies: [],
	};
}

/** R3 fix: a view's rows, nested — `visibleChildRows` (shared with the resolver's own walk) drops a
 * YAML-hidden or unresolved-Outside-Vault row and lifts the first's children in its place, so
 * `list_nodes`'s tree matches what the explorer actually renders rather than showing every row
 * unconditionally. */
function summarizeChildren(w: ListWalk, nodes: ViewNode[], ancestors: McpAncestorChain): McpNodeSummary[] {
	return visibleChildRows(nodes, ancestors, w.visibility).map(({ node, ancestors: rowAncestors }) => summarizeNode(w, node, rowAncestors));
}

/** The hierarchies a row offers, in popup order (Disk first on a module, then creation order), with Disk left out
 * where it is not offered (the vault root, an Outside-Vault row). A row still in the old shape is one implicit Meta
 * hierarchy when it holds anything, and has none otherwise. */
export function hierarchyEntriesFor(viewsManager: ViewsManager, view: View, node: ViewNode): HierarchyEntry[] {
	const entries = hierarchyEntriesOf(node).filter((entry) => entry.id !== DISK_HIERARCHY_ID || viewsManager.isDiskOffered(view, node));
	if (isLegacyRow(node) && childrenOf(node).length > 0) {
		entries.push({ id: "", name: META_HIERARCHY_NAME, type: "meta", shown: true, locked: false });
	}
	return entries;
}

/** One hierarchy of a row as `list_nodes` returns it: its rows, then (for a data-source one) its placeholder rows. */
function summarizeHierarchy(w: ListWalk, node: ViewNode, entry: HierarchyEntry, ancestors: McpAncestorChain): McpHierarchySummary {
	const base = { name: entry.name, type: entry.type, shown: entry.shown };
	const childAncestors: McpAncestorChain = [node, ...ancestors];
	if (entry.type === "disk") {
		const listing = w.env ? listMirrorRows(w.env, diskScopeFor(w.view, node), hierarchySortOf(node, DISK_HIERARCHY_ID), childAncestors, node.ref?.path ?? "", w.sm) : { rows: [] };
		return { ...base, children: listing.rows, ...(listing.truncated ? { truncated: true as const, omitted: listing.omitted } : {}) };
	}
	const holder: HierarchyLike | undefined = entry.id === "" ? (node as unknown as HierarchyLike) : hierarchyListOf(node).find((h) => (h as { id?: string }).id === entry.id);
	if (!holder) return { ...base, children: [] };
	let children: McpNodeSummary[];
	let omitted = 0;
	if (entry.type === "folder" && holder.folderSource) {
		// G12: a Folder hierarchy's list obeys the same cut as Disk's (hide, then the hierarchy's own sort, then the first
		// 500), so an agent reading a 600-file folder gets the rows the tree draws first, never 600 rows or a stored-order slice.
		const cut = listStoredFolderRows(visibleChildRows(holder.children, childAncestors, w.visibility), node, entry.id, holder.folderSource, childAncestors, w.env, w.sm);
		omitted = cut.omitted;
		children = cut.shown.map(({ node: child, ancestors: rowAncestors }) => summarizeNode(w, child, rowAncestors));
	} else {
		children = summarizeChildren(w, holder.children, childAncestors);
	}
	if (holder.apiItemOrder) {
		for (const itemId of holder.apiItemOrder) {
			const item = holder.apiItemState?.[itemId];
			if (item) children.push(summarizeApiItem(item, node.id, childAncestors, w.sm));
		}
	}
	return { ...base, children, ...(omitted > 0 ? { truncated: true as const, omitted } : {}) };
}

function summarizeNode(w: ListWalk, node: ViewNode, ancestors: McpAncestorChain): McpNodeSummary {
	const governor = w.sm.findGoverningAncestor(ancestors, node);
	const resolved = governor ? w.sm.resolveNodeStatus(ancestors, node) : null;
	const entries = hierarchyEntriesFor(w.viewsManager, w.view, node);
	const hierarchies = entries.map((entry) => summarizeHierarchy(w, node, entry, ancestors));
	// A sub-folder row of a Folder hierarchy that shows nothing of its own lists the rows the hierarchy derives under it.
	const derived = summarizeDerivedFolder(w, node, ancestors);
	if (derived) hierarchies.push(derived.summary);
	return {
		id: node.id,
		type: node.type,
		label: node.label,
		ref: node.ref,
		explicitStatusId: node.explicitStatusId ?? null,
		resolvedStatus: resolved ? statusSummary(resolved) : null,
		hierarchies,
	};
}

/** G7: every view's id, name and `inboxMode`. */
export function createListViewsTool(ctx: McpStatusToolsContext): McpTool {
	return {
		name: "list_views",
		description: "Returns every view's id, name and inboxMode. Takes no arguments.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		handler: () => ({
			vault: vaultIdentity(ctx),
			views: ctx.getViewsManager().getViews().map((v) => ({ id: v.id, name: v.name, inboxMode: v.inboxMode })),
		}),
	};
}

/** G7: one view's node tree, nested, defaulting to the open view when `view` is omitted. A `parentNodeId` narrows the
 * result to that node's own children instead of the whole view root — an unknown id is refused the same way
 * `get_node_status`/`set_node_status` refuse one (E3), and a placeholder/API row (which has no children of its own)
 * is refused rather than silently returning an empty list.
 *
 * PR-13 (G12): every node carries `hierarchies: [{ name, type, shown, children }]` in popup order, replacing the
 * flat `children` field. With `parentNodeId`, `hierarchy` (a name, case-insensitive) picks which of that node's
 * hierarchies to return; it is required when the node has more than one (a module with Disk and Meta has two) and a
 * schema error without `parentNodeId`, because the view root has none. Disk and Folder hierarchies are cut at 500 rows
 * per folder and say so with `truncated: true` and `omitted`. */
export function createListNodesTool(ctx: McpStatusToolsContext): McpTool {
	return {
		name: "list_nodes",
		description:
			"Returns a nested tree of a view's nodes (id, type, label/ref, explicitStatusId, resolved status, hierarchies). " +
			"Each node's \"hierarchies\" is a list of { name, type, shown, children } in the order of the hierarchy popup (Disk first on a module, then the others in creation order); " +
			"it replaces the old flat \"children\" field, so read a node's children from the hierarchy that holds them. A Disk or Folder hierarchy lists at most 500 rows per folder; " +
			'a folder that was cut carries "truncated": true and the count "omitted". `view` (optional, name or id) defaults to the currently-open view. ' +
			"`parentNodeId` (optional) narrows the result to one node's own children. `hierarchy` (optional, a name matched case-insensitively) picks which hierarchy of that node to " +
			"list; it needs `parentNodeId` and is required when the node has more than one hierarchy (the error lists the names). Disk rows can be read, never written.",
		inputSchema: {
			type: "object",
			properties: { view: { type: "string" }, parentNodeId: { type: "string" }, hierarchy: { type: "string" } },
			additionalProperties: false,
		},
		handler: (args) => {
			const viewsManager = ctx.getViewsManager();
			const statusesManager = ctx.getStatusesManager();
			const view = resolveViewForRead(viewsManager, args.view);
			const visibility = buildRowVisibility(ctx, view);
			const walk: ListWalk = { view, viewsManager, sm: statusesManager, visibility, env: diskEnvOf(ctx) };
			const hierarchyArg = optionalHierarchyArg(args, "list_nodes");
			const hasParent = typeof args.parentNodeId === "string" && args.parentNodeId.length > 0;

			if (!hasParent) {
				if (hierarchyArg !== undefined) {
					throw new McpHierarchyError('list_nodes: "hierarchy" needs a "parentNodeId" — the view root has no hierarchies.');
				}
				return { vault: vaultIdentity(ctx), view: viewIdentity(view), nodes: summarizeChildren(walk, view.root, [view]) };
			}

			const target = resolveMcpAddress(view, view.name, { nodeId: args.parentNodeId as string }, visibility);
			if (target.kind === "api-item") {
				throw new Error(`Node "${args.parentNodeId}" in view "${view.name}" is a placeholder row and has no children.`);
			}
			if (target.kind === "disk-row") {
				const isDisk = target.hierarchyId === DISK_HIERARCHY_ID;
				const entries: HierarchyEntry[] = target.isFolder ? [{ id: target.hierarchyId, name: target.hierarchy, type: isDisk ? "disk" : "folder", shown: true, locked: true }] : [];
				const entry = selectHierarchyEntry(entries, hierarchyArg, "list_nodes", `${isDisk ? "Disk" : target.hierarchy} row "${target.id}"`);
				const listing =
					entry && walk.env
						? listDiskRowChildren(walk, target)
						: { rows: [] as McpNodeSummary[] };
				return {
					vault: vaultIdentity(ctx),
					view: viewIdentity(view),
					...(entry ? { hierarchy: { name: entry.name, type: entry.type, shown: entry.shown } } : {}),
					nodes: listing.rows,
					...("truncated" in listing && listing.truncated ? { truncated: true, omitted: listing.omitted } : {}),
				};
			}

			const entries = hierarchyEntriesFor(viewsManager, view, target.node);
			const derived = summarizeDerivedFolder(walk, target.node, target.ancestors);
			const entry = selectHierarchyEntry(derived ? [...entries, derived.entry] : entries, hierarchyArg, "list_nodes", `node "${target.id}"`);
			if (!entry) return { vault: vaultIdentity(ctx), view: viewIdentity(view), nodes: [] };
			const summary = derived && entry === derived.entry ? derived.summary : summarizeHierarchy(walk, target.node, entry, target.ancestors);
			const { children: listedRows } = summary; // the reply's own field, not a ViewNode's child list
			return {
				vault: vaultIdentity(ctx),
				view: viewIdentity(view),
				hierarchy: { name: summary.name, type: summary.type, shown: summary.shown },
				nodes: listedRows,
				...(summary.truncated ? { truncated: true, omitted: summary.omitted } : {}),
			};
		},
	};
}

/** G7: every status set, with its ordered statuses and default — a set with zero statuses still
 * returns normally, with an empty `statuses` array (not an error). */
export function createListStatusSetsTool(ctx: McpStatusToolsContext): McpTool {
	return {
		name: "list_status_sets",
		description: "Returns every status set: id, name, ordered statuses[] (id/label/color) and defaultStatusId. Takes no arguments.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		handler: () => ({
			vault: vaultIdentity(ctx),
			statusSets: ctx
				.getStatusesManager()
				.getStatusSets()
				.map((set) => ({
					id: set.id,
					name: set.name,
					statuses: set.statuses.map((s) => ({ id: s.id, label: s.label, color: s.color, isCompleted: !!s.isCompleted, isCancelled: !!s.isCancelled })),
					defaultStatusId: set.defaultStatusId,
				})),
		}),
	};
}

/** G2: a node's own `explicitStatusId`, its resolved/inherited status, and the governing status
 * set's id/name. `resolvedStatus: null` (no governor reaches this node, or its kind is excluded via
 * `applyTo`, E5) is a normal reply, never an error — unlike `set_node_status`, this tool never
 * refuses for that reason. */
export function createGetNodeStatusTool(ctx: McpStatusToolsContext): McpTool {
	return {
		name: "get_node_status",
		description:
			'Reads a node\'s own explicitStatusId, its resolved/inherited status, and the governing status set. Addressed by "nodeId", or by "path" ' +
			'only when that path matches exactly one node in the view. `view` (optional, name or id) defaults to the currently-open view.',
		inputSchema: {
			type: "object",
			properties: { view: { type: "string" }, nodeId: { type: "string" }, path: { type: "string" } },
			additionalProperties: false,
		},
		handler: (args) => {
			const viewsManager = ctx.getViewsManager();
			const statusesManager = ctx.getStatusesManager();
			const view = resolveViewForRead(viewsManager, args.view);
			const address = extractMcpAddress(args);
			const target = resolveMcpAddress(view, view.name, address, buildRowVisibility(ctx, view));
			const pseudo = pseudoNodeForTarget(target);
			const governor = statusesManager.findGoverningAncestor(target.ancestors, pseudo);
			const resolved = governor ? statusesManager.resolveNodeStatus(target.ancestors, pseudo) : null;
			const governingSet = governor?.statusSetId ? statusesManager.getStatusSet(governor.statusSetId) : undefined;

			return {
				vault: vaultIdentity(ctx),
				view: viewIdentity(view),
				nodeId: target.id,
				explicitStatusId: pseudo.explicitStatusId ?? null,
				resolvedStatus: resolved ? statusSummary(resolved) : null,
				governingStatusSet: governingSet ? { id: governingSet.id, name: governingSet.name } : null,
			};
		},
	};
}

/** G3/GP4/GP5: writes a node's status by label, resolved case-insensitively against its governing
 * status set. Routes the write automatically — `ViewNode.explicitStatusId` for a real node,
 * `apiItemState[rowId].explicitStatusId` for a placeholder row — the caller never says which kind
 * it addressed. E7: `view` is required; this tool never falls back to the active view. E5: refused
 * outright (not a null reply, unlike `get_node_status`) when no status set governs the node. */
export function createSetNodeStatusTool(ctx: McpStatusToolsContext): McpTool {
	return {
		name: "set_node_status",
		description:
			'Writes a node\'s status by label (case-insensitive) against its governing status set. Addressed by "nodeId", or by "path" only when ' +
			'that path matches exactly one node in the view. "view" is required — this tool never falls back to the active view.',
		inputSchema: {
			type: "object",
			properties: { view: { type: "string" }, nodeId: { type: "string" }, path: { type: "string" }, statusLabel: { type: "string" } },
			required: ["view", "statusLabel"],
			additionalProperties: false,
		},
		handler: (args) => {
			const viewsManager = ctx.getViewsManager();
			const statusesManager = ctx.getStatusesManager();
			const view = resolveViewForWrite(viewsManager, args.view, "set_node_status");
			const address = extractMcpAddress(args);
			const target = resolveMcpAddress(view, view.name, address, buildRowVisibility(ctx, view));
			const pseudo = pseudoNodeForTarget(target);

			const governor = statusesManager.findGoverningAncestor(target.ancestors, pseudo);
			if (!governor?.statusSetId) {
				throw new Error(`No status set governs node "${target.id}" in view "${view.name}" — set_node_status requires a reachable governor.`);
			}
			const set = statusesManager.getStatusSet(governor.statusSetId);
			if (!set || set.statuses.length === 0) {
				throw new Error(`No status set governs node "${target.id}" in view "${view.name}" — its governor's status set has no statuses.`);
			}

			if (typeof args.statusLabel !== "string" || args.statusLabel.trim().length === 0) {
				throw new Error('set_node_status requires a "statusLabel" argument.');
			}
			const wanted = args.statusLabel.trim().toLowerCase();
			const match = set.statuses.find((s) => s.label.trim().toLowerCase() === wanted);
			if (!match) {
				throw new Error(`Unknown status label "${args.statusLabel}" for status set "${set.name}". Valid labels: ${set.statuses.map((s) => s.label).join(", ") || "(none)"}.`);
			}

			const previous = statusesManager.resolveNodeStatus(target.ancestors, pseudo);

			if (target.kind === "node") {
				viewsManager.setExplicitStatus(view.id, target.node.id, match.id);
			} else if (target.kind === "api-item") {
				viewsManager.setApiItemStatus(view.id, target.owner.id, target.item.id, match.id);
			} else {
				viewsManager.setDiskRowStatus(view.id, target.owner.id, target.path, match.id, target.hierarchyId);
			}

			return {
				vault: vaultIdentity(ctx),
				view: viewIdentity(view),
				nodeId: target.id,
				previousStatus: previous ? statusSummary(previous) : null,
				newStatus: statusSummary(match),
			};
		},
	};
}
