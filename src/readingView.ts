import type { MarkdownPostProcessor } from "obsidian";
import type { IssueIndex } from "./index";
import {
  expandPriorityCode,
  findIssueReferences,
  findTrackerByPrefix,
  findTrackerForFile,
  type IssueDefinition,
  type TrackerConfig,
} from "./parser";
import {
  createDefinitionBadgeEl,
  createIssueCardEl,
  createReferenceLinkEl,
  type IssuePopoverManager,
} from "./popover";

const SKIP_TAGS = new Set(["CODE", "PRE", "A", "SCRIPT", "STYLE"]);
const DEF_BRACKET_RE = /\[#(\d+)([chml])?\]/i;

function shouldSkip(el: HTMLElement | null): boolean {
  for (let cur = el; cur; cur = cur.parentElement) {
    if (
      SKIP_TAGS.has(cur.tagName) ||
      cur.classList.contains("oi-issue-def") ||
      cur.classList.contains("oi-issue-link") ||
      cur.classList.contains("oi-issue-card")
    ) {
      return true;
    }
  }
  return false;
}

function replaceTextMatch(node: Text, start: number, end: number, replacement: HTMLElement): void {
  const text = node.nodeValue || "";
  const frag = document.createDocumentFragment();
  if (start > 0) frag.appendChild(document.createTextNode(text.slice(0, start)));
  frag.appendChild(replacement);
  if (end < text.length) frag.appendChild(document.createTextNode(text.slice(end)));
  node.parentNode?.replaceChild(frag, node);
}

export function createReadingViewPostProcessor(
  index: IssueIndex,
  getTrackers: () => TrackerConfig[],
  onNavigate: (def: IssueDefinition, newLeaf: boolean) => void,
  onToggle: (def: IssueDefinition) => void,
  popover: IssuePopoverManager
): MarkdownPostProcessor {
  return (el, ctx) => {
    const trackers = getTrackers();
    if (trackers.length === 0) return;

    const fileTracker = ctx.sourcePath ? findTrackerForFile(ctx.sourcePath, trackers) : null;

    if (fileTracker) {
      for (const container of Array.from(el.querySelectorAll<HTMLElement>("li, li > p, h1, h2, h3, h4, h5, h6"))) {
        for (const node of Array.from(container.childNodes)) {
          if (node.nodeType !== Node.TEXT_NODE) continue;
          const m = DEF_BRACKET_RE.exec(node.nodeValue || "");
          if (!m) continue;
          replaceTextMatch(
            node as Text,
            m.index,
            m.index + m[0].length,
            createDefinitionBadgeEl(Number.parseInt(m[1], 10), expandPriorityCode(m[2]))
          );
          break;
        }
      }
    }

    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeValue?.includes("#") && !shouldSkip(n.parentElement)) textNodes.push(n as Text);
    }

    for (const node of textNodes) {
      const text = node.nodeValue || "";
      const refs = findIssueReferences(text).filter((r) =>
        r.prefix ? Boolean(findTrackerByPrefix(r.prefix, trackers)) : Boolean(fileTracker)
      );
      if (refs.length === 0) continue;

      const hasEmbed = refs.some((r) => r.embed);
      const appendText = (chunk: string) => {
        if (!hasEmbed || !chunk.includes("\n")) {
          frag.appendChild(document.createTextNode(chunk));
          return;
        }
        const parts = chunk.split(/\r?\n/);
        parts.forEach((part, idx) => {
          if (part) frag.appendChild(document.createTextNode(part));
          if (idx < parts.length - 1) {
            const br = document.createElement("span");
            br.className = "oi-card-break";
            frag.appendChild(br);
          }
        });
      };

      const frag = document.createDocumentFragment();
      let cursor = 0;
      for (const ref of refs) {
        if (ref.start > cursor) appendText(text.slice(cursor, ref.start));
        const target = index.resolve(ref.id, ctx.sourcePath, ref.prefix);
        frag.appendChild(
          ref.embed
            ? createIssueCardEl(ref.raw, target, onNavigate, onToggle)
            : createReferenceLinkEl(ref.raw, target, onNavigate, popover)
        );
        cursor = ref.end;
      }
      if (cursor < text.length) appendText(text.slice(cursor));
      node.parentNode?.replaceChild(frag, node);
    }
  };
}
