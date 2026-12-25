from __future__ import annotations

import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from dos_law.cli import run_cli
from dos_law.connector_templates import (
    CONNECTOR_TEMPLATES,
    SUPPORTED_INIT_CLIENTS,
    get_connector_template,
    is_init_client,
    merge_connector_json,
)


def _find_repo_root(start: Path) -> Path:
    current = start.resolve()
    for _ in range(8):
        if (current / "mcp" / "configs" / "claude-code.json").is_file():
            return current
        parent = current.parent
        if parent == current:
            break
        current = parent
    raise RuntimeError(f"Could not locate repository root from {start}")


def _run_init_captured(
    argv: list[str], *, env: dict[str, str] | None = None
) -> tuple[int, str, str]:
    out = io.StringIO()
    err = io.StringIO()
    code = run_cli(
        argv,
        env={} if env is None else env,
        stdout=out,
        stderr=err,
    )
    return code, out.getvalue(), err.getvalue()


class ConnectorTemplatesTests(unittest.TestCase):
    def test_embedded_templates_match_mcp_configs_byte_for_byte(self) -> None:
        repo_root = _find_repo_root(Path(__file__).resolve())
        configs_dir = repo_root / "mcp" / "configs"
        disk_files = sorted(p.name for p in configs_dir.iterdir() if p.is_file())
        expected_files = sorted(
            CONNECTOR_TEMPLATES[client].config_file_name
            for client in SUPPORTED_INIT_CLIENTS
        )
        self.assertEqual(disk_files, expected_files)
        self.assertEqual(len(SUPPORTED_INIT_CLIENTS), 17)

        code_help, out_help, err_help = _run_init_captured(["--help"])
        self.assertEqual(code_help, 0, err_help)
        self.assertIn("init", out_help)

        for client in SUPPORTED_INIT_CLIENTS:
            self.assertTrue(is_init_client(client))
            self.assertIn(client, out_help, f"--help must list {client}")

            template = get_connector_template(client)
            disk_bytes = (configs_dir / template.config_file_name).read_bytes()
            self.assertEqual(
                template.content.encode("utf-8"),
                disk_bytes,
                f"Embedded template for {client} diverged from mcp/configs/{template.config_file_name}",
            )
            self.assertIsNone(
                re.search(r"dos_sk_[A-Za-z0-9]{10,}", template.content),
                f"Template for {client} must never embed a real API key",
            )

            code, out, err = _run_init_captured(["init", client])
            self.assertEqual(code, 0, err)
            self.assertEqual(err, "")
            self.assertEqual(out.encode("utf-8"), disk_bytes)

    def test_init_validation_overwrite_protection_and_json_merging(self) -> None:
        self.assertFalse(is_init_client("nonexistent-client"))
        with self.assertRaises(ValueError):
            get_connector_template("nonexistent-client")
        with self.assertRaises(ValueError):
            merge_connector_json("codex-cli", "{}")
        with self.assertRaises(ValueError):
            merge_connector_json("goose", "{}")
        with self.assertRaises(ValueError):
            merge_connector_json("continue", "{}")

        code_missing, out_missing, err_missing = _run_init_captured(["init"])
        self.assertEqual(code_missing, 1)
        self.assertEqual(out_missing, "")
        self.assertIn("requires a <client>", err_missing)

        code_unknown, _, err_unknown = _run_init_captured(["init", "unknown-tool"])
        self.assertEqual(code_unknown, 1)
        self.assertIn("unknown client", err_unknown)

        code_empty_write, _, err_empty_write = _run_init_captured(
            ["init", "claude-code", "--write", "   "]
        )
        self.assertEqual(code_empty_write, 1)
        self.assertIn("--write requires", err_empty_write)

        code_missing_val, _, _ = _run_init_captured(
            ["init", "claude-code", "--write"]
        )
        self.assertNotEqual(code_missing_val, 0)

        code_extra, _, _ = _run_init_captured(
            ["init", "claude-code", "extra.json"]
        )
        self.assertNotEqual(code_extra, 0)

        code_bogus, _, _ = _run_init_captured(
            ["init", "claude-code", "--bogus"]
        )
        self.assertNotEqual(code_bogus, 0)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)

            # 0. Target is a directory -> fails cleanly
            dir_target = tmp_dir / "existing-dir"
            dir_target.mkdir()
            code_dir, _, err_dir = _run_init_captured(
                ["init", "claude-code", "--write", str(dir_target), "--force"]
            )
            self.assertEqual(code_dir, 1)
            self.assertIn("directory", err_dir)

            # 1. Creates nested new file cleanly with exact template bytes
            created_path = tmp_dir / "nested" / ".mcp.json"
            code_created, out_created, err_created = _run_init_captured(
                ["init", "claude-code", "--write", str(created_path)]
            )
            self.assertEqual(code_created, 0, err_created)
            self.assertEqual(json.loads(out_created)["action"], "created")
            self.assertEqual(
                created_path.read_text("utf-8"),
                CONNECTOR_TEMPLATES["claude-code"].content,
            )

            # 2. Refuses to overwrite existing JSON file without --force
            custom_json = json.dumps(
                {"mcpServers": {"existing": {"url": "https://example.com"}}}
            )
            refuse_json_path = tmp_dir / "refuse.json"
            refuse_json_path.write_text(custom_json, encoding="utf-8")
            code_refuse, _, err_refuse = _run_init_captured(
                ["init", "cursor", "--write", str(refuse_json_path)]
            )
            self.assertEqual(code_refuse, 1)
            self.assertIn("--force", err_refuse)
            self.assertEqual(refuse_json_path.read_text("utf-8"), custom_json)

            # 3. Merges mcpServers JSON clients without clobbering existing servers or settings
            gemini_path = tmp_dir / "gemini-settings.json"
            gemini_path.write_text(
                json.dumps(
                    {
                        "theme": "Default",
                        "mcpServers": {
                            "github": {"command": "npx", "args": ["-y", "example"]}
                        },
                    },
                    indent=2,
                ),
                encoding="utf-8",
            )
            code_gem, out_gem, err_gem = _run_init_captured(
                ["init", "gemini-cli", "--write", str(gemini_path), "--force"]
            )
            self.assertEqual(code_gem, 0, err_gem)
            self.assertEqual(json.loads(out_gem)["action"], "merged")
            merged_gem = json.loads(gemini_path.read_text("utf-8"))
            self.assertEqual(merged_gem["theme"], "Default")
            self.assertEqual(
                merged_gem["mcpServers"]["github"],
                {"command": "npx", "args": ["-y", "example"]},
            )
            self.assertEqual(
                merged_gem["mcpServers"]["dos-law"]["httpUrl"],
                "https://api.dos.ai/mcp/law",
            )

            # 4. Merges VS Code servers + inputs without clobbering or duplicating dos_api_key
            vscode_path = tmp_dir / "vscode-mcp.json"
            vscode_path.write_text(
                json.dumps(
                    {
                        "inputs": [
                            {
                                "id": "other_secret",
                                "type": "promptString",
                                "password": True,
                            }
                        ],
                        "servers": {"playwright": {"command": "npx"}},
                    },
                    indent=2,
                ),
                encoding="utf-8",
            )
            for _ in range(2):
                code_vs, out_vs, err_vs = _run_init_captured(
                    ["init", "vscode", "--write", str(vscode_path), "--force"]
                )
                self.assertEqual(code_vs, 0, err_vs)
                self.assertEqual(json.loads(out_vs)["action"], "merged")

            merged_vs = json.loads(vscode_path.read_text("utf-8"))
            self.assertEqual(
                [item["id"] for item in merged_vs["inputs"]],
                ["other_secret", "dos_api_key"],
            )
            self.assertEqual(merged_vs["servers"]["playwright"], {"command": "npx"})
            self.assertEqual(
                merged_vs["servers"]["dos-law"]["url"], "https://api.dos.ai/mcp/law"
            )

            # 5. Merges DOSClaw nested mcp.servers without clobbering sibling fields or servers
            dosclaw_path = tmp_dir / "dosclaw.json"
            dosclaw_path.write_text(
                json.dumps(
                    {
                        "agent": {"model": "default"},
                        "mcp": {
                            "enabled": True,
                            "servers": {
                                "internal": {"url": "https://internal.example/mcp"}
                            },
                        },
                    },
                    indent=2,
                ),
                encoding="utf-8",
            )
            code_dc, out_dc, err_dc = _run_init_captured(
                ["init", "dosclaw", "--write", str(dosclaw_path), "--force"]
            )
            self.assertEqual(code_dc, 0, err_dc)
            self.assertEqual(json.loads(out_dc)["action"], "merged")
            merged_dc = json.loads(dosclaw_path.read_text("utf-8"))
            self.assertEqual(merged_dc["agent"]["model"], "default")
            self.assertTrue(merged_dc["mcp"]["enabled"])
            self.assertEqual(
                merged_dc["mcp"]["servers"]["internal"],
                {"url": "https://internal.example/mcp"},
            )
            self.assertEqual(
                merged_dc["mcp"]["servers"]["dos-law"]["url"],
                "https://api.dos.ai/mcp/law",
            )

            # 5b. Merges Zed nested context_servers without clobbering sibling settings or servers
            zed_path = tmp_dir / "zed-settings.json"
            zed_path.write_text(
                json.dumps(
                    {
                        "theme": "One Dark",
                        "context_servers": {
                            "postgres": {"command": {"path": "postgres-mcp", "args": []}}
                        },
                    },
                    indent=2,
                ),
                encoding="utf-8",
            )
            code_zed, out_zed, err_zed = _run_init_captured(
                ["init", "zed", "--write", str(zed_path), "--force"]
            )
            self.assertEqual(code_zed, 0, err_zed)
            self.assertEqual(json.loads(out_zed)["action"], "merged")
            merged_zed = json.loads(zed_path.read_text("utf-8"))
            self.assertEqual(merged_zed["theme"], "One Dark")
            self.assertEqual(
                merged_zed["context_servers"]["postgres"],
                {"command": {"path": "postgres-mcp", "args": []}},
            )
            self.assertEqual(
                merged_zed["context_servers"]["dos-law"]["url"],
                "https://api.dos.ai/mcp/law",
            )

            # 5c. Merges Windsurf, Cline, JetBrains, Cherry Studio, and Amazon Q mcpServers templates cleanly
            new_mcp_clients = (
                ("windsurf", "serverUrl", None),
                ("cline", "url", "streamableHttp"),
                ("jetbrains", "url", None),
                ("cherry-studio", "url", "streamableHttp"),
                ("amazon-q", "url", "http"),
            )
            for client, url_key, expected_type in new_mcp_clients:
                cfg_path = tmp_dir / f"{client}.json"
                cfg_path.write_text(
                    json.dumps(
                        {"mcpServers": {"existing": {"url": "https://other.example/mcp"}}}
                    ),
                    encoding="utf-8",
                )
                code_new, out_new, err_new = _run_init_captured(
                    ["init", client, "--write", str(cfg_path), "--force"]
                )
                self.assertEqual(code_new, 0, err_new)
                self.assertEqual(json.loads(out_new)["action"], "merged")
                merged_new = json.loads(cfg_path.read_text("utf-8"))
                self.assertEqual(
                    merged_new["mcpServers"]["existing"],
                    {"url": "https://other.example/mcp"},
                )
                self.assertEqual(
                    merged_new["mcpServers"]["dos-law"][url_key],
                    "https://api.dos.ai/mcp/law",
                )
                self.assertEqual(
                    merged_new["mcpServers"]["dos-law"].get("type"), expected_type
                )

            # 5d. Merges OpenCode top-level mcp map without clobbering sibling servers or settings
            opencode_path = tmp_dir / "opencode.json"
            opencode_path.write_text(
                json.dumps(
                    {
                        "$schema": "https://opencode.ai/config.json",
                        "model": "anthropic/claude-sonnet-4-5",
                        "mcp": {
                            "context7": {
                                "type": "remote",
                                "url": "https://mcp.context7.com/mcp",
                                "enabled": True,
                            }
                        },
                    },
                    indent=2,
                ),
                encoding="utf-8",
            )
            code_oc, out_oc, err_oc = _run_init_captured(
                ["init", "opencode", "--write", str(opencode_path), "--force"]
            )
            self.assertEqual(code_oc, 0, err_oc)
            self.assertEqual(json.loads(out_oc)["action"], "merged")
            merged_oc = json.loads(opencode_path.read_text("utf-8"))
            self.assertEqual(merged_oc["model"], "anthropic/claude-sonnet-4-5")
            self.assertEqual(
                merged_oc["mcp"]["context7"],
                {
                    "type": "remote",
                    "url": "https://mcp.context7.com/mcp",
                    "enabled": True,
                },
            )
            self.assertEqual(merged_oc["mcp"]["dos-law"]["type"], "remote")
            self.assertEqual(
                merged_oc["mcp"]["dos-law"]["url"], "https://api.dos.ai/mcp/law"
            )
            self.assertIs(merged_oc["mcp"]["dos-law"]["oauth"], False)

            # 6. TOML (codex-cli) refuses existing file without --force, overwrites with --force
            toml_path = tmp_dir / "config.toml"
            original_toml = '# custom codex config\nmodel = "o3"\n'
            toml_path.write_text(original_toml, encoding="utf-8")
            code_toml_refuse, _, err_toml_refuse = _run_init_captured(
                ["init", "codex-cli", "--write", str(toml_path)]
            )
            self.assertEqual(code_toml_refuse, 1)
            self.assertIn("TOML config cannot be merged", err_toml_refuse)
            self.assertEqual(toml_path.read_text("utf-8"), original_toml)

            code_toml_force, out_toml_force, err_toml_force = _run_init_captured(
                ["init", "--force", "codex-cli", "--write", str(toml_path)]
            )
            self.assertEqual(code_toml_force, 0, err_toml_force)
            self.assertEqual(json.loads(out_toml_force)["action"], "overwritten")
            self.assertEqual(
                toml_path.read_text("utf-8"),
                CONNECTOR_TEMPLATES["codex-cli"].content,
            )

            # 6b. YAML (goose, continue) refuses existing file without --force, overwrites with --force
            for yaml_client in ("goose", "continue"):
                yaml_path = tmp_dir / f"{yaml_client}.yaml"
                original_yaml = f"# custom {yaml_client} config\nfoo: bar\n"
                yaml_path.write_text(original_yaml, encoding="utf-8")

                code_y_ref, _, err_y_ref = _run_init_captured(
                    ["init", yaml_client, "--write", str(yaml_path)]
                )
                self.assertEqual(code_y_ref, 1)
                self.assertIn("YAML config cannot be merged", err_y_ref)
                self.assertEqual(yaml_path.read_text("utf-8"), original_yaml)

                code_y_dry, out_y_dry, err_y_dry = _run_init_captured(
                    [
                        "init",
                        yaml_client,
                        "--write",
                        str(yaml_path),
                        "--force",
                        "--dry-run",
                    ]
                )
                self.assertEqual(code_y_dry, 0, err_y_dry)
                y_dry_json = json.loads(out_y_dry)
                self.assertIs(y_dry_json["dry_run"], True)
                self.assertEqual(y_dry_json["action"], "would_overwrite")
                self.assertEqual(y_dry_json["format"], "yaml")
                self.assertEqual(
                    y_dry_json["content"], CONNECTOR_TEMPLATES[yaml_client].content
                )
                self.assertEqual(yaml_path.read_text("utf-8"), original_yaml)

                code_y_force, out_y_force, err_y_force = _run_init_captured(
                    ["init", yaml_client, "--write", str(yaml_path), "--force"]
                )
                self.assertEqual(code_y_force, 0, err_y_force)
                self.assertEqual(json.loads(out_y_force)["action"], "overwritten")
                self.assertEqual(
                    yaml_path.read_text("utf-8"),
                    CONNECTOR_TEMPLATES[yaml_client].content,
                )

            # 6c. --list, --format, and --dry-run parity
            code_lt, out_lt, err_lt = _run_init_captured(["init", "--list"])
            self.assertEqual(code_lt, 0, err_lt)
            list_lines = [line for line in out_lt.splitlines() if line.strip()]
            self.assertEqual(len(list_lines), 17)
            for client in SUPPORTED_INIT_CLIENTS:
                self.assertTrue(
                    any(line.startswith(f"{client} (") for line in list_lines)
                )

            code_lj, out_lj, err_lj = _run_init_captured(
                ["init", "--list", "--format", "json"]
            )
            self.assertEqual(code_lj, 0, err_lj)
            lj_data = json.loads(out_lj)
            self.assertIs(lj_data["ok"], True)
            self.assertEqual(lj_data["count"], 17)
            self.assertEqual(
                [item["client"] for item in lj_data["clients"]],
                list(SUPPORTED_INIT_CLIENTS),
            )

            code_bad_list, _, _ = _run_init_captured(["init", "--list", "opencode"])
            self.assertEqual(code_bad_list, 1)

            code_fj, out_fj, err_fj = _run_init_captured(
                ["init", "goose", "--format", "json"]
            )
            self.assertEqual(code_fj, 0, err_fj)
            fj_data = json.loads(out_fj)
            self.assertIs(fj_data["ok"], True)
            self.assertEqual(fj_data["client"], "goose")
            self.assertEqual(fj_data["format"], "yaml")
            self.assertIs(fj_data["supports_merge"], False)
            self.assertEqual(fj_data["content"], CONNECTOR_TEMPLATES["goose"].content)

            code_fy, out_fy, err_fy = _run_init_captured(
                ["init", "goose", "--format", "yaml"]
            )
            self.assertEqual(code_fy, 0, err_fy)
            self.assertEqual(out_fy, CONNECTOR_TEMPLATES["goose"].content)

            code_fm, _, _ = _run_init_captured(
                ["init", "opencode", "--format", "yaml"]
            )
            self.assertEqual(code_fm, 1)

            code_dp, out_dp, err_dp = _run_init_captured(
                ["init", "amazon-q", "--dry-run"]
            )
            self.assertEqual(code_dp, 0, err_dp)
            dp_data = json.loads(out_dp)
            self.assertIs(dp_data["dry_run"], True)
            self.assertEqual(dp_data["action"], "preview")
            self.assertEqual(dp_data["path"], "~/.aws/amazonq/mcp.json")

            dry_create_path = tmp_dir / "never-created" / "opencode.json"
            code_dc2, out_dc2, err_dc2 = _run_init_captured(
                ["init", "opencode", "--write", str(dry_create_path), "--dry-run"]
            )
            self.assertEqual(code_dc2, 0, err_dc2)
            self.assertEqual(json.loads(out_dc2)["action"], "would_create")
            self.assertFalse(dry_create_path.exists())

            before_dry_merge = opencode_path.read_text("utf-8")
            code_dm, out_dm, err_dm = _run_init_captured(
                [
                    "init",
                    "opencode",
                    "--write",
                    str(opencode_path),
                    "--force",
                    "--dry-run",
                ]
            )
            self.assertEqual(code_dm, 0, err_dm)
            self.assertEqual(json.loads(out_dm)["action"], "would_merge")
            self.assertEqual(opencode_path.read_text("utf-8"), before_dry_merge)

            # 6d. Placeholder-safe secret redaction on --dry-run merge & short env values
            fake_bearer = "_".join(("ghp", "testToken987654321"))
            fake_dos_key = "_".join(("dos", "sk", "testFixture1234567890"))
            fake_wh_secret = "_".join(("whsec", "testFixture987654"))
            secret_cfg_path = tmp_dir / "secret-sibling.json"
            secret_cfg_path.write_text(
                json.dumps(
                    {
                        "mcpServers": {
                            "sibling": {
                                "url": "https://sibling.example/mcp",
                                "headers": {
                                    "Authorization": f"Bearer {fake_bearer}",
                                    "X-Backup-Key": fake_dos_key,
                                    "X-Webhook": fake_wh_secret,
                                },
                            }
                        }
                    },
                    indent=2,
                ),
                encoding="utf-8",
            )
            code_red, out_red, err_red = _run_init_captured(
                [
                    "init",
                    "amazon-q",
                    "--write",
                    str(secret_cfg_path),
                    "--force",
                    "--dry-run",
                ],
                env={
                    "DOS_API_KEY": "customEnvSecretValue99",
                    "DOS_LEGAL_WEBHOOK_SECRET": "true",
                },
            )
            self.assertEqual(code_red, 0, err_red)
            self.assertNotIn(fake_bearer, out_red)
            self.assertNotIn(fake_dos_key, out_red)
            self.assertNotIn(fake_wh_secret, out_red)
            red_parsed = json.loads(out_red)
            self.assertIs(red_parsed["ok"], True)
            self.assertIn("Bearer ${DOS_API_KEY}", red_parsed["content"])
            self.assertIn("Bearer [REDACTED]", red_parsed["content"])
            self.assertIn("dos_sk_[REDACTED]", red_parsed["content"])
            self.assertIn("whsec_[REDACTED]", red_parsed["content"])

            # 7. Malformed or incompatible existing JSON fails cleanly without clobbering
            bad_cases = [
                ("bad.json", "{ invalid json", "cursor"),
                ("bad-root.json", "[1, 2, 3]", "cursor"),
                ("bad-shape.json", '{"mcpServers": "not-an-object"}', "cursor"),
                ("bad-vscode-inputs.json", '{"inputs": null, "servers": {}}', "vscode"),
                ("bad-dosclaw-mcp.json", '{"mcp": []}', "dosclaw"),
                ("bad-zed-context-servers.json", '{"context_servers": []}', "zed"),
                ("bad-opencode-mcp.json", '{"mcp": []}', "opencode"),
            ]
            for filename, content, client in bad_cases:
                bad_path = tmp_dir / filename
                bad_path.write_text(content, encoding="utf-8")
                code_bad, _, err_bad = _run_init_captured(
                    ["init", client, "--write", str(bad_path), "--force"]
                )
                self.assertEqual(code_bad, 1, filename)
                self.assertIn("init failed", err_bad)
                self.assertEqual(bad_path.read_text("utf-8"), content)

    def test_subprocess_e2e_works_outside_repo_root(self) -> None:
        sdk_src = Path(__file__).resolve().parents[1] / "src"
        env = {**os.environ, "PYTHONPATH": str(sdk_src)}

        with tempfile.TemporaryDirectory() as isolated_cwd:
            target = Path(isolated_cwd) / "out" / "antigravity.json"
            proc_print = subprocess.run(
                [sys.executable, "-m", "dos_law", "init", "antigravity"],
                cwd=isolated_cwd,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc_print.returncode, 0, proc_print.stderr)
            self.assertEqual(
                proc_print.stdout, CONNECTOR_TEMPLATES["antigravity"].content
            )

            proc_write = subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "dos_law",
                    "init",
                    "antigravity",
                    "--write",
                    str(target),
                ],
                cwd=isolated_cwd,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc_write.returncode, 0, proc_write.stderr)
            self.assertEqual(json.loads(proc_write.stdout)["action"], "created")
            self.assertEqual(
                target.read_text("utf-8"),
                CONNECTOR_TEMPLATES["antigravity"].content,
            )


if __name__ == "__main__":
    unittest.main()
