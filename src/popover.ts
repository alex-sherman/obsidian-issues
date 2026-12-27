import { MarkdownRenderer, MarkdownView, Notice, TFile, type App } from "obsidian";
import type ObsidianIssuesPlugin from "./main";
import { setIssueCheckedOnLine, setSectionCheckboxAtIndex, type IssueDefinition } from "./parser";

const prioClass = (priority: string) => `oi-priority-${priority.toLowerCase()}`;
const kindClass = (kind: string) => `oi-kind-${kind.toLowerCase()}`;

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function getTimestampParts(def: IssueDefinition): string[] {
  const parts: string[] = [];
  if (def.createdAt) parts.push(`Created ${formatTimestamp(def.createdAt)}`);
  if (def.updatedAt) parts.push(`Updated ${formatTimestamp(def.updatedAt)}`);
  if (def.completedAt) parts.push(`Completed ${formatTimestamp(def.completedAt)}`);
  return parts;
}

function attachNavHandlers(el: HTMLElement, onOpen: (newLeaf: boolean) => void): void {
  el.addEventListener("mousedown", (e) => {
    if (e.button === 1) {
      e.preventDefault();
      e.stopPropagation();
      onOpen(true);
    }
  });
  el.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onOpen(e.ctrlKey || e.metaKey);
  });
}

async function editFileLines(
  app: App,
  filePath: string,
  transform: (lines: string[]) => string[] | null
): Promise<void> {
  const file = app.vault.getAbstractFileByPath(filePath);
  if (!(file instanceof TFile)) return;
  await app.vault.process(file, (content) => {
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const updated = transform(content.split(/\r?\n/));
    return updated ? updated.join(eol) : content;
  });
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

  const inPreview = app.workspace.getActiveViewOfType(MarkdownView)?.getMode() === "preview";
  const leaf = app.workspace.getLeaf(openInNewLeaf ? "tab" : false);

  if (inPreview) {
    await leaf.openFile(file, { active: true, state: { mode: "preview" }, eState: { line: def.line } });
    return;
  }

  await leaf.openFile(file, { active: true });
  if (leaf.view instanceof MarkdownView && leaf.view.getMode() === "source") {
    const pos = { line: def.line, ch: def.contentStart };
    leaf.view.editor.setCursor(pos);
    leaf.view.editor.scrollIntoView({ from: pos, to: pos }, true);
  } else {
    await leaf.openFile(file, { active: true, eState: { line: def.line } });
  }
}

export function createDefinitionBadgeEl(
  id: number,
  priority?: string,
  checked = false,
  kind?: string
): HTMLElement {
  const badge = document.createElement("span");
  badge.className = `oi-issue-def${checked ? " is-checked" : ""}`;
  if (checked) badge.createSpan({ cls: "oi-issue-def-check", text: "✓" });
  badge.createSpan({ cls: "oi-issue-card-id", text: `#${id}` });
  if (kind) badge.createSpan({ cls: `oi-issue-kind ${kindClass(kind)}`, text: kind });
  if (priority) badge.createSpan({ cls: `oi-issue-priority ${prioClass(priority)}`, text: priority });
  return badge;
}

export function createListBadgeEl(name: string): HTMLElement {
  const badge = document.createElement("span");
  badge.className = "oi-list-badge";
  badge.createSpan({ cls: "oi-list-badge-sigil", text: "$" });
  badge.createSpan({ cls: "oi-list-badge-name", text: name });
  return badge;
}

export function createReferenceLinkEl(
  label: string,
  def: IssueDefinition | null,
  plugin: ObsidianIssuesPlugin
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
  link.addEventListener("mouseenter", () => plugin.popover.show(link, def));
  link.addEventListener("mouseleave", () => plugin.popover.hide());
  attachNavHandlers(link, (newLeaf) => {
    plugin.popover.hide();
    void navigateToIssue(plugin.app, def, newLeaf);
  });
  return link;
}

export function createIssueCardEl(
  label: string,
  def: IssueDefinition | null,
  plugin?: ObsidianIssuesPlugin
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
  if (def.priority) card.classList.add(prioClass(def.priority));

  const main = card.createSpan({ cls: "oi-issue-card-main" });
  const tsParts = getTimestampParts(def);
  const metaTooltip = tsParts.length > 0 ? `${def.filePath}\n${tsParts.join("\n")}` : def.filePath;
  const left = main.createSpan({ cls: "oi-issue-card-left", attr: { title: metaTooltip } });
  const top = left.createSpan({ cls: "oi-issue-card-top" });
  const statusEl = top.createSpan({
    cls: `oi-issue-card-status${plugin ? " is-toggleable" : ""}`,
    text: def.checked ? "✓" : "○",
  });

  if (plugin) {
    let checked = def.checked;
    statusEl.setAttribute("aria-label", checked ? "Mark open" : "Mark done");
    statusEl.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    statusEl.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      checked = !checked;
      card.classList.toggle("is-checked", checked);
      statusEl.textContent = checked ? "✓" : "○";
      statusEl.setAttribute("aria-label", checked ? "Mark open" : "Mark done");
      void editFileLines(plugin.app, def.filePath, (lines) => {
        const toggled = lines[def.line] !== undefined ? setIssueCheckedOnLine(lines[def.line]) : null;
        if (!toggled) return null;
        lines[def.line] = toggled;
        return lines;
      });
    });
  }

  top.createSpan({ cls: "oi-issue-card-id", text: label.startsWith("!") ? label.slice(1) : label });
  if (def.kind) {
    top.createSpan({ cls: `oi-issue-kind ${kindClass(def.kind)}`, text: def.kind });
  }
  if (def.priority) {
    top.createSpan({ cls: `oi-issue-priority ${prioClass(def.priority)}`, text: def.priority });
  }

  const fileName = (def.filePath.split("/").pop() || def.filePath).replace(/\.md$/i, "");
  left.createSpan({ cls: "oi-issue-card-meta", text: fileName });

  const titleText = def.title || "(untitled issue)";
  main.createSpan({ cls: "oi-issue-card-title", text: titleText, attr: { title: titleText } });

  if (def.body && plugin) {
    const expandKey = `${def.trackerFolder}#${def.id}`;
    const expandBtn = main.createSpan({
      cls: "oi-issue-card-expand",
      text: "▸",
      attr: { "aria-label": "Expand section contents" },
    });
    const bodyEl = card.createDiv({ cls: "oi-issue-card-body" });
    let rendered = false;

    const setExpanded = (open: boolean) => {
      card.classList.toggle("is-expanded", open);
      expandBtn.textContent = open ? "▾" : "▸";
      if (open) plugin.expandedCards.add(expandKey);
      else plugin.expandedCards.delete(expandKey);
      if (open && !rendered) {
        rendered = true;
        void MarkdownRenderer.render(plugin.app, def.body!, bodyEl, def.filePath, plugin).then(() => {
          bodyEl.querySelectorAll<HTMLInputElement>("input.task-list-item-checkbox").forEach((cb, idx) => {
            cb.addEventListener("change", () => {
              cb.closest("li.task-list-item")?.toggleClass("is-checked", cb.checked);
              void editFileLines(plugin.app, def.filePath, (lines) =>
                setSectionCheckboxAtIndex(lines, def.line, idx, cb.checked)
              );
            });
          });
        });
      }
    };

    if (plugin.expandedCards.has(expandKey)) setExpanded(true);

    bodyEl.addEventListener("mousedown", (e) => e.stopPropagation());
    bodyEl.addEventListener("click", (e) => e.stopPropagation());
    expandBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    expandBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      setExpanded(!plugin.expandedCards.has(expandKey));
    });
  }

  if (plugin) attachNavHandlers(card, (newLeaf) => void navigateToIssue(plugin.app, def, newLeaf));
  return card;
}

export class IssuePopoverManager {
  private el: HTMLElement | null = null;

  show(anchor: HTMLElement, def: IssueDefinition): void {
    this.hide();
    const card = createIssueCardEl(`#${def.id}`, def);
    card.classList.add("oi-popover");
    const tsParts = getTimestampParts(def);
    if (tsParts.length > 0) {
      card.createDiv({ cls: "oi-popover-dates", text: tsParts.join(" · ") });
    }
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
