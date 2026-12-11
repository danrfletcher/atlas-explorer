---
title: Concepts
---

[Atlas Explorer](index.md) › Concepts

# Concepts

## Three kinds of unit

A **unit** is anything that (a) has an address you can link to, and (b) means the same thing when taken out of its surroundings.

| Kind | Example | Address |
|---|---|---|
| **Block** | one paragraph, one bullet, one heading | `[[file#^id]]`, `[[file#Heading]]`, or a pool file (below) |
| **File** | a note, a document | `[[name]]` |
| **Module** (a real folder) | a system: an agent, a codebase, a course | its interface note (below) |

## Capture at the largest self-contained level; promote on link

You capture a thing at the largest level where it's self-contained. A chat transcript is a file. An agent system is a folder. Anything *inside* a unit is internals, and internals are not units, until something outside links to them. At that point they are **promoted** into a unit in their own right. This applies at every level with no special cases: a module is a unit at capture; a file inside it stays internals until something outside the module links to it; a block inside that file stays internals until something links to *it*.

So `Bets/steps/step-3.md` isn't a unit today. The day something outside `Bets/` links to it, it is. A link from inside the same module never promotes anything, and neither do self-links, links from excluded folders, unresolved links, or links inside code fences.

You can also promote by hand: **Promote and place in view…** in a module's contents (see [Module contents](using-the-explorer.md#module-contents)), or the **+** button on the inbox. Manual promotions are permanent; nothing removes them. A promoted item reaches the inbox only if **Auto-promote linked items** is on in [Settings](settings.md), which is off by default; with it off the inbox holds just your manual promotions and **+** additions, and anything you placed in a view stays placed. To stop a folder's files being promoted by links at all while it is on, list it under **Never auto-promote from these folders**.

## Free blocks

A thought too small to deserve a filename still needs to exist. These are **free blocks**: markdown files in a **pool folder** (default `_pool/`, configurable) whose filenames are auto-generated IDs (`YYYYMMDDHHmmss-xxxx.md`) that you never type or see. The explorer shows a free block by its `title` frontmatter if it has one, otherwise by its first line; an empty block shows *(empty block)*. Under the hood it's a file; to you it's a block. A free block that grows into a full document just keeps growing.

If you rename a free block to a real name, it **graduates**: it moves out of the pool to the vault root under that name. If that name is already taken, a name dialog asks for another, and cancelling restores the original name.

## Modules and interface notes

Every folder is a unit: a **module** whose **interface** is a note saying what the folder is and what it's responsible for, with everything else inside as internals. (The code still calls this a "folder-unit"; the UI says "Module".)

- The interface note is `<Folder>/<Folder>.md` by default. In [Settings](settings.md) you can also accept `index.md` / `README.md`. A module without an interface note is still a unit: an inbox row's menu offers **Create interface note**, and picking the module from the `[[` suggester creates one.
- Clicking a module's name opens its interface note, unless you give the module a [Click action](using-the-explorer.md#click-actions). Clicking its icon, or pressing and holding the row, opens **Module contents**, a view of its internals.
- A module's properties are its interface note's properties.
- Only folders directly in the vault root are modules at capture. A nested folder appears only if it is promoted, or added with the inbox's **+** (an added sub-folder is a module too).

## Views and the inbox

- A **view** is the whole arrangement of units. There can be many; the same unit can sit in many at once; no view is "the real one". View names are unique (ignoring case), and deleting the last view recreates *Default*.
- The explorer shows a view as its arranged tree, under the **View** header. Its branches are **Folders**: labels that exist only in Atlas, not folders on disk (not to be confused with **modules**, which are real folders).
- A view's **inbox** is every unit not placed in that view. Switch the inbox between **This view** and **Global**: the global inbox is every unit placed in no view at all.
- Placing or removing a unit in the view never touches disk.
- Any block, file or module can be the organizational parent of any other view item, the same way a Folder can: drag one onto another's row to nest it. A parent gets a chevron and folds like a Folder. Duplicates are allowed: the same unit can sit in a view more than once, and **Remove from view** removes only the one you chose.
- Removing or deleting a unit or Folder lifts the children of the hierarchy it shows up one level. The exact rule, for items with several hierarchies, is under [Removing and deleting](#removing-and-deleting).

## Hierarchies

A **hierarchy** is one named child list of an item; a [view](#views-and-the-inbox) is the whole arrangement. An item can hold several hierarchies and its row shows one at a time. You switch, make, rename, edit and delete them from the popup on the item's chevron (see [Hierarchies in Using the explorer](using-the-explorer.md#hierarchies)).

There are six types:

| Type | What it holds |
|---|---|
| **Meta** | Items you place by hand. The only type that takes drops. |
| **Disk** | A module's own folder on disk, locked. Modules only. |
| **API**, **Folder**, **Markdown Table**, **CSV** | Rows read from a [data source](data-sources.md). |

- **Meta is created on first placement.** An item has no Meta hierarchy until something is placed under it, and then it gets one named **Meta**. A module with nothing placed under it shows no hierarchy and looks as it always did, while **Disk** stays one pick away.
- **Placed** means placed in any Meta or source hierarchy of any row in the view. Switching hierarchies never changes the inbox. **Disk rows are mirrors that are never placed**: a Disk row and a Meta row of the same file are independent items, and a file that is only listed under Disk still shows in the inbox until you place it.
- **Names** are unique on an item, ignoring case, and **Disk** is reserved on a module. A refused name shows the name dialog's message.
- **Statuses stay on the item**, not on the hierarchy. A hierarchy has a name, a type, its settings and, on a folder-listing one, a depth, and nothing else.
- Only a Meta hierarchy takes hand-placed items. A drop onto a row that shows a data source or Disk is refused; a drop onto a row with no hierarchy creates its Meta.
- Arranging, switching and Disk never touch disk, and Atlas never edits a note.

### Removing and deleting

**Remove from view**, **Delete folder** and the Delete key on an item with hierarchies:

- The hierarchy the item **shows**, when it is Meta, lifts its items one level into the item's old slot, in order.
- Items in its **other** Meta hierarchies go back to the inbox.
- Rows of a data-source hierarchy are **deleted** with it, with their statuses and notes. Items you had placed under those rows go to the inbox.
- **Nothing lifts** when the shown hierarchy is a data source or Disk. Disk rows are simply dropped.

A confirmation appears only when something beyond a plain removal would happen: source rows deleted, or Meta items sent to the inbox. It lists what is affected with counts, and says nothing on disk changes. Deleting a single hierarchy from the popup follows the same idea: a Meta hierarchy's items go to the inbox (Atlas asks when it isn't empty), and a data-source hierarchy deletes its rows after a counted confirmation. There is no Detach.

## Missing and renamed things

When a file or folder is renamed or moved in Obsidian, Atlas rewrites every reference to it (in every view, in manual promotions, in fold state and in dismissed or added state). The row keeps its identity and position. A placed file or folder also stays a normal row for as long as it exists in the vault, even if the move leaves it no longer an Atlas unit (for example a note moved into a module folder that nothing links to); it never turns *(missing)* just because it moved. When something is deleted, rows are never removed for you: they stay as a greyed **(missing)** row with a remove button.

## When Atlas touches your files

Arranging never touches disk. These are the only actions that write to the vault, and each one is something you asked for:

| Action | What it writes |
|---|---|
| Add block, Add file, Add module (toolbar) | Creates a new free block, note or folder. |
| Add under… (right-click a view row) | Creates a new block, file, module or Folder and nests it under that row. Never moves an existing file. |
| Replace with… (right-click a Folder) | Creates a new block, file or module and swaps it in for the Folder, in the same spot. |
| Create Module (right-click a root-level note) | Makes a folder with the note's name and moves the note in as its interface note. Rolls back if the move fails. |
| Drop a file or block onto a module's **icon** | Moves it into that module. Always one item at a time, and confirms first (you can turn the confirmation off, which skips the prompt, not the move). |
| Rename a free block | Moves it out of the pool to the vault root (graduation). |
| Create interface note | Creates the module's `<Folder>/<Folder>.md`. |

**One naming rule applies to all of these:** a name is taken if the vault root already has a note `X.md` or a folder `X` (full path, ignoring case). A shared name dialog checks as you type, and shows red when invalid and green when valid.

Data sources only ever read; they never write back to an API, a file or a folder. Atlas never edits the content of your notes.
