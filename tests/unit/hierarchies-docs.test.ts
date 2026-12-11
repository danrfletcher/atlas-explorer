import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKUP_FILE } from "../../src/hierarchy-migration";
import { moreRowLabel } from "../../src/row-cap";

/** Hierarchies per item, PR-14 (G15): the shipped docs say what the finished ticket does and stop saying what it
 * reversed. Each test reads the real markdown with `fs` (no vault mock, no network) and, where a doc quotes a menu
 * label or a notice, checks it against the real `src/` text, so a doc can't drift from the build. */

const ROOT = resolve(__dirname, "../..");
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), "utf8");

const README = "README.md";
const INDEX = "docs/index.md";
const CONCEPTS = "docs/concepts.md";
const USING = "docs/using-the-explorer.md";
const SOURCES = "docs/data-sources.md";
const SORTING = "docs/sorting.md";
const STATUSES = "docs/statuses.md";
const SETTINGS = "docs/settings.md";
const MCP = "docs/mcp-server.md";
const UPGRADING = "docs/upgrading.md";
const DECISIONS = "docs/decisions.md";

const DOC_PAGES = [INDEX, CONCEPTS, USING, SOURCES, SORTING, STATUSES, SETTINGS, MCP, UPGRADING];
/** Every page a reader sees except the dated decisions log, which keeps retired wording as history. */
const READER_FILES = [README, ...DOC_PAGES];

/** The text of a `##`/`###` section: from its heading to the next heading of the same or a higher level. */
function section(markdown: string, heading: string): string {
	const lines = markdown.split("\n");
	const start = lines.findIndex((line) => /^#{2,3} /.test(line) && line.replace(/^#+ /, "") === heading);
	if (start === -1) throw new Error(`no section "${heading}"`);
	const level = lines[start].match(/^#+/)![0].length;
	let end = lines.length;
	for (let i = start + 1; i < lines.length; i++) {
		const match = lines[i].match(/^(#+) /);
		if (match && match[1].length <= level) {
			end = i;
			break;
		}
	}
	return lines.slice(start, end).join("\n");
}

describe("G15: every term the docs must carry", () => {
	// [file, term]: each term must appear in the named file.
	const TERMS: [string, string][] = [
		// README: the model and views define the two nouns, and the six types are listed
		[README, "A **hierarchy** is one named child list of an item; a view is the whole arrangement."],
		[README, "A **view** is the whole arrangement of units."],
		[README, "**Meta** (items you place by hand"],
		[README, "**Disk** (a module's own folder on disk, locked)"],
		[README, "**API**, **Folder**, **Markdown Table** and **CSV**"],
		// README: the bullets
		[README, "- **Give an item a hierarchy from somewhere else.** A data source is a hierarchy"],
		[README, "- **Switch hierarchies from the chevron.** Right-click an item's chevron (press and hold on a touch screen)"],
		[README, "docs/upgrading.md"],
		// index
		[INDEX, "| [Upgrading](upgrading.md) |"],
		[INDEX, "(concepts.md#hierarchies)"],
		[INDEX, "(using-the-explorer.md#hierarchies)"],
		// concepts: Hierarchies
		[CONCEPTS, "## Hierarchies"],
		[CONCEPTS, "A **hierarchy** is one named child list of an item"],
		[CONCEPTS, "| **Meta** |"],
		[CONCEPTS, "| **Disk** |"],
		[CONCEPTS, "| **API**, **Folder**, **Markdown Table**, **CSV** |"],
		[CONCEPTS, "**Meta is created on first placement.**"],
		[CONCEPTS, "**Placed** means placed in any Meta or source hierarchy of any row in the view."],
		[CONCEPTS, "**Disk rows are mirrors that are never placed**"],
		[CONCEPTS, "unique on an item, ignoring case"],
		[CONCEPTS, "**Disk** is reserved on a module"],
		[CONCEPTS, "### Removing and deleting"],
		[CONCEPTS, "lifts its items one level into the item's old slot"],
		[CONCEPTS, "go back to the inbox"],
		[CONCEPTS, "are **deleted** with it"],
		[CONCEPTS, "**Nothing lifts** when the shown hierarchy is a data source or Disk"],
		[CONCEPTS, "A confirmation appears only when something beyond a plain removal would happen"],
		// using-the-explorer: the Hierarchies section, popup, and the + modal
		[USING, "## Hierarchies"],
		[USING, "A **hierarchy** is one named child list of an item. A **view** is the whole arrangement"],
		[USING, "Right-click an item's chevron to open the **hierarchy popup**"],
		[USING, "**+** opens one dialog with a **name** and a **type**"],
		[USING, "**Meta** (the name only), **API**, **Folder**, **Markdown Table** or **CSV**"],
		[USING, "**Rename** (right-click an entry; inline, Escape cancels) works on every hierarchy except Disk"],
		[USING, "**Edit...** opens the same dialog filled in"],
		[USING, "**Delete** (right-click an entry)"],
		[USING, "There is no Detach"],
		[USING, "a message, and **Disk** is reserved on a module"],
		[USING, "already taken on the item (ignoring case)"],
		[USING, "**Disk** stays in the popup, empty"],
		// the hover chevron and left-click
		[USING, "draws no chevron until you hover it"],
		[USING, "Left-click opens the popup too, except on a module or an **Off** folder row, where it opens **View module contents**."],
		[USING, "A row with a shown hierarchy** keeps its normal chevron, and left-click on it folds the row"],
		// touch
		[USING, "press and hold"],
		[USING, "A **tap** on a drawn chevron still folds the row"],
		[USING, "The **row-body long-press** is unchanged"],
		// Disk
		[USING, "Disk mirrors **View module contents**"],
		[USING, "the same handling of the interface note"],
		[USING, "plus dot-folders (such as `.git`) and the folders in Excluded folders"],
		[USING, "It honours the hide list"],
		[USING, "Disk rows are mirrors, not placed items"],
		[USING, "Disk is read-only: you can't drop anything onto its rows or drag them out"],
		[USING, "never on a block, a file, an Atlas Folder, the vault root"],
		[USING, "It has no **Rename**, **Delete** or **Edit...**"],
		// depth, once, in one table
		[USING, "### Depth"],
		[USING, "| **Off** |"],
		[USING, "| **One level** |"],
		[USING, "| **All levels** |"],
		[USING, "| **Reset** |"],
		[USING, "The nearest explicit setting wins"],
		[USING, "The default on Disk and on a user-made Folder hierarchy"],
		[USING, "three states and no numbers"],
		[USING, "**500-row cap.** A folder draws at most 500 rows at a time."],
		[USING, "**N more. Show 500 more**"],
		// Module contents: hide
		[USING, "- **Hide / unhide**: right-click a row"],
		[USING, "The **Show hidden** control at the top of the contents view brings hidden rows back, dimmed and in place"],
		[USING, "notice with an **Unhide** button"],
		[USING, "A hidden item that only a link promoted stays out of the inbox"],
		// row menus
		[USING, "The one new entry is **Hide** / **Unhide**, offered on Module-contents rows and on [Disk](#disk) rows only."],
		[USING, "### Where the data-source entries went"],
		[USING, "| **Data source…** |"],
		[USING, "| **Refresh now** |"],
		[USING, "| **Remove data source** |"],
		[USING, "A Folder's data sources are managed from its hierarchy popup, not from this menu."],
		// drag and drop, Add under
		[USING, "**A drop onto a row with no hierarchy** creates its Meta hierarchy and nests the item there."],
		[USING, "refused with a notice that names the hierarchy, and nothing moves"],
		[USING, "It isn't offered while the row's shown hierarchy is a data source or Disk"],
		// removal
		[USING, "### Removing an item that has hierarchies"],
		[USING, "The **shown** Meta hierarchy's items lift one level into the old slot"],
		[USING, "**other** Meta hierarchies go back to the inbox"],
		[USING, "Rows of a data-source hierarchy are **deleted** with it"],
		[USING, "**Nothing lifts** when the shown hierarchy is a data source or Disk"],
		[USING, "A confirmation appears only when more happens than a plain removal"],
		// worked example, GP1 to GP12
		[USING, "### Worked example"],
		[USING, "1. Right-click the chevron on `FDE Play`. The popup lists **Disk**, **Meta** and **+**."],
		[USING, "type `Example 1`"],
		[USING, "There is no **Rename**, **Delete** or **Edit...**; it offers **One level**, **All levels** and **Show hidden**."],
		[USING, "enter the name `Example 2`"],
		[USING, "Drag `Project Plan` from the inbox onto the `FDE Play` row."],
		[USING, "`Project Plan` disappears (and is still not in the inbox)"],
		[USING, "choose **All levels**"],
		[USING, "It is refused, with a notice that names Disk."],
		[USING, "pick **CSV**"],
		[USING, "press and hold the chevron's spot on `FDE Play`"],
		[USING, "right-click the folder `_drafts` and choose **Hide**"],
		// data-sources
		[SOURCES, "A **data source is a hierarchy**"],
		[SOURCES, "click **+**, enter a **name**, pick a **type**"],
		[SOURCES, "**Edit...** opens the same dialog"],
		[SOURCES, "**Refresh now** is on the entry's right-click."],
		[SOURCES, "**Delete** removes the hierarchy and **deletes its rows**"],
		[SOURCES, "There is no Detach"],
		[SOURCES, "[Depth](using-the-explorer.md#depth)"],
		[SOURCES, "## Fill mode"],
		[SOURCES, "### Click function"],
		[SOURCES, "### Item override"],
		// sorting, statuses, settings: edited only where wrong
		[SORTING, "## Sorting per hierarchy"],
		[SORTING, "keeps one sort for each"],
		[STATUSES, "not to a [hierarchy](using-the-explorer.md#hierarchies)"],
		[SETTINGS, "each item's hierarchies, which one it shows, and the depth you set on a Disk or Folder hierarchy"],
		[SETTINGS, "the Show hidden choice per module and per view"],
		// MCP
		[MCP, "## Hierarchies"],
		[MCP, "`hierarchy` is a hierarchy's **name**, matched ignoring case"],
		[MCP, "**required when the item has two or more hierarchies**"],
		[MCP, "the error lists the names to choose from"],
		[MCP, "`hierarchies`: each node's [hierarchies](using-the-explorer.md#hierarchies) as `{ name, type, shown, children }`"],
		[MCP, "at most **500 rows per folder**"],
		[MCP, "`truncated: true` and `omitted`"],
		[MCP, "**Reads of Disk are allowed.**"],
		[MCP, "**writes into a Disk or a data-source hierarchy are refused**"],
		[MCP, "`sentToInbox`"],
		[MCP, "**no tools to create, rename or delete a hierarchy, or to set a depth**"],
		// upgrading: the release-notes line, the backup, hide
		[UPGRADING, "## Release notes"],
		[UPGRADING, "Items that held a data source plus hand-placed children now show their hand-placed items as a **Meta** hierarchy, and their source rows moved to their own hierarchy"],
		[UPGRADING, "Atlas keeps a backup of your old `data.json`."],
		[UPGRADING, "Hidden items in Module contents now vanish; **Show hidden** brings them back."],
		[UPGRADING, "The same text is the line in the GitHub release."],
		[UPGRADING, "`data.pre-hierarchies.json`"],
		// edge cases the upgrade page states
		[UPGRADING, "**A module with no hand-placed items** shows no hierarchy, exactly as before."],
		[UPGRADING, "**A source row you had moved elsewhere in the view.**"],
		[UPGRADING, "becomes a plain **Meta** row where it stands"],
		[UPGRADING, "**An item that held a data source and hand-placed children.**"],
		// decisions: the new top entry
		[DECISIONS, "## 2026-12-11: Hierarchies per item retire eight earlier rules"],
	];

	it.each(TERMS)("%s contains %j", (file, term) => {
		expect(read(file)).toContain(term);
	});

	it("the six types are listed in README's hierarchy section and in the two doc tables", () => {
		const types = ["Meta", "Disk", "API", "Folder", "Markdown Table", "CSV"];
		const readme = section(read(README), "Hierarchies");
		for (const type of types) expect(readme, type).toContain(`**${type}**`);
		const using = section(read(USING), "Hierarchies");
		for (const type of types) expect(using, type).toContain(`| **${type}** |`);
		const concepts = section(read(CONCEPTS), "Hierarchies");
		for (const type of types) expect(concepts, type).toContain(`**${type}**`);
	});

	it("depth is documented once, in one table", () => {
		const using = read(USING);
		expect(using.split("\n").filter((line) => line.startsWith("| **Reset** |"))).toHaveLength(1);
		const depth = section(using, "Depth");
		for (const row of ["Off", "One level", "All levels", "Reset"]) expect(depth).toContain(`| **${row}** |`);
		// The other pages link to it rather than repeating a second table.
		for (const file of [CONCEPTS, SOURCES, MCP, UPGRADING, README]) expect(read(file)).not.toMatch(/^\| \*\*All levels\*\* \|/m);
	});

	it("the Hierarchies section sits between Rows and Creating, replacing and swapping", () => {
		const text = read(USING);
		expect(text.indexOf("## Hierarchies")).toBeGreaterThan(text.indexOf("## Rows"));
		expect(text.indexOf("## Hierarchies")).toBeLessThan(text.indexOf("## Creating, replacing and swapping"));
	});

	it("the worked example's steps run in the golden path's order", () => {
		const example = section(read(USING), "Worked example");
		const steps = [
			"Right-click the chevron on `FDE Play`",
			"`Example 1`",
			"Right-click **Disk**",
			"Click **+**, enter the name",
			"Pick `Example 2`",
			"Drag `Project Plan`",
			"pick `Example 1`",
			"Pick **Disk**",
			"Drag `Weekly Review`",
			"pick **CSV**",
			"press and hold",
			"`_drafts`",
		];
		let last = -1;
		for (const step of steps) {
			const at = example.indexOf(step, last + 1);
			expect(at, step).toBeGreaterThan(last);
			last = at;
		}
	});

	it("the version line matches package.json", () => {
		const version = (JSON.parse(read("package.json")) as { version: string }).version;
		expect(read(INDEX)).toContain(`**Version ${version}.**`);
		expect(read(INDEX)).not.toMatch(/Version 0\.10\.0/);
	});

	it("the decisions entry is the newest and names each retired rule", () => {
		const text = read(DECISIONS);
		const firstHeading = text.split("\n").find((line) => line.startsWith("## "));
		expect(firstHeading).toBe("## 2026-12-11: Hierarchies per item retire eight earlier rules");
		const entry = section(text, "2026-12-11: Hierarchies per item retire eight earlier rules");
		for (const rule of [
			"A source plus nested children in one list.",
			"One-level-only Folder source.",
			"Sub-folders never listing inline.",
			"Remove data source keeping its rows.",
			"A moved source row staying managed.",
			"Add under on sourced rows.",
			"The hide eye and dimming-only hide.",
			"The three row-menu entries.",
		]) {
			expect(entry, rule).toContain(`**${rule}**`);
		}
	});

	it("upgrading.md is linked from the index and the README", () => {
		expect(read(INDEX)).toContain("(upgrading.md)");
		expect(read(README)).toContain("(docs/upgrading.md)");
	});
});

describe("G15: retired wording does not come back", () => {
	it.each(READER_FILES.flatMap((file) => [
		"One level only",
		"no recursion or depth control",
		"an item that holds one can still have its own nested children",
		"keeps its current rows as plain rows",
		"the eye button",
		"isn't offered on a row that has a data source",
	].map((stale): [string, string] => [file, stale])))("%s no longer says %j", (file, stale) => {
		expect(read(file)).not.toContain(stale);
	});

	it.each([
		"Right-click a unit row (a block, file or module in the view)",
		"Right-click a Folder row",
	])("the %s section no longer lists Data source…", (heading) => {
		const text = section(read(USING), heading);
		expect(text).not.toContain("Data source…");
		expect(text).not.toContain("Remove data source");
		expect(text).not.toContain("Refresh now");
	});

	it("the two row-menu sections say where the data-source entries went", () => {
		const unit = section(read(USING), "Right-click a unit row (a block, file or module in the view)");
		expect(unit).toContain("hierarchy popup");
		expect(unit).toContain("**Hide** / **Unhide**");
		expect(section(read(USING), "Right-click a Folder row")).toContain("hierarchy popup");
	});

	it("the Module contents section has no eye button", () => {
		const text = section(read(USING), "Module contents");
		expect(text).not.toMatch(/\beye\b/i);
		expect(text).not.toContain("Hidden rows are dimmed, and");
	});

	it("a moved source row is no longer said to stay managed", () => {
		for (const file of READER_FILES) {
			const text = read(file);
			expect(text, file).not.toMatch(/stays? managed/i);
		}
	});
});

describe("G15: relative links and anchors resolve", () => {
	/** GitHub/kramdown-style heading id: lower-case, markup and punctuation dropped, spaces to hyphens. */
	function slug(heading: string): string {
		return heading
			.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
			.replace(/[*_`]/g, "")
			.toLowerCase()
			.replace(/[^\p{L}\p{N} -]/gu, "")
			.trim()
			.replace(/ /g, "-");
	}
	function anchors(markdown: string): Set<string> {
		const out = new Set<string>();
		let inFence = false;
		for (const line of markdown.split("\n")) {
			if (line.startsWith("```")) inFence = !inFence;
			const match = !inFence && line.match(/^#{1,6} (.*)$/);
			if (match) out.add(slug(match[1]));
		}
		return out;
	}

	const allDocs = readdirSync(resolve(ROOT, "docs"))
		.filter((name) => name.endsWith(".md"))
		.map((name) => `docs/${name}`);

	it("docs/upgrading.md exists and is in the scanned set", () => {
		expect(allDocs).toContain(UPGRADING);
		expect(allDocs).toContain(DECISIONS);
	});

	// Every page is scanned, the decisions log included: no older entry may carry a link that does not resolve.
	it.each([README, ...allDocs])("every relative link in %s points at an existing file and heading", (file) => {
		const text = read(file).replace(/```[\s\S]*?```/g, "");
		const links = [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]).filter((href) => !/^[a-z][a-z0-9+.-]*:/i.test(href));
		for (const href of links) {
			const [path, hash] = href.split("#");
			const target = path === "" ? file : resolve(dirname(resolve(ROOT, file)), path).replace(`${ROOT}/`, "");
			const targetText = readFileSync(resolve(ROOT, target), "utf8"); // throws when the file does not exist
			if (hash && target.endsWith(".md")) {
				expect(anchors(targetText), `${file} links to ${href}`).toContain(hash);
			}
		}
	});

	it("the new decisions entry links to a page and headings that exist", () => {
		const entry = section(read(DECISIONS), "2026-12-11: Hierarchies per item retire eight earlier rules");
		const links = [...entry.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]);
		expect(links).toContain("upgrading.md");
		for (const href of links) {
			const [path, hash] = href.split("#");
			const targetText = read(`docs/${path}`);
			if (hash) expect(anchors(targetText)).toContain(hash);
		}
	});

	it("the new hierarchy anchors the other pages link to exist", () => {
		const using = anchors(read(USING));
		for (const id of ["hierarchies", "disk", "depth", "touch", "removing-an-item-that-has-hierarchies", "where-the-data-source-entries-went", "module-contents", "drag-and-drop"]) {
			expect(using.has(id), id).toBe(true);
		}
		expect(anchors(read(CONCEPTS))).toContain("hierarchies");
		expect(anchors(read(CONCEPTS))).toContain("removing-and-deleting");
	});
});

describe("G15: what the docs quote is what src says", () => {
	const SRC_FILES = readdirSync(resolve(ROOT, "src"))
		.filter((name) => name.endsWith(".ts"))
		.map((name) => read(`src/${name}`));
	const src = SRC_FILES.join("\n");
	/** A label counts as a string constant when src holds it as a whole quoted string. */
	const isStringConstant = (label: string): boolean => [`"${label}"`, `'${label}'`, `\`${label}\``].some((quoted) => src.includes(quoted));

	// Every menu label the new text names, in the pages that name them.
	const LABELS = [
		"Show hidden",
		"Hide hidden",
		"Hide",
		"Unhide",
		"Edit...",
		"Refresh now",
		"Rename",
		"Delete",
		"Reset",
		"One level",
		"All levels",
		"Off",
		"View module contents",
		"Sort children…",
		"Duplicate (Meta)",
		"Remove from view",
		"Delete folder",
		"Click action…",
	];
	it.each(LABELS)("the menu label %j is a string constant in src", (label) => {
		expect(isStringConstant(label), label).toBe(true);
	});

	it("each of those labels is named by the docs it is checked for", () => {
		const text = [USING, SOURCES].map(read).join("\n");
		for (const label of ["Show hidden", "Hide hidden", "Unhide", "Edit...", "Refresh now", "Rename", "Delete", "Reset", "One level", "All levels", "Off"]) {
			expect(text, label).toContain(`**${label}**`);
		}
	});

	it("the 'N more' row reads what src builds", () => {
		for (const n of [1, 7, 500]) expect(moreRowLabel(n)).toBe(`${n} more. Show 500 more`);
		expect(read(USING)).toContain("**N more. Show 500 more**");
		expect(moreRowLabel(12).replace("12", "N")).toBe("N more. Show 500 more");
	});

	it("the Disk refusal notice the docs quote is the notice src builds", () => {
		const quoted = [...read(USING).matchAll(/"(Atlas: [^"]*nothing can be dropped into it\.[^"]*)"/g)].map((m) => m[1]);
		expect(quoted).toHaveLength(2);
		for (const notice of quoted) {
			// The notice is a template over the hierarchy's name: split off `Atlas: <name> ` and find the rest in src.
			const tail = notice.replace(/^Atlas: (Disk|<name>) /, "");
			expect(tail, notice).not.toBe(notice);
			expect(src.includes(`Atlas: \${hierarchy.name} ${tail}`), notice).toBe(true);
		}
	});

	it("every notice the docs quote with an 'Atlas:' prefix is found in src", () => {
		for (const file of READER_FILES) {
			for (const match of read(file).matchAll(/`(Atlas: [^`]+)`|"(Atlas: [^"]+)"/g)) {
				const notice = match[1] ?? match[2];
				if (notice.includes("nothing can be dropped into it")) continue; // checked above, against its template
				// A template's placeholder (`<name>`, `<id>`) stands for a `${…}` hole: match the literal text around it.
				const pieces = notice.split(/<[^>]+>/).map((piece) => piece.trim()).filter((piece) => piece.length > 0);
				for (const piece of pieces) expect(src.includes(piece), `${file}: ${notice}: ${piece}`).toBe(true);
			}
		}
	});

	it("the backup file the upgrade page names is the one the migration writes", () => {
		expect(BACKUP_FILE).toBe("data.pre-hierarchies.json");
		expect(read(UPGRADING)).toContain(`\`${BACKUP_FILE}\``);
		expect(read(SETTINGS)).toContain(`\`${BACKUP_FILE}\``);
	});

	it("the 500-row cap the docs state is the cap src enforces", () => {
		const rowCap = read("src/row-cap.ts");
		expect(rowCap).toMatch(/ROW_CAP = 500/);
		expect(rowCap).toMatch(/REVEAL_STEP = 500/);
	});
});

describe("G15: the docs do not promise what the fence rules out", () => {
	const lines = (file: string): string[] => read(file).split("\n");
	/** Whole sentences of a file, split on full stops, so a rule is judged on its own sentence and not on a long line. */
	const sentences = (file: string): string[] => read(file).replace(/\n/g, " ").split(/(?<=[.!?])\s+/);

	it("F7: no sentence says MCP can create, rename or delete a hierarchy, or set a depth", () => {
		for (const file of READER_FILES) {
			for (const sentence of sentences(file)) {
				if (!/\bMCP\b|`add_node`|`move_node`|`create_folder`|`list_nodes`|`remove_node`/.test(sentence)) continue;
				if (/\bno tools to\b|\bnever\b|\bcannot\b|\bcan't\b|\bnot\b|\brefused\b/i.test(sentence)) continue;
				expect(sentence, `${file}: ${sentence}`).not.toMatch(/(create|rename|delete|set)s? (a |an |the )?(hierarch|depth)/i);
			}
		}
		expect(section(read(MCP), "Hierarchies")).toContain("no tools to create, rename or delete a hierarchy, or to set a depth");
	});

	it("F4: nothing says Atlas can detach a source", () => {
		for (const file of READER_FILES) {
			for (const sentence of sentences(file)) {
				if (!/\bdetach/i.test(sentence)) continue;
				expect(sentence, `${file}: ${sentence}`).toMatch(/\bno Detach\b|\bno way\b/);
			}
		}
	});

	it("F8: Disk is never said to appear on blocks, files or Atlas Folders", () => {
		for (const file of READER_FILES) {
			for (const sentence of sentences(file)) {
				if (!/\bDisk\b/.test(sentence)) continue;
				if (/\b(never|not|no|only|isn't|can't)\b/i.test(sentence)) continue;
				expect(sentence, `${file}: ${sentence}`).not.toMatch(/\b(blocks?|files?|Atlas Folders?|meta folders?)\b[^.]{0,40}\b(has|have|get|gets|offers?|shows?)\b[^.]{0,20}\bDisk\b/i);
			}
		}
		expect(read(USING)).toContain("never on a block, a file, an Atlas Folder, the vault root");
	});

	it("F6: nothing says a Folder hierarchy can point at the vault root", () => {
		for (const file of READER_FILES) {
			for (const sentence of sentences(file)) {
				if (!/vault root/i.test(sentence) || !/\bFolder (hierarchy|source|path)/i.test(sentence)) continue;
				expect(sentence, `${file}: ${sentence}`).toMatch(/can't|refused|never|not/i);
			}
		}
		expect(read(USING)).toContain("A Folder hierarchy can't point at the vault root");
	});

	it("F2: no sentence says arranging, Disk or hide writes to disk or edits a note", () => {
		const touches = /\b(writes?|edits?|modif(y|ies)|moves?|renames?|deletes?|changes?)\b[^.]{0,30}\b(a |an |the |your )?(files?|notes?|folders? on disk|note content)\b/i;
		for (const file of READER_FILES) {
			for (const sentence of sentences(file)) {
				if (!/\b(Disk hierarchy|Disk|Show hidden|Hide|Unhide|hidden|arranging|switching)\b/.test(sentence)) continue;
				if (/\b(never|nothing|no|not|only|isn't|can't|doesn't)\b/i.test(sentence)) continue;
				// A sentence about the one confirmable move (a drop onto a module's icon) is the exception.
				if (/module's icon|Create Module|Add under|Replace with/.test(sentence)) continue;
				expect(sentence, `${file}: ${sentence}`).not.toMatch(touches);
			}
		}
	});

	it("F2: the README 'What Atlas touches on disk' section lists only the same create/move actions", () => {
		const text = section(read(README), "What Atlas touches on disk");
		expect(text).toContain("never touch disk, and Atlas never edits the content of your notes");
		expect(text).toContain(
			"The only things that create or move files are the ones you ask for by name: Add block / file / module, **Add under…**, **Replace with…**, **Create Module**, **Create interface note**, a confirmable single-item drop onto a module's icon, and a free block graduating when you rename it. Data sources only ever read."
		);
		for (const word of ["Disk", "Hide", "hierarch"]) {
			const listed = text.slice(text.indexOf("The only things that create or move files"), text.indexOf("Data sources only ever read"));
			expect(listed, word).not.toContain(word);
		}
	});

	it("F2: Concepts' 'When Atlas touches your files' table still lists the same seven actions", () => {
		const text = section(read(CONCEPTS), "When Atlas touches your files");
		const rows = text.split("\n").filter((line) => line.startsWith("| ") && !line.startsWith("| Action") && !line.startsWith("|---"));
		expect(rows.map((row) => row.split("|")[1].trim())).toEqual([
			"Add block, Add file, Add module (toolbar)",
			"Add under… (right-click a view row)",
			"Replace with… (right-click a Folder)",
			"Create Module (right-click a root-level note)",
			"Drop a file or block onto a module's **icon**",
			"Rename a free block",
			"Create interface note",
		]);
		expect(text).toContain("Data sources only ever read");
	});

	it("each doc page keeps its front matter and breadcrumb", () => {
		for (const file of DOC_PAGES.filter((page) => page !== INDEX)) {
			const first = lines(file);
			expect(first[0], file).toBe("---");
			expect(first[1], file).toMatch(/^title: /);
			expect(read(file), file).toContain("[Atlas Explorer](index.md) ›");
		}
	});
});
