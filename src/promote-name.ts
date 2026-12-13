import { folderBaseName, renameRefusalText, slugSourceName, validateSourceName, type SourceNameContext } from "./source-name-rules";
import { VAULT_SOURCE_NAME } from "./sources-links";

/**
 * PR-12 (G6): the words of Make its own source / Return to parent. Pure.
 *
 * The name of a new source is G3's rule for a folder, applied to the folder's own name: lowercased, each space
 * `-` (`My Tools` -> `my-tools`), nothing else changed. A folder whose name can't be a source name (`@@@`,
 * unicode) is sent as it is and Tephra's reason is shown: Atlas keeps no second rulebook for it.
 */
export function promotedSourceName(folderPath: string): string {
	return slugSourceName(folderBaseName(folderPath));
}

/** What the confirm calls the source the folder leaves: the vault is "the vault", a source is its own name. */
export function parentLabel(parent: string | null): string {
	return parent === null || parent === VAULT_SOURCE_NAME ? "the vault" : parent;
}

/**
 * PR-2 (F6): the static prompt of the Make its own source dialog, which replaced the read-only confirm. It names the
 * folder as the user sees it (its own name), not the source name: that is the editable field under it.
 */
export function promotePromptText(folderPath: string, parent: string | null): string {
	return `Make "${folderBaseName(folderPath)}" its own source? It will be hidden in ${parentLabel(parent)}.`;
}

/**
 * PR-2 (F6, E3): what the Source name field starts as. The folder's slug (`promotedSourceName`); when that name is
 * already a registered source or an entry of `Sources/` (case-insensitively, as `validateSourceName` compares them),
 * `<parent>-<slug>` instead, the parent being the source the folder leaves (`notes` for a vault folder). When that is
 * taken too it is still what is shown: the live check names the clash and the user edits the name. A slug that is
 * wrong for another reason (`@@@`, unicode) is left as it is, as it always was: no second rulebook, no prefix that
 * would not make it valid.
 */
export function suggestPromoteName(folderPath: string, parent: string | null, context: SourceNameContext): string {
	const slug = promotedSourceName(folderPath);
	const check = validateSourceName(slug, context);
	if (check.valid || (check.code !== "taken-source" && check.code !== "taken-entry")) return slug;
	return `${parent ?? VAULT_SOURCE_NAME}-${slug}`;
}

/** The confirm text for Return to parent. */
export function returnConfirmText(name: string, parent: string | null): string {
	return `Return ${name} to ${parentLabel(parent)}? Its section goes and the folder comes back in ${parentLabel(parent)}.`;
}

/**
 * The Notice for a request Tephra refused or never answered. A refusal (`rpc`) is Tephra's own sentence word for
 * word (`the name "tephra" is taken by the source "tephra"`, `…is nested inside its root`), after Atlas's lead-in. A
 * call that got no answer is said in Atlas's words (nothing reached Tephra's logic, so there is no reason to quote).
 */
export function promoteRefusalNotice(action: "promote" | "return", name: string, error: { kind: string; message: string }): string {
	const what = action === "promote" ? `make ${name} its own source` : `return ${name} to its parent`;
	return `Atlas: couldn't ${what}: ${renameRefusalText(error)}.`.replace(/\.\.$/, ".");
}
