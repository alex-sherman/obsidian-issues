import type { TFile, Vault } from "obsidian";
import {
  extractSectionBody,
  findTrackerByPrefix,
  findTrackerForFile,
  getFencedLines,
  issueMetaPathForFolder,
  normalizeFolderPath,
  parseIssueMetadataMap,
  parseTaskDefinition,
  PRIORITIES,
  serializeIssueMetadataMap,
  type IssueDefinition,
  type IssueMetadataMap,
  type IssuesPluginSettings,
  type TrackerConfig,
} from "./parser";

export type StatusFilter = "open" | "done" | "all";
export type SortMode = "id-desc" | "id-asc" | "priority" | "file" | "completed-desc";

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
      if (opts.sort === "completed-desc") {
        return (b.completedAt ?? "").localeCompare(a.completedAt ?? "") || b.id - a.id;
      }
      return a.filePath.localeCompare(b.filePath) || a.line - b.line;
    });
}

export class IssueIndex {
  private byFile = new Map<string, IssueDefinition[]>();
  private byTracker = new Map<string, Map<number, IssueDefinition>>();
  private metaByTracker = new Map<string, IssueMetadataMap>();
  private listeners = new Set<() => void>();

  constructor(
    private vault: Vault,
    private getTrackers: () => TrackerConfig[]
  ) {}

  private async loadMetaForFolder(folder: string): Promise<IssueMetadataMap> {
    const key = normalizeFolderPath(folder).toLowerCase();
    const adapter = this.vault.adapter;
    if (!adapter) {
      const existing = this.metaByTracker.get(key) ?? {};
      this.metaByTracker.set(key, existing);
      return existing;
    }
    const metaPath = issueMetaPathForFolder(folder);
    const map = (await adapter.exists(metaPath))
      ? parseIssueMetadataMap(await adapter.read(metaPath))
      : {};
    this.metaByTracker.set(key, map);
    return map;
  }

  private async saveMetaForFolder(folder: string, map: IssueMetadataMap): Promise<void> {
    const key = normalizeFolderPath(folder).toLowerCase();
    this.metaByTracker.set(key, map);
    const adapter = this.vault.adapter;
    if (!adapter) return;
    await adapter.write(issueMetaPathForFolder(folder), serializeIssueMetadataMap(map));
  }

  async recordCreated(folder: string, id: number): Promise<void> {
    const map = await this.loadMetaForFolder(folder);
    const key = String(id);
    if (!map[key]?.createdAt) {
      map[key] = { ...map[key], createdAt: new Date().toISOString() };
      await this.saveMetaForFolder(folder, map);
      this.rebuildTrackerLookup();
    }
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitChange(): void {
    for (const listener of this.listeners) listener();
  }

  async rebuildAll(): Promise<void> {
    this.byFile.clear();
    this.metaByTracker.clear();
    const trackers = this.getTrackers();
    await Promise.all([
      ...trackers.map((t) => this.loadMetaForFolder(t.folder)),
      ...this.vault.getMarkdownFiles().map(async (file) => {
        const tracker = findTrackerForFile(file.path, trackers);
        if (tracker) this.indexContent(file.path, await this.vault.cachedRead(file), tracker);
      }),
    ]);
    this.rebuildTrackerLookup();
  }

  async updateFile(file: TFile): Promise<void> {
    const tracker = findTrackerForFile(file.path, this.getTrackers());
    if (!tracker) {
      if (this.byFile.delete(file.path)) this.rebuildTrackerLookup();
      return;
    }

    const prevById = new Map((this.byFile.get(file.path) ?? []).map((d) => [d.id, d]));
    this.indexContent(file.path, await this.vault.cachedRead(file), tracker);

    const nextEntries = this.byFile.get(file.path) ?? [];
    const meta = await this.loadMetaForFolder(tracker.folder);
    const now = new Date().toISOString();
    const nowMs = Date.now();
    const isFresh = (iso?: string) => iso !== undefined && nowMs - Date.parse(iso) < 5000;
    let metaDirty = false;

    for (const next of nextEntries) {
      const prev = prevById.get(next.id);
      if (!prev) continue;

      const key = String(next.id);
      const entry = { ...(meta[key] ?? {}) };
      let entryChanged = false;

      if (prev.checked !== next.checked) {
        if (next.checked) {
          if (!isFresh(entry.completedAt)) {
            entry.completedAt = now;
            entry.updatedAt = now;
            entryChanged = true;
          }
        } else {
          if (entry.completedAt) {
            delete entry.completedAt;
            entry.updatedAt = now;
            entryChanged = true;
          }
        }
      } else if (
        prev.title !== next.title ||
        prev.kind !== next.kind ||
        prev.priority !== next.priority ||
        prev.body !== next.body
      ) {
        if (!isFresh(entry.updatedAt)) {
          entry.updatedAt = now;
          entryChanged = true;
        }
      }

      if (entryChanged) {
        meta[key] = entry;
        metaDirty = true;
      }
    }

    if (metaDirty) {
      await this.saveMetaForFolder(tracker.folder, meta);
    }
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
        const meta = this.metaByTracker.get(key)?.[String(def.id)];
        def.createdAt = meta?.createdAt;
        def.updatedAt = meta?.updatedAt;
        def.completedAt = meta?.completedAt;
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

  getMaxId(): number {
    let max = 0;
    for (const map of this.byTracker.values()) {
      for (const id of map.keys()) {
        if (id > max) max = id;
      }
    }
    return max;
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

  allocateNextId(settings: IssuesPluginSettings): number {
    const next = Math.max(settings.nextId, this.getMaxId() + 1, 1);
    settings.nextId = next + 1;
    return next;
  }
}
