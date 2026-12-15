"""Zero-dependency Anthropic Messages API agent loop using dos-law."""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from typing import Any

from dos_law import DosLawClient, execute_law_tool, to_anthropic_tools

DEFAULT_MODEL = "claude-sonnet-5-5"
DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com"
DEFAULT_ANTHROPIC_VERSION = "2023-06-01"
DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law"
DEFAULT_MAX_ROUNDS = 6
DEFAULT_MAX_TOKENS = 2048

SYSTEM_PROMPT = "\n".join(
    [
        "Bạn là trợ lý tra cứu pháp luật Việt Nam (Knowledge Mode) kết nối với nền tảng DOS/Luat (api.dos.ai/v1/law).",
        "QUY TẮC CHỐNG BỊA ĐẶT TRÍCH DẪN:",
        "1. Không bao giờ tự suy diễn số hiệu văn bản, Điều/Khoản/Điểm hoặc ngày hiệu lực từ trí nhớ; luôn gọi công cụ search_laws, get_article, check_effectiveness trước khi trả lời.",
        "2. Luôn xác định mốc thời gian áp dụng (as_of_date định dạng YYYY-MM-DD) và gọi verify_citation trước khi khẳng định trích dẫn cuối cùng.",
        "3. Mọi trích dẫn phải nêu rõ doc_number, node_uri, version_id, effectiveness_at_date và official_url.",
        '4. Nếu confidence là "insufficient_evidence" hoặc thiếu căn cứ xác thực, phải từ chối rõ ràng và không suy đoán.',
    ]
)

DEFAULT_PROMPT = (
    "Ngày 31/12/2025, hóa đơn điện tử khởi tạo từ máy tính tiền theo Nghị định 123/2020/NĐ-CP "
    "có quy định gì và còn hiệu lực không? Trích dẫn rõ số hiệu văn bản, node_uri, version_id và official_url."
)


def _post_json(
    url: str,
    headers: dict[str, str],
    payload: dict[str, Any],
    *,
    timeout: float,
) -> dict[str, Any]:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(
            f"Anthropic Messages HTTP {exc.code}: {err_body[:500]}"
        ) from exc
    return json.loads(raw)


def _parse_positive_int(raw: str | None, fallback: int) -> int:
    if not raw:
        return fallback
    try:
        value = int(raw)
    except ValueError as exc:
        raise ValueError(f"DOS_MAX_ROUNDS must be a positive integer, got: {raw}") from exc
    if value < 1:
        raise ValueError(f"DOS_MAX_ROUNDS must be a positive integer, got: {raw}")
    return value


def run_claude_law_agent(
    *,
    dos_api_key: str,
    anthropic_api_key: str,
    model: str = DEFAULT_MODEL,
    prompt: str = DEFAULT_PROMPT,
    system_prompt: str = SYSTEM_PROMPT,
    max_rounds: int = DEFAULT_MAX_ROUNDS,
    max_tokens: int = DEFAULT_MAX_TOKENS,
    include_paid: bool = False,
    dos_law_base_url: str = DEFAULT_DOS_LAW_BASE_URL,
    anthropic_base_url: str = DEFAULT_ANTHROPIC_BASE_URL,
    anthropic_version: str = DEFAULT_ANTHROPIC_VERSION,
    timeout: float = 60.0,
) -> dict[str, Any]:
    """Run a stdlib urllib Anthropic Messages API tool loop backed by dos-law."""
    law_client = DosLawClient(api_key=dos_api_key, base_url=dos_law_base_url)
    tools = to_anthropic_tools(include_paid=include_paid)
    endpoint = f"{anthropic_base_url.rstrip('/')}/v1/messages"

    messages: list[dict[str, Any]] = [{"role": "user", "content": prompt}]
    executed_tools: list[str] = []

    for round_idx in range(1, max_rounds + 1):
        payload = _post_json(
            endpoint,
            {
                "x-api-key": anthropic_api_key,
                "anthropic-version": anthropic_version,
                "Content-Type": "application/json",
            },
            {
                "model": model,
                "max_tokens": max_tokens,
                "system": system_prompt,
                "tools": tools,
                "messages": messages,
            },
            timeout=timeout,
        )
        blocks = payload.get("content")
        if not isinstance(blocks, list):
            blocks = []
        tool_uses = [
            b for b in blocks if isinstance(b, dict) and b.get("type") == "tool_use"
        ]

        if not tool_uses:
            answer = "\n".join(
                b["text"]
                for b in blocks
                if isinstance(b, dict)
                and b.get("type") == "text"
                and isinstance(b.get("text"), str)
            ).strip()
            return {
                "answer": answer,
                "rounds": round_idx,
                "tool_calls": executed_tools,
            }

        messages.append({"role": "assistant", "content": blocks})

        tool_results: list[dict[str, Any]] = []
        for tool_use in tool_uses:
            tool_id = str(tool_use.get("id") or "")
            tool_name = str(tool_use.get("name") or "")
            try:
                tool_input = tool_use.get("input")
                if tool_input is None:
                    tool_input = {}
                if not isinstance(tool_input, dict):
                    raise ValueError("Anthropic tool_use input must be an object")
                executed_tools.append(tool_name)
                result = execute_law_tool(
                    law_client,
                    tool_name,
                    tool_input,
                    include_paid=include_paid,
                )
                tool_results.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": tool_id,
                        "content": json.dumps(result, ensure_ascii=False),
                    }
                )
            except Exception as exc:
                tool_results.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": tool_id,
                        "is_error": True,
                        "content": json.dumps({"error": str(exc)}, ensure_ascii=False),
                    }
                )

        messages.append({"role": "user", "content": tool_results})

    raise RuntimeError(
        f"Exceeded max tool-call rounds ({max_rounds}) without a final assistant answer."
    )


def main() -> int:
    dos_api_key = os.environ.get("DOS_API_KEY", "").strip()
    anthropic_api_key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    missing: list[str] = []
    if not dos_api_key:
        missing.append("DOS_API_KEY")
    if not anthropic_api_key:
        missing.append("ANTHROPIC_API_KEY")

    if missing:
        print(
            f"Missing required environment variable(s): {', '.join(missing)}.\n"
            "Set them before running this example:\n"
            '  DOS_API_KEY="dos_sk_..." ANTHROPIC_API_KEY="sk-ant-..." '
            "PYTHONPATH=sdks/python/src python3 examples/python/agent_claude.py",
            file=sys.stderr,
        )
        return 1

    try:
        max_rounds = _parse_positive_int(
            os.environ.get("DOS_MAX_ROUNDS"), DEFAULT_MAX_ROUNDS
        )
        result = run_claude_law_agent(
            dos_api_key=dos_api_key,
            anthropic_api_key=anthropic_api_key,
            model=os.environ.get("ANTHROPIC_MODEL", "").strip() or DEFAULT_MODEL,
            prompt=os.environ.get("DOS_AGENT_PROMPT", "").strip() or DEFAULT_PROMPT,
            max_rounds=max_rounds,
            dos_law_base_url=os.environ.get(
                "DOS_LAW_BASE_URL", DEFAULT_DOS_LAW_BASE_URL
            ),
            anthropic_base_url=os.environ.get(
                "ANTHROPIC_BASE_URL", DEFAULT_ANTHROPIC_BASE_URL
            ),
            anthropic_version=os.environ.get(
                "ANTHROPIC_VERSION", DEFAULT_ANTHROPIC_VERSION
            ),
        )
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    print(
        f"Rounds: {result['rounds']} | Tools: {', '.join(result['tool_calls']) or 'none'}"
    )
    print(result["answer"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
