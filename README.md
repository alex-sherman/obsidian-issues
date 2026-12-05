# Obsidian Issues (`obsidian-issues`)

Per-folder issue IDs with monotonic minting, cross-folder linking, and hover previews for Obsidian.

## Features

- **Per-Folder Trackers:** Configure tracked root folders in **Settings → Obsidian Issues**, each with its own prefix and monotonically increasing counter (auto-seeded from the highest existing `#ID` in that folder).
- **Formalized Issue Badges:** Task lines with `*(Med, #1104)*`, `(#1104)`, or `#1104` render as clean issue badges in both **Live Preview** and **Reading View**.
- **Local & Cross-Folder Links:**
  - Inside a tracked folder: `#1104` renders as a clickable link jumping directly to that task line.
  - Anywhere in the vault: `Prefix#1104` (e.g., `Xurb#1104`, case-insensitive) links across folders.
  - Hovering any link shows a preview popover with status, priority, title, and file location.
- **Monotonic Minting Commands:**
  - **Mint new issue ID** — increments the active folder's counter and inserts the new ID (smartly placed before ` — ` or at the end of a task line, or at the cursor).
  - **Mint new issue ID with priority...** — opens a quick priority picker before inserting.

## Build & Test (Bun, zero `node_modules`)

```bash
bun test
bun run build
```

Copy or symlink `main.js`, `manifest.json`, and `styles.css` into `<YourVault>/.obsidian/plugins/obsidian-issues/`.
