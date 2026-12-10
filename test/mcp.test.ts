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
  mkdirSync(join(root, "Xurb"), { recursive: true });
  mkdirSync(join(root, "Private"), { recursive: true });

  writeFileSync(
    join(root, ".obsidian", "plugins", "obsidian-issues", "data.json"),
    JSON.stringify({
      trackers: [
        { folder: "Xurb", prefix: "Xurb", nextId: 1200 },
        { folder: "Private", prefix: "Private", nextId: 50 },
      ],
    }),
    "utf8"
  );

  writeFileSync(
    join(root, "Xurb", "Character.md"),
    [
      "## Statuses",
      "- [ ] Emotes [l#1104]",
      "  - [ ] Come here",
      "  - [ ] Wave",
      "- [x] Prone [m#1150]",
      "",
      "## Combat",
      "- [ ] Fix recoil [h#1180]",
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
    const store = new ProjectIssueStore({ vaultPath: vault, project: "Xurb", vaultName: "Sherman" });

    const list = store.listIssues({ status: "all" });
    expect(list.project).toBe("Xurb");
    expect(list.total).toBe(3);
    expect(list.issues.map((i) => i.ref)).toEqual(["Xurb#1180", "Xurb#1150", "Xurb#1104"]);

    // Never leaks Private folder issues and rejects other project prefixes
    expect(list.issues.some((i) => i.id === 42)).toBe(false);
    expect(() => store.getIssue("Private#42")).toThrow(/another project/i);

    // Generates clickable URI with vault + project prefix
    const emotes = store.getIssue("Xurb#1104");
    expect(emotes.uri).toBe("obsidian://issue?vault=Sherman&prefix=Xurb&id=1104");
    expect(emotes.link).toBe("[Xurb#1104](obsidian://issue?vault=Sherman&prefix=Xurb&id=1104)");
    expect(emotes.details).toEqual(["  - [ ] Come here", "  - [ ] Wave"]);
  });

  test("creates issues monotonically, respects section, updates data.json, and blocks path traversal", () => {
    const vault = makeTempVault();
    const store = new ProjectIssueStore({ vaultPath: vault, project: "Xurb", vaultName: "Sherman" });

    expect(() => store.createIssue({ file: "../Private/Secret.md", title: "Escape" })).toThrow(
      /outside project/i
    );

    const created = store.createIssue({
      file: "Character.md",
      title: "Add reload cancel",
      kind: "f",
      priority: "h",
      section: "Combat",
    });

    expect(created.id).toBe(1200);
    expect(created.ref).toBe("Xurb#1200");
    expect(created.kind).toBe("F");
    expect(created.priority).toBe("H");
    expect(created.link).toBe("[Xurb#1200](obsidian://issue?vault=Sherman&prefix=Xurb&id=1200)");

    const md = readFileSync(join(vault, "Xurb", "Character.md"), "utf8");
    expect(md).toContain("- [ ] Add reload cancel [fh#1200]");

    const data = JSON.parse(
      readFileSync(join(vault, ".obsidian", "plugins", "obsidian-issues", "data.json"), "utf8")
    );
    expect(data.trackers[0].nextId).toBe(1201);
  });

  test("updates kind, priority, title, and checkbox state in place", () => {
    const vault = makeTempVault();
    const store = new ProjectIssueStore({ vaultPath: vault, project: "Xurb", vaultName: "Sherman" });

    // Edit kind + priority + checked
    const promoted = store.updateIssue(1104, { kind: "b", priority: "C", checked: true });
    expect(promoted.kind).toBe("B");
    expect(promoted.priority).toBe("C");
    expect(promoted.checked).toBe(true);
    expect(readFileSync(join(vault, "Xurb", "Character.md"), "utf8")).toContain(
      "- [x] Emotes [bc#1104]"
    );

    // Filter by kind
    expect(store.listIssues({ status: "all", kind: "B" }).issues.map((i) => i.id)).toEqual([1104]);

    // Edit title + clear kind & priority + reopen
    const renamed = store.updateIssue("Xurb#1104", {
      title: "Player emotes",
      kind: "",
      priority: "",
      checked: false,
    });
    expect(renamed.title).toBe("Player emotes");
    expect(renamed.kind).toBeUndefined();
    expect(renamed.priority).toBeUndefined();
    expect(renamed.checked).toBe(false);
    expect(readFileSync(join(vault, "Xurb", "Character.md"), "utf8")).toContain(
      "- [ ] Player emotes [#1104]"
    );
  });
});
