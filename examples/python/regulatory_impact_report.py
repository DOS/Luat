"""Zero-extra-dependency Regulatory Impact Assessment starter using dos-law.

Supports offline `--mock` loopback mode (no API key needed) and live mode (`DOS_API_KEY`).
Demonstrates `#11148` fail-closed `impact_basis` handling and strict separation of
`operative_amending_acts` from consolidated `VBHN` (`consolidated_source_doc_*`) texts.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

from dos_law import (
    REGULATORY_IMPACT_BASES,
    DosLawApiError,
    DosLawClient,
    is_consolidated_legal_doc_ref,
)

DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law"
MOCK_DEMO_API_KEY = "dos_sk_mock_demo"


def build_mock_impact_response(
    target_uri: str = "vn/nd/2020/123-nd-cp/art-10/cl-2",
    date_a: str = "2025-01-01",
    date_b: str = "2026-07-01",
) -> dict[str, Any]:
    return {
        "target_uri": target_uri,
        "date_a": date_a,
        "date_b": date_b,
        "impact_level": "high",
        "impact_basis": "mapped_obligations",
        "added_obligations": [
            {
                "rule_id": "01950000-0000-7000-8000-000000000411",
                "rule_code": "EINVOICE_POS_SYNC_2025",
                "domain": "e-invoices",
                "title": "Hóa đơn điện tử khởi tạo từ máy tính tiền",
                "due_date": "2026-07-20",
                "status": "human_approved",
                "source_version_ids": ["01950000-0000-7000-8000-000000000002"],
                "details_jsonb": {"legal_basis": "70/2025/NĐ-CP"},
            }
        ],
        "modified_obligations": [],
        "removed_obligations": [],
        "affected_rule_codes": ["EINVOICE_POS_SYNC_2025"],
        "action_items": [
            "Cập nhật quy trình phát hành hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu với cơ quan thuế."
        ],
        "transition_notes": [
            "Nghị định 70/2025/NĐ-CP có hiệu lực từ 2025-06-01; rà soát chuyển tiếp cho kỳ tuân thủ 2026."
        ],
        "diff_summary": {
            "node_uri": target_uri,
            "version_a_id": "01950000-0000-7000-8000-000000000001",
            "version_b_id": "01950000-0000-7000-8000-000000000002",
            "changed": True,
            "added_hunks": 1,
            "deleted_hunks": 0,
            "replaced_hunks": 0,
            "amending_doc_number": "70/2025/NĐ-CP",
            "amending_doc_uri": "vn/nd/2025/70-nd-cp",
            "amendment_effective_date": "2025-06-01",
            "operative_amending_acts": [
                {
                    "doc_uri": "vn/nd/2025/70-nd-cp",
                    "doc_number": "70/2025/NĐ-CP",
                    "effective_date": "2025-06-01",
                    "relation_type": "amends",
                    "affected_node_uris": [target_uri],
                }
            ],
            "consolidated_source_doc_number": "01/VBHN-BTC",
            "consolidated_source_doc_uri": "vn/vbhn/2025/01-vbhn-btc",
            "consolidated_source_effective_date": "2025-06-15",
        },
        "source_version_ids": [
            "01950000-0000-7000-8000-000000000001",
            "01950000-0000-7000-8000-000000000002",
        ],
        "human_review_required": True,
        "warnings": [],
    }


def separate_operative_from_consolidated(
    result: dict[str, Any],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    diff_summary = result.get("diff_summary") or {}
    operative_acts: list[dict[str, Any]] = []
    consolidated_refs: list[dict[str, Any]] = []
    seen_consolidated: set[tuple[str, str]] = set()

    def push_consolidated(
        doc_uri: str | None,
        doc_number: str | None,
        effective_date: str | None,
    ) -> None:
        if not doc_uri and not doc_number:
            return
        key = (doc_uri or "", doc_number or "")
        if key in seen_consolidated:
            return
        seen_consolidated.add(key)
        consolidated_refs.append(
            {
                "doc_uri": doc_uri,
                "doc_number": doc_number,
                "effective_date": effective_date,
            }
        )

    for act in diff_summary.get("operative_amending_acts") or []:
        if is_consolidated_legal_doc_ref(act.get("doc_uri"), act.get("doc_number")):
            push_consolidated(
                act.get("doc_uri"),
                act.get("doc_number"),
                act.get("effective_date"),
            )
        else:
            operative_acts.append(act)

    if diff_summary.get("consolidated_source_doc_uri") or diff_summary.get(
        "consolidated_source_doc_number"
    ):
        push_consolidated(
            diff_summary.get("consolidated_source_doc_uri"),
            diff_summary.get("consolidated_source_doc_number"),
            diff_summary.get("consolidated_source_effective_date"),
        )

    return operative_acts, consolidated_refs


def format_regulatory_impact_markdown(result: dict[str, Any]) -> str:
    basis = result.get("impact_basis") or "unknown"
    basis_recognized = basis in REGULATORY_IMPACT_BASES
    diff_summary = result.get("diff_summary") or {}
    operative_acts, consolidated_refs = separate_operative_from_consolidated(result)

    lines: list[str] = [
        "# Vietnamese Regulatory Impact Assessment Report",
        "",
        f"- **Target URI:** `{result['target_uri']}`",
        f"- **Comparison Window:** `{result['date_a']}` -> `{result['date_b']}`",
        f"- **Impact Basis:** `{basis}`{'' if basis_recognized else ' (unrecognized)'}",
        f"- **Impact Level:** `{result['impact_level']}`",
        f"- **Human Review Required:** `{str(bool(result.get('human_review_required'))).lower()}`",
    ]

    if basis == "unmapped_text_change":
        lines.extend(
            [
                "",
                "> **[FAIL-CLOSED] Unmapped Statutory Text Change:** Statutory text changed between `date_a` and `date_b`, but zero `human_approved` compliance obligation rules are mapped to this target yet. Do NOT treat this change as `low` or no-impact — escalate for qualified Vietnamese legal/compliance review.",
            ]
        )
    elif not basis_recognized:
        lines.extend(
            [
                "",
                f"> **[FAIL-CLOSED] Unrecognized or Missing `impact_basis` (`{basis}`):** Do NOT rely on `impact_level` (`{result['impact_level']}`) without verifying statutory diffs (`diff_summary.changed={str(bool(diff_summary.get('changed'))).lower()}`) and escalating for qualified Vietnamese legal/compliance review.",
            ]
        )

    lines.extend(["", "## Operative Amending Acts"])
    if not operative_acts:
        lines.append("- None reported.")
    else:
        for act in operative_acts:
            affected = act.get("affected_node_uris") or []
            affected_suffix = (
                f" | affected: {', '.join(affected)}" if affected else ""
            )
            lines.append(
                f"- **{act.get('doc_number') or act.get('doc_uri')}** "
                f"(`{act.get('doc_uri')}`, relation: `{act.get('relation_type')}`, "
                f"effective: `{act.get('effective_date') or 'unknown'}`){affected_suffix}"
            )

    lines.extend(
        ["", "## Consolidated Reference Text (VBHN — Non-Operative Reference Only)"]
    )
    if not consolidated_refs:
        lines.append("- None.")
    else:
        for ref in consolidated_refs:
            is_vbhn = is_consolidated_legal_doc_ref(
                ref.get("doc_uri"), ref.get("doc_number")
            )
            lines.append(
                f"- **{ref.get('doc_number') or ref.get('doc_uri')}** "
                f"(`{ref.get('doc_uri') or 'n/a'}`, effective: `{ref.get('effective_date') or 'unknown'}`, "
                f"is_consolidated_legal_doc_ref=`{str(is_vbhn).lower()}`) — administrative consolidation reference only; NEVER cite as an operative amending act."
            )

    added = result.get("added_obligations") or []
    modified = result.get("modified_obligations") or []
    removed = result.get("removed_obligations") or []
    lines.extend(
        [
            "",
            "## Compliance Obligation Deltas",
            f"- Added: {len(added)} | Modified: {len(modified)} | Removed: {len(removed)}",
        ]
    )
    for obl in added:
        lines.append(
            f"  - [ADDED] `{obl['rule_code']}` ({obl['domain']}, status: `{obl['status']}`, "
            f"due: `{obl.get('due_date') or 'n/a'}`): {obl['title']}"
        )
    for delta in modified:
        lines.append(
            f"  - [MODIFIED] `{delta['rule_code']}` (changed fields: {', '.join(delta.get('changed_fields') or [])})"
        )
    for obl in removed:
        lines.append(
            f"  - [REMOVED] `{obl['rule_code']}` ({obl['domain']}): {obl['title']}"
        )

    action_items = result.get("action_items") or []
    if action_items:
        lines.extend(["", "## Action Items"])
        for item in action_items:
            lines.append(f"- {item}")

    transition_notes = result.get("transition_notes") or []
    if transition_notes:
        lines.extend(["", "## Transition Notes"])
        for note in transition_notes:
            lines.append(f"- {note}")

    source_version_ids = result.get("source_version_ids") or []
    formatted_ids = ", ".join(f"`{vid}`" for vid in source_version_ids) or "none"
    lines.extend(
        [
            "",
            "## Immutable Provenance",
            f"- `version_a_id`: `{diff_summary.get('version_a_id') or 'null'}`",
            f"- `version_b_id`: `{diff_summary.get('version_b_id') or 'null'}`",
            f"- `source_version_ids`: {formatted_ids}",
            f"- Diff hunks: changed=`{str(bool(diff_summary.get('changed'))).lower()}` "
            f"(+{diff_summary.get('added_hunks', 0)} / -{diff_summary.get('deleted_hunks', 0)} / ~{diff_summary.get('replaced_hunks', 0)})",
        ]
    )

    warnings = result.get("warnings") or []
    if warnings:
        lines.extend(["", "## Warnings"])
        for warning in warnings:
            lines.append(f"- {warning}")

    return "\n".join(lines)


class _MockImpactHandler(BaseHTTPRequestHandler):
    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/v1/law/compliance/impact":
            self.send_response(404)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(
                json.dumps(
                    {
                        "error": {
                            "code": "NOT_FOUND",
                            "message": f"Unhandled mock route: POST {self.path}",
                        }
                    }
                ).encode("utf-8")
            )
            return

        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
        body = json.loads(raw or "{}")
        payload = build_mock_impact_response(
            target_uri=body.get("node_uri")
            or body.get("doc_uri")
            or "vn/nd/2020/123-nd-cp/art-10/cl-2",
            date_a=body.get("date_a") or "2025-01-01",
            date_b=body.get("date_b") or "2026-07-01",
        )
        encoded = json.dumps(payload).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return


def _start_mock_server() -> tuple[HTTPServer, str]:
    server = HTTPServer(("127.0.0.1", 0), _MockImpactHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{port}/v1/law"


def run_regulatory_impact_report(
    *,
    mock: bool = False,
    output_json: bool = False,
    node_uri: str | None = None,
    date_a: str | None = None,
    date_b: str | None = None,
) -> dict[str, Any]:
    target_uri = (
        node_uri
        or os.environ.get("DOS_NODE_URI")
        or "vn/nd/2020/123-nd-cp/art-10/cl-2"
    )
    resolved_date_a = date_a or os.environ.get("DOS_DATE_A") or "2025-01-01"
    resolved_date_b = date_b or os.environ.get("DOS_DATE_B") or "2026-07-01"

    server: HTTPServer | None = None
    try:
        if mock:
            server, base_url = _start_mock_server()
            api_key = MOCK_DEMO_API_KEY
        else:
            env_key = os.environ.get("DOS_API_KEY")
            if not env_key:
                raise RuntimeError(
                    "Set DOS_API_KEY (dos_sk_...) for live mode, or pass --mock for offline loopback mode."
                )
            api_key = env_key
            base_url = os.environ.get("DOS_LAW_BASE_URL", DEFAULT_DOS_LAW_BASE_URL)

        client = DosLawClient(api_key=api_key, base_url=base_url)
        result = client.assess_regulatory_impact(
            node_uri=target_uri,
            date_a=resolved_date_a,
            date_b=resolved_date_b,
            entity_profile={"entity_type": "sme", "tax_method": "deduction"},
            domains=["tax", "e-invoices"],
        )

        if output_json:
            operative_acts, consolidated_refs = separate_operative_from_consolidated(
                result
            )
            print(
                json.dumps(
                    {
                        "mode": "mock" if mock else "live",
                        "target_uri": result["target_uri"],
                        "date_a": result["date_a"],
                        "date_b": result["date_b"],
                        "impact_basis": result.get("impact_basis"),
                        "impact_level": result["impact_level"],
                        "human_review_required": result["human_review_required"],
                        "operative_amending_acts": operative_acts,
                        "consolidated_references": consolidated_refs,
                        "added_obligations_count": len(
                            result.get("added_obligations") or []
                        ),
                        "modified_obligations_count": len(
                            result.get("modified_obligations") or []
                        ),
                        "removed_obligations_count": len(
                            result.get("removed_obligations") or []
                        ),
                        "source_version_ids": result.get("source_version_ids") or [],
                    },
                    indent=2,
                    ensure_ascii=False,
                )
            )
        else:
            print(format_regulatory_impact_markdown(result))

        return result
    finally:
        if server is not None:
            server.shutdown()
            server.server_close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="DOS Legal Regulatory Impact Assessment starter"
    )
    parser.add_argument(
        "--mock",
        action="store_true",
        help="Run against a self-contained offline loopback server (no API key required)",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        dest="output_json",
        help="Emit structured JSON summary instead of Markdown",
    )
    args = parser.parse_args(argv)
    use_mock = args.mock or os.environ.get("DOS_MOCK") == "1"

    try:
        run_regulatory_impact_report(mock=use_mock, output_json=args.output_json)
        return 0
    except DosLawApiError as err:
        print(
            f"DOS Legal API error [{err.status} {err.code}] "
            f"(request_id={err.request_id or 'n/a'}): {err}",
            file=sys.stderr,
        )
        return 1
    except Exception as err:  # noqa: BLE001
        print(str(err), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
