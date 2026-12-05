import type { IssueReferenceMatch, TrackerConfig } from "./types";

export interface ParsedTaskDefinition {
  id: number;
  priority?: string;
  checked: boolean;
  title: string;
  tagStart: number;
  tagEnd: number;
}

export interface AutoMintMatch {
  /** Start/end offsets within the line to replace (including trailing `]` if auto-closed) */
  start: number;
  end: number;
  /** Lowercase priority code (e.g. "m", "h", "l"), or empty string for no priority */
  priorityCode: string;
}

const TASK_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[([ xX])\]\s+)(.*)$/;
const BULLET_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+)(.*)$/;
const HEADING_LINE_RE = /^(\s*#{1,6}\s+)(.*)$/;

/**
 * Matches bracket issue definitions (case-insensitive priority suffix):
 *   [#1234]
 *   [#1234h] / [#1234H]
 *   [#1234m] / [#1234M]
 *   [#1234l] / [#1234L]
 * Negative lookahead avoids matching markdown links like `[#1234](https://...)`.
 */
const BRACKET_TAG_RE = /\[#(\d+)([A-Za-z])?\](?!\()/g;

/**
 * Matches issue references:
 *   #1104
 *   Xurb#1104
 * Avoids matching inside URLs, HTML entities (&#123;), or words.
 */
const ISSUE_REF_RE = /(?:^|[^\w/#&])(?:([A-Za-z][A-Za-z0-9_-]*)#(\d+)|#(\d+))(?![\w#])/g;

const DEFAULT_PRIORITIES = ["High", "Med", "Low"] as const;

export function expandPriorityCode(
  code: string | undefined,
  priorities: readonly string[] = DEFAULT_PRIORITIES
): string | undefined {
  if (!code) return undefined;
  const letter = code.trim().toLowerCase();
  if (!letter) return undefined;
  return (
    priorities.find((p) => shortenPriorityCode(p) === letter) ??
    code.trim().toUpperCase()
  );
}

export function shortenPriorityCode(priority: string | undefined): string {
  if (!priority) return "";
  const trimmed = priority.trim();
  return trimmed ? trimmed[0].toLowerCase() : "";
}

export function normalizeFolderPath(folder: string): string {
  return folder.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

export function defaultPrefixForFolder(folder: string): string {
  const normalized = normalizeFolderPath(folder);
  if (!normalized) return "VAULT";
  const last = normalized.split("/").pop() || normalized;
  const cleaned = last.replace(/[^A-Za-z0-9_-]/g, "");
  return cleaned || "ISSUE";
}

/**
 * Returns the most specific (longest folder path) tracker that contains `filePath`.
 */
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
      normFolder === "" ||
      normFile === normFolder ||
      normFile.startsWith(normFolder + "/");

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
  if (!target) return null;
  return trackers.find((t) => t.prefix.trim().toLowerCase() === target) ?? null;
}

/**
 * Computes character ranges on a single line that should be ignored when scanning
 * for issue tags/references (inline code spans and markdown links/URLs).
 */
export function getIgnoredSpans(line: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];

  let i = 0;
  while (i < line.length) {
    if (line[i] === "`") {
      let ticks = 0;
      while (i + ticks < line.length && line[i + ticks] === "`") ticks++;
      const closeIdx = line.indexOf("`".repeat(ticks), i + ticks);
      if (closeIdx !== -1) {
        spans.push({ start: i, end: closeIdx + ticks });
        i = closeIdx + ticks;
        continue;
      }
      i += ticks;
    } else {
      i++;
    }
  }

  const urlRe = /\[[^\]]*\]\([^)\s]+\)|https?:\/\/\S+/g;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(line)) !== null) {
    spans.push({ start: m.index, end: m.index + m[0].length });
  }

  return spans;
}

function overlapsAny(
  start: number,
  end: number,
  spans: ReadonlyArray<{ start: number; end: number }>
): boolean {
  for (const span of spans) {
    if (start < span.end && end > span.start) return true;
  }
  return false;
}

function cleanTaskTitle(line: string, prefixLen: number, tagStart: number, tagEnd: number): string {
  const before = line.slice(prefixLen, tagStart);
  const after = line.slice(tagEnd);
  return (before + " " + after)
    .replace(/\s+/g, " ")
    .replace(/\s+([—–,.;:])/g, " $1")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .trim();
}

/**
 * Parses a checklist item, bullet item, or heading for a `[#1234]` / `[#1234m]` definition.
 */
export function parseTaskDefinition(
  line: string,
  priorities: readonly string[] = DEFAULT_PRIORITIES
): ParsedTaskDefinition | null {
  const taskMatch = TASK_LINE_RE.exec(line);
  const match = taskMatch || BULLET_LINE_RE.exec(line) || HEADING_LINE_RE.exec(line);
  if (!match) return null;

  const prefixLen = match[1].length;
  const checked = taskMatch ? taskMatch[2].toLowerCase() === "x" : false;
  const ignored = getIgnoredSpans(line);

  BRACKET_TAG_RE.lastIndex = prefixLen;
  let m: RegExpExecArray | null;
  while ((m = BRACKET_TAG_RE.exec(line)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (overlapsAny(start, end, ignored)) continue;

    const id = Number.parseInt(m[1], 10);
    if (!Number.isFinite(id)) continue;

    return {
      id,
      priority: expandPriorityCode(m[2], priorities),
      checked,
      title: cleanTaskTitle(line, prefixLen, start, end),
      tagStart: start,
      tagEnd: end,
    };
  }

  return null;
}

/**
 * Finds all issue references (`#1104` or `Xurb#1104`) on a single line,
 * skipping inline code, URLs, and an optional excluded range.
 */
export function findIssueReferences(
  line: string,
  excludeRange?: { start: number; end: number }
): IssueReferenceMatch[] {
  const ignored = getIgnoredSpans(line);
  const results: IssueReferenceMatch[] = [];

  ISSUE_REF_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ISSUE_REF_RE.exec(line)) !== null) {
    const fullMatch = m[0];
    const prefix = m[1] || undefined;
    const idStr = m[2] || m[3];
    const token = prefix ? `${prefix}#${idStr}` : `#${idStr}`;
    const start = m.index + (fullMatch.length - token.length);
    const end = start + token.length;

    if (overlapsAny(start, end, ignored)) continue;
    if (excludeRange && start < excludeRange.end && end > excludeRange.start) continue;

    const id = Number.parseInt(idStr, 10);
    if (!Number.isFinite(id)) continue;

    results.push({ raw: token, prefix, id, start, end });
  }

  return results;
}

export function formatMintedTag(id: number, priority?: string): string {
  return `[#${id}${shortenPriorityCode(priority)}]`;
}

export function isTaskLine(line: string): boolean {
  return TASK_LINE_RE.test(line);
}

/**
 * Computes where to insert a minted `[#1234m]` tag on a line.
 * - On a list/task line without an existing ID: appends at the end of the line.
 * - Otherwise: inserts at the cursor position.
 */
export function computeMintInsertion(
  line: string,
  cursorCh: number,
  tag: string
): { ch: number; text: string } {
  const listMatch = TASK_LINE_RE.exec(line) || BULLET_LINE_RE.exec(line);
  if (listMatch && !parseTaskDefinition(line)) {
    const prefixLen = listMatch[1].length;
    const trimmedLen = line.trimEnd().length;
    const needsSpace = trimmedLen > prefixLen && !/\s$/.test(line.slice(0, trimmedLen));
    return { ch: trimmedLen, text: needsSpace ? ` ${tag}` : tag };
  }

  const before = line.slice(0, cursorCh);
  const after = line.slice(cursorCh);
  const padLeft = before.length > 0 && !/[\s(\[]$/.test(before) ? " " : "";
  const padRight = after.length > 0 && !/^[\s).,;:!?\]—–]/.test(after) ? " " : "";
  return { ch: cursorCh, text: `${padLeft}${tag}${padRight}` };
}

/**
 * Detects an auto-mint trigger right before the cursor:
 * - `[#m`, `[#h`, `[#l` (case-insensitive, matching configured priority initials)
 * - `[#]` (no priority)
 * Consumes an immediately following `]` if Obsidian auto-closed the bracket.
 */
export function matchAutoMintTrigger(
  line: string,
  cursorCh: number,
  priorities: readonly string[]
): AutoMintMatch | null {
  const before = line.slice(0, cursorCh);
  const ignored = getIgnoredSpans(line);

  // 1. `[#]` typed (with or without auto-closed bracket)
  if (before.endsWith("[#]")) {
    const start = cursorCh - 3;
    if (overlapsAny(start, cursorCh, ignored)) return null;
    return { start, end: cursorCh, priorityCode: "" };
  }

  // 2. `[#<letter>` matching a priority initial (case-insensitive)
  const m = /\[#([A-Za-z])$/.exec(before);
  if (!m) return null;

  const letter = m[1].toLowerCase();
  const validCodes = new Set(priorities.map((p) => shortenPriorityCode(p)).filter(Boolean));
  if (!validCodes.has(letter)) return null;

  const start = cursorCh - 3;
  const end = line[cursorCh] === "]" ? cursorCh + 1 : cursorCh;
  if (overlapsAny(start, end, ignored)) return null;

  return { start, end, priorityCode: letter };
}
