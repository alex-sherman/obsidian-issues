export interface TrackerConfig {
  folder: string;
  prefix: string;
}

export interface IssuesPluginSettings {
  nextId: number;
  trackers: TrackerConfig[];
}

export const DEFAULT_SETTINGS: IssuesPluginSettings = {
  nextId: 1,
  trackers: [],
};

export const PRIORITIES = ["C", "H", "M", "L"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const ISSUE_KINDS = ["B", "F"] as const;
export type IssueKind = (typeof ISSUE_KINDS)[number];

export const ISSUE_META_FILENAME = ".issues.json";

export interface IssueMetadata {
  createdAt?: string;
  updatedAt?: string;
  completedAt?: string;
}

export type IssueMetadataMap = Record<string, IssueMetadata>;

export interface IssueDefinition {
  trackerFolder: string;
  prefix: string;
  id: number;
  kind?: IssueKind;
  priority?: Priority;
  filePath: string;
  line: number;
  title: string;
  checked: boolean;
  hasCheckbox: boolean;
  contentStart: number;
  tagStart: number;
  tagEnd: number;
  /** Markdown body underneath a section header issue, if any */
  body?: string;
  createdAt?: string;
  updatedAt?: string;
  completedAt?: string;
}

export interface IssueReferenceMatch {
  raw: string;
  prefix?: string;
  id: number;
  embed: boolean;
  start: number;
  end: number;
}

export interface ParsedTaskDefinition {
  id: number;
  kind?: IssueKind;
  priority?: Priority;
  checked: boolean;
  hasCheckbox: boolean;
  title: string;
  contentStart: number;
  tagStart: number;
  tagEnd: number;
}

export interface AutoMintMatch {
  start: number;
  end: number;
  /** Canonical lowercase prefix before `#`, e.g. "bm", "fh", "b", "m", or "" */
  prefixCode: string;
}

export interface ParsedListTag {
  name: string;
  title: string;
  contentStart: number;
  tagStart: number;
  tagEnd: number;
}

export interface FlatListItem {
  start: number;
  end: number;
  line: string;
  def: ParsedTaskDefinition | null;
  ref: IssueReferenceMatch | null;
}

const TASK_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[([ xX])\]\s+)(.*)$/;
const BULLET_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+)(.*)$/;
const HEADING_LINE_RE = /^(\s*#{1,6}\s+)(.*)$/;
const BRACKET_TAG_RE = /\[([xchmlbf]{0,3})#(\d+)\](?!\()/gi;
const LIST_TAG_RE = /\[\$([A-Za-z][A-Za-z0-9_-]*)\](?!\()/g;
const TOP_LIST_ITEM_RE = /^(?:[-*+]|\d+\.)\s+/;
const ISSUE_REF_RE = /(?:^|[^\w/#&!])(!)?(?:([A-Za-z][A-Za-z0-9_-]*)#(\d+)|#(\d+))(?![\w#])/g;
const IGNORED_SPAN_RE = /`+[^`]*`+|\[[^\]]*\]\([^)\s]+\)|https?:\/\/\S+/g;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;

export function expandPriorityCode(code: string | undefined): Priority | undefined {
  const upper = code?.trim().toUpperCase();
  return upper && (PRIORITIES as readonly string[]).includes(upper) ? (upper as Priority) : undefined;
}

export function expandKindCode(code: string | undefined): IssueKind | undefined {
  const upper = code?.trim().toUpperCase();
  return upper && (ISSUE_KINDS as readonly string[]).includes(upper) ? (upper as IssueKind) : undefined;
}

export interface ParsedTagFlags {
  checked: boolean;
  kind?: IssueKind;
  priority?: Priority;
}

/**
 * Parses up to 3 unique flags before `#`: optional `x` (checked), `b`/`f` (kind), `c`/`h`/`m`/`l` (priority).
 * Returns `null` if any flag category is duplicated or contains an invalid letter.
 */
export function parseTagFlags(raw: string): ParsedTagFlags | null {
  let checked = false;
  let kind: IssueKind | undefined;
  let priority: Priority | undefined;

  for (const ch of raw.toLowerCase()) {
    if (ch === "x") {
      if (checked) return null;
      checked = true;
    } else if (ch === "b" || ch === "f") {
      if (kind) return null;
      kind = ch.toUpperCase() as IssueKind;
    } else if (ch === "c" || ch === "h" || ch === "m" || ch === "l") {
      if (priority) return null;
      priority = ch.toUpperCase() as Priority;
    } else {
      return null;
    }
  }

  return { checked, kind, priority };
}

export function formatIssueTag(
  id: number,
  flags: { checked?: boolean; kind?: IssueKind; priority?: Priority } = {}
): string {
  const prefix = `${flags.checked ? "x" : ""}${flags.kind?.toLowerCase() ?? ""}${flags.priority?.toLowerCase() ?? ""}`;
  return `[${prefix}#${id}]`;
}

export function normalizeFolderPath(folder: string): string {
  return folder.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

export function issueMetaPathForFolder(folder: string): string {
  const norm = normalizeFolderPath(folder);
  return norm ? `${norm}/${ISSUE_META_FILENAME}` : ISSUE_META_FILENAME;
}

export function parseIssueMetadataMap(raw: string): IssueMetadataMap {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: IssueMetadataMap = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!val || typeof val !== "object" || Array.isArray(val)) continue;
      const obj = val as Record<string, unknown>;
      const entry: IssueMetadata = {};
      if (typeof obj.createdAt === "string") entry.createdAt = obj.createdAt;
      if (typeof obj.updatedAt === "string") entry.updatedAt = obj.updatedAt;
      if (typeof obj.completedAt === "string") entry.completedAt = obj.completedAt;
      if (entry.createdAt || entry.updatedAt || entry.completedAt) out[key] = entry;
    }
    return out;
  } catch {
    return {};
  }
}

export function serializeIssueMetadataMap(map: IssueMetadataMap): string {
  const sorted: IssueMetadataMap = {};
  const keys = Object.keys(map).sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
  for (const key of keys) {
    const entry = map[key];
    if (entry && (entry.createdAt || entry.updatedAt || entry.completedAt)) {
      sorted[key] = entry;
    }
  }
  return JSON.stringify(sorted, null, 2) + "\n";
}

export function defaultPrefixForFolder(folder: string): string {
  const normalized = normalizeFolderPath(folder);
  if (!normalized) return "VAULT";
  const last = normalized.split("/").pop() || normalized;
  return last.replace(/[^A-Za-z0-9_-]/g, "") || "ISSUE";
}

export function findTrackerForFile(
  filePath: string,
  trackers: readonly TrackerConfig[]
): TrackerConfig | null {
  const normFile = normalizeFolderPath(filePath).toLowerCase();
  let best: TrackerConfig | null = null;
  let bestLen = -1;

  for (const tracker of trackers) {
    const normFolder = normalizeFolderPath(tracker.folder).toLowerCase();
    const matches =
      normFolder === "" || normFile === normFolder || normFile.startsWith(normFolder + "/");
    if (matches && normFolder.length > bestLen) {
      best = tracker;
      bestLen = normFolder.length;
    }
  }
  return best;
}

export function findTrackerByPrefix(
  prefix: string,
  trackers: readonly TrackerConfig[]
): TrackerConfig | null {
  const target = prefix.trim().toLowerCase();
  return target ? (trackers.find((t) => t.prefix.trim().toLowerCase() === target) ?? null) : null;
}

export function getFencedLines(lines: readonly string[]): Set<number> {
  const fenced = new Set<number>();
  let fenceChar = "";
  for (let i = 0; i < lines.length; i++) {
    const m = FENCE_RE.exec(lines[i]);
    if (m) {
      fenced.add(i);
      if (!fenceChar) fenceChar = m[1][0];
      else if (m[1][0] === fenceChar) fenceChar = "";
    } else if (fenceChar) {
      fenced.add(i);
    }
  }
  return fenced;
}

export function getSectionEnd(
  lines: readonly string[],
  headingLine: number,
  fenced: ReadonlySet<number>
): number | null {
  const hm = /^\s*(#{1,6})\s+/.exec(lines[headingLine] ?? "");
  if (!hm) return null;
  const level = hm[1].length;
  for (let i = headingLine + 1; i < lines.length; i++) {
    if (!fenced.has(i)) {
      const nextH = /^\s*(#{1,6})\s+/.exec(lines[i]);
      if (nextH && nextH[1].length <= level) return i;
    }
  }
  return lines.length;
}

export function extractSectionBody(
  lines: readonly string[],
  lineIdx: number,
  fenced: ReadonlySet<number> = getFencedLines(lines)
): string | undefined {
  const end = getSectionEnd(lines, lineIdx, fenced);
  if (end === null) return undefined;
  return lines.slice(lineIdx + 1, end).join("\n").trim() || undefined;
}

function getIgnoredSpans(line: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  IGNORED_SPAN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = IGNORED_SPAN_RE.exec(line)) !== null) {
    spans.push({ start: m.index, end: m.index + m[0].length });
  }
  return spans;
}

function overlapsAny(
  start: number,
  end: number,
  spans: ReadonlyArray<{ start: number; end: number }>
): boolean {
  return spans.some((s) => start < s.end && end > s.start);
}

export function parseTaskDefinition(line: string): ParsedTaskDefinition | null {
  const taskMatch = TASK_LINE_RE.exec(line);
  const match = taskMatch || BULLET_LINE_RE.exec(line) || HEADING_LINE_RE.exec(line);
  const prefixLen = match ? match[1].length : 0;
  const ignored = getIgnoredSpans(line);

  BRACKET_TAG_RE.lastIndex = prefixLen;
  let m: RegExpExecArray | null;
  while ((m = BRACKET_TAG_RE.exec(line)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (overlapsAny(start, end, ignored)) continue;

    const flags = parseTagFlags(m[1] ?? "");
    const id = Number.parseInt(m[2], 10);
    if (!flags || !Number.isFinite(id)) continue;

    const title = (line.slice(prefixLen, start) + " " + line.slice(end))
      .replace(/\s+/g, " ")
      .replace(/\*\*(.*?)\*\*/g, "$1")
      .replace(/__(.*?)__/g, "$1")
      .trim();

    const boxChecked = taskMatch ? taskMatch[2].toLowerCase() === "x" : false;

    return {
      id,
      kind: flags.kind,
      priority: flags.priority,
      checked: boxChecked || flags.checked,
      hasCheckbox: Boolean(taskMatch),
      title,
      contentStart: prefixLen,
      tagStart: start,
      tagEnd: end,
    };
  }
  return null;
}

export function parseListHeading(line: string): ParsedListTag | null {
  const headingMatch = HEADING_LINE_RE.exec(line);
  if (!headingMatch) return null;
  const prefixLen = headingMatch[1].length;
  const ignored = getIgnoredSpans(line);

  LIST_TAG_RE.lastIndex = prefixLen;
  let m: RegExpExecArray | null;
  while ((m = LIST_TAG_RE.exec(line)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (overlapsAny(start, end, ignored)) continue;

    const title = (line.slice(prefixLen, start) + " " + line.slice(end))
      .replace(/\s+/g, " ")
      .replace(/\*\*(.*?)\*\*/g, "$1")
      .replace(/__(.*?)__/g, "$1")
      .trim();

    return { name: m[1], title, contentStart: prefixLen, tagStart: start, tagEnd: end };
  }
  return null;
}

export function parseFlatListItems(
  lines: readonly string[],
  headingLine: number,
  fenced: ReadonlySet<number> = getFencedLines(lines)
): { start: number; end: number; items: FlatListItem[] } {
  const start = headingLine + 1;
  const sectionEnd = getSectionEnd(lines, headingLine, fenced) ?? start;
  const items: FlatListItem[] = [];
  let i = start;

  while (i < sectionEnd && !fenced.has(i) && TOP_LIST_ITEM_RE.test(lines[i])) {
    const itemStart = i;
    const firstLine = lines[i];
    i++;
    while (i < sectionEnd && !fenced.has(i) && /^\s+\S/.test(lines[i])) {
      i++;
    }
    const def = parseTaskDefinition(firstLine);
    const ref = def ? null : (findIssueReferences(firstLine)[0] ?? null);
    items.push({ start: itemStart, end: i, line: firstLine, def, ref });
  }

  return { start, end: i, items };
}

export function findIssueReferences(
  line: string,
  excludeRange?: { start: number; end: number }
): IssueReferenceMatch[] {
  const ignored = getIgnoredSpans(line);
  const results: IssueReferenceMatch[] = [];

  ISSUE_REF_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ISSUE_REF_RE.exec(line)) !== null) {
    const embed = Boolean(m[1]);
    const prefix = m[2] || undefined;
    const idStr = m[3] || m[4];
    const raw = `${embed ? "!" : ""}${prefix ? `${prefix}#` : "#"}${idStr}`;
    const start = m.index + (m[0].length - raw.length);
    const end = start + raw.length;

    if (overlapsAny(start, end, ignored)) continue;
    if (excludeRange && start < excludeRange.end && end > excludeRange.start) continue;

    const id = Number.parseInt(idStr, 10);
    if (Number.isFinite(id)) results.push({ raw, prefix, id, embed, start, end });
  }
  return results;
}

export function matchAutoMintTrigger(line: string, cursorCh: number): AutoMintMatch | null {
  const before = line.slice(0, cursorCh);
  const ignored = getIgnoredSpans(line);

  if (before.endsWith("[#]")) {
    const start = cursorCh - 3;
    return overlapsAny(start, cursorCh, ignored) ? null : { start, end: cursorCh, prefixCode: "" };
  }

  const m = /\[([chmlbf]{1,2})#$/i.exec(before);
  if (!m) return null;

  const flags = parseTagFlags(m[1]);
  if (!flags) return null;

  const start = cursorCh - m[0].length;
  const end = line[cursorCh] === "]" ? cursorCh + 1 : cursorCh;
  if (overlapsAny(start, end, ignored)) return null;

  const prefixCode = `${flags.kind?.toLowerCase() ?? ""}${flags.priority?.toLowerCase() ?? ""}`;
  return { start, end, prefixCode };
}

export function toggleCheckboxOnLine(line: string): string | null {
  const m = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+.*)$/.exec(line);
  return m ? `${m[1]}${m[2].toLowerCase() === "x" ? " " : "x"}${m[3]}` : null;
}

/**
 * Toggles (or sets) the checked state on any issue line:
 * - On `- [ ]` / `- [x]` lines: toggles the Markdown checkbox (and clears any redundant `x` in the tag).
 * - On non-checkbox lines (headings, bullets, paragraphs): toggles `x` inside `[bm#123]` <-> `[xbm#123]`.
 */
export function setIssueCheckedOnLine(line: string, checked?: boolean): string | null {
  const def = parseTaskDefinition(line);
  if (!def) return null;
  const nextChecked = checked ?? !def.checked;

  if (def.hasCheckbox) {
    const m = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+.*)$/.exec(line);
    if (!m) return null;
    let updated = `${m[1]}${nextChecked ? "x" : " "}${m[3]}`;
    if (!nextChecked) {
      const updatedDef = parseTaskDefinition(updated);
      if (updatedDef) {
        const cleanTag = formatIssueTag(updatedDef.id, {
          kind: updatedDef.kind,
          priority: updatedDef.priority,
        });
        updated = `${updated.slice(0, updatedDef.tagStart)}${cleanTag}${updated.slice(updatedDef.tagEnd)}`;
      }
    }
    return updated;
  }

  const nextTag = formatIssueTag(def.id, {
    checked: nextChecked,
    kind: def.kind,
    priority: def.priority,
  });
  return `${line.slice(0, def.tagStart)}${nextTag}${line.slice(def.tagEnd)}`;
}

export function setSectionCheckboxAtIndex(
  lines: readonly string[],
  headingLine: number,
  targetIndex: number,
  checked: boolean
): string[] | null {
  const fenced = getFencedLines(lines);
  const end = getSectionEnd(lines, headingLine, fenced);
  if (end === null) return null;

  for (let i = headingLine + 1, seen = 0; i < end; i++) {
    if (fenced.has(i)) continue;
    const m = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+.*)$/.exec(lines[i]);
    if (!m) continue;
    if (seen++ === targetIndex) {
      const updated = [...lines];
      updated[i] = `${m[1]}${checked ? "x" : " "}${m[3]}`;
      return updated;
    }
  }
  return null;
}
