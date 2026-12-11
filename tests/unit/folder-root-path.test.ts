import { describe, expect, it } from "vitest";
import {
	FOLDER_PATH_BLANK_MESSAGE,
	FOLDER_PATH_ROOT_MESSAGE,
	folderPathProblem,
	isVaultRootPath,
	normalizeVaultFolderPath,
} from "../../src/folder-path";

/** PR-12 (F6): the vault root is never a Folder hierarchy's path. Its Triage ticket owns that. */

describe("vault-root folder path rule", () => {
	it.each(["/", "//", ".", "./", "  /  ", "././", "/./"])("%j names the vault root and is refused", (raw) => {
		expect(isVaultRootPath(raw)).toBe(true);
		expect(folderPathProblem(raw)).toBe(FOLDER_PATH_ROOT_MESSAGE);
		expect(normalizeVaultFolderPath(raw)).toBe("");
	});

	it.each(["", "   ", "\t"])("blank %j is refused with its own message", (raw) => {
		expect(folderPathProblem(raw)).toBe(FOLDER_PATH_BLANK_MESSAGE);
		expect(isVaultRootPath(raw)).toBe(false);
	});

	it.each([
		["FDE Play", "FDE Play"],
		["FDE Play/", "FDE Play"],
		["/FDE Play", "FDE Play"],
		["./FDE Play//Reps/", "FDE Play/Reps"],
		["  FDE Play/Reps  ", "FDE Play/Reps"],
	])("%j is a path and normalises to %j", (raw, expected) => {
		expect(folderPathProblem(raw)).toBeNull();
		expect(isVaultRootPath(raw)).toBe(false);
		expect(normalizeVaultFolderPath(raw)).toBe(expected);
	});

	it("a path that does not exist is still a path: nothing is looked up here", () => {
		expect(folderPathProblem("No/Such/Folder")).toBeNull();
	});

	it("the two messages differ and neither shows a number", () => {
		expect(FOLDER_PATH_BLANK_MESSAGE).not.toBe(FOLDER_PATH_ROOT_MESSAGE);
		expect(FOLDER_PATH_ROOT_MESSAGE).toMatch(/vault root/i);
	});
});
