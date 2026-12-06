import { MarkdownView, Notice, TFile, type App } from "obsidian";
import type { IssueDefinition } from "./parser";

export function priorityClassName(priority: string): string {
  return `oi-priority-${priority.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "")}`;
}

export async function navigateToIssue(
  app: App,
  def: IssueDefinition,
  openInNewLeaf = false
): Promise<void> {
  const file = app.vault.getAbstractFileByPath(def.filePath);
  if (!(file instanceof TFile)) {
    new Notice(`Issue #${def.id} file not found: ${def.filePath}`);
    return;
  }

  const leaf = app.workspace.getLeaf(openInNewLeaf ? "tab" : false);
  await leaf.openFile(file, { active: true });

  if (leaf.view instanceof MarkdownView && leaf.view.getMode() === "source") {
    const pos = { line: def.line, ch: def.contentStart };
    leaf.view.editor.setCursor(pos);
    leaf.view.editor.scrollIntoView({ from: pos, to: pos }, true);
  } else {
    await leaf.openFile(file, { active: true, eState: { line: def.line } });
  }
}

export function createDefinitionBadgeEl(id: number, priority?: string): HTMLElement {
  const badge = document.createElement("span");
  badge.className = "oi-issue-def";
  if (priority) {
    const prioEl = badge.createSpan({
      cls: `oi-issue-priority ${priorityClassName(priority)}`,
      text: priority,
    });
    badge.appendChild(prioEl);
  }
  badge.createSpan({ cls: "oi-issue-def-id", text: `#${id}` });
  return badge;
}

export function createReferenceLinkEl(
  label: string,
  def: IssueDefinition | null,
  onNavigate: (def: IssueDefinition, newLeaf: boolean) => void,
  popover: IssuePopoverManager
): HTMLElement {
  const link = document.createElement("a");
  link.className = "oi-issue-link";
  link.textContent = label;

  if (!def) {
    link.classList.add("is-unresolved");
    link.setAttribute("aria-label", `Unresolved issue ${label}`);
    return link;
  }

  if (def.checked) link.classList.add("is-checked");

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

export class IssuePopoverManager {
  private el: HTMLElement | null = null;

  show(anchor: HTMLElement, def: IssueDefinition): void {
    this.hide();
    const pop = document.body.createDiv({ cls: "oi-popover" });
    const header = pop.createDiv({ cls: "oi-popover-header" });
    header.createSpan({ cls: "oi-popover-id", text: `${def.prefix}#${def.id}` });
    if (def.priority) {
      header.createSpan({
        cls: `oi-issue-priority ${priorityClassName(def.priority)}`,
        text: def.priority,
      });
    }
    header.createSpan({
      cls: `oi-popover-status${def.checked ? " is-checked" : ""}`,
      text: def.checked ? "Done" : "Open",
    });

    pop.createDiv({ cls: "oi-popover-title", text: def.title || "(untitled issue)" });
    pop.createDiv({ cls: "oi-popover-meta", text: `${def.filePath}:${def.line + 1}` });
    this.el = pop;

    const rect = anchor.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - popRect.width - 8));
    const top =
      rect.bottom + 6 + popRect.height > window.innerHeight - 8
        ? Math.max(8, rect.top - popRect.height - 6)
        : rect.bottom + 6;
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  hide(): void {
    this.el?.remove();
    this.el = null;
  }
}
