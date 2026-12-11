import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { listOutsideChildrenUnder } from "../../src/folder-source-outside";

/** PR-12 (G8): the folders UNDER an Outside-Vault root, for a Folder hierarchy's depth. */
describe("listOutsideChildrenUnder", () => {
	function tmpTree(): string {
		const root = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), "atlas-outside-under-"));
		fs.mkdirSync(path.join(root, "a", "a2"), { recursive: true });
		fs.writeFileSync(path.join(root, "a", "a1.md"), "x");
		fs.writeFileSync(path.join(root, "a", "a2", "deep.md"), "x");
		fs.writeFileSync(path.join(root, "top.md"), "x");
		return root;
	}
	const both = { showFiles: true, showFolders: true };

	it("lists a nested folder's children by name, never joined with the absolute root", () => {
		const root = tmpTree();
		try {
			const refs = listOutsideChildrenUnder(root, "a", both);
			expect(refs.map((r) => `${r.kind}:${r.path}`).sort()).toEqual(["file:a1.md", "folder:a2"]);
			expect(listOutsideChildrenUnder(root, "a/a2", both).map((r) => r.path)).toEqual(["deep.md"]);
			expect(JSON.stringify(refs)).not.toContain(root);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("an empty relative path lists the root itself and the show switches still filter", () => {
		const root = tmpTree();
		try {
			expect(listOutsideChildrenUnder(root, "", { showFiles: true, showFolders: false }).map((r) => r.path)).toEqual(["top.md"]);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("never reads outside the chosen root, and an unresolved or missing path lists nothing", () => {
		const root = tmpTree();
		try {
			expect(listOutsideChildrenUnder(root, "..", both)).toEqual([]);
			expect(listOutsideChildrenUnder(root, "a/../..", both)).toEqual([]);
			expect(listOutsideChildrenUnder(root, "missing", both)).toEqual([]);
			expect(listOutsideChildrenUnder(root, "top.md", both)).toEqual([]);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});
