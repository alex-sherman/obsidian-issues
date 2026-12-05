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
  matchAutoMintTrigger,
  parseTaskDefinition,
} from "../src/parser";
import type { TrackerConfig } from "../src/types";

describe("parseTaskDefinition", () => {
  test("parses bracket shorthand tags case-insensitively on checkboxes, bullets, and headings", () => {
    const d1 = parseTaskDefinition("- [ ] Prone — allow players to crawl [#1150m]");
    expect(d1?.id).toBe(1150);
    expect(d1?.priority).toBe("Med");
    expect(d1?.checked).toBe(false);
    expect(d1?.title).toBe("Prone — allow players to crawl");

    const d2 = parseTaskDefinition("- [x] Crash on exit [#1500H]");
    expect(d2?.id).toBe(1500);
    expect(d2?.priority).toBe("High");
    expect(d2?.checked).toBe(true);

    const d3 = parseTaskDefinition("- **Group joining broken** [#1102L]");
    expect(d3?.id).toBe(1102);
    expect(d3?.priority).toBe("Low");
    expect(d3?.title).toBe("Group joining broken");

    const d4 = parseTaskDefinition("- [ ] Simple task [#99]");
    expect(d4?.id).toBe(99);
    expect(d4?.priority).toBeUndefined();

    const d5 = parseTaskDefinition("### Major refactor [#42h]");
    expect(d5?.id).toBe(42);
    expect(d5?.priority).toBe("High");
  });

  test("ignores non-bracket formats, markdown links, inline code, and plain prose", () => {
    expect(parseTaskDefinition("- [ ] Old style *(Med, #1104)*")).toBeNull();
    expect(parseTaskDefinition("- [ ] Bare reference #1104")).toBeNull();
    expect(parseTaskDefinition("- [ ] See [#1234](https://example.com)")).toBeNull();
    expect(parseTaskDefinition("- [ ] Document `[#1104m]` format")).toBeNull();
    expect(parseTaskDefinition("Plain prose mentioning [#1104m]")).toBeNull();
  });
});

describe("findIssueReferences", () => {
  test("finds local and cross-folder references while excluding own definition tag", () => {
    const line = "- [ ] Fix audio — blocked by #1104 and FaffGames#22 [#1580m]";
    const def = parseTaskDefinition(line)!;
    const refs = findIssueReferences(line, { start: def.tagStart, end: def.tagEnd });

    expect(refs.map((r) => ({ raw: r.raw, prefix: r.prefix, id: r.id }))).toEqual([
      { raw: "#1104", prefix: undefined, id: 1104 },
      { raw: "FaffGames#22", prefix: "FaffGames", id: 22 },
    ]);
  });

  test("skips inline code and markdown links/URLs", () => {
    const line = "See `#100`, https://example.com/page#200, and [#300](https://a.com#301) vs #400";
    const refs = findIssueReferences(line);
    expect(refs.map((r) => r.raw)).toEqual(["#400"]);
  });
});

describe("matchAutoMintTrigger", () => {
  const priorities = ["High", "Med", "Low"];

  test("matches [#m, [#H, [#l with or without auto-closed ]", () => {
    // Auto-paired bracket: cursor is right after 'm' in `[#m]`
    const linePaired = "- [ ] Fix audio [#m]";
    expect(matchAutoMintTrigger(linePaired, 19, priorities)).toEqual({
      start: 16,
      end: 20,
      priorityCode: "m",
    });

    // No auto-paired bracket: cursor at end of `[#H`
    const lineOpen = "- [ ] Fix audio [#H";
    expect(matchAutoMintTrigger(lineOpen, 19, priorities)).toEqual({
      start: 16,
      end: 19,
      priorityCode: "h",
    });
  });

  test("matches [#] for no-priority minting", () => {
    const line = "- [ ] Fix audio [#]";
    expect(matchAutoMintTrigger(line, 19, priorities)).toEqual({
      start: 16,
      end: 19,
      priorityCode: "",
    });
  });

  test("ignores unknown priority letters and inline code", () => {
    expect(matchAutoMintTrigger("- [ ] Test [#x]", 14, priorities)).toBeNull();
    expect(matchAutoMintTrigger("- [ ] Test `[#m]`", 15, priorities)).toBeNull();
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
  test("formats minted bracket tags", () => {
    expect(formatMintedTag(1575)).toBe("[#1575]");
    expect(formatMintedTag(1575, "Med")).toBe("[#1575m]");
    expect(formatMintedTag(1575, "High")).toBe("[#1575h]");
    expect(formatMintedTag(1575, "Low")).toBe("[#1575l]");
  });

  test("appends at end of task line", () => {
    const line = "- [ ] Prone — allow players to crawl";
    const res = computeMintInsertion(line, 10, "[#1575m]");
    const result = line.slice(0, res.ch) + res.text + line.slice(res.ch);
    expect(result).toBe("- [ ] Prone — allow players to crawl [#1575m]");
  });
});

describe("IssueIndex & monotonic allocation", () => {
  test("indexes files, skips code fences, resolves local + cross-folder, and allocates monotonically", async () => {
    const files: Record<string, string> = {
      "Xurb/Backlog.md": [
        "- [ ] Emotes [#1316l]",
        "- [ ] Pets [#1574L]",
        "```md",
        "- [ ] Fake inside code [#9999h]",
        "```",
      ].join("\n"),
      "Xurb/Notes.md": "- [ ] Follow up on #1316",
      "Alex/TODO.md": "- [ ] Buy groceries [#12]",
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

    expect(index.getMaxIdForFolder("Xurb")).toBe(1574);
    expect(index.getCountForFolder("Xurb")).toBe(2);

    const local = index.resolve(1316, "Xurb/Notes.md");
    expect(local?.filePath).toBe("Xurb/Backlog.md");
    expect(local?.line).toBe(0);
    expect(local?.priority).toBe("Low");

    const cross = index.resolve(1574, "Alex/TODO.md", "xurb");
    expect(cross?.filePath).toBe("Xurb/Backlog.md");
    expect(cross?.title).toBe("Pets");

    expect(index.allocateNextId(trackers[0])).toBe(1575);
    expect(index.allocateNextId(trackers[0])).toBe(1576);
    expect(trackers[0].nextId).toBe(1577);

    expect(index.getIssuesForFolder("Xurb").map((i) => i.id).sort((a, b) => a - b)).toEqual([
      1316, 1574,
    ]);
    expect(index.getIssuesForFolder().length).toBe(3);
  });
});

describe("filterAndSortIssues & checkbox helpers", () => {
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
      rawLine: "- [ ] Remove attachments [#1104m]",
      tagStart: 25,
      tagEnd: 33,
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
      rawLine: "- [x] Emotes [#1316l]",
      tagStart: 13,
      tagEnd: 21,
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
      rawLine: "- [ ] Crash on car exit [#1500h]",
      tagStart: 24,
      tagEnd: 32,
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
    expect(toggleCheckboxOnLine("- [ ] Pets [#1574l]")).toBe("- [x] Pets [#1574l]");
    expect(toggleCheckboxOnLine("  - [X] Done [#1]")).toBe("  - [ ] Done [#1]");
    expect(toggleCheckboxOnLine("- Plain bullet [#1102l]")).toBeNull();
    expect(setCheckboxOnLine("- [ ] Pets [#1]", true)).toBe("- [x] Pets [#1]");
    expect(setCheckboxOnLine("- [x] Pets [#1]", false)).toBe("- [ ] Pets [#1]");
    expect(getCheckboxCharIndex("  - [ ] Pets")).toBe(5);
    expect(getCheckboxCharIndex("- Plain bullet")).toBe(-1);
  });
});
