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
var import_obsidian6 = require("obsidian");

// src/parser.ts
var TASK_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[([ xX])\]\s+)(.*)$/;
var BULLET_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+)(.*)$/;
var HEADING_LINE_RE = /^(\s*#{1,6}\s+)(.*)$/;
var BRACKET_TAG_RE = /\[#(\d+)([A-Za-z])?\](?!\()/g;
var ISSUE_REF_RE = /(?:^|[^\w/#&])(?:([A-Za-z][A-Za-z0-9_-]*)#(\d+)|#(\d+))(?![\w#])/g;
var DEFAULT_PRIORITIES = ["High", "Med", "Low"];
function expandPriorityCode(code, priorities = DEFAULT_PRIORITIES) {
  if (!code)
    return;
  const letter = code.trim().toLowerCase();
  if (!letter)
    return;
  return priorities.find((p) => shortenPriorityCode(p) === letter) ?? code.trim().toUpperCase();
}
function shortenPriorityCode(priority) {
  if (!priority)
    return "";
  const trimmed = priority.trim();
  return trimmed ? trimmed[0].toLowerCase() : "";
}
function normalizeFolderPath(folder) {
  return folder.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}
function defaultPrefixForFolder(folder) {
  const normalized = normalizeFolderPath(folder);
  if (!normalized)
    return "VAULT";
  const last = normalized.split("/").pop() || normalized;
  const cleaned = last.replace(/[^A-Za-z0-9_-]/g, "");
  return cleaned || "ISSUE";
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
  if (!target)
    return null;
  return trackers.find((t) => t.prefix.trim().toLowerCase() === target) ?? null;
}
function getIgnoredSpans(line) {
  const spans = [];
  let i = 0;
  while (i < line.length) {
    if (line[i] === "`") {
      let ticks = 0;
      while (i + ticks < line.length && line[i + ticks] === "`")
        ticks++;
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
  let m;
  while ((m = urlRe.exec(line)) !== null) {
    spans.push({ start: m.index, end: m.index + m[0].length });
  }
  return spans;
}
function overlapsAny(start, end, spans) {
  for (const span of spans) {
    if (start < span.end && end > span.start)
      return true;
  }
  return false;
}
function cleanTaskTitle(line, prefixLen, tagStart, tagEnd) {
  const before = line.slice(prefixLen, tagStart);
  const after = line.slice(tagEnd);
  return (before + " " + after).replace(/\s+/g, " ").replace(/\s+([—–,.;:])/g, " $1").replace(/\*\*(.*?)\*\*/g, "$1").replace(/__(.*?)__/g, "$1").trim();
}
function parseTaskDefinition(line, priorities = DEFAULT_PRIORITIES) {
  const taskMatch = TASK_LINE_RE.exec(line);
  const match = taskMatch || BULLET_LINE_RE.exec(line) || HEADING_LINE_RE.exec(line);
  if (!match)
    return null;
  const prefixLen = match[1].length;
  const checked = taskMatch ? taskMatch[2].toLowerCase() === "x" : false;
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
    return {
      id,
      priority: expandPriorityCode(m[2], priorities),
      checked,
      title: cleanTaskTitle(line, prefixLen, start, end),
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
    const fullMatch = m[0];
    const prefix = m[1] || undefined;
    const idStr = m[2] || m[3];
    const token = prefix ? `${prefix}#${idStr}` : `#${idStr}`;
    const start = m.index + (fullMatch.length - token.length);
    const end = start + token.length;
    if (overlapsAny(start, end, ignored))
      continue;
    if (excludeRange && start < excludeRange.end && end > excludeRange.start)
      continue;
    const id = Number.parseInt(idStr, 10);
    if (!Number.isFinite(id))
      continue;
    results.push({ raw: token, prefix, id, start, end });
  }
  return results;
}
function formatMintedTag(id, priority) {
  return `[#${id}${shortenPriorityCode(priority)}]`;
}
function isTaskLine(line) {
  return TASK_LINE_RE.test(line);
}
function computeMintInsertion(line, cursorCh, tag) {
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
function matchAutoMintTrigger(line, cursorCh, priorities) {
  const before = line.slice(0, cursorCh);
  const ignored = getIgnoredSpans(line);
  if (before.endsWith("[#]")) {
    const start2 = cursorCh - 3;
    if (overlapsAny(start2, cursorCh, ignored))
      return null;
    return { start: start2, end: cursorCh, priorityCode: "" };
  }
  const m = /\[#([A-Za-z])$/.exec(before);
  if (!m)
    return null;
  const letter = m[1].toLowerCase();
  const validCodes = new Set(priorities.map((p) => shortenPriorityCode(p)).filter(Boolean));
  if (!validCodes.has(letter))
    return null;
  const start = cursorCh - 3;
  const end = line[cursorCh] === "]" ? cursorCh + 1 : cursorCh;
  if (overlapsAny(start, end, ignored))
    return null;
  return { start, end, priorityCode: letter };
}

// src/index.ts
class IssueIndex {
  vault;
  getTrackers;
  getPriorities;
  byFile = new Map;
  byTracker = new Map;
  listeners = new Set;
  constructor(vault, getTrackers, getPriorities = () => ["High", "Med", "Low"]) {
    this.vault = vault;
    this.getTrackers = getTrackers;
    this.getPriorities = getPriorities;
  }
  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emitChange() {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {}
    }
  }
  async rebuildAll() {
    this.byFile.clear();
    this.byTracker.clear();
    const trackers = this.getTrackers();
    if (trackers.length === 0) {
      this.emitChange();
      return;
    }
    const files = this.vault.getMarkdownFiles();
    await Promise.all(files.map(async (file) => {
      const tracker = findTrackerForFile(file.path, trackers);
      if (!tracker)
        return;
      const content = await this.vault.cachedRead(file);
      this.indexContent(file.path, content, tracker);
    }));
    this.rebuildTrackerLookup();
    this.emitChange();
  }
  async updateFile(file) {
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
  removeFile(filePath) {
    if (this.byFile.delete(filePath)) {
      this.rebuildTrackerLookup();
      this.emitChange();
    }
  }
  async renameFile(file, oldPath) {
    this.byFile.delete(oldPath);
    await this.updateFile(file);
  }
  indexContent(filePath, content, tracker) {
    const lines = content.split(/\r?\n/);
    const entries = [];
    let inFence = false;
    let fenceChar = "";
    for (let i = 0;i < lines.length; i++) {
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
      if (inFence)
        continue;
      const parsed = parseTaskDefinition(line, this.getPriorities());
      if (!parsed)
        continue;
      entries.push({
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
        tagEnd: parsed.tagEnd
      });
    }
    if (entries.length > 0) {
      this.byFile.set(filePath, entries);
    } else {
      this.byFile.delete(filePath);
    }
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
        if (!map.has(def.id)) {
          map.set(def.id, def);
        }
      }
    }
  }
  resolve(id, sourceFilePath, prefix) {
    const trackers = this.getTrackers();
    const tracker = prefix ? findTrackerByPrefix(prefix, trackers) : findTrackerForFile(sourceFilePath, trackers);
    if (!tracker)
      return null;
    const key = normalizeFolderPath(tracker.folder).toLowerCase();
    return this.byTracker.get(key)?.get(id) ?? null;
  }
  getMaxIdForFolder(folder) {
    const key = normalizeFolderPath(folder).toLowerCase();
    const map = this.byTracker.get(key);
    if (!map)
      return 0;
    let max = 0;
    for (const id of map.keys()) {
      if (id > max)
        max = id;
    }
    return max;
  }
  getCountForFolder(folder) {
    const key = normalizeFolderPath(folder).toLowerCase();
    return this.byTracker.get(key)?.size ?? 0;
  }
  getIssuesForFolder(folder) {
    if (folder !== undefined) {
      const key = normalizeFolderPath(folder).toLowerCase();
      const map = this.byTracker.get(key);
      return map ? Array.from(map.values()) : [];
    }
    const all = [];
    for (const map of this.byTracker.values()) {
      for (const def of map.values()) {
        all.push(def);
      }
    }
    return all;
  }
  getDefinitionAtLine(filePath, line) {
    const entries = this.byFile.get(filePath);
    if (!entries)
      return null;
    return entries.find((d) => d.line === line) ?? null;
  }
  allocateNextId(tracker) {
    const maxExisting = this.getMaxIdForFolder(tracker.folder);
    const next = Math.max(tracker.nextId, maxExisting + 1, 1);
    tracker.nextId = next + 1;
    return next;
  }
}

// src/issuesView.ts
var import_obsidian2 = require("obsidian");

// src/filter.ts
function priorityRank(priority, order) {
  if (!priority)
    return order.length + 1;
  const first = (priority.split(",")[0] ?? priority).trim().toLowerCase();
  const idx = order.findIndex((p) => p.trim().toLowerCase() === first);
  return idx === -1 ? order.length : idx;
}
function filterAndSortIssues(issues, opts) {
  const q = opts.search.trim().toLowerCase();
  const prioFilter = opts.priority.trim().toLowerCase();
  const filtered = issues.filter((issue) => {
    if (opts.status === "open" && issue.checked)
      return false;
    if (opts.status === "done" && !issue.checked)
      return false;
    if (prioFilter) {
      const issuePrio = (issue.priority ?? "").trim().toLowerCase();
      const firstToken = (issuePrio.split(",")[0] ?? "").trim();
      if (issuePrio !== prioFilter && firstToken !== prioFilter)
        return false;
    }
    if (q) {
      const haystack = `${issue.prefix}#${issue.id} #${issue.id} ${issue.priority ?? ""} ${issue.title} ${issue.filePath}`.toLowerCase();
      if (!haystack.includes(q))
        return false;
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
        const diff = priorityRank(a.priority, opts.priorityOrder) - priorityRank(b.priority, opts.priorityOrder);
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
function setCheckboxOnLine(line, checked) {
  const m = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+.*)$/.exec(line);
  if (!m)
    return null;
  return `${m[1]}${checked ? "x" : " "}${m[3]}`;
}
function getCheckboxCharIndex(line) {
  const m = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+)/.exec(line);
  return m ? m[1].length : -1;
}

// src/navigation.ts
var import_obsidian = require("obsidian");
async function navigateToIssue(app, def, openInNewLeaf = false) {
  const abstractFile = app.vault.getAbstractFileByPath(def.filePath);
  if (!(abstractFile instanceof import_obsidian.TFile)) {
    new import_obsidian.Notice(`Issue #${def.id} file not found: ${def.filePath}`);
    return;
  }
  const leaf = app.workspace.getLeaf(openInNewLeaf ? "tab" : false);
  await leaf.openFile(abstractFile, {
    active: true,
    eState: { line: def.line }
  });
  if (leaf.view instanceof import_obsidian.MarkdownView && leaf.view.getMode() === "source") {
    const pos = { line: def.line, ch: 0 };
    leaf.view.editor.setCursor(pos);
    leaf.view.editor.scrollIntoView({ from: pos, to: pos }, true);
  }
}

// src/popover.ts
function priorityClassName(priority) {
  const firstToken = priority.split(",")[0] ?? priority;
  const slug = firstToken.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  return `oi-priority-${slug}`;
}
function createDefinitionBadgeEl(id, priority) {
  const badge = document.createElement("span");
  badge.className = "oi-issue-def";
  if (priority) {
    const prioEl = document.createElement("span");
    prioEl.className = `oi-issue-priority ${priorityClassName(priority)}`;
    prioEl.textContent = priority;
    badge.appendChild(prioEl);
  }
  const idEl = document.createElement("span");
  idEl.className = "oi-issue-def-id";
  idEl.textContent = `#${id}`;
  badge.appendChild(idEl);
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
  if (def.checked) {
    link.classList.add("is-checked");
  }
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
    const pop = document.createElement("div");
    pop.className = "oi-popover";
    const header = document.createElement("div");
    header.className = "oi-popover-header";
    const idSpan = document.createElement("span");
    idSpan.className = "oi-popover-id";
    idSpan.textContent = `${def.prefix}#${def.id}`;
    header.appendChild(idSpan);
    if (def.priority) {
      const prioSpan = document.createElement("span");
      prioSpan.className = `oi-issue-priority ${priorityClassName(def.priority)}`;
      prioSpan.textContent = def.priority;
      header.appendChild(prioSpan);
    }
    const statusSpan = document.createElement("span");
    statusSpan.className = `oi-popover-status${def.checked ? " is-checked" : ""}`;
    statusSpan.textContent = def.checked ? "Done" : "Open";
    header.appendChild(statusSpan);
    pop.appendChild(header);
    const title = document.createElement("div");
    title.className = "oi-popover-title";
    title.textContent = def.title || "(untitled issue)";
    pop.appendChild(title);
    const meta = document.createElement("div");
    meta.className = "oi-popover-meta";
    meta.textContent = `${def.filePath}:${def.line + 1}`;
    pop.appendChild(meta);
    document.body.appendChild(pop);
    this.el = pop;
    this.position(anchor, pop);
  }
  position(anchor, pop) {
    const rect = anchor.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const margin = 8;
    let left = rect.left;
    if (left + popRect.width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - popRect.width - margin);
    }
    let top = rect.bottom + 6;
    if (top + popRect.height > window.innerHeight - margin) {
      top = Math.max(margin, rect.top - popRect.height - 6);
    }
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }
  hide() {
    if (this.el) {
      this.el.remove();
      this.el = null;
    }
  }
  destroy() {
    this.hide();
  }
}

// src/issuesView.ts
var ISSUES_VIEW_TYPE = "obsidian-issues-view";
var ALL_FOLDERS_VALUE = "__ALL__";

class IssuesView extends import_obsidian2.ItemView {
  plugin;
  selectedFolder = ALL_FOLDERS_VALUE;
  statusFilter = "open";
  priorityFilter = "";
  sortMode = "id-desc";
  searchQuery = "";
  unsubscribeIndex = null;
  undoStack = [];
  redoStack = [];
  folderSelectEl = null;
  prioritySelectEl = null;
  summaryEl = null;
  listEl = null;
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
    this.pickInitialFolder();
    this.buildLayout();
    this.renderList();
    this.unsubscribeIndex = this.plugin.index.onChange(() => {
      this.syncFolderOptions();
      this.renderList();
    });
    this.registerDomEvent(document, "keydown", (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey)
        return;
      if (this.app.workspace.getActiveViewOfType(IssuesView) !== this)
        return;
      const activeEl = document.activeElement;
      if (activeEl instanceof HTMLInputElement && activeEl.type !== "checkbox") {
        return;
      }
      if (activeEl instanceof HTMLTextAreaElement)
        return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        if (this.undoStack.length > 0) {
          e.preventDefault();
          this.undoLastToggle();
        }
      } else if (key === "z" && e.shiftKey || key === "y") {
        if (this.redoStack.length > 0) {
          e.preventDefault();
          this.redoLastToggle();
        }
      }
    });
  }
  async onClose() {
    this.unsubscribeIndex?.();
    this.unsubscribeIndex = null;
    this.contentEl.empty();
  }
  refresh() {
    this.syncFolderOptions();
    this.renderList();
  }
  pickInitialFolder() {
    const trackers = this.plugin.settings.trackers;
    if (trackers.length === 0) {
      this.selectedFolder = ALL_FOLDERS_VALUE;
      return;
    }
    const activeFile = this.app.workspace.getActiveFile();
    if (activeFile) {
      const activeTracker = findTrackerForFile(activeFile.path, trackers);
      if (activeTracker) {
        this.selectedFolder = normalizeFolderPath(activeTracker.folder);
        return;
      }
    }
    this.selectedFolder = normalizeFolderPath(trackers[0].folder);
  }
  buildLayout() {
    const root = this.contentEl;
    root.empty();
    root.addClass("oi-view");
    const controls = root.createDiv({ cls: "oi-view-controls" });
    const folderRow = controls.createDiv({ cls: "oi-view-row" });
    this.folderSelectEl = folderRow.createEl("select", { cls: "dropdown oi-view-select-folder" });
    this.folderSelectEl.addEventListener("change", () => {
      this.selectedFolder = this.folderSelectEl?.value ?? ALL_FOLDERS_VALUE;
      this.priorityFilter = "";
      this.renderList();
    });
    const rescanBtn = folderRow.createEl("button", {
      cls: "clickable-icon oi-view-icon-btn",
      attr: { "aria-label": "Rescan issue folders" },
      text: "↻"
    });
    rescanBtn.addEventListener("click", async () => {
      await this.plugin.rescanAll();
      this.refresh();
    });
    const searchRow = controls.createDiv({ cls: "oi-view-row" });
    const searchInput = searchRow.createEl("input", {
      cls: "oi-view-search",
      type: "search",
      placeholder: "Filter by #ID, title, priority, or file..."
    });
    searchInput.value = this.searchQuery;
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
      btn.addEventListener("click", () => {
        this.statusFilter = status;
        this.updateStatusPills();
        this.renderList();
      });
      this.statusButtons.set(status, btn);
    }
    this.updateStatusPills();
    this.prioritySelectEl = filterRow.createEl("select", { cls: "dropdown oi-view-select-sm" });
    this.prioritySelectEl.addEventListener("change", () => {
      this.priorityFilter = this.prioritySelectEl?.value ?? "";
      this.renderList();
    });
    const sortSelect = filterRow.createEl("select", { cls: "dropdown oi-view-select-sm" });
    const sortOptions = [
      ["id-desc", "Newest #"],
      ["id-asc", "Oldest #"],
      ["priority", "Priority"],
      ["file", "By file"]
    ];
    for (const [val, label] of sortOptions) {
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
    this.syncFolderOptions();
  }
  updateStatusPills() {
    for (const [status, btn] of this.statusButtons) {
      btn.toggleClass("is-active", status === this.statusFilter);
    }
  }
  syncFolderOptions() {
    const select = this.folderSelectEl;
    if (!select)
      return;
    const trackers = this.plugin.settings.trackers;
    select.empty();
    if (trackers.length === 0) {
      select.createEl("option", { value: ALL_FOLDERS_VALUE, text: "No tracked folders" });
      this.selectedFolder = ALL_FOLDERS_VALUE;
      return;
    }
    if (trackers.length > 1) {
      select.createEl("option", { value: ALL_FOLDERS_VALUE, text: "All tracked folders" });
    }
    const validFolders = new Set;
    for (const t of trackers) {
      const norm = normalizeFolderPath(t.folder);
      validFolders.add(norm);
      const count = this.plugin.index.getCountForFolder(norm);
      const label = `${t.prefix || norm || "Vault"} (${count})`;
      select.createEl("option", { value: norm, text: label });
    }
    if (this.selectedFolder !== ALL_FOLDERS_VALUE && !validFolders.has(this.selectedFolder)) {
      this.selectedFolder = trackers.length === 1 ? normalizeFolderPath(trackers[0].folder) : ALL_FOLDERS_VALUE;
    } else if (trackers.length === 1) {
      this.selectedFolder = normalizeFolderPath(trackers[0].folder);
    }
    select.value = this.selectedFolder;
  }
  syncPriorityOptions(folderIssues) {
    const select = this.prioritySelectEl;
    if (!select)
      return;
    const seen = new Set;
    for (const p of this.plugin.settings.priorities) {
      if (p.trim())
        seen.add(p.trim());
    }
    for (const issue of folderIssues) {
      if (issue.priority) {
        const first = (issue.priority.split(",")[0] ?? issue.priority).trim();
        if (first)
          seen.add(first);
      }
    }
    const prev = this.priorityFilter;
    select.empty();
    select.createEl("option", { value: "", text: "All labels" });
    for (const label of seen) {
      select.createEl("option", { value: label, text: label });
    }
    if (prev && Array.from(seen).some((s) => s.toLowerCase() === prev.toLowerCase())) {
      select.value = prev;
    } else {
      this.priorityFilter = "";
      select.value = "";
    }
  }
  renderList() {
    if (!this.listEl || !this.summaryEl)
      return;
    const trackers = this.plugin.settings.trackers;
    if (trackers.length === 0) {
      this.summaryEl.setText("");
      this.listEl.empty();
      this.listEl.createDiv({
        cls: "oi-view-empty",
        text: "Add a tracked folder in Settings → Obsidian Issues to view issues here."
      });
      return;
    }
    const folderArg = this.selectedFolder === ALL_FOLDERS_VALUE ? undefined : this.selectedFolder;
    const rawIssues = this.plugin.index.getIssuesForFolder(folderArg);
    this.syncPriorityOptions(rawIssues);
    const visible = filterAndSortIssues(rawIssues, {
      status: this.statusFilter,
      priority: this.priorityFilter,
      search: this.searchQuery,
      sort: this.sortMode,
      priorityOrder: this.plugin.settings.priorities
    });
    const openCount = rawIssues.filter((i) => !i.checked).length;
    const doneCount = rawIssues.length - openCount;
    this.summaryEl.setText(`Showing ${visible.length} of ${rawIssues.length} (${openCount} open, ${doneCount} done)`);
    this.listEl.empty();
    if (visible.length === 0) {
      this.listEl.createDiv({
        cls: "oi-view-empty",
        text: "No issues match the current filter."
      });
      return;
    }
    const showPrefix = this.selectedFolder === ALL_FOLDERS_VALUE && trackers.length > 1;
    let lastFileGroup = "";
    for (const issue of visible) {
      if (this.sortMode === "file" && issue.filePath !== lastFileGroup) {
        lastFileGroup = issue.filePath;
        this.listEl.createDiv({
          cls: "oi-view-group-header",
          text: issue.filePath
        });
      }
      this.renderIssueRow(this.listEl, issue, showPrefix);
    }
  }
  renderIssueRow(container, issue, showPrefix) {
    const row = container.createDiv({
      cls: `oi-view-item${issue.checked ? " is-checked" : ""}`
    });
    if (isTaskLine(issue.rawLine)) {
      const cb = row.createEl("input", {
        type: "checkbox",
        cls: "task-list-item-checkbox oi-view-checkbox"
      });
      cb.checked = issue.checked;
      cb.addEventListener("click", (e) => {
        e.stopPropagation();
      });
      cb.addEventListener("change", () => {
        this.toggleIssueCheckbox(issue);
      });
    } else {
      row.createSpan({ cls: "oi-view-bullet", text: "•" });
    }
    const body = row.createDiv({ cls: "oi-view-item-body" });
    const topLine = body.createDiv({ cls: "oi-view-item-top" });
    topLine.createSpan({
      cls: "oi-view-item-id",
      text: showPrefix ? `${issue.prefix}#${issue.id}` : `#${issue.id}`
    });
    if (issue.priority) {
      topLine.createSpan({
        cls: `oi-issue-priority ${priorityClassName(issue.priority)}`,
        text: issue.priority
      });
    }
    const fileName = issue.filePath.split("/").pop() || issue.filePath;
    topLine.createSpan({
      cls: "oi-view-item-file",
      text: `${fileName}:${issue.line + 1}`,
      attr: { title: `${issue.filePath}:${issue.line + 1}` }
    });
    body.createDiv({
      cls: "oi-view-item-title",
      text: issue.title || "(untitled issue)"
    });
    row.addEventListener("click", (e) => {
      navigateToIssue(this.app, issue, e.ctrlKey || e.metaKey);
    });
    row.addEventListener("mousedown", (e) => {
      if (e.button === 1) {
        e.preventDefault();
        navigateToIssue(this.app, issue, true);
      }
    });
  }
  async toggleIssueCheckbox(issue) {
    const nextChecked = !issue.checked;
    const applied = await this.applyCheckboxState(issue.filePath, issue.line, nextChecked);
    if (!applied)
      return;
    this.undoStack.push({
      trackerFolder: issue.trackerFolder,
      issueId: issue.id,
      filePath: issue.filePath,
      line: issue.line,
      prevChecked: issue.checked,
      nextChecked
    });
    if (this.undoStack.length > 50) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }
  async undoLastToggle() {
    const entry = this.undoStack.pop();
    if (!entry)
      return;
    const current = this.plugin.index.resolve(entry.issueId, entry.filePath);
    const filePath = current?.filePath ?? entry.filePath;
    const line = current?.line ?? entry.line;
    const applied = await this.applyCheckboxState(filePath, line, entry.prevChecked);
    if (applied) {
      this.redoStack.push({ ...entry, filePath, line });
      new import_obsidian2.Notice(`Undid #${entry.issueId} (${entry.prevChecked ? "Done" : "Open"})`);
    }
  }
  async redoLastToggle() {
    const entry = this.redoStack.pop();
    if (!entry)
      return;
    const current = this.plugin.index.resolve(entry.issueId, entry.filePath);
    const filePath = current?.filePath ?? entry.filePath;
    const line = current?.line ?? entry.line;
    const applied = await this.applyCheckboxState(filePath, line, entry.nextChecked);
    if (applied) {
      this.undoStack.push({ ...entry, filePath, line });
      new import_obsidian2.Notice(`Redid #${entry.issueId} (${entry.nextChecked ? "Done" : "Open"})`);
    }
  }
  async applyCheckboxState(filePath, line, checked) {
    let openView = null;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (!openView && leaf.view instanceof import_obsidian2.MarkdownView && leaf.view.file?.path === filePath && leaf.view.getMode() === "source") {
        openView = leaf.view;
      }
    });
    if (openView) {
      const editor = openView.editor;
      const currentLine = editor.getLine(line);
      const ch = getCheckboxCharIndex(currentLine);
      if (ch !== -1) {
        editor.replaceRange(checked ? "x" : " ", { line, ch }, { line, ch: ch + 1 });
        return true;
      }
    }
    const file = this.app.vault.getAbstractFileByPath(filePath);
    if (!(file instanceof import_obsidian2.TFile))
      return false;
    let changed = false;
    await this.app.vault.process(file, (content) => {
      const eol = content.includes(`\r
`) ? `\r
` : `
`;
      const lines = content.split(/\r?\n/);
      const current = lines[line];
      if (current === undefined)
        return content;
      const updated = setCheckboxOnLine(current, checked);
      if (!updated)
        return content;
      lines[line] = updated;
      changed = true;
      return lines.join(eol);
    });
    return changed;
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
    if (!(other instanceof IssueLinkWidget))
      return false;
    return other.label === this.label && other.def?.filePath === this.def?.filePath && other.def?.line === this.def?.line && other.def?.checked === this.def?.checked && other.def?.title === this.def?.title && other.def?.priority === this.def?.priority;
  }
  toDOM() {
    return createReferenceLinkEl(this.label, this.def, this.onNavigate, this.popover);
  }
  ignoreEvent() {
    return true;
  }
}
function selectionOverlaps(state, from, to) {
  for (const range of state.selection.ranges) {
    if (range.from <= to && range.to >= from) {
      return true;
    }
  }
  return false;
}
function getSourceFilePath(state) {
  try {
    const info = state.field(import_obsidian3.editorInfoField, false);
    return info?.file?.path ?? "";
  } catch {
    return "";
  }
}
function isLivePreview(state) {
  try {
    return Boolean(state.field(import_obsidian3.editorLivePreviewField, false));
  } catch {
    return false;
  }
}
function isLineInsideFence(state, targetLineNum) {
  let inFence = false;
  let fenceChar = "";
  for (let ln = 1;ln <= targetLineNum; ln++) {
    const fm = /^\s*(`{3,}|~{3,})/.exec(state.doc.line(ln).text);
    if (fm) {
      if (!inFence) {
        inFence = true;
        fenceChar = fm[1][0];
      } else if (fm[1][0] === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
    }
  }
  return inFence;
}
function createLivePreviewExtension(index, getTrackers, callbacks, popover) {
  return import_view.ViewPlugin.fromClass(class {
    decorations;
    constructor(view) {
      this.decorations = this.buildDecorations(view);
    }
    update(update) {
      if (update.docChanged) {
        this.maybeAutoMint(update);
      }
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
      const sourcePath = getSourceFilePath(state);
      if (!sourcePath)
        return;
      const tracker = findTrackerForFile(sourcePath, getTrackers());
      if (!tracker)
        return;
      const cursorPos = ranges[0].from;
      const line = state.doc.lineAt(cursorPos);
      const cursorCh = cursorPos - line.from;
      const trigger = matchAutoMintTrigger(line.text, cursorCh, callbacks.getPriorities());
      if (!trigger)
        return;
      if (isLineInsideFence(state, line.number))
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
      if (!isLivePreview(state)) {
        return import_view.Decoration.none;
      }
      const trackers = getTrackers();
      if (trackers.length === 0) {
        return import_view.Decoration.none;
      }
      const sourcePath = getSourceFilePath(state);
      const fileTracker = sourcePath ? findTrackerForFile(sourcePath, trackers) : null;
      const builder = new import_state.RangeSetBuilder;
      const processedLines = new Set;
      const maxVisiblePos = view.visibleRanges.reduce((m, r) => Math.max(m, r.to), 0);
      const maxLineNum = state.doc.lineAt(maxVisiblePos).number;
      const fencedLines = new Set;
      let inFence = false;
      let fenceChar = "";
      for (let ln = 1;ln <= maxLineNum; ln++) {
        const text = state.doc.line(ln).text;
        const fm = /^\s*(`{3,}|~{3,})/.exec(text);
        if (fm) {
          fencedLines.add(ln);
          if (!inFence) {
            inFence = true;
            fenceChar = fm[1][0];
          } else if (fm[1][0] === fenceChar) {
            inFence = false;
            fenceChar = "";
          }
        } else if (inFence) {
          fencedLines.add(ln);
        }
      }
      const pending = [];
      for (const { from, to } of view.visibleRanges) {
        let lineNum = state.doc.lineAt(from).number;
        const endLineNum = state.doc.lineAt(to).number;
        for (;lineNum <= endLineNum; lineNum++) {
          if (processedLines.has(lineNum) || fencedLines.has(lineNum))
            continue;
          processedLines.add(lineNum);
          const line = state.doc.line(lineNum);
          const text = line.text;
          let excludeRange;
          if (fileTracker) {
            const def = parseTaskDefinition(text, callbacks.getPriorities());
            if (def) {
              excludeRange = { start: def.tagStart, end: def.tagEnd };
              const absFrom = line.from + def.tagStart;
              const absTo = line.from + def.tagEnd;
              if (!selectionOverlaps(state, absFrom, absTo)) {
                pending.push({
                  from: absFrom,
                  to: absTo,
                  deco: import_view.Decoration.replace({
                    widget: new IssueDefWidget(def.id, def.priority)
                  })
                });
              }
            }
          }
          const refs = findIssueReferences(text, excludeRange);
          for (const ref of refs) {
            if (ref.prefix) {
              if (!findTrackerByPrefix(ref.prefix, trackers))
                continue;
            } else if (!fileTracker) {
              continue;
            }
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
      pending.sort((a, b) => a.from - b.from || a.to - b.to);
      for (const item of pending) {
        builder.add(item.from, item.to, item.deco);
      }
      return builder.finish();
    }
  }, {
    decorations: (v) => v.decorations
  });
}

// src/mint.ts
var import_obsidian4 = require("obsidian");
async function mintIssueAtCursor(editor, view, ctx, priority) {
  const file = view.file;
  if (!file) {
    new import_obsidian4.Notice("No active file.");
    return null;
  }
  const tracker = findTrackerForFile(file.path, ctx.settings.trackers);
  if (!tracker) {
    new import_obsidian4.Notice(`No issue tracker configured for "${file.path}". Add its folder in Obsidian Issues settings.`);
    return null;
  }
  const mintedId = ctx.index.allocateNextId(tracker);
  await ctx.saveSettings();
  const tag = formatMintedTag(mintedId, priority);
  const cursor = editor.getCursor();
  const lineText = editor.getLine(cursor.line);
  const { ch, text } = computeMintInsertion(lineText, cursor.ch, tag);
  editor.replaceRange(text, { line: cursor.line, ch });
  editor.setCursor({ line: cursor.line, ch: ch + text.length });
  return mintedId;
}

class PriorityPickerModal extends import_obsidian4.FuzzySuggestModal {
  priorities;
  onSelect;
  constructor(app, priorities, onSelect) {
    super(app);
    this.priorities = priorities;
    this.onSelect = onSelect;
    this.setPlaceholder("Select priority for new issue ID...");
  }
  getItems() {
    return [...this.priorities, "None"];
  }
  getItemText(item) {
    return item;
  }
  onChooseItem(item) {
    this.onSelect(item === "None" ? undefined : item);
  }
}

// src/readingView.ts
var SKIP_TAGS = new Set(["CODE", "PRE", "A", "SCRIPT", "STYLE"]);
var DEF_BRACKET_RE = /\[#(\d+)([A-Za-z])?\]/;
function shouldSkipElement(el) {
  let cur = el;
  while (cur) {
    if (SKIP_TAGS.has(cur.tagName))
      return true;
    if (cur.classList.contains("oi-issue-def") || cur.classList.contains("oi-issue-link")) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}
function decorateTaskDefinitions(el, priorities) {
  const containers = el.querySelectorAll("li, li > p, h1, h2, h3, h4, h5, h6");
  for (const container of Array.from(containers)) {
    for (const node of Array.from(container.childNodes)) {
      if (node.nodeType !== Node.TEXT_NODE)
        continue;
      const text = node.nodeValue || "";
      const m = DEF_BRACKET_RE.exec(text);
      if (!m)
        continue;
      const id = Number.parseInt(m[1], 10);
      const priority = expandPriorityCode(m[2], priorities);
      const frag = document.createDocumentFragment();
      if (m.index > 0) {
        frag.appendChild(document.createTextNode(text.slice(0, m.index)));
      }
      frag.appendChild(createDefinitionBadgeEl(id, priority));
      const after = text.slice(m.index + m[0].length);
      if (after) {
        frag.appendChild(document.createTextNode(after));
      }
      node.parentNode?.replaceChild(frag, node);
      break;
    }
  }
}
function createReadingViewPostProcessor(index, getTrackers, getPriorities, onNavigate, popover) {
  return (el, ctx) => {
    const trackers = getTrackers();
    if (trackers.length === 0)
      return;
    const fileTracker = ctx.sourcePath ? findTrackerForFile(ctx.sourcePath, trackers) : null;
    if (fileTracker) {
      decorateTaskDefinitions(el, getPriorities());
    }
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let current = walker.nextNode();
    while (current) {
      if (current.nodeType === Node.TEXT_NODE && current.nodeValue?.includes("#")) {
        if (!shouldSkipElement(current.parentElement)) {
          textNodes.push(current);
        }
      }
      current = walker.nextNode();
    }
    for (const textNode of textNodes) {
      const text = textNode.nodeValue || "";
      const refs = findIssueReferences(text).filter((ref) => ref.prefix ? Boolean(findTrackerByPrefix(ref.prefix, trackers)) : Boolean(fileTracker));
      if (refs.length === 0)
        continue;
      const frag = document.createDocumentFragment();
      let cursor = 0;
      for (const ref of refs) {
        if (ref.start > cursor) {
          frag.appendChild(document.createTextNode(text.slice(cursor, ref.start)));
        }
        const target = index.resolve(ref.id, ctx.sourcePath, ref.prefix);
        frag.appendChild(createReferenceLinkEl(ref.raw, target, onNavigate, popover));
        cursor = ref.end;
      }
      if (cursor < text.length) {
        frag.appendChild(document.createTextNode(text.slice(cursor)));
      }
      textNode.parentNode?.replaceChild(frag, textNode);
    }
  };
}

// src/settings.ts
var import_obsidian5 = require("obsidian");
class FolderSuggestModal extends import_obsidian5.FuzzySuggestModal {
  onChoose;
  constructor(app, onChoose) {
    super(app);
    this.onChoose = onChoose;
    this.setPlaceholder("Choose a folder to track issues in...");
  }
  getItems() {
    const folders = [];
    for (const file of this.app.vault.getAllLoadedFiles()) {
      if (file instanceof import_obsidian5.TFolder && !file.isRoot()) {
        folders.push(file);
      }
    }
    folders.sort((a, b) => a.path.localeCompare(b.path));
    return folders;
  }
  getItemText(folder) {
    return folder.path;
  }
  onChooseItem(folder) {
    this.onChoose(folder.path);
  }
}

class IssuesSettingTab extends import_obsidian5.PluginSettingTab {
  plugin;
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    new import_obsidian5.Setting(containerEl).setName("Tracked folders").setDesc("Each folder has its own monotonic counter. Inside a folder use #123; from anywhere else use Prefix#123.").setHeading();
    const trackers = this.plugin.settings.trackers;
    if (trackers.length === 0) {
      new import_obsidian5.Setting(containerEl).setName("No tracked folders yet").setDesc("Add a folder below to index existing #IDs and start minting new ones.");
    }
    for (let i = 0;i < trackers.length; i++) {
      const tracker = trackers[i];
      const count = this.plugin.index.getCountForFolder(tracker.folder);
      const maxId = this.plugin.index.getMaxIdForFolder(tracker.folder);
      const summary = count > 0 ? `${count} issue${count === 1 ? "" : "s"} indexed (max #${maxId})` : "No issues indexed yet";
      const row = new import_obsidian5.Setting(containerEl).setName(tracker.folder || "(Vault root)").setDesc(summary);
      row.addText((text) => {
        text.inputEl.classList.add("oi-tracker-input-folder");
        text.setPlaceholder("Folder path").setValue(tracker.folder).onChange((val) => {
          tracker.folder = normalizeFolderPath(val);
        });
        text.inputEl.addEventListener("blur", async () => {
          await this.plugin.saveSettings();
          await this.plugin.rescanAll();
          this.display();
        });
      });
      row.addText((text) => {
        text.inputEl.classList.add("oi-tracker-input-prefix");
        text.setPlaceholder("Prefix").setValue(tracker.prefix).onChange(async (val) => {
          tracker.prefix = val.trim();
          await this.plugin.saveSettings();
        });
      });
      row.addText((text) => {
        text.inputEl.classList.add("oi-tracker-input-next");
        text.inputEl.type = "number";
        text.inputEl.min = "1";
        text.setPlaceholder("Next #").setValue(String(tracker.nextId)).onChange(async (val) => {
          const parsed = Number.parseInt(val, 10);
          if (Number.isFinite(parsed) && parsed >= 1) {
            tracker.nextId = parsed;
            await this.plugin.saveSettings();
          }
        });
      });
      row.addButton((btn) => btn.setIcon("refresh-cw").setTooltip("Rescan folder and sync Next ID with highest existing #ID").onClick(async () => {
        await this.plugin.rescanAll();
        const scannedMax = this.plugin.index.getMaxIdForFolder(tracker.folder);
        if (scannedMax >= tracker.nextId) {
          tracker.nextId = scannedMax + 1;
          await this.plugin.saveSettings();
        }
        new import_obsidian5.Notice(`Rescanned ${tracker.folder || "vault"}: ${this.plugin.index.getCountForFolder(tracker.folder)} issues (next #${tracker.nextId})`);
        this.display();
      }));
      row.addButton((btn) => btn.setIcon("trash").setTooltip("Remove folder tracker").setWarning().onClick(async () => {
        trackers.splice(i, 1);
        await this.plugin.saveSettings();
        await this.plugin.rescanAll();
        this.display();
      }));
    }
    let newFolderInput = "";
    new import_obsidian5.Setting(containerEl).setName("Add tracked folder").setDesc("Pick a folder or enter a vault-relative path (e.g. Xurb).").addText((text) => text.setPlaceholder("Folder path").onChange((val) => {
      newFolderInput = val;
    })).addButton((btn) => btn.setButtonText("Browse...").onClick(() => {
      new FolderSuggestModal(this.app, async (folderPath) => {
        await this.addTracker(folderPath);
      }).open();
    })).addButton((btn) => btn.setButtonText("Add").setCta().onClick(async () => {
      await this.addTracker(newFolderInput);
    }));
    new import_obsidian5.Setting(containerEl).setName("Minting").setHeading();
    new import_obsidian5.Setting(containerEl).setName("Priority options").setDesc("Comma-separated priorities. Typing [#m, [#h, [#l (case-insensitive) or [#] auto-mints the next ID.").addText((text) => text.setPlaceholder("High, Med, Low").setValue(this.plugin.settings.priorities.join(", ")).onChange(async (val) => {
      this.plugin.settings.priorities = val.split(",").map((s) => s.trim()).filter(Boolean);
      await this.plugin.saveSettings();
    }));
  }
  async addTracker(rawFolder) {
    const folder = normalizeFolderPath(rawFolder);
    const exists = this.plugin.settings.trackers.some((t) => normalizeFolderPath(t.folder).toLowerCase() === folder.toLowerCase());
    if (exists) {
      new import_obsidian5.Notice(`Folder "${folder || "(Vault root)"}" is already tracked.`);
      return;
    }
    const prefix = defaultPrefixForFolder(folder);
    const tracker = { folder, prefix, nextId: 1 };
    this.plugin.settings.trackers.push(tracker);
    await this.plugin.rescanAll();
    const maxExisting = this.plugin.index.getMaxIdForFolder(folder);
    tracker.nextId = Math.max(1, maxExisting + 1);
    await this.plugin.saveSettings();
    new import_obsidian5.Notice(`Added tracker "${prefix}" for ${folder || "(Vault root)"} (next #${tracker.nextId})`);
    this.display();
  }
}

// src/types.ts
var DEFAULT_SETTINGS = {
  trackers: [],
  priorities: ["High", "Med", "Low"]
};

// src/main.ts
class ObsidianIssuesPlugin extends import_obsidian6.Plugin {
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
    this.addRibbonIcon("list-todo", "Open Issues view", () => {
      this.activateIssuesView();
    });
    this.addCommand({
      id: "open-issues-view",
      name: "Open Issues view",
      callback: () => {
        this.activateIssuesView();
      }
    });
    this.addCommand({
      id: "mint-issue-id",
      name: "Mint new issue ID",
      editorCallback: (editor, view) => {
        mintIssueAtCursor(editor, view, this.getMintContext());
      }
    });
    this.addCommand({
      id: "mint-issue-id-with-priority",
      name: "Mint new issue ID with priority...",
      editorCallback: (editor, view) => {
        new PriorityPickerModal(this.app, this.settings.priorities, (priority) => {
          mintIssueAtCursor(editor, view, this.getMintContext(), priority);
        }).open();
      }
    });
    this.addCommand({
      id: "rescan-issues",
      name: "Rescan issue folders",
      callback: async () => {
        await this.rescanAll();
        new import_obsidian6.Notice("Obsidian Issues: rescan complete.");
      }
    });
    this.addSettingTab(new IssuesSettingTab(this.app, this));
    this.registerEvent(this.app.vault.on("create", (file) => {
      if (file instanceof import_obsidian6.TFile && file.extension === "md") {
        this.index.updateFile(file);
      }
    }));
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (file instanceof import_obsidian6.TFile && file.extension === "md") {
        this.index.updateFile(file);
      }
    }));
    this.registerEvent(this.app.vault.on("delete", (file) => {
      if (file instanceof import_obsidian6.TFile && file.extension === "md") {
        this.index.removeFile(file.path);
      }
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (file instanceof import_obsidian6.TFile && file.extension === "md") {
        this.index.renameFile(file, oldPath);
      } else {
        this.index.removeFile(oldPath);
      }
    }));
    this.app.workspace.onLayoutReady(async () => {
      await this.rescanAll();
    });
  }
  onunload() {
    this.popover?.destroy();
  }
  getMintContext() {
    return {
      settings: this.settings,
      index: this.index,
      saveSettings: () => this.saveSettings()
    };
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
    if (changed) {
      await this.saveSettings();
    }
  }
  async loadSettings() {
    const saved = await this.loadData();
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...saved ?? {},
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
