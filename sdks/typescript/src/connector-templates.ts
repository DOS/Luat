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
] as const;

export type InitClient = (typeof SUPPORTED_INIT_CLIENTS)[number];

export type ConnectorFormat = "json" | "toml";

export type ConnectorMergeKind =
  | "mcpServers"
  | "vscode"
  | "dosclaw"
  | "context_servers"
  | "none";

export interface ConnectorTemplate {
  readonly client: InitClient;
  readonly configFileName: string;
  readonly format: ConnectorFormat;
  readonly mergeKind: ConnectorMergeKind;
  readonly content: string;
}

export const CONNECTOR_TEMPLATES: Readonly<Record<InitClient, ConnectorTemplate>> = {
  "claude-desktop": {
    client: "claude-desktop",
    configFileName: "claude-desktop.json",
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
    configFileName: "claude-code.json",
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
    configFileName: "gemini-cli.json",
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
    configFileName: "codex-cli.toml",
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
    configFileName: "vscode.json",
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
    configFileName: "cursor.json",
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
    configFileName: "antigravity.json",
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
    configFileName: "dosclaw.json",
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
    configFileName: "windsurf.json",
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
    configFileName: "zed.json",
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
    configFileName: "cline.json",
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
    configFileName: "jetbrains.json",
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
    configFileName: "cherry-studio.json",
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
  }

  return `${JSON.stringify(parsedExisting, null, 2)}\n`;
}
