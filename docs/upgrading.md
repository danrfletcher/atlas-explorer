---
title: Upgrading
---

[Atlas Explorer](index.md) › Upgrading

# Upgrading

## Release notes

> **Hierarchies per item.** Every item can now hold several named hierarchies (Meta, Disk, API, Folder, Markdown Table, CSV) and switch between them from a popup on its chevron. Items that held a data source plus hand-placed children now show their hand-placed items as a **Meta** hierarchy, and their source rows moved to their own hierarchy, one pick away in the popup. Atlas keeps a backup of your old `data.json`. Hidden items in Module contents now vanish; **Show hidden** brings them back.

The same text is the line in the GitHub release.

## What changes the first time you open a vault

Atlas rewrites how each item stores its children the first time it loads your data. Nothing on disk changes, no note is edited, and no row is lost.

- **A backup first.** Before anything is rewritten, Atlas copies your `data.json` to `data.pre-hierarchies.json` in the plugin folder. An existing backup is never overwritten, so a later load can't replace the original. If the backup can't be written, Atlas does not upgrade, shows a notice and leaves your data unchanged.
- **An item that held a data source and hand-placed children.** The hand-placed children become a hierarchy named **Meta**, and the item **shows Meta**, so the row looks as you left it. The source rows moved to their own hierarchy, named after its type (**Folder**, **API**, **Markdown Table** or **CSV**), with the same settings, statuses and notes. Right-click the item's chevron and pick it to see them. Rows in a source can no longer be dragged out of it and nothing can be dropped into it; place your own items in Meta.
- **An item with only a source, or only hand-placed children** gets only that hierarchy, shown, as before.
- **A module with no hand-placed items** shows no hierarchy, exactly as before. Its **Disk** is one pick away in the popup, and a drop onto the module creates its Meta.
- **A source row you had moved elsewhere in the view.** A row that a Folder source filled in and you dragged out to another place becomes a plain **Meta** row where it stands, keeping its status, note and children. Atlas no longer ties a row that has left its source to that source.
- **A row with no children** stores nothing new.

## Other changes you will notice

- **Hide is real.** A file or folder you hid in Module contents now leaves the list instead of staying dimmed. Use **Show hidden** at the top of Module contents (or on the Disk entry of the popup) to bring hidden rows back, dimmed, with **Unhide** on their right-click. The eye button is gone: right-click a row and choose **Hide**.
- **The row menu is smaller.** **Data source…**, **Refresh now** and **Remove data source** left it. Make a data source with **+** in the hierarchy popup, change it with **Edit...**, and refresh or delete it from its entry's right-click. Deleting a data-source hierarchy deletes its rows (after a confirmation that counts them); there is no Detach.
- **Folder hierarchies can list deeper.** A Folder source no longer stops at one level: **Off**, **One level** and **All levels** are set per folder from the chevron. One level is still the default. See [Depth](using-the-explorer.md#depth).
- **Removing an item** lifts the shown Meta hierarchy's items, sends the other Meta hierarchies' items to the inbox and deletes data-source rows; see [Removing an item that has hierarchies](using-the-explorer.md#removing-an-item-that-has-hierarchies).

To go back, close Obsidian, restore `data.pre-hierarchies.json` over `data.json`, and install the earlier version. Anything you changed after the upgrade is not in the backup.
