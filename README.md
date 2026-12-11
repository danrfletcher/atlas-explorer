# Atlas Explorer

A replacement file explorer for Obsidian that shows every meaningful unit in your vault (blocks, files, folders) as one flat list, and lets you arrange those units into as many hierarchies as you like, without ever moving anything on disk.

<img src="docs/images/explorer.png" alt="The Atlas explorer: a view (arranged tree) above an inbox (everything not yet arranged)" width="340">

## Install

Atlas Explorer is in Obsidian's community plugins. Open **Settings → Community plugins → Browse**, search for **Atlas Explorer**, install it and enable it. It needs Obsidian 1.13.1 or later. It is built to work on mobile too, but has not been tested on a device, and a few features are desktop only (noted below).

To build it yourself:

```bash
npm install
npm run build   # or `npm run dev` to watch
```

Then put `main.js`, `manifest.json` and `styles.css` in `.obsidian/plugins/atlas-explorer/` in your vault and enable **Atlas Explorer** under Settings → Community plugins. `npm test` runs the test suite and `npm run lint` the linter.

## Why

Folder paths in Obsidian do two jobs at once: they say what a thing *is* (stable) and what status it *has* (changes constantly). Every status change means a move, and every move breaks relative links and anything wired to that path. The fix is to stop using the folder hierarchy as an address book. Atlas separates the two jobs: the folder hierarchy on disk stays fixed, and you arrange things into any number of named **views**: drawings over the vault, not addresses for it. Rearranging becomes editing a drawing; nothing underneath moves.

## The model

### Three kinds of unit

A **unit** is anything that (a) has an address you can link to, and (b) means the same thing when taken out of its surroundings.

| Kind | Example | Address |
|---|---|---|
| **Block** | one paragraph, one bullet, one heading | `[[file#^id]]`, `[[file#Heading]]`, or a pool file (below) |
| **File** | a note, a document | `[[name]]` |
| **Module** (a folder) | a system: an agent, a codebase, a course | its interface note (below) |

### Capture at the largest self-contained level; promote on link

You capture a thing at the largest level where it's self-contained. A chat transcript is a file. An agent system is a folder. Anything *inside* a unit is internals, and internals are not units until something outside links to them, at which point they're **promoted** into a unit in their own right. This applies at every level: a module is a unit at capture; a file inside it stays internals until something outside the module links to it; a block inside that file stays internals until something links to *it*.

So `Bets/steps/step-3.md` isn't a unit today. The day something outside `Bets/` links to it, it is. You can also promote by hand, and by default links alone no longer put anything in your inbox: turn on **Auto-promote linked items** in Settings to have them appear there. You can also keep chosen folders out of auto-promotion.

### Free blocks

A thought too small to deserve a filename still needs to exist. These are **free blocks**: markdown files in a **pool folder** (default `_pool/`) whose filenames are auto-generated IDs you never type or see. The explorer shows a free block by its `title` frontmatter or its first line, never by its ID. Under the hood it's a file; to you it's a block. Rename one to a real name and it graduates to the vault root.

### Modules

Every folder is a unit: a **module** whose **interface** is a note saying what the folder is and what it's responsible for, with everything else inside as internals.

- The interface note is `<Folder>/<Folder>.md` by default (optionally also `index.md` / `README.md`). A module without one is still a unit.
- Clicking a module's name opens its interface note, unless you give the module a [Click action](docs/using-the-explorer.md#click-actions). Clicking its icon, or pressing and holding the row for 500 ms, opens a **Module contents** view of its internals, where you can hide items (right-click, with a Show hidden control to bring them back), promote them to the inbox, or drag them out onto the inbox or view.
- Atlas never rearranges a module's insides on disk, with one deliberate, confirmable exception: dragging a file or block directly onto a module's **icon** moves it in. A file that is already placed in a view stays placed where it is (in every view that holds it) after the move; a placed block that is no longer a unit after the move is removed from the views.

### Hierarchies

A **hierarchy** is one named child list of an item; a view is the whole arrangement. An item can hold several hierarchies and its row shows one at a time. There are six types: **Meta** (items you place by hand, created when you place the first one), **Disk** (a module's own folder on disk, locked), and four [data sources](docs/data-sources.md): **API**, **Folder**, **Markdown Table** and **CSV**. See [Hierarchies](docs/using-the-explorer.md#hierarchies).

### Views and the inbox

- A **view** is the whole arrangement of units. There can be many; the same unit can sit in many at once; no view is "the real one".
- The explorer shows a view as its arranged tree, under the **View** header, and **Folders** are its branches: labels, not folders on disk (not to be confused with modules, which are real folders).
- A view's **inbox** is every unit not placed in that view; the **global inbox** is every unit placed in no view at all. You can add any file or sub-folder to the inbox with **+**, and dismiss rows you don't want to see.
- Any block, file or module can be the parent of any other view item, like a Folder can: drag one onto another's row to nest it.

## What you can do

- **Arrange without moving anything.** Drag to place, nest and reorder; multi-select with shift and cmd/ctrl-click; duplicate an item to organize its copy independently; scroll one panel with a sticky View and Inbox. → [Using the explorer](docs/using-the-explorer.md)
- **Create in place.** Right-click a view row for **Add under…** (a new block, file, module or Folder nested under it), **Replace with…** (swap a Folder for a new block, file or module), **Swap with…** and **Swap for Atlas folder** (point a spot at something else, or turn it into a Folder, keeping its children, status and data source), and **Create Module** (turn a root-level note into a module). → [Using the explorer](docs/using-the-explorer.md#creating-replacing-and-swapping)
- **Read-only hierarchies.** A row's Disk hierarchy and its data-source hierarchies (Folder, API, CSV, Markdown Table) take no drops and their rows can't be dragged out; a refused drop shows a notice naming the hierarchy, and **Add under…** isn't offered on them. Disk rows can be hidden (**Hide** / **Unhide**), with **Show hidden** on the Disk entry of the hierarchy popup bringing them back dimmed. A Disk folder draws its first 500 rows, then an **N more. Show 500 more** row (session-only; nothing is saved). The hierarchy popup opens from a row's chevron by right-click, or on a touch screen by pressing and holding the chevron's spot for 500 ms. See [Using the explorer](docs/using-the-explorer.md).
- **Switch hierarchies from the chevron.** Right-click an item's chevron (press and hold on a touch screen) to switch between its hierarchies, or make, rename, edit or delete one. A module has a **Disk** hierarchy beside its Meta ones. → [Hierarchies](docs/using-the-explorer.md#hierarchies)
- **Open in a new tab.** Middle-click any view or inbox row, or use **Open in new tab** on its menu.
- **Run something on click.** Give a module, Folder or API item a click action: run a terminal command, run an Obsidian command (picked from the commands registered right now), or open an Obsidian URI. Right-click the row and choose **Click action…**. API sources can also run a JavaScript function per row. → [Click actions](docs/using-the-explorer.md#click-actions)
- **Mark things with statuses.** Status sets with colors, inheritance down a tree, hide and truncate by status, click a dot to change one. → [Statuses](docs/statuses.md)
- **Sort without losing your order.** Manual, A-Z, Modified, Time added or Status, with Reverse, on any item or the View root. → [Sorting and reordering](docs/sorting.md)
- **Give an item a hierarchy from somewhere else.** A data source is a hierarchy: it reads rows from a JSON API, a folder (inside or outside the vault, with YAML filters), a CSV file or a Markdown table, on any view item. Make one from the **+** in the item's hierarchy popup (name, type and settings in one dialog), change it with **Edit...**, refresh or delete it from its right-click. A Folder hierarchy lists one level by default, or the whole subtree (**All levels**). → [Data sources](docs/data-sources.md)
- **Link to anything.** Typing `[[` suggests files, modules and free blocks (found by content), and free-block links display as their text with a hover preview. With the Tephra switch on, `[[text` searches only the source the note is in, `[[@` lists sources (**All sources** first), `[[@name:text` searches one source and `[[@*:text` searches all of them with a source pill on each row. After a file in another source or a non-note file, `#` and `^` search its headings, blocks and code symbols through Tephra. → [Settings](docs/settings.md)
- **Let an agent in.** An optional, localhost-only MCP server lets an agent on your machine read and arrange your views and statuses. Desktop only. → [MCP server](docs/mcp-server.md)

## Settings

Under **Settings → Atlas Explorer**, with three tabs, **Basic**, **Status** and **Tephra**. Every setting is described on [Settings and commands](docs/settings.md).

<img src="docs/images/settings.png" alt="The Basic tab of the Atlas Explorer settings" width="860">

| Basic setting | Default |
|---|---|
| Pool folder | `_pool` |
| Excluded folders | dot-folders, the pool folder, `_to_delete` |
| Never auto-promote from these folders | none |
| Auto-promote linked items | off |
| Interface note convention | `<Folder>/<Folder>.md` only |
| Replace native explorer on startup | on |
| Block display length | 80 |
| Confirm before adding a unit to a module | on |
| Highlight the open note | on |
| Default view on launch | Default |
| MCP server (desktop only) | off, port `27202` |

The **Status** tab holds status sets, the color palette, Glow, Retain icons and Retained icon color.

The **Tephra** tab (desktop only) holds one switch, **Turn on Tephra multi-data source vault** (off by default), and, when it is on, the connection status and the list of Tephra sources. While it is on, Atlas links each top-level source into the vault as `Sources/<name>`, adds `Sources/` to the vault `.gitignore` and each source's `.git/` and `.gitignore` entries to Excluded files, and refuses to turn on if a `Sources` folder or file of yours is in the way. The status bar shows **Tephra · N sources**, **Tephra offline · Start** or **Tephra starting…**; Start (a click, never automatic) runs `tephractl daemon start`, and while Tephra is offline each source's Inbox row stays, marked **(Tephra offline)**, with its last units. Turn it off before uninstalling Atlas: that removes the links and Excluded entries (never your files). With it on, the Inbox lists your vault and every source as folded root rows, A to Z; the Inbox **+** offers only the ways to add a source: **Add source…** (pick a folder, name it), **Add GitHub repo…** and **Add Google Drive folder…**. Each source's row has its own icon (a vault, a folder, a folder with an arrow for a promoted one, GitHub, or a cloud for Drive), a count of its undismissed items, and a **+** on hover that adds a file from that source; its name gives way first in a narrow sidebar. A source's right-click menu has **Add file from <source>…**, **Rename** and **Remove**, **Return to parent** on a promoted one; **Show/Hide Dismissed** is on the Inbox header's menu only, and a folder row has **Make its own source** (a promoted source's row has **Return to parent** instead). Clicking a file under a source's unfolded Inbox row opens the real file under `Sources/<name>/…`: notes, PDFs, images and canvases open in Obsidian, code opens wherever a plugin such as VS Code Workbench registered its extension, and every other type (Word, PowerPoint, Excel, Google Docs and Sheets, zip files and so on) opens in its own Mac app. Edits save straight to the file in the source's folder. The `[[` popup becomes source-aware: `[[text` stays in the note's own source, `[[@` lists sources, `[[@name:text` and `[[@*:text` search one source or all of them, and it inserts `[[Name]]` for the same source or `[[@source:path]]` for another (the file's full path in that source only when its name clashes there). `#` and `^` after a source file search it through Tephra, and a block with no ID gets one from Tephra when picked. Tephra not running leaves `[[text`, `[[@` and `[[@name:text` working from the known sources and shows "Tephra offline" for `#`/`^`. Links across sources count like vault links: a note's `[[@whoop:Workout Plan]]` shows in Obsidian's Backlinks and graph, links from code, PDFs and Office files appear under **Also linked from (Tephra)** in the Backlinks panel (or the **Open Links pane** command's pane), and a deeper file in a source pops out in its Inbox section when a link reaches it from outside its module. Every rename you make is sent to Tephra (queued on disk while it is offline, never rewriting your notes), and while the switch is on Atlas keeps Obsidian's **Automatically update internal links** off and puts it back when you turn the switch off. `scripts/report-case-mismatch.mjs <vault>` counts links that differ in case from their target (read-only). Remote sources (a GitHub repository or a Google Drive folder, added from the Inbox **+** menu) list their files undownloaded and download one when you open it; **Cache downloaded files** (the source row's menu), **Keep downloaded** (row menu), the cache limit in the Tephra tab and the "N changes not pushed" / "needs attention" badges are all Tephra's state, shown and changed only through Tephra. Atlas never commits or pushes. See [Settings](docs/settings.md).

## Commands

| Command | What it does |
|---|---|
| `Atlas Explorer: Add block` | Creates a new free block and opens it, cursor ready, with no filename prompt. |
| `Atlas Explorer: Open explorer` | Opens or focuses the Atlas view in the left sidebar. |
| `Atlas Explorer: Switch view…` | Fuzzy-picks another view and makes it active. |
| `Atlas Explorer: Place active file in view…` | Picks a view, then a folder within it, and places the active file there. |
| `Atlas Explorer: Reveal active file in Atlas` | Opens the explorer and says so if the active file isn't placed anywhere. |
| `Atlas Explorer: New view` | Prompts for a name and creates a new, empty view. |
| `Atlas Explorer: Rebuild index` | Forces a full re-scan of every unit in the vault. |
| `Atlas Explorer: Copy render log` | Copies Atlas's log of the last 500 list rebuilds to the clipboard as JSON (what triggered each, when, how long, whether the output changed). It holds no note text or paths and is kept in the plugin folder, not `data.json`. For bug reports. |

## What Atlas touches on disk

Arranging, switching hierarchies, showing a module's Disk, hiding, sorting, nesting, duplicating, swapping and removing from a view never touch disk, and Atlas never edits the content of your notes. The only things that create or move files are the ones you ask for by name: Add block / file / module, **Add under…**, **Replace with…**, **Create Module**, **Create interface note**, a confirmable single-item drop onto a module's icon, and a free block graduating when you rename it. Data sources only ever read. Details on [Concepts](docs/concepts.md#when-atlas-touches-your-files).

**Placed rows stay while the file exists.** A file or folder you placed in a view keeps rendering as a normal row for as long as it exists in the vault, even if it is no longer an Atlas unit (for example a note you moved into a module folder that nothing links to). Only a target that is really gone shows as a greyed "(missing)" row with a Remove button, and it returns to normal if the path reappears. Atlas does not promote, write or move anything to make this happen.

## Documentation

- The pages in [`docs/`](docs/index.md): [Concepts](docs/concepts.md), [Using the explorer](docs/using-the-explorer.md), [Statuses](docs/statuses.md), [Sorting and reordering](docs/sorting.md), [Data sources](docs/data-sources.md), [Settings and commands](docs/settings.md) and [MCP server](docs/mcp-server.md).
- [Upgrading](docs/upgrading.md): what changes the first time hierarchies load your data, and the backup Atlas keeps.
- [`docs/decisions.md`](docs/decisions.md): the judgement calls made during the build, the alternatives considered, and why.
- [`TASKS.md`](TASKS.md): the original build task list, with what was verified live and what was only code-reviewed.

## License

MIT, see [LICENSE](LICENSE).
