import {
  FuzzySuggestModal,
  Notice,
  PluginSettingTab,
  Setting,
  TFolder,
  type App,
} from "obsidian";
import type ObsidianIssuesPlugin from "./main";
import { defaultPrefixForFolder, normalizeFolderPath } from "./parser";

class FolderSuggestModal extends FuzzySuggestModal<TFolder> {
  constructor(
    app: App,
    private onChoose: (folderPath: string) => void
  ) {
    super(app);
    this.setPlaceholder("Choose a folder to track issues in...");
  }

  getItems(): TFolder[] {
    return this.app.vault
      .getAllLoadedFiles()
      .filter((f): f is TFolder => f instanceof TFolder && !f.isRoot())
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  getItemText(folder: TFolder): string {
    return folder.path;
  }

  onChooseItem(folder: TFolder): void {
    this.onChoose(folder.path);
  }
}

export class IssuesSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    public plugin: ObsidianIssuesPlugin
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Tracked folders")
      .setDesc(
        "Each folder has its own monotonic counter. Inside a folder use #123; from anywhere else use Prefix#123."
      )
      .setHeading();

    const trackers = this.plugin.settings.trackers;
    if (trackers.length === 0) {
      new Setting(containerEl)
        .setName("No tracked folders yet")
        .setDesc("Add a folder below to index existing [#ID] tags and start minting new ones.");
    }

    trackers.forEach((tracker, i) => {
      const count = this.plugin.index.getCountForFolder(tracker.folder);
      const maxId = this.plugin.index.getMaxIdForFolder(tracker.folder);
      const desc = count > 0 ? `${count} issue${count === 1 ? "" : "s"} (max #${maxId})` : "No issues indexed";

      const row = new Setting(containerEl)
        .setName(tracker.folder || "(Vault root)")
        .setDesc(desc);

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

      row.addButton((btn) =>
        btn.setIcon("refresh-cw").setTooltip("Rescan folder").onClick(async () => {
          await this.plugin.rescanAll();
          new Notice(`Rescanned ${tracker.folder || "vault"} (next #${tracker.nextId})`);
          this.display();
        })
      );

      row.addButton((btn) =>
        btn.setIcon("trash").setTooltip("Remove tracker").setWarning().onClick(async () => {
          trackers.splice(i, 1);
          await this.plugin.saveSettings();
          await this.plugin.rescanAll();
          this.display();
        })
      );
    });

    let newFolder = "";
    new Setting(containerEl)
      .setName("Add tracked folder")
      .setDesc("Pick a folder or enter a vault-relative path (e.g. Xurb).")
      .addText((text) => text.setPlaceholder("Folder path").onChange((v) => (newFolder = v)))
      .addButton((btn) =>
        btn.setButtonText("Browse...").onClick(() => {
          new FolderSuggestModal(this.app, (path) => void this.addTracker(path)).open();
        })
      )
      .addButton((btn) =>
        btn.setButtonText("Add").setCta().onClick(() => void this.addTracker(newFolder))
      );

    new Setting(containerEl)
      .setName("Priorities")
      .setDesc("Comma-separated priorities. Typing [#m, [#h, [#l (case-insensitive) or [#] auto-mints the next ID.")
      .addText((text) =>
        text
          .setPlaceholder("High, Med, Low")
          .setValue(this.plugin.settings.priorities.join(", "))
          .onChange(async (v) => {
            this.plugin.settings.priorities = v.split(",").map((s) => s.trim()).filter(Boolean);
            await this.plugin.saveSettings();
          })
      );
  }

  private async addTracker(rawFolder: string): Promise<void> {
    const folder = normalizeFolderPath(rawFolder);
    if (this.plugin.settings.trackers.some((t) => normalizeFolderPath(t.folder).toLowerCase() === folder.toLowerCase())) {
      new Notice(`Folder "${folder || "(Vault root)"}" is already tracked.`);
      return;
    }

    const tracker = { folder, prefix: defaultPrefixForFolder(folder), nextId: 1 };
    this.plugin.settings.trackers.push(tracker);
    await this.plugin.rescanAll();
    await this.plugin.saveSettings();
    new Notice(`Added tracker "${tracker.prefix}" (next #${tracker.nextId})`);
    this.display();
  }
}
