import { RangeSetBuilder, type DecorationSet, type EditorState } from "@codemirror/state";
import { Decoration, ViewPlugin, WidgetType, type EditorView, type ViewUpdate } from "@codemirror/view";
import { editorInfoField, editorLivePreviewField } from "obsidian";
import type { IssueIndex } from "./index";
import {
  findIssueReferences,
  findTrackerByPrefix,
  findTrackerForFile,
  getFencedLines,
  matchAutoMintTrigger,
  parseTaskDefinition,
  type IssueDefinition,
  type TrackerConfig,
} from "./parser";
import {
  createDefinitionBadgeEl,
  createIssueCardEl,
  createReferenceLinkEl,
  type IssuePopoverManager,
} from "./popover";

class IssueDefWidget extends WidgetType {
  constructor(
    private id: number,
    private priority?: string
  ) {
    super();
  }
  eq(other: WidgetType): boolean {
    return other instanceof IssueDefWidget && other.id === this.id && other.priority === this.priority;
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
    private embed: boolean,
    private def: IssueDefinition | null,
    private onNavigate: (def: IssueDefinition, newLeaf: boolean) => void,
    private onToggle: (def: IssueDefinition) => void,
    private popover: IssuePopoverManager
  ) {
    super();
  }
  eq(other: WidgetType): boolean {
    return (
      other instanceof IssueLinkWidget &&
      other.label === this.label &&
      other.embed === this.embed &&
      other.def?.filePath === this.def?.filePath &&
      other.def?.line === this.def?.line &&
      other.def?.checked === this.def?.checked &&
      other.def?.hasCheckbox === this.def?.hasCheckbox &&
      other.def?.title === this.def?.title &&
      other.def?.priority === this.def?.priority
    );
  }
  toDOM(): HTMLElement {
    return this.embed
      ? createIssueCardEl(this.label, this.def, this.onNavigate, this.onToggle)
      : createReferenceLinkEl(this.label, this.def, this.onNavigate, this.popover);
  }
  ignoreEvent(): boolean {
    return true;
  }
}

function getSourcePath(state: EditorState): string {
  return state.field<{ file?: { path: string } | null }>(editorInfoField, false)?.file?.path ?? "";
}

function selectionOverlaps(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}

function getFencedLineNumbers(state: EditorState, maxLine: number): Set<number> {
  const lines: string[] = [];
  for (let ln = 1; ln <= maxLine; ln++) lines.push(state.doc.line(ln).text);
  return getFencedLines(lines);
}

export interface LivePreviewCallbacks {
  saveSettings: () => Promise<void>;
  onNavigate: (def: IssueDefinition, newLeaf: boolean) => void;
  onToggle: (def: IssueDefinition) => void;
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
      private unsubscribe: () => void;

      constructor(view: EditorView) {
        this.decorations = this.buildDecorations(view);
        this.unsubscribe = index.onChange(() => {
          this.decorations = this.buildDecorations(view);
          view.dispatch({});
        });
      }

      update(update: ViewUpdate): void {
        if (update.docChanged) this.maybeAutoMint(update);
        if (update.docChanged || update.viewportChanged || update.selectionSet) {
          this.decorations = this.buildDecorations(update.view);
        }
      }

      destroy(): void {
        this.unsubscribe();
        popover.hide();
      }

      private maybeAutoMint(update: ViewUpdate): void {
        if (!update.transactions.some((tr) => tr.isUserEvent("input.type"))) return;

        const state = update.state;
        const ranges = state.selection.ranges;
        if (ranges.length !== 1 || ranges[0].from !== ranges[0].to) return;

        const tracker = findTrackerForFile(getSourcePath(state), getTrackers());
        if (!tracker) return;

        const pos = ranges[0].from;
        const line = state.doc.lineAt(pos);
        const trigger = matchAutoMintTrigger(line.text, pos - line.from);
        if (!trigger || getFencedLineNumbers(state, line.number).has(line.number - 1)) return;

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
        if (!state.field<boolean>(editorLivePreviewField, false)) return Decoration.none;

        const trackers = getTrackers();
        if (trackers.length === 0) return Decoration.none;

        const sourcePath = getSourcePath(state);
        const fileTracker = sourcePath ? findTrackerForFile(sourcePath, trackers) : null;
        const maxPos = view.visibleRanges.reduce((m, r) => Math.max(m, r.to), 0);
        const fenced = getFencedLineNumbers(state, state.doc.lineAt(maxPos).number);

        const pending: Array<{ from: number; to: number; deco: Decoration }> = [];
        const seenLines = new Set<number>();

        for (const { from, to } of view.visibleRanges) {
          const endLine = state.doc.lineAt(to).number;
          for (let ln = state.doc.lineAt(from).number; ln <= endLine; ln++) {
            if (seenLines.has(ln) || fenced.has(ln - 1)) continue;
            seenLines.add(ln);

            const line = state.doc.line(ln);
            let exclude: { start: number; end: number } | undefined;

            if (fileTracker) {
              const def = parseTaskDefinition(line.text);
              if (def) {
                exclude = { start: def.tagStart, end: def.tagEnd };
                const absFrom = line.from + def.tagStart;
                const absTo = line.from + def.tagEnd;
                if (!selectionOverlaps(state, absFrom, absTo)) {
                  pending.push({
                    from: absFrom,
                    to: absTo,
                    deco: Decoration.replace({ widget: new IssueDefWidget(def.id, def.priority) }),
                  });
                }
              }
            }

            for (const ref of findIssueReferences(line.text, exclude)) {
              if (ref.prefix ? !findTrackerByPrefix(ref.prefix, trackers) : !fileTracker) continue;
              const absFrom = line.from + ref.start;
              const absTo = line.from + ref.end;
              if (selectionOverlaps(state, absFrom, absTo)) continue;

              const target = index.resolve(ref.id, sourcePath, ref.prefix);
              pending.push({
                from: absFrom,
                to: absTo,
                deco: Decoration.replace({
                  widget: new IssueLinkWidget(
                    ref.raw,
                    ref.embed,
                    target,
                    callbacks.onNavigate,
                    callbacks.onToggle,
                    popover
                  ),
                }),
              });
            }
          }
        }

        const builder = new RangeSetBuilder<Decoration>();
        pending.sort((a, b) => a.from - b.from || a.to - b.to);
        for (const item of pending) builder.add(item.from, item.to, item.deco);
        return builder.finish();
      }
    },
    { decorations: (v) => v.decorations }
  );
}
