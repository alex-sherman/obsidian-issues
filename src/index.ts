import type { TFile, Vault } from "obsidian";
import {
  findTrackerByPrefix,
  findTrackerForFile,
  normalizeFolderPath,
  parseTaskDefinition,
} from "./parser";
import type { IssueDefinition, TrackerConfig } from "./types";

interface IndexedEntry {
  def: IssueDefinition;
  isExplicitTag: boolean;
}

/**
 * Maintains an in-memory index of all issue definitions across configured tracker folders.
 * Keyed by normalized tracker folder -> issue ID -> definition.
 */
export class IssueIndex {
  /** filePath -> definitions found in that file */
  private byFile = new Map<string, IndexedEntry[]>();
  /** normalizedFolder (lowercase) -> Map<issueId, IndexedEntry> */
  private byTracker = new Map<string, Map<number, IndexedEntry>>();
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
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Isolate listener failures
      }
    }
  }

  /**
   * Re-indexes every markdown file inside configured tracker folders.
   */
  async rebuildAll(): Promise<void> {
    this.byFile.clear();
    this.byTracker.clear();

    const trackers = this.getTrackers();
    if (trackers.length === 0) {
      this.emitChange();
      return;
    }

    const files = this.vault.getMarkdownFiles();
    await Promise.all(
      files.map(async (file) => {
        const tracker = findTrackerForFile(file.path, trackers);
        if (!tracker) return;
        const content = await this.vault.cachedRead(file);
        this.indexContent(file.path, content, tracker);
      })
    );

    this.rebuildTrackerLookup();
    this.emitChange();
  }

  async updateFile(file: TFile): Promise<void> {
    const tracker = findTrackerForFile(file.path, this.getTrackers());
    if (!tracker) {
      if (this.byFile.delete(file.path)) {
        this.rebuildTrackerLookup();
        this.emitChange();
      }
      return;
    }

    const content = await this.vault.cachedRead(file);
    this.indexContent(file.path, content, tracker);
    this.rebuildTrackerLookup();
    this.emitChange();
  }

  removeFile(filePath: string): void {
    if (this.byFile.delete(filePath)) {
      this.rebuildTrackerLookup();
      this.emitChange();
    }
  }

  async renameFile(file: TFile, oldPath: string): Promise<void> {
    this.byFile.delete(oldPath);
    await this.updateFile(file);
  }

  private indexContent(filePath: string, content: string, tracker: TrackerConfig): void {
    const lines = content.split(/\r?\n/);
    const entries: IndexedEntry[] = [];
    let inFence = false;
    let fenceChar = "";

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
      if (fenceMatch) {
        if (!inFence) {
          inFence = true;
          fenceChar = fenceMatch[1][0];
        } else if (fenceMatch[1][0] === fenceChar) {
          inFence = false;
          fenceChar = "";
        }
        continue;
      }
      if (inFence) continue;

      const parsed = parseTaskDefinition(line);
      if (!parsed) continue;

      entries.push({
        isExplicitTag: parsed.isExplicitTag,
        def: {
          trackerFolder: normalizeFolderPath(tracker.folder),
          prefix: tracker.prefix,
          id: parsed.id,
          priority: parsed.priority,
          filePath,
          line: i,
          title: parsed.title,
          checked: parsed.checked,
          rawLine: line,
          tagStart: parsed.tagStart,
          tagEnd: parsed.tagEnd,
        },
      });
    }

    if (entries.length > 0) {
      this.byFile.set(filePath, entries);
    } else {
      this.byFile.delete(filePath);
    }
  }

  private rebuildTrackerLookup(): void {
    this.byTracker.clear();

    for (const entries of this.byFile.values()) {
      for (const entry of entries) {
        const key = entry.def.trackerFolder.toLowerCase();
        let map = this.byTracker.get(key);
        if (!map) {
          map = new Map<number, IndexedEntry>();
          this.byTracker.set(key, map);
        }

        const existing = map.get(entry.def.id);
        // Prefer explicit parenthesized tags over bare #ID matches
        if (!existing || (!existing.isExplicitTag && entry.isExplicitTag)) {
          map.set(entry.def.id, entry);
        }
      }
    }
  }

  /**
   * Resolves an issue reference (`#1104` or `Xurb#1104`) from `sourceFilePath`.
   */
  resolve(id: number, sourceFilePath: string, prefix?: string): IssueDefinition | null {
    const trackers = this.getTrackers();
    const tracker = prefix
      ? findTrackerByPrefix(prefix, trackers)
      : findTrackerForFile(sourceFilePath, trackers);

    if (!tracker) return null;

    const key = normalizeFolderPath(tracker.folder).toLowerCase();
    return this.byTracker.get(key)?.get(id)?.def ?? null;
  }

  /**
   * Returns the highest existing issue ID in a given tracker folder, or 0 if none exist.
   */
  getMaxIdForFolder(folder: string): number {
    const key = normalizeFolderPath(folder).toLowerCase();
    const map = this.byTracker.get(key);
    if (!map) return 0;

    let max = 0;
    for (const id of map.keys()) {
      if (id > max) max = id;
    }
    return max;
  }

  getCountForFolder(folder: string): number {
    const key = normalizeFolderPath(folder).toLowerCase();
    return this.byTracker.get(key)?.size ?? 0;
  }

  /**
   * Returns all indexed issues for a specific tracker folder, or across all folders when omitted.
   */
  getIssuesForFolder(folder?: string): IssueDefinition[] {
    if (folder !== undefined) {
      const key = normalizeFolderPath(folder).toLowerCase();
      const map = this.byTracker.get(key);
      return map ? Array.from(map.values(), (e) => e.def) : [];
    }

    const all: IssueDefinition[] = [];
    for (const map of this.byTracker.values()) {
      for (const entry of map.values()) {
        all.push(entry.def);
      }
    }
    return all;
  }

  /**
   * Returns the definition on a specific file + line, if any.
   */
  getDefinitionAtLine(filePath: string, line: number): IssueDefinition | null {
    const entries = this.byFile.get(filePath);
    if (!entries) return null;
    return entries.find((e) => e.def.line === line)?.def ?? null;
  }

  /**
   * Allocates and returns the next monotonically increasing issue ID for `tracker`.
   */
  allocateNextId(tracker: TrackerConfig): number {
    const maxExisting = this.getMaxIdForFolder(tracker.folder);
    const next = Math.max(tracker.nextId, maxExisting + 1, 1);
    tracker.nextId = next + 1;
    return next;
  }
}
