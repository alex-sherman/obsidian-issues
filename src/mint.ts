import {
  FuzzySuggestModal,
  Notice,
  type App,
  type Editor,
  type MarkdownView,
} from "obsidian";
import type { IssueIndex } from "./index";
import { computeMintInsertion, findTrackerForFile, formatMintedTag } from "./parser";
import type { IssuesPluginSettings } from "./types";

export interface MintContext {
  settings: IssuesPluginSettings;
  index: IssueIndex;
  saveSettings: () => Promise<void>;
}

/**
 * Mints the next monotonic issue ID for the active file's tracker folder
 * and inserts it into the editor.
 */
export async function mintIssueAtCursor(
  editor: Editor,
  view: MarkdownView,
  ctx: MintContext,
  priority?: string
): Promise<number | null> {
  const file = view.file;
  if (!file) {
    new Notice("No active file.");
    return null;
  }

  const tracker = findTrackerForFile(file.path, ctx.settings.trackers);
  if (!tracker) {
    new Notice(
      `No issue tracker configured for "${file.path}". Add its folder in Obsidian Issues settings.`
    );
    return null;
  }

  const mintedId = ctx.index.allocateNextId(tracker);
  await ctx.saveSettings();

  const tag = formatMintedTag(mintedId, ctx.settings.mintFormat, priority);
  const cursor = editor.getCursor();
  const lineText = editor.getLine(cursor.line);
  const { ch, text } = computeMintInsertion(lineText, cursor.ch, tag);

  editor.replaceRange(text, { line: cursor.line, ch });
  editor.setCursor({ line: cursor.line, ch: ch + text.length });

  return mintedId;
}

export class PriorityPickerModal extends FuzzySuggestModal<string> {
  constructor(
    app: App,
    private priorities: string[],
    private onSelect: (priority?: string) => void
  ) {
    super(app);
    this.setPlaceholder("Select priority for new issue ID...");
  }

  getItems(): string[] {
    return [...this.priorities, "None"];
  }

  getItemText(item: string): string {
    return item;
  }

  onChooseItem(item: string): void {
    this.onSelect(item === "None" ? undefined : item);
  }
}
