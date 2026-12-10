import { describe, expect, test } from "bun:test";
import { filterAndSortIssues, IssueIndex } from "../src/index";
import {
  defaultPrefixForFolder,
  extractSectionBody,
  findIssueReferences,
  findTrackerByPrefix,
  findTrackerForFile,
  matchAutoMintTrigger,
  parseTaskDefinition,
  setIssueCheckedOnLine,
  setSectionCheckboxAtIndex,
  type TrackerConfig,
} from "../src/parser";

describe("parseTaskDefinition", () => {
  test("parses bracket shorthand tags case-insensitively on checkboxes, bullets, and headings", () => {
    const d1 = parseTaskDefinition("- [ ] Prone — allow players to crawl [m#1150]");
    expect(d1?.id).toBe(1150);
    expect(d1?.priority).toBe("M");
    expect(d1?.checked).toBe(false);
    expect(d1?.title).toBe("Prone — allow players to crawl");

    const d2 = parseTaskDefinition("- [x] Crash on exit [H#1500]");
    expect(d2?.id).toBe(1500);
    expect(d2?.priority).toBe("H");
    expect(d2?.checked).toBe(true);

    const d3 = parseTaskDefinition("- **Group joining broken** [L#1102]");
    expect(d3?.id).toBe(1102);
    expect(d3?.priority).toBe("L");
    expect(d3?.title).toBe("Group joining broken");

    const d4 = parseTaskDefinition("- [ ] Simple task [#99]");
    expect(d4?.id).toBe(99);
    expect(d4?.priority).toBeUndefined();

    const d5 = parseTaskDefinition("### Major refactor [c#42]");
    expect(d5?.id).toBe(42);
    expect(d5?.priority).toBe("C");
    expect(d5?.checked).toBe(false);

    const d6 = parseTaskDefinition("Plain paragraph issue [l#77]");
    expect(d6?.id).toBe(77);
    expect(d6?.priority).toBe("L");
    expect(d6?.title).toBe("Plain paragraph issue");
    expect(d6?.contentStart).toBe(0);

    const d7 = parseTaskDefinition("## Inventory rework [xh#88]");
    expect(d7?.id).toBe(88);
    expect(d7?.priority).toBe("H");
    expect(d7?.checked).toBe(true);

    const d8 = parseTaskDefinition("## Done without priority [x#89]");
    expect(d8?.id).toBe(89);
    expect(d8?.priority).toBeUndefined();
    expect(d8?.checked).toBe(true);

    const d9 = parseTaskDefinition("## Also accepts [mx#90]");
    expect(d9?.id).toBe(90);
    expect(d9?.priority).toBe("M");
    expect(d9?.checked).toBe(true);

    const d10 = parseTaskDefinition("- [ ] Crash on loot [bm#101]");
    expect(d10?.id).toBe(101);
    expect(d10?.kind).toBe("B");
    expect(d10?.priority).toBe("M");
    expect(d10?.checked).toBe(false);

    const d11 = parseTaskDefinition("- [ ] Photo mode [HF#102]");
    expect(d11?.id).toBe(102);
    expect(d11?.kind).toBe("F");
    expect(d11?.priority).toBe("H");

    const d12 = parseTaskDefinition("## Done bug [xbh#103]");
    expect(d12?.id).toBe(103);
    expect(d12?.kind).toBe("B");
    expect(d12?.priority).toBe("H");
    expect(d12?.checked).toBe(true);

    const d13 = parseTaskDefinition("- [ ] Feature without priority [f#104]");
    expect(d13?.id).toBe(104);
    expect(d13?.kind).toBe("F");
    expect(d13?.priority).toBeUndefined();

    // Reject duplicate flag categories
    expect(parseTaskDefinition("- [ ] Bad [bf#105]")).toBeNull();
    expect(parseTaskDefinition("- [ ] Bad [hm#106]")).toBeNull();
  });

  test("toggles checked state on both checkboxes and non-checkbox tags", () => {
    expect(setIssueCheckedOnLine("- [ ] Emotes [l#1316]")).toBe("- [x] Emotes [l#1316]");
    expect(setIssueCheckedOnLine("- [x] Emotes [l#1316]")).toBe("- [ ] Emotes [l#1316]");
    expect(setIssueCheckedOnLine("## Big Feature [fh#42]")).toBe("## Big Feature [xfh#42]");
    expect(setIssueCheckedOnLine("## Big Feature [xfh#42]")).toBe("## Big Feature [fh#42]");
    expect(setIssueCheckedOnLine("Standalone note [#99]")).toBe("Standalone note [x#99]");
    expect(setIssueCheckedOnLine("Standalone note [x#99]")).toBe("Standalone note [#99]");
  });

  test("extracts section body under heading issues up to next equal/higher heading", () => {
    const lines = [
      "## Inventory Rework [h#200]",
      "",
      "High-level overview.",
      "### Sub-details",
      "- Drag and drop",
      "```bash",
      "# not a heading",
      "```",
      "## Next Section",
      "Other stuff",
    ];
    expect(extractSectionBody(lines, 0)).toBe(
      ["High-level overview.", "### Sub-details", "- Drag and drop", "```bash", "# not a heading", "```"].join(
        "\n"
      )
    );
    expect(extractSectionBody(lines, 4)).toBeUndefined();

    // Toggling the 2nd checkbox inside a section (skipping fenced code)
    const sectionLines = [
      "## Feature [h#201]",
      "- [ ] First",
      "```md",
      "- [ ] Fake inside code",
      "```",
      "  - [ ] Second",
      "## Next",
      "- [ ] Outside section",
    ];
    const toggled = setSectionCheckboxAtIndex(sectionLines, 0, 1, true);
    expect(toggled?.[5]).toBe("  - [x] Second");
    expect(toggled?.[3]).toBe("- [ ] Fake inside code");
    expect(setSectionCheckboxAtIndex(sectionLines, 0, 2, true)).toBeNull();
  });

  test("ignores non-bracket formats, unknown priority letters, markdown links, and inline code", () => {
    expect(parseTaskDefinition("- [ ] Old style *(Med, #1104)*")).toBeNull();
    expect(parseTaskDefinition("- [ ] Bare reference #1104")).toBeNull();
    expect(parseTaskDefinition("- [ ] Unknown priority [x#1104]")).not.toBeNull();
    expect(parseTaskDefinition("- [ ] Unknown priority [z#1104]")).toBeNull();
    expect(parseTaskDefinition("- [ ] See [#1234](https://example.com)")).toBeNull();
    expect(parseTaskDefinition("- [ ] Document `[m#1104]` format")).toBeNull();
  });
});

describe("findIssueReferences", () => {
  test("finds local, cross-folder, and card embed references while excluding own definition tag", () => {
    const line = "- [ ] Fix audio — blocked by #1104, !#1316, FaffGames#22, !Xurb#99 [m#1580]";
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
  test("matches 1- or 2-letter prefixes [c#, [b#, [bm#, [HF# (case-insensitive) with or without auto-closed ]", () => {
    expect(matchAutoMintTrigger("- [ ] Fix audio [m#]", 19)).toEqual({
      start: 16,
      end: 20,
      prefixCode: "m",
    });
    expect(matchAutoMintTrigger("- [ ] Fix audio [C#", 19)).toEqual({
      start: 16,
      end: 19,
      prefixCode: "c",
    });
    expect(matchAutoMintTrigger("- [ ] Crash [bm#]", 16)).toEqual({
      start: 12,
      end: 17,
      prefixCode: "bm",
    });
    expect(matchAutoMintTrigger("- [ ] New map [HF#", 18)).toEqual({
      start: 14,
      end: 18,
      prefixCode: "fh",
    });
    expect(matchAutoMintTrigger("- [ ] Bug [b#]", 13)).toEqual({
      start: 10,
      end: 14,
      prefixCode: "b",
    });
  });

  test("matches [#] for no-priority minting", () => {
    expect(matchAutoMintTrigger("- [ ] Fix audio [#]", 19)).toEqual({
      start: 16,
      end: 19,
      prefixCode: "",
    });
  });

  test("ignores invalid/duplicate flag letters and inline code", () => {
    expect(matchAutoMintTrigger("- [ ] Test [x#]", 14)).toBeNull();
    expect(matchAutoMintTrigger("- [ ] Test [bf#]", 15)).toBeNull();
    expect(matchAutoMintTrigger("- [ ] Test [hm#]", 15)).toBeNull();
    expect(matchAutoMintTrigger("- [ ] Test `[m#]`", 15)).toBeNull();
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
        "- [ ] Emotes [l#1316]",
        "- [x] Pets [L#1574]",
        "```md",
        "- [ ] Fake inside code [h#9999]",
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
        statuses: new Set(["open"]),
        search: "",
        sort: "id-desc",
      }).map((i) => i.id)
    ).toEqual([1316]);

    expect(
      filterAndSortIssues(xurbIssues, {
        statuses: new Set(["done"]),
        search: "#1574",
        sort: "id-desc",
      }).map((i) => i.id)
    ).toEqual([1574]);

    // Empty status set or both selected shows all
    expect(
      filterAndSortIssues(xurbIssues, {
        statuses: new Set(["open", "done"]),
        search: "",
        sort: "id-asc",
      }).map((i) => i.id)
    ).toEqual([1316, 1574]);
  });
});
