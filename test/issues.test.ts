import { describe, expect, test } from "bun:test";
import {
  filterAndSortIssues,
  getCheckboxCharIndex,
  setCheckboxOnLine,
  toggleCheckboxOnLine,
} from "../src/filter";
import { IssueIndex } from "../src/index";
import {
  computeMintInsertion,
  defaultPrefixForFolder,
  findIssueReferences,
  findTrackerByPrefix,
  findTrackerForFile,
  formatMintedTag,
  parseTaskDefinition,
} from "../src/parser";
import type { TrackerConfig } from "../src/types";

describe("parseTaskDefinition", () => {
  test("parses imported italic priority + ID tags", () => {
    const def = parseTaskDefinition(
      "- [ ] **Not clear you can remove attachments from item details** *(Med, #1104)*"
    );
    expect(def).not.toBeNull();
    expect(def!.id).toBe(1104);
    expect(def!.priority).toBe("Med");
    expect(def!.checked).toBe(false);
    expect(def!.isExplicitTag).toBe(true);
    expect(def!.title).toBe("Not clear you can remove attachments from item details");
  });

  test("parses task with em-dash description after tag", () => {
    const def = parseTaskDefinition(
      "- [x] **Prone** *(Med, #1150)* — allow players to lay down and crawl"
    );
    expect(def).not.toBeNull();
    expect(def!.id).toBe(1150);
    expect(def!.priority).toBe("Med");
    expect(def!.checked).toBe(true);
    expect(def!.title).toBe("Prone — allow players to lay down and crawl");
  });

  test("parses parenthesized ID without priority", () => {
    const def = parseTaskDefinition("- [ ] Add rain sound *(#1575)*");
    expect(def).not.toBeNull();
    expect(def!.id).toBe(1575);
    expect(def!.priority).toBeUndefined();
    expect(def!.isExplicitTag).toBe(true);
  });

  test("falls back to bare #ID on task line", () => {
    const def = parseTaskDefinition("- [ ] Quick fix #42");
    expect(def).not.toBeNull();
    expect(def!.id).toBe(42);
    expect(def!.isExplicitTag).toBe(false);
    expect(def!.title).toBe("Quick fix");
  });

  test("parses regular bullet items with priority, year, or multi-part labels", () => {
    const d1 = parseTaskDefinition("- **Group joining with cars is broken** *(Low, #1102)*");
    expect(d1?.id).toBe(1102);
    expect(d1?.priority).toBe("Low");
    expect(d1?.title).toBe("Group joining with cars is broken");

    const d2 = parseTaskDefinition("- **Shirt crafting is broken** *(2024, #1106)*");
    expect(d2?.id).toBe(1106);
    expect(d2?.priority).toBe("2024");

    const d3 = parseTaskDefinition("- **Travel bug** *(Low, 2024, #1108)*");
    expect(d3?.id).toBe(1108);
    expect(d3?.priority).toBe("Low, 2024");
  });

  test("does not treat bare #ID on regular bullet as a definition", () => {
    expect(parseTaskDefinition("- Follow up on #1102")).toBeNull();
  });

  test("ignores non-task lines", () => {
    expect(parseTaskDefinition("Just a note mentioning *(Med, #1104)*")).toBeNull();
  });

  test("ignores tags inside inline code", () => {
    expect(parseTaskDefinition("- [ ] Document `*(Med, #1104)*` format")).toBeNull();
  });
});

describe("findIssueReferences", () => {
  test("finds local and cross-folder references while excluding own definition tag", () => {
    const line = "- [ ] Fix audio *(Med, #1580)* — blocked by #1104 and FaffGames#22";
    const def = parseTaskDefinition(line)!;
    const refs = findIssueReferences(line, { start: def.tagStart, end: def.tagEnd });

    expect(refs.map((r) => ({ raw: r.raw, prefix: r.prefix, id: r.id }))).toEqual([
      { raw: "#1104", prefix: undefined, id: 1104 },
      { raw: "FaffGames#22", prefix: "FaffGames", id: 22 },
    ]);
  });

  test("skips inline code and URL fragments", () => {
    const line = "See `#100`, https://example.com/page#200, and [link](https://a.com#300) vs #400";
    const refs = findIssueReferences(line);
    expect(refs.map((r) => r.raw)).toEqual(["#400"]);
  });
});

describe("tracker matching", () => {
  const trackers: TrackerConfig[] = [
    { folder: "Alex", prefix: "Alex", nextId: 10 },
    { folder: "Alex/FaffGames", prefix: "Faff", nextId: 50 },
    { folder: "Xurb", prefix: "Xurb", nextId: 1600 },
  ];

  test("picks longest matching folder for nested trackers", () => {
    expect(findTrackerForFile("Alex/FaffGames/Backlog.md", trackers)?.prefix).toBe("Faff");
    expect(findTrackerForFile("Alex/TODO.md", trackers)?.prefix).toBe("Alex");
    expect(findTrackerForFile("Travel/Japan.md", trackers)).toBeNull();
  });

  test("matches prefixes case-insensitively", () => {
    expect(findTrackerByPrefix("xurb", trackers)?.folder).toBe("Xurb");
    expect(findTrackerByPrefix("FAFF", trackers)?.folder).toBe("Alex/FaffGames");
  });

  test("derives default prefix from folder basename", () => {
    expect(defaultPrefixForFolder("Alex/FaffGames/")).toBe("FaffGames");
    expect(defaultPrefixForFolder("Xurb")).toBe("Xurb");
  });
});

describe("computeMintInsertion & formatMintedTag", () => {
  test("formats minted tags", () => {
    expect(formatMintedTag(1575, "italic-paren")).toBe("*(#1575)*");
    expect(formatMintedTag(1575, "italic-paren", "Med")).toBe("*(Med, #1575)*");
    expect(formatMintedTag(1575, "paren", "High")).toBe("(High, #1575)");
    expect(formatMintedTag(1575, "bare")).toBe("#1575");
  });

  test("inserts before em-dash on task lines", () => {
    const line = "- [ ] Prone — allow players to crawl";
    const res = computeMintInsertion(line, 10, "*(#1575)*");
    const result = line.slice(0, res.ch) + res.text + line.slice(res.ch);
    expect(result).toBe("- [ ] Prone *(#1575)* — allow players to crawl");
  });

  test("appends at end of task line without em-dash", () => {
    const line = "- [ ] Add showers";
    const res = computeMintInsertion(line, 8, "*(Med, #1576)*");
    const result = line.slice(0, res.ch) + res.text + line.slice(res.ch);
    expect(result).toBe("- [ ] Add showers *(Med, #1576)*");
  });
});

describe("IssueIndex & monotonic allocation", () => {
  test("indexes files, skips code fences, resolves local + cross-folder, and allocates monotonically", async () => {
    const files: Record<string, string> = {
      "Xurb/Backlog.md": [
        "- [ ] Emotes *(Low, #1316)*",
        "- [ ] Pets *(Low, #1574)*",
        "```md",
        "- [ ] Fake inside code *(High, #9999)*",
        "```",
      ].join("\n"),
      "Xurb/Notes.md": "- [ ] Follow up on #1316",
      "Alex/TODO.md": "- [ ] Buy groceries *(#12)*",
    };

    const trackers: TrackerConfig[] = [
      { folder: "Xurb", prefix: "Xurb", nextId: 1 },
      { folder: "Alex", prefix: "Alex", nextId: 1 },
    ];

    const fakeVault = {
      getMarkdownFiles: () => Object.keys(files).map((path) => ({ path })),
      cachedRead: async (file: { path: string }) => files[file.path] ?? "",
    };

    const index = new IssueIndex(fakeVault as never, () => trackers);
    await index.rebuildAll();

    // Skips fenced #9999
    expect(index.getMaxIdForFolder("Xurb")).toBe(1574);
    expect(index.getCountForFolder("Xurb")).toBe(2);

    // Explicit definition in Backlog.md wins over bare reference in Notes.md
    const local = index.resolve(1316, "Xurb/Notes.md");
    expect(local?.filePath).toBe("Xurb/Backlog.md");
    expect(local?.line).toBe(0);
    expect(local?.priority).toBe("Low");

    // Cross-folder resolution using prefix
    const cross = index.resolve(1574, "Alex/TODO.md", "xurb");
    expect(cross?.filePath).toBe("Xurb/Backlog.md");
    expect(cross?.title).toBe("Pets");

    // Monotonic allocation starts at max + 1 and never decreases
    expect(index.allocateNextId(trackers[0])).toBe(1575);
    expect(index.allocateNextId(trackers[0])).toBe(1576);
    expect(trackers[0].nextId).toBe(1577);

    // getIssuesForFolder returns folder-scoped or all issues
    expect(index.getIssuesForFolder("Xurb").map((i) => i.id).sort((a, b) => a - b)).toEqual([
      1316, 1574,
    ]);
    expect(index.getIssuesForFolder().length).toBe(3);
  });
});

describe("filterAndSortIssues & toggleCheckboxOnLine", () => {
  const sample = [
    {
      trackerFolder: "Xurb",
      prefix: "Xurb",
      id: 1104,
      priority: "Med",
      filePath: "Xurb/B.md",
      line: 5,
      title: "Remove attachments",
      checked: false,
      rawLine: "- [ ] Remove attachments *(Med, #1104)*",
      tagStart: 25,
      tagEnd: 39,
    },
    {
      trackerFolder: "Xurb",
      prefix: "Xurb",
      id: 1316,
      priority: "Low",
      filePath: "Xurb/A.md",
      line: 2,
      title: "Emotes",
      checked: true,
      rawLine: "- [x] Emotes *(Low, #1316)*",
      tagStart: 13,
      tagEnd: 27,
    },
    {
      trackerFolder: "Xurb",
      prefix: "Xurb",
      id: 1500,
      priority: "High",
      filePath: "Xurb/A.md",
      line: 10,
      title: "Crash on car exit",
      checked: false,
      rawLine: "- [ ] Crash on car exit *(High, #1500)*",
      tagStart: 24,
      tagEnd: 39,
    },
  ];

  test("filters by status, priority, and search query", () => {
    const open = filterAndSortIssues(sample, {
      status: "open",
      priority: "",
      search: "",
      sort: "id-desc",
      priorityOrder: ["High", "Med", "Low"],
    });
    expect(open.map((i) => i.id)).toEqual([1500, 1104]);

    const done = filterAndSortIssues(sample, {
      status: "done",
      priority: "",
      search: "",
      sort: "id-desc",
      priorityOrder: ["High", "Med", "Low"],
    });
    expect(done.map((i) => i.id)).toEqual([1316]);

    const bySearch = filterAndSortIssues(sample, {
      status: "all",
      priority: "",
      search: "#1104",
      sort: "id-desc",
      priorityOrder: ["High", "Med", "Low"],
    });
    expect(bySearch.map((i) => i.id)).toEqual([1104]);
  });

  test("sorts by priority and by file", () => {
    const byPrio = filterAndSortIssues(sample, {
      status: "all",
      priority: "",
      search: "",
      sort: "priority",
      priorityOrder: ["High", "Med", "Low"],
    });
    expect(byPrio.map((i) => i.id)).toEqual([1500, 1104, 1316]);

    const byFile = filterAndSortIssues(sample, {
      status: "all",
      priority: "",
      search: "",
      sort: "file",
      priorityOrder: ["High", "Med", "Low"],
    });
    expect(byFile.map((i) => i.id)).toEqual([1316, 1500, 1104]);
  });

  test("toggles checkboxes cleanly and ignores plain bullets", () => {
    expect(toggleCheckboxOnLine("- [ ] Pets *(Low, #1574)*")).toBe("- [x] Pets *(Low, #1574)*");
    expect(toggleCheckboxOnLine("  - [X] Done *(#1)*")).toBe("  - [ ] Done *(#1)*");
    expect(toggleCheckboxOnLine("- Plain bullet *(Low, #1102)*")).toBeNull();
    expect(setCheckboxOnLine("- [ ] Pets *(#1)*", true)).toBe("- [x] Pets *(#1)*");
    expect(setCheckboxOnLine("- [x] Pets *(#1)*", false)).toBe("- [ ] Pets *(#1)*");
    expect(getCheckboxCharIndex("  - [ ] Pets")).toBe(5);
    expect(getCheckboxCharIndex("- Plain bullet")).toBe(-1);
  });
});
