import { RangeSetBuilder, type DecorationSet, type EditorState } from "@codemirror/state";
import { Decoration, ViewPlugin, WidgetType, type EditorView, type ViewUpdate } from "@codemirror/view";
import { editorInfoField, editorLivePreviewField } from "obsidian";
import type { IssueIndex } from "./index";
import {
  findIssueReferences,
  findTrackerByPrefix,
  findTrackerForFile,
  matchAutoMintTrigger,
  parseTaskDefinition,
} from "./parser";
import {
  createDefinitionBadgeEl,
  createReferenceLinkEl,
  type IssuePopoverManager,
} from "./popover";
import type { IssueDefinition, TrackerConfig } from "./types";

interface EditorInfoLike {
  file?: { path: string } | null;
}

class IssueDefWidget extends WidgetType {
  constructor(
    private id: number,
    private priority?: string
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return (
      other instanceof IssueDefWidget &&
      other.id === this.id &&
      other.priority === this.priority
    );
  }

  toDOM(): HTMLElement {
    return createDefinitionBadgeEl(this.id, this.priority);
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class IssueLinkWidget extends WidgetType {
  constructor(
    private label: string,
    private def: IssueDefinition | null,
    private onNavigate: (def: IssueDefinition, newLeaf: boolean) => void,
    private popover: IssuePopoverManager
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    if (!(other instanceof IssueLinkWidget)) return false;
    return (
      other.label === this.label &&
      other.def?.filePath === this.def?.filePath &&
      other.def?.line === this.def?.line &&
      other.def?.checked === this.def?.checked &&
      other.def?.title === this.def?.title &&
      other.def?.priority === this.def?.priority
    );
  }

  toDOM(): HTMLElement {
    return createReferenceLinkEl(this.label, this.def, this.onNavigate, this.popover);
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function selectionOverlaps(state: EditorState, from: number, to: number): boolean {
  for (const range of state.selection.ranges) {
    if (range.from <= to && range.to >= from) {
      return true;
    }
  }
  return false;
}

function getSourceFilePath(state: EditorState): string {
  try {
    const info = state.field<EditorInfoLike>(editorInfoField, false);
    return info?.file?.path ?? "";
  } catch {
    return "";
  }
}

function isLivePreview(state: EditorState): boolean {
  try {
    return Boolean(state.field<boolean>(editorLivePreviewField, false));
  } catch {
    return false;
  }
}

export interface LivePreviewCallbacks {
  getPriorities: () => string[];
  saveSettings: () => Promise<void>;
  onNavigate: (def: IssueDefinition, newLeaf: boolean) => void;
}

function isLineInsideFence(state: EditorState, targetLineNum: number): boolean {
  let inFence = false;
  let fenceChar = "";
  for (let ln = 1; ln <= targetLineNum; ln++) {
    const fm = /^\s*(`{3,}|~{3,})/.exec(state.doc.line(ln).text);
    if (fm) {
      if (!inFence) {
        inFence = true;
        fenceChar = fm[1][0];
      } else if (fm[1][0] === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
    }
  }
  return inFence;
}

export function createLivePreviewExtension(
  index: IssueIndex,
  getTrackers: () => TrackerConfig[],
  callbacks: LivePreviewCallbacks,
  popover: IssuePopoverManager
): unknown {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = this.buildDecorations(view);
      }

      update(update: ViewUpdate): void {
        if (update.docChanged) {
          this.maybeAutoMint(update);
        }
        if (update.docChanged || update.viewportChanged || update.selectionSet) {
          this.decorations = this.buildDecorations(update.view);
        }
      }

      destroy(): void {
        popover.hide();
      }

      private maybeAutoMint(update: ViewUpdate): void {
        // Only trigger on direct user typing (never on undo, redo, or paste)
        if (!update.transactions.some((tr) => tr.isUserEvent("input.type"))) return;

        const state = update.state;
        const ranges = state.selection.ranges;
        if (ranges.length !== 1 || ranges[0].from !== ranges[0].to) return;

        const sourcePath = getSourceFilePath(state);
        if (!sourcePath) return;

        const tracker = findTrackerForFile(sourcePath, getTrackers());
        if (!tracker) return;

        const cursorPos = ranges[0].from;
        const line = state.doc.lineAt(cursorPos);
        const cursorCh = cursorPos - line.from;

        const trigger = matchAutoMintTrigger(line.text, cursorCh, callbacks.getPriorities());
        if (!trigger) return;
        if (isLineInsideFence(state, line.number)) return;

        const mintedId = index.allocateNextId(tracker);
        void callbacks.saveSettings();

        const insert = `[#${mintedId}${trigger.priorityCode}]`;
        const from = line.from + trigger.start;
        const to = line.from + trigger.end;
        const view = update.view;

        queueMicrotask(() => {
          view.dispatch({
            changes: { from, to, insert },
            selection: { anchor: from + insert.length },
          });
        });
      }

      private buildDecorations(view: EditorView): DecorationSet {
        const state = view.state;
        if (!isLivePreview(state)) {
          return Decoration.none;
        }

        const trackers = getTrackers();
        if (trackers.length === 0) {
          return Decoration.none;
        }

        const sourcePath = getSourceFilePath(state);
        const fileTracker = sourcePath ? findTrackerForFile(sourcePath, trackers) : null;

        const builder = new RangeSetBuilder<Decoration>();
        const processedLines = new Set<number>();

        // Track fenced code blocks up to the max visible line
        const maxVisiblePos = view.visibleRanges.reduce((m, r) => Math.max(m, r.to), 0);
        const maxLineNum = state.doc.lineAt(maxVisiblePos).number;
        const fencedLines = new Set<number>();
        let inFence = false;
        let fenceChar = "";
        for (let ln = 1; ln <= maxLineNum; ln++) {
          const text = state.doc.line(ln).text;
          const fm = /^\s*(`{3,}|~{3,})/.exec(text);
          if (fm) {
            fencedLines.add(ln);
            if (!inFence) {
              inFence = true;
              fenceChar = fm[1][0];
            } else if (fm[1][0] === fenceChar) {
              inFence = false;
              fenceChar = "";
            }
          } else if (inFence) {
            fencedLines.add(ln);
          }
        }

        const pending: Array<{ from: number; to: number; deco: Decoration }> = [];

        for (const { from, to } of view.visibleRanges) {
          let lineNum = state.doc.lineAt(from).number;
          const endLineNum = state.doc.lineAt(to).number;

          for (; lineNum <= endLineNum; lineNum++) {
            if (processedLines.has(lineNum) || fencedLines.has(lineNum)) continue;
            processedLines.add(lineNum);

            const line = state.doc.line(lineNum);
            const text = line.text;
            let excludeRange: { start: number; end: number } | undefined;

            if (fileTracker) {
              const def = parseTaskDefinition(text, callbacks.getPriorities());
              if (def) {
                excludeRange = { start: def.tagStart, end: def.tagEnd };
                const absFrom = line.from + def.tagStart;
                const absTo = line.from + def.tagEnd;
                if (!selectionOverlaps(state, absFrom, absTo)) {
                  pending.push({
                    from: absFrom,
                    to: absTo,
                    deco: Decoration.replace({
                      widget: new IssueDefWidget(def.id, def.priority),
                    }),
                  });
                }
              }
            }

            const refs = findIssueReferences(text, excludeRange);
            for (const ref of refs) {
              // Only decorate bare #IDs when inside a tracked folder;
              // always decorate prefixed IDs when the prefix matches a configured tracker.
              if (ref.prefix) {
                if (!findTrackerByPrefix(ref.prefix, trackers)) continue;
              } else if (!fileTracker) {
                continue;
              }

              const absFrom = line.from + ref.start;
              const absTo = line.from + ref.end;
              if (selectionOverlaps(state, absFrom, absTo)) continue;

              const target = index.resolve(ref.id, sourcePath, ref.prefix);
              pending.push({
                from: absFrom,
                to: absTo,
                deco: Decoration.replace({
                  widget: new IssueLinkWidget(ref.raw, target, callbacks.onNavigate, popover),
                }),
              });
            }
          }
        }

        pending.sort((a, b) => a.from - b.from || a.to - b.to);
        for (const item of pending) {
          builder.add(item.from, item.to, item.deco);
        }

        return builder.finish();
      }
    },
    {
      decorations: (v) => v.decorations,
    }
  );
}
