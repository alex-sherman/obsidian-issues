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
      trackers: [
        { folder: "App", prefix: "App", nextId: 1200 },
        { folder: "Private", prefix: "Private", nextId: 50 },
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
    expect(data.trackers[0].nextId).toBe(1201);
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
});
