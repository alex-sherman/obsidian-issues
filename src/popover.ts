import type { IssueDefinition } from "./types";

export function priorityClassName(priority: string): string {
  const firstToken = priority.split(",")[0] ?? priority;
  const slug = firstToken.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  return `oi-priority-${slug}`;
}

export function createDefinitionBadgeEl(id: number, priority?: string): HTMLElement {
  const badge = document.createElement("span");
  badge.className = "oi-issue-def";

  if (priority) {
    const prioEl = document.createElement("span");
    prioEl.className = `oi-issue-priority ${priorityClassName(priority)}`;
    prioEl.textContent = priority;
    badge.appendChild(prioEl);
  }

  const idEl = document.createElement("span");
  idEl.className = "oi-issue-def-id";
  idEl.textContent = `#${id}`;
  badge.appendChild(idEl);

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

  if (def.checked) {
    link.classList.add("is-checked");
  }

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

    const pop = document.createElement("div");
    pop.className = "oi-popover";

    const header = document.createElement("div");
    header.className = "oi-popover-header";

    const idSpan = document.createElement("span");
    idSpan.className = "oi-popover-id";
    idSpan.textContent = `${def.prefix}#${def.id}`;
    header.appendChild(idSpan);

    if (def.priority) {
      const prioSpan = document.createElement("span");
      prioSpan.className = `oi-issue-priority ${priorityClassName(def.priority)}`;
      prioSpan.textContent = def.priority;
      header.appendChild(prioSpan);
    }

    const statusSpan = document.createElement("span");
    statusSpan.className = `oi-popover-status${def.checked ? " is-checked" : ""}`;
    statusSpan.textContent = def.checked ? "Done" : "Open";
    header.appendChild(statusSpan);

    pop.appendChild(header);

    const title = document.createElement("div");
    title.className = "oi-popover-title";
    title.textContent = def.title || "(untitled issue)";
    pop.appendChild(title);

    const meta = document.createElement("div");
    meta.className = "oi-popover-meta";
    meta.textContent = `${def.filePath}:${def.line + 1}`;
    pop.appendChild(meta);

    document.body.appendChild(pop);
    this.el = pop;

    this.position(anchor, pop);
  }

  private position(anchor: HTMLElement, pop: HTMLElement): void {
    const rect = anchor.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const margin = 8;

    let left = rect.left;
    if (left + popRect.width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - popRect.width - margin);
    }

    let top = rect.bottom + 6;
    if (top + popRect.height > window.innerHeight - margin) {
      top = Math.max(margin, rect.top - popRect.height - 6);
    }

    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  hide(): void {
    if (this.el) {
      this.el.remove();
      this.el = null;
    }
  }

  destroy(): void {
    this.hide();
  }
}
