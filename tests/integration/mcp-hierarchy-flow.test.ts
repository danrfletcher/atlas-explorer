import { createServer as createNetServer } from "node:net";
import { request } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, FileSystemAdapter, Platform } from "obsidian";
import AtlasPlugin from "../../src/main";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { McpServer } from "../../src/mcp-server";
import { StatusesManager } from "../../src/statuses";
import type { AtlasSettings } from "../../src/settings";
import { UnitIndex } from "../../src/unit-index";
import { ViewsManager } from "../../src/views";
import { isStoreKeyOfNode } from "../../src/hierarchies";
import { View, ViewNode } from "../../src/types";

/**
 * PR-13 (G12): the hierarchy-aware MCP tools over real JSON-RPC against the plugin's own production wiring, same harness
 * as `mcp-arrange-flow.test.ts`. Original header follows.
 *
 * PR-3.F1: the five arranging tools (`add_node`/`move_node`/`remove_node`/`create_folder`/
 * `rename_folder`) driven over real JSON-RPC against the plugin's own production wiring
 * (`createMcpServer` in `src/main.ts`), the same way `tests/integration/mcp-status-tools.test.ts`
 * drives PR-2.F1's tools — GP3 end to end, GP7's rename race, F2's filesystem fence, and E8's
 * no-interleaving guarantee carried over to the two write-heavy tools most likely to race.
 */

function getFreePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const probe = createNetServer();
		probe.once("error", reject);
		probe.listen(0, "127.0.0.1", () => {
			const addr = probe.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;
			probe.close(() => resolve(port));
		});
	});
}

function postJson(port: number, token: string, body: unknown): Promise<{ status: number; json: unknown }> {
	return new Promise((resolve, reject) => {
		const data = JSON.stringify(body);
		const req = request(
			{
				host: "127.0.0.1",
				port,
				method: "POST",
				path: "/",
				headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data), Authorization: `Bearer ${token}` },
			},
			(res) => {
				let raw = "";
				res.on("data", (chunk) => (raw += chunk));
				res.on("end", () => {
					try {
						resolve({ status: res.statusCode ?? 0, json: raw ? JSON.parse(raw) : null });
					} catch (err) {
						reject(err);
					}
				});
			}
		);
		req.on("error", reject);
		req.write(data);
		req.end();
	});
}

interface ToolCallBody {
	result: { content: { type: string; text: string }[] };
}

function toolResult<T>(body: unknown): T {
	return JSON.parse((body as ToolCallBody).result.content[0].text) as T;
}

const servers: McpServer[] = [];
afterEach(async () => {
	Platform.isMobile = false;
	await Promise.all(servers.splice(0).map((s) => s.stop()));
});

const FIXTURE_VAULT_PATH = process.cwd();
const FIXTURE_VAULT_NAME = "Fixture Vault";
const FIXTURE_TOKEN = "mcp-arrange-tools-fixture-token";

function makeView(root: ViewNode[]): View {
	return { id: "view-job-hunt", name: "Job Hunt", inboxMode: "view", root };
}

/** Drives the plugin's own production wiring (`initMcpServer`/`createMcpServer`), the same way
 * `tests/integration/mcp-status-tools.test.ts` does — `viewsManager` pre-populated with `root`,
 * and the vault pre-seeded with every path in `vaultPaths` (folders end in "/").
 *
 * R6(b) review: `persistDebounced` is wired to the plugin's own real `persistNow` (through the
 * same prototype-chain cast `initMcpServer` already needs), not a bare no-op — so a write really
 * does reach `AtlasPlugin.saveData` with the real persisted `data.json` shape, exactly as
 * production's `() => this.persistDebounced()` callback does, and `persistDebounced` itself is a
 * `vi.fn()` so a test can inspect call count/order directly (R6a/b). */
async function startArrangeServer(
	root: ViewNode[],
	vaultPaths: string[] = []
): Promise<{ plugin: AtlasPlugin & Record<string, unknown>; server: McpServer; port: number; token: string; view: View; app: App }> {
	Platform.isMobile = false;
	const plugin = Object.create(AtlasPlugin.prototype) as AtlasPlugin & Record<string, unknown>;
	const app = new App();
	app.vault.name = FIXTURE_VAULT_NAME;
	app.vault.adapter = new FileSystemAdapter(FIXTURE_VAULT_PATH);
	for (const path of vaultPaths) {
		if (path.endsWith("/")) app.vault.seedFolder(path.slice(0, -1));
		else app.vault.seedFile(path);
	}
	plugin.app = app;
	plugin.manifest = { id: "atlas-explorer", name: "Atlas Explorer", version: "9.9.9", minAppVersion: "1.13.1", description: "", author: "", isDesktopOnly: false };
	plugin.folderLiveRefresh = { cancelAll: () => {} };
	plugin.externalMoveDetector = { cancelAll: () => {} };
	plugin.outsideFolderWatchers = { closeAll: () => {} };
	plugin.graduation = { dispose: () => {}, handleModify: () => {}, handleDelete: () => {}, handleRename: () => {} };
	plugin.linkSuggest = undefined;
	plugin.mcpServer = null;
	plugin.expandedModuleFolders = new Set<string>();
	plugin.expandedInboxSources = new Set<string>(); // `persistNow()` reads it on every save
	plugin.showHiddenModuleItems = {}; // PR-13: read by the Disk listing through `isShowHiddenInModule`
	plugin.settings = { ...DEFAULT_SETTINGS, mcpServerEnabled: true };
	// PR-10: `forgetDeviceLocalSourceState` drops a row's entry and its hierarchies' (`<id>#<hierarchyId>`) through `deleteAllOf`.
	class HeadersStandIn extends Map<string, unknown> {
		deleteAllOf(nodeId: string): void {
			for (const key of [...this.keys()]) if (isStoreKeyOfNode(key, nodeId)) this.delete(key);
		}
	}
	plugin.apiHeadersStore = new HeadersStandIn();
	plugin.folderSourcePathStore = new Map<string, string>();
	// R4 review (GP3): add_node validates against the plugin's real UnitIndex and promotes a
	// module-internal file through it, exactly as production does — a stub `{ getUnits: () => [] }`
	// would wrongly refuse every nested file as "not a unit".
	plugin.unitIndex = new UnitIndex(app, plugin.settings as AtlasSettings, []);
	(plugin.unitIndex as UnitIndex).rebuild();
	// `saveData` stands in for `Plugin.saveData` through the prototype chain, the same way
	// `tests/integration/explorer-view.test.ts` already does for a bare
	// `Object.create(AtlasPlugin.prototype)` fixture — real `persistNow()` calls straight through to it.
	plugin.saveData = vi.fn(async () => {});
	// R6(b) review: a `vi.fn()` wrapping the real `persistNow()` (private, reached via the same
	// prototype-chain cast `initMcpServer` below needs) — every write's `ViewsManager.save()` reaches
	// this exact callback, so a test can inspect both how many times it ran and, via `saveData`'s own
	// mock calls once the fire-and-forget `persistNow()` promise settles, the real persisted shape.
	plugin.persistDebounced = vi.fn(() => {
		void (plugin as unknown as { persistNow(): Promise<void> }).persistNow();
	});

	const view = makeView(root);
	plugin.viewsManager = new ViewsManager(app, [view], view.id, () => plugin.persistDebounced());
	plugin.statusesManager = new StatusesManager([], [], () => plugin.persistDebounced());

	const port = await getFreePort();
	app.saveLocalStorage("atlas-mcp-server", { port, token: FIXTURE_TOKEN });

	await (plugin as unknown as { initMcpServer(): Promise<void> }).initMcpServer();
	const server = plugin.mcpServer as McpServer;
	servers.push(server);
	return { plugin, server, port, token: FIXTURE_TOKEN, view, app };
}

async function call<T>(port: number, token: string, name: string, args: Record<string, unknown> = {}): Promise<{ status: number; result?: T; error?: { code: number; message: string } }> {
	const response = await postJson(port, token, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
	const body = response.json as { result?: ToolCallBody["result"]; error?: { code: number; message: string } };
	if (body.error) return { status: response.status, error: body.error };
	return { status: response.status, result: toolResult<T>({ result: body.result! }) };
}


const MOD = "Proj";
const PATHS = ["Proj/", "Proj/Sub/", "Proj/a.md", "Proj/b.md", "Proj/Sub/c.md", "loose.md"];

interface Hier { name: string; type: string; shown: boolean; children: { id: string; type: string; ref?: { path: string } }[]; truncated?: true; omitted?: number }
interface Listed { nodes: { id: string; hierarchies: Hier[] }[]; hierarchy?: { name: string; type: string; shown: boolean } }

describe("PR-13 — hierarchies over the wire", () => {
	it("tools/list advertises `hierarchy` on four tools only, and list_nodes returns Disk rows through the production wiring", async () => {
		const { port, token, plugin, view } = await startArrangeServer([], PATHS);
		const vm = plugin.viewsManager as ViewsManager;
		const mod = vm.placeUnit(view.id, { kind: "folder", path: MOD }, null)!;

		const listed = await postJson(port, token, { jsonrpc: "2.0", id: 1, method: "tools/list" });
		const tools = (listed.json as { result: { tools: { name: string; inputSchema: { properties: Record<string, unknown>; additionalProperties: boolean } }[] } }).result.tools;
		const withHierarchy = tools.filter((t) => "hierarchy" in t.inputSchema.properties).map((t) => t.name).sort();
		expect(withHierarchy).toEqual(["add_node", "create_folder", "list_nodes", "move_node"]);
		expect(tools.every((t) => t.inputSchema.additionalProperties === false)).toBe(true);

		const disk = await call<Listed>(port, token, "list_nodes", { parentNodeId: mod.id, hierarchy: "Disk" });
		expect(disk.error).toBeUndefined();
		expect(disk.result!.hierarchy).toEqual({ name: "Disk", type: "disk", shown: false });
		expect(disk.result!.nodes.map((n) => (n as unknown as { ref: { path: string } }).ref.path)).toEqual(["Proj/Sub", "Proj/a.md", "Proj/b.md"]);
	});

	it("a write into a named Meta hierarchy, a refused write into Disk, and remove_node's sentToInbox, in one session", async () => {
		const { port, token, plugin, view } = await startArrangeServer([], PATHS);
		const vm = plugin.viewsManager as ViewsManager;
		const mod = vm.placeUnit(view.id, { kind: "folder", path: MOD }, null)!;

		// No name on a module with only Disk: Meta is created and the item lands there, as a drop does.
		const first = await call<{ nodeId: string }>(port, token, "add_node", { view: "Job Hunt", path: "loose.md", parentNodeId: mod.id });
		expect(first.error).toBeUndefined();
		// Now Disk and Meta: a name is required.
		const bare = await call(port, token, "add_node", { view: "Job Hunt", path: "Proj/a.md", parentNodeId: mod.id });
		expect(bare.error?.message ?? JSON.stringify(bare)).toMatch(/"hierarchy" argument is required.*Disk, Meta/);
		const refused = await call(port, token, "add_node", { view: "Job Hunt", path: "Proj/a.md", parentNodeId: mod.id, hierarchy: "Disk" });
		expect(refused.error?.message ?? JSON.stringify(refused)).toMatch(/"Disk" hierarchy \(Disk\)/);
		const placed = await call<{ nodeId: string }>(port, token, "add_node", { view: "Job Hunt", path: "Proj/a.md", parentNodeId: mod.id, hierarchy: "meta" });
		expect(placed.error).toBeUndefined();

		const listed = await call<Listed>(port, token, "list_nodes", { parentNodeId: mod.id, hierarchy: "Meta" });
		expect(listed.result!.nodes.map((n) => n.id)).toEqual([first.result!.nodeId, placed.result!.nodeId]);

		// Disk is shown, so removing the module lifts nothing and sends both Meta items to the inbox.
		vm.switchHierarchy(view.id, mod.id, "disk");
		const removed = await call<{ liftedChildIds: string[]; sentToInbox: { hierarchy: string; ref: { path: string } }[] }>(port, token, "remove_node", { view: "Job Hunt", nodeId: mod.id });
		expect(removed.result!.liftedChildIds).toEqual([]);
		expect(removed.result!.sentToInbox.map((e) => [e.hierarchy, e.ref.path])).toEqual([["Meta", "loose.md"], ["Meta", "Proj/a.md"]]);
		expect(view.root).toEqual([]);
	});

	it("an unknown name over the wire leaves data.json's views untouched", async () => {
		const { port, token, plugin, view } = await startArrangeServer([], PATHS);
		const vm = plugin.viewsManager as ViewsManager;
		const mod = vm.placeUnit(view.id, { kind: "folder", path: MOD }, null)!;
		const before = JSON.stringify(vm.getViews());
		const reply = await call(port, token, "add_node", { view: "Job Hunt", path: "loose.md", parentNodeId: mod.id, hierarchy: "Nope" });
		expect(reply.error?.message ?? JSON.stringify(reply)).toMatch(/no hierarchy named "Nope".*Disk/);
		expect(JSON.stringify(vm.getViews())).toBe(before);
	});
});

const ELEVEN = ["atlas_status", "list_views", "list_nodes", "list_status_sets", "get_node_status", "set_node_status", "add_node", "move_node", "remove_node", "create_folder", "rename_folder"];

/** The spec's fixture: a module with Disk, `Meta` and `Example 2`, and a block holding a CSV hierarchy. */
async function startSpecFixture() {
	const started = await startArrangeServer([], [...PATHS, "Notes.md", "Boats.csv"]);
	const vm = started.plugin.viewsManager as ViewsManager;
	const mod = vm.placeUnit(started.view.id, { kind: "folder", path: MOD }, null)!;
	const first = await call<{ nodeId: string }>(started.port, started.token, "add_node", { view: "Job Hunt", path: "loose.md", parentNodeId: mod.id });
	expect(first.error).toBeUndefined();
	const example2 = vm.createHierarchy(started.view.id, mod.id, "Example 2", "meta");
	if (!example2.ok) throw new Error(example2.message);
	const block = vm.placeUnit(started.view.id, { kind: "block", path: "Notes.md", subpath: "^boats" }, null)!;
	const csv = vm.createSourcedHierarchy(started.view.id, block.id, {
		id: "h-csv",
		name: "Boats",
		type: "csv",
		children: [],
		csvSource: { type: "csv", path: "Boats.csv", mapping: { idField: "id", labelField: "name" }, mode: "merge" },
	});
	if (!csv.ok) throw new Error(csv.message);
	const holder = vm.getNode(started.view.id, block.id)!.hierarchies!.find((h) => h.id === "h-csv")!;
	holder.apiItemOrder = ["r1"];
	holder.apiItemState = { r1: { id: "r1", label: "Sailboat", kind: "placeholder" } } as typeof holder.apiItemState;
	return { ...started, vm, mod, block, example2Id: example2.id, firstNodeId: first.result!.nodeId };
}

describe("PR-13 — the eleven tools, and no way to make or depth a hierarchy (F7)", () => {
	it("tools/list and atlas_status report exactly the eleven current names, none of which mentions a hierarchy or a depth", async () => {
		const { port, token } = await startArrangeServer([], PATHS);
		const listed = await postJson(port, token, { jsonrpc: "2.0", id: 1, method: "tools/list" });
		const names = (listed.json as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
		expect(names).toEqual(ELEVEN);
		expect(names.filter((n) => /hierarch|depth/i.test(n))).toEqual([]);
		const status = await call<{ tools: string[] }>(port, token, "atlas_status");
		expect(status.result!.tools).toEqual(ELEVEN);
		expect(status.result!.tools.filter((n) => /hierarch|depth/i.test(n))).toEqual([]);
	});

	it("a hierarchy name that does not exist is a failure on every tool that takes one, and the stored views never change", async () => {
		const { port, token, vm, mod, firstNodeId } = await startSpecFixture();
		const before = JSON.stringify(vm.getViews());
		for (const [tool, args] of [
			["add_node", { view: "Job Hunt", path: "Proj/a.md", parentNodeId: mod.id, hierarchy: "Example 3" }],
			["move_node", { view: "Job Hunt", nodeId: firstNodeId, newParentId: mod.id, hierarchy: "Example 3" }],
			["create_folder", { view: "Job Hunt", label: "F", parentNodeId: mod.id, hierarchy: "Example 3" }],
			["list_nodes", { view: "Job Hunt", parentNodeId: mod.id, hierarchy: "Example 3" }],
		] as const) {
			const reply = await call(port, token, tool, { ...args });
			expect(reply.error?.message ?? JSON.stringify(reply), tool).toMatch(/no hierarchy named "Example 3".*Disk, Meta, Example 2/);
		}
		expect(JSON.stringify(vm.getViews())).toBe(before);
	});
});

describe("PR-13 — the spec fixture over the wire: a module with Disk, Meta and Example 2, and a block with a CSV hierarchy", () => {
	it("list_nodes names every hierarchy in popup order, and a block with a CSV hierarchy lists its rows under it", async () => {
		const { port, token, mod, block } = await startSpecFixture();
		const all = await call<Listed>(port, token, "list_nodes", { view: "Job Hunt" });
		const modNode = all.result!.nodes.find((n) => n.id === mod.id)!;
		expect(modNode.hierarchies.map((h) => [h.name, h.type, h.shown])).toEqual([["Disk", "disk", false], ["Meta", "meta", true], ["Example 2", "meta", false]]);
		const blockNode = all.result!.nodes.find((n) => n.id === block.id)!;
		expect(blockNode.hierarchies.map((h) => [h.name, h.type])).toEqual([["Boats", "csv"]]);
		expect(blockNode.hierarchies[0].children.map((c) => [c.type, (c as unknown as { label: string }).label])).toEqual([["api-item", "Sailboat"]]);
	});

	it("add_node without hierarchy fails listing Disk, Meta, Example 2; with \"example 2\" it lands there; Meta keeps its own rows and the shown one is unchanged", async () => {
		const { port, token, vm, view, mod, example2Id, firstNodeId } = await startSpecFixture();
		const before = JSON.stringify(vm.getViews());
		const bare = await call(port, token, "add_node", { view: "Job Hunt", path: "Proj/a.md", parentNodeId: mod.id });
		expect(bare.error?.message ?? JSON.stringify(bare)).toMatch(/Disk, Meta, Example 2/);
		expect(JSON.stringify(vm.getViews())).toBe(before);

		const placed = await call<{ nodeId: string }>(port, token, "add_node", { view: "Job Hunt", path: "Proj/a.md", parentNodeId: mod.id, hierarchy: "example 2" });
		expect(placed.error).toBeUndefined();
		const holders = vm.getNode(view.id, mod.id)!.hierarchies!;
		expect(holders.find((h) => h.id === example2Id)!.children.map((n) => n.id)).toEqual([placed.result!.nodeId]);
		expect(holders.find((h) => h.name === "Meta")!.children.map((n) => n.id)).toEqual([firstNodeId]);
		expect(vm.getNode(view.id, mod.id)!.shownHierarchyId).not.toBe(example2Id);
	});

	it("a write into the block's CSV hierarchy, or of one of its rows, is refused naming the hierarchy and its type; nothing moves", async () => {
		const { port, token, vm, block, mod } = await startSpecFixture();
		const before = JSON.stringify(vm.getViews());
		const into = await call(port, token, "add_node", { view: "Job Hunt", path: "Proj/a.md", parentNodeId: block.id, hierarchy: "boats" });
		expect(into.error?.message ?? JSON.stringify(into)).toMatch(/"Boats" hierarchy \(CSV\)/);
		const rowId = `${encodeURIComponent(block.id)}::r1`;
		const moved = await call(port, token, "move_node", { view: "Job Hunt", nodeId: rowId, newParentId: mod.id, hierarchy: "Meta" });
		expect(moved.error?.message ?? JSON.stringify(moved)).toMatch(/data-source hierarchy/);
		expect(JSON.stringify(vm.getViews())).toBe(before);
	});

	it("remove_node on the block removes its CSV hierarchy's rows with it, and reports sourceRemoved", async () => {
		const { port, token, view, block } = await startSpecFixture();
		const removed = await call<{ sourceRemoved: boolean; sentToInbox: unknown[]; liftedChildIds: string[] }>(port, token, "remove_node", { view: "Job Hunt", nodeId: block.id });
		expect(removed.error).toBeUndefined();
		expect(removed.result).toMatchObject({ sourceRemoved: true, sentToInbox: [], liftedChildIds: [] });
		expect(view.root.some((n) => n.id === block.id)).toBe(false);
	});
});

