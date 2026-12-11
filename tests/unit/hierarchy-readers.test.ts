import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const CHILDREN_ACCESS = /((?:[A-Za-z_]\w*(?:\(\))?\.)*[A-Za-z_]\w*(?:\(\))?)\??\.children\b/g;

/**
 * Hierarchies per item (PR-1): every reader and writer of a row's child list, and of its data-source fields,
 * goes through `src/hierarchies.ts`. `tsc` already refuses a direct `node.children` because `ViewNode` no
 * longer has the field, so this scan guards what `tsc` cannot see: an `as any`, an index access, a new file
 * that casts a row to something looser. A receiver not on the allow-list below fails the test.
 */
const SRC = join(__dirname, "../../src");
const files = readdirSync(SRC).filter((f) => f.endsWith(".ts"));
const read = (f: string) => readFileSync(join(SRC, f), "utf8");

/** Files that know the stored shape: the accessor and the one-time migration. */
const SHAPE_OWNERS = new Set(["hierarchies.ts", "hierarchy-migration.ts"]);

/** `x.children` receivers that are NOT a view row: Obsidian folders (`TFolder`), DOM elements, a hierarchy
 * holder handed out by the accessor, and the `Hierarchy` type's own declaration. */
const CHILDREN_ALLOWED_RECEIVERS = new Set([
	"folder",
	"oldFolder",
	"host",
	"container",
	"spacer",
	"containerEl",
	"this.folder",
	"getRoot()",
	"made.folder",
	"made.pool",
	"holder",
	"this.app.vault.getRoot()",
	"vault.getRoot()",
]);

const SOURCE_KEYS = "apiSource|apiCache|apiItemState|apiItemOrder|apiAwaitingConfirmation|folderSource|csvSource|markdownTableSource";
/** Receivers that name a view row. A source field read off one of these bypasses the accessor. */
const ROW_RECEIVER = /(?:^|[^\w.])(node|found\.node|folderNode|owner|liveFolder|liveNode|live\.folderNode|apiOwner|current|parent\.node|n|candidate|clone|original)\??\.(?:SOURCE)\b/;

function code(line: string): string {
	// Drop comments and string literals: prose may mention `node.children`.
	return line
		.replace(/\/\/.*$/, "")
		.replace(/^\s*\*.*$/, "")
		.replace(/`[^`]*`/g, "``")
		.replace(/"(?:[^"\\]|\\.)*"/g, '""');
}

describe("no direct reads of a row's child list outside the accessor module", () => {
	const hits: string[] = [];
	for (const file of files) {
		if (SHAPE_OWNERS.has(file)) continue;
		read(file)
			.split("\n")
			.forEach((raw, i) => {
				const line = code(raw);
				for (const m of line.matchAll(CHILDREN_ACCESS)) {
					const receiver = m[1];
					if (CHILDREN_ALLOWED_RECEIVERS.has(receiver)) continue;
					if (/children\[\d\]/.test(line) || /\.children\b.*instanceof|"children" in/.test(raw)) continue;
					hits.push(`${file}:${i + 1}: ${raw.trim()}`);
				}
			});
	}

	it("finds none", () => {
		expect(hits).toEqual([]);
	});

	it("the scan can fail: it flags a direct read it is shown", () => {
		const probe = "const kids = node.children.length;";
		expect(new RegExp(CHILDREN_ACCESS.source).exec(code(probe))?.[1]).toBe("node");
		expect(CHILDREN_ALLOWED_RECEIVERS.has("node")).toBe(false);
	});
});

describe("no direct reads of a row's data-source fields outside the accessor module", () => {
	const pattern = new RegExp(ROW_RECEIVER.source.replace("SOURCE", SOURCE_KEYS));
	const hits: string[] = [];
	for (const file of files) {
		if (SHAPE_OWNERS.has(file)) continue;
		read(file)
			.split("\n")
			.forEach((raw, i) => {
				if (pattern.test(code(raw))) hits.push(`${file}:${i + 1}: ${raw.trim()}`);
			});
	}

	it("finds none", () => {
		expect(hits).toEqual([]);
	});

	it("the scan can fail: it flags a direct read it is shown", () => {
		expect(pattern.test("if (node.apiSource) return;")).toBe(true);
		expect(pattern.test("if (sourceFieldsOf(node).apiSource) return;")).toBe(false);
	});
});

describe("the row type no longer declares the old shape", () => {
	it("ViewNode has no children list and no data-source fields of its own", () => {
		const types = read("types.ts");
		const body = types.slice(types.indexOf("export interface ViewNode"), types.indexOf("/** What kind of child list a hierarchy is."));
		expect(body).not.toMatch(/^\s+children\??:/m);
		for (const key of SOURCE_KEYS.split("|")) expect(body, key).not.toMatch(new RegExp(`^\\s+${key}\\??:`, "m"));
	});
});
