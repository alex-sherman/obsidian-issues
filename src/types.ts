export interface TrackerConfig {
  /** Vault-relative folder path (normalized without leading/trailing slashes, e.g. "Xurb" or "Alex/FaffGames") */
  folder: string;
  /** Cross-folder prefix (e.g. "Xurb", matched case-insensitively as `Xurb#1104`) */
  prefix: string;
  /** Next monotonically increasing issue ID to mint for this folder */
  nextId: number;
}

export type MintFormat = "italic-paren" | "paren" | "bare";

export interface IssuesPluginSettings {
  trackers: TrackerConfig[];
  /** Format used when minting a new issue ID */
  mintFormat: MintFormat;
  /** Priority choices shown in the "Mint new issue ID with priority..." modal */
  priorities: string[];
}

export const DEFAULT_SETTINGS: IssuesPluginSettings = {
  trackers: [],
  mintFormat: "italic-paren",
  priorities: ["High", "Med", "Low"],
};

export interface IssueDefinition {
  /** Normalized tracker folder path */
  trackerFolder: string;
  /** Display prefix for this tracker */
  prefix: string;
  /** Numeric issue ID (e.g. 1104) */
  id: number;
  /** Optional priority string (e.g. "Med", "Low", "High") */
  priority?: string;
  /** Vault-relative file path where this issue is defined */
  filePath: string;
  /** 0-based line number in the file */
  line: number;
  /** Cleaned task title / summary */
  title: string;
  /** Whether the checkbox is checked (`[x]` / `[X]`) */
  checked: boolean;
  /** Raw full line text */
  rawLine: string;
  /** Character start/end of the definition tag on the line */
  tagStart: number;
  tagEnd: number;
}

export interface IssueReferenceMatch {
  /** Full matched text (e.g. "#1104" or "Xurb#1104") */
  raw: string;
  /** Optional prefix (e.g. "Xurb") if cross-folder qualified */
  prefix?: string;
  /** Numeric issue ID */
  id: number;
  /** Start/end character offset within the scanned text */
  start: number;
  end: number;
}
