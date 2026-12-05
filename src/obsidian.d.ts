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

  export class Component {
    load(): void;
    unload(): void;
    onload(): void;
    onunload(): void;
    registerEvent(eventRef: EventRef): void;
    registerDomEvent<K extends keyof DocumentEventMap>(
      el: Document,
      type: K,
      callback: (this: Document, ev: DocumentEventMap[K]) => unknown,
      options?: boolean | AddEventListenerOptions
    ): void;
    registerDomEvent<K extends keyof HTMLElementEventMap>(
      el: HTMLElement,
      type: K,
      callback: (this: HTMLElement, ev: HTMLElementEventMap[K]) => unknown,
      options?: boolean | AddEventListenerOptions
    ): void;
    register(cb: () => unknown): void;
  }

  export interface EventRef {}

  export interface Command {
    id: string;
    name: string;
    callback?: () => unknown;
    editorCallback?: (editor: Editor, view: MarkdownView) => unknown;
    editorCheckCallback?: (checking: boolean, editor: Editor, view: MarkdownView) => boolean | void;
  }

  export interface EditorPosition {
    line: number;
    ch: number;
  }

  export interface Editor {
    getCursor(string?: "from" | "to" | "head" | "anchor"): EditorPosition;
    setCursor(pos: EditorPosition | number, ch?: number): void;
    getLine(line: number): string;
    setLine(n: number, text: string): void;
    lineCount(): number;
    replaceRange(replacement: string, from: EditorPosition, to?: EditorPosition): void;
    getSelection(): string;
    replaceSelection(replacement: string): void;
    scrollIntoView(range: { from: EditorPosition; to: EditorPosition }, center?: boolean): void;
    setSelection(anchor: EditorPosition, head?: EditorPosition): void;
  }

  export class TAbstractFile {
    vault: Vault;
    path: string;
    name: string;
    parent: TFolder | null;
  }

  export class TFile extends TAbstractFile {
    basename: string;
    extension: string;
  }

  export class TFolder extends TAbstractFile {
    children: TAbstractFile[];
    isRoot(): boolean;
  }

  export class Vault {
    getMarkdownFiles(): TFile[];
    getAllLoadedFiles(): TAbstractFile[];
    getAbstractFileByPath(path: string): TAbstractFile | null;
    cachedRead(file: TFile): Promise<string>;
    read(file: TFile): Promise<string>;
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
    contentEl: HTMLElement;
    getMode(): "source" | "preview";
  }

  export class Workspace {
    getActiveFile(): TFile | null;
    getActiveViewOfType<T extends View>(type: new (...args: unknown[]) => T): T | null;
    getLeaf(newLeaf?: boolean | "tab" | "split" | "window"): WorkspaceLeaf;
    getLeavesOfType(viewType: string): WorkspaceLeaf[];
    getRightLeaf(split: boolean): WorkspaceLeaf | null;
    revealLeaf(leaf: WorkspaceLeaf): void;
    setActiveLeaf(leaf: WorkspaceLeaf, params?: { focus?: boolean }): void;
    onLayoutReady(callback: () => unknown): void;
    iterateAllLeaves(callback: (leaf: WorkspaceLeaf) => unknown): void;
  }

  export class App {
    vault: Vault;
    workspace: Workspace;
  }

  export interface MarkdownPostProcessorContext {
    sourcePath: string;
    getSectionInfo(el: HTMLElement): { lineStart: number; lineEnd: number; text: string } | null;
  }

  export type MarkdownPostProcessor = (
    el: HTMLElement,
    ctx: MarkdownPostProcessorContext
  ) => Promise<void> | void;

  export class Plugin extends Component {
    app: App;
    manifest: PluginManifest;
    constructor(app: App, manifest: PluginManifest);
    loadData(): Promise<unknown>;
    saveData(data: unknown): Promise<void>;
    addCommand(command: Command): Command;
    addRibbonIcon(icon: string, title: string, callback: (evt: MouseEvent) => unknown): HTMLElement;
    registerView(type: string, viewCreator: (leaf: WorkspaceLeaf) => View): void;
    addSettingTab(settingTab: PluginSettingTab): void;
    registerMarkdownPostProcessor(
      postProcessor: MarkdownPostProcessor,
      sortOrder?: number
    ): MarkdownPostProcessor;
    registerEditorExtension(extension: unknown): void;
  }

  export class PluginSettingTab {
    app: App;
    plugin: Plugin;
    containerEl: HTMLElement;
    constructor(app: App, plugin: Plugin);
    display(): void;
    hide(): void;
  }

  export class Setting {
    settingEl: HTMLElement;
    infoEl: HTMLElement;
    nameEl: HTMLElement;
    descEl: HTMLElement;
    controlEl: HTMLElement;
    constructor(containerEl: HTMLElement);
    setName(name: string): this;
    setDesc(desc: string): this;
    setHeading(): this;
    addText(cb: (component: TextComponent) => unknown): this;
    addToggle(cb: (component: ToggleComponent) => unknown): this;
    addDropdown(cb: (component: DropdownComponent) => unknown): this;
    addButton(cb: (component: ButtonComponent) => unknown): this;
  }

  export class TextComponent {
    inputEl: HTMLInputElement;
    setPlaceholder(placeholder: string): this;
    setValue(value: string): this;
    getValue(): string;
    onChange(cb: (value: string) => unknown): this;
  }

  export class ToggleComponent {
    setValue(on: boolean): this;
    onChange(cb: (value: boolean) => unknown): this;
  }

  export class DropdownComponent {
    selectEl: HTMLSelectElement;
    addOption(value: string, display: string): this;
    setValue(value: string): this;
    onChange(cb: (value: string) => unknown): this;
  }

  export class ButtonComponent {
    buttonEl: HTMLButtonElement;
    setButtonText(name: string): this;
    setTooltip(tooltip: string): this;
    setIcon(icon: string): this;
    setCta(): this;
    setWarning(): this;
    onClick(cb: (evt: MouseEvent) => unknown): this;
  }

  export class Modal {
    app: App;
    contentEl: HTMLElement;
    constructor(app: App);
    open(): void;
    close(): void;
    onOpen(): void;
    onClose(): void;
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

  export const editorInfoField: { id?: unknown };
  export const editorLivePreviewField: { id?: unknown };
}

declare module "@codemirror/state" {
  export interface Range<T> {
    from: number;
    to: number;
    value: T;
  }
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
    lines: number;
    line(n: number): Line;
    lineAt(pos: number): Line;
    sliceString(from: number, to?: number): string;
  }
  export interface SelectionRange {
    from: number;
    to: number;
  }
  export interface EditorSelection {
    ranges: readonly SelectionRange[];
  }
  export interface EditorState {
    doc: Text;
    selection: EditorSelection;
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
    static replace(spec: { widget?: WidgetType; inclusive?: boolean }): Decoration;
    static mark(spec: { class?: string; attributes?: Record<string, string> }): Decoration;
    static none: DecorationSet;
  }

  export interface ViewUpdate {
    view: EditorView;
    state: EditorState;
    docChanged: boolean;
    viewportChanged: boolean;
    selectionSet: boolean;
    transactions: readonly {
      isUserEvent(event: string): boolean;
    }[];
  }

  export interface EditorView {
    state: EditorState;
    visibleRanges: readonly { from: number; to: number }[];
    dom: HTMLElement;
    dispatch(tr: unknown): void;
  }

  export interface PluginValue {
    update?(update: ViewUpdate): void;
    destroy?(): void;
  }

  export class ViewPlugin<V extends PluginValue> {
    static fromClass<V extends PluginValue>(
      cls: new (view: EditorView) => V,
      spec?: {
        decorations?: (value: V) => DecorationSet;
        eventHandlers?: Record<string, (this: V, event: Event, view: EditorView) => boolean | void>;
      }
    ): unknown;
  }
}
