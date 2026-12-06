import { describe, expect, test } from "bun:test";
import { filterAndSortIssues, IssueIndex } from "../src/index";
import {
  defaultPrefixForFolder,
  findIssueReferences,
  findTrackerByPrefix,
  findTrackerForFile,
  matchAutoMintTrigger,
  parseTaskDefinition,
  type TrackerConfig,
} from "../src/parser";

describe("parseTaskDefinition", () => {
  test("parses bracket shorthand tags case-insensitively on checkboxes, bullets, and headings", () => {
    const d1 = parseTaskDefinition("- [ ] Prone — allow players to crawl [#1150m]");
    expect(d1?.id).toBe(1150);
    expect(d1?.priority).toBe("M");
    expect(d1?.checked).toBe(false);
    expect(d1?.title).toBe("Prone — allow players to crawl");

    const d2 = parseTaskDefinition("- [x] Crash on exit [#1500H]");
    expect(d2?.id).toBe(1500);
    expect(d2?.priority).toBe("H");
    expect(d2?.checked).toBe(true);

    const d3 = parseTaskDefinition("- **Group joining broken** [#1102L]");
    expect(d3?.id).toBe(1102);
    expect(d3?.priority).toBe("L");
    expect(d3?.title).toBe("Group joining broken");

    const d4 = parseTaskDefinition("- [ ] Simple task [#99]");
    expect(d4?.id).toBe(99);
    expect(d4?.priority).toBeUndefined();

    const d5 = parseTaskDefinition("### Major refactor [#42c]");
    expect(d5?.id).toBe(42);
    expect(d5?.priority).toBe("C");
  });

  test("ignores non-bracket formats, unknown priority letters, markdown links, inline code, and plain prose", () => {
    expect(parseTaskDefinition("- [ ] Old style *(Med, #1104)*")).toBeNull();
    expect(parseTaskDefinition("- [ ] Bare reference #1104")).toBeNull();
    expect(parseTaskDefinition("- [ ] Unknown priority [#1104x]")).toBeNull();
    expect(parseTaskDefinition("- [ ] See [#1234](https://example.com)")).toBeNull();
    expect(parseTaskDefinition("- [ ] Document `[#1104m]` format")).toBeNull();
    expect(parseTaskDefinition("Plain prose mentioning [#1104m]")).toBeNull();
  });
});

describe("findIssueReferences", () => {
  test("finds local, cross-folder, and card embed references while excluding own definition tag", () => {
    const line = "- [ ] Fix audio — blocked by #1104, !#1316, FaffGames#22, !Xurb#99 [#1580m]";
    const def = parseTaskDefinition(line)!;
    const refs = findIssueReferences(line, { start: def.tagStart, end: def.tagEnd });

    expect(refs.map((r) => ({ raw: r.raw, prefix: r.prefix, id: r.id, embed: r.embed }))).toEqual([
      { raw: "#1104", prefix: undefined, id: 1104, embed: false },
      { raw: "!#1316", prefix: undefined, id: 1316, embed: true },
      { raw: "FaffGames#22", prefix: "FaffGames", id: 22, embed: false },
      { raw: "!Xurb#99", prefix: "Xurb", id: 99, embed: true },
    ]);
  });

  test("skips inline code and markdown links/URLs", () => {
    const line = "See `#100`, https://example.com/page#200, and [#300](https://a.com#301) vs #400";
    expect(findIssueReferences(line).map((r) => r.raw)).toEqual(["#400"]);
  });
});

describe("matchAutoMintTrigger", () => {
  test("matches [#c, [#h, [#m, [#l (case-insensitive) with or without auto-closed ]", () => {
    expect(matchAutoMintTrigger("- [ ] Fix audio [#m]", 19)).toEqual({
      start: 16,
      end: 20,
      priorityCode: "m",
    });
    expect(matchAutoMintTrigger("- [ ] Fix audio [#C", 19)).toEqual({
      start: 16,
      end: 19,
      priorityCode: "c",
    });
  });

  test("matches [#] for no-priority minting", () => {
    expect(matchAutoMintTrigger("- [ ] Fix audio [#]", 19)).toEqual({
      start: 16,
      end: 19,
      priorityCode: "",
    });
  });

  test("ignores unknown priority letters and inline code", () => {
    expect(matchAutoMintTrigger("- [ ] Test [#x]", 14)).toBeNull();
    expect(matchAutoMintTrigger("- [ ] Test `[#m]`", 15)).toBeNull();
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

  test("matches prefixes case-insensitively and derives default prefix", () => {
    expect(findTrackerByPrefix("xurb", trackers)?.folder).toBe("Xurb");
    expect(findTrackerByPrefix("FAFF", trackers)?.folder).toBe("Alex/FaffGames");
    expect(defaultPrefixForFolder("Alex/FaffGames/")).toBe("FaffGames");
  });
});

describe("IssueIndex & filterAndSortIssues", () => {
  test("indexes files, skips code fences, resolves local + cross-folder, and allocates monotonically", async () => {
    const files: Record<string, string> = {
      "Xurb/Backlog.md": [
        "- [ ] Emotes [#1316l]",
        "- [x] Pets [#1574L]",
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
    expect(local?.priority).toBe("L");

    const cross = index.resolve(1574, "Alex/TODO.md", "xurb");
    expect(cross?.filePath).toBe("Xurb/Backlog.md");
    expect(cross?.title).toBe("Pets");

    expect(index.allocateNextId(trackers[0])).toBe(1575);
    expect(index.allocateNextId(trackers[0])).toBe(1576);
    expect(trackers[0].nextId).toBe(1577);

    const xurbIssues = index.getIssuesForFolder("Xurb");
    expect(
      filterAndSortIssues(xurbIssues, {
        status: "open",
        priority: "",
        search: "",
        sort: "id-desc",
      }).map((i) => i.id)
    ).toEqual([1316]);

    expect(
      filterAndSortIssues(xurbIssues, {
        status: "done",
        priority: "",
        search: "#1574",
        sort: "id-desc",
      }).map((i) => i.id)
    ).toEqual([1574]);
  });
});
