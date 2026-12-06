export interface TrackerConfig {
  folder: string;
  prefix: string;
  nextId: number;
}

export interface IssuesPluginSettings {
  trackers: TrackerConfig[];
  priorities: string[];
}

export const DEFAULT_SETTINGS: IssuesPluginSettings = {
  trackers: [],
  priorities: ["High", "Med", "Low"],
};

export interface IssueDefinition {
  trackerFolder: string;
  prefix: string;
  id: number;
  priority?: string;
  filePath: string;
  line: number;
  title: string;
  checked: boolean;
  tagStart: number;
  tagEnd: number;
}

export interface IssueReferenceMatch {
  raw: string;
  prefix?: string;
  id: number;
  start: number;
  end: number;
}

export interface ParsedTaskDefinition {
  id: number;
  priority?: string;
  checked: boolean;
  title: string;
  tagStart: number;
  tagEnd: number;
}

export interface AutoMintMatch {
  start: number;
  end: number;
  priorityCode: string;
}

const TASK_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[([ xX])\]\s+)(.*)$/;
const BULLET_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+)(.*)$/;
const HEADING_LINE_RE = /^(\s*#{1,6}\s+)(.*)$/;
const BRACKET_TAG_RE = /\[#(\d+)([A-Za-z])?\](?!\()/g;
const ISSUE_REF_RE = /(?:^|[^\w/#&])(?:([A-Za-z][A-Za-z0-9_-]*)#(\d+)|#(\d+))(?![\w#])/g;
const IGNORED_SPAN_RE = /`+[^`]*`+|\[[^\]]*\]\([^)\s]+\)|https?:\/\/\S+/g;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;

export function shortenPriorityCode(priority: string | undefined): string {
  const trimmed = priority?.trim();
  return trimmed ? trimmed[0].toLowerCase() : "";
}

export function expandPriorityCode(
  code: string | undefined,
  priorities: readonly string[] = DEFAULT_SETTINGS.priorities
): string | undefined {
  const letter = code?.trim().toLowerCase();
  if (!letter) return undefined;
  return (
    priorities.find((p) => shortenPriorityCode(p) === letter) ??
    letter.toUpperCase()
  );
}

export function normalizeFolderPath(folder: string): string {
  return folder.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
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

export function parseTaskDefinition(
  line: string,
  priorities: readonly string[] = DEFAULT_SETTINGS.priorities
): ParsedTaskDefinition | null {
  const taskMatch = TASK_LINE_RE.exec(line);
  const match = taskMatch || BULLET_LINE_RE.exec(line) || HEADING_LINE_RE.exec(line);
  if (!match) return null;

  const prefixLen = match[1].length;
  const ignored = getIgnoredSpans(line);

  BRACKET_TAG_RE.lastIndex = prefixLen;
  let m: RegExpExecArray | null;
  while ((m = BRACKET_TAG_RE.exec(line)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (overlapsAny(start, end, ignored)) continue;

    const id = Number.parseInt(m[1], 10);
    if (!Number.isFinite(id)) continue;

    const title = (line.slice(prefixLen, start) + " " + line.slice(end))
      .replace(/\s+/g, " ")
      .replace(/\*\*(.*?)\*\*/g, "$1")
      .replace(/__(.*?)__/g, "$1")
      .trim();

    return {
      id,
      priority: expandPriorityCode(m[2], priorities),
      checked: taskMatch ? taskMatch[2].toLowerCase() === "x" : false,
      title,
      tagStart: start,
      tagEnd: end,
    };
  }
  return null;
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
    const prefix = m[1] || undefined;
    const idStr = m[2] || m[3];
    const raw = prefix ? `${prefix}#${idStr}` : `#${idStr}`;
    const start = m.index + (m[0].length - raw.length);
    const end = start + raw.length;

    if (overlapsAny(start, end, ignored)) continue;
    if (excludeRange && start < excludeRange.end && end > excludeRange.start) continue;

    const id = Number.parseInt(idStr, 10);
    if (Number.isFinite(id)) results.push({ raw, prefix, id, start, end });
  }
  return results;
}

export function matchAutoMintTrigger(
  line: string,
  cursorCh: number,
  priorities: readonly string[]
): AutoMintMatch | null {
  const before = line.slice(0, cursorCh);
  const ignored = getIgnoredSpans(line);

  if (before.endsWith("[#]")) {
    const start = cursorCh - 3;
    return overlapsAny(start, cursorCh, ignored) ? null : { start, end: cursorCh, priorityCode: "" };
  }

  const m = /\[#([A-Za-z])$/.exec(before);
  if (!m) return null;

  const letter = m[1].toLowerCase();
  if (!priorities.some((p) => shortenPriorityCode(p) === letter)) return null;

  const start = cursorCh - 3;
  const end = line[cursorCh] === "]" ? cursorCh + 1 : cursorCh;
  return overlapsAny(start, end, ignored) ? null : { start, end, priorityCode: letter };
}
