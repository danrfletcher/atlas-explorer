import { describe, expect, it } from "vitest";
import { hierarchyDeleteConfirmMessage } from "../../src/removal-confirm";
import type { RemovalImpact } from "../../src/views";

/** PR-11 (G4): the counted confirmation for deleting a sourced hierarchy. Cancel being a no-op is exercised through
 * the real popup and ConfirmModal in tests/integration/source-hierarchy-delete-refresh.test.ts. */
function impact(over: Partial<RemovalImpact>): RemovalImpact {
	return {
		rows: 0,
		rowsWithStatus: 0,
		rowsWithNote: 0,
		placedItems: 0,
		inboxItems: 0,
		inboxFolders: 0,
		inboxHierarchyNames: [],
		lifted: 0,
		holdsLiveSource: false,
		needsConfirm: true,
		...over,
	};
}

const message = (over: Partial<RemovalImpact>): string => hierarchyDeleteConfirmMessage("Boats", impact(over));

describe("hierarchyDeleteConfirmMessage: counts", () => {
	it("0 rows: 'This deletes 0 rows.' with no detail or placed-item clause", () => {
		const text = message({});
		expect(text).toContain("This deletes 0 rows. Its data source");
		expect(text).not.toContain("with");
		expect(text).not.toContain("placed");
	});

	it("1 row is singular", () => {
		expect(message({ rows: 1 })).toContain("This deletes 1 row. ");
	});

	it("many rows are plural", () => {
		expect(message({ rows: 12 })).toContain("This deletes 12 rows. ");
	});

	it("1 status and 1 note are singular", () => {
		expect(message({ rows: 5, rowsWithStatus: 1, rowsWithNote: 1 })).toContain("5 rows, 1 with a status, 1 with a note.");
	});

	it("several statuses and notes are plural", () => {
		expect(message({ rows: 12, rowsWithStatus: 3, rowsWithNote: 2 })).toContain("12 rows, 3 with statuses, 2 with notes.");
	});

	it("only statuses: the notes detail is dropped", () => {
		const text = message({ rows: 12, rowsWithStatus: 3 });
		expect(text).toContain("12 rows, 3 with statuses.");
		expect(text).not.toContain("note");
	});

	it("only notes: the statuses detail is dropped", () => {
		const text = message({ rows: 4, rowsWithNote: 2 });
		expect(text).toContain("4 rows, 2 with notes.");
		expect(text).not.toContain("status");
	});

	it("1 placed item says 'goes' to the inbox", () => {
		expect(message({ rows: 12, rowsWithStatus: 3, placedItems: 1 })).toContain("12 rows, 3 with statuses; 1 placed item goes to the inbox.");
	});

	it("many placed items say 'go' to the inbox", () => {
		expect(message({ rows: 2, placedItems: 4 })).toContain("2 rows; 4 placed items go to the inbox.");
	});

	it("zero placed items drops the clause even when rows carry statuses", () => {
		const text = message({ rows: 3, rowsWithStatus: 3, placedItems: 0 });
		expect(text).toContain("3 rows, 3 with statuses.");
		expect(text).not.toContain("inbox");
	});
});

describe("hierarchyDeleteConfirmMessage: wording around the counts", () => {
	it("names the hierarchy and says nothing on disk changes", () => {
		const text = message({ rows: 1 });
		expect(text.startsWith("Delete the hierarchy 'Boats'?")).toBe(true);
		expect(text.endsWith("Nothing on disk changes.")).toBe(true);
	});

	it("mentions the device-local headers and folder path only when the source holds them", () => {
		expect(message({ rows: 1, holdsLiveSource: true })).toContain("saved headers and folder path on this device are deleted");
		expect(message({ rows: 1, holdsLiveSource: false })).not.toContain("on this device");
	});
});
