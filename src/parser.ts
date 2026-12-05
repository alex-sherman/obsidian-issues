import type { IssueReferenceMatch, MintFormat, TrackerConfig } from "./types";

export interface ParsedTaskDefinition {
  id: number;
  priority?: string;
  checked: boolean;
  title: string;
  tagStart: number;
  tagEnd: number;
  /** True when the ID was inside explicit parentheses like `*(Med, #1104)*` or `(#1104)` */
  isExplicitTag: boolean;
}

const TASK_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[([ xX])\]\s+)(.*)$/;
const BULLET_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+)(.*)$/;
const HEADING_LINE_RE = /^(\s*#{1,6}\s+)(.*)$/;

/**
 * Matches explicit parenthesized issue tags:
 *   *(Med, #1104)*
 *   *(2024, #1106)*
 *   *(Low, 2024, #1108)*
 *   _(Low, #1316)_
 *   (Med, #1104)
 *   *(#1104)*
 *   (#1104)
 */
const EXPLICIT_TAG_RE = /(\*|_)?\((?:([^()#\n]+?)\s*,\s*)?#(\d+)\)\1/g;

/**
 * Matches issue references:
 *   #1104
 *   Xurb#1104
 * Avoids matching inside URLs, HTML entities (&#123;), or hex colors/words.
 */
const ISSUE_REF_RE = /(?:^|[^\w/#&])(?:([A-Za-z][A-Za-z0-9_-]*)#(\d+)|#(\d+))(?![\w#])/g;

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
 * for issue tags/references (inline code spans and markdown link destinations).
 */
export function getIgnoredSpans(line: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];

  // Inline code: `...` or ``...``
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

  // Markdown link URLs: ](...) and bare http(s)://... URLs
  const urlRe = /\]\([^)\s]+\)|https?:\/\/\S+/g;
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
 * Parses a checklist item, bullet item, or heading for an issue definition.
 * - Explicit parenthesized tags (`*(Med, #1104)*`, `*(2024, #1106)*`, `(#1104)`)
 *   are recognized on any list item (checkbox or bullet) or heading.
 * - Unqualified bare `#1104` fallback is only recognized on checkbox task lines
 *   so regular bullets like `- See #1104` remain references.
 */
export function parseTaskDefinition(line: string): ParsedTaskDefinition | null {
  const taskMatch = TASK_LINE_RE.exec(line);
  const bulletMatch = taskMatch ? null : BULLET_LINE_RE.exec(line);
  const headingMatch = taskMatch || bulletMatch ? null : HEADING_LINE_RE.exec(line);

  const match = taskMatch || bulletMatch || headingMatch;
  if (!match) return null;

  const prefixLen = match[1].length;
  const checked = taskMatch ? taskMatch[2].toLowerCase() === "x" : false;
  const ignored = getIgnoredSpans(line);

  // 1. Look for explicit parenthesized tag: *(Med, #1104)*, *(2024, #1106)*, *(#1104)*, (#1104)
  EXPLICIT_TAG_RE.lastIndex = prefixLen;
  let m: RegExpExecArray | null;
  while ((m = EXPLICIT_TAG_RE.exec(line)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (overlapsAny(start, end, ignored)) continue;

    const priority = m[2]?.trim() || undefined;
    const id = Number.parseInt(m[3], 10);
    if (!Number.isFinite(id)) continue;

    return {
      id,
      priority,
      checked,
      title: cleanTaskTitle(line, prefixLen, start, end),
      tagStart: start,
      tagEnd: end,
      isExplicitTag: true,
    };
  }

  // 2. Fallback: unqualified bare #1234 on a checkbox task line only
  if (taskMatch) {
    const refs = findIssueReferences(line);
    const bareRef = refs.find((r) => !r.prefix && r.start >= prefixLen);
    if (bareRef) {
      return {
        id: bareRef.id,
        checked,
        title: cleanTaskTitle(line, prefixLen, bareRef.start, bareRef.end),
        tagStart: bareRef.start,
        tagEnd: bareRef.end,
        isExplicitTag: false,
      };
    }
  }

  return null;
}

/**
 * Finds all issue references (`#1104` or `Xurb#1104`) on a single line,
 * skipping inline code, URLs, and an optional excluded range (e.g. a task's own definition tag).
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

export function formatMintedTag(id: number, format: MintFormat, priority?: string): string {
  const inner = priority ? `${priority}, #${id}` : `#${id}`;
  if (format === "italic-paren") return `*(${inner})*`;
  if (format === "paren") return `(${inner})`;
  return priority ? `*(${inner})*` : `#${id}`;
}

export function isTaskLine(line: string): boolean {
  return TASK_LINE_RE.test(line);
}

/**
 * Computes where to insert a minted issue tag on a line.
 * - On a task line without an existing ID: inserts before ` — ` if present, else at end of line.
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
    const emDashIdx = line.indexOf(" — ", prefixLen);
    if (emDashIdx !== -1) {
      return { ch: emDashIdx, text: ` ${tag}` };
    }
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
