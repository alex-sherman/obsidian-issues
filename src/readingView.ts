import type { MarkdownPostProcessor } from "obsidian";
import type { IssueIndex } from "./index";
import {
  expandPriorityCode,
  findIssueReferences,
  findTrackerByPrefix,
  findTrackerForFile,
} from "./parser";
import {
  createDefinitionBadgeEl,
  createReferenceLinkEl,
  type IssuePopoverManager,
} from "./popover";
import type { IssueDefinition, TrackerConfig } from "./types";

const SKIP_TAGS = new Set(["CODE", "PRE", "A", "SCRIPT", "STYLE"]);
const DEF_BRACKET_RE = /\[#(\d+)([A-Za-z])?\]/;

function shouldSkipElement(el: HTMLElement | null): boolean {
  let cur = el;
  while (cur) {
    if (SKIP_TAGS.has(cur.tagName)) return true;
    if (cur.classList.contains("oi-issue-def") || cur.classList.contains("oi-issue-link")) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

/**
 * In Reading View, replaces `[#1234]` / `[#1234m]` tags on list items and headings
 * with a styled issue badge.
 */
function decorateTaskDefinitions(el: HTMLElement, priorities: readonly string[]): void {
  const containers = el.querySelectorAll<HTMLElement>("li, li > p, h1, h2, h3, h4, h5, h6");
  for (const container of Array.from(containers)) {
    for (const node of Array.from(container.childNodes)) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      const text = node.nodeValue || "";
      const m = DEF_BRACKET_RE.exec(text);
      if (!m) continue;

      const id = Number.parseInt(m[1], 10);
      const priority = expandPriorityCode(m[2], priorities);
      const frag = document.createDocumentFragment();
      if (m.index > 0) {
        frag.appendChild(document.createTextNode(text.slice(0, m.index)));
      }
      frag.appendChild(createDefinitionBadgeEl(id, priority));
      const after = text.slice(m.index + m[0].length);
      if (after) {
        frag.appendChild(document.createTextNode(after));
      }
      node.parentNode?.replaceChild(frag, node);
      break;
    }
  }
}

export function createReadingViewPostProcessor(
  index: IssueIndex,
  getTrackers: () => TrackerConfig[],
  getPriorities: () => string[],
  onNavigate: (def: IssueDefinition, newLeaf: boolean) => void,
  popover: IssuePopoverManager
): MarkdownPostProcessor {
  return (el, ctx) => {
    const trackers = getTrackers();
    if (trackers.length === 0) return;

    const fileTracker = ctx.sourcePath ? findTrackerForFile(ctx.sourcePath, trackers) : null;

    if (fileTracker) {
      decorateTaskDefinitions(el, getPriorities());
    }

    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    let current = walker.nextNode();
    while (current) {
      if (current.nodeType === Node.TEXT_NODE && current.nodeValue?.includes("#")) {
        if (!shouldSkipElement(current.parentElement)) {
          textNodes.push(current as Text);
        }
      }
      current = walker.nextNode();
    }

    for (const textNode of textNodes) {
      const text = textNode.nodeValue || "";
      const refs = findIssueReferences(text).filter((ref) =>
        ref.prefix ? Boolean(findTrackerByPrefix(ref.prefix, trackers)) : Boolean(fileTracker)
      );
      if (refs.length === 0) continue;

      const frag = document.createDocumentFragment();
      let cursor = 0;

      for (const ref of refs) {
        if (ref.start > cursor) {
          frag.appendChild(document.createTextNode(text.slice(cursor, ref.start)));
        }

        const target = index.resolve(ref.id, ctx.sourcePath, ref.prefix);
        frag.appendChild(createReferenceLinkEl(ref.raw, target, onNavigate, popover));
        cursor = ref.end;
      }

      if (cursor < text.length) {
        frag.appendChild(document.createTextNode(text.slice(cursor)));
      }

      textNode.parentNode?.replaceChild(frag, textNode);
    }
  };
}
