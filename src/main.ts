import { Notice, Plugin, TFile, type Editor, type MarkdownView } from "obsidian";
import { IssueIndex } from "./index";
import { ISSUES_VIEW_TYPE, IssuesView } from "./issuesView";
import { createLivePreviewExtension } from "./livePreview";
import { mintIssueAtCursor, PriorityPickerModal } from "./mint";
import { navigateToIssue } from "./navigation";
import { normalizeFolderPath } from "./parser";
import { IssuePopoverManager } from "./popover";
import { createReadingViewPostProcessor } from "./readingView";
import { IssuesSettingTab } from "./settings";
import { DEFAULT_SETTINGS, type IssuesPluginSettings } from "./types";

export default class ObsidianIssuesPlugin extends Plugin {
  settings: IssuesPluginSettings = { ...DEFAULT_SETTINGS };
  index!: IssueIndex;
  private popover!: IssuePopoverManager;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.popover = new IssuePopoverManager();
    this.index = new IssueIndex(
      this.app.vault,
      () => this.settings.trackers,
      () => this.settings.priorities
    );

    const onNavigate = (def: Parameters<typeof navigateToIssue>[1], newLeaf: boolean) => {
      void navigateToIssue(this.app, def, newLeaf);
    };

    // Live Preview & auto-mint trigger (CodeMirror 6)
    this.registerEditorExtension(
      createLivePreviewExtension(
        this.index,
        () => this.settings.trackers,
        {
          getPriorities: () => this.settings.priorities,
          saveSettings: () => this.saveSettings(),
          onNavigate,
        },
        this.popover
      )
    );

    // Reading View
    this.registerMarkdownPostProcessor(
      createReadingViewPostProcessor(
        this.index,
        () => this.settings.trackers,
        () => this.settings.priorities,
        onNavigate,
        this.popover
      )
    );

    // Issues Sidebar / Tab View
    this.registerView(ISSUES_VIEW_TYPE, (leaf) => new IssuesView(leaf, this));

    this.addRibbonIcon("list-todo", "Open Issues view", () => {
      void this.activateIssuesView();
    });

    // Commands
    this.addCommand({
      id: "open-issues-view",
      name: "Open Issues view",
      callback: () => {
        void this.activateIssuesView();
      },
    });

    this.addCommand({
      id: "mint-issue-id",
      name: "Mint new issue ID",
      editorCallback: (editor: Editor, view: MarkdownView) => {
        void mintIssueAtCursor(editor, view, this.getMintContext());
      },
    });

    this.addCommand({
      id: "mint-issue-id-with-priority",
      name: "Mint new issue ID with priority...",
      editorCallback: (editor: Editor, view: MarkdownView) => {
        new PriorityPickerModal(this.app, this.settings.priorities, (priority) => {
          void mintIssueAtCursor(editor, view, this.getMintContext(), priority);
        }).open();
      },
    });

    this.addCommand({
      id: "rescan-issues",
      name: "Rescan issue folders",
      callback: async () => {
        await this.rescanAll();
        new Notice("Obsidian Issues: rescan complete.");
      },
    });

    this.addSettingTab(new IssuesSettingTab(this.app, this));

    // Keep index in sync with vault changes
    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          void this.index.updateFile(file);
        }
      })
    );

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          void this.index.updateFile(file);
        }
      })
    );

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          this.index.removeFile(file.path);
        }
      })
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (file instanceof TFile && file.extension === "md") {
          void this.index.renameFile(file, oldPath);
        } else {
          this.index.removeFile(oldPath);
        }
      })
    );

    this.app.workspace.onLayoutReady(async () => {
      await this.rescanAll();
    });
  }

  onunload(): void {
    this.popover?.destroy();
  }

  private getMintContext() {
    return {
      settings: this.settings,
      index: this.index,
      saveSettings: () => this.saveSettings(),
    };
  }

  async activateIssuesView(): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(ISSUES_VIEW_TYPE)[0];

    if (!leaf) {
      const rightLeaf = workspace.getRightLeaf(false);
      if (!rightLeaf) return;
      leaf = rightLeaf;
      await leaf.setViewState({ type: ISSUES_VIEW_TYPE, active: true });
    }

    workspace.revealLeaf(leaf);
  }

  async rescanAll(): Promise<void> {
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

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as Partial<IssuesPluginSettings> | null;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...(saved ?? {}),
      trackers: (saved?.trackers ?? []).map((t) => ({
        folder: normalizeFolderPath(t.folder ?? ""),
        prefix: (t.prefix ?? "").trim(),
        nextId: Math.max(1, Number(t.nextId) || 1),
      })),
      priorities:
        Array.isArray(saved?.priorities) && saved.priorities.length > 0
          ? saved.priorities
          : [...DEFAULT_SETTINGS.priorities],
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
