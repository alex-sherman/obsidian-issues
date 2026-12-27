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

const LINK_RULE = `Always link ${store.prefix} issues in responses as [${store.prefix}#<id>](${store.formatUri(123).replace("123", "<id>")}).`;

const TOOLS = [
  {
    name: "issues_list",
    description: `List or search Obsidian issues in project "${store.prefix}". ${LINK_RULE}`,
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["open", "done", "all"], default: "open" },
        kind: { type: "string", enum: ["B", "F"], description: "Filter by type: B (bug) or F (feature)." },
        priority: { type: "string", enum: ["C", "H", "M", "L"], description: "Filter by priority (C/H/M/L)." },
        search: { type: "string", description: "Substring search across ID, title, and file." },
        file: { type: "string", description: "Filter by file name substring." },
        sort: { type: "string", enum: ["id-desc", "id-asc", "priority", "completed-desc", "file"], default: "id-desc" },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
      },
    },
  },
  {
    name: "issues_get",
    description: `Get full details (including section body / sub-bullets) for a single issue in "${store.prefix}". ${LINK_RULE}`,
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
    description: `Mint the next monotonic issue ID and append a new issue to a markdown file in "${store.prefix}". ${LINK_RULE}`,
    inputSchema: {
      type: "object",
      required: ["file", "title"],
      properties: {
        file: { type: "string", description: "File path relative to the project folder (e.g. 'Backlog.md')." },
        title: { type: "string", description: "Issue title / summary." },
        kind: { type: "string", enum: ["B", "F"], description: "Optional type: B (bug) or F (feature)." },
        priority: { type: "string", enum: ["C", "H", "M", "L"], description: "Optional priority (C/H/M/L)." },
        section: { type: "string", description: "Optional heading name to insert under." },
        checkbox: { type: "boolean", default: true, description: "Use '- [ ]' checkbox (default true) or '-' bullet." },
        heading: {
          type: "integer",
          minimum: 1,
          maximum: 6,
          description: "Optional heading level (1-6) to create a heading-style issue instead of a list item.",
        },
        body: {
          type: "string",
          description: "Optional markdown body (section content for heading issues, or indented block for list issues).",
        },
      },
    },
  },
  {
    name: "issues_update",
    description: `Update an issue's title, kind (B/F or "" to clear), priority (C/H/M/L or "" to clear), completion state, and/or body in "${store.prefix}". ${LINK_RULE}`,
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string", description: `Issue number or ref (e.g. "1104" or "${store.prefix}#1104").` },
        title: { type: "string", description: "New issue title." },
        kind: {
          type: "string",
          enum: ["B", "F", ""],
          description: 'New type ("B" for bug, "F" for feature, or "" to remove).',
        },
        priority: {
          type: "string",
          enum: ["C", "H", "M", "L", ""],
          description: 'New priority ("C", "H", "M", "L", or "" to remove priority).',
        },
        checked: { type: "boolean", description: "Completion state (true = done, false = open)." },
        body: {
          type: "string",
          description: 'Replace the issue body (section content for heading issues, or indented block for list issues; "" to clear).',
        },
      },
    },
  },
  {
    name: "lists_list",
    description: `List all named issue lists (headings tagged with [$name]) in project "${store.prefix}".`,
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "lists_get",
    description: `Get the ordered items in an existing named list ([$name]) in "${store.prefix}". ${LINK_RULE}`,
    inputSchema: {
      type: "object",
      required: ["list"],
      properties: {
        list: { type: "string", description: 'List name with or without "$" (e.g. "todo" or "$todo").' },
      },
    },
  },
  {
    name: "lists_add",
    description: `Add an existing issue (as "- !#123") or mint a new issue directly into an existing named list ([$name]) in "${store.prefix}". Creates the flat list under the heading if none exists. Never creates new lists. ${LINK_RULE}`,
    inputSchema: {
      type: "object",
      required: ["list"],
      properties: {
        list: { type: "string", description: 'Existing list name (e.g. "todo" or "$todo").' },
        id: { type: "string", description: `Existing issue ID/ref to add as a bullet card (e.g. "1104", "#1104", "${store.prefix}#1104"). Mutually exclusive with title.` },
        title: { type: "string", description: "Title for a newly minted issue definition to insert into the list. Mutually exclusive with id." },
        kind: { type: "string", enum: ["B", "F"], description: "Optional type for a newly minted issue: B (bug) or F (feature)." },
        priority: { type: "string", enum: ["C", "H", "M", "L"], description: "Optional priority for a newly minted issue (C/H/M/L)." },
        checkbox: { type: "boolean", default: true, description: "When minting a new issue, use '- [ ]' checkbox (default true) or '-' bullet." },
        embed: { type: "boolean", default: true, description: "When adding an existing issue ref, render as card '- !#123' (default true) or link '- #123'." },
        position: { type: "integer", minimum: 0, description: "Optional 0-based insertion index (defaults to end of list)." },
      },
    },
  },
  {
    name: "lists_remove",
    description: `Remove an issue (reference or inline definition) from an existing named list ([$name]) in "${store.prefix}".`,
    inputSchema: {
      type: "object",
      required: ["list", "id"],
      properties: {
        list: { type: "string", description: 'Existing list name (e.g. "todo" or "$todo").' },
        id: { type: "string", description: `Issue ID/ref to remove from the list (e.g. "1104" or "${store.prefix}#1104").` },
      },
    },
  },
  {
    name: "lists_reorder",
    description: `Reorder items in an existing named list ([$name]) in "${store.prefix}". Items listed in "order" are placed first in that exact sequence; remaining items keep their relative order after them.`,
    inputSchema: {
      type: "object",
      required: ["list", "order"],
      properties: {
        list: { type: "string", description: 'Existing list name (e.g. "todo" or "$todo").' },
        order: {
          type: "array",
          items: { type: "string" },
          description: 'Ordered list of issue IDs/refs (e.g. ["#1180", "#1104"]).',
        },
      },
    },
  },
];

const INSTRUCTIONS = [
  `This MCP server exposes Obsidian issues strictly for project "${store.prefix}" (vault "${store.vaultName}").`,
  `Issues in markdown use bracket tags with optional flags before #: x (checked), b/f (bug/feature), c/h/m/l (priority), e.g. [bm#123], [fh#123], [xbm#123], [m#123], [#123].`,
  `Named lists are headings tagged with [$name] (e.g. ## Backlog [$todo]) with a flat list of issue definitions and/or card refs (- !#123) directly underneath.`,
  LINK_RULE,
].join(" ");

function send(msg: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function handleToolCall(name: string, args: Record<string, unknown>): unknown {
  switch (name) {
    case "issues_list":
      return store.listIssues({
        status: (args.status as "open" | "done" | "all") ?? "open",
        kind: args.kind as string | undefined,
        priority: args.priority as string | undefined,
        search: args.search as string | undefined,
        file: args.file as string | undefined,
        sort: (args.sort as "id-desc" | "id-asc" | "priority" | "completed-desc" | "file") ?? "id-desc",
        limit: typeof args.limit === "number" ? args.limit : 50,
      });
    case "issues_get":
      return store.getIssue(args.id as string | number);
    case "issues_create":
      return store.createIssue({
        file: String(args.file ?? ""),
        title: String(args.title ?? ""),
        kind: args.kind as string | undefined,
        priority: args.priority as string | undefined,
        section: args.section as string | undefined,
        checkbox: typeof args.checkbox === "boolean" ? args.checkbox : true,
        heading: typeof args.heading === "number" ? args.heading : undefined,
        body: typeof args.body === "string" ? args.body : undefined,
      });
    case "issues_update":
      return store.updateIssue(args.id as string | number, {
        title: typeof args.title === "string" ? args.title : undefined,
        kind: typeof args.kind === "string" ? args.kind : undefined,
        priority: typeof args.priority === "string" ? args.priority : undefined,
        checked: typeof args.checked === "boolean" ? args.checked : undefined,
        body: typeof args.body === "string" ? args.body : undefined,
      });
    case "lists_list":
      return store.listLists();
    case "lists_get":
      return store.getList(String(args.list ?? ""));
    case "lists_add":
      return store.addToList(String(args.list ?? ""), {
        id: args.id as string | number | undefined,
        title: typeof args.title === "string" ? args.title : undefined,
        kind: args.kind as string | undefined,
        priority: args.priority as string | undefined,
        checkbox: typeof args.checkbox === "boolean" ? args.checkbox : true,
        embed: typeof args.embed === "boolean" ? args.embed : true,
        position: typeof args.position === "number" ? args.position : undefined,
      });
    case "lists_remove":
      return store.removeFromList(String(args.list ?? ""), args.id as string | number);
    case "lists_reorder":
      return store.reorderList(
        String(args.list ?? ""),
        Array.isArray(args.order) ? (args.order as Array<string | number>) : []
      );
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
