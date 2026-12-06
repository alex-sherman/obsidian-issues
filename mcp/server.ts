import { createInterface } from "node:readline";
import { ProjectIssueStore } from "./store";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

function parseArgs(argv: string[]): { vaultPath: string; project: string; vaultName?: string } {
  const get = (flag: string) => {
    const idx = argv.indexOf(flag);
    return idx !== -1 ? argv[idx + 1] : undefined;
  };
  const vaultPath = get("--vault") || process.env.OBSIDIAN_VAULT || "";
  const project = get("--project") || process.env.OBSIDIAN_PROJECT || "";
  const vaultName = get("--vault-name") || process.env.OBSIDIAN_VAULT_NAME;

  if (!vaultPath || !project) {
    console.error("Usage: bun mcp/server.ts --vault <vault-path> --project <prefix-or-folder> [--vault-name <name>]");
    process.exit(1);
  }
  return { vaultPath, project, vaultName };
}

const store = new ProjectIssueStore(parseArgs(process.argv.slice(2)));

const TOOLS = [
  {
    name: "issues_list",
    description: `List or search Obsidian issues in project "${store.prefix}". Returns clickable obsidian://issue links.`,
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["open", "done", "all"], default: "open" },
        priority: { type: "string", enum: ["C", "H", "M", "L"], description: "Filter by priority (C/H/M/L)." },
        search: { type: "string", description: "Substring search across ID, title, and file." },
        file: { type: "string", description: "Filter by file name substring." },
        sort: { type: "string", enum: ["id-desc", "id-asc", "priority", "file"], default: "id-desc" },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
      },
    },
  },
  {
    name: "issues_get",
    description: `Get full details (including sub-bullets) and an obsidian://issue link for a single issue in "${store.prefix}".`,
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string", description: `Issue number or ref (e.g. "1104", "#1104", or "${store.prefix}#1104").` },
      },
    },
  },
  {
    name: "issues_create",
    description: `Mint the next monotonic issue ID and append a new issue to a markdown file in "${store.prefix}".`,
    inputSchema: {
      type: "object",
      required: ["file", "title"],
      properties: {
        file: { type: "string", description: "File path relative to the project folder (e.g. 'Character.md')." },
        title: { type: "string", description: "Issue title / summary." },
        priority: { type: "string", enum: ["C", "H", "M", "L"], description: "Optional priority (C/H/M/L)." },
        section: { type: "string", description: "Optional heading name to insert under." },
        checkbox: { type: "boolean", default: true, description: "Use '- [ ]' checkbox (default true) or '-' bullet." },
      },
    },
  },
  {
    name: "issues_update",
    description: `Update an issue's title, priority (C/H/M/L or "" to clear), and/or completion state ([ ] / [x]) in "${store.prefix}".`,
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string", description: `Issue number or ref (e.g. "1104" or "${store.prefix}#1104").` },
        title: { type: "string", description: "New issue title." },
        priority: {
          type: "string",
          enum: ["C", "H", "M", "L", ""],
          description: 'New priority ("C", "H", "M", "L", or "" to remove priority).',
        },
        checked: { type: "boolean", description: "Completion state for checkbox issues (true = done, false = open)." },
      },
    },
  },
];

const INSTRUCTIONS = [
  `This MCP server exposes Obsidian issues strictly for project "${store.prefix}" (vault "${store.vaultName}").`,
  `Issues in markdown use bracket tags like [c#123] (Critical), [h#123] (High), [m#123] (Med), [l#123] (Low), or [#123].`,
  `Whenever you reference an issue in conversation, ALWAYS format it as the clickable link returned by these tools, including the project prefix: [${store.prefix}#123](${store.formatUri(123)}).`,
].join(" ");

function send(msg: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function handleToolCall(name: string, args: Record<string, unknown>): unknown {
  switch (name) {
    case "issues_list":
      return store.listIssues({
        status: (args.status as "open" | "done" | "all") ?? "open",
        priority: args.priority as string | undefined,
        search: args.search as string | undefined,
        file: args.file as string | undefined,
        sort: (args.sort as "id-desc" | "id-asc" | "priority" | "file") ?? "id-desc",
        limit: typeof args.limit === "number" ? args.limit : 50,
      });
    case "issues_get":
      return store.getIssue(args.id as string | number);
    case "issues_create":
      return store.createIssue({
        file: String(args.file ?? ""),
        title: String(args.title ?? ""),
        priority: args.priority as string | undefined,
        section: args.section as string | undefined,
        checkbox: typeof args.checkbox === "boolean" ? args.checkbox : true,
      });
    case "issues_update":
      return store.updateIssue(args.id as string | number, {
        title: typeof args.title === "string" ? args.title : undefined,
        priority: typeof args.priority === "string" ? args.priority : undefined,
        checked: typeof args.checked === "boolean" ? args.checked : undefined,
      });
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (rawLine) => {
  const line = rawLine.replace(/^\uFEFF/, "").trim();
  if (!line) return;
  let req: JsonRpcRequest;
  try {
    req = JSON.parse(line) as JsonRpcRequest;
  } catch {
    return;
  }

  // Notifications have no id and expect no response
  if (req.id === undefined || req.id === null) return;

  try {
    if (req.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: req.id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "obsidian-issues", version: "0.1.0" },
          instructions: INSTRUCTIONS,
        },
      });
    } else if (req.method === "ping") {
      send({ jsonrpc: "2.0", id: req.id, result: {} });
    } else if (req.method === "tools/list") {
      send({ jsonrpc: "2.0", id: req.id, result: { tools: TOOLS } });
    } else if (req.method === "tools/call") {
      const name = String(req.params?.name ?? "");
      const args = (req.params?.arguments as Record<string, unknown>) ?? {};
      const data = handleToolCall(name, args);
      send({
        jsonrpc: "2.0",
        id: req.id,
        result: { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] },
      });
    } else {
      send({
        jsonrpc: "2.0",
        id: req.id,
        error: { code: -32601, message: `Method not found: ${req.method}` },
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (req.method === "tools/call") {
      send({
        jsonrpc: "2.0",
        id: req.id,
        result: { isError: true, content: [{ type: "text", text: message }] },
      });
    } else {
      send({ jsonrpc: "2.0", id: req.id, error: { code: -32603, message } });
    }
  }
});
