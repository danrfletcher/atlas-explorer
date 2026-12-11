import type { App } from "obsidian";
import { Vault } from "obsidian";
import { vi } from "vitest";
import type { CachedMetadata } from "obsidian";
import { StatusesManager } from "../../src/statuses";
import type { FolderSourceConfig, Unit, UnitRef, View, ViewNode } from "../../src/types";
import { ViewsManager } from "../../src/views";
import { McpArrangeToolsContext, createAddNodeTool, createCreateFolderTool, createMoveNodeTool, createRemoveNodeTool } from "../../src/mcp-arrange-tools";
import { McpStatusToolsContext, createGetNodeStatusTool, createListNodesTool, createSetNodeStatusTool } from "../../src/mcp-status-tools";

/**
 * PR-13 (G12): one rig for the hierarchy-aware MCP tools. A real `ViewsManager`, a real `StatusesManager` and the mocked
 * `Vault`, with the arranging and status contexts both built on them, so a test drives the real `placeUnit`,
 * `moveNode`, `unplaceNode`, `listDiskRows` and `capRows` through the tool handlers and reads the stored tree back.
 */

export const VAULT_PATH = "/tmp/test-vault";

export interface HierarchyRig {
	vault: Vault;
	vm: ViewsManager;
	view: View;
	statuses: StatusesManager;
	hidden: Set<string>;
	showHidden: Set<string>;
	promoted: UnitRef[];
	/** The device-local root of an Outside-Vault Folder hierarchy, by the id of the row that holds it. */
	outsideRoots: Map<string, string>;
	listNodes: (args?: Record<string, unknown>) => ListNodesReply;
	addNode: (args: Record<string, unknown>) => Record<string, unknown>;
	moveNode: (args: Record<string, unknown>) => Record<string, unknown>;
	removeNode: (args: Record<string, unknown>) => RemoveReply;
	createFolder: (args: Record<string, unknown>) => Record<string, unknown>;
	getStatus: (args: Record<string, unknown>) => Record<string, unknown>;
	setStatus: (args: Record<string, unknown>) => Record<string, unknown>;
	tools: { add: ReturnType<typeof createAddNodeTool>; move: ReturnType<typeof createMoveNodeTool>; remove: ReturnType<typeof createRemoveNodeTool>; create: ReturnType<typeof createCreateFolderTool>; list: ReturnType<typeof createListNodesTool> };
}

export interface ListedHierarchy {
	name: string;
	type: string;
	shown: boolean;
	children: ListedNode[];
	truncated?: true;
	omitted?: number;
}
export interface ListedNode {
	id: string;
	type: string;
	label?: string;
	ref?: UnitRef;
	hidden?: true;
	explicitStatusId: string | null;
	resolvedStatus: { id: string } | null;
	hierarchies: ListedHierarchy[];
}
export interface ListNodesReply {
	nodes: ListedNode[];
	hierarchy?: { name: string; type: string; shown: boolean };
	truncated?: true;
	omitted?: number;
}
export interface RemoveReply {
	removedNodeId: string;
	liftedChildIds: string[];
	sourceRemoved: boolean;
	sentToInbox: { hierarchy: string; ref: UnitRef; label: string | null }[];
}

export function rig(opts: { files?: string[]; folders?: string[]; root?: ViewNode[]; statusSets?: ConstructorParameters<typeof StatusesManager>[0] } = {}): HierarchyRig {
	const persist = vi.fn();
	const view: View = { id: "view-1", name: "Job Hunt", inboxMode: "view", root: opts.root ?? [] };
	const vault = new Vault();
	for (const folder of opts.folders ?? []) vault.seedFolder(folder);
	for (const file of opts.files ?? []) vault.seedFile(file);
	// The manager reads the vault when a Folder hierarchy refreshes its managed rows.
	const vm = new ViewsManager({ vault } as unknown as App, [view], view.id, persist);
	const statuses = new StatusesManager(opts.statusSets ?? [], [], persist);
	const hidden = new Set<string>();
	const showHidden = new Set<string>();
	const promoted: UnitRef[] = [];
	const outsideRoots = new Map<string, string>();
	const units: Unit[] = [];
	const arrange: McpArrangeToolsContext = {
		getViewsManager: () => vm,
		getVaultName: () => "Test Vault",
		getVaultPath: () => VAULT_PATH,
		getVault: () => vault,
		getUnitIndex: () => ({ getUnits: () => units, isExcludedPath: () => false, isInterfaceNoteFile: () => false }),
		getMetadataCache: () => ({ getFileCache: (): CachedMetadata | null => null }),
		promoteUnit: (ref) => {
			promoted.push(ref);
			units.push(ref.kind === "folder" ? { type: "promoted-folder", path: ref.path, topLevelFolder: "" } : { type: "promoted-file", path: ref.path, topLevelFolder: "" });
		},
		forgetDeviceLocalSourceState: () => undefined,
	};
	const status: McpStatusToolsContext = {
		getViewsManager: () => vm,
		getStatusesManager: () => statuses,
		getVaultName: () => "Test Vault",
		getVaultPath: () => VAULT_PATH,
		getFolderSourcePath: (nodeId: string) => outsideRoots.get(nodeId) ?? "",
		getDiskEnv: () => ({
			vault,
			rules: { isHidden: (path: string) => hidden.has(path), isExcluded: () => false },
			showHidden: (_viewId: string, modulePath: string) => showHidden.has(modulePath),
		}),
	};
	// Every real file and folder is a recognised unit, as in the arranging-tool tests.
	const known = (): void => {
		for (const [path] of vault.entries as Map<string, unknown>) {
			if (!units.some((u) => u.path === path)) units.push({ type: "promoted-file", path, topLevelFolder: "" });
		}
	};
	known();
	const tools = { add: createAddNodeTool(arrange), move: createMoveNodeTool(arrange), remove: createRemoveNodeTool(arrange), create: createCreateFolderTool(arrange), list: createListNodesTool(status) };
	const get = createGetNodeStatusTool(status);
	const set = createSetNodeStatusTool(status);
	const call = (tool: { handler: (a: Record<string, unknown>) => unknown }, args: Record<string, unknown>): never => tool.handler({ view: "Job Hunt", ...args }) as never;
	return {
		vault,
		vm,
		view,
		statuses,
		hidden,
		showHidden,
		promoted,
		outsideRoots,
		tools,
		listNodes: (args = {}) => call(tools.list, args),
		addNode: (args) => call(tools.add, args),
		moveNode: (args) => call(tools.move, args),
		removeNode: (args) => call(tools.remove, args),
		createFolder: (args) => call(tools.create, args),
		getStatus: (args) => call(get, args),
		setStatus: (args) => call(set, args),
	};
}

/** A module row for `path` placed at the top of the view, as a drop of the folder would. */
export function placeModule(r: HierarchyRig, path: string): ViewNode {
	return r.vm.placeUnit(r.view.id, { kind: "folder", path }, null)!;
}

export const FOLDER_SOURCE: FolderSourceConfig = { type: "folder", location: "inside", path: "Big", showFiles: true, showFolders: true, mode: "merge" };

/** A file row for `hostPath` placed at the top of the view, holding a user-made Folder hierarchy `Src` that points at
 * `source` and has made its managed rows from the vault, as the Folder source's refresh does. */
export function placeFolderHierarchy(r: HierarchyRig, hostPath: string, source: FolderSourceConfig = FOLDER_SOURCE): { hostId: string; hierarchyId: string } {
	const host = r.vm.placeUnit(r.view.id, { kind: "file", path: hostPath }, null)!;
	const made = r.vm.createSourcedHierarchy(r.view.id, host.id, { id: "h-src", name: "Src", type: "folder", folderSource: { ...source }, children: [] });
	if (!made.ok) throw new Error(made.message);
	if (source.location === "outside") r.vm.refreshFolderSource(r.view.id, host.id, r.outsideRoots.get(host.id));
	else r.vm.refreshFolderSource(r.view.id, host.id);
	return { hostId: host.id, hierarchyId: made.id };
}
