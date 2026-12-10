import type { TFile, Vault } from "obsidian";
import {
  extractSectionBody,
  findTrackerByPrefix,
  findTrackerForFile,
  getFencedLines,
  normalizeFolderPath,
  parseTaskDefinition,
  PRIORITIES,
  type IssueDefinition,
  type TrackerConfig,
} from "./parser";

export type StatusFilter = "open" | "done" | "all";
export type SortMode = "id-desc" | "id-asc" | "priority" | "file";

export interface IssueQueryOptions {
  statuses?: ReadonlySet<"open" | "done">;
  kinds?: ReadonlySet<string>;
  priorities?: ReadonlySet<string>;
  search: string;
  sort: SortMode;
}

export function filterAndSortIssues(
  issues: readonly IssueDefinition[],
  opts: IssueQueryOptions
): IssueDefinition[] {
  const q = opts.search.trim().toLowerCase();
  const rank = (p?: string) => {
    const idx = p ? PRIORITIES.findIndex((o) => o.toLowerCase() === p.toLowerCase()) : -1;
    return idx === -1 ? PRIORITIES.length : idx;
  };

  return issues
    .filter((issue) => {
      if (opts.statuses && opts.statuses.size > 0) {
        const st = issue.checked ? "done" : "open";
        if (!opts.statuses.has(st)) return false;
      }
      if (opts.priorities && opts.priorities.size > 0) {
        if (!issue.priority || !opts.priorities.has(issue.priority.toUpperCase())) return false;
      }
      if (opts.kinds && opts.kinds.size > 0) {
        if (!issue.kind || !opts.kinds.has(issue.kind.toUpperCase())) return false;
      }
      if (q) {
        const hay = `${issue.prefix}#${issue.id} #${issue.id} ${issue.kind ?? ""} ${issue.priority ?? ""} ${issue.title} ${issue.filePath}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (opts.sort === "id-asc") return a.id - b.id;
      if (opts.sort === "id-desc") return b.id - a.id;
      if (opts.sort === "priority") return rank(a.priority) - rank(b.priority) || b.id - a.id;
      return a.filePath.localeCompare(b.filePath) || a.line - b.line;
    });
}

export class IssueIndex {
  private byFile = new Map<string, IssueDefinition[]>();
  private byTracker = new Map<string, Map<number, IssueDefinition>>();
  private listeners = new Set<() => void>();

  constructor(
    private vault: Vault,
    private getTrackers: () => TrackerConfig[]
  ) {}

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitChange(): void {
    for (const listener of this.listeners) listener();
  }

  async rebuildAll(): Promise<void> {
    this.byFile.clear();
    const trackers = this.getTrackers();
    await Promise.all(
      this.vault.getMarkdownFiles().map(async (file) => {
        const tracker = findTrackerForFile(file.path, trackers);
        if (tracker) this.indexContent(file.path, await this.vault.cachedRead(file), tracker);
      })
    );
    this.rebuildTrackerLookup();
  }

  async updateFile(file: TFile): Promise<void> {
    const tracker = findTrackerForFile(file.path, this.getTrackers());
    if (!tracker) {
      if (this.byFile.delete(file.path)) this.rebuildTrackerLookup();
      return;
    }
    this.indexContent(file.path, await this.vault.cachedRead(file), tracker);
    this.rebuildTrackerLookup();
  }

  removeFile(filePath: string): void {
    if (this.byFile.delete(filePath)) this.rebuildTrackerLookup();
  }

  async renameFile(file: TFile, oldPath: string): Promise<void> {
    this.byFile.delete(oldPath);
    await this.updateFile(file);
  }

  private indexContent(filePath: string, content: string, tracker: TrackerConfig): void {
    const lines = content.split(/\r?\n/);
    const fenced = getFencedLines(lines);
    const entries: IssueDefinition[] = [];
    const folder = normalizeFolderPath(tracker.folder);

    for (let i = 0; i < lines.length; i++) {
      if (fenced.has(i)) continue;
      const parsed = parseTaskDefinition(lines[i]);
      if (parsed) {
        const body = extractSectionBody(lines, i, fenced);
        entries.push({
          trackerFolder: folder,
          prefix: tracker.prefix,
          filePath,
          line: i,
          ...parsed,
          ...(body ? { body } : {}),
        });
      }
    }

    if (entries.length > 0) this.byFile.set(filePath, entries);
    else this.byFile.delete(filePath);
  }

  private rebuildTrackerLookup(): void {
    this.byTracker.clear();
    for (const entries of this.byFile.values()) {
      for (const def of entries) {
        const key = def.trackerFolder.toLowerCase();
        let map = this.byTracker.get(key);
        if (!map) {
          map = new Map();
          this.byTracker.set(key, map);
        }
        if (!map.has(def.id)) map.set(def.id, def);
      }
    }
    this.emitChange();
  }

  resolve(id: number, sourceFilePath: string, prefix?: string): IssueDefinition | null {
    const trackers = this.getTrackers();
    const tracker = prefix
      ? findTrackerByPrefix(prefix, trackers)
      : findTrackerForFile(sourceFilePath, trackers);
    return tracker ? (this.byTracker.get(normalizeFolderPath(tracker.folder).toLowerCase())?.get(id) ?? null) : null;
  }

  getMaxIdForFolder(folder: string): number {
    const map = this.byTracker.get(normalizeFolderPath(folder).toLowerCase());
    return map ? Math.max(0, ...map.keys()) : 0;
  }

  getCountForFolder(folder: string): number {
    return this.byTracker.get(normalizeFolderPath(folder).toLowerCase())?.size ?? 0;
  }

  getIssuesForFolder(folder?: string): IssueDefinition[] {
    if (folder !== undefined) {
      const map = this.byTracker.get(normalizeFolderPath(folder).toLowerCase());
      return map ? Array.from(map.values()) : [];
    }
    return Array.from(this.byTracker.values()).flatMap((m) => Array.from(m.values()));
  }

  allocateNextId(tracker: TrackerConfig): number {
    const next = Math.max(tracker.nextId, this.getMaxIdForFolder(tracker.folder) + 1, 1);
    tracker.nextId = next + 1;
    return next;
  }
}
