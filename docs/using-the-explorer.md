---
title: Using the explorer
---

[Atlas Explorer](index.md) › Using the explorer

# Using the explorer

Open Atlas from the left sidebar (by default it replaces the native file explorer on startup; the native explorer stays available as a tab), or run **Atlas Explorer: Open explorer**.

## Layout

The panel is a fixed **toolbar** above **one scroll area** holding the **View** (the arranged tree for the current view) and the **Inbox** (every unit not placed in this view). Neither has its own scrollbar. The two section headers are sticky and stack, View on top and Inbox under it, so either header is always one click away. A header's **title** scrolls you to that section; its **chevron** collapses it. Both sections start open on every load.

### Toolbar

| Control | What it does |
|---|---|
| View name | Click to switch views. Right-click for **New view**, **Rename view**, **Delete view** (units placed only in that view return to the inbox; nothing on disk changes) and **Statuses** for the whole view. |
| Add block | Creates a new [free block](concepts.md#free-blocks) and opens it, cursor ready, with no filename prompt. |
| Add file | Creates an `Untitled` note in the vault root and opens it. |
| Add module | Creates a `New module` folder in the vault root. |
| Add folder | Adds a **Folder** (an Atlas-only label) to the view. |
| Sort | Toggles the whole list between manual and A-Z order. (For per-item sorting, see [Sorting](sorting.md).) |
| Collapse all | Folds every Folder and parent in the view. |
| Filter | Reveals a filter box. Matching rows, and the parents of matching rows, always show, even if they would otherwise be folded, hidden or truncated. Closing the box clears the filter. |

## Rows

- **Click** a row to open its note. A module opens its interface note; a module's **icon**, or pressing and holding the row, opens [Module contents](#module-contents). A Folder has no note, so a click does nothing and never folds it: its chevron and **Space** do that. Any module, Folder or [API item](data-sources.md#api) can instead run something when clicked (except a module that an Outside-Vault Folder source manages, which has no **Click action…**): see [Click actions](#click-actions).
- **Middle-click** a view or inbox row's label to open it in a new, focused tab, the same as **Open in new tab**. It never changes the selection, does nothing on rows with no note to open (Folders, missing rows, data-source item rows, a module with no interface note), and is ignored when a modifier key is held.
- The row for the note currently open in the editor carries a distinct highlight (the file row, its module's row if it's the interface note, and any of its blocks). It never scrolls or expands anything. Turn it off with **Highlight the open note** in [Settings](settings.md).
- A parent row (any unit or Folder with something nested under it) has a chevron and folds and unfolds, with Space when focused.
- **Hierarchies:** an item can hold several named child lists, and its row shows one at a time. Right-click its chevron (on a touch screen, press and hold the chevron's spot for half a second) to open the hierarchy popup and switch, make, rename, edit or delete them. See [Hierarchies](#hierarchies).

### Right-click a unit row (a block, file or module in the view)

**Open**, **Open in new tab**, **Click action…** (modules only), **Reveal in native explorer**, **View module contents** (modules), **Copy link**, then **Sort children…**, **Statuses**, **Add under…**, **Duplicate (Meta)**, **Swap with…**, **Swap for Atlas folder**, **Remove from view**, **Place in view…**, and **Create Module** (on a note directly in the vault root).

The data-source entries have left this menu: a data source is a hierarchy now, made and managed from the item's [hierarchy popup](#hierarchies) (see [Where the data-source entries went](#where-the-data-source-entries-went)). The one new entry is **Hide** / **Unhide**, offered on Module-contents rows and on [Disk](#disk) rows only.

### Right-click a Folder row

**Click action…**, **Rename folder** (or F2), **Add under…**, **Replace with…**, **Swap with…**, **Sort children…**, **Statuses**, **Duplicate (Meta)** and **Delete folder** (the children of the hierarchy it shows move up one level; see [Concepts](concepts.md#removing-and-deleting) for the other hierarchies). A Folder's data sources are managed from its hierarchy popup, not from this menu.

### Right-click an API item row

A row that an [API source](data-sources.md#api) filled in: **Click action…** (and **Clear click action** once one is set), then the row's note and attachment items described on the [Data sources](data-sources.md#api) page. Rows from a Table, CSV or Folder source have no **Click action…**.

### Where the data-source entries went

The row menu used to carry **Data source…**, **Refresh now** and **Remove data source**. They are gone, because a data source is now a [hierarchy](#hierarchies):

| Old entry | Now |
|---|---|
| **Data source…** | **+** in the hierarchy popup makes one (name, type and the type's settings in one dialog); **Edit...** on its entry changes it. |
| **Refresh now** | Right-click the data-source hierarchy's entry in the popup. |
| **Remove data source** | **Delete** on the hierarchy's entry. It deletes the hierarchy's rows, after a confirmation that counts them. There is no way to keep them as plain rows. |

### Right-click the View header

**Sort children…** for the view's top level.

### Right-click an inbox row

**Open**, **Open in new tab**, **Reveal in native explorer**, **Create interface note** (a module with none), **Copy link**, **Place in view…**, and **Dismiss** (or **Remove** for a row you added with **+**; or **Unhide** for a dismissed row you've revealed).

## Hierarchies

A **hierarchy** is one named child list of an item. A **view** is the whole arrangement of the items you have placed; an item can hold several hierarchies, and its row shows one at a time. There are six types:

| Type | What it holds |
|---|---|
| **Meta** | Items you place by hand. The only type a drop can land in. |
| **Disk** | A module's own folder on disk, locked. Modules only. |
| **API** | Rows from a JSON endpoint. |
| **Folder** | The contents of a folder, inside or outside the vault. |
| **Markdown Table** | Rows from a table in a note. |
| **CSV** | Rows from a `.csv` file. |

The last four are [data sources](data-sources.md): a data source is a hierarchy. For the rules behind all of this (names, what counts as placed, Meta created on first placement), see [Hierarchies in Concepts](concepts.md#hierarchies).

### Open the popup

Right-click an item's chevron to open the **hierarchy popup**. On a touch screen, press and hold the chevron's spot instead (see [Touch](#touch)). The popup lists the item's hierarchies, with **Disk** first on a module and the rest in the order they were made, and a **+** button. The one the row shows has a check. Pick one to show it; the choice is kept per item, per view, and the popup closes.

- **A row with no hierarchy** (a block or file with nothing under it, or a module with no Meta) draws no chevron until you hover it. Right-click the hover chevron for the popup: just **+** on a block or file, **Disk** and **+** on a module. Left-click opens the popup too, except on a module or an **Off** folder row, where it opens **View module contents**.
- **A row with a shown hierarchy** keeps its normal chevron, and left-click on it folds the row.
- Switching never changes the inbox: an item counts as placed whichever hierarchy of its parent is shown.

### Make, rename, edit and delete

- **+** opens one dialog with a **name** and a **type**: **Meta** (the name only), **API**, **Folder**, **Markdown Table** or **CSV**. A data-source type shows that type's [settings](data-sources.md) under the name. **Create** makes the hierarchy on that item. A name that is empty or already taken on the item (ignoring case) is refused with a message, and **Disk** is reserved on a module. A data-source hierarchy fetches its rows when it is made; a fetch that fails keeps the dialog open and makes nothing.
- **Rename** (right-click an entry; inline, Escape cancels) works on every hierarchy except Disk, and the same name rules apply.
- **Edit...** opens the same dialog filled in, with the type fixed, on a data-source hierarchy. It is not offered on Meta or Disk. **Save** refreshes the hierarchy by its Fill mode. An API's headers and an Outside Vault Folder's path stay on this device.
- **Refresh now** is on a data-source hierarchy's right-click.
- **Delete** (right-click an entry): a Meta hierarchy's items go back to the inbox, and Atlas asks first when it is not empty. A data-source hierarchy deletes its rows with it, after a confirmation that counts them (for example "12 rows, 3 with statuses"; items placed under those rows go to the inbox). There is no Detach: the rows go with the hierarchy. Disk can't be deleted.
- Deleting an item's last Meta hierarchy returns the row to no hierarchy.
- A Folder hierarchy can't point at the vault root: **/**, **.** and a blank path are refused, in **+** and in **Edit...** alike.
- If a module's folder is missing on disk, the row looks missing as before, and **Disk** stays in the popup, empty.

### Disk

**Disk** is a module's locked hierarchy. Pick it and the module's row lists what is in its folder on disk, as it is right now; a new, deleted or renamed file shows up on its own. Disk mirrors **View module contents**: the same kinds of row, the same handling of the interface note (`<Folder>/<Folder>.md` is listed), and the same exclusions, plus dot-folders (such as `.git`) and the folders in Excluded folders. It honours the hide list, so whatever you hid in Module contents is not listed (see [Hide and Show hidden](#module-contents)).

- Disk is offered on a module that is a real folder of the vault, never on a block, a file, an Atlas Folder, the vault root or an Outside Vault data-source row.
- Right-click **Disk** in the popup for the depth choices (**One level**, **All levels**) and **Show hidden** / **Hide hidden**. It has no **Rename**, **Delete** or **Edit...**. Show hidden is off by default and is kept per module and per view.
- Disk rows are mirrors, not placed items. A Disk row and a Meta row of the same file are independent: a status on one doesn't show on the other, and removing a Meta row leaves the Disk row. Atlas stores a Disk row's status, note or fold state only once you set one, and follows the file when you rename it in Obsidian.
- Disk is read-only: you can't drop anything onto its rows or drag them out. See [Drag and drop](#drag-and-drop).
- Right-click a Disk row for **Hide** (or **Unhide** on a dimmed one). Hiding a folder hides everything under it.
- Disk never touches disk and never edits a note.

### Depth

A Disk hierarchy and a user-made Folder hierarchy list a folder's children to a chosen **depth**. There are three states and no numbers:

| Depth | What the row lists |
|---|---|
| **Off** | Nothing. The row is a leaf, and its chevron's left-click opens **View module contents**. Offered on a folder row, not on the hierarchy's own root. |
| **One level** | The direct children, with their folders **Off**. The default on Disk and on a user-made Folder hierarchy. |
| **All levels** | The whole subtree, unfolded lazily. |
| **Reset** | Removes the row's own setting, so it follows the nearest one above it again. Offered once a row has its own setting. |

The nearest explicit setting wins: a row's own setting applies to its subtree, and a row with none follows the nearest ancestor that has one. Depth is read live from the folder and never copied: Atlas stores only the choices you make. Disk and a Folder hierarchy on the same folder each keep their own depth.

To set a depth on a listed sub-folder, hover its row, right-click the chevron that appears, then right-click the hierarchy's entry in the popup. On the module's own Disk, right-click **Disk** in the popup.

**500-row cap.** A folder draws at most 500 rows at a time. If it has more, the last row reads **N more. Show 500 more**; click it for the next 500. The row is not an item: it has no status and can't be selected, dragged or dropped on, and it has no menu. How far you have revealed is kept only until you reload. Hidden rows are left out before the count, and the cut comes after the sort.

### Touch

On a touch screen there is no hover, but the spot where the chevron would be still takes a press-and-hold. Hold it for 500 ms (a finger or pen that moves more than 5 px, lifts early or starts scrolling opens nothing) and the popup opens once, on any row, with or without a chevron drawn. A **tap** on a drawn chevron still folds the row, and letting go after the hold does not fold it. The **row-body long-press** is unchanged: on a module it still opens [Module contents](#module-contents).

### Removing an item that has hierarchies

**Remove from view**, **Delete folder** and the Delete key all follow one rule:

- The **shown** Meta hierarchy's items lift one level into the old slot, as before.
- Items in the item's **other** Meta hierarchies go back to the inbox.
- Rows of a data-source hierarchy are **deleted** with it.
- **Nothing lifts** when the shown hierarchy is a data source or Disk; Disk rows are simply dropped.

A confirmation appears only when more happens than a plain removal: source rows deleted, or other Meta items sent to the inbox. It lists what is affected. Nothing on disk changes.

### Worked example

On a vault with a module `FDE Play` that holds two items, `Weekly Review` and `Boat`, in its Meta hierarchy:

1. Right-click the chevron on `FDE Play`. The popup lists **Disk**, **Meta** and **+**.
2. Right-click **Meta**, choose **Rename** and type `Example 1`. The entry now reads `Example 1`.
3. Right-click **Disk**. There is no **Rename**, **Delete** or **Edit...**; it offers **One level**, **All levels** and **Show hidden**.
4. Click **+**, enter the name `Example 2`, leave the type on **Meta** and press **Create**. A blank hierarchy appears in the list.
5. Pick `Example 2`, close the popup and left-click the chevron. Nothing is under the row.
6. Drag `Project Plan` from the inbox onto the `FDE Play` row. It nests under it, in `Example 2`.
7. Right-click the chevron and pick `Example 1`. `Project Plan` disappears (and is still not in the inbox), and `Weekly Review` and `Boat` are back.
8. Pick **Disk**. The direct children of the folder appear. Hover the `Reps` row, right-click the chevron that appears, and choose **All levels** (it is on the **Disk** entry): unfolding `Reps` shows its whole subtree. Inside it, set a folder to **Off** and it stays a leaf.
9. Drag `Weekly Review` from the inbox onto `FDE Play` while Disk is shown. It is refused, with a notice that names Disk.
10. On a block with nothing under it, hover, right-click the hover chevron and click **+**. Enter `Boats`, pick **CSV**, choose the file and **Create**: its rows appear. Delete `Boats` from the popup: the confirmation counts the rows and the statuses, and they go.
11. On a touch screen, press and hold the chevron's spot on `FDE Play`. The same popup opens.
12. With **Disk** shown, right-click the folder `_drafts` and choose **Hide**. It vanishes. Right-click **Disk** and choose **Show hidden**: `_drafts` returns dimmed, and its right-click offers **Unhide**.

## Creating, replacing and swapping

All of these are on the row's right-click menu. Choosing one that offers several kinds pops a small second menu at the same spot.

- **Add under…** creates a new **Block**, **File**, **Module** or **Folder** and nests it as the last child of the row you clicked. It writes the new file (to the pool or the vault root) and never moves an existing one. It isn't offered while the row's shown hierarchy is a data source or Disk, or on children of an outside-the-vault source (see [Drag and drop](#drag-and-drop)).
- **Replace with…** (on a Folder) creates a new **Block**, **File** or **Module** and swaps it in for the Folder, in the same position, with the same fold state, status settings and children. Nothing nested moves on disk.
- **Swap with…** replaces what a view item points at with something else, in the same spot, without touching the disk. A search box lists every file, folder and known block in the vault (up to 50 results; excluded folders and dot-folders are left out, and the item being replaced isn't offered). Pick one and the spot keeps its position, its children, its status and its data source. If the old item is no longer placed anywhere, it returns to the inbox. The same item can still sit elsewhere in the view.
- **Swap for Atlas folder** turns any item that isn't already a Folder into a Folder with a name you choose (prefilled with the item's name), keeping its children and data source.
- **Create Module** on a note in the vault root makes a folder with the name you choose and moves the note in as its interface note. Every place that note appears in every view is converted to a module. If the move fails, the new folder is removed again.
- **Duplicate (Meta)** places a second reference to the same item (and a copy of everything nested under it, in every hierarchy; a data-source hierarchy copies its settings and fetches its rows again) right next to the original. Nothing is copied on disk, and the copy is free to be organized independently.

Data-source item rows (see [Data sources](data-sources.md)) can't be swapped, but the item that holds the source can, and the source moves with the spot.

## Drag and drop

Everything below only edits Atlas's data, except dropping on a module icon.

- **Drop on a row's middle** to nest the dragged item inside it as its last child. **Drop on its top or bottom quarter** to place it next to that row. An expanded parent has no bottom edge (that area nests), so drop on the next row's top edge to place something after it. See [Sorting](sorting.md#reordering-by-drag) for how this interacts with sorted lists.
- **Drag from the inbox into the view** to place a unit. **Drag from the view to the inbox** to remove it from the view.
- **A drop onto a row with no hierarchy** creates its Meta hierarchy and nests the item there.
- **Disk and data-source hierarchies are read-only.** The notice for Disk reads "Atlas: Disk mirrors the folder on disk, so nothing can be dropped into it. Switch to a Meta hierarchy to arrange items." and, for a data source, "Atlas: <name> is filled by its data source, so nothing can be dropped into it. Switch to a Meta hierarchy to arrange items." A drop onto a row that shows Disk, a Folder, API, CSV or Markdown Table hierarchy (or beside one of its rows) is refused with a notice that names the hierarchy, and nothing moves. Rows of those hierarchies, Inside Vault as well as Outside Vault, can't be dragged out either. Switch the row to its Meta hierarchy to drop onto it.
- **Drop on a module's icon** to physically move a file or block into that module. This is the one drop that touches disk: it's one item at a time (a multi-item drag there does nothing), and it asks to confirm unless you turn that off in Settings.

## Multi-select

In the view or the inbox (selecting in one clears the other): **shift-click** for a range, **cmd/ctrl-click** to toggle one row. Dragging a selected row moves the whole selection; dragging an unselected row drags just that row. **Escape** clears the selection; **Delete** removes every selected unit from the view at once.

## Keyboard

With a row focused: **Enter** does what a click does (opens a module's or file's note, or runs the row's [Click action](#click-actions) if it has one, including on a Folder or an API item), **Space** folds or unfolds it, **F2** renames a Folder, **Delete** removes the unit from the view (no confirmation, except when more than a plain removal would happen, such as a unit holding a data source; see [Removing an item that has hierarchies](#removing-an-item-that-has-hierarchies)), **Escape** clears the selection. In the name dialog, Enter confirms and Escape cancels.

## Click actions

A **Click action** makes a row run something when you click it: a terminal command, an Obsidian command or an Obsidian URI. Only modules, Folders and API items (rows filled in by an [API source](data-sources.md#api)) can have one, and only in the View. Inbox rows, Module contents rows and the native explorer are unchanged.

Which kinds each row offers in the **Kind** dropdown:

| Row | Kinds |
|---|---|
| Module | **Default (open the interface note)**, **Run terminal command (desktop only)**, **Run Obsidian command**, **Open Obsidian URI** |
| Folder | **None**, **Run terminal command (desktop only)**, **Run Obsidian command**, **Open Obsidian URI** |
| API item | **Use source setting**, **None**, **Run terminal command (desktop only)**, **Run Obsidian command**, **Open Obsidian URI** |

### Set one

Right-click the row, choose **Click action…**, pick a **Kind**, enter or pick a value, and press **Save**. For example, to start an app from a module: right-click the module, choose **Click action…** (the Kind reads **Default (open the interface note)**), pick **Run Obsidian command**, press **Choose command…**, search for the command, choose it, and **Save**. Clicking the module now runs that command and its note does not open. For a Folder, the same steps with **Run terminal command (desktop only)** and the value `open -a Docker` make a click open Docker, and the Folder stays folded or unfolded as it was.

To clear one, pick **Default (open the interface note)** (module) or **None** (Folder) and Save. On an API item, **Clear click action** on its right-click menu removes the override (it appears only while one is set). An API item's **None** is different: it is an action that does nothing, and it stops the source's Click function and click setting from running for that row. See [Data sources](data-sources.md#item-override).

### What each kind needs

- **Run terminal command (desktop only)**: a command line, such as `open -a Docker`. It runs directly, without a shell, so pipes, redirects, `&&`, globbing, `~` and environment variables do not work, and a shell form such as `sh -c` is not supported. `{field}` placeholders work only in an API source's own static command (see [Data sources](data-sources.md#api)); in a module, Folder or item action a placeholder gives a notice when you click. Save is blocked on an empty value or unbalanced quotes.
- **Run Obsidian command**: chosen from a picker of the commands registered right now, by display name. Atlas stores the command's id. If that id is not registered when you click (a plugin is off, or the setting synced to a device without it), a notice says `Atlas: command not found: <id>` and the setting is kept.
- **Open Obsidian URI**: any URI that `new URL()` accepts and that carries a scheme (`obsidian://…`, `https://…`, `mailto:…`). It runs exactly as typed: Atlas adds nothing and rewrites nothing, not even a vault name. If the open call throws, a notice says `Atlas: couldn't open URI`. Obsidian does not report whether the target app actually opened, so a URI that nothing handles fails silently.

### When it runs

A plain click on the row, or **Enter** on the focused row, runs the action. Nothing else does: not cmd/ctrl-click, shift-click, drag or middle-click, and not a click on a module's icon, a status dot or the chevron. A modifier-click keeps its usual selection meaning. On a module with an action, an **alt-click** or **Enter** with a modifier held opens the interface note, as it did before the module had an action; it never runs the action.

A long press on a module does not run it either (it opens Module contents). Only a module has that guard: a long press on a Folder or an API item counts as a click and runs the action.

Only a module's icon is a control of its own (it opens Module contents). A Folder's icon and an API item's icon have no job of their own, so a click on either runs the action.

- A failure shows a notice and changes nothing. Success is silent.
- A second run of the same row within 1 second of the first is ignored, with no feedback. This holds across every Atlas panel you have open.
- On an API item, the same 1 second window also covers the source's own **Run terminal command in background** setting, so a click followed by **Enter** runs it once. It applies before the source's Click function is called, even if that function then returns nothing: a second click inside the second does not reach the source click action. **Open attachment** is not debounced.
- A **Folder** click runs the action only and does not fold. The chevron and **Space** still fold, and **Enter** on a Folder runs its action.
- A module with an action runs it instead of opening its note; the module's icon and a long press still open Module contents. A module with no action keeps opening its interface note on click and **Enter**. Either way the note stays reachable through right-click **Open** and middle-click.
- An API item runs the first thing that applies: its own override, then the source's Click function, then the source's click setting. See [Data sources](data-sources.md#click-function).

### On mobile

Terminal commands are desktop only. The terminal kind is hidden when you set a new action on mobile. A terminal action that synced from desktop is shown read-only, and clicking it shows `Atlas: terminal actions are desktop only`; the setting is kept. The command and URI kinds work.

## The inbox

The inbox lists every unit not placed in the current view. With **Auto-promote linked items** off (the default), items that only a link or embed promoted are left out; see [Settings](settings.md).

- **This view / Global** toggles between the view's own inbox and the global one (units placed in no view at all).
- **+** adds any file or sub-folder from the vault, found with a fuzzy-search box. That includes a linked item that **Auto-promote linked items** (or a hide in Module contents) keeps out of the inbox; items already in the inbox, placed in a view or dismissed are left out of the list. To get a dismissed linked item back, turn **Auto-promote linked items** on, choose **Show Dismissed** and **Unhide** it, then turn the switch off again: while the switch is off, **Show Dismissed** doesn't list items the switch keeps out. Added items carry an **added** tag; an added sub-folder is a module. Added items are kept until you remove them.
- **Dismiss** hides an inbox row. Dismissing in a single view hides it in that view; dismissing while the inbox is on **Global** hides it everywhere. A dismissed row stays dismissed even if something later links to it. Right-click the inbox header and choose **Show Dismissed** (or **Hide Dismissed**) to reveal dismissed rows inline, and **Unhide** on one to bring it back. Dismissing never affects manual promotions.
- Status dots can't be assigned to inbox rows. Place the unit in the view first.
- The count in the inbox header follows the filter box. With the Tephra switch off, or on mobile, it counts the items listed (dismissed ones aren't counted); with Tephra sources on, it counts the source rows left, and reads `0` when there are none.

### Tephra sources in the Inbox

With the Tephra switch on (desktop), the Inbox stays one section with one header (**This view / Global**, the count and **+**). Its root rows are your vault and every Tephra source, all sorted A to Z together, ignoring case. The vault's row carries the vault's own name, and its units are the ones above, unchanged. Every row starts folded; the count on a row is how many units sit under it.

- Click a source's row (or its chevron, or press Enter or Space on it) to unfold one layer of its units beneath it; click again to fold. Unfolded rows are indented one level. A folder under a source is a module row and does not unfold further; use Module contents for its inside.
- Which sources are unfolded is remembered across reloads (`expandedInboxSources` in `data.json`) and follows a rename. It is forgotten when you remove a source or return it to its parent folder, and for a source Tephra no longer lists once Tephra has answered. Nothing is forgotten while Tephra is off or unreachable.
- **Filter.** The filter box matches a source's name (the vault's row by the vault's name) as well as the units under it. A source whose name matches shows all its units; any other source shows only the units that match, and a source with none is left out (an empty or missing source still shows when its own name matches). Every source that shows is unfolded, and its count is the matching units that aren't dismissed. With **Show Dismissed** on, a matching dismissed unit shows inside its source with the **hidden** pill and isn't counted. Clicking a source's row while a filter is on folds or unfolds it for that filter only: nothing is saved, it stays through refreshes, and it is forgotten when you change the text or clear the filter (empty it, press Escape, or close the filter box), which puts every source back as you had left it.
- **Selecting.** Shift-click selects a range inside one source. A shift-click in another source starts a new selection of just that row. Folding a source drops its units from the selection; the other sources' stay. Source rows themselves can't be selected, dragged, placed in a view or dismissed.
- Dropping a unit from the view, or a Module contents item, anywhere on the Inbox, a source's row included, sends it back to the source it belongs to (or adds it) and never unfolds that source.
- A source's top-level folders are modules (long-press opens Module contents) and its top-level files are units, listed by Tephra, so `.git`, ignored folders and dotfiles never appear. Rows are the `Sources/<name>/…` files in your vault.
- A deeper file shows up with the **promoted** pill when a note outside its own top-level folder, in the same source, links to it. A link to a block promotes only that block. Links from your vault or from other sources do not promote anything yet.
- **+** in the header opens a menu of ways to add a source. It no longer offers **Add file…** while Tephra is on.
- Rows drag into any view, dismiss and unhide like vault rows. A view stores the `Sources/<name>/…` path.
- If Tephra reports a source's folder gone, its row turns grey with **(missing)**. Rows you placed in a view stay, greyed as missing, and come back when the folder does. If Tephra itself isn't running, the sources show greyed with **(Tephra offline)** and nothing is marked missing.
- Rows appear and go when Tephra's source list changes (at the next check, every 10 seconds or when Obsidian gets focus), without a reload.

With the switch off, or on mobile, none of this exists: no Tephra calls, one flat Inbox.

## Module contents

Click a module's icon (or choose **View module contents**) to see its internals, or press and hold anywhere on a module row for half a second. Moving the pointer more than 5 pixels, or releasing early, cancels the hold; a right-click never starts one. Internals aren't units until promoted. Right-click an item there for **Reveal in native explorer**, **Promote and place in view…** or **Promote to inbox**.

- **Hide / unhide**: right-click a row (a file or a folder) and choose **Hide**. The row, and everything under a hidden folder, leaves the list. Hidden rows keep their own state, so unhiding the folder brings them back. The **Show hidden** control at the top of the contents view brings hidden rows back, dimmed and in place, and their right-click offers **Unhide**; it then reads **Hide hidden**, and pressing it again makes them vanish again without closing the view. Show hidden is off by default and is remembered per module and per view. If every row of a module is hidden, the view says so and points at Show hidden. The hide choice is remembered per module. An item hidden from one module also shows as hidden when you reach it through an added sub-folder's own module, and unhiding it from either place unhides it everywhere. If the added sub-folder itself (or a folder above it) is hidden, its module opens with every row dimmed (none vanish) and a notice with an **Unhide** button. A hidden item that only a link promoted stays out of the inbox; items you promoted, added or placed yourself are not affected. Nothing on disk changes, and links to the item still resolve.
- **Drag out**: drag an item out of the modal and the modal fades so what's behind it can take the drop. Drop it on the Inbox to add it there (with the **added** pill), or on the view to promote and place it. Dropping anywhere else, or back inside the modal, cancels and changes nothing, and so does pressing **Escape** mid-drag: the modal returns to full opacity and stays open.

## Writing links: the `[[` suggester

Typing `[[` in a note opens Atlas's own link suggester in place of Obsidian's. It finds files, modules (inserting a link to the interface note, created on demand), and free blocks by their *content* rather than their ID filename, sorting an Atlas unit above a plain file only when its match is at least as good as the best file match. Choosing a free block inserts a link that Atlas displays as the block's text (in Live Preview and in reading view) and shows a hover preview for. Atlas shows at most 50 suggestions.

## Statuses, sorting and data sources

These each have their own page: [Statuses](statuses.md), [Sorting and reordering](sorting.md), [Data sources](data-sources.md).
