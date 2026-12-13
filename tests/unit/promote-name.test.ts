import { describe, expect, it } from "vitest";
import { parentLabel, promotePromptText, promoteRefusalNotice, promotedSourceName, returnConfirmText, suggestPromoteName } from "../../src/promote-name";
import { validateSourceName } from "../../src/source-name-rules";

// PR-12 (G6): the folder's name as a source name (G3's rule), the confirm texts, and Tephra's refusal reasons.

describe("promote words", () => {
	it("the name is the folder's name, lowercased, spaces -> `-` (G3's rule)", () => {
		expect(promotedSourceName("Sources/tephra/crates/Tephra Daemon")).toBe("tephra-daemon");
		expect(promotedSourceName("Projects/Atlas")).toBe("atlas");
	});
	it("the static prompt names the folder and where it is hidden", () => {
		expect(promotePromptText("Sources/tephra/crates/tephrad", "tephra")).toBe('Make "tephrad" its own source? It will be hidden in tephra.');
		expect(promotePromptText("Projects/Atlas", "notes")).toBe('Make "Atlas" its own source? It will be hidden in the vault.');
		expect(promotePromptText("Projects/Atlas", null)).toContain("the vault");
		expect(promotePromptText("Sources/github/danrfletcher/Atlas Docs", "github")).toBe('Make "Atlas Docs" its own source? It will be hidden in github.'); // the folder as the user sees it, not its slug
		expect(parentLabel("tephra")).toBe("tephra");
		expect(returnConfirmText("tephrad", "tephra")).toContain("Return tephrad to tephra?");
	});
	it("a refusal is Tephra's sentence after Atlas's lead-in; no answer is said in Atlas's words", () => {
		expect(promoteRefusalNotice("promote", "tephrad", { kind: "rpc", message: "Tephra error: the name \"tephrad\" is taken by the source \"tephrad\"" })).toBe(
			"Atlas: couldn't make tephrad its own source: the name \"tephrad\" is taken by the source \"tephrad\"."
		);
		expect(promoteRefusalNotice("return", "tephrad", { kind: "network", message: "x" })).toBe("Atlas: couldn't return tephrad to its parent: Tephra isn't running.");
		expect(promoteRefusalNotice("promote", "a", { kind: "timeout", message: "x" })).toContain("didn't answer in time");
	});
});

describe("the name that is shown and sent is the same one", () => {
	it.each([
		["Sources/tephra/crates/My Tools", "my-tools"],
		["Sources/tephra/crates/tephrad", "tephrad"],
		["Projects/Atlas", "atlas"],
		["Projects/Two  Spaces", "two--spaces"], // each space becomes one `-`: G3 changes nothing else
		["Top Level", "top-level"],
	])("%s -> %s, and with nothing taken that is what the field starts as", (path, name) => {
		expect(promotedSourceName(path)).toBe(name);
		expect(suggestPromoteName(path, "tephra", { registered: [], sourcesEntries: [] })).toBe(name);
	});

	it("a name that can't be a source name is sent as it is: Tephra's reason is the answer, not a second Atlas rulebook", () => {
		expect(promotedSourceName("Sources/tephra/@@@")).toBe("@@@");
		expect(promoteRefusalNotice("promote", "@@@", { kind: "rpc", message: "Tephra error: invalid source name \"@@@\"" })).toBe("Atlas: couldn't make @@@ its own source: invalid source name \"@@@\".");
	});

	it("each refusal Tephra gives (name taken, nested, not inside a source) is shown word for word", () => {
		for (const reason of ["the name \"tephra\" is taken by the source \"tephra\"", "the folder is not inside a source", "the folder is nested inside the source \"x\""]) {
			expect(promoteRefusalNotice("promote", "n", { kind: "rpc", message: `Tephra error: ${reason}` })).toBe(`Atlas: couldn't make n its own source: ${reason}.`);
		}
		expect(promoteRefusalNotice("return", "n", { kind: "rpc", message: "Tephra error: the source is not promoted" })).toBe("Atlas: couldn't return n to its parent: the source is not promoted.");
	});
});

// PR-2 (F6, E3): what the Source name field starts as when the slug is taken.
describe("collision-aware pre-fill", () => {
	type Case = [label: string, path: string, parent: string | null, registered: string[], entries: string[], expected: string];
	it.each<Case>([
		["nothing taken: the slug", "Sources/github/danrfletcher/Tephra", "github", ["github"], ["github"], "tephra"],
		["a registered source has the slug: <parent>-<slug>", "Sources/github/danrfletcher/Tephra", "github", ["github", "tephra"], ["github", "tephra"], "github-tephra"],
		["registered, compared case-insensitively", "Sources/github/danrfletcher/Tephra", "github", ["github", "TEPHRA"], [], "github-tephra"],
		["a `Sources/` entry has the slug (no source of that name)", "Sources/github/danrfletcher/Tephra", "github", ["github"], ["github", "Tephra"], "github-tephra"],
		["the folder's own case does not matter for the entry check", "Sources/github/x/TEPHRA", "github", ["github"], ["tephra"], "github-tephra"],
		["a vault folder whose slug is taken: notes-<slug>", "Projects/Whoop", null, ["whoop"], ["whoop"], "notes-whoop"],
		["the same with the vault named as the parent", "Projects/Whoop", "notes", ["whoop"], [], "notes-whoop"],
		["a promoted vault folder is hidden in `notes` too", "Projects/Whoop/Sub", "notes", ["sub"], [], "notes-sub"],
		["double collision: <parent>-<slug> is still what is shown", "Sources/github/danrfletcher/Tephra", "github", ["github", "tephra", "github-tephra"], [], "github-tephra"],
		["the slug is the vault's own name", "Projects/Notes", null, [], [], "notes-notes"],
		["a space becomes `-` before the prefix", "Sources/github/o/My Tools", "github", ["my-tools"], [], "github-my-tools"],
		["a slug that is bad for another reason is left alone (Tephra's reason is the answer)", "Sources/github/o/@@@", "github", ["github"], [], "@@@"],
		["unicode is left alone too", "Sources/github/o/Café", "github", ["github"], [], "café"],
	])("%s", (_label, path, parent, registered, sourcesEntries, expected) => {
		expect(suggestPromoteName(path, parent, { registered, sourcesEntries })).toBe(expected);
	});

	it("a double collision shows the clash through the live check, which names the one that is taken", () => {
		const context = { registered: ["github", "tephra", "github-tephra"], sourcesEntries: [] as string[] };
		const shown = suggestPromoteName("Sources/github/danrfletcher/Tephra", "github", context);
		expect(validateSourceName(shown, context)).toEqual({ valid: false, code: "taken-source", message: "A source named github-tephra already exists" });
	});

	it("the pre-fill is valid whenever one of the two names is free", () => {
		const context = { registered: ["tephra"], sourcesEntries: [] as string[] };
		expect(validateSourceName(suggestPromoteName("Sources/github/o/Tephra", "github", context), context)).toEqual({ valid: true });
	});
});
