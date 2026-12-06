import { Notice, Plugin, TFile } from "obsidian";
import { IssueIndex } from "./index";
import { ISSUES_VIEW_TYPE, IssuesView } from "./issuesView";
import { createLivePreviewExtension } from "./livePreview";
import {
  DEFAULT_SETTINGS,
  normalizeFolderPath,
  type IssueDefinition,
  type IssuesPluginSettings,
} from "./parser";
import { IssuePopoverManager, navigateToIssue, toggleIssueCheckbox } from "./popover";
import { createReadingViewPostProcessor } from "./readingView";
import { IssuesSettingTab } from "./settings";

export default class ObsidianIssuesPlugin extends Plugin {
  settings: IssuesPluginSettings = { ...DEFAULT_SETTINGS };
  index!: IssueIndex;
  private popover!: IssuePopoverManager;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.popover = new IssuePopoverManager();
    this.index = new IssueIndex(this.app.vault, () => this.settings.trackers);

    const onNavigate = (def: IssueDefinition, newLeaf: boolean) => {
      void navigateToIssue(this.app, def, newLeaf);
    };
    const onToggle = (def: IssueDefinition) => {
      void toggleIssueCheckbox(this.app, def);
    };

    this.registerEditorExtension(
      createLivePreviewExtension(
        this.index,
        () => this.settings.trackers,
        {
          saveSettings: () => this.saveSettings(),
          onNavigate,
          onToggle,
        },
        this.popover
      )
    );

    this.registerMarkdownPostProcessor(
      createReadingViewPostProcessor(
        this.index,
        () => this.settings.trackers,
        onNavigate,
        onToggle,
        this.popover
      )
    );

    this.registerView(ISSUES_VIEW_TYPE, (leaf) => new IssuesView(leaf, this));
    this.addRibbonIcon("list-todo", "Open Issues view", () => void this.activateIssuesView());

    this.addCommand({
      id: "open-issues-view",
      name: "Open Issues view",
      callback: () => void this.activateIssuesView(),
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

    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (file instanceof TFile && file.extension === "md") void this.index.updateFile(file);
      })
    );
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file instanceof TFile && file.extension === "md") void this.index.updateFile(file);
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (file instanceof TFile && file.extension === "md") this.index.removeFile(file.path);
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

    this.app.workspace.onLayoutReady(() => void this.rescanAll());
  }

  onunload(): void {
    this.popover?.hide();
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
    if (changed) await this.saveSettings();
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as Partial<IssuesPluginSettings> | null;
    this.settings = {
      trackers: (saved?.trackers ?? []).map((t) => ({
        folder: normalizeFolderPath(t.folder ?? ""),
        prefix: (t.prefix ?? "").trim(),
        nextId: Math.max(1, Number(t.nextId) || 1),
      })),
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
