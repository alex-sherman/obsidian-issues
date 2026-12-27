import type { MarkdownPostProcessor } from "obsidian";
import type ObsidianIssuesPlugin from "./main";
import {
  findIssueReferences,
  findTrackerByPrefix,
  findTrackerForFile,
  parseTagFlags,
} from "./parser";
import { createDefinitionBadgeEl, createListBadgeEl } from "./popover";

const SKIP_SELECTOR = "code, pre, a, script, style, .oi-issue-def, .oi-list-badge, .oi-issue-link, .oi-issue-card";
const DEF_BRACKET_RE = /\[([xchmlbf]{0,3})#(\d+)\]/i;
const LIST_BRACKET_RE = /\[\$([A-Za-z][A-Za-z0-9_-]*)\]/;

export function createReadingViewPostProcessor(plugin: ObsidianIssuesPlugin): MarkdownPostProcessor {
  return (el, ctx) => {
    const trackers = plugin.settings.trackers;
    if (trackers.length === 0) return;

    const fileTracker = ctx.sourcePath ? findTrackerForFile(ctx.sourcePath, trackers) : null;

    if (fileTracker) {
      for (const container of Array.from(el.querySelectorAll<HTMLElement>("li, p, h1, h2, h3, h4, h5, h6"))) {
        for (const node of Array.from(container.childNodes)) {
          if (node.nodeType !== Node.TEXT_NODE) continue;
          const text = node.nodeValue || "";
          const m = DEF_BRACKET_RE.exec(text);
          if (!m) continue;
          const flags = parseTagFlags(m[1] ?? "");
          if (!flags) continue;

          const liChecked = Boolean(
            container.closest("li")?.querySelector(":scope > input.task-list-item-checkbox:checked")
          );
          const checked = flags.checked || liChecked;
          const frag = document.createDocumentFragment();
          if (m.index > 0) frag.appendChild(document.createTextNode(text.slice(0, m.index)));
          frag.appendChild(
            createDefinitionBadgeEl(Number.parseInt(m[2], 10), flags.priority, checked, flags.kind)
          );
          if (m.index + m[0].length < text.length) {
            frag.appendChild(document.createTextNode(text.slice(m.index + m[0].length)));
          }
          node.parentNode?.replaceChild(frag, node);
          break;
        }
      }

      for (const heading of Array.from(el.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"))) {
        for (const node of Array.from(heading.childNodes)) {
          if (node.nodeType !== Node.TEXT_NODE) continue;
          const text = node.nodeValue || "";
          const m = LIST_BRACKET_RE.exec(text);
          if (!m) continue;

          const frag = document.createDocumentFragment();
          if (m.index > 0) frag.appendChild(document.createTextNode(text.slice(0, m.index)));
          frag.appendChild(createListBadgeEl(m[1]));
          if (m.index + m[0].length < text.length) {
            frag.appendChild(document.createTextNode(text.slice(m.index + m[0].length)));
          }
          node.parentNode?.replaceChild(frag, node);
          break;
        }
      }
    }

    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeValue?.includes("#") && !n.parentElement?.closest(SKIP_SELECTOR)) {
        textNodes.push(n as Text);
      }
    }

    for (const node of textNodes) {
      const text = node.nodeValue || "";
      const refs = findIssueReferences(text).filter((r) =>
        r.prefix ? Boolean(findTrackerByPrefix(r.prefix, trackers)) : Boolean(fileTracker)
      );
      if (refs.length === 0) continue;

      const hasEmbed = refs.some((r) => r.embed);
      const frag = document.createDocumentFragment();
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

      let cursor = 0;
      for (const ref of refs) {
        if (ref.start > cursor) appendText(text.slice(cursor, ref.start));
        const target = plugin.index.resolve(ref.id, ctx.sourcePath, ref.prefix);
        frag.appendChild(plugin.renderReferenceEl(ref.raw, ref.embed, target));
        cursor = ref.end;
      }
      if (cursor < text.length) appendText(text.slice(cursor));
      node.parentNode?.replaceChild(frag, node);
    }
  };
}
