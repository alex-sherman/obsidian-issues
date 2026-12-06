var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __hasOwnProp = Object.prototype.hasOwnProperty;
function __accessProp(key) {
  return this[key];
}
var __toCommonJS = (from) => {
  var entry = (__moduleCache ??= new WeakMap).get(from), desc;
  if (entry)
    return entry;
  entry = __defProp({}, "__esModule", { value: true });
  if (from && typeof from === "object" || typeof from === "function") {
    for (var key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(entry, key))
        __defProp(entry, key, {
          get: __accessProp.bind(from, key),
          enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
        });
  }
  __moduleCache.set(from, entry);
  return entry;
};
var __moduleCache;
var __returnValue = (v) => v;
function __exportSetter(name, newValue) {
  this[name] = __returnValue.bind(null, newValue);
}
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true,
      set: __exportSetter.bind(all, name)
    });
};

// src/main.ts
var exports_main = {};
__export(exports_main, {
  default: () => ObsidianIssuesPlugin
});
module.exports = __toCommonJS(exports_main);
var import_obsidian5 = require("obsidian");

// src/parser.ts
var DEFAULT_SETTINGS = {
  trackers: [],
  priorities: ["High", "Med", "Low"]
};
var TASK_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[([ xX])\]\s+)(.*)$/;
var BULLET_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+)(.*)$/;
var HEADING_LINE_RE = /^(\s*#{1,6}\s+)(.*)$/;
var BRACKET_TAG_RE = /\[#(\d+)([A-Za-z])?\](?!\()/g;
var ISSUE_REF_RE = /(?:^|[^\w/#&])(?:([A-Za-z][A-Za-z0-9_-]*)#(\d+)|#(\d+))(?![\w#])/g;
var IGNORED_SPAN_RE = /`+[^`]*`+|\[[^\]]*\]\([^)\s]+\)|https?:\/\/\S+/g;
var FENCE_RE = /^\s*(`{3,}|~{3,})/;
function shortenPriorityCode(priority) {
  const trimmed = priority?.trim();
  return trimmed ? trimmed[0].toLowerCase() : "";
}
function expandPriorityCode(code, priorities = DEFAULT_SETTINGS.priorities) {
  const letter = code?.trim().toLowerCase();
  if (!letter)
    return;
  return priorities.find((p) => shortenPriorityCode(p) === letter) ?? letter.toUpperCase();
}
function normalizeFolderPath(folder) {
  return folder.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}
function defaultPrefixForFolder(folder) {
  const normalized = normalizeFolderPath(folder);
  if (!normalized)
    return "VAULT";
  const last = normalized.split("/").pop() || normalized;
  return last.replace(/[^A-Za-z0-9_-]/g, "") || "ISSUE";
}
function findTrackerForFile(filePath, trackers) {
  const normFile = normalizeFolderPath(filePath).toLowerCase();
  let best = null;
  let bestLen = -1;
  for (const tracker of trackers) {
    const normFolder = normalizeFolderPath(tracker.folder).toLowerCase();
    const matches = normFolder === "" || normFile === normFolder || normFile.startsWith(normFolder + "/");
    if (matches && normFolder.length > bestLen) {
      best = tracker;
      bestLen = normFolder.length;
    }
  }
  return best;
}
function findTrackerByPrefix(prefix, trackers) {
  const target = prefix.trim().toLowerCase();
  return target ? trackers.find((t) => t.prefix.trim().toLowerCase() === target) ?? null : null;
}
function getFencedLines(lines) {
  const fenced = new Set;
  let fenceChar = "";
  for (let i = 0;i < lines.length; i++) {
    const m = FENCE_RE.exec(lines[i]);
    if (m) {
      fenced.add(i);
      if (!fenceChar)
        fenceChar = m[1][0];
      else if (m[1][0] === fenceChar)
        fenceChar = "";
    } else if (fenceChar) {
      fenced.add(i);
    }
  }
  return fenced;
}
function getIgnoredSpans(line) {
  const spans = [];
  IGNORED_SPAN_RE.lastIndex = 0;
  let m;
  while ((m = IGNORED_SPAN_RE.exec(line)) !== null) {
    spans.push({ start: m.index, end: m.index + m[0].length });
  }
  return spans;
}
function overlapsAny(start, end, spans) {
  return spans.some((s) => start < s.end && end > s.start);
}
function parseTaskDefinition(line, priorities = DEFAULT_SETTINGS.priorities) {
  const taskMatch = TASK_LINE_RE.exec(line);
  const match = taskMatch || BULLET_LINE_RE.exec(line) || HEADING_LINE_RE.exec(line);
  if (!match)
    return null;
  const prefixLen = match[1].length;
  const ignored = getIgnoredSpans(line);
  BRACKET_TAG_RE.lastIndex = prefixLen;
  let m;
  while ((m = BRACKET_TAG_RE.exec(line)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (overlapsAny(start, end, ignored))
      continue;
    const id = Number.parseInt(m[1], 10);
    if (!Number.isFinite(id))
      continue;
    const title = (line.slice(prefixLen, start) + " " + line.slice(end)).replace(/\s+/g, " ").replace(/\*\*(.*?)\*\*/g, "$1").replace(/__(.*?)__/g, "$1").trim();
    return {
      id,
      priority: expandPriorityCode(m[2], priorities),
      checked: taskMatch ? taskMatch[2].toLowerCase() === "x" : false,
      title,
      tagStart: start,
      tagEnd: end
    };
  }
  return null;
}
function findIssueReferences(line, excludeRange) {
  const ignored = getIgnoredSpans(line);
  const results = [];
  ISSUE_REF_RE.lastIndex = 0;
  let m;
  while ((m = ISSUE_REF_RE.exec(line)) !== null) {
    const prefix = m[1] || undefined;
    const idStr = m[2] || m[3];
    const raw = prefix ? `${prefix}#${idStr}` : `#${idStr}`;
    const start = m.index + (m[0].length - raw.length);
    const end = start + raw.length;
    if (overlapsAny(start, end, ignored))
      continue;
    if (excludeRange && start < excludeRange.end && end > excludeRange.start)
      continue;
    const id = Number.parseInt(idStr, 10);
    if (Number.isFinite(id))
      results.push({ raw, prefix, id, start, end });
  }
  return results;
}
function matchAutoMintTrigger(line, cursorCh, priorities) {
  const before = line.slice(0, cursorCh);
  const ignored = getIgnoredSpans(line);
  if (before.endsWith("[#]")) {
    const start2 = cursorCh - 3;
    return overlapsAny(start2, cursorCh, ignored) ? null : { start: start2, end: cursorCh, priorityCode: "" };
  }
  const m = /\[#([A-Za-z])$/.exec(before);
  if (!m)
    return null;
  const letter = m[1].toLowerCase();
  if (!priorities.some((p) => shortenPriorityCode(p) === letter))
    return null;
  const start = cursorCh - 3;
  const end = line[cursorCh] === "]" ? cursorCh + 1 : cursorCh;
  return overlapsAny(start, end, ignored) ? null : { start, end, priorityCode: letter };
}

// src/index.ts
function filterAndSortIssues(issues, opts) {
  const q = opts.search.trim().toLowerCase();
  const prio = opts.priority.trim().toLowerCase();
  const rank = (p) => {
    if (!p)
      return opts.priorityOrder.length + 1;
    const idx = opts.priorityOrder.findIndex((o) => o.trim().toLowerCase() === p.trim().toLowerCase());
    return idx === -1 ? opts.priorityOrder.length : idx;
  };
  return issues.filter((issue) => {
    if (opts.status === "open" && issue.checked)
      return false;
    if (opts.status === "done" && !issue.checked)
      return false;
    if (prio && (issue.priority ?? "").trim().toLowerCase() !== prio)
      return false;
    if (q) {
      const hay = `${issue.prefix}#${issue.id} #${issue.id} ${issue.priority ?? ""} ${issue.title} ${issue.filePath}`.toLowerCase();
      if (!hay.includes(q))
        return false;
    }
    return true;
  }).sort((a, b) => {
    if (opts.sort === "id-asc")
      return a.id - b.id;
    if (opts.sort === "id-desc")
      return b.id - a.id;
    if (opts.sort === "priority")
      return rank(a.priority) - rank(b.priority) || b.id - a.id;
    return a.filePath.localeCompare(b.filePath) || a.line - b.line;
  });
}

class IssueIndex {
  vault;
  getTrackers;
  getPriorities;
  byFile = new Map;
  byTracker = new Map;
  listeners = new Set;
  constructor(vault, getTrackers, getPriorities = () => [...DEFAULT_SETTINGS.priorities]) {
    this.vault = vault;
    this.getTrackers = getTrackers;
    this.getPriorities = getPriorities;
  }
  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emitChange() {
    for (const listener of this.listeners)
      listener();
  }
  async rebuildAll() {
    this.byFile.clear();
    const trackers = this.getTrackers();
    await Promise.all(this.vault.getMarkdownFiles().map(async (file) => {
      const tracker = findTrackerForFile(file.path, trackers);
      if (tracker)
        this.indexContent(file.path, await this.vault.cachedRead(file), tracker);
    }));
    this.rebuildTrackerLookup();
  }
  async updateFile(file) {
    const tracker = findTrackerForFile(file.path, this.getTrackers());
    if (!tracker) {
      if (this.byFile.delete(file.path))
        this.rebuildTrackerLookup();
      return;
    }
    this.indexContent(file.path, await this.vault.cachedRead(file), tracker);
    this.rebuildTrackerLookup();
  }
  removeFile(filePath) {
    if (this.byFile.delete(filePath))
      this.rebuildTrackerLookup();
  }
  async renameFile(file, oldPath) {
    this.byFile.delete(oldPath);
    await this.updateFile(file);
  }
  indexContent(filePath, content, tracker) {
    const lines = content.split(/\r?\n/);
    const fenced = getFencedLines(lines);
    const entries = [];
    const folder = normalizeFolderPath(tracker.folder);
    for (let i = 0;i < lines.length; i++) {
      if (fenced.has(i))
        continue;
      const parsed = parseTaskDefinition(lines[i], this.getPriorities());
      if (parsed) {
        entries.push({ trackerFolder: folder, prefix: tracker.prefix, filePath, line: i, ...parsed });
      }
    }
    if (entries.length > 0)
      this.byFile.set(filePath, entries);
    else
      this.byFile.delete(filePath);
  }
  rebuildTrackerLookup() {
    this.byTracker.clear();
    for (const entries of this.byFile.values()) {
      for (const def of entries) {
        const key = def.trackerFolder.toLowerCase();
        let map = this.byTracker.get(key);
        if (!map) {
          map = new Map;
          this.byTracker.set(key, map);
        }
        if (!map.has(def.id))
          map.set(def.id, def);
      }
    }
    this.emitChange();
  }
  resolve(id, sourceFilePath, prefix) {
    const trackers = this.getTrackers();
    const tracker = prefix ? findTrackerByPrefix(prefix, trackers) : findTrackerForFile(sourceFilePath, trackers);
    return tracker ? this.byTracker.get(normalizeFolderPath(tracker.folder).toLowerCase())?.get(id) ?? null : null;
  }
  getMaxIdForFolder(folder) {
    const map = this.byTracker.get(normalizeFolderPath(folder).toLowerCase());
    return map ? Math.max(0, ...map.keys()) : 0;
  }
  getCountForFolder(folder) {
    return this.byTracker.get(normalizeFolderPath(folder).toLowerCase())?.size ?? 0;
  }
  getIssuesForFolder(folder) {
    if (folder !== undefined) {
      const map = this.byTracker.get(normalizeFolderPath(folder).toLowerCase());
      return map ? Array.from(map.values()) : [];
    }
    return Array.from(this.byTracker.values()).flatMap((m) => Array.from(m.values()));
  }
  allocateNextId(tracker) {
    const next = Math.max(tracker.nextId, this.getMaxIdForFolder(tracker.folder) + 1, 1);
    tracker.nextId = next + 1;
    return next;
  }
}

// src/issuesView.ts
var import_obsidian2 = require("obsidian");

// src/popover.ts
var import_obsidian = require("obsidian");
function priorityClassName(priority) {
  return `oi-priority-${priority.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "")}`;
}
async function navigateToIssue(app, def, openInNewLeaf = false) {
  const file = app.vault.getAbstractFileByPath(def.filePath);
  if (!(file instanceof import_obsidian.TFile)) {
    new import_obsidian.Notice(`Issue #${def.id} file not found: ${def.filePath}`);
    return;
  }
  const leaf = app.workspace.getLeaf(openInNewLeaf ? "tab" : false);
  await leaf.openFile(file, { active: true, eState: { line: def.line } });
  if (leaf.view instanceof import_obsidian.MarkdownView && leaf.view.getMode() === "source") {
    const pos = { line: def.line, ch: 0 };
    leaf.view.editor.setCursor(pos);
    leaf.view.editor.scrollIntoView({ from: pos, to: pos }, true);
  }
}
function createDefinitionBadgeEl(id, priority) {
  const badge = document.createElement("span");
  badge.className = "oi-issue-def";
  if (priority) {
    const prioEl = badge.createSpan({
      cls: `oi-issue-priority ${priorityClassName(priority)}`,
      text: priority
    });
    badge.appendChild(prioEl);
  }
  badge.createSpan({ cls: "oi-issue-def-id", text: `#${id}` });
  return badge;
}
function createReferenceLinkEl(label, def, onNavigate, popover) {
  const link = document.createElement("a");
  link.className = "oi-issue-link";
  link.textContent = label;
  if (!def) {
    link.classList.add("is-unresolved");
    link.setAttribute("aria-label", `Unresolved issue ${label}`);
    return link;
  }
  if (def.checked)
    link.classList.add("is-checked");
  link.addEventListener("mouseenter", () => popover.show(link, def));
  link.addEventListener("mouseleave", () => popover.hide());
  link.addEventListener("mousedown", (e) => {
    if (e.button === 1) {
      e.preventDefault();
      e.stopPropagation();
      popover.hide();
      onNavigate(def, true);
    }
  });
  link.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    popover.hide();
    onNavigate(def, e.ctrlKey || e.metaKey);
  });
  return link;
}

class IssuePopoverManager {
  el = null;
  show(anchor, def) {
    this.hide();
    const pop = document.body.createDiv({ cls: "oi-popover" });
    const header = pop.createDiv({ cls: "oi-popover-header" });
    header.createSpan({ cls: "oi-popover-id", text: `${def.prefix}#${def.id}` });
    if (def.priority) {
      header.createSpan({
        cls: `oi-issue-priority ${priorityClassName(def.priority)}`,
        text: def.priority
      });
    }
    header.createSpan({
      cls: `oi-popover-status${def.checked ? " is-checked" : ""}`,
      text: def.checked ? "Done" : "Open"
    });
    pop.createDiv({ cls: "oi-popover-title", text: def.title || "(untitled issue)" });
    pop.createDiv({ cls: "oi-popover-meta", text: `${def.filePath}:${def.line + 1}` });
    this.el = pop;
    const rect = anchor.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - popRect.width - 8));
    const top = rect.bottom + 6 + popRect.height > window.innerHeight - 8 ? Math.max(8, rect.top - popRect.height - 6) : rect.bottom + 6;
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }
  hide() {
    this.el?.remove();
    this.el = null;
  }
}

// src/issuesView.ts
var ISSUES_VIEW_TYPE = "obsidian-issues-view";
var ALL_FOLDERS = "__ALL__";

class IssuesView extends import_obsidian2.ItemView {
  plugin;
  selectedFolder = ALL_FOLDERS;
  statusFilter = "open";
  priorityFilter = "";
  sortMode = "id-desc";
  searchQuery = "";
  unsubscribe = null;
  folderSelect;
  prioritySelect;
  summaryEl;
  listEl;
  statusButtons = new Map;
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
  }
  getViewType() {
    return ISSUES_VIEW_TYPE;
  }
  getDisplayText() {
    return "Issues";
  }
  getIcon() {
    return "list-todo";
  }
  async onOpen() {
    const trackers = this.plugin.settings.trackers;
    const active = this.app.workspace.getActiveFile();
    const initial = active && findTrackerForFile(active.path, trackers) || trackers[0];
    this.selectedFolder = initial ? normalizeFolderPath(initial.folder) : ALL_FOLDERS;
    this.buildLayout();
    this.refresh();
    this.unsubscribe = this.plugin.index.onChange(() => this.refresh());
  }
  async onClose() {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.contentEl.empty();
  }
  refresh() {
    this.syncFolderOptions();
    this.renderList();
  }
  buildLayout() {
    const root = this.contentEl;
    root.empty();
    root.addClass("oi-view");
    const controls = root.createDiv({ cls: "oi-view-controls" });
    const folderRow = controls.createDiv({ cls: "oi-view-row" });
    this.folderSelect = folderRow.createEl("select", { cls: "dropdown oi-view-select-folder" });
    this.folderSelect.addEventListener("change", () => {
      this.selectedFolder = this.folderSelect.value;
      this.priorityFilter = "";
      this.renderList();
    });
    folderRow.createEl("button", {
      cls: "clickable-icon oi-view-icon-btn",
      attr: { "aria-label": "Rescan issue folders" },
      text: "↻"
    }).addEventListener("click", () => void this.plugin.rescanAll());
    const searchInput = controls.createDiv({ cls: "oi-view-row" }).createEl("input", {
      cls: "oi-view-search",
      type: "search",
      placeholder: "Filter by #ID, title, priority, or file..."
    });
    searchInput.addEventListener("input", () => {
      this.searchQuery = searchInput.value;
      this.renderList();
    });
    const filterRow = controls.createDiv({ cls: "oi-view-row oi-view-filter-row" });
    const pillGroup = filterRow.createDiv({ cls: "oi-status-pills" });
    this.statusButtons.clear();
    for (const status of ["open", "done", "all"]) {
      const btn = pillGroup.createEl("button", {
        cls: "oi-status-pill",
        text: status[0].toUpperCase() + status.slice(1)
      });
      btn.toggleClass("is-active", status === this.statusFilter);
      btn.addEventListener("click", () => {
        this.statusFilter = status;
        for (const [s, b] of this.statusButtons)
          b.toggleClass("is-active", s === status);
        this.renderList();
      });
      this.statusButtons.set(status, btn);
    }
    this.prioritySelect = filterRow.createEl("select", { cls: "dropdown oi-view-select-sm" });
    this.prioritySelect.addEventListener("change", () => {
      this.priorityFilter = this.prioritySelect.value;
      this.renderList();
    });
    const sortSelect = filterRow.createEl("select", { cls: "dropdown oi-view-select-sm" });
    for (const [val, label] of [
      ["id-desc", "Newest #"],
      ["id-asc", "Oldest #"],
      ["priority", "Priority"],
      ["file", "By file"]
    ]) {
      const opt = sortSelect.createEl("option", { value: val, text: label });
      if (val === this.sortMode)
        opt.selected = true;
    }
    sortSelect.addEventListener("change", () => {
      this.sortMode = sortSelect.value;
      this.renderList();
    });
    this.summaryEl = controls.createDiv({ cls: "oi-view-summary" });
    this.listEl = root.createDiv({ cls: "oi-view-list" });
  }
  syncFolderOptions() {
    const trackers = this.plugin.settings.trackers;
    this.folderSelect.empty();
    if (trackers.length === 0) {
      this.folderSelect.createEl("option", { value: ALL_FOLDERS, text: "No tracked folders" });
      this.selectedFolder = ALL_FOLDERS;
      return;
    }
    if (trackers.length > 1) {
      this.folderSelect.createEl("option", { value: ALL_FOLDERS, text: "All tracked folders" });
    }
    const valid = new Set;
    for (const t of trackers) {
      const norm = normalizeFolderPath(t.folder);
      valid.add(norm);
      const count = this.plugin.index.getCountForFolder(norm);
      this.folderSelect.createEl("option", { value: norm, text: `${t.prefix || norm || "Vault"} (${count})` });
    }
    if (trackers.length === 1) {
      this.selectedFolder = normalizeFolderPath(trackers[0].folder);
    } else if (this.selectedFolder !== ALL_FOLDERS && !valid.has(this.selectedFolder)) {
      this.selectedFolder = ALL_FOLDERS;
    }
    this.folderSelect.value = this.selectedFolder;
  }
  syncPriorityOptions(issues) {
    const seen = new Set;
    for (const p of this.plugin.settings.priorities)
      if (p.trim())
        seen.add(p.trim());
    for (const i of issues)
      if (i.priority)
        seen.add(i.priority);
    this.prioritySelect.empty();
    this.prioritySelect.createEl("option", { value: "", text: "All priorities" });
    for (const label of seen)
      this.prioritySelect.createEl("option", { value: label, text: label });
    if (!Array.from(seen).some((s) => s.toLowerCase() === this.priorityFilter.toLowerCase())) {
      this.priorityFilter = "";
    }
    this.prioritySelect.value = this.priorityFilter;
  }
  renderList() {
    const trackers = this.plugin.settings.trackers;
    this.listEl.empty();
    if (trackers.length === 0) {
      this.summaryEl.setText("");
      this.listEl.createDiv({
        cls: "oi-view-empty",
        text: "Add a tracked folder in Settings → Obsidian Issues to view issues here."
      });
      return;
    }
    const raw = this.plugin.index.getIssuesForFolder(this.selectedFolder === ALL_FOLDERS ? undefined : this.selectedFolder);
    this.syncPriorityOptions(raw);
    const visible = filterAndSortIssues(raw, {
      status: this.statusFilter,
      priority: this.priorityFilter,
      search: this.searchQuery,
      sort: this.sortMode,
      priorityOrder: this.plugin.settings.priorities
    });
    const openCount = raw.filter((i) => !i.checked).length;
    this.summaryEl.setText(`Showing ${visible.length} of ${raw.length} (${openCount} open, ${raw.length - openCount} done)`);
    if (visible.length === 0) {
      this.listEl.createDiv({ cls: "oi-view-empty", text: "No issues match the current filter." });
      return;
    }
    const showPrefix = this.selectedFolder === ALL_FOLDERS && trackers.length > 1;
    let lastFile = "";
    for (const issue of visible) {
      if (this.sortMode === "file" && issue.filePath !== lastFile) {
        lastFile = issue.filePath;
        this.listEl.createDiv({ cls: "oi-view-group-header", text: issue.filePath });
      }
      const row = this.listEl.createDiv({ cls: `oi-view-item${issue.checked ? " is-checked" : ""}` });
      row.createSpan({ cls: "oi-view-bullet", text: issue.checked ? "✓" : "•" });
      const body = row.createDiv({ cls: "oi-view-item-body" });
      const top = body.createDiv({ cls: "oi-view-item-top" });
      top.createSpan({ cls: "oi-view-item-id", text: showPrefix ? `${issue.prefix}#${issue.id}` : `#${issue.id}` });
      if (issue.priority) {
        top.createSpan({ cls: `oi-issue-priority ${priorityClassName(issue.priority)}`, text: issue.priority });
      }
      const fileName = issue.filePath.split("/").pop() || issue.filePath;
      top.createSpan({
        cls: "oi-view-item-file",
        text: `${fileName}:${issue.line + 1}`,
        attr: { title: `${issue.filePath}:${issue.line + 1}` }
      });
      body.createDiv({ cls: "oi-view-item-title", text: issue.title || "(untitled issue)" });
      row.addEventListener("click", (e) => void navigateToIssue(this.app, issue, e.ctrlKey || e.metaKey));
      row.addEventListener("mousedown", (e) => {
        if (e.button === 1) {
          e.preventDefault();
          navigateToIssue(this.app, issue, true);
        }
      });
    }
  }
}

// src/livePreview.ts
var import_state = require("@codemirror/state");
var import_view = require("@codemirror/view");
var import_obsidian3 = require("obsidian");
class IssueDefWidget extends import_view.WidgetType {
  id;
  priority;
  constructor(id, priority) {
    super();
    this.id = id;
    this.priority = priority;
  }
  eq(other) {
    return other instanceof IssueDefWidget && other.id === this.id && other.priority === this.priority;
  }
  toDOM() {
    return createDefinitionBadgeEl(this.id, this.priority);
  }
  ignoreEvent() {
    return false;
  }
}

class IssueLinkWidget extends import_view.WidgetType {
  label;
  def;
  onNavigate;
  popover;
  constructor(label, def, onNavigate, popover) {
    super();
    this.label = label;
    this.def = def;
    this.onNavigate = onNavigate;
    this.popover = popover;
  }
  eq(other) {
    return other instanceof IssueLinkWidget && other.label === this.label && other.def?.filePath === this.def?.filePath && other.def?.line === this.def?.line && other.def?.checked === this.def?.checked && other.def?.title === this.def?.title && other.def?.priority === this.def?.priority;
  }
  toDOM() {
    return createReferenceLinkEl(this.label, this.def, this.onNavigate, this.popover);
  }
  ignoreEvent() {
    return true;
  }
}
function getSourcePath(state) {
  return state.field(import_obsidian3.editorInfoField, false)?.file?.path ?? "";
}
function selectionOverlaps(state, from, to) {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}
function getFencedLineNumbers(state, maxLine) {
  const lines = [];
  for (let ln = 1;ln <= maxLine; ln++)
    lines.push(state.doc.line(ln).text);
  return getFencedLines(lines);
}
function createLivePreviewExtension(index, getTrackers, callbacks, popover) {
  return import_view.ViewPlugin.fromClass(class {
    decorations;
    constructor(view) {
      this.decorations = this.buildDecorations(view);
    }
    update(update) {
      if (update.docChanged)
        this.maybeAutoMint(update);
      if (update.docChanged || update.viewportChanged || update.selectionSet) {
        this.decorations = this.buildDecorations(update.view);
      }
    }
    destroy() {
      popover.hide();
    }
    maybeAutoMint(update) {
      if (!update.transactions.some((tr) => tr.isUserEvent("input.type")))
        return;
      const state = update.state;
      const ranges = state.selection.ranges;
      if (ranges.length !== 1 || ranges[0].from !== ranges[0].to)
        return;
      const tracker = findTrackerForFile(getSourcePath(state), getTrackers());
      if (!tracker)
        return;
      const pos = ranges[0].from;
      const line = state.doc.lineAt(pos);
      const trigger = matchAutoMintTrigger(line.text, pos - line.from, callbacks.getPriorities());
      if (!trigger || getFencedLineNumbers(state, line.number).has(line.number - 1))
        return;
      const mintedId = index.allocateNextId(tracker);
      callbacks.saveSettings();
      const insert = `[#${mintedId}${trigger.priorityCode}]`;
      const from = line.from + trigger.start;
      const to = line.from + trigger.end;
      const view = update.view;
      queueMicrotask(() => {
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + insert.length }
        });
      });
    }
    buildDecorations(view) {
      const state = view.state;
      if (!state.field(import_obsidian3.editorLivePreviewField, false))
        return import_view.Decoration.none;
      const trackers = getTrackers();
      if (trackers.length === 0)
        return import_view.Decoration.none;
      const sourcePath = getSourcePath(state);
      const fileTracker = sourcePath ? findTrackerForFile(sourcePath, trackers) : null;
      const maxPos = view.visibleRanges.reduce((m, r) => Math.max(m, r.to), 0);
      const fenced = getFencedLineNumbers(state, state.doc.lineAt(maxPos).number);
      const pending = [];
      const seenLines = new Set;
      for (const { from, to } of view.visibleRanges) {
        const endLine = state.doc.lineAt(to).number;
        for (let ln = state.doc.lineAt(from).number;ln <= endLine; ln++) {
          if (seenLines.has(ln) || fenced.has(ln - 1))
            continue;
          seenLines.add(ln);
          const line = state.doc.line(ln);
          let exclude;
          if (fileTracker) {
            const def = parseTaskDefinition(line.text, callbacks.getPriorities());
            if (def) {
              exclude = { start: def.tagStart, end: def.tagEnd };
              const absFrom = line.from + def.tagStart;
              const absTo = line.from + def.tagEnd;
              if (!selectionOverlaps(state, absFrom, absTo)) {
                pending.push({
                  from: absFrom,
                  to: absTo,
                  deco: import_view.Decoration.replace({ widget: new IssueDefWidget(def.id, def.priority) })
                });
              }
            }
          }
          for (const ref of findIssueReferences(line.text, exclude)) {
            if (ref.prefix ? !findTrackerByPrefix(ref.prefix, trackers) : !fileTracker)
              continue;
            const absFrom = line.from + ref.start;
            const absTo = line.from + ref.end;
            if (selectionOverlaps(state, absFrom, absTo))
              continue;
            const target = index.resolve(ref.id, sourcePath, ref.prefix);
            pending.push({
              from: absFrom,
              to: absTo,
              deco: import_view.Decoration.replace({
                widget: new IssueLinkWidget(ref.raw, target, callbacks.onNavigate, popover)
              })
            });
          }
        }
      }
      const builder = new import_state.RangeSetBuilder;
      pending.sort((a, b) => a.from - b.from || a.to - b.to);
      for (const item of pending)
        builder.add(item.from, item.to, item.deco);
      return builder.finish();
    }
  }, { decorations: (v) => v.decorations });
}

// src/readingView.ts
var SKIP_TAGS = new Set(["CODE", "PRE", "A", "SCRIPT", "STYLE"]);
var DEF_BRACKET_RE = /\[#(\d+)([A-Za-z])?\]/;
function shouldSkip(el) {
  for (let cur = el;cur; cur = cur.parentElement) {
    if (SKIP_TAGS.has(cur.tagName) || cur.classList.contains("oi-issue-def") || cur.classList.contains("oi-issue-link")) {
      return true;
    }
  }
  return false;
}
function replaceTextMatch(node, start, end, replacement) {
  const text = node.nodeValue || "";
  const frag = document.createDocumentFragment();
  if (start > 0)
    frag.appendChild(document.createTextNode(text.slice(0, start)));
  frag.appendChild(replacement);
  if (end < text.length)
    frag.appendChild(document.createTextNode(text.slice(end)));
  node.parentNode?.replaceChild(frag, node);
}
function createReadingViewPostProcessor(index, getTrackers, getPriorities, onNavigate, popover) {
  return (el, ctx) => {
    const trackers = getTrackers();
    if (trackers.length === 0)
      return;
    const fileTracker = ctx.sourcePath ? findTrackerForFile(ctx.sourcePath, trackers) : null;
    if (fileTracker) {
      const priorities = getPriorities();
      for (const container of Array.from(el.querySelectorAll("li, li > p, h1, h2, h3, h4, h5, h6"))) {
        for (const node of Array.from(container.childNodes)) {
          if (node.nodeType !== Node.TEXT_NODE)
            continue;
          const m = DEF_BRACKET_RE.exec(node.nodeValue || "");
          if (!m)
            continue;
          replaceTextMatch(node, m.index, m.index + m[0].length, createDefinitionBadgeEl(Number.parseInt(m[1], 10), expandPriorityCode(m[2], priorities)));
          break;
        }
      }
    }
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    for (let n = walker.nextNode();n; n = walker.nextNode()) {
      if (n.nodeValue?.includes("#") && !shouldSkip(n.parentElement))
        textNodes.push(n);
    }
    for (const node of textNodes) {
      const text = node.nodeValue || "";
      const refs = findIssueReferences(text).filter((r) => r.prefix ? Boolean(findTrackerByPrefix(r.prefix, trackers)) : Boolean(fileTracker));
      if (refs.length === 0)
        continue;
      const frag = document.createDocumentFragment();
      let cursor = 0;
      for (const ref of refs) {
        if (ref.start > cursor)
          frag.appendChild(document.createTextNode(text.slice(cursor, ref.start)));
        frag.appendChild(createReferenceLinkEl(ref.raw, index.resolve(ref.id, ctx.sourcePath, ref.prefix), onNavigate, popover));
        cursor = ref.end;
      }
      if (cursor < text.length)
        frag.appendChild(document.createTextNode(text.slice(cursor)));
      node.parentNode?.replaceChild(frag, node);
    }
  };
}

// src/settings.ts
var import_obsidian4 = require("obsidian");
class FolderSuggestModal extends import_obsidian4.FuzzySuggestModal {
  onChoose;
  constructor(app, onChoose) {
    super(app);
    this.onChoose = onChoose;
    this.setPlaceholder("Choose a folder to track issues in...");
  }
  getItems() {
    return this.app.vault.getAllLoadedFiles().filter((f) => f instanceof import_obsidian4.TFolder && !f.isRoot()).sort((a, b) => a.path.localeCompare(b.path));
  }
  getItemText(folder) {
    return folder.path;
  }
  onChooseItem(folder) {
    this.onChoose(folder.path);
  }
}

class IssuesSettingTab extends import_obsidian4.PluginSettingTab {
  plugin;
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    new import_obsidian4.Setting(containerEl).setName("Tracked folders").setDesc("Each folder has its own monotonic counter. Inside a folder use #123; from anywhere else use Prefix#123.").setHeading();
    const trackers = this.plugin.settings.trackers;
    if (trackers.length === 0) {
      new import_obsidian4.Setting(containerEl).setName("No tracked folders yet").setDesc("Add a folder below to index existing [#ID] tags and start minting new ones.");
    }
    trackers.forEach((tracker, i) => {
      const count = this.plugin.index.getCountForFolder(tracker.folder);
      const maxId = this.plugin.index.getMaxIdForFolder(tracker.folder);
      const desc = count > 0 ? `${count} issue${count === 1 ? "" : "s"} (max #${maxId})` : "No issues indexed";
      const row = new import_obsidian4.Setting(containerEl).setName(tracker.folder || "(Vault root)").setDesc(desc);
      row.addText((text) => {
        text.inputEl.classList.add("oi-tracker-input-folder");
        text.setPlaceholder("Folder path").setValue(tracker.folder).onChange((v) => {
          tracker.folder = normalizeFolderPath(v);
        });
        text.inputEl.addEventListener("blur", async () => {
          await this.plugin.saveSettings();
          await this.plugin.rescanAll();
          this.display();
        });
      });
      row.addText((text) => {
        text.inputEl.classList.add("oi-tracker-input-prefix");
        text.setPlaceholder("Prefix").setValue(tracker.prefix).onChange(async (v) => {
          tracker.prefix = v.trim();
          await this.plugin.saveSettings();
        });
      });
      row.addText((text) => {
        text.inputEl.classList.add("oi-tracker-input-next");
        text.inputEl.type = "number";
        text.inputEl.min = "1";
        text.setPlaceholder("Next #").setValue(String(tracker.nextId)).onChange(async (v) => {
          const parsed = Number.parseInt(v, 10);
          if (Number.isFinite(parsed) && parsed >= 1) {
            tracker.nextId = parsed;
            await this.plugin.saveSettings();
          }
        });
      });
      row.addButton((btn) => btn.setIcon("refresh-cw").setTooltip("Rescan folder").onClick(async () => {
        await this.plugin.rescanAll();
        new import_obsidian4.Notice(`Rescanned ${tracker.folder || "vault"} (next #${tracker.nextId})`);
        this.display();
      }));
      row.addButton((btn) => btn.setIcon("trash").setTooltip("Remove tracker").setWarning().onClick(async () => {
        trackers.splice(i, 1);
        await this.plugin.saveSettings();
        await this.plugin.rescanAll();
        this.display();
      }));
    });
    let newFolder = "";
    new import_obsidian4.Setting(containerEl).setName("Add tracked folder").setDesc("Pick a folder or enter a vault-relative path (e.g. Xurb).").addText((text) => text.setPlaceholder("Folder path").onChange((v) => newFolder = v)).addButton((btn) => btn.setButtonText("Browse...").onClick(() => {
      new FolderSuggestModal(this.app, (path) => void this.addTracker(path)).open();
    })).addButton((btn) => btn.setButtonText("Add").setCta().onClick(() => void this.addTracker(newFolder)));
    new import_obsidian4.Setting(containerEl).setName("Priorities").setDesc("Comma-separated priorities. Typing [#m, [#h, [#l (case-insensitive) or [#] auto-mints the next ID.").addText((text) => text.setPlaceholder("High, Med, Low").setValue(this.plugin.settings.priorities.join(", ")).onChange(async (v) => {
      this.plugin.settings.priorities = v.split(",").map((s) => s.trim()).filter(Boolean);
      await this.plugin.saveSettings();
    }));
  }
  async addTracker(rawFolder) {
    const folder = normalizeFolderPath(rawFolder);
    if (this.plugin.settings.trackers.some((t) => normalizeFolderPath(t.folder).toLowerCase() === folder.toLowerCase())) {
      new import_obsidian4.Notice(`Folder "${folder || "(Vault root)"}" is already tracked.`);
      return;
    }
    const tracker = { folder, prefix: defaultPrefixForFolder(folder), nextId: 1 };
    this.plugin.settings.trackers.push(tracker);
    await this.plugin.rescanAll();
    await this.plugin.saveSettings();
    new import_obsidian4.Notice(`Added tracker "${tracker.prefix}" (next #${tracker.nextId})`);
    this.display();
  }
}

// src/main.ts
class ObsidianIssuesPlugin extends import_obsidian5.Plugin {
  settings = { ...DEFAULT_SETTINGS };
  index;
  popover;
  async onload() {
    await this.loadSettings();
    this.popover = new IssuePopoverManager;
    this.index = new IssueIndex(this.app.vault, () => this.settings.trackers, () => this.settings.priorities);
    const onNavigate = (def, newLeaf) => {
      navigateToIssue(this.app, def, newLeaf);
    };
    this.registerEditorExtension(createLivePreviewExtension(this.index, () => this.settings.trackers, {
      getPriorities: () => this.settings.priorities,
      saveSettings: () => this.saveSettings(),
      onNavigate
    }, this.popover));
    this.registerMarkdownPostProcessor(createReadingViewPostProcessor(this.index, () => this.settings.trackers, () => this.settings.priorities, onNavigate, this.popover));
    this.registerView(ISSUES_VIEW_TYPE, (leaf) => new IssuesView(leaf, this));
    this.addRibbonIcon("list-todo", "Open Issues view", () => void this.activateIssuesView());
    this.addCommand({
      id: "open-issues-view",
      name: "Open Issues view",
      callback: () => void this.activateIssuesView()
    });
    this.addCommand({
      id: "rescan-issues",
      name: "Rescan issue folders",
      callback: async () => {
        await this.rescanAll();
        new import_obsidian5.Notice("Obsidian Issues: rescan complete.");
      }
    });
    this.addSettingTab(new IssuesSettingTab(this.app, this));
    this.registerEvent(this.app.vault.on("create", (file) => {
      if (file instanceof import_obsidian5.TFile && file.extension === "md")
        this.index.updateFile(file);
    }));
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (file instanceof import_obsidian5.TFile && file.extension === "md")
        this.index.updateFile(file);
    }));
    this.registerEvent(this.app.vault.on("delete", (file) => {
      if (file instanceof import_obsidian5.TFile && file.extension === "md")
        this.index.removeFile(file.path);
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (file instanceof import_obsidian5.TFile && file.extension === "md") {
        this.index.renameFile(file, oldPath);
      } else {
        this.index.removeFile(oldPath);
      }
    }));
    this.app.workspace.onLayoutReady(() => void this.rescanAll());
  }
  onunload() {
    this.popover?.hide();
  }
  async activateIssuesView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(ISSUES_VIEW_TYPE)[0];
    if (!leaf) {
      const rightLeaf = workspace.getRightLeaf(false);
      if (!rightLeaf)
        return;
      leaf = rightLeaf;
      await leaf.setViewState({ type: ISSUES_VIEW_TYPE, active: true });
    }
    workspace.revealLeaf(leaf);
  }
  async rescanAll() {
    await this.index.rebuildAll();
    let changed = false;
    for (const tracker of this.settings.trackers) {
      const maxExisting = this.index.getMaxIdForFolder(tracker.folder);
      if (maxExisting >= tracker.nextId) {
        tracker.nextId = maxExisting + 1;
        changed = true;
      }
    }
    if (changed)
      await this.saveSettings();
  }
  async loadSettings() {
    const saved = await this.loadData();
    this.settings = {
      trackers: (saved?.trackers ?? []).map((t) => ({
        folder: normalizeFolderPath(t.folder ?? ""),
        prefix: (t.prefix ?? "").trim(),
        nextId: Math.max(1, Number(t.nextId) || 1)
      })),
      priorities: Array.isArray(saved?.priorities) && saved.priorities.length > 0 ? saved.priorities : [...DEFAULT_SETTINGS.priorities]
    };
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
}
