import { describe, expect, it, vi } from "vitest";
import { SourceActions, type SourceActionsConnection, type SourceActionsDeps } from "../../src/source-actions";
import type { RemoteAddOptions } from "../../src/remote-add-modal";
import { suggestRemoteName } from "../../src/remote-add-modal";
import { addDriveSource, addGithubSource, failureInWords, unregisterRemoteSource, unsentWorkOf } from "../../src/remote-client";
import { parseTephraSources, type TephraCallResult, type TephraSource } from "../../src/tephra-client";
import { answerOf, fixture, recordingCaller } from "../remote-fixtures";

const sourcesWith = (...rows: string[]): TephraSource[] => parseTephraSources([{ name: "notes", path: "/vault", status: "online" }, ...rows.map((r) => fixture(r).row)]);

function rig(answers: Parameters<typeof recordingCaller>[0], sources = sourcesWith("source-list-row-github-active", "source-list-row-drive-pending-upload")) {
	const caller = recordingCaller(answers);
	const requestCheck = vi.fn();
	const connection: SourceActionsConnection = {
		getSnapshot: () => ({ state: "online", checked: true, sources, error: null }) as ReturnType<SourceActionsConnection["getSnapshot"]>,
		call: (m, p) => caller.call(m, p),
		requestCheck,
	};
	let dialog: RemoteAddOptions | null = null;
	const confirms: Array<{ message: string; label: string; run: () => void }> = [];
	const notices: string[] = [];
	const removeSource = vi.fn(async () => "removed" as const);
	const deps = {
		app: {} as never,
		getConnection: () => connection,
		pickFolder: async () => null,
		getVaultPath: () => "/vault",
		fs: { lstat: async () => { throw Object.assign(new Error("x"), { code: "ENOENT" }); }, readdir: async () => [] } as never,
		realpath: async (p: string) => p,
		sourcesFolder: { removeSource },
		confirm: (message: string, label: string, run: () => void) => void confirms.push({ message, label, run }),
		notify: (m: string) => void notices.push(m),
		openRemoteAddDialog: ((_app: unknown, options: RemoteAddOptions) => void (dialog = options)) as never,
	} as unknown as SourceActionsDeps;
	return { actions: new SourceActions(deps), caller, requestCheck, removeSource, confirms, notices, dialog: () => dialog! };
}

describe("source.add_github", () => {
	it("sends {name, repo, branch?} and the new source appears at once (a check is requested)", async () => {
		const t = rig({ "source.add_github": answerOf("source-add-github") });
		await t.actions.addRemote("github");
		expect(await t.dialog().onSubmit({ name: "github-atlas2", where: "danrfletcher/atlas", branch: "" })).toBeNull();
		expect(t.caller.calls).toEqual([{ method: "source.add_github", params: { name: "github-atlas2", repo: "danrfletcher/atlas" } }]);
		await t.dialog().onSubmit({ name: "x-atlas", where: "danrfletcher/atlas", branch: "dev" });
		expect(t.caller.calls[1].params).toEqual({ name: "x-atlas", repo: "danrfletcher/atlas", branch: "dev" });
		expect(t.requestCheck).toHaveBeenCalled();
	});
	it.each([
		["source-add-github-refused-auth-required", "tephractl auth github"],
		["source-add-github-refused-pick-one-repo", "owner/repo"],
		["source-add-github-refused-name-taken", "already exists"],
		["source-add-github-refused-invalid-name", ""],
		["source-add-github-refused-not-found", ""],
		["source-add-github-refused-rate-limited", ""],
		["source-add-github-refused-offline", ""],
	])("%s keeps the dialog open with the reason in words", async (name, includes) => {
		const t = rig({ "source.add_github": answerOf(name) });
		await t.actions.addRemote("github");
		const refusal = await t.dialog().onSubmit({ name: "a", where: "o/r", branch: "" });
		expect(refusal).toEqual(expect.any(String));
		expect(refusal!.length).toBeGreaterThan(3);
		expect(refusal!.toLowerCase()).toContain(includes.toLowerCase());
		expect(t.requestCheck).not.toHaveBeenCalled();
	});
	it("auth_required names the command by the source's kind", () => {
		const github = answerOf("source-add-github-refused-auth-required");
		const drive = answerOf("source-add-drive-refused-auth-required");
		if (github.ok || drive.ok) throw new Error("fixture");
		expect(failureInWords({ ok: false, reason: "auth_required", message: "", transport: false, url: null, kind: null, data: {} }, "github")).toContain("tephractl auth github");
		expect(failureInWords({ ok: false, reason: "auth_required", message: "", transport: false, url: null, kind: null, data: {} }, "drive")).toContain("tephractl auth google");
	});
});

describe("source.add_drive", () => {
	it("sends {name, folder}", async () => {
		const t = rig({ "source.add_drive": answerOf("source-add-drive") });
		await t.actions.addRemote("drive");
		expect(await t.dialog().onSubmit({ name: "gdrive", where: "Notes/2026", branch: "ignored" })).toBeNull();
		expect(t.caller.calls).toEqual([{ method: "source.add_drive", params: { name: "gdrive", folder: "Notes/2026" } }]);
	});
	it.each([
		["source-add-drive-refused-auth-required", "tephractl auth google"],
		["source-add-drive-refused-not-found", ""],
	])("%s shows the reason", async (name, includes) => {
		const t = rig({ "source.add_drive": answerOf(name) });
		await t.actions.addRemote("drive");
		const refusal = await t.dialog().onSubmit({ name: "gdrive", where: "x", branch: "" });
		expect(refusal!.toLowerCase()).toContain(includes);
	});
	it("Tephra unreachable says so and keeps the dialog", async () => {
		const t = rig({ "source.add_drive": { ok: false, error: { kind: "network", message: "Tephra is unreachable" } } });
		await t.actions.addRemote("drive");
		expect(await t.dialog().onSubmit({ name: "gdrive", where: "x", branch: "" })).toBe("Tephra is unreachable");
	});
	it("the typed client calls", async () => {
		const c = recordingCaller({ "source.add_github": answerOf("source-add-github"), "source.add_drive": answerOf("source-add-drive") });
		expect(await addGithubSource(c, { name: "n", repo: "o/r" })).toMatchObject({ ok: true });
		expect(await addDriveSource(c, { name: "n", folder: "f" })).toMatchObject({ ok: true });
	});
});

describe("the add dialog's name check and prefill", () => {
	it("checks the name with the local source-name rules, across every registered source", async () => {
		const t = rig({});
		await t.actions.addRemote("github");
		expect(t.dialog().validateName("github-atlas2")).toBeNull();
		expect(t.dialog().validateName("")).toEqual(expect.any(String));
		expect(t.dialog().validateName("has space")).toEqual(expect.any(String));
		expect(t.dialog().validateName("github-atlas")).toEqual(expect.any(String)); // registered in the rig
		expect(t.dialog().validateName("GitHub-Atlas")).toEqual(expect.any(String)); // case-insensitively
	});
	it("an already-registered name is refused live (case-insensitively)", async () => {
		const t = rig({});
		await t.actions.addRemote("drive");
		const taken = t.dialog().validateName("notes");
		expect(taken).toEqual(expect.any(String));
		expect(t.dialog().validateName("NOTES")).toEqual(expect.any(String));
	});
	it("prefills github-<repo> for owner/repo", () => {
		expect(suggestRemoteName("github", "danrfletcher/atlas")).toBe("github-atlas");
		expect(suggestRemoteName("github", "danrfletcher")).toBe("");
		expect(suggestRemoteName("drive", "Notes/My Plans")).toBe("drive-my-plans");
		expect(suggestRemoteName("drive", "https://drive.google.com/drive/folders/1AbC")).toBe("drive");
	});
	it("offline no dialog opens: a notice says Tephra isn't running", async () => {
		const t = rig({});
		(t.actions as unknown as { deps: SourceActionsDeps }).deps.getConnection = () => null;
		await t.actions.addRemote("github");
		expect(t.notices[0]).toContain("Tephra isn't running");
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
