import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";
import { filterAndSortIssues, type SortMode, type StatusFilter } from "../src/index";
import {
  defaultPrefixForFolder,
  expandKindCode,
  expandPriorityCode,
  extractSectionBody,
  findTrackerForFile,
  formatIssueTag,
  getFencedLines,
  getSectionEnd,
  ISSUE_META_FILENAME,
  normalizeFolderPath,
  parseFlatListItems,
  parseIssueMetadataMap,
  parseListHeading,
  parseTaskDefinition,
  serializeIssueMetadataMap,
  setIssueCheckedOnLine,
  type FlatListItem,
  type IssueDefinition,
  type IssueKind,
  type IssueMetadata,
  type IssueMetadataMap,
  type IssuesPluginSettings,
  type Priority,
  type TrackerConfig,
} from "../src/parser";

export interface ProjectStoreOptions {
  vaultPath: string;
  project: string;
  vaultName?: string;
}

export interface IssueRecord {
  ref: string;
  id: number;
  kind?: IssueKind;
  priority?: Priority;
  checked: boolean;
  hasCheckbox: boolean;
  title: string;
  /** Path relative to the project folder (e.g. "Backlog.md") */
  file: string;
  /** 1-based line number */
  line: number;
  createdAt?: string;
  updatedAt?: string;
  completedAt?: string;
  uri: string;
  link: string;
}

export interface IssueDetailRecord extends IssueRecord {
  /** Indented sub-bullets / notes directly under this issue */
  details: string[];
}

export interface ListItemRecord {
  index: number;
  type: "definition" | "reference" | "other";
  line: number;
  raw: string;
  ref?: string;
  id?: number;
  issue?: IssueRecord;
}

export interface ListSummaryRecord {
  name: string;
  tag: string;
  title: string;
  file: string;
  line: number;
  itemCount: number;
}

export interface ListDetailRecord extends ListSummaryRecord {
  items: ListItemRecord[];
}

interface ScannedList {
  name: string;
  title: string;
  file: string;
  absPath: string;
  line: number;
  start: number;
  end: number;
  items: FlatListItem[];
}

export class ProjectIssueStore {
  readonly vaultPath: string;
  readonly vaultName: string;
  readonly projectFolder: string;
  readonly projectRoot: string;
  readonly prefix: string;
  private readonly dataJsonPath: string;
  private readonly metaPath: string;

  constructor(opts: ProjectStoreOptions) {
    this.vaultPath = resolve(opts.vaultPath);
    this.vaultName = (opts.vaultName || basename(this.vaultPath)).trim();
    this.dataJsonPath = join(this.vaultPath, ".obsidian", "plugins", "obsidian-issues", "data.json");

    const tracker = this.resolveTracker(opts.project);
    this.projectFolder = normalizeFolderPath(tracker.folder);
    this.prefix = tracker.prefix;
    this.projectRoot = resolve(this.vaultPath, this.projectFolder);
    this.metaPath = join(this.projectRoot, ISSUE_META_FILENAME);

    if (!this.isInside(this.vaultPath, this.projectRoot)) {
      throw new Error(`Project folder "${this.projectFolder}" escapes vault root.`);
    }
  }

  private resolveTracker(project: string): TrackerConfig {
    const target = normalizeFolderPath(project).toLowerCase();
    const saved = this.readDataJson();
    const match = saved?.trackers?.find(
      (t) =>
        t.prefix.trim().toLowerCase() === target ||
        normalizeFolderPath(t.folder).toLowerCase() === target
    );
    if (match) return match;

    const folder = normalizeFolderPath(project);
    return { folder, prefix: defaultPrefixForFolder(folder) };
  }

  private readDataJson(): IssuesPluginSettings | null {
    if (!existsSync(this.dataJsonPath)) return null;
    try {
      return JSON.parse(readFileSync(this.dataJsonPath, "utf8")) as IssuesPluginSettings;
    } catch {
      return null;
    }
  }

  private isInside(root: string, candidate: string): boolean {
    const rel = relative(root, candidate);
    return rel === "" || (!rel.startsWith("..") && !rel.startsWith(sep) && !/^[a-zA-Z]:/.test(rel));
  }

  private resolveProjectFile(relPath: string): string {
    const cleaned = relPath.trim().replace(/\\/g, "/").replace(/^\/+/, "");
    const withExt = /\.md$/i.test(cleaned) ? cleaned : `${cleaned}.md`;
    const abs = resolve(this.projectRoot, withExt);
    if (!this.isInside(this.projectRoot, abs)) {
      throw new Error(`Access denied: "${relPath}" is outside project "${this.prefix}".`);
    }
    const trackers = this.readDataJson()?.trackers ?? [];
    const owner = findTrackerForFile(relative(this.vaultPath, abs).replace(/\\/g, "/"), trackers);
    if (owner && normalizeFolderPath(owner.folder).toLowerCase() !== this.projectFolder.toLowerCase()) {
      throw new Error(`Access denied: "${relPath}" belongs to nested project "${owner.prefix}".`);
    }
    return abs;
  }

  formatUri(id: number): string {
    const params = new URLSearchParams({
      vault: this.vaultName,
      prefix: this.prefix,
      id: String(id),
    });
    return `obsidian://issue?${params.toString()}`;
  }

  formatLink(id: number): string {
    return `[${this.prefix}#${id}](${this.formatUri(id)})`;
  }

  private readMeta(): IssueMetadataMap {
    if (!existsSync(this.metaPath)) return {};
    return parseIssueMetadataMap(readFileSync(this.metaPath, "utf8"));
  }

  private writeMeta(map: IssueMetadataMap): void {
    mkdirSync(this.projectRoot, { recursive: true });
    writeFileSync(this.metaPath, serializeIssueMetadataMap(map), "utf8");
  }

  private toRecord(def: IssueDefinition): IssueRecord {
    const rel = this.projectFolder
      ? def.filePath.replace(new RegExp(`^${this.projectFolder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`, "i"), "")
      : def.filePath;
    return {
      ref: `${this.prefix}#${def.id}`,
      id: def.id,
      kind: def.kind,
      priority: def.priority,
      checked: def.checked,
      hasCheckbox: def.hasCheckbox,
      title: def.title,
      file: rel,
      line: def.line + 1,
      ...(def.createdAt ? { createdAt: def.createdAt } : {}),
      ...(def.updatedAt ? { updatedAt: def.updatedAt } : {}),
      ...(def.completedAt ? { completedAt: def.completedAt } : {}),
      uri: this.formatUri(def.id),
      link: this.formatLink(def.id),
    };
  }

  private belongsToThisProject(absPath: string, trackers: readonly TrackerConfig[]): boolean {
    if (trackers.length === 0) return true;
    const vaultRel = relative(this.vaultPath, absPath).replace(/\\/g, "/");
    const owner = findTrackerForFile(vaultRel, trackers);
    return !owner || normalizeFolderPath(owner.folder).toLowerCase() === this.projectFolder.toLowerCase();
  }

  private walkMarkdownFiles(dir: string, trackers?: readonly TrackerConfig[]): string[] {
    if (!existsSync(dir)) return [];
    const activeTrackers = trackers ?? this.readDataJson()?.trackers ?? [];
    const results: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!this.belongsToThisProject(full, activeTrackers)) continue;
        results.push(...this.walkMarkdownFiles(full, activeTrackers));
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        if (this.belongsToThisProject(full, activeTrackers)) results.push(full);
      }
    }
    return results;
  }

  private scanProject(): IssueDefinition[] {
    const defs: IssueDefinition[] = [];
    const meta = this.readMeta();
    for (const absPath of this.walkMarkdownFiles(this.projectRoot)) {
      const vaultRel = relative(this.vaultPath, absPath).replace(/\\/g, "/");
      const lines = readFileSync(absPath, "utf8").split(/\r?\n/);
      const fenced = getFencedLines(lines);

      for (let i = 0; i < lines.length; i++) {
        if (fenced.has(i)) continue;
        const parsed = parseTaskDefinition(lines[i]);
        if (parsed) {
          const entry = meta[String(parsed.id)];
          defs.push({
            trackerFolder: this.projectFolder,
            prefix: this.prefix,
            filePath: vaultRel,
            line: i,
            ...parsed,
            ...(entry?.createdAt ? { createdAt: entry.createdAt } : {}),
            ...(entry?.updatedAt ? { updatedAt: entry.updatedAt } : {}),
            ...(entry?.completedAt ? { completedAt: entry.completedAt } : {}),
          });
        }
      }
    }
    return defs;
  }

  private parseIdArg(raw: string | number): number {
    if (typeof raw === "number" && Number.isFinite(raw)) return Math.trunc(raw);
    const str = String(raw).trim();
    const m = /^(?:([A-Za-z][A-Za-z0-9_-]*)#)?#?(\d+)$/.exec(str);
    if (!m) throw new Error(`Invalid issue reference: "${raw}".`);
    if (m[1] && m[1].toLowerCase() !== this.prefix.toLowerCase()) {
      throw new Error(`Issue "${raw}" belongs to another project (this server only has access to "${this.prefix}").`);
    }
    return Number.parseInt(m[2], 10);
  }

  listIssues(opts?: {
    status?: StatusFilter;
    kind?: string;
    priority?: string;
    search?: string;
    file?: string;
    sort?: SortMode;
    limit?: number;
  }): { project: string; total: number; issues: IssueRecord[] } {
    let defs = this.scanProject();
    if (opts?.file) {
      const target = opts.file.trim().toLowerCase();
      defs = defs.filter((d) => d.filePath.toLowerCase().includes(target));
    }

    const status = opts?.status ?? "all";
    const filtered = filterAndSortIssues(defs, {
      statuses: status === "all" ? undefined : new Set([status]),
      kinds: opts?.kind?.trim() ? new Set([opts.kind.trim().toUpperCase()]) : undefined,
      priorities: opts?.priority?.trim() ? new Set([opts.priority.trim().toUpperCase()]) : undefined,
      search: opts?.search ?? "",
      sort: opts?.sort ?? "id-desc",
    });

    const limited = opts?.limit && opts.limit > 0 ? filtered.slice(0, opts.limit) : filtered;
    return {
      project: this.prefix,
      total: filtered.length,
      issues: limited.map((d) => this.toRecord(d)),
    };
  }

  getIssue(rawId: string | number): IssueDetailRecord {
    const id = this.parseIdArg(rawId);
    const def = this.scanProject().find((d) => d.id === id);
    if (!def) throw new Error(`Issue ${this.prefix}#${id} not found.`);

    const absPath = resolve(this.vaultPath, def.filePath);
    const lines = readFileSync(absPath, "utf8").split(/\r?\n/);
    const sectionBody = extractSectionBody(lines, def.line);
    if (sectionBody) {
      return { ...this.toRecord(def), details: sectionBody.split("\n") };
    }

    const baseIndent = (lines[def.line] ?? "").match(/^(\s*)/)?.[1].length ?? 0;
    const details: string[] = [];

    for (let i = def.line + 1; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim() === "") break;
      const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
      if (indent <= baseIndent) break;
      details.push(line);
    }

    return { ...this.toRecord(def), details };
  }

  createIssue(opts: {
    file: string;
    title: string;
    kind?: string;
    priority?: string;
    section?: string;
    checkbox?: boolean;
    heading?: number;
    body?: string;
  }): IssueRecord {
    const title = opts.title.trim();
    if (!title) throw new Error("Issue title cannot be empty.");

    const kind = opts.kind?.trim() ? expandKindCode(opts.kind) : undefined;
    if (opts.kind?.trim() && !kind) {
      throw new Error(`Invalid kind "${opts.kind}". Use B (bug) or F (feature).`);
    }

    const priority = opts.priority?.trim() ? expandPriorityCode(opts.priority) : undefined;
    if (opts.priority?.trim() && !priority) {
      throw new Error(`Invalid priority "${opts.priority}". Use C, H, M, or L.`);
    }

    if (opts.heading !== undefined && (!Number.isInteger(opts.heading) || opts.heading < 1 || opts.heading > 6)) {
      throw new Error(`Invalid heading level "${opts.heading}". Use an integer from 1 to 6.`);
    }

    const absPath = this.resolveProjectFile(opts.file);
    const id = this.allocateAndPersistNextId();
    const tag = formatIssueTag(id, { kind, priority });
    const isHeading = opts.heading !== undefined;
    const prefix = isHeading ? "#".repeat(opts.heading!) : opts.checkbox === false ? "-" : "- [ ]";
    const newLine = `${prefix} ${title} ${tag}`;

    mkdirSync(resolve(absPath, ".."), { recursive: true });
    const existing = existsSync(absPath) ? readFileSync(absPath, "utf8") : "";
    const eol = existing.includes("\r\n") ? "\r\n" : "\n";
    const lines = existing ? existing.split(/\r?\n/) : [];

    let insertAt = lines.length;
    if (opts.section) {
      const target = opts.section.trim().toLowerCase();
      const headingIdx = lines.findIndex((l) => {
        const m = /^#{1,6}\s+(.*)$/.exec(l.trim());
        return m && m[1].trim().toLowerCase() === target;
      });
      if (headingIdx !== -1) {
        insertAt = headingIdx + 1;
        while (insertAt < lines.length && !/^#{1,6}\s+/.test(lines[insertAt].trim())) {
          insertAt++;
        }
        while (insertAt > headingIdx + 1 && lines[insertAt - 1].trim() === "") {
          insertAt--;
        }
      }
    } else {
      while (insertAt > 0 && lines[insertAt - 1].trim() === "") insertAt--;
    }

    const bodyLines = opts.body !== undefined ? this.prepareBodyLines(opts.body, isHeading ? null : 0) : [];
    const needsLeadingBlank = isHeading && insertAt > 0 && lines[insertAt - 1].trim() !== "";
    const toInsert = [...(needsLeadingBlank ? [""] : []), newLine, ...bodyLines];
    lines.splice(insertAt, 0, ...toInsert);
    writeFileSync(absPath, lines.join(eol) + eol, "utf8");

    const now = new Date().toISOString();
    const meta = this.readMeta();
    meta[String(id)] = { ...meta[String(id)], createdAt: now };
    this.writeMeta(meta);

    const defLine = insertAt + (needsLeadingBlank ? 1 : 0);
    const vaultRel = relative(this.vaultPath, absPath).replace(/\\/g, "/");
    const parsed = parseTaskDefinition(newLine)!;
    return this.toRecord({
      trackerFolder: this.projectFolder,
      prefix: this.prefix,
      filePath: vaultRel,
      line: defLine,
      ...parsed,
      createdAt: now,
    });
  }

  private prepareBodyLines(raw: string, baseIndent: number | null): string[] {
    if (!raw.trim()) return [];
    const trimmed = raw.replace(/\r\n/g, "\n").replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, "");
    const lines = trimmed.split("\n");
    if (baseIndent === null) return lines;

    const minIndent = lines
      .filter((l) => l.trim() !== "")
      .reduce((min, l) => Math.min(min, l.match(/^(\s*)/)![1].length), Infinity);
    const shift = minIndent <= baseIndent ? baseIndent + 2 - minIndent : 0;
    return shift > 0 ? lines.map((l) => (l.trim() === "" ? "" : " ".repeat(shift) + l)) : lines;
  }

  private getBodyRange(lines: readonly string[], defLine: number): { end: number; baseIndent: number | null } {
    const sectionEnd = getSectionEnd(lines, defLine, getFencedLines(lines));
    if (sectionEnd !== null) {
      let end = sectionEnd;
      while (end > defLine + 1 && lines[end - 1].trim() === "") end--;
      return { end, baseIndent: null };
    }

    const baseIndent = (lines[defLine] ?? "").match(/^(\s*)/)?.[1].length ?? 0;
    let end = defLine + 1;
    while (end < lines.length && lines[end].trim() !== "") {
      const indent = lines[end].match(/^(\s*)/)?.[1].length ?? 0;
      if (indent <= baseIndent) break;
      end++;
    }
    return { end, baseIndent };
  }

  updateIssue(
    rawId: string | number,
    updates: { title?: string; kind?: string; priority?: string; checked?: boolean; body?: string }
  ): IssueRecord {
    const id = this.parseIdArg(rawId);
    const def = this.scanProject().find((d) => d.id === id);
    if (!def) throw new Error(`Issue ${this.prefix}#${id} not found.`);

    const absPath = resolve(this.vaultPath, def.filePath);
    const content = readFileSync(absPath, "utf8");
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const lines = content.split(/\r?\n/);
    let line = lines[def.line];

    let kind = def.kind;
    if (updates.kind !== undefined) {
      const trimmed = updates.kind.trim();
      kind = trimmed ? expandKindCode(trimmed) : undefined;
      if (trimmed && !kind) {
        throw new Error(`Invalid kind "${updates.kind}". Use B, F, or "" to clear.`);
      }
    }

    let priority = def.priority;
    if (updates.priority !== undefined) {
      const trimmed = updates.priority.trim();
      priority = trimmed ? expandPriorityCode(trimmed) : undefined;
      if (trimmed && !priority) {
        throw new Error(`Invalid priority "${updates.priority}". Use C, H, M, L, or "" to clear.`);
      }
    }

    const tagChecked = !def.hasCheckbox && def.checked;
    const newTag = formatIssueTag(def.id, { checked: tagChecked, kind, priority });

    if (updates.title !== undefined) {
      const nextTitle = updates.title.trim();
      if (!nextTitle) throw new Error("Issue title cannot be empty.");
      line = `${line.slice(0, def.contentStart)}${nextTitle} ${newTag}`;
    } else if (updates.priority !== undefined || updates.kind !== undefined) {
      line = `${line.slice(0, def.tagStart)}${newTag}${line.slice(def.tagEnd)}`;
    }

    if (updates.checked !== undefined) {
      const updated = setIssueCheckedOnLine(line, updates.checked);
      if (!updated) throw new Error(`Could not update checked state on ${def.filePath}:${def.line + 1}.`);
      line = updated;
    }

    let changed = line !== lines[def.line];
    lines[def.line] = line;

    if (updates.body !== undefined) {
      const { end, baseIndent } = this.getBodyRange(lines, def.line);
      const nextBody = this.prepareBodyLines(updates.body, baseIndent);
      const prevBody = lines.slice(def.line + 1, end);
      if (nextBody.length !== prevBody.length || nextBody.some((l, i) => l !== prevBody[i])) {
        lines.splice(def.line + 1, end - (def.line + 1), ...nextBody);
        changed = true;
      }
    }

    let entry: IssueMetadata | undefined;
    if (changed) {
      writeFileSync(absPath, lines.join(eol), "utf8");
      const now = new Date().toISOString();
      const meta = this.readMeta();
      entry = { ...(meta[String(def.id)] ?? {}), updatedAt: now };
      if (updates.checked === true) {
        if (!def.checked || !entry.completedAt) entry.completedAt = now;
      } else if (updates.checked === false) {
        delete entry.completedAt;
      }
      meta[String(def.id)] = entry;
      this.writeMeta(meta);
    } else {
      entry = this.readMeta()[String(def.id)];
    }

    const parsed = parseTaskDefinition(line)!;
    return this.toRecord({
      trackerFolder: this.projectFolder,
      prefix: this.prefix,
      filePath: def.filePath,
      line: def.line,
      ...parsed,
      createdAt: entry?.createdAt,
      updatedAt: entry?.updatedAt,
      completedAt: entry?.completedAt,
    });
  }

  private allocateAndPersistNextId(): number {
    const maxExisting = this.scanProject().reduce((m, d) => Math.max(m, d.id), 0);
    const saved = this.readDataJson() as
      | (IssuesPluginSettings & { trackers?: Array<TrackerConfig & { nextId?: number }> })
      | null;
    const legacyMax = saved?.trackers?.reduce((m, t) => Math.max(m, Number(t.nextId) || 0), 0) ?? 0;
    const savedNext = Number(saved?.nextId) || legacyMax || 1;

    const next = Math.max(savedNext, maxExisting + 1, 1);
    if (saved) {
      saved.nextId = next + 1;
      if (saved.trackers) {
        for (const t of saved.trackers) delete t.nextId;
      }
      writeFileSync(this.dataJsonPath, JSON.stringify(saved, null, 2), "utf8");
    }
    return next;
  }

  private parseRefKey(raw: string | number): { prefix: string; displayPrefix?: string; id: number } {
    if (typeof raw === "number" && Number.isFinite(raw)) {
      return { prefix: this.prefix.toLowerCase(), id: Math.trunc(raw) };
    }
    const str = String(raw).trim().replace(/^!/, "");
    const m = /^(?:([A-Za-z][A-Za-z0-9_-]*)#)?#?(\d+)$/.exec(str);
    if (!m) throw new Error(`Invalid issue reference: "${raw}".`);
    const id = Number.parseInt(m[2], 10);
    return {
      prefix: (m[1] ?? this.prefix).toLowerCase(),
      displayPrefix: m[1] || undefined,
      id,
    };
  }

  private itemKey(item: FlatListItem): string | null {
    if (item.def) return `${this.prefix.toLowerCase()}#${item.def.id}`;
    if (item.ref) return `${(item.ref.prefix ?? this.prefix).toLowerCase()}#${item.ref.id}`;
    return null;
  }

  private scanLists(): ScannedList[] {
    const results: ScannedList[] = [];
    for (const absPath of this.walkMarkdownFiles(this.projectRoot)) {
      const rel = relative(this.projectRoot, absPath).replace(/\\/g, "/");
      const lines = readFileSync(absPath, "utf8").split(/\r?\n/);
      const fenced = getFencedLines(lines);

      for (let i = 0; i < lines.length; i++) {
        if (fenced.has(i)) continue;
        const parsed = parseListHeading(lines[i]);
        if (!parsed) continue;
        const flat = parseFlatListItems(lines, i, fenced);
        results.push({
          name: parsed.name,
          title: parsed.title,
          file: rel,
          absPath,
          line: i,
          start: flat.start,
          end: flat.end,
          items: flat.items,
        });
      }
    }
    return results;
  }

  private findList(rawName: string): ScannedList {
    const target = rawName.trim().replace(/^\$/, "").toLowerCase();
    if (!target) throw new Error("List name cannot be empty.");
    const match = this.scanLists().find((l) => l.name.toLowerCase() === target);
    if (!match) {
      throw new Error(`List "$${target}" not found in project "${this.prefix}".`);
    }
    return match;
  }

  private toListDetail(list: ScannedList): ListDetailRecord {
    const issuesById = new Map(this.scanProject().map((d) => [d.id, this.toRecord(d)]));
    const items: ListItemRecord[] = list.items.map((item, index) => {
      if (item.def) {
        return {
          index,
          type: "definition",
          line: item.start + 1,
          raw: item.line,
          ref: `${this.prefix}#${item.def.id}`,
          id: item.def.id,
          issue: issuesById.get(item.def.id),
        };
      }
      if (item.ref) {
        const isLocal = !item.ref.prefix || item.ref.prefix.toLowerCase() === this.prefix.toLowerCase();
        const refPrefix = isLocal ? this.prefix : item.ref.prefix!;
        return {
          index,
          type: "reference",
          line: item.start + 1,
          raw: item.line,
          ref: `${refPrefix}#${item.ref.id}`,
          id: item.ref.id,
          ...(isLocal ? { issue: issuesById.get(item.ref.id) } : {}),
        };
      }
      return { index, type: "other", line: item.start + 1, raw: item.line };
    });

    return {
      name: list.name,
      tag: `[$${list.name}]`,
      title: list.title,
      file: list.file,
      line: list.line + 1,
      itemCount: items.length,
      items,
    };
  }

  listLists(): { project: string; total: number; lists: ListSummaryRecord[] } {
    const lists = this.scanLists().map((l) => ({
      name: l.name,
      tag: `[$${l.name}]`,
      title: l.title,
      file: l.file,
      line: l.line + 1,
      itemCount: l.items.length,
    }));
    return { project: this.prefix, total: lists.length, lists };
  }

  getList(name: string): ListDetailRecord {
    return this.toListDetail(this.findList(name));
  }

  addToList(
    name: string,
    opts: {
      id?: string | number;
      title?: string;
      kind?: string;
      priority?: string;
      checkbox?: boolean;
      embed?: boolean;
      position?: number;
    }
  ): ListDetailRecord & { added: ListItemRecord } {
    const hasId = opts.id !== undefined && String(opts.id).trim() !== "";
    const hasTitle = opts.title !== undefined && opts.title.trim() !== "";
    if (hasId === hasTitle) {
      throw new Error('Provide either "id" (existing issue) or "title" (mint new issue), not both.');
    }

    const list = this.findList(name);
    const content = readFileSync(list.absPath, "utf8");
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const lines = content.split(/\r?\n/);

    let newLine: string;
    let addedIndex: number;

    if (hasId) {
      const ref = this.parseRefKey(opts.id!);
      const key = `${ref.prefix}#${ref.id}`;
      if (list.items.some((item) => this.itemKey(item) === key)) {
        throw new Error(`Issue "${key}" is already in list "$${list.name}".`);
      }
      const isLocal = ref.prefix === this.prefix.toLowerCase();
      if (isLocal && !this.scanProject().some((d) => d.id === ref.id)) {
        throw new Error(`Issue ${this.prefix}#${ref.id} not found.`);
      }
      const bang = opts.embed === false ? "" : "!";
      const refText = isLocal ? `#${ref.id}` : `${ref.displayPrefix}#${ref.id}`;
      newLine = `- ${bang}${refText}`;
    } else {
      const title = opts.title!.trim();
      const kind = opts.kind?.trim() ? expandKindCode(opts.kind) : undefined;
      if (opts.kind?.trim() && !kind) {
        throw new Error(`Invalid kind "${opts.kind}". Use B (bug) or F (feature).`);
      }
      const priority = opts.priority?.trim() ? expandPriorityCode(opts.priority) : undefined;
      if (opts.priority?.trim() && !priority) {
        throw new Error(`Invalid priority "${opts.priority}". Use C, H, M, or L.`);
      }

      const id = this.allocateAndPersistNextId();
      const tag = formatIssueTag(id, { kind, priority });
      const prefix = opts.checkbox === false ? "-" : "- [ ]";
      newLine = `${prefix} ${title} ${tag}`;

      const now = new Date().toISOString();
      const meta = this.readMeta();
      meta[String(id)] = { ...meta[String(id)], createdAt: now };
      this.writeMeta(meta);
    }

    const pos =
      opts.position !== undefined && Number.isFinite(opts.position)
        ? Math.max(0, Math.min(Math.trunc(opts.position), list.items.length))
        : list.items.length;
    addedIndex = pos;
    const insertLine = pos < list.items.length ? list.items[pos].start : list.end;
    lines.splice(insertLine, 0, newLine);
    writeFileSync(list.absPath, lines.join(eol), "utf8");

    const updated = this.getList(list.name);
    return { ...updated, added: updated.items[addedIndex] };
  }

  removeFromList(name: string, target: string | number): ListDetailRecord {
    const list = this.findList(name);
    const ref = this.parseRefKey(target);
    const key = `${ref.prefix}#${ref.id}`;
    const item = list.items.find((it) => this.itemKey(it) === key);
    if (!item) {
      throw new Error(`Issue "${target}" not found in list "$${list.name}".`);
    }

    const content = readFileSync(list.absPath, "utf8");
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const lines = content.split(/\r?\n/);
    lines.splice(item.start, item.end - item.start);
    writeFileSync(list.absPath, lines.join(eol), "utf8");

    return this.getList(list.name);
  }

  reorderList(name: string, order: Array<string | number>): ListDetailRecord {
    const list = this.findList(name);
    const content = readFileSync(list.absPath, "utf8");
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const lines = content.split(/\r?\n/);

    const used = new Set<number>();
    const ordered: FlatListItem[] = [];

    for (const raw of order) {
      const ref = this.parseRefKey(raw);
      const key = `${ref.prefix}#${ref.id}`;
      const idx = list.items.findIndex((it, i) => !used.has(i) && this.itemKey(it) === key);
      if (idx === -1) {
        throw new Error(`Issue "${raw}" not found in list "$${list.name}".`);
      }
      used.add(idx);
      ordered.push(list.items[idx]);
    }

    list.items.forEach((it, i) => {
      if (!used.has(i)) ordered.push(it);
    });

    const nextLines = ordered.flatMap((it) => lines.slice(it.start, it.end));
    lines.splice(list.start, list.end - list.start, ...nextLines);
    writeFileSync(list.absPath, lines.join(eol), "utf8");

    return this.getList(list.name);
  }
}
