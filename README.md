# Obsidian Issues (`obsidian-issues`)

Per-folder issue IDs with monotonic minting, cross-folder linking, hover previews, and an Issues sidebar view for Obsidian.

## Features

- **Per-Folder Trackers:** Configure tracked root folders in **Settings → Obsidian Issues**, each with its own prefix and monotonically increasing counter (auto-seeded from the highest existing `#ID` in that folder).
- **Compact Bracket Tags:** Task items, bullet items, and headings with `[#1234]` or `[#1234m]` (case-insensitive priority initial: `h` = High, `m` = Med, `l` = Low, matching your configured priorities) render as clean badges in **Live Preview** and **Reading View**.
- **Auto-Mint on Type:** Inside a tracked folder, typing `[#m`, `[#h`, `[#l`, or `[#]` immediately mints the next issue ID (`[#1575m]` / `[#1575]`). Commands for **Mint new issue ID** and **Mint new issue ID with priority...** are also available.
- **Local & Cross-Folder Links:**
  - Inside a tracked folder: `#1104` renders as a clickable link jumping directly to that line.
  - Anywhere in the vault: `Prefix#1104` (e.g., `Xurb#1104`, case-insensitive) links across folders.
  - Hovering any link shows a preview popover with status, priority, title, and file location.
- **Issues View:** Open via the checklist ribbon icon or **Open Issues view** command to browse, filter (`Open` / `Done` / `All`, priority, search), sort (`Newest #`, `Oldest #`, `Priority`, `By file`), jump to issues, and toggle checkboxes with undo/redo (`Ctrl+Z` / `Ctrl+Shift+Z`).

## Build & Test

```bash
bun test
bun run build
```

Copy or symlink `main.js`, `manifest.json`, and `styles.css` into `<YourVault>/.obsidian/plugins/obsidian-issues/`.
