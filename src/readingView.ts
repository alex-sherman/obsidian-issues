import type { MarkdownPostProcessor } from "obsidian";
import type { IssueIndex } from "./index";
import { findIssueReferences, findTrackerByPrefix, findTrackerForFile } from "./parser";
import {
  createDefinitionBadgeEl,
  createReferenceLinkEl,
  type IssuePopoverManager,
} from "./popover";
import type { IssueDefinition, TrackerConfig } from "./types";

const SKIP_TAGS = new Set(["CODE", "PRE", "A", "SCRIPT", "STYLE"]);
const DEF_EM_RE = /^\((?:([^()#\n]+?)\s*,\s*)?#(\d+)\)$/;
const DEF_TEXT_RE = /\((?:([^()#\n]+?)\s*,\s*)?#(\d+)\)/;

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
 * In Reading View, replaces an issue definition tag on a task list item
 * (`<em>(Med, #1104)</em>` or plain `(Med, #1104)`) with a styled badge.
 */
function decorateTaskDefinitions(el: HTMLElement): void {
  const containers = el.querySelectorAll<HTMLElement>("li, li > p, h1, h2, h3, h4, h5, h6");
  for (const container of Array.from(containers)) {
    // 1. Check direct child <em> elements matching `(Med, #1104)`, `(2024, #1106)`, or `(#1104)`
    let found = false;
    for (const child of Array.from(container.children)) {
      if (child.tagName === "EM" || child.tagName === "I") {
        const text = (child.textContent || "").trim();
        const m = DEF_EM_RE.exec(text);
        if (m) {
          const priority = m[1]?.trim() || undefined;
          const id = Number.parseInt(m[2], 10);
          child.replaceWith(createDefinitionBadgeEl(id, priority));
          found = true;
          break;
        }
      }
    }
    if (found) continue;

    // 2. Check direct text nodes of the container for `(Med, #1104)` or `(#1104)`
    for (const node of Array.from(container.childNodes)) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      const text = node.nodeValue || "";
      const m = DEF_TEXT_RE.exec(text);
      if (!m) continue;

      const priority = m[1]?.trim() || undefined;
      const id = Number.parseInt(m[2], 10);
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
  onNavigate: (def: IssueDefinition, newLeaf: boolean) => void,
  popover: IssuePopoverManager
): MarkdownPostProcessor {
  return (el, ctx) => {
    const trackers = getTrackers();
    if (trackers.length === 0) return;

    const fileTracker = ctx.sourcePath ? findTrackerForFile(ctx.sourcePath, trackers) : null;

    if (fileTracker) {
      decorateTaskDefinitions(el);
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
