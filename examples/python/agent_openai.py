"""Zero-dependency OpenAI Chat Completions agent loop using dos-law."""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from typing import Any

from dos_law import DosLawClient, execute_law_tool, to_openai_tools

DEFAULT_MODEL = "gpt-4.1"
DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law"
DEFAULT_MAX_ROUNDS = 6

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
            f"OpenAI Chat Completions HTTP {exc.code}: {err_body[:500]}"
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


def _extract_text_content(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = [
            part["text"]
            for part in content
            if isinstance(part, dict) and isinstance(part.get("text"), str)
        ]
        return "\n".join(parts)
    return ""


def run_openai_law_agent(
    *,
    dos_api_key: str,
    openai_api_key: str,
    model: str = DEFAULT_MODEL,
    prompt: str = DEFAULT_PROMPT,
    system_prompt: str = SYSTEM_PROMPT,
    max_rounds: int = DEFAULT_MAX_ROUNDS,
    include_paid: bool = False,
    dos_law_base_url: str = DEFAULT_DOS_LAW_BASE_URL,
    openai_base_url: str = DEFAULT_OPENAI_BASE_URL,
    timeout: float = 60.0,
) -> dict[str, Any]:
    """Run a stdlib urllib OpenAI Chat Completions tool loop backed by dos-law."""
    law_client = DosLawClient(api_key=dos_api_key, base_url=dos_law_base_url)
    tools = to_openai_tools(include_paid=include_paid)
    endpoint = f"{openai_base_url.rstrip('/')}/chat/completions"

    messages: list[dict[str, Any]] = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": prompt},
    ]
    executed_tools: list[str] = []

    for round_idx in range(1, max_rounds + 1):
        payload = _post_json(
            endpoint,
            {
                "Authorization": f"Bearer {openai_api_key}",
                "Content-Type": "application/json",
            },
            {
                "model": model,
                "messages": messages,
                "tools": tools,
                "tool_choice": "auto",
            },
            timeout=timeout,
        )
        choices = payload.get("choices") or []
        if not choices or not isinstance(choices[0], dict):
            raise RuntimeError("OpenAI response did not contain choices[0].message")
        assistant_msg = choices[0].get("message")
        if not isinstance(assistant_msg, dict):
            raise RuntimeError("OpenAI response did not contain choices[0].message")

        tool_calls = assistant_msg.get("tool_calls") or []
        if not tool_calls:
            return {
                "answer": _extract_text_content(assistant_msg.get("content")).strip(),
                "rounds": round_idx,
                "tool_calls": executed_tools,
            }

        messages.append(assistant_msg)

        for call in tool_calls:
            fn = call.get("function") or {}
            tool_name = str(fn.get("name") or "")
            raw_args = fn.get("arguments")
            tool_result: Any
            try:
                if isinstance(raw_args, str):
                    parsed_args = json.loads(raw_args or "{}")
                elif raw_args is None:
                    parsed_args = {}
                else:
                    parsed_args = raw_args
                if not isinstance(parsed_args, dict):
                    raise ValueError("Tool arguments must be a JSON object")
                executed_tools.append(tool_name)
                tool_result = execute_law_tool(
                    law_client,
                    tool_name,
                    parsed_args,
                    include_paid=include_paid,
                )
            except Exception as exc:
                tool_result = {"error": str(exc)}

            messages.append(
                {
                    "role": "tool",
                    "tool_call_id": call["id"],
                    "content": json.dumps(tool_result, ensure_ascii=False),
                }
            )

    raise RuntimeError(
        f"Exceeded max tool-call rounds ({max_rounds}) without a final assistant answer."
    )


def main() -> int:
    dos_api_key = os.environ.get("DOS_API_KEY", "").strip()
    openai_api_key = os.environ.get("OPENAI_API_KEY", "").strip()
    missing: list[str] = []
    if not dos_api_key:
        missing.append("DOS_API_KEY")
    if not openai_api_key:
        missing.append("OPENAI_API_KEY")

    if missing:
        print(
            f"Missing required environment variable(s): {', '.join(missing)}.\n"
            "Set them before running this example:\n"
            '  DOS_API_KEY="dos_sk_..." OPENAI_API_KEY="sk-..." '
            "PYTHONPATH=sdks/python/src python3 examples/python/agent_openai.py",
            file=sys.stderr,
        )
        return 1

    try:
        max_rounds = _parse_positive_int(
            os.environ.get("DOS_MAX_ROUNDS"), DEFAULT_MAX_ROUNDS
        )
        result = run_openai_law_agent(
            dos_api_key=dos_api_key,
            openai_api_key=openai_api_key,
            model=os.environ.get("OPENAI_MODEL", "").strip() or DEFAULT_MODEL,
            prompt=os.environ.get("DOS_AGENT_PROMPT", "").strip() or DEFAULT_PROMPT,
            max_rounds=max_rounds,
            dos_law_base_url=os.environ.get(
                "DOS_LAW_BASE_URL", DEFAULT_DOS_LAW_BASE_URL
            ),
            openai_base_url=os.environ.get(
                "OPENAI_BASE_URL", DEFAULT_OPENAI_BASE_URL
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
