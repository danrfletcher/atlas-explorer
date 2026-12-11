---
title: MCP server
---

[Atlas Explorer](index.md) › MCP server

# MCP server

Atlas can run a small [MCP](https://modelcontextprotocol.io) (Model Context Protocol) server so an agent on the same machine can read your views and statuses and arrange them. It is **off by default** and **desktop only**: on mobile there is no listener, port or token at all.

## Turning it on

In **Settings → Atlas Explorer → Basic → MCP server**, switch on **Enable MCP server**.

- The server speaks HTTP with JSON-RPC 2.0 (including the standard `initialize` and `tools/list` handshake) and binds **only** `127.0.0.1`, never another address.
- **Port:** defaults to `27202`, editable per vault per device (so two vaults open on one machine can use different ports). Type a value from 1024 to 65535; it's committed on blur or Enter, and restarts the server straight away if it's enabled.
- **Token:** every request must present a bearer token. The settings panel shows the current token (copyable) and a **Regenerate** button; regenerating writes a new one immediately and the old one stops working at once.
- The on/off toggle syncs with your other settings, but the port and token are device-local and never sync.

## What it offers

Every write names a **view** explicitly (it never falls back to the open one) and is serialised. A node is addressed by its **id**, or by its vault path only when that path matches exactly one node in the view. An ambiguous path is refused, listing every match and its id.

| Tool | What it does |
|---|---|
| `atlas_status` | The vault's name and absolute path, the plugin's version and the list of enabled tools. Enough for an agent to confirm it reached the right vault. |
| `list_views` | Every view's id, name and inbox mode. |
| `list_nodes` | A view's node tree: id, type, label or ref, explicit and resolved status, and `hierarchies`: each node's [hierarchies](using-the-explorer.md#hierarchies) as `{ name, type, shown, children }`, in the popup's order. Defaults to the open view. |
| `list_status_sets` | Every status set's id, name, ordered statuses and default. |
| `get_node_status` | A node's own status, its resolved (inherited) status and its governing set. A `null` resolved status means nothing governs the node, which is a normal reply, not an error. |
| `set_node_status` | Writes a status by label (ignoring case) against the node's governing set. Goes through the same save path as clicking a status dot. |
| `add_node` | Places an existing vault unit (file, block or module) under a parent node (in one of its Meta hierarchies) or the view root. A path inside a module that isn't yet a unit is promoted automatically, the same as **Promote and place in view…**. |
| `move_node` | Reparents or reorders a node within one view. Refuses a drop onto itself or into its own descendant. |
| `remove_node` | Removes one node instance by the [removal rule](#removing-a-node), the same as **Remove from view** with no confirmation (including clearing a sourced node's device-local headers and path). |
| `create_folder` | Creates a Folder (an Atlas-only label) under a named parent or the view root. |
| `rename_folder` | Renames a Folder's label. Refused, pointing at the Obsidian CLI, if the target is a real file, block or module. |

## Hierarchies

An item can hold several [hierarchies](using-the-explorer.md#hierarchies), so the tools that touch a child list take an optional `hierarchy` parameter:

- `hierarchy` is a hierarchy's **name**, matched ignoring case. It is accepted by `list_nodes` (with `parentNodeId`), `add_node`, `move_node` and `create_folder`.
- It is **required when the item has two or more hierarchies** (a module with Disk and Meta has two). The call fails, and the error lists the names to choose from. With one hierarchy, or none, it can be left out (a module that has only Disk gets its Meta on the first placement, as a drop onto it does). A name that doesn't exist fails; it never makes a hierarchy.
- `list_nodes` returns each node's `hierarchies` (name, type, shown flag) with their children. A Disk or Folder hierarchy lists at most **500 rows per folder**. A folder that was cut carries `truncated: true` and `omitted`, the number of rows left out.
- **Reads of Disk are allowed.** Disk rows are mirrors of the folder: they can be listed and have their status read and set, but **writes into a Disk or a data-source hierarchy are refused** (a write names a Meta hierarchy instead), and a Disk or data-source row can't be moved.
- There are **no tools to create, rename or delete a hierarchy, or to set a depth**. Do those in the explorer.

### Removing a node

`remove_node` lifts the items of the hierarchy the node shows into its old slot when that is a Meta hierarchy. Items in its other Meta hierarchies go back to the inbox, rows of a data-source hierarchy are deleted, and nothing lifts when the shown hierarchy is a data source or Disk. It never asks for confirmation. The reply's `sentToInbox` lists what went to the inbox (each with its hierarchy, `ref` and label), next to `liftedChildIds` and `sourceRemoved`.

## What it never does

- It never creates, renames, moves, deletes or modifies a file or folder. Create or rename real files with the Obsidian CLI, never through these tools. `add_node` only accepts a path that already exists and resolves to (or can be promoted to) an actual unit, never one that would show as *(missing)*.
- It never performs the confirmable drag-onto-a-module-icon move.
- The arranging tools refuse an outside-the-vault data-source row as either a target or a parent, as the explorer's own drag and drop does.
