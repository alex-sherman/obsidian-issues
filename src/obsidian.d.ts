declare module "obsidian" {
  export interface PluginManifest {
    id: string;
    name: string;
    version: string;
    minAppVersion: string;
    description: string;
    author: string;
    authorUrl?: string;
    isDesktopOnly?: boolean;
  }

  export interface EventRef {}

  export class Component {
    registerEvent(eventRef: EventRef): void;
  }

  export interface Command {
    id: string;
    name: string;
    callback?: () => unknown;
  }

  export interface EditorPosition {
    line: number;
    ch: number;
  }

  export interface Editor {
    setCursor(pos: EditorPosition | number, ch?: number): void;
    scrollIntoView(range: { from: EditorPosition; to: EditorPosition }, center?: boolean): void;
  }

  export class TAbstractFile {
    path: string;
    name: string;
  }

  export class TFile extends TAbstractFile {
    basename: string;
    extension: string;
  }

  export class TFolder extends TAbstractFile {
    children: TAbstractFile[];
    isRoot(): boolean;
  }

  export interface DataAdapter {
    exists(normalizedPath: string): Promise<boolean>;
    read(normalizedPath: string): Promise<string>;
    write(normalizedPath: string, data: string): Promise<void>;
  }

  export class Vault {
    adapter: DataAdapter;
    getMarkdownFiles(): TFile[];
    getAllLoadedFiles(): TAbstractFile[];
    getAbstractFileByPath(path: string): TAbstractFile | null;
    cachedRead(file: TFile): Promise<string>;
    process(file: TFile, fn: (data: string) => string): Promise<string>;
    on(name: "create" | "modify" | "delete", callback: (file: TAbstractFile) => unknown): EventRef;
    on(name: "rename", callback: (file: TAbstractFile, oldPath: string) => unknown): EventRef;
  }

  export class WorkspaceLeaf {
    view: View;
    openFile(file: TFile, openState?: Record<string, unknown>): Promise<void>;
    setViewState(viewState: { type: string; active?: boolean; state?: unknown }): Promise<void>;
  }

  export class View extends Component {
    app: App;
    leaf: WorkspaceLeaf;
    containerEl: HTMLElement;
    getViewType(): string;
    getDisplayText(): string;
    getIcon(): string;
  }

  export class ItemView extends View {
    contentEl: HTMLElement;
    constructor(leaf: WorkspaceLeaf);
    onOpen(): Promise<void>;
    onClose(): Promise<void>;
  }

  export class MarkdownView extends View {
    file: TFile | null;
    editor: Editor;
    getMode(): "source" | "preview";
  }

  export class Workspace {
    getActiveFile(): TFile | null;
    getActiveViewOfType<T extends View>(type: new (...args: unknown[]) => T): T | null;
    getLeaf(newLeaf?: boolean | "tab" | "split" | "window"): WorkspaceLeaf;
    getLeavesOfType(viewType: string): WorkspaceLeaf[];
    getRightLeaf(split: boolean): WorkspaceLeaf | null;
    revealLeaf(leaf: WorkspaceLeaf): void;
    onLayoutReady(callback: () => unknown): void;
    on(name: "active-leaf-change", callback: () => unknown): EventRef;
  }

  export class App {
    vault: Vault;
    workspace: Workspace;
  }

  export interface MarkdownPostProcessorContext {
    sourcePath: string;
  }

  export type MarkdownPostProcessor = (
    el: HTMLElement,
    ctx: MarkdownPostProcessorContext
  ) => Promise<void> | void;

  export class Plugin extends Component {
    app: App;
    manifest: PluginManifest;
    loadData(): Promise<unknown>;
    saveData(data: unknown): Promise<void>;
    addCommand(command: Command): Command;
    addRibbonIcon(icon: string, title: string, callback: (evt: MouseEvent) => unknown): HTMLElement;
    registerView(type: string, viewCreator: (leaf: WorkspaceLeaf) => View): void;
    addSettingTab(settingTab: PluginSettingTab): void;
    registerMarkdownPostProcessor(postProcessor: MarkdownPostProcessor, sortOrder?: number): MarkdownPostProcessor;
    registerEditorExtension(extension: unknown): void;
    registerObsidianProtocolHandler(
      action: string,
      handler: (params: Record<string, string>) => unknown
    ): void;
  }

  export class PluginSettingTab {
    app: App;
    plugin: Plugin;
    containerEl: HTMLElement;
    constructor(app: App, plugin: Plugin);
    display(): void;
  }

  export class Setting {
    constructor(containerEl: HTMLElement);
    setName(name: string): this;
    setDesc(desc: string): this;
    setHeading(): this;
    addText(cb: (component: TextComponent) => unknown): this;
    addButton(cb: (component: ButtonComponent) => unknown): this;
  }

  export class TextComponent {
    inputEl: HTMLInputElement;
    setPlaceholder(placeholder: string): this;
    setValue(value: string): this;
    onChange(cb: (value: string) => unknown): this;
  }

  export class ButtonComponent {
    setButtonText(name: string): this;
    setTooltip(tooltip: string): this;
    setIcon(icon: string): this;
    setCta(): this;
    setWarning(): this;
    onClick(cb: (evt: MouseEvent) => unknown): this;
  }

  export class Modal {
    app: App;
    constructor(app: App);
    open(): void;
  }

  export class FuzzySuggestModal<T> extends Modal {
    setPlaceholder(placeholder: string): void;
    getItems(): T[];
    getItemText(item: T): string;
    onChooseItem(item: T, evt: MouseEvent | KeyboardEvent): void;
  }

  export class Notice {
    constructor(message: string, timeout?: number);
  }

  export class MarkdownRenderer {
    static render(
      app: App,
      markdown: string,
      el: HTMLElement,
      sourcePath: string,
      component: Component
    ): Promise<void>;
  }

  export const editorInfoField: { id?: unknown };
  export const editorLivePreviewField: { id?: unknown };
}

declare module "@codemirror/state" {
  export class RangeSetBuilder<T> {
    add(from: number, to: number, value: T): void;
    finish(): DecorationSet;
  }
  export interface Line {
    from: number;
    to: number;
    number: number;
    text: string;
  }
  export interface Text {
    line(n: number): Line;
    lineAt(pos: number): Line;
  }
  export interface EditorState {
    doc: Text;
    selection: { ranges: readonly { from: number; to: number }[] };
    field<T>(field: unknown, require?: boolean): T;
  }
  export type DecorationSet = unknown;
}

declare module "@codemirror/view" {
  import type { DecorationSet, EditorState } from "@codemirror/state";

  export abstract class WidgetType {
    abstract toDOM(view: EditorView): HTMLElement;
    eq(other: WidgetType): boolean;
    ignoreEvent(event: Event): boolean;
  }

  export class Decoration {
    static replace(spec: { widget?: WidgetType }): Decoration;
    static none: DecorationSet;
  }

  export interface ViewUpdate {
    view: EditorView;
    state: EditorState;
    docChanged: boolean;
    viewportChanged: boolean;
    selectionSet: boolean;
    transactions: readonly { isUserEvent(event: string): boolean }[];
  }

  export interface EditorView {
    state: EditorState;
    visibleRanges: readonly { from: number; to: number }[];
    dispatch(tr: unknown): void;
  }

  export class ViewPlugin<V> {
    static fromClass<V>(
      cls: new (view: EditorView) => V,
      spec?: { decorations?: (value: V) => DecorationSet }
    ): unknown;
  }
}
