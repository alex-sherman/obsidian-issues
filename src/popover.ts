import { MarkdownView, Notice, TFile, type App } from "obsidian";
import { toggleCheckboxOnLine, type IssueDefinition } from "./parser";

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

export async function toggleIssueCheckbox(app: App, def: IssueDefinition): Promise<void> {
  const file = app.vault.getAbstractFileByPath(def.filePath);
  if (!(file instanceof TFile)) return;

  await app.vault.process(file, (content) => {
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const lines = content.split(/\r?\n/);
    const current = lines[def.line];
    const toggled = current !== undefined ? toggleCheckboxOnLine(current) : null;
    if (!toggled) return content;
    lines[def.line] = toggled;
    return lines.join(eol);
  });
}

export function createDefinitionBadgeEl(id: number, priority?: string): HTMLElement {
  const badge = document.createElement("span");
  badge.className = "oi-issue-def";
  badge.createSpan({ cls: "oi-issue-card-id", text: `#${id}` });
  if (priority) {
    const prioEl = badge.createSpan({
      cls: `oi-issue-priority ${priorityClassName(priority)}`,
      text: priority,
    });
    badge.appendChild(prioEl);
  }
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

export function createIssueCardEl(
  label: string,
  def: IssueDefinition | null,
  onNavigate: (def: IssueDefinition, newLeaf: boolean) => void,
  onToggle?: (def: IssueDefinition) => void
): HTMLElement {
  const card = document.createElement("span");
  card.className = "oi-issue-card";

  if (!def) {
    card.classList.add("is-unresolved");
    card.createSpan({ cls: "oi-issue-card-id", text: label });
    card.createSpan({ cls: "oi-issue-card-missing", text: "Issue not found" });
    return card;
  }

  if (def.checked) card.classList.add("is-checked");
  if (def.priority) card.classList.add(priorityClassName(def.priority));

  const left = card.createSpan({ cls: "oi-issue-card-left" });
  const top = left.createSpan({ cls: "oi-issue-card-top" });
  const statusEl = top.createSpan({
    cls: `oi-issue-card-status${def.hasCheckbox && onToggle ? " is-toggleable" : ""}`,
    text: def.checked ? "✓" : def.hasCheckbox ? "○" : "•",
  });
  if (def.hasCheckbox && onToggle) {
    let isChecked = def.checked;
    statusEl.setAttribute("aria-label", isChecked ? "Mark open" : "Mark done");
    statusEl.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    statusEl.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      isChecked = !isChecked;
      card.classList.toggle("is-checked", isChecked);
      statusEl.textContent = isChecked ? "✓" : "○";
      statusEl.setAttribute("aria-label", isChecked ? "Mark open" : "Mark done");
      onToggle(def);
    });
  }
  top.createSpan({
    cls: "oi-issue-card-id",
    text: label.startsWith("!") ? label.slice(1) : label,
  });
  if (def.priority) {
    top.createSpan({
      cls: `oi-issue-priority ${priorityClassName(def.priority)}`,
      text: def.priority,
    });
  }

  const fileName = (def.filePath.split("/").pop() || def.filePath).replace(/\.md$/i, "");
  left.createSpan({
    cls: "oi-issue-card-meta",
    text: fileName,
    attr: { title: def.filePath },
  });

  const titleText = def.title || "(untitled issue)";
  card.createSpan({
    cls: "oi-issue-card-title",
    text: titleText,
    attr: { title: titleText },
  });

  card.addEventListener("mousedown", (e) => {
    if (e.button === 1) {
      e.preventDefault();
      e.stopPropagation();
      onNavigate(def, true);
    }
  });
  card.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onNavigate(def, e.ctrlKey || e.metaKey);
  });

  return card;
}

export class IssuePopoverManager {
  private el: HTMLElement | null = null;

  show(anchor: HTMLElement, def: IssueDefinition): void {
    this.hide();
    const card = createIssueCardEl(`#${def.id}`, def, () => {});
    card.classList.add("oi-popover");
    document.body.appendChild(card);
    this.el = card;

    const rect = anchor.getBoundingClientRect();
    const popRect = card.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - popRect.width - 8));
    const top =
      rect.bottom + 6 + popRect.height > window.innerHeight - 8
        ? Math.max(8, rect.top - popRect.height - 6)
        : rect.bottom + 6;
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  }

  hide(): void {
    this.el?.remove();
    this.el = null;
  }
}
