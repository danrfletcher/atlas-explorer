import type { RemovalImpact } from "./views";

/** What the removal confirmation needs (PR-3 of "Hierarchies per item"). */
export interface RemovalConfirmInput {
	/** "Remove" for Remove from view, the Delete key, drag-to-inbox and a missing row's button; "Delete" for
	 * Delete folder. */
	verb: "Remove" | "Delete";
	/** Display names of every row being removed, in order. */
	names: string[];
	/** Display names of those rows that hold a live data source. */
	sourcedNames: string[];
	impact: RemovalImpact;
	/** Keep today's wording for a removal whose only effect is a row's own data source going away (a row with no
	 * other hierarchy to send to the inbox). Delete folder has no such wording, so it passes false. */
	keepSourceWording: boolean;
}

function plural(count: number, one: string, many: string): string {
	return count === 1 ? one : many;
}

function quoted(names: string[]): string {
	return names.map((name) => `"${name}"`).join(", ");
}

/** The confirmation text for a removal, or `null` when none is asked for (the removal just happens).
 *
 * A confirmation appears only when something beyond a plain removal would happen: source rows deleted, or a
 * non-empty Meta hierarchy that does not lift going back to the inbox. A row whose only effect is its own data
 * source going away (it holds no rows yet) keeps the sourced-item wording it has always had (`keepSourceWording`). The text lists what is
 * affected with counts ("12 rows, 3 with statuses; 1 placed item goes to the inbox") and always says nothing on
 * disk changes. One call covers a whole multi-selection, so the counts are the sums. */
export function removalConfirmMessage(input: RemovalConfirmInput): string | null {
	const { impact, names, sourcedNames, verb } = input;
	const extras = impact.rows + impact.placedItems + impact.inboxItems + impact.inboxFolders + impact.inboxHierarchyNames.length;
	if (extras === 0 && input.keepSourceWording && sourcedNames.length > 0) {
		return sourcedNames.length === 1
			? `Remove "${sourcedNames[0]}" from this view? Its data source will stop refreshing, and its saved headers and folder path on this device will be deleted. Nothing on disk changes.`
			: `Remove ${sourcedNames.length} items with data sources from this view? Their data sources will stop refreshing, and their saved headers and folder paths on this device will be deleted. Nothing on disk changes.`;
	}
	if (!impact.needsConfirm) return null;

	const effects: string[] = [];
	if (impact.rows > 0) {
		let rows = `${impact.rows} data-source ${plural(impact.rows, "row", "rows")} deleted`;
		const details: string[] = [];
		if (impact.rowsWithStatus > 0) details.push(`${impact.rowsWithStatus} with ${plural(impact.rowsWithStatus, "a status", "statuses")}`);
		if (impact.rowsWithNote > 0) details.push(`${impact.rowsWithNote} with ${plural(impact.rowsWithNote, "a note", "notes")}`);
		if (details.length > 0) rows += `, ${details.join(", ")}`;
		effects.push(rows);
	}
	if (impact.placedItems > 0) {
		effects.push(`${impact.placedItems} placed ${plural(impact.placedItems, "item goes", "items go")} to the inbox`);
	}
	if (impact.inboxItems > 0) {
		const where = impact.inboxHierarchyNames.length > 0 ? ` (${quoted(impact.inboxHierarchyNames)})` : "";
		effects.push(`${impact.inboxItems} ${plural(impact.inboxItems, "item goes", "items go")} to the inbox${where}`);
	}
	if (impact.inboxFolders > 0) {
		effects.push(`${impact.inboxFolders} Atlas ${plural(impact.inboxFolders, "folder", "folders")} among them ${plural(impact.inboxFolders, "is", "are")} deleted, as folders only arrange`);
	}
	if (impact.lifted > 0) {
		effects.push(`${impact.lifted} ${plural(impact.lifted, "item moves", "items move")} up one level`);
	}
	if (effects.length === 0 && impact.inboxHierarchyNames.length > 0) {
		effects.push(`its other ${plural(impact.inboxHierarchyNames.length, "hierarchy", "hierarchies")} (${quoted(impact.inboxHierarchyNames)}) held nothing to move`);
	}

	const subject = names.length === 1 ? `"${names[0]}"` : `${names.length} items`;
	const question = verb === "Delete" ? `Delete ${subject}?` : `Remove ${subject} from this view?`;
	const parts = [question, effects.length > 0 ? `${capitalize(effects.join("; "))}.` : ""];
	if (impact.holdsLiveSource) {
		parts.push(
			names.length === 1
				? "Its data source will stop refreshing, and its saved headers and folder path on this device will be deleted."
				: "Their data sources will stop refreshing, and their saved headers and folder paths on this device will be deleted."
		);
	}
	parts.push("Nothing on disk changes.");
	return parts.filter((part) => part !== "").join(" ");
}

function capitalize(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The confirmation for deleting a sourced hierarchy from the hierarchy popup (PR-11, G4). It always asks, and says
 * what goes with the hierarchy by counts: "12 rows, 3 with statuses; 1 placed item goes to the inbox". The
 * `with notes` count and the placed-item clause are left out when they are zero. The last sentences say that the
 * data source stops (and, when it keeps API headers or an Outside-Vault folder path on this device, that those are
 * dropped), and that nothing on disk changes. */
export function hierarchyDeleteConfirmMessage(name: string, impact: RemovalImpact): string {
	const details: string[] = [];
	if (impact.rowsWithStatus > 0) details.push(`${impact.rowsWithStatus} with ${plural(impact.rowsWithStatus, "a status", "statuses")}`);
	if (impact.rowsWithNote > 0) details.push(`${impact.rowsWithNote} with ${plural(impact.rowsWithNote, "a note", "notes")}`);
	let counts = `${impact.rows} ${plural(impact.rows, "row", "rows")}`;
	if (details.length > 0) counts += `, ${details.join(", ")}`;
	if (impact.placedItems > 0) counts += `; ${impact.placedItems} placed ${plural(impact.placedItems, "item goes", "items go")} to the inbox`;
	return `Delete the hierarchy '${name}'? This deletes ${counts}. Its data source stops refreshing${impact.holdsLiveSource ? ", and its saved headers and folder path on this device are deleted" : ""}. Nothing on disk changes.`;
}
