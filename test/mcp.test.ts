import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectIssueStore } from "../mcp/store";

const tempDirs: string[] = [];

function makeTempVault(): string {
  const root = mkdtempSync(join(tmpdir(), "oi-mcp-test-"));
  tempDirs.push(root);

  mkdirSync(join(root, ".obsidian", "plugins", "obsidian-issues"), { recursive: true });
  mkdirSync(join(root, "App"), { recursive: true });
  mkdirSync(join(root, "Private"), { recursive: true });

  writeFileSync(
    join(root, ".obsidian", "plugins", "obsidian-issues", "data.json"),
    JSON.stringify({
      nextId: 1200,
      trackers: [
        { folder: "App", prefix: "App" },
        { folder: "Private", prefix: "Private" },
      ],
    }),
    "utf8"
  );

  writeFileSync(
    join(root, "App", "Backlog.md"),
    [
      "## UI",
      "- [ ] Keyboard shortcuts [l#1104]",
      "  - [ ] Search modal",
      "  - [ ] Quick close",
      "- [x] Dark mode [m#1150]",
      "",
      "## Backend",
      "- [ ] Fix timeout [h#1180]",
    ].join("\n"),
    "utf8"
  );

  writeFileSync(
    join(root, "Private", "Secret.md"),
    "- [ ] Secret personal note [c#42]\n",
    "utf8"
  );

  return root;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("ProjectIssueStore (MCP)", () => {
  test("strictly isolates to the configured project and formats obsidian://issue links", () => {
    const vault = makeTempVault();
    const store = new ProjectIssueStore({ vaultPath: vault, project: "App", vaultName: "MyVault" });

    const list = store.listIssues({ status: "all" });
    expect(list.project).toBe("App");
    expect(list.total).toBe(3);
    expect(list.issues.map((i) => i.ref)).toEqual(["App#1180", "App#1150", "App#1104"]);

    // Never leaks Private folder issues and rejects other project prefixes
    expect(list.issues.some((i) => i.id === 42)).toBe(false);
    expect(() => store.getIssue("Private#42")).toThrow(/another project/i);

    // Generates clickable URI with vault + project prefix
    const shortcuts = store.getIssue("App#1104");
    expect(shortcuts.uri).toBe("obsidian://issue?vault=MyVault&prefix=App&id=1104");
    expect(shortcuts.link).toBe("[App#1104](obsidian://issue?vault=MyVault&prefix=App&id=1104)");
    expect(shortcuts.details).toEqual(["  - [ ] Search modal", "  - [ ] Quick close"]);
  });

  test("creates issues monotonically, respects section, updates data.json, and blocks path traversal", () => {
    const vault = makeTempVault();
    const store = new ProjectIssueStore({ vaultPath: vault, project: "App", vaultName: "MyVault" });

    expect(() => store.createIssue({ file: "../Private/Secret.md", title: "Escape" })).toThrow(
      /outside project/i
    );

    const created = store.createIssue({
      file: "Backlog.md",
      title: "Add retry queue",
      kind: "f",
      priority: "h",
      section: "Backend",
    });

    expect(created.id).toBe(1200);
    expect(created.ref).toBe("App#1200");
    expect(created.kind).toBe("F");
    expect(created.priority).toBe("H");
    expect(created.link).toBe("[App#1200](obsidian://issue?vault=MyVault&prefix=App&id=1200)");

    const md = readFileSync(join(vault, "App", "Backlog.md"), "utf8");
    expect(md).toContain("- [ ] Add retry queue [fh#1200]");

    const data = JSON.parse(
      readFileSync(join(vault, ".obsidian", "plugins", "obsidian-issues", "data.json"), "utf8")
    );
    expect(data.nextId).toBe(1201);

    // Another project shares the same global nextId counter
    const privateStore = new ProjectIssueStore({ vaultPath: vault, project: "Private", vaultName: "MyVault" });
    const privCreated = privateStore.createIssue({ file: "Secret.md", title: "Follow up" });
    expect(privCreated.id).toBe(1201);
    const dataAfter = JSON.parse(
      readFileSync(join(vault, ".obsidian", "plugins", "obsidian-issues", "data.json"), "utf8")
    );
    expect(dataAfter.nextId).toBe(1202);
  });

  test("updates kind, priority, title, and checkbox state in place", () => {
    const vault = makeTempVault();
    const store = new ProjectIssueStore({ vaultPath: vault, project: "App", vaultName: "MyVault" });

    // Edit kind + priority + checked
    const promoted = store.updateIssue(1104, { kind: "b", priority: "C", checked: true });
    expect(promoted.kind).toBe("B");
    expect(promoted.priority).toBe("C");
    expect(promoted.checked).toBe(true);
    expect(readFileSync(join(vault, "App", "Backlog.md"), "utf8")).toContain(
      "- [x] Keyboard shortcuts [bc#1104]"
    );

    // Filter by kind
    expect(store.listIssues({ status: "all", kind: "B" }).issues.map((i) => i.id)).toEqual([1104]);

    // Edit title + clear kind & priority + reopen
    const renamed = store.updateIssue("App#1104", {
      title: "Custom keybindings",
      kind: "",
      priority: "",
      checked: false,
    });
    expect(renamed.title).toBe("Custom keybindings");
    expect(renamed.kind).toBeUndefined();
    expect(renamed.priority).toBeUndefined();
    expect(renamed.checked).toBe(false);
    expect(readFileSync(join(vault, "App", "Backlog.md"), "utf8")).toContain(
      "- [ ] Custom keybindings [#1104]"
    );
  });

  test("creates and updates body for both heading and list issues", () => {
    const vault = makeTempVault();
    const store = new ProjectIssueStore({ vaultPath: vault, project: "App", vaultName: "MyVault" });

    // Create a heading issue with body
    const headingIssue = store.createIssue({
      file: "Backlog.md",
      title: "Offline sync",
      kind: "F",
      priority: "M",
      heading: 2,
      body: "Queue writes locally.\n- [ ] Retry on reconnect",
    });
    expect(headingIssue.id).toBe(1200);
    expect(store.getIssue(1200).details).toEqual(["Queue writes locally.", "- [ ] Retry on reconnect"]);

    // Add another heading after it to verify section boundary & blank line preservation
    const nextHeading = store.createIssue({
      file: "Backlog.md",
      title: "Telemetry",
      heading: 2,
      body: "Basic metrics.",
    });
    expect(nextHeading.id).toBe(1201);

    // Replace heading issue body (including a sub-heading)
    store.updateIssue(1200, {
      body: "Updated summary.\n### Edge cases\n- [ ] Conflict resolution",
    });
    expect(store.getIssue(1200).details).toEqual([
      "Updated summary.",
      "### Edge cases",
      "- [ ] Conflict resolution",
    ]);
    // Neighboring heading untouched
    expect(store.getIssue(1201).details).toEqual(["Basic metrics."]);

    // Clear heading issue body
    store.updateIssue(1200, { body: "" });
    expect(store.getIssue(1200).details).toEqual([]);
    expect(store.getIssue(1201).details).toEqual(["Basic metrics."]);

    // Update list issue body with unindented lines (auto-indented preserving relative nesting)
    store.updateIssue(1104, { body: "- [ ] Command palette\n  - [ ] Fuzzy match" });
    expect(store.getIssue(1104).details).toEqual([
      "  - [ ] Command palette",
      "    - [ ] Fuzzy match",
    ]);

    // Clear list issue body
    store.updateIssue(1104, { body: "" });
    expect(store.getIssue(1104).details).toEqual([]);
  });

  test("records createdAt, updatedAt, completedAt in .issues.json and sorts by completed-desc", () => {
    const vault = makeTempVault();
    const store = new ProjectIssueStore({ vaultPath: vault, project: "App", vaultName: "MyVault" });

    // Create records createdAt
    const created = store.createIssue({ file: "Backlog.md", title: "Track dates", priority: "M" });
    expect(created.createdAt).toBeDefined();
    expect(created.updatedAt).toBeUndefined();
    expect(created.completedAt).toBeUndefined();

    // Updating body sets updatedAt without touching completedAt
    const edited = store.updateIssue(created.id, { body: "Added details" });
    expect(edited.createdAt).toBe(created.createdAt);
    expect(edited.updatedAt).toBeDefined();
    expect(edited.completedAt).toBeUndefined();

    // Completing sets completedAt and updatedAt
    const done = store.updateIssue(created.id, { checked: true });
    expect(done.completedAt).toBeDefined();
    expect(done.updatedAt).toBeDefined();

    // Seed an older completedAt on another issue to verify completed-desc ordering
    const metaPath = join(vault, "App", ".issues.json");
    const meta = JSON.parse(readFileSync(metaPath, "utf8")) as Record<string, Record<string, string>>;
    meta["1150"] = { completedAt: "2025-01-01T00:00:00.000Z" };
    meta["1180"] = { completedAt: "2099-01-01T00:00:00.000Z" };
    writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");

    const sorted = store.listIssues({ status: "all", sort: "completed-desc" }).issues;
    expect(sorted.map((i) => i.id)).toEqual([1180, created.id, 1150, 1104]);

    // Reopening clears completedAt while keeping createdAt and updatedAt
    const reopened = store.updateIssue(created.id, { checked: false });
    expect(reopened.createdAt).toBe(created.createdAt);
    expect(reopened.updatedAt).toBeDefined();
    expect(reopened.completedAt).toBeUndefined();
  });

  test("discovers named [$list] headings and supports add (ref + mint), remove, and reorder", () => {
    const vault = makeTempVault();
    writeFileSync(
      join(vault, "App", "Board.md"),
      [
        "## Up Next [$todo]",
        "",
        "## Home [$home]",
        "- !#1104",
        "- [ ] Clean desk [l#1190]",
        "  - wipe monitor",
        "",
        "Some prose below.",
      ].join("\n") + "\n",
      "utf8"
    );

    const store = new ProjectIssueStore({ vaultPath: vault, project: "App", vaultName: "MyVault" });

    // Discover lists
    const allLists = store.listLists();
    expect(allLists.total).toBe(2);
    expect(allLists.lists.map((l) => [l.name, l.itemCount])).toEqual([
      ["todo", 0],
      ["home", 2],
    ]);

    // Never creates missing lists
    expect(() => store.addToList("missing", { id: 1104 })).toThrow(/not found/i);

    // Adding to an empty list creates the flat list directly under the heading
    const addedRef = store.addToList("$todo", { id: 1180 });
    expect(addedRef.itemCount).toBe(1);
    expect(addedRef.added.type).toBe("reference");
    expect(addedRef.added.raw).toBe("- !#1180");
    expect(addedRef.added.issue?.title).toBe("Fix timeout");

    // Minting a new issue directly into the list
    const minted = store.addToList("todo", {
      title: "Add dark theme toggle",
      kind: "F",
      priority: "H",
      position: 0,
    });
    expect(minted.itemCount).toBe(2);
    expect(minted.added.type).toBe("definition");
    expect(minted.added.id).toBe(1200);
    expect(minted.added.raw).toBe("- [ ] Add dark theme toggle [fh#1200]");
    expect(minted.items.map((i) => i.id)).toEqual([1200, 1180]);

    // Reject duplicate existing ref
    expect(() => store.addToList("todo", { id: "#1180" })).toThrow(/already in list/i);

    // Reorder preserves sub-bullets on inline definitions and puts unmentioned items last
    const reordered = store.reorderList("home", [1190]);
    expect(reordered.items.map((i) => i.id)).toEqual([1190, 1104]);
    const boardAfterReorder = readFileSync(join(vault, "App", "Board.md"), "utf8");
    expect(boardAfterReorder).toContain(
      "## Home [$home]\n- [ ] Clean desk [l#1190]\n  - wipe monitor\n- !#1104\n\nSome prose below."
    );

    // Remove both an inline definition (with its sub-bullet) and a ref
    const afterRemoveDef = store.removeFromList("home", "App#1190");
    expect(afterRemoveDef.items.map((i) => i.id)).toEqual([1104]);
    expect(readFileSync(join(vault, "App", "Board.md"), "utf8")).not.toContain("wipe monitor");

    const afterRemoveRef = store.removeFromList("home", 1104);
    expect(afterRemoveRef.itemCount).toBe(0);
  });

  test("root tracker MCP excludes nested tracker folders for issues, lists, and create", () => {
    const vault = makeTempVault();
    writeFileSync(
      join(vault, ".obsidian", "plugins", "obsidian-issues", "data.json"),
      JSON.stringify({
        nextId: 1200,
        trackers: [
          { folder: "", prefix: "Root" },
          { folder: "App", prefix: "App" },
          { folder: "Private", prefix: "Private" },
        ],
      }),
      "utf8"
    );
    writeFileSync(
      join(vault, "Inbox.md"),
      "## Top [$rootlist]\n- [ ] Root task [m#1]\n",
      "utf8"
    );
    writeFileSync(
      join(vault, "App", "Board.md"),
      "## App List [$applist]\n- [ ] App task [h#1199]\n",
      "utf8"
    );

    const rootStore = new ProjectIssueStore({ vaultPath: vault, project: "Root", vaultName: "MyVault" });

    // Only sees root issues and root lists, never App/ or Private/
    expect(rootStore.listIssues({ status: "all" }).issues.map((i) => i.ref)).toEqual(["Root#1"]);
    expect(rootStore.listLists().lists.map((l) => l.name)).toEqual(["rootlist"]);

    // Rejects creating issues directly inside a nested tracker folder
    expect(() => rootStore.createIssue({ file: "App/Backlog.md", title: "Sneak in" })).toThrow(
      /nested project/i
    );

    // Nested tracker still sees its own issues normally
    const appStore = new ProjectIssueStore({ vaultPath: vault, project: "App", vaultName: "MyVault" });
    expect(appStore.listIssues({ status: "all" }).issues.map((i) => i.id)).toContain(1199);
    expect(appStore.listIssues({ status: "all" }).issues.some((i) => i.id === 1)).toBe(false);
  });
});
