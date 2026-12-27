# Obsidian Issues (`obsidian-issues`)

Per-folder issue IDs with monotonic minting, cross-folder linking, hover previews, and an Issues sidebar view for Obsidian.

## Features

- **Per-Folder Trackers:** Configure tracked root folders in **Settings → Obsidian Issues**, each with its own prefix while sharing a single vault-wide monotonically increasing ID counter (auto-seeded from the highest existing `#ID` in the vault).
- **Compact Bracket Tags:** Any line (checkbox, bullet, heading, paragraph) with `[#1234]`, `[m#1234]`, `[bm#1234]`, or `[xfh#1234]` (case-insensitive flags before `#`: `x` = checked, `b`/`f` = Bug/Feature, `c`/`h`/`m`/`l` = priority) renders as a clean badge in **Live Preview** and **Reading View** without triggering Obsidian `#tags`.
- **Named Lists (`[$name]`):** Tag any heading with `[$todo]`, `[$home]`, etc. to render a list badge and expose a flat list of mixed issue definitions and card references (`- !#123`) directly underneath for MCP management.
- **Auto-Mint on Type:** Inside a tracked folder, typing `[b#`, `[f#`, `[m#`, `[bm#`, `[fh#`, etc. (any valid 1–2 letter type/priority combo + `#`, or `[#]`) immediately mints the next issue ID.
- **Local & Cross-Folder Links & Cards:**
  - Inside a tracked folder: `#1104` renders as a clickable link with a hover preview; `!#1104` embeds an inline issue card.
  - Anywhere in the vault: `Prefix#1104` (link) and `!Prefix#1104` (card) resolve across folders (case-insensitive).
- **Issues View:** Open via the checklist ribbon icon or **Open Issues view** command to browse, filter (`Open` / `Done` / `All`, priority, search), sort (`Newest #`, `Oldest #`, `Priority`, `By file`), and jump directly to issues.
- **Obsidian URI Handler:** Clicking `obsidian://issue?vault=<Vault>&prefix=<Prefix>&id=<ID>` opens Obsidian straight to that issue.
- **Per-Project MCP Server:** Run `mcp/server.ts` scoped to a single project folder so coding agents can list, read (with sub-bullets), create, and toggle issues only for that project, returning clickable `[Project#ID](obsidian://issue?...)` links.

## Per-Project MCP Setup

Add to your project's MCP config (e.g. `.gemini/mcp.json` or Antigravity project MCP settings), pointing `--vault` at your Obsidian vault and `--project` at the single tracked folder/prefix you want that workspace to access:

```json
{
  "mcpServers": {
    "obsidian-issues": {
      "command": "bun",
      "args": [
        "/path/to/obsidian-issues/mcp/server.ts",
        "--vault",
        "/path/to/MyVault",
        "--project",
        "App"
      ]
    }
  }
}
```

Tools exposed (strictly isolated to `--project`):
- `issues_list` — list/filter issues (`status`, `kind`, `priority`, `search`, `file`, `sort`, `limit`)
- `issues_get` — get full details + section body / indented sub-bullets for an issue
- `issues_create` — mint the next monotonic ID and append a new issue (list item or `heading` level 1–6, with optional `section` and `body`)
- `issues_update` — update an issue's `title`, `kind` (`B`/`F` or `""`), `priority` (`C`/`H`/`M`/`L` or `""`), `checked` state, and/or `body` (`""` to clear)
- `lists_list` / `lists_get` — discover existing `[$name]` lists and inspect their ordered items
- `lists_add` / `lists_remove` / `lists_reorder` — add an existing issue (`- !#123`) or mint a new issue into an existing list, remove items, or reorder them

## Build & Test

```bash
bun test
bun run build
```

Copy or symlink `main.js`, `manifest.json`, and `styles.css` into `<YourVault>/.obsidian/plugins/obsidian-issues/`.
