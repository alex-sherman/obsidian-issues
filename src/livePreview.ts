import { RangeSetBuilder, type DecorationSet, type EditorState } from "@codemirror/state";
import { Decoration, ViewPlugin, WidgetType, type EditorView, type ViewUpdate } from "@codemirror/view";
import { editorInfoField, editorLivePreviewField } from "obsidian";
import type ObsidianIssuesPlugin from "./main";
import {
  findIssueReferences,
  findTrackerByPrefix,
  findTrackerForFile,
  getFencedLines,
  matchAutoMintTrigger,
  parseListHeading,
  parseTaskDefinition,
  type IssueDefinition,
} from "./parser";
import { createDefinitionBadgeEl, createListBadgeEl } from "./popover";

class IssueDefWidget extends WidgetType {
  constructor(
    private id: number,
    private priority?: string,
    private checked = false,
    private kind?: string
  ) {
    super();
  }
  eq(other: WidgetType): boolean {
    return (
      other instanceof IssueDefWidget &&
      other.id === this.id &&
      other.priority === this.priority &&
      other.checked === this.checked &&
      other.kind === this.kind
    );
  }
  toDOM(): HTMLElement {
    return createDefinitionBadgeEl(this.id, this.priority, this.checked, this.kind);
  }
  ignoreEvent(): boolean {
    return false;
  }
}

class ListTagWidget extends WidgetType {
  constructor(private name: string) {
    super();
  }
  eq(other: WidgetType): boolean {
    return other instanceof ListTagWidget && other.name === this.name;
  }
  toDOM(): HTMLElement {
    return createListBadgeEl(this.name);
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
    private plugin: ObsidianIssuesPlugin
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
      other.def?.kind === this.def?.kind &&
      other.def?.priority === this.def?.priority &&
      other.def?.body === this.def?.body &&
      other.def?.createdAt === this.def?.createdAt &&
      other.def?.updatedAt === this.def?.updatedAt &&
      other.def?.completedAt === this.def?.completedAt
    );
  }
  toDOM(): HTMLElement {
    return this.plugin.renderReferenceEl(this.label, this.embed, this.def);
  }
  ignoreEvent(): boolean {
    return true;
  }
}

const getSourcePath = (state: EditorState) =>
  state.field<{ file?: { path: string } | null }>(editorInfoField, false)?.file?.path ?? "";

const selectionOverlaps = (state: EditorState, from: number, to: number) =>
  state.selection.ranges.some((r) => r.from <= to && r.to >= from);

function getFencedLineNumbers(state: EditorState, maxLine: number): Set<number> {
  const lines: string[] = [];
  for (let ln = 1; ln <= maxLine; ln++) lines.push(state.doc.line(ln).text);
  return getFencedLines(lines);
}

export function createLivePreviewExtension(plugin: ObsidianIssuesPlugin): unknown {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      private unsubscribe: () => void;

      constructor(view: EditorView) {
        this.decorations = this.buildDecorations(view);
        this.unsubscribe = plugin.index.onChange(() => {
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
        plugin.popover.hide();
      }

      private maybeAutoMint(update: ViewUpdate): void {
        if (!update.transactions.some((tr) => tr.isUserEvent("input.type"))) return;

        const state = update.state;
        const [range] = state.selection.ranges;
        if (state.selection.ranges.length !== 1 || range.from !== range.to) return;

        const tracker = findTrackerForFile(getSourcePath(state), plugin.settings.trackers);
        if (!tracker) return;

        const line = state.doc.lineAt(range.from);
        const trigger = matchAutoMintTrigger(line.text, range.from - line.from);
        if (!trigger || getFencedLineNumbers(state, line.number).has(line.number - 1)) return;

        const nextId = plugin.index.allocateNextId(plugin.settings);
        const insert = `[${trigger.prefixCode}#${nextId}]`;
        void plugin.saveSettings();
        void plugin.index.recordCreated(tracker.folder, nextId);

        const from = line.from + trigger.start;
        const to = line.from + trigger.end;
        queueMicrotask(() => {
          update.view.dispatch({
            changes: { from, to, insert },
            selection: { anchor: from + insert.length },
          });
        });
      }

      private buildDecorations(view: EditorView): DecorationSet {
        const state = view.state;
        const trackers = plugin.settings.trackers;
        if (!state.field<boolean>(editorLivePreviewField, false) || trackers.length === 0) {
          return Decoration.none;
        }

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
            const def = fileTracker ? parseTaskDefinition(line.text) : null;
            if (def && !selectionOverlaps(state, line.from + def.tagStart, line.from + def.tagEnd)) {
              pending.push({
                from: line.from + def.tagStart,
                to: line.from + def.tagEnd,
                deco: Decoration.replace({
                  widget: new IssueDefWidget(def.id, def.priority, def.checked, def.kind),
                }),
              });
            }

            const listTag = fileTracker ? parseListHeading(line.text) : null;
            if (listTag && !selectionOverlaps(state, line.from + listTag.tagStart, line.from + listTag.tagEnd)) {
              pending.push({
                from: line.from + listTag.tagStart,
                to: line.from + listTag.tagEnd,
                deco: Decoration.replace({
                  widget: new ListTagWidget(listTag.name),
                }),
              });
            }

            const exclude = def ? { start: def.tagStart, end: def.tagEnd } : undefined;
            for (const ref of findIssueReferences(line.text, exclude)) {
              if (ref.prefix ? !findTrackerByPrefix(ref.prefix, trackers) : !fileTracker) continue;
              const absFrom = line.from + ref.start;
              const absTo = line.from + ref.end;
              if (selectionOverlaps(state, absFrom, absTo)) continue;

              const target = plugin.index.resolve(ref.id, sourcePath, ref.prefix);
              pending.push({
                from: absFrom,
                to: absTo,
                deco: Decoration.replace({
                  widget: new IssueLinkWidget(ref.raw, ref.embed, target, plugin),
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
