from __future__ import annotations

import json
from dataclasses import dataclass
from types import MappingProxyType
from typing import Any, Literal, Mapping

ConnectorFormat = Literal["json", "toml"]
ConnectorMergeKind = Literal[
    "mcpServers", "vscode", "dosclaw", "context_servers", "none"
]

SUPPORTED_INIT_CLIENTS: tuple[str, ...] = (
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
)


@dataclass(frozen=True)
class ConnectorTemplate:
    """Embedded MCP client configuration template."""

    client: str
    config_file_name: str
    format: ConnectorFormat
    merge_kind: ConnectorMergeKind
    content: str


_TEMPLATES: dict[str, ConnectorTemplate] = {
    "claude-desktop": ConnectorTemplate(
        client="claude-desktop",
        config_file_name="claude-desktop.json",
        format="json",
        merge_kind="mcpServers",
        content="""{
  "mcpServers": {
    "dos-law": {
      "type": "http",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
""",
    ),
    "claude-code": ConnectorTemplate(
        client="claude-code",
        config_file_name="claude-code.json",
        format="json",
        merge_kind="mcpServers",
        content="""{
  "mcpServers": {
    "dos-law": {
      "type": "http",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
""",
    ),
    "gemini-cli": ConnectorTemplate(
        client="gemini-cli",
        config_file_name="gemini-cli.json",
        format="json",
        merge_kind="mcpServers",
        content="""{
  "mcpServers": {
    "dos-law": {
      "httpUrl": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
""",
    ),
    "codex-cli": ConnectorTemplate(
        client="codex-cli",
        config_file_name="codex-cli.toml",
        format="toml",
        merge_kind="none",
        content="""# OpenAI Codex CLI MCP configuration (~/.codex/config.toml)
# Export DOS_API_KEY="dos_sk_..." in your shell before running Codex.

[mcp_servers.dos_law]
url = "https://api.dos.ai/mcp/law"
bearer_token_env_var = "DOS_API_KEY"
http_headers = { "MCP-Protocol-Version" = "2025-03-26" }
""",
    ),
    "vscode": ConnectorTemplate(
        client="vscode",
        config_file_name="vscode.json",
        format="json",
        merge_kind="vscode",
        content="""{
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
        "Authorization": "Bearer ${input:dos_api_key}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
""",
    ),
    "cursor": ConnectorTemplate(
        client="cursor",
        config_file_name="cursor.json",
        format="json",
        merge_kind="mcpServers",
        content="""{
  "mcpServers": {
    "dos-law": {
      "url": "https://api.dos.ai/mcp/law",
      "transport": "streamable-http",
      "headers": {
        "Authorization": "Bearer ${env:DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
""",
    ),
    "antigravity": ConnectorTemplate(
        client="antigravity",
        config_file_name="antigravity.json",
        format="json",
        merge_kind="mcpServers",
        content="""{
  "mcpServers": {
    "dos-law": {
      "serverUrl": "https://api.dos.ai/mcp/law",
      "transport": "streamable-http",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
""",
    ),
    "dosclaw": ConnectorTemplate(
        client="dosclaw",
        config_file_name="dosclaw.json",
        format="json",
        merge_kind="dosclaw",
        content="""{
  "mcp": {
    "servers": {
      "dos-law": {
        "transport": "streamable-http",
        "url": "https://api.dos.ai/mcp/law",
        "protocolVersion": "2025-03-26",
        "headers": {
          "Authorization": "Bearer ${DOS_API_KEY}"
        }
      }
    }
  }
}
""",
    ),
    "windsurf": ConnectorTemplate(
        client="windsurf",
        config_file_name="windsurf.json",
        format="json",
        merge_kind="mcpServers",
        content="""{
  "mcpServers": {
    "dos-law": {
      "serverUrl": "https://api.dos.ai/mcp/law",
      "transport": "streamable-http",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
""",
    ),
    "zed": ConnectorTemplate(
        client="zed",
        config_file_name="zed.json",
        format="json",
        merge_kind="context_servers",
        content="""{
  "context_servers": {
    "dos-law": {
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
""",
    ),
    "cline": ConnectorTemplate(
        client="cline",
        config_file_name="cline.json",
        format="json",
        merge_kind="mcpServers",
        content="""{
  "mcpServers": {
    "dos-law": {
      "type": "streamableHttp",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
""",
    ),
    "jetbrains": ConnectorTemplate(
        client="jetbrains",
        config_file_name="jetbrains.json",
        format="json",
        merge_kind="mcpServers",
        content="""{
  "mcpServers": {
    "dos-law": {
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
""",
    ),
    "cherry-studio": ConnectorTemplate(
        client="cherry-studio",
        config_file_name="cherry-studio.json",
        format="json",
        merge_kind="mcpServers",
        content="""{
  "mcpServers": {
    "dos-law": {
      "type": "streamableHttp",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
""",
    ),
}

CONNECTOR_TEMPLATES: Mapping[str, ConnectorTemplate] = MappingProxyType(_TEMPLATES)


def is_init_client(value: str) -> bool:
    """Return True if value matches one of the supported init client names."""
    return value in CONNECTOR_TEMPLATES


def get_connector_template(client: str) -> ConnectorTemplate:
    """Return the embedded ConnectorTemplate for a supported client."""
    template = CONNECTOR_TEMPLATES.get(client)
    if template is None:
        supported = ", ".join(SUPPORTED_INIT_CLIENTS)
        raise ValueError(
            f'Unknown client "{client}". Supported clients: {supported}.'
        )
    return template


def _assert_dict_prop(
    container: dict[str, Any], key: str, label: str
) -> dict[str, Any]:
    if key not in container:
        created: dict[str, Any] = {}
        container[key] = created
        return created
    existing = container[key]
    if not isinstance(existing, dict):
        raise ValueError(f'Existing "{label}" property must be a JSON object.')
    return existing


def merge_connector_json(client: str, existing_raw: str) -> str:
    """Merge the `dos-law` entry into an existing JSON client config without clobbering."""
    template = get_connector_template(client)
    if template.format != "json" or template.merge_kind == "none":
        raise ValueError(
            f'Client "{client}" ({template.config_file_name}) does not support JSON merge.'
        )

    try:
        parsed_existing = json.loads(existing_raw)
    except json.JSONDecodeError as exc:
        raise ValueError(f"Existing file is not valid JSON: {exc}") from exc

    if not isinstance(parsed_existing, dict):
        raise ValueError("Existing JSON config root must be a JSON object.")

    template_obj = json.loads(template.content)

    if template.merge_kind == "mcpServers":
        servers = _assert_dict_prop(parsed_existing, "mcpServers", "mcpServers")
        servers["dos-law"] = template_obj["mcpServers"]["dos-law"]
    elif template.merge_kind == "vscode":
        template_inputs = template_obj["inputs"]
        if not isinstance(template_inputs, list) or not template_inputs:
            raise ValueError(
                "Internal error: VS Code template missing input definition."
            )
        dos_input = template_inputs[0]

        if "inputs" not in parsed_existing:
            parsed_existing["inputs"] = [dos_input]
        else:
            existing_inputs = parsed_existing["inputs"]
            if not isinstance(existing_inputs, list):
                raise ValueError('Existing "inputs" property must be a JSON array.')
            existing_idx = next(
                (
                    idx
                    for idx, item in enumerate(existing_inputs)
                    if isinstance(item, dict) and item.get("id") == "dos_api_key"
                ),
                None,
            )
            if existing_idx is not None:
                existing_inputs[existing_idx] = dos_input
            else:
                existing_inputs.append(dos_input)

        servers = _assert_dict_prop(parsed_existing, "servers", "servers")
        servers["dos-law"] = template_obj["servers"]["dos-law"]
    elif template.merge_kind == "dosclaw":
        mcp_obj = _assert_dict_prop(parsed_existing, "mcp", "mcp")
        servers = _assert_dict_prop(mcp_obj, "servers", "mcp.servers")
        servers["dos-law"] = template_obj["mcp"]["servers"]["dos-law"]
    elif template.merge_kind == "context_servers":
        servers = _assert_dict_prop(
            parsed_existing, "context_servers", "context_servers"
        )
        servers["dos-law"] = template_obj["context_servers"]["dos-law"]

    return json.dumps(parsed_existing, indent=2, ensure_ascii=False) + "\n"
