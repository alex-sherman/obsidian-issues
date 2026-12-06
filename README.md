# Obsidian Issues (`obsidian-issues`)

Per-folder issue IDs with monotonic minting, cross-folder linking, hover previews, and an Issues sidebar view for Obsidian.

## Features

- **Per-Folder Trackers:** Configure tracked root folders in **Settings → Obsidian Issues**, each with its own prefix and monotonically increasing counter (auto-seeded from the highest existing `#ID` in that folder).
- **Compact Bracket Tags:** Task items, bullet items, and headings with `[#1234]` or `[#1234m]` (case-insensitive priority: `C`, `H`, `M`, `L`) render as clean badges in **Live Preview** and **Reading View**.
- **Auto-Mint on Type:** Inside a tracked folder, typing `[#c`, `[#h`, `[#m`, `[#l`, or `[#]` immediately mints the next issue ID (`[#1575m]` / `[#1575]`).
- **Local & Cross-Folder Links & Cards:**
  - Inside a tracked folder: `#1104` renders as a clickable link with a hover preview; `!#1104` embeds an inline issue card.
  - Anywhere in the vault: `Prefix#1104` (link) and `!Prefix#1104` (card) resolve across folders (case-insensitive).
- **Issues View:** Open via the checklist ribbon icon or **Open Issues view** command to browse, filter (`Open` / `Done` / `All`, priority, search), sort (`Newest #`, `Oldest #`, `Priority`, `By file`), and jump directly to issues.

## Build & Test

```bash
bun test
bun run build
```

Copy or symlink `main.js`, `manifest.json`, and `styles.css` into `<YourVault>/.obsidian/plugins/obsidian-issues/`.
