import { MarkdownView, Notice, TFile, type App } from "obsidian";
import type { IssueDefinition } from "./types";

/**
 * Opens the note containing `def` and scrolls directly to its defining line.
 */
export async function navigateToIssue(
  app: App,
  def: IssueDefinition,
  openInNewLeaf = false
): Promise<void> {
  const abstractFile = app.vault.getAbstractFileByPath(def.filePath);
  if (!(abstractFile instanceof TFile)) {
    new Notice(`Issue #${def.id} file not found: ${def.filePath}`);
    return;
  }

  const leaf = app.workspace.getLeaf(openInNewLeaf ? "tab" : false);
  await leaf.openFile(abstractFile, {
    active: true,
    eState: { line: def.line },
  });

  if (leaf.view instanceof MarkdownView && leaf.view.getMode() === "source") {
    const pos = { line: def.line, ch: 0 };
    leaf.view.editor.setCursor(pos);
    leaf.view.editor.scrollIntoView({ from: pos, to: pos }, true);
  }
}
