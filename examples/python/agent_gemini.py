"""Zero-dependency Google Gemini generateContent REST agent loop using dos-law."""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from dos_law import DosLawClient, execute_law_tool, to_gemini_tools

DEFAULT_MODEL = "gemini-2.5-flash"
DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com"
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
            f"Gemini generateContent HTTP {exc.code}: {err_body[:500]}"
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


def _rest_gemini_tools(*, include_paid: bool) -> list[dict[str, Any]]:
    # to_gemini_tools() emits snake_case `function_declarations` for the google-genai Python SDK;
    # the raw REST generateContent endpoint expects camelCase `functionDeclarations`.
    return [
        {
            "functionDeclarations": (
                tool["function_declarations"]
                if "function_declarations" in tool
                else tool.get("functionDeclarations", [])
            )
        }
        for tool in to_gemini_tools(include_paid=include_paid)
    ]


def run_gemini_law_agent(
    *,
    dos_api_key: str,
    gemini_api_key: str,
    model: str = DEFAULT_MODEL,
    prompt: str = DEFAULT_PROMPT,
    system_prompt: str = SYSTEM_PROMPT,
    max_rounds: int = DEFAULT_MAX_ROUNDS,
    include_paid: bool = False,
    dos_law_base_url: str = DEFAULT_DOS_LAW_BASE_URL,
    gemini_base_url: str = DEFAULT_GEMINI_BASE_URL,
    timeout: float = 60.0,
) -> dict[str, Any]:
    """Run a stdlib urllib Gemini generateContent REST tool loop backed by dos-law."""
    law_client = DosLawClient(api_key=dos_api_key, base_url=dos_law_base_url)
    tools = _rest_gemini_tools(include_paid=include_paid)
    clean_model = model.removeprefix("models/")
    endpoint = (
        f"{gemini_base_url.rstrip('/')}/v1beta/models/"
        f"{urllib.parse.quote(clean_model, safe='')}:generateContent"
    )

    contents: list[dict[str, Any]] = [
        {"role": "user", "parts": [{"text": prompt}]}
    ]
    executed_tools: list[str] = []

    for round_idx in range(1, max_rounds + 1):
        payload = _post_json(
            endpoint,
            {
                "x-goog-api-key": gemini_api_key,
                "Content-Type": "application/json",
            },
            {
                "systemInstruction": {"parts": [{"text": system_prompt}]},
                "contents": contents,
                "tools": tools,
            },
            timeout=timeout,
        )
        candidates = payload.get("candidates") or []
        model_content = (
            candidates[0].get("content")
            if candidates and isinstance(candidates[0], dict)
            else None
        )
        parts = model_content.get("parts") if isinstance(model_content, dict) else None
        if not isinstance(parts, list):
            raise RuntimeError(
                "Gemini response did not contain candidates[0].content.parts"
            )

        fn_call_parts = [
            p
            for p in parts
            if isinstance(p, dict) and isinstance(p.get("functionCall"), dict)
        ]

        if not fn_call_parts:
            answer = "\n".join(
                p["text"]
                for p in parts
                if isinstance(p, dict)
                and isinstance(p.get("text"), str)
                and p.get("thought") is not True
            ).strip()
            return {
                "answer": answer,
                "rounds": round_idx,
                "tool_calls": executed_tools,
            }

        contents.append(
            {
                "role": (
                    model_content.get("role")
                    if isinstance(model_content, dict) and model_content.get("role")
                    else "model"
                ),
                "parts": parts,
            }
        )

        response_parts: list[dict[str, Any]] = []
        for part in fn_call_parts:
            fn_call = part["functionCall"]
            tool_name = str(fn_call.get("name") or "")
            response_obj: dict[str, Any]
            try:
                args = fn_call.get("args")
                if args is None:
                    args = {}
                if not isinstance(args, dict):
                    raise ValueError("Gemini functionCall.args must be an object")
                executed_tools.append(tool_name)
                result = execute_law_tool(
                    law_client,
                    tool_name,
                    args,
                    include_paid=include_paid,
                )
                response_obj = result if isinstance(result, dict) else {"result": result}
            except Exception as exc:
                response_obj = {"error": str(exc)}

            response_parts.append(
                {
                    "functionResponse": {
                        "name": tool_name,
                        "response": response_obj,
                    }
                }
            )

        contents.append({"role": "user", "parts": response_parts})

    raise RuntimeError(
        f"Exceeded max tool-call rounds ({max_rounds}) without a final assistant answer."
    )


def main() -> int:
    dos_api_key = os.environ.get("DOS_API_KEY", "").strip()
    gemini_api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    missing: list[str] = []
    if not dos_api_key:
        missing.append("DOS_API_KEY")
    if not gemini_api_key:
        missing.append("GEMINI_API_KEY")

    if missing:
        print(
            f"Missing required environment variable(s): {', '.join(missing)}.\n"
            "Set them before running this example:\n"
            '  DOS_API_KEY="dos_sk_..." GEMINI_API_KEY="AIza..." '
            "PYTHONPATH=sdks/python/src python3 examples/python/agent_gemini.py",
            file=sys.stderr,
        )
        return 1

    try:
        max_rounds = _parse_positive_int(
            os.environ.get("DOS_MAX_ROUNDS"), DEFAULT_MAX_ROUNDS
        )
        result = run_gemini_law_agent(
            dos_api_key=dos_api_key,
            gemini_api_key=gemini_api_key,
            model=os.environ.get("GEMINI_MODEL", "").strip() or DEFAULT_MODEL,
            prompt=os.environ.get("DOS_AGENT_PROMPT", "").strip() or DEFAULT_PROMPT,
            max_rounds=max_rounds,
            dos_law_base_url=os.environ.get(
                "DOS_LAW_BASE_URL", DEFAULT_DOS_LAW_BASE_URL
            ),
            gemini_base_url=os.environ.get(
                "GEMINI_BASE_URL", DEFAULT_GEMINI_BASE_URL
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
