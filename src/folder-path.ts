/**
 * The path a Folder hierarchy points at, inside the vault (PR-12 of "Hierarchies per item", F6). Pure string work, so the
 * + modal, Edit, the views manager and the tests all ask the same rule.
 *
 * The vault root is never a Folder hierarchy's path (the Triage ticket "Use root vault for folder data source and allow
 * indexing sub-folders/deeply nested" owns that). Everything that names it is refused: a blank or whitespace-only value,
 * `/`, `//`, `.`, `./` and any mix of them, because each of those normalises to nothing.
 */

/** A typed Inside-Vault folder path as it is stored: relative to the vault root, with no leading or trailing slash, no
 * stray whitespace, no empty segments and no `.` segments (`./FDE Play//Reps/` gives `FDE Play/Reps`). The vault root
 * normalises to `""`. A path that does not exist is still a path: it is not looked up here. */
export function normalizeVaultFolderPath(raw: string): string {
	return raw
		.trim()
		.split("/")
		.filter((segment) => segment !== "" && segment !== ".")
		.join("/");
}

/** Whether a typed Inside-Vault folder path names the vault root (`/`, `//`, `.`, `./`), which no Folder hierarchy may
 * target. A blank path is not "the root" here: it is simply incomplete (`folderPathProblem` words both). */
export function isVaultRootPath(raw: string): boolean {
	return raw.trim() !== "" && normalizeVaultFolderPath(raw) === "";
}

export const FOLDER_PATH_BLANK_MESSAGE = "Enter a folder inside the vault";
export const FOLDER_PATH_ROOT_MESSAGE = "Pick a folder inside the vault. The vault root can't be a Folder source";

/** Why a typed Inside-Vault folder path cannot be saved, or `null` when it can. */
export function folderPathProblem(raw: string): string | null {
	if (raw.trim() === "") return FOLDER_PATH_BLANK_MESSAGE;
	if (normalizeVaultFolderPath(raw) === "") return FOLDER_PATH_ROOT_MESSAGE;
	return null;
}
