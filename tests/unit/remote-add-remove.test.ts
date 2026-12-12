import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SourceActions, type SourceActionsConnection, type SourceActionsDeps } from "../../src/source-actions";
import type { RemoteAddOptions } from "../../src/remote-add-modal";
import { addDriveSource, addGithubSource, failureInWords, unregisterRemoteSource, unsentWorkOf } from "../../src/remote-client";
import { parseTephraSources, type TephraCallResult, type TephraSource } from "../../src/tephra-client";
import { answerOf, fixture, recordingCaller } from "../remote-fixtures";

const sourcesWith = (...rows: string[]): TephraSource[] => parseTephraSources([{ name: "notes", path: "/vault", status: "online" }, ...rows.map((r) => fixture(r).row)]);

function rig(
	answers: Parameters<typeof recordingCaller>[0],
	sources = sourcesWith("source-list-row-github-active", "source-list-row-drive-pending-upload"),
	sourcesEntries: string[] = [],
	readdir: () => unknown = async () => sourcesEntries
) {
	const caller = recordingCaller(answers);
	const requestCheck = vi.fn();
	const connection: SourceActionsConnection = {
		getSnapshot: () => ({ state: "online", checked: true, sources, error: null }) as ReturnType<SourceActionsConnection["getSnapshot"]>,
		call: (m, p) => caller.call(m, p),
		requestCheck,
	};
	let dialog: RemoteAddOptions | null = null;
	let openCount = 0;
	const confirms: Array<{ message: string; label: string; run: () => void }> = [];
	const notices: string[] = [];
	const removeSource = vi.fn(async () => "removed" as const);
	const deps = {
		app: {} as never,
		getConnection: () => connection,
		pickFolder: async () => null,
		getVaultPath: () => "/vault",
		fs: { lstat: async () => { throw Object.assign(new Error("x"), { code: "ENOENT" }); }, readdir: async () => readdir() } as never,
		realpath: async (p: string) => p,
		sourcesFolder: { removeSource },
		confirm: (message: string, label: string, run: () => void) => void confirms.push({ message, label, run }),
		notify: (m: string) => void notices.push(m),
		openRemoteAddDialog: ((_app: unknown, options: RemoteAddOptions) => {
			openCount++;
			dialog = options;
		}) as never,
	} as unknown as SourceActionsDeps;
	return { actions: new SourceActions(deps), caller, requestCheck, removeSource, confirms, notices, dialog: () => dialog!, opened: () => openCount };
}

const rpcRefusal = (reason: string, message: string): TephraCallResult => ({ ok: false, error: { kind: "rpc", message: `Tephra error: ${message}`, code: -32011, data: { reason } } });
const tooLong = "a".repeat(200);

describe("source.add_github (the whole account)", () => {
	it("sends only {name}: no repo, no branch, nothing else; the new source appears at once (a check is requested)", async () => {
		const t = rig({ "source.add_github": answerOf("source-add-github") });
		await t.actions.addRemote("github");
		expect(await t.dialog().onSubmit({ name: "github-two" })).toBeNull();
		expect(t.caller.calls).toEqual([{ method: "source.add_github", params: { name: "github-two" } }]);
		expect(t.requestCheck).toHaveBeenCalledTimes(1);
	});
	it.each([
		["source-add-github-refused-auth-required", "tephractl auth github"],
		["source-add-github-refused-name-taken", "already exists"],
		["source-add-github-refused-invalid-name", ""],
		["source-add-github-refused-rate-limited", "rate limiting"],
		["source-add-github-refused-offline", ""],
	])("%s keeps the dialog open with the reason in words, and requests no check", async (name, includes) => {
		const t = rig({ "source.add_github": answerOf(name) });
		await t.actions.addRemote("github");
		const refusal = await t.dialog().onSubmit({ name: "a" });
		expect(refusal).toEqual(expect.any(String));
		expect(refusal!.length).toBeGreaterThan(3);
		expect(refusal!.toLowerCase()).toContain(includes.toLowerCase());
		expect(t.requestCheck).not.toHaveBeenCalled();
	});
	it("a network failure says Tephra is unreachable, keeps the dialog and requests no check", async () => {
		const t = rig({ "source.add_github": { ok: false, error: { kind: "network", message: "Tephra is unreachable" } } });
		await t.actions.addRemote("github");
		expect(await t.dialog().onSubmit({ name: "github" })).toBe("Tephra is unreachable");
		expect(t.requestCheck).not.toHaveBeenCalled();
	});
	it("a second whole-account source for one login (already_covered) shows Tephra's own sentence", async () => {
		const t = rig({ "source.add_github": rpcRefusal("already_covered", "that account is already covered by the source github") });
		await t.actions.addRemote("github");
		expect(await t.dialog().onSubmit({ name: "github-two" })).toBe("that account is already covered by the source github");
	});
	it("auth_required names the command by the source's kind", () => {
		const failure = { ok: false as const, reason: "auth_required", message: "", transport: false, url: null, kind: null, data: {} };
		expect(failureInWords(failure, "github")).toContain("tephractl auth github");
		expect(failureInWords(failure, "drive")).toContain("tephractl auth google");
	});
});

describe("source.add_drive (the whole Drive)", () => {
	it("sends only {name}: no folder", async () => {
		const t = rig({ "source.add_drive": answerOf("source-add-drive") });
		await t.actions.addRemote("drive");
		expect(await t.dialog().onSubmit({ name: "gdrive" })).toBeNull();
		expect(t.caller.calls).toEqual([{ method: "source.add_drive", params: { name: "gdrive" } }]);
		expect(t.requestCheck).toHaveBeenCalledTimes(1);
	});
	it.each([
		["auth_required", answerOf("source-add-drive-refused-auth-required"), "tephractl auth google"],
		["name_taken", rpcRefusal("name_taken", "the name \"gdrive\" is already taken"), "already taken"],
		["invalid_name", rpcRefusal("invalid_name", "the name has a character Tephra can't store"), "can't store"],
		["rate_limited", rpcRefusal("rate_limited", "Google is rate limiting this token"), "rate limiting"],
		["offline", rpcRefusal("offline", "x"), "can't reach the remote"],
		["whole_drive", rpcRefusal("whole_drive", "adding the whole Drive is not available yet"), "not available yet"],
	])("%s keeps the dialog open with the reason in words, and requests no check", async (_reason, answer, includes) => {
		const t = rig({ "source.add_drive": answer });
		await t.actions.addRemote("drive");
		const refusal = await t.dialog().onSubmit({ name: "gdrive" });
		expect(refusal!.toLowerCase()).toContain(includes);
		expect(t.requestCheck).not.toHaveBeenCalled();
	});
	it("Tephra unreachable says so and keeps the dialog", async () => {
		const t = rig({ "source.add_drive": { ok: false, error: { kind: "network", message: "Tephra is unreachable" } } });
		await t.actions.addRemote("drive");
		expect(await t.dialog().onSubmit({ name: "gdrive" })).toBe("Tephra is unreachable");
		expect(t.requestCheck).not.toHaveBeenCalled();
	});
	it("the typed client calls send {name} alone", async () => {
		const c = recordingCaller({ "source.add_github": answerOf("source-add-github"), "source.add_drive": answerOf("source-add-drive") });
		expect(await addGithubSource(c, { name: "n" })).toMatchObject({ ok: true });
		expect(await addDriveSource(c, { name: "n" })).toMatchObject({ ok: true });
		expect(c.calls).toEqual([
			{ method: "source.add_github", params: { name: "n" } },
			{ method: "source.add_drive", params: { name: "n" } },
		]);
	});
});

describe("the add dialog's live name check", () => {
	it("is Atlas's source-name rules, across every registered source", async () => {
		const t = rig({});
		await t.actions.addRemote("github");
		expect(t.dialog().validateName("github-two")).toBeNull();
		expect(t.dialog().validateName("github-atlas")).toEqual(expect.any(String)); // registered in the rig
		expect(t.dialog().validateName("GitHub-Atlas")).toEqual(expect.any(String)); // case-insensitively
	});
	it.each([
		["empty", "", "Enter a name"],
		["whitespace", " ", "can't contain a space"],
		["a space inside", "my source", "can't contain a space"],
		["a slash", "a/b", "\"/\""],
		["an at sign", "a@b", "\"@\""],
		["a colon", "a:b", "\":\""],
		["an asterisk", "a*b", "\"*\""],
		["199 bytes + 1", tooLong, "under 200 bytes"],
		["a leading dot-dot", "..", "can't be used"],
		["unicode", "café", "letters a-z"],
		["a hash", "a#b", "letters a-z"],
		["an exclamation mark", "a!b", "letters a-z"],
		["the vault's own name", "notes", "already exists"],
		["the vault's own name, upper case", "NOTES", "already exists"],
		["a registered source, upper case", "GITHUB-ATLAS", "already exists"],
		["a Sources/ entry", "stray", "Sources/stray already exists"],
		["a Sources/ entry, other case", "STRAY", "Sources/stray already exists"],
	])("refuses %s with its message", async (_label, name, message) => {
		const t = rig({}, undefined, ["stray"]);
		await t.actions.addRemote("drive");
		expect(t.dialog().validateName(name)).toContain(message);
	});
	it("accepts a plain name, one at the 199-byte limit, and letters, digits . _ -", async () => {
		const t = rig({}, undefined, ["stray"]);
		await t.actions.addRemote("drive");
		expect(t.dialog().validateName("a".repeat(199))).toBeNull();
		expect(t.dialog().validateName("my.drive_2-work")).toBeNull();
	});
	it("the default names github and drive are flagged when a source or a Sources/ entry already has them", async () => {
		const taken = rig({}, parseTephraSources([{ name: "notes", path: "/vault", status: "online" }, { name: "GitHub", path: "/g", status: "online" }]), []);
		await taken.actions.addRemote("github");
		expect(taken.dialog().validateName("github")).toContain("already exists");
		const entry = rig({}, undefined, ["Drive"]);
		await entry.actions.addRemote("drive");
		expect(entry.dialog().validateName("drive")).toContain("Sources/Drive already exists");
	});
	it("offline (no connection) no dialog opens and nothing is queued: a notice says Tephra isn't running", async () => {
		const t = rig({});
		(t.actions as unknown as { deps: SourceActionsDeps }).deps.getConnection = () => null;
		await t.actions.addRemote("github");
		await t.actions.addRemote("drive");
		expect(t.notices).toEqual(["Atlas: Tephra isn't running.", "Atlas: Tephra isn't running."]);
		expect(t.opened()).toBe(0);
		expect(t.caller.calls).toEqual([]);
	});
	it("a connection that is not online is refused the same way", async () => {
		const t = rig({});
		(t.actions as unknown as { deps: SourceActionsDeps }).deps.getConnection = () => ({ getSnapshot: () => ({ state: "offline", sources: [] }), call: async () => ({ ok: true, result: null }), requestCheck: vi.fn() }) as never;
		await t.actions.addRemote("github");
		expect(t.notices[0]).toContain("Tephra isn't running");
		expect(t.opened()).toBe(0);
	});
	it.each(["EACCES", undefined])("a Sources/ read failure (%s) is a notice and no dialog opens", async (code) => {
		const t = rig({}, undefined, [], () => { throw Object.assign(new Error("x"), code ? { code } : {}); });
		await t.actions.addRemote("github");
		expect(t.notices[0]).toContain("couldn't read Sources/");
		expect(t.notices[0]).toContain(code ?? "unknown error");
		expect(t.opened()).toBe(0);
	});
	it.each(["ENOENT", "ENOTDIR"])("a missing Sources/ (%s) is an empty list, not a failure", async (code) => {
		const t = rig({}, undefined, [], () => { throw Object.assign(new Error("x"), { code }); });
		await t.actions.addRemote("github");
		expect(t.opened()).toBe(1);
		expect(t.dialog().validateName("github-two")).toBeNull();
	});
});

describe("source.unregister of a remote source", () => {
	const unsent: TephraCallResult = answerOf("source-unregister-refused-unsent-work");
	it("a plain removal asks once, sends no force, and unlinks Sources/<name>", async () => {
		const t = rig({ "source.unregister": { ok: true, result: null } });
		t.actions.removeSource("github-atlas");
		expect(t.confirms).toHaveLength(1);
		expect(t.confirms[0].message).toContain("Nothing on GitHub is touched");
		t.confirms[0].run();
		await vi.waitFor(() => expect(t.removeSource).toHaveBeenCalled());
		expect(t.caller.calls).toEqual([{ method: "source.unregister", params: { name: "github-atlas" } }]);
		expect(t.requestCheck).toHaveBeenCalled();
	});
	it("unsent_work shows the counts, offers Remove anyway only after that, and force: true only after it is confirmed", async () => {
		let n = 0;
		const t = rig({ "source.unregister": () => (n++ === 0 ? unsent : { ok: true, result: null }) });
		t.actions.removeSource("gdrive");
		t.confirms[0].run(); // the first confirmation: Remove
		await vi.waitFor(() => expect(t.confirms).toHaveLength(2));
		expect(t.caller.calls).toEqual([{ method: "source.unregister", params: { name: "gdrive" } }]);
		expect(t.removeSource).not.toHaveBeenCalled();
		const second = t.confirms[1];
		expect(second.label).toBe("Remove anyway");
		expect(second.message).toContain("1 pending upload");
		expect(second.message).toMatch(/discards your local edits and the cache/);
		expect(second.message).toContain("never touches Google Drive");
		expect(t.caller.calls).toHaveLength(1); // nothing sent until Dan confirms again
		second.run();
		await vi.waitFor(() => expect(t.removeSource).toHaveBeenCalled());
		expect(t.caller.calls[1]).toEqual({ method: "source.unregister", params: { name: "gdrive", force: true } });
	});
	it("declining the second confirmation leaves the source and sends nothing more", async () => {
		const t = rig({ "source.unregister": unsent });
		t.actions.removeSource("gdrive");
		t.confirms[0].run();
		await vi.waitFor(() => expect(t.confirms).toHaveLength(2));
		await new Promise((r) => setTimeout(r, 5));
		expect(t.caller.calls).toHaveLength(1);
		expect(t.removeSource).not.toHaveBeenCalled();
	});
	it("the counts of all three kinds are read from data", () => {
		const failure = { ok: false as const, reason: "unsent_work", message: "", transport: false, url: null, kind: null, data: { not_pushed: 2, pending_upload: 0, needs_attention: 1 } };
		expect(unsentWorkOf(failure)).toEqual({ notPushed: 2, pendingUpload: 0, needsAttention: 1 });
		expect(unsentWorkOf({ ...failure, reason: "not_found" })).toBeNull();
	});
	it("force is the boolean true, sent only when asked for", async () => {
		const c = recordingCaller({ "source.unregister": { ok: true, result: null } });
		await unregisterRemoteSource(c, "a");
		await unregisterRemoteSource(c, "a", true);
		expect(c.calls.map((x) => x.params)).toEqual([{ name: "a" }, { name: "a", force: true }]);
	});
	it("a failure that isn't unsent_work is a notice with the reason, and nothing is unlinked", async () => {
		const t = rig({ "source.unregister": { ok: false, error: { kind: "rpc", message: "Tephra error: disk", code: -32011, data: { reason: "disk_error" } } } });
		t.actions.removeSource("github-atlas");
		t.confirms[0].run();
		await vi.waitFor(() => expect(t.notices).toHaveLength(1));
		expect(t.notices[0]).toContain("couldn't remove github-atlas");
		expect(t.removeSource).not.toHaveBeenCalled();
	});
	it("a local source is removed as before: one confirm, no remote wording", async () => {
		const t = rig({ "source.unregister": { ok: true, result: null } }, parseTephraSources([{ name: "notes", path: "/vault", status: "online" }, { name: "whoop", path: "/w", status: "online" }]));
		t.actions.removeSource("whoop");
		expect(t.confirms[0].message).toContain("Its files on disk are not touched");
	});
});

describe("N2: Tephra owns all remote I/O", () => {
	it.each(["remote-add-modal.ts", "source-actions.ts", "remote-client.ts"])("src/%s makes no HTTP call to GitHub or Google and writes no cache file of its own", (file) => {
		const source = readFileSync(join(__dirname, "..", "..", "src", file), "utf8");
		expect(source).not.toMatch(/\bfetch\(|requestUrl|XMLHttpRequest|api\.github\.com|googleapis\.com|node:https?|from "https?"/);
		expect(source).not.toMatch(/writeFile|mkdir|appendFile|createWriteStream|\.write\(/);
	});
});
