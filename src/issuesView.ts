import { ItemView, MarkdownView, Notice, TFile, type WorkspaceLeaf } from "obsidian";
import {
  filterAndSortIssues,
  getCheckboxCharIndex,
  setCheckboxOnLine,
  type SortMode,
  type StatusFilter,
} from "./filter";
import type ObsidianIssuesPlugin from "./main";
import { navigateToIssue } from "./navigation";
import { findTrackerForFile, isTaskLine, normalizeFolderPath } from "./parser";
import { priorityClassName } from "./popover";
import type { IssueDefinition } from "./types";

export const ISSUES_VIEW_TYPE = "obsidian-issues-view";
const ALL_FOLDERS_VALUE = "__ALL__";

interface CheckboxHistoryEntry {
  trackerFolder: string;
  issueId: number;
  filePath: string;
  line: number;
  prevChecked: boolean;
  nextChecked: boolean;
}

export class IssuesView extends ItemView {
  private selectedFolder = ALL_FOLDERS_VALUE;
  private statusFilter: StatusFilter = "open";
  private priorityFilter = "";
  private sortMode: SortMode = "id-desc";
  private searchQuery = "";
  private unsubscribeIndex: (() => void) | null = null;
  private undoStack: CheckboxHistoryEntry[] = [];
  private redoStack: CheckboxHistoryEntry[] = [];

  private folderSelectEl: HTMLSelectElement | null = null;
  private prioritySelectEl: HTMLSelectElement | null = null;
  private summaryEl: HTMLElement | null = null;
  private listEl: HTMLElement | null = null;
  private statusButtons = new Map<StatusFilter, HTMLButtonElement>();

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: ObsidianIssuesPlugin
  ) {
    super(leaf);
  }

  getViewType(): string {
    return ISSUES_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Issues";
  }

  getIcon(): string {
    return "list-todo";
  }

  async onOpen(): Promise<void> {
    this.pickInitialFolder();
    this.buildLayout();
    this.renderList();

    this.unsubscribeIndex = this.plugin.index.onChange(() => {
      this.syncFolderOptions();
      this.renderList();
    });

    this.registerDomEvent(document, "keydown", (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (this.app.workspace.getActiveViewOfType(IssuesView) !== this) return;

      const activeEl = document.activeElement;
      if (
        activeEl instanceof HTMLInputElement &&
        activeEl.type !== "checkbox"
      ) {
        return;
      }
      if (activeEl instanceof HTMLTextAreaElement) return;

      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        if (this.undoStack.length > 0) {
          e.preventDefault();
          void this.undoLastToggle();
        }
      } else if ((key === "z" && e.shiftKey) || key === "y") {
        if (this.redoStack.length > 0) {
          e.preventDefault();
          void this.redoLastToggle();
        }
      }
    });
  }

  async onClose(): Promise<void> {
    this.unsubscribeIndex?.();
    this.unsubscribeIndex = null;
    this.contentEl.empty();
  }

  /**
   * Public refresh hook (e.g. when tracker settings change).
   */
  refresh(): void {
    this.syncFolderOptions();
    this.renderList();
  }

  private pickInitialFolder(): void {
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

  private buildLayout(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("oi-view");

    // Top controls container
    const controls = root.createDiv({ cls: "oi-view-controls" });

    // Row 1: Folder selector + Rescan button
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
      text: "↻",
    });
    rescanBtn.addEventListener("click", async () => {
      await this.plugin.rescanAll();
      this.refresh();
    });

    // Row 2: Search input
    const searchRow = controls.createDiv({ cls: "oi-view-row" });
    const searchInput = searchRow.createEl("input", {
      cls: "oi-view-search",
      type: "search",
      placeholder: "Filter by #ID, title, priority, or file...",
    });
    searchInput.value = this.searchQuery;
    searchInput.addEventListener("input", () => {
      this.searchQuery = searchInput.value;
      this.renderList();
    });

    // Row 3: Status pills + Priority + Sort
    const filterRow = controls.createDiv({ cls: "oi-view-row oi-view-filter-row" });

    const pillGroup = filterRow.createDiv({ cls: "oi-status-pills" });
    this.statusButtons.clear();
    for (const status of ["open", "done", "all"] as StatusFilter[]) {
      const btn = pillGroup.createEl("button", {
        cls: "oi-status-pill",
        text: status[0].toUpperCase() + status.slice(1),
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
    const sortOptions: Array<[SortMode, string]> = [
      ["id-desc", "Newest #"],
      ["id-asc", "Oldest #"],
      ["priority", "Priority"],
      ["file", "By file"],
    ];
    for (const [val, label] of sortOptions) {
      const opt = sortSelect.createEl("option", { value: val, text: label });
      if (val === this.sortMode) opt.selected = true;
    }
    sortSelect.addEventListener("change", () => {
      this.sortMode = sortSelect.value as SortMode;
      this.renderList();
    });

    // Summary line
    this.summaryEl = controls.createDiv({ cls: "oi-view-summary" });

    // Scrollable list container
    this.listEl = root.createDiv({ cls: "oi-view-list" });

    this.syncFolderOptions();
  }

  private updateStatusPills(): void {
    for (const [status, btn] of this.statusButtons) {
      btn.toggleClass("is-active", status === this.statusFilter);
    }
  }

  private syncFolderOptions(): void {
    const select = this.folderSelectEl;
    if (!select) return;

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

    const validFolders = new Set<string>();
    for (const t of trackers) {
      const norm = normalizeFolderPath(t.folder);
      validFolders.add(norm);
      const count = this.plugin.index.getCountForFolder(norm);
      const label = `${t.prefix || norm || "Vault"} (${count})`;
      select.createEl("option", { value: norm, text: label });
    }

    if (this.selectedFolder !== ALL_FOLDERS_VALUE && !validFolders.has(this.selectedFolder)) {
      this.selectedFolder =
        trackers.length === 1 ? normalizeFolderPath(trackers[0].folder) : ALL_FOLDERS_VALUE;
    } else if (trackers.length === 1) {
      this.selectedFolder = normalizeFolderPath(trackers[0].folder);
    }

    select.value = this.selectedFolder;
  }

  private syncPriorityOptions(folderIssues: readonly IssueDefinition[]): void {
    const select = this.prioritySelectEl;
    if (!select) return;

    const seen = new Set<string>();
    for (const p of this.plugin.settings.priorities) {
      if (p.trim()) seen.add(p.trim());
    }
    for (const issue of folderIssues) {
      if (issue.priority) {
        const first = (issue.priority.split(",")[0] ?? issue.priority).trim();
        if (first) seen.add(first);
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

  private renderList(): void {
    if (!this.listEl || !this.summaryEl) return;

    const trackers = this.plugin.settings.trackers;
    if (trackers.length === 0) {
      this.summaryEl.setText("");
      this.listEl.empty();
      this.listEl.createDiv({
        cls: "oi-view-empty",
        text: "Add a tracked folder in Settings → Obsidian Issues to view issues here.",
      });
      return;
    }

    const folderArg =
      this.selectedFolder === ALL_FOLDERS_VALUE ? undefined : this.selectedFolder;
    const rawIssues = this.plugin.index.getIssuesForFolder(folderArg);
    this.syncPriorityOptions(rawIssues);

    const visible = filterAndSortIssues(rawIssues, {
      status: this.statusFilter,
      priority: this.priorityFilter,
      search: this.searchQuery,
      sort: this.sortMode,
      priorityOrder: this.plugin.settings.priorities,
    });

    const openCount = rawIssues.filter((i) => !i.checked).length;
    const doneCount = rawIssues.length - openCount;
    this.summaryEl.setText(
      `Showing ${visible.length} of ${rawIssues.length} (${openCount} open, ${doneCount} done)`
    );

    this.listEl.empty();
    if (visible.length === 0) {
      this.listEl.createDiv({
        cls: "oi-view-empty",
        text: "No issues match the current filter.",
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
          text: issue.filePath,
        });
      }

      this.renderIssueRow(this.listEl, issue, showPrefix);
    }
  }

  private renderIssueRow(
    container: HTMLElement,
    issue: IssueDefinition,
    showPrefix: boolean
  ): void {
    const row = container.createDiv({
      cls: `oi-view-item${issue.checked ? " is-checked" : ""}`,
    });

    // Left: interactive checkbox for task lines, or bullet dot for regular list items
    if (isTaskLine(issue.rawLine)) {
      const cb = row.createEl("input", {
        type: "checkbox",
        cls: "task-list-item-checkbox oi-view-checkbox",
      });
      cb.checked = issue.checked;
      cb.addEventListener("click", (e) => {
        e.stopPropagation();
      });
      cb.addEventListener("change", () => {
        void this.toggleIssueCheckbox(issue);
      });
    } else {
      row.createSpan({ cls: "oi-view-bullet", text: "•" });
    }

    // Body: title + metadata line
    const body = row.createDiv({ cls: "oi-view-item-body" });

    const topLine = body.createDiv({ cls: "oi-view-item-top" });
    topLine.createSpan({
      cls: "oi-view-item-id",
      text: showPrefix ? `${issue.prefix}#${issue.id}` : `#${issue.id}`,
    });

    if (issue.priority) {
      topLine.createSpan({
        cls: `oi-issue-priority ${priorityClassName(issue.priority)}`,
        text: issue.priority,
      });
    }

    const fileName = issue.filePath.split("/").pop() || issue.filePath;
    topLine.createSpan({
      cls: "oi-view-item-file",
      text: `${fileName}:${issue.line + 1}`,
      attr: { title: `${issue.filePath}:${issue.line + 1}` },
    });

    body.createDiv({
      cls: "oi-view-item-title",
      text: issue.title || "(untitled issue)",
    });

    row.addEventListener("click", (e) => {
      void navigateToIssue(this.app, issue, e.ctrlKey || e.metaKey);
    });
    row.addEventListener("mousedown", (e) => {
      if (e.button === 1) {
        e.preventDefault();
        void navigateToIssue(this.app, issue, true);
      }
    });
  }

  private async toggleIssueCheckbox(issue: IssueDefinition): Promise<void> {
    const nextChecked = !issue.checked;
    const applied = await this.applyCheckboxState(issue.filePath, issue.line, nextChecked);
    if (!applied) return;

    this.undoStack.push({
      trackerFolder: issue.trackerFolder,
      issueId: issue.id,
      filePath: issue.filePath,
      line: issue.line,
      prevChecked: issue.checked,
      nextChecked,
    });
    if (this.undoStack.length > 50) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  private async undoLastToggle(): Promise<void> {
    const entry = this.undoStack.pop();
    if (!entry) return;

    const current = this.plugin.index.resolve(entry.issueId, entry.filePath);
    const filePath = current?.filePath ?? entry.filePath;
    const line = current?.line ?? entry.line;

    const applied = await this.applyCheckboxState(filePath, line, entry.prevChecked);
    if (applied) {
      this.redoStack.push({ ...entry, filePath, line });
      new Notice(`Undid #${entry.issueId} (${entry.prevChecked ? "Done" : "Open"})`);
    }
  }

  private async redoLastToggle(): Promise<void> {
    const entry = this.redoStack.pop();
    if (!entry) return;

    const current = this.plugin.index.resolve(entry.issueId, entry.filePath);
    const filePath = current?.filePath ?? entry.filePath;
    const line = current?.line ?? entry.line;

    const applied = await this.applyCheckboxState(filePath, line, entry.nextChecked);
    if (applied) {
      this.undoStack.push({ ...entry, filePath, line });
      new Notice(`Redid #${entry.issueId} (${entry.nextChecked ? "Done" : "Open"})`);
    }
  }

  /**
   * Sets a task line's checkbox state. Uses the open MarkdownView's editor when available
   * so the change is also recorded in the note's native undo history.
   */
  private async applyCheckboxState(
    filePath: string,
    line: number,
    checked: boolean
  ): Promise<boolean> {
    // 1. If the file is open in a MarkdownView editor, edit through CodeMirror for native undo history
    let openView: MarkdownView | null = null;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (
        !openView &&
        leaf.view instanceof MarkdownView &&
        leaf.view.file?.path === filePath &&
        leaf.view.getMode() === "source"
      ) {
        openView = leaf.view;
      }
    });

    if (openView) {
      const editor = (openView as MarkdownView).editor;
      const currentLine = editor.getLine(line);
      const ch = getCheckboxCharIndex(currentLine);
      if (ch !== -1) {
        editor.replaceRange(checked ? "x" : " ", { line, ch }, { line, ch: ch + 1 });
        return true;
      }
    }

    // 2. Otherwise update the file via Vault.process
    const file = this.app.vault.getAbstractFileByPath(filePath);
    if (!(file instanceof TFile)) return false;

    let changed = false;
    await this.app.vault.process(file, (content) => {
      const eol = content.includes("\r\n") ? "\r\n" : "\n";
      const lines = content.split(/\r?\n/);
      const current = lines[line];
      if (current === undefined) return content;

      const updated = setCheckboxOnLine(current, checked);
      if (!updated) return content;

      lines[line] = updated;
      changed = true;
      return lines.join(eol);
    });

    return changed;
  }
}
