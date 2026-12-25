export const SUPPORTED_INIT_CLIENTS = [
  "claude-desktop",
  "claude-code",
  "gemini-cli",
  "codex-cli",
  "vscode",
  "cursor",
  "antigravity",
  "dosclaw",
  "windsurf",
  "zed",
  "cline",
  "jetbrains",
  "cherry-studio",
  "opencode",
  "goose",
  "continue",
  "amazon-q",
] as const;

export type InitClient = (typeof SUPPORTED_INIT_CLIENTS)[number];

export type ConnectorFormat = "json" | "toml" | "yaml";

export type ConnectorMergeKind =
  | "mcpServers"
  | "vscode"
  | "dosclaw"
  | "context_servers"
  | "opencode"
  | "none";

export interface ConnectorTemplate {
  readonly client: InitClient;
  readonly label: string;
  readonly configFileName: string;
  readonly defaultPath: string;
  readonly format: ConnectorFormat;
  readonly mergeKind: ConnectorMergeKind;
  readonly content: string;
}

export const CONNECTOR_TEMPLATES: Readonly<Record<InitClient, ConnectorTemplate>> = {
  "claude-desktop": {
    client: "claude-desktop",
    label: "Claude Desktop",
    configFileName: "claude-desktop.json",
    defaultPath: "claude_desktop_config.json",
    format: "json",
    mergeKind: "mcpServers",
    content: `{
  "mcpServers": {
    "dos-law": {
      "type": "http",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer \${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
`,
  },
  "claude-code": {
    client: "claude-code",
    label: "Claude Code",
    configFileName: "claude-code.json",
    defaultPath: ".mcp.json",
    format: "json",
    mergeKind: "mcpServers",
    content: `{
  "mcpServers": {
    "dos-law": {
      "type": "http",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer \${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
`,
  },
  "gemini-cli": {
    client: "gemini-cli",
    label: "Gemini CLI",
    configFileName: "gemini-cli.json",
    defaultPath: "~/.gemini/settings.json",
    format: "json",
    mergeKind: "mcpServers",
    content: `{
  "mcpServers": {
    "dos-law": {
      "httpUrl": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer \${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
`,
  },
  "codex-cli": {
    client: "codex-cli",
    label: "OpenAI Codex CLI",
    configFileName: "codex-cli.toml",
    defaultPath: "~/.codex/config.toml",
    format: "toml",
    mergeKind: "none",
    content: `# OpenAI Codex CLI MCP configuration (~/.codex/config.toml)
# Export DOS_API_KEY="dos_sk_..." in your shell before running Codex.

[mcp_servers.dos_law]
url = "https://api.dos.ai/mcp/law"
bearer_token_env_var = "DOS_API_KEY"
http_headers = { "MCP-Protocol-Version" = "2025-03-26" }
`,
  },
  vscode: {
    client: "vscode",
    label: "VS Code Copilot",
    configFileName: "vscode.json",
    defaultPath: ".vscode/mcp.json",
    format: "json",
    mergeKind: "vscode",
    content: `{
  "inputs": [
    {
      "id": "dos_api_key",
      "type": "promptString",
      "description": "DOS.AI API Key (dos_sk_...) from https://luat.app/api-mcp",
      "password": true
    }
  ],
  "servers": {
    "dos-law": {
      "type": "http",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer \${input:dos_api_key}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
`,
  },
  cursor: {
    client: "cursor",
    label: "Cursor",
    configFileName: "cursor.json",
    defaultPath: ".cursor/mcp.json",
    format: "json",
    mergeKind: "mcpServers",
    content: `{
  "mcpServers": {
    "dos-law": {
      "url": "https://api.dos.ai/mcp/law",
      "transport": "streamable-http",
      "headers": {
        "Authorization": "Bearer \${env:DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
`,
  },
  antigravity: {
    client: "antigravity",
    label: "Antigravity",
    configFileName: "antigravity.json",
    defaultPath: "mcp_config.json",
    format: "json",
    mergeKind: "mcpServers",
    content: `{
  "mcpServers": {
    "dos-law": {
      "serverUrl": "https://api.dos.ai/mcp/law",
      "transport": "streamable-http",
      "headers": {
        "Authorization": "Bearer \${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
`,
  },
  dosclaw: {
    client: "dosclaw",
    label: "OpenClaw / DOSClaw",
    configFileName: "dosclaw.json",
    defaultPath: "openclaw.json",
    format: "json",
    mergeKind: "dosclaw",
    content: `{
  "mcp": {
    "servers": {
      "dos-law": {
        "transport": "streamable-http",
        "url": "https://api.dos.ai/mcp/law",
        "protocolVersion": "2025-03-26",
        "headers": {
          "Authorization": "Bearer \${DOS_API_KEY}"
        }
      }
    }
  }
}
`,
  },
  windsurf: {
    client: "windsurf",
    label: "Windsurf",
    configFileName: "windsurf.json",
    defaultPath: "~/.codeium/windsurf/mcp_config.json",
    format: "json",
    mergeKind: "mcpServers",
    content: `{
  "mcpServers": {
    "dos-law": {
      "serverUrl": "https://api.dos.ai/mcp/law",
      "transport": "streamable-http",
      "headers": {
        "Authorization": "Bearer \${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
`,
  },
  zed: {
    client: "zed",
    label: "Zed",
    configFileName: "zed.json",
    defaultPath: "~/.config/zed/settings.json",
    format: "json",
    mergeKind: "context_servers",
    content: `{
  "context_servers": {
    "dos-law": {
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer \${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
`,
  },
  cline: {
    client: "cline",
    label: "Cline / Roo Code",
    configFileName: "cline.json",
    defaultPath: "cline_mcp_settings.json",
    format: "json",
    mergeKind: "mcpServers",
    content: `{
  "mcpServers": {
    "dos-law": {
      "type": "streamableHttp",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer \${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
`,
  },
  jetbrains: {
    client: "jetbrains",
    label: "JetBrains AI",
    configFileName: "jetbrains.json",
    defaultPath: "~/.jetbrains/mcp/mcp.json",
    format: "json",
    mergeKind: "mcpServers",
    content: `{
  "mcpServers": {
    "dos-law": {
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer \${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
`,
  },
  "cherry-studio": {
    client: "cherry-studio",
    label: "Cherry Studio",
    configFileName: "cherry-studio.json",
    defaultPath: "cherry-studio-mcp.json",
    format: "json",
    mergeKind: "mcpServers",
    content: `{
  "mcpServers": {
    "dos-law": {
      "type": "streamableHttp",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer \${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
`,
  },
  opencode: {
    client: "opencode",
    label: "OpenCode",
    configFileName: "opencode.json",
    defaultPath: "opencode.json",
    format: "json",
    mergeKind: "opencode",
    content: `{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "dos-law": {
      "type": "remote",
      "url": "https://api.dos.ai/mcp/law",
      "enabled": true,
      "oauth": false,
      "headers": {
        "Authorization": "Bearer {env:DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
`,
  },
  goose: {
    client: "goose",
    label: "Goose (Block)",
    configFileName: "goose.yaml",
    defaultPath: "~/.config/goose/config.yaml",
    format: "yaml",
    mergeKind: "none",
    content: `# Block Goose MCP extension configuration (~/.config/goose/config.yaml)
# Export DOS_API_KEY="dos_sk_..." in your shell before running Goose.

extensions:
  dos-law:
    name: "dos-law"
    type: streamable_http
    uri: "https://api.dos.ai/mcp/law"
    enabled: true
    timeout: 300
    headers:
      Authorization: "Bearer \${DOS_API_KEY}"
      MCP-Protocol-Version: "2025-03-26"
`,
  },
  continue: {
    client: "continue",
    label: "Continue.dev",
    configFileName: "continue.yaml",
    defaultPath: ".continue/mcpServers/dos-law.yaml",
    format: "yaml",
    mergeKind: "none",
    content: `# Continue.dev MCP server configuration (.continue/mcpServers/dos-law.yaml)
# Configure DOS_API_KEY in Continue secrets or your environment before starting Agent mode.

name: DOS Law Vietnamese Legal Intelligence
version: 0.0.1
schema: v1
mcpServers:
  - name: dos-law
    type: streamable-http
    url: "https://api.dos.ai/mcp/law"
    requestOptions:
      headers:
        Authorization: "Bearer \${{ secrets.DOS_API_KEY }}"
        MCP-Protocol-Version: "2025-03-26"
`,
  },
  "amazon-q": {
    client: "amazon-q",
    label: "Amazon Q Developer",
    configFileName: "amazon-q.json",
    defaultPath: "~/.aws/amazonq/mcp.json",
    format: "json",
    mergeKind: "mcpServers",
    content: `{
  "mcpServers": {
    "dos-law": {
      "type": "http",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer \${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      },
      "disabled": false,
      "autoApprove": []
    }
  }
}
`,
  },
};

export function isInitClient(value: string): value is InitClient {
  return Object.prototype.hasOwnProperty.call(CONNECTOR_TEMPLATES, value);
}

export function getConnectorTemplate(client: InitClient): ConnectorTemplate {
  return CONNECTOR_TEMPLATES[client];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertPlainObjectProp(
  container: Record<string, unknown>,
  key: string,
  label: string
): Record<string, unknown> {
  const existing = container[key];
  if (existing === undefined) {
    const created: Record<string, unknown> = {};
    container[key] = created;
    return created;
  }
  if (!isPlainObject(existing)) {
    throw new Error(`Existing "${label}" property must be a JSON object.`);
  }
  return existing;
}

/**
 * Merges the `dos-law` server entry (and VS Code secret input prompt when applicable)
 * into an existing JSON client config without clobbering other servers or settings.
 */
export function mergeConnectorJson(client: InitClient, existingRaw: string): string {
  const template = CONNECTOR_TEMPLATES[client];
  if (template.format !== "json" || template.mergeKind === "none") {
    throw new Error(`Client "${client}" (${template.configFileName}) does not support JSON merge.`);
  }

  let parsedExisting: unknown;
  try {
    parsedExisting = JSON.parse(existingRaw);
  } catch (err) {
    throw new Error(
      `Existing file is not valid JSON: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!isPlainObject(parsedExisting)) {
    throw new Error("Existing JSON config root must be a JSON object.");
  }

  const templateObj = JSON.parse(template.content) as Record<string, unknown>;

  if (template.mergeKind === "mcpServers") {
    const templateServers = templateObj["mcpServers"] as Record<string, unknown>;
    const servers = assertPlainObjectProp(parsedExisting, "mcpServers", "mcpServers");
    servers["dos-law"] = templateServers["dos-law"];
  } else if (template.mergeKind === "vscode") {
    const templateInputs = templateObj["inputs"] as Array<Record<string, unknown>>;
    const templateServers = templateObj["servers"] as Record<string, unknown>;
    const dosInput = templateInputs[0];
    if (!dosInput) {
      throw new Error("Internal error: VS Code template missing input definition.");
    }

    const existingInputs = parsedExisting["inputs"];
    if (existingInputs === undefined) {
      parsedExisting["inputs"] = [dosInput];
    } else if (!Array.isArray(existingInputs)) {
      throw new Error('Existing "inputs" property must be a JSON array.');
    } else {
      const existingIdx = existingInputs.findIndex(
        (item) => isPlainObject(item) && item["id"] === "dos_api_key"
      );
      if (existingIdx !== -1) {
        existingInputs[existingIdx] = dosInput;
      } else {
        existingInputs.push(dosInput);
      }
    }

    const servers = assertPlainObjectProp(parsedExisting, "servers", "servers");
    servers["dos-law"] = templateServers["dos-law"];
  } else if (template.mergeKind === "dosclaw") {
    const templateMcp = templateObj["mcp"] as Record<string, unknown>;
    const templateServers = templateMcp["servers"] as Record<string, unknown>;
    const mcpObj = assertPlainObjectProp(parsedExisting, "mcp", "mcp");
    const servers = assertPlainObjectProp(mcpObj, "servers", "mcp.servers");
    servers["dos-law"] = templateServers["dos-law"];
  } else if (template.mergeKind === "context_servers") {
    const templateServers = templateObj["context_servers"] as Record<string, unknown>;
    const servers = assertPlainObjectProp(
      parsedExisting,
      "context_servers",
      "context_servers"
    );
    servers["dos-law"] = templateServers["dos-law"];
  } else if (template.mergeKind === "opencode") {
    const templateMcp = templateObj["mcp"] as Record<string, unknown>;
    const mcpObj = assertPlainObjectProp(parsedExisting, "mcp", "mcp");
    mcpObj["dos-law"] = templateMcp["dos-law"];
  }

  return `${JSON.stringify(parsedExisting, null, 2)}\n`;
}
