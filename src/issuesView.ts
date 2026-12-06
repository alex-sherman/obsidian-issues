import { ItemView, type WorkspaceLeaf } from "obsidian";
import { filterAndSortIssues, type SortMode, type StatusFilter } from "./index";
import type ObsidianIssuesPlugin from "./main";
import { findTrackerForFile, normalizeFolderPath, PRIORITIES } from "./parser";
import { navigateToIssue, priorityClassName } from "./popover";

export const ISSUES_VIEW_TYPE = "obsidian-issues-view";
const ALL_FOLDERS = "__ALL__";

export class IssuesView extends ItemView {
  private selectedFolder = ALL_FOLDERS;
  private currentFileOnly = false;
  private statusFilter: StatusFilter = "open";
  private priorityFilter = "";
  private sortMode: SortMode = "id-desc";
  private searchQuery = "";
  private unsubscribe: (() => void) | null = null;

  private folderSelect!: HTMLSelectElement;
  private prioritySelect!: HTMLSelectElement;
  private summaryEl!: HTMLElement;
  private listEl!: HTMLElement;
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
    const trackers = this.plugin.settings.trackers;
    const active = this.app.workspace.getActiveFile();
    const initial = (active && findTrackerForFile(active.path, trackers)) || trackers[0];
    this.selectedFolder = initial ? normalizeFolderPath(initial.folder) : ALL_FOLDERS;

    this.buildLayout();
    this.refresh();

    this.unsubscribe = this.plugin.index.onChange(() => this.refresh());
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        if (this.currentFileOnly) this.renderList();
      })
    );
  }

  async onClose(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.contentEl.empty();
  }

  refresh(): void {
    this.syncFolderOptions();
    this.renderList();
  }

  private buildLayout(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("oi-view");

    const controls = root.createDiv({ cls: "oi-view-controls" });

    // Folder selector + current file toggle + rescan
    const folderRow = controls.createDiv({ cls: "oi-view-row" });
    this.folderSelect = folderRow.createEl("select", { cls: "dropdown oi-view-select-folder" });
    this.folderSelect.addEventListener("change", () => {
      this.selectedFolder = this.folderSelect.value;
      this.priorityFilter = "";
      this.renderList();
    });

    const fileToggleBtn = folderRow.createEl("button", {
      cls: "oi-status-pill oi-view-file-toggle",
      attr: { "aria-label": "Filter to issues in the current file" },
      text: "This file",
    });
    fileToggleBtn.addEventListener("click", () => {
      this.currentFileOnly = !this.currentFileOnly;
      fileToggleBtn.toggleClass("is-active", this.currentFileOnly);
      this.folderSelect.disabled = this.currentFileOnly;
      this.renderList();
    });

    folderRow
      .createEl("button", {
        cls: "clickable-icon oi-view-icon-btn",
        attr: { "aria-label": "Rescan issue folders" },
        text: "↻",
      })
      .addEventListener("click", () => void this.plugin.rescanAll());

    // Search
    const searchInput = controls
      .createDiv({ cls: "oi-view-row" })
      .createEl("input", {
        cls: "oi-view-search",
        type: "search",
        placeholder: "Filter by #ID, title, priority, or file...",
      });
    searchInput.addEventListener("input", () => {
      this.searchQuery = searchInput.value;
      this.renderList();
    });

    // Status pills + priority + sort
    const filterRow = controls.createDiv({ cls: "oi-view-row oi-view-filter-row" });
    const pillGroup = filterRow.createDiv({ cls: "oi-status-pills" });
    this.statusButtons.clear();
    for (const status of ["open", "done", "all"] as StatusFilter[]) {
      const btn = pillGroup.createEl("button", {
        cls: "oi-status-pill",
        text: status[0].toUpperCase() + status.slice(1),
      });
      btn.toggleClass("is-active", status === this.statusFilter);
      btn.addEventListener("click", () => {
        this.statusFilter = status;
        for (const [s, b] of this.statusButtons) b.toggleClass("is-active", s === status);
        this.renderList();
      });
      this.statusButtons.set(status, btn);
    }

    this.prioritySelect = filterRow.createEl("select", { cls: "dropdown oi-view-select-sm" });
    this.prioritySelect.createEl("option", { value: "", text: "All priorities" });
    for (const p of PRIORITIES) this.prioritySelect.createEl("option", { value: p, text: p });
    this.prioritySelect.addEventListener("change", () => {
      this.priorityFilter = this.prioritySelect.value;
      this.renderList();
    });

    const sortSelect = filterRow.createEl("select", { cls: "dropdown oi-view-select-sm" });
    for (const [val, label] of [
      ["id-desc", "Newest #"],
      ["id-asc", "Oldest #"],
      ["priority", "Priority"],
      ["file", "By file"],
    ] as Array<[SortMode, string]>) {
      const opt = sortSelect.createEl("option", { value: val, text: label });
      if (val === this.sortMode) opt.selected = true;
    }
    sortSelect.addEventListener("change", () => {
      this.sortMode = sortSelect.value as SortMode;
      this.renderList();
    });

    this.summaryEl = controls.createDiv({ cls: "oi-view-summary" });
    this.listEl = root.createDiv({ cls: "oi-view-list" });
  }

  private syncFolderOptions(): void {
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

    const valid = new Set<string>();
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

  private renderList(): void {
    const trackers = this.plugin.settings.trackers;
    this.listEl.empty();

    if (trackers.length === 0) {
      this.summaryEl.setText("");
      this.listEl.createDiv({
        cls: "oi-view-empty",
        text: "Add a tracked folder in Settings → Obsidian Issues to view issues here.",
      });
      return;
    }

    let raw = this.plugin.index.getIssuesForFolder(
      this.currentFileOnly || this.selectedFolder === ALL_FOLDERS ? undefined : this.selectedFolder
    );
    if (this.currentFileOnly) {
      const activePath = this.app.workspace.getActiveFile()?.path;
      raw = activePath ? raw.filter((i) => i.filePath === activePath) : [];
    }

    const visible = filterAndSortIssues(raw, {
      status: this.statusFilter,
      priority: this.priorityFilter,
      search: this.searchQuery,
      sort: this.sortMode,
    });

    const openCount = raw.filter((i) => !i.checked).length;
    this.summaryEl.setText(
      `Showing ${visible.length} of ${raw.length} (${openCount} open, ${raw.length - openCount} done)`
    );

    if (visible.length === 0) {
      this.listEl.createDiv({ cls: "oi-view-empty", text: "No issues match the current filter." });
      return;
    }

    const showPrefix = !this.currentFileOnly && this.selectedFolder === ALL_FOLDERS && trackers.length > 1;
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
        attr: { title: `${issue.filePath}:${issue.line + 1}` },
      });
      body.createDiv({ cls: "oi-view-item-title", text: issue.title || "(untitled issue)" });

      row.addEventListener("click", (e) => void navigateToIssue(this.app, issue, e.ctrlKey || e.metaKey));
      row.addEventListener("mousedown", (e) => {
        if (e.button === 1) {
          e.preventDefault();
          void navigateToIssue(this.app, issue, true);
        }
      });
    }
  }
}
