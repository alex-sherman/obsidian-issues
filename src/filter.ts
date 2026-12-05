import type { IssueDefinition } from "./types";

export type StatusFilter = "open" | "done" | "all";
export type SortMode = "id-desc" | "id-asc" | "priority" | "file";

export interface IssueQueryOptions {
  status: StatusFilter;
  priority: string; // "" for all
  search: string;
  sort: SortMode;
  /** Configured priority order (highest first) */
  priorityOrder: readonly string[];
}

function priorityRank(priority: string | undefined, order: readonly string[]): number {
  if (!priority) return order.length + 1;
  const first = (priority.split(",")[0] ?? priority).trim().toLowerCase();
  const idx = order.findIndex((p) => p.trim().toLowerCase() === first);
  return idx === -1 ? order.length : idx;
}

export function filterAndSortIssues(
  issues: readonly IssueDefinition[],
  opts: IssueQueryOptions
): IssueDefinition[] {
  const q = opts.search.trim().toLowerCase();
  const prioFilter = opts.priority.trim().toLowerCase();

  const filtered = issues.filter((issue) => {
    if (opts.status === "open" && issue.checked) return false;
    if (opts.status === "done" && !issue.checked) return false;

    if (prioFilter) {
      const issuePrio = (issue.priority ?? "").trim().toLowerCase();
      const firstToken = (issuePrio.split(",")[0] ?? "").trim();
      if (issuePrio !== prioFilter && firstToken !== prioFilter) return false;
    }

    if (q) {
      const haystack = `${issue.prefix}#${issue.id} #${issue.id} ${issue.priority ?? ""} ${issue.title} ${issue.filePath}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });

  filtered.sort((a, b) => {
    switch (opts.sort) {
      case "id-asc":
        return a.id - b.id;
      case "id-desc":
        return b.id - a.id;
      case "priority": {
        const diff =
          priorityRank(a.priority, opts.priorityOrder) -
          priorityRank(b.priority, opts.priorityOrder);
        return diff !== 0 ? diff : b.id - a.id;
      }
      case "file": {
        const fileCmp = a.filePath.localeCompare(b.filePath);
        return fileCmp !== 0 ? fileCmp : a.line - b.line;
      }
    }
  });

  return filtered;
}

export function toggleCheckboxOnLine(line: string): string | null {
  const m = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+.*)$/.exec(line);
  if (!m) return null;
  const nextChar = m[2].toLowerCase() === "x" ? " " : "x";
  return `${m[1]}${nextChar}${m[3]}`;
}

export function setCheckboxOnLine(line: string, checked: boolean): string | null {
  const m = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+.*)$/.exec(line);
  if (!m) return null;
  return `${m[1]}${checked ? "x" : " "}${m[3]}`;
}

/**
 * Returns the character index of the checkbox state character (` ` or `x`) on a task line,
 * or -1 if the line is not a task line.
 */
export function getCheckboxCharIndex(line: string): number {
  const m = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+)/.exec(line);
  return m ? m[1].length : -1;
}
