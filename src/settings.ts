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
import type { MintFormat } from "./types";

class FolderSuggestModal extends FuzzySuggestModal<TFolder> {
  constructor(
    app: App,
    private onChoose: (folderPath: string) => void
  ) {
    super(app);
    this.setPlaceholder("Choose a folder to track issues in...");
  }

  getItems(): TFolder[] {
    const folders: TFolder[] = [];
    for (const file of this.app.vault.getAllLoadedFiles()) {
      if (file instanceof TFolder && !file.isRoot()) {
        folders.push(file);
      }
    }
    folders.sort((a, b) => a.path.localeCompare(b.path));
    return folders;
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
        .setDesc("Add a folder below to index existing #IDs and start minting new ones.");
    }

    for (let i = 0; i < trackers.length; i++) {
      const tracker = trackers[i];
      const count = this.plugin.index.getCountForFolder(tracker.folder);
      const maxId = this.plugin.index.getMaxIdForFolder(tracker.folder);
      const summary =
        count > 0
          ? `${count} issue${count === 1 ? "" : "s"} indexed (max #${maxId})`
          : "No issues indexed yet";

      const row = new Setting(containerEl)
        .setName(tracker.folder || "(Vault root)")
        .setDesc(summary);

      row.addText((text) => {
        text.inputEl.classList.add("oi-tracker-input-folder");
        text
          .setPlaceholder("Folder path")
          .setValue(tracker.folder)
          .onChange((val) => {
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
        text
          .setPlaceholder("Prefix")
          .setValue(tracker.prefix)
          .onChange(async (val) => {
            tracker.prefix = val.trim();
            await this.plugin.saveSettings();
          });
      });

      row.addText((text) => {
        text.inputEl.classList.add("oi-tracker-input-next");
        text.inputEl.type = "number";
        text.inputEl.min = "1";
        text
          .setPlaceholder("Next #")
          .setValue(String(tracker.nextId))
          .onChange(async (val) => {
            const parsed = Number.parseInt(val, 10);
            if (Number.isFinite(parsed) && parsed >= 1) {
              tracker.nextId = parsed;
              await this.plugin.saveSettings();
            }
          });
      });

      row.addButton((btn) =>
        btn
          .setIcon("refresh-cw")
          .setTooltip("Rescan folder and sync Next ID with highest existing #ID")
          .onClick(async () => {
            await this.plugin.rescanAll();
            const scannedMax = this.plugin.index.getMaxIdForFolder(tracker.folder);
            if (scannedMax >= tracker.nextId) {
              tracker.nextId = scannedMax + 1;
              await this.plugin.saveSettings();
            }
            new Notice(
              `Rescanned ${tracker.folder || "vault"}: ${this.plugin.index.getCountForFolder(tracker.folder)} issues (next #${tracker.nextId})`
            );
            this.display();
          })
      );

      row.addButton((btn) =>
        btn
          .setIcon("trash")
          .setTooltip("Remove folder tracker")
          .setWarning()
          .onClick(async () => {
            trackers.splice(i, 1);
            await this.plugin.saveSettings();
            await this.plugin.rescanAll();
            this.display();
          })
      );
    }

    let newFolderInput = "";
    new Setting(containerEl)
      .setName("Add tracked folder")
      .setDesc("Pick a folder or enter a vault-relative path (e.g. Xurb).")
      .addText((text) =>
        text.setPlaceholder("Folder path").onChange((val) => {
          newFolderInput = val;
        })
      )
      .addButton((btn) =>
        btn.setButtonText("Browse...").onClick(() => {
          new FolderSuggestModal(this.app, async (folderPath) => {
            await this.addTracker(folderPath);
          }).open();
        })
      )
      .addButton((btn) =>
        btn
          .setButtonText("Add")
          .setCta()
          .onClick(async () => {
            await this.addTracker(newFolderInput);
          })
      );

    new Setting(containerEl).setName("Minting").setHeading();

    new Setting(containerEl)
      .setName("Default mint format")
      .setDesc("Syntax inserted when running the 'Mint new issue ID' command.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("italic-paren", "*(#123)* — italic parentheses")
          .addOption("paren", "(#123) — plain parentheses")
          .addOption("bare", "#123 — bare ID")
          .setValue(this.plugin.settings.mintFormat)
          .onChange(async (val) => {
            this.plugin.settings.mintFormat = val as MintFormat;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Priority options")
      .setDesc("Comma-separated priorities shown in 'Mint new issue ID with priority...'.")
      .addText((text) =>
        text
          .setPlaceholder("High, Med, Low")
          .setValue(this.plugin.settings.priorities.join(", "))
          .onChange(async (val) => {
            this.plugin.settings.priorities = val
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            await this.plugin.saveSettings();
          })
      );
  }

  private async addTracker(rawFolder: string): Promise<void> {
    const folder = normalizeFolderPath(rawFolder);
    const exists = this.plugin.settings.trackers.some(
      (t) => normalizeFolderPath(t.folder).toLowerCase() === folder.toLowerCase()
    );
    if (exists) {
      new Notice(`Folder "${folder || "(Vault root)"}" is already tracked.`);
      return;
    }

    const prefix = defaultPrefixForFolder(folder);
    const tracker = { folder, prefix, nextId: 1 };
    this.plugin.settings.trackers.push(tracker);

    await this.plugin.rescanAll();
    const maxExisting = this.plugin.index.getMaxIdForFolder(folder);
    tracker.nextId = Math.max(1, maxExisting + 1);
    await this.plugin.saveSettings();

    new Notice(
      `Added tracker "${prefix}" for ${folder || "(Vault root)"} (next #${tracker.nextId})`
    );
    this.display();
  }
}
