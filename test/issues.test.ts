import { describe, expect, test } from "bun:test";
import { filterAndSortIssues, IssueIndex } from "../src/index";
import {
  defaultPrefixForFolder,
  extractSectionBody,
  findIssueReferences,
  findTrackerByPrefix,
  findTrackerForFile,
  matchAutoMintTrigger,
  parseFlatListItems,
  parseListHeading,
  parseTaskDefinition,
  setIssueCheckedOnLine,
  setSectionCheckboxAtIndex,
  type IssuesPluginSettings,
  type TrackerConfig,
} from "../src/parser";

describe("parseTaskDefinition", () => {
  test("parses bracket shorthand tags case-insensitively on checkboxes, bullets, and headings", () => {
    const d1 = parseTaskDefinition("- [ ] Dark mode — support system theme [m#1150]");
    expect(d1?.id).toBe(1150);
    expect(d1?.priority).toBe("M");
    expect(d1?.checked).toBe(false);
    expect(d1?.title).toBe("Dark mode — support system theme");

    const d2 = parseTaskDefinition("- [x] Crash on exit [H#1500]");
    expect(d2?.id).toBe(1500);
    expect(d2?.priority).toBe("H");
    expect(d2?.checked).toBe(true);

    const d3 = parseTaskDefinition("- **Sync retry broken** [L#1102]");
    expect(d3?.id).toBe(1102);
    expect(d3?.priority).toBe("L");
    expect(d3?.title).toBe("Sync retry broken");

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

    const d7 = parseTaskDefinition("## Settings rework [xh#88]");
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

    const d10 = parseTaskDefinition("- [ ] Crash on save [bm#101]");
    expect(d10?.id).toBe(101);
    expect(d10?.kind).toBe("B");
    expect(d10?.priority).toBe("M");
    expect(d10?.checked).toBe(false);

    const d11 = parseTaskDefinition("- [ ] Export CSV [HF#102]");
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
    expect(setIssueCheckedOnLine("- [ ] Shortcuts [l#1316]")).toBe("- [x] Shortcuts [l#1316]");
    expect(setIssueCheckedOnLine("- [x] Shortcuts [l#1316]")).toBe("- [ ] Shortcuts [l#1316]");
    expect(setIssueCheckedOnLine("## Big Feature [fh#42]")).toBe("## Big Feature [xfh#42]");
    expect(setIssueCheckedOnLine("## Big Feature [xfh#42]")).toBe("## Big Feature [fh#42]");
    expect(setIssueCheckedOnLine("Standalone note [#99]")).toBe("Standalone note [x#99]");
    expect(setIssueCheckedOnLine("Standalone note [x#99]")).toBe("Standalone note [#99]");
  });

  test("extracts section body under heading issues up to next equal/higher heading", () => {
    const lines = [
      "## Settings Rework [h#200]",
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
    expect(parseTaskDefinition("- [ ] Checked tag [x#1104]")).not.toBeNull();
    expect(parseTaskDefinition("- [ ] Unknown priority [z#1104]")).toBeNull();
    expect(parseTaskDefinition("- [ ] See [#1234](https://example.com)")).toBeNull();
    expect(parseTaskDefinition("- [ ] Document `[m#1104]` format")).toBeNull();
  });
});

describe("findIssueReferences", () => {
  test("finds local, cross-folder, and card embed references while excluding own definition tag", () => {
    const line = "- [ ] Fix audio — blocked by #1104, !#1316, Mobile#22, !App#99 [m#1580]";
    const def = parseTaskDefinition(line)!;
    const refs = findIssueReferences(line, { start: def.tagStart, end: def.tagEnd });

    expect(refs.map((r) => ({ raw: r.raw, prefix: r.prefix, id: r.id, embed: r.embed }))).toEqual([
      { raw: "#1104", prefix: undefined, id: 1104, embed: false },
      { raw: "!#1316", prefix: undefined, id: 1316, embed: true },
      { raw: "Mobile#22", prefix: "Mobile", id: 22, embed: false },
      { raw: "!App#99", prefix: "App", id: 99, embed: true },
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
    expect(matchAutoMintTrigger("- [ ] New theme [HF#", 20)).toEqual({
      start: 16,
      end: 20,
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
    { folder: "Work", prefix: "Work" },
    { folder: "Work/Mobile", prefix: "Mob" },
    { folder: "App", prefix: "App" },
  ];

  test("picks longest matching folder for nested trackers", () => {
    expect(findTrackerForFile("Work/Mobile/Backlog.md", trackers)?.prefix).toBe("Mob");
    expect(findTrackerForFile("Work/TODO.md", trackers)?.prefix).toBe("Work");
    expect(findTrackerForFile("Personal/Notes.md", trackers)).toBeNull();
  });

  test("matches prefixes case-insensitively and derives default prefix", () => {
    expect(findTrackerByPrefix("app", trackers)?.folder).toBe("App");
    expect(findTrackerByPrefix("MOB", trackers)?.folder).toBe("Work/Mobile");
    expect(defaultPrefixForFolder("Work/Mobile/")).toBe("Mobile");
  });
});

describe("IssueIndex & filterAndSortIssues", () => {
  test("indexes files, skips code fences, resolves local + cross-folder, and allocates monotonically", async () => {
    const files: Record<string, string> = {
      "App/Backlog.md": [
        "- [ ] Shortcuts [l#1316]",
        "- [x] Onboarding [L#1574]",
        "```md",
        "- [ ] Fake inside code [h#9999]",
        "```",
      ].join("\n"),
      "App/Notes.md": "- [ ] Follow up on #1316",
      "Work/TODO.md": "- [ ] Update docs [#12]",
    };

    const settings: IssuesPluginSettings = {
      nextId: 1,
      trackers: [
        { folder: "App", prefix: "App" },
        { folder: "Work", prefix: "Work" },
      ],
    };

    const fakeVault = {
      getMarkdownFiles: () => Object.keys(files).map((path) => ({ path })),
      cachedRead: async (file: { path: string }) => files[file.path] ?? "",
    };

    const index = new IssueIndex(fakeVault as never, () => settings.trackers);
    await index.rebuildAll();

    expect(index.getMaxId()).toBe(1574);
    expect(index.getMaxIdForFolder("App")).toBe(1574);
    expect(index.getCountForFolder("App")).toBe(2);

    const local = index.resolve(1316, "App/Notes.md");
    expect(local?.filePath).toBe("App/Backlog.md");
    expect(local?.line).toBe(0);
    expect(local?.priority).toBe("L");

    const cross = index.resolve(1574, "Work/TODO.md", "app");
    expect(cross?.filePath).toBe("App/Backlog.md");
    expect(cross?.title).toBe("Onboarding");

    expect(index.allocateNextId(settings)).toBe(1575);
    expect(index.allocateNextId(settings)).toBe(1576);
    expect(settings.nextId).toBe(1577);

    const appIssues = index.getIssuesForFolder("App");
    expect(
      filterAndSortIssues(appIssues, {
        statuses: new Set(["open"]),
        search: "",
        sort: "id-desc",
      }).map((i) => i.id)
    ).toEqual([1316]);

    expect(
      filterAndSortIssues(appIssues, {
        statuses: new Set(["done"]),
        search: "#1574",
        sort: "id-desc",
      }).map((i) => i.id)
    ).toEqual([1574]);

    expect(
      filterAndSortIssues(appIssues, {
        statuses: new Set(["open", "done"]),
        search: "",
        sort: "id-asc",
      }).map((i) => i.id)
    ).toEqual([1316, 1574]);
  });
});

describe("parseListHeading & parseFlatListItems", () => {
  test("parses [$name] tags on headings only and ignores non-headings or inline code", () => {
    const h = parseListHeading("## Sprint Queue [$todo]");
    expect(h?.name).toBe("todo");
    expect(h?.title).toBe("Sprint Queue");

    expect(parseListHeading("### Home [$home-errands]")?.name).toBe("home-errands");
    expect(parseListHeading("- [ ] Not a heading [$todo]")).toBeNull();
    expect(parseListHeading("Plain text [$todo]")).toBeNull();
    expect(parseListHeading("## Inline `[$todo]` code")).toBeNull();
  });

  test("extracts flat list items directly under a heading including mixed defs, refs, and sub-bullets", () => {
    const lines = [
      "## Queue [$todo]",
      "- !#1104",
      "- [ ] Inline task [fm#1200]",
      "  - sub-detail",
      "- #1180",
      "",
      "Unrelated notes",
      "- !#9999",
    ];

    const parsed = parseFlatListItems(lines, 0);
    expect(parsed.start).toBe(1);
    expect(parsed.end).toBe(5);
    expect(parsed.items.length).toBe(3);
    expect(parsed.items[0].ref?.id).toBe(1104);
    expect(parsed.items[1].def?.id).toBe(1200);
    expect(parsed.items[1].end - parsed.items[1].start).toBe(2);
    expect(parsed.items[2].ref?.id).toBe(1180);
  });
});
