import { describe, expect, it } from "vitest";
import { MAX_HIERARCHY_NAME_LENGTH, validateHierarchyName } from "../../src/name-rules";

/** PR-2 (G1, G2, E6): the one name rule behind the + modal and the inline rename. */

const existing = [
	{ id: "a", name: "Meta" },
	{ id: "b", name: "Example 1" },
	{ id: "c", name: "Caf\u00e9" }, // precomposed é
];

interface Row {
	label: string;
	name: string;
	isModule?: boolean;
	selfId?: string;
	valid: boolean;
	code?: string;
}

const TABLE: Row[] = [
	{ label: "a fresh name", name: "Example 2", valid: true },
	{ label: "a name with surrounding spaces is valid (the trimmed one is stored)", name: "  Example 2  ", valid: true },
	{ label: "empty", name: "", valid: false, code: "empty" },
	{ label: "whitespace only", name: "   \t ", valid: false, code: "empty" },
	{ label: "an exact duplicate", name: "Example 1", valid: false, code: "duplicate" },
	{ label: "a duplicate in another case", name: "eXaMpLe 1", valid: false, code: "duplicate" },
	{ label: "a duplicate with spaces around it", name: "  Example 1 ", valid: false, code: "duplicate" },
	{ label: "a duplicate of the default name", name: "meta", valid: false, code: "duplicate" },
	{ label: "an NFD spelling of an NFC name", name: "Cafe\u0301", valid: false, code: "duplicate" },
	{ label: "an NFC spelling of the same name", name: "Caf\u00e9", valid: false, code: "duplicate" },
	{ label: "Disk on a module is reserved", name: "Disk", isModule: true, valid: false, code: "reserved" },
	{ label: "disk in any case on a module is reserved", name: " dIsK ", isModule: true, valid: false, code: "reserved" },
	{ label: "Disk on a block or file is allowed", name: "Disk", isModule: false, valid: true },
	{ label: "renaming to its own name", name: "Example 1", selfId: "b", valid: true },
	{ label: "renaming to its own name in another case", name: "EXAMPLE 1", selfId: "b", valid: true },
	{ label: "renaming onto another hierarchy's name", name: "Example 1", selfId: "a", valid: false, code: "duplicate" },
	{ label: "renaming onto another hierarchy's name in another case", name: "META", selfId: "b", valid: false, code: "duplicate" },
	{ label: "exactly the longest allowed name", name: "x".repeat(MAX_HIERARCHY_NAME_LENGTH), valid: true },
	{ label: "one character too long", name: "x".repeat(MAX_HIERARCHY_NAME_LENGTH + 1), valid: false, code: "too-long" },
];

describe("validateHierarchyName", () => {
	it.each(TABLE)("$label", (row) => {
		const result = validateHierarchyName(row.name, { existing, selfId: row.selfId, isModule: row.isModule ?? false });
		expect(result.valid).toBe(row.valid);
		if (!result.valid) {
			expect(result.code).toBe(row.code);
			expect(result.message.length).toBeGreaterThan(0);
		}
	});

	it("names the clashing name in the duplicate message", () => {
		const result = validateHierarchyName("example 1", { existing, isModule: false });
		expect(result).toMatchObject({ valid: false, code: "duplicate" });
		if (!result.valid) expect(result.message).toContain("example 1");
	});

	it("never edits what it is given", () => {
		const list = [{ id: "a", name: "Meta" }];
		validateHierarchyName("  New ", { existing: list, isModule: true });
		expect(list).toEqual([{ id: "a", name: "Meta" }]);
	});
});
