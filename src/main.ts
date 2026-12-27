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
import {
  createIssueCardEl,
  createReferenceLinkEl,
  IssuePopoverManager,
  navigateToIssue,
} from "./popover";
import { createReadingViewPostProcessor } from "./readingView";
import { IssuesSettingTab } from "./settings";

export default class ObsidianIssuesPlugin extends Plugin {
  settings: IssuesPluginSettings = { ...DEFAULT_SETTINGS };
  index!: IssueIndex;
  popover!: IssuePopoverManager;
  expandedCards = new Set<string>();

  async onload(): Promise<void> {
    await this.loadSettings();

    this.popover = new IssuePopoverManager();
    this.index = new IssueIndex(this.app.vault, () => this.settings.trackers);

    this.registerEditorExtension(createLivePreviewExtension(this));
    this.registerMarkdownPostProcessor(createReadingViewPostProcessor(this));
    this.registerView(ISSUES_VIEW_TYPE, (leaf) => new IssuesView(leaf, this));
    this.registerObsidianProtocolHandler("issue", (params) => void this.handleIssueUri(params));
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

    const onUpdate = (file: unknown) => {
      if (file instanceof TFile && file.extension === "md") void this.index.updateFile(file);
    };
    this.registerEvent(this.app.vault.on("create", onUpdate));
    this.registerEvent(this.app.vault.on("modify", onUpdate));
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (file instanceof TFile && file.extension === "md") this.index.removeFile(file.path);
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (file instanceof TFile && file.extension === "md") void this.index.renameFile(file, oldPath);
        else this.index.removeFile(oldPath);
      })
    );

    this.app.workspace.onLayoutReady(() => void this.rescanAll());
  }

  onunload(): void {
    this.popover?.hide();
  }

  renderReferenceEl(label: string, embed: boolean, def: IssueDefinition | null): HTMLElement {
    return embed ? createIssueCardEl(label, def, this) : createReferenceLinkEl(label, def, this);
  }

  private async handleIssueUri(params: Record<string, string>): Promise<void> {
    let prefix = params.prefix?.trim() || "";
    let id = Number.parseInt(params.id ?? "", 10);

    if ((!prefix || !Number.isFinite(id)) && params.ref) {
      const m = /^([A-Za-z][A-Za-z0-9_-]*)?#(\d+)$/.exec(params.ref.trim());
      if (m) {
        prefix = prefix || m[1] || "";
        id = Number.parseInt(m[2], 10);
      }
    }

    if (!Number.isFinite(id)) {
      new Notice("Obsidian Issues: invalid issue URI.");
      return;
    }

    let def = this.index.resolve(id, "", prefix || undefined);
    if (!def) {
      await this.rescanAll();
      def = this.index.resolve(id, "", prefix || undefined);
    }

    if (!def) {
      new Notice(`Issue ${prefix ? `${prefix}#${id}` : `#${id}`} not found.`);
      return;
    }

    void navigateToIssue(this.app, def, false);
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
    const maxExisting = this.index.getMaxId();
    if (maxExisting >= this.settings.nextId) {
      this.settings.nextId = maxExisting + 1;
      await this.saveSettings();
    }
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as {
      nextId?: number;
      trackers?: Array<{ folder?: string; prefix?: string; nextId?: number }>;
    } | null;
    const rawTrackers = saved?.trackers ?? [];
    const maxLegacyNextId = rawTrackers.reduce((m, t) => Math.max(m, Number(t.nextId) || 0), 1);
    this.settings = {
      nextId: Math.max(1, Number(saved?.nextId) || maxLegacyNextId),
      trackers: rawTrackers.map((t) => ({
        folder: normalizeFolderPath(t.folder ?? ""),
        prefix: (t.prefix ?? "").trim(),
      })),
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
