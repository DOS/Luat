from __future__ import annotations

import argparse
import contextlib
import io
import json
import math
import os
import re
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from importlib.metadata import PackageNotFoundError, version as pkg_version
from pathlib import Path
from typing import Any, BinaryIO, Callable, Mapping, Sequence, TextIO, cast, get_args

from .citation_audit import (
    audit_citations_text,
    create_audit_redactor,
    format_audit_report,
    parse_iso_date,
    read_file_bounded,
    read_stdin_bounded,
)
from .client import (
    DEFAULT_BASE_URL,
    DosLawApiError,
    DosLawClient,
    HttpResponse,
    HttpTransport,
    _validate_jurisdiction_filters,
)
from .types import (
    CASE_LAW_DOMAINS,
    CASE_LAW_STATUSES,
    CATALOG_QUERY_MAX_LENGTH,
    HS_CODE_LEVELS,
    HS_TARIFF_CURRENCIES,
    HS_TARIFF_REGIMES,
    PROCEDURE_LEVELS,
    TEMPLATE_SOURCE_FILTERS,
    TEMPLATE_STATUS_FILTERS,
    CatalogDocTypeInput,
    JurisdictionScope,
    SearchInScope,
)
from .uri import (
    is_hs_fta_regime,
    is_valid_case_law_slug,
    is_valid_curated_template_id,
    is_valid_document_uri,
    is_valid_docx_download_path,
    is_valid_hs_chapter,
    is_valid_procedure_code_or_slug,
    is_valid_template_id,
    normalize_hs_code_input,
    sanitize_official_gov_download_url,
)
from .connector_templates import (
    SUPPORTED_INIT_CLIENTS,
    get_connector_template,
    is_init_client,
    merge_connector_json,
)
from .mcp import MCP_PROTOCOL_VERSION, DosLawMcpClient, DosLawMcpError
from .mcp_proxy import (
    DEFAULT_API_KEY_ENV,
    DEFAULT_MCP_ENDPOINT,
    DEFAULT_MCP_PROXY_TIMEOUT_MS,
    create_redactor,
    is_allowed_endpoint_url,
    redact_obj as _redact_obj,
    run_mcp_proxy,
)
from .mcp_test import (
    DEFAULT_MCP_TEST_TIMEOUT_MS,
    format_mcp_test_report,
    run_mcp_test,
)
from .webhooks import (
    DEFAULT_TOLERANCE_SECONDS,
    HEADER_DELIVERY_ID,
    HEADER_SIGNATURE,
    HEADER_TIMESTAMP,
    MIN_WEBHOOK_SECRET_LENGTH,
    verify_webhook_signature,
)

DEFAULT_MCP_URL = DEFAULT_MCP_ENDPOINT
DEFAULT_PORTAL_URL = "https://beta.luat.app"
DEFAULT_WEBHOOK_SECRET_ENV = "DOS_LEGAL_WEBHOOK_SECRET"
DEFAULT_QUERY = "hóa đơn điện tử"
DEFAULT_DOCTOR_TIMEOUT = 15.0
DEFAULT_CLIENT_TIMEOUT = 30.0
MIN_PYTHON_VERSION = (3, 11)

_SYNTHETIC_DELIVERY_ID = "00000000-0000-0000-0000-000000000000"
_MCP_HTTP_ERROR_RE = re.compile(
    r"^MCP(?: notification)? HTTP (\d{3}):\s*(.*)$", re.DOTALL
)

_CATALOG_STATUSES = ("effective", "amended", "expired", "not_yet_effective")
_CATALOG_SORTS = ("issued_desc", "effective_desc", "doc_number_asc")
_QUALITY_TIERS = ("bronze", "silver", "gold")
_JURISDICTION_SCOPES = ("central", "provincial", "all")
_CATALOG_DOC_TYPE_INPUTS: tuple[CatalogDocTypeInput, ...] = get_args(CatalogDocTypeInput)
_SEARCH_IN_SCOPES: tuple[SearchInScope, ...] = get_args(SearchInScope)


def _get_package_version() -> str:
    try:
        return pkg_version("dos-law")
    except PackageNotFoundError:
        from . import __version__

        return __version__


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Any,
        newurl: str,
    ) -> urllib.request.Request | None:
        return None


def _http_get_raw(
    url: str,
    *,
    timeout: float,
    accept: str | None = None,
    follow_redirects: bool = True,
) -> HttpResponse:
    headers: dict[str, str] = {}
    if accept:
        headers["Accept"] = accept
    req = urllib.request.Request(url, headers=headers, method="GET")
    opener = (
        urllib.request.build_opener()
        if follow_redirects
        else urllib.request.build_opener(_NoRedirectHandler())
    )
    try:
        with opener.open(req, timeout=timeout) as resp:
            return HttpResponse(
                status=resp.status,
                headers={k.lower(): v for k, v in resp.headers.items()},
                body=resp.read(),
            )
    except urllib.error.HTTPError as exc:
        try:
            body = exc.read()
            resp_headers = {k.lower(): v for k, v in exc.headers.items()}
            status = exc.code
        finally:
            exc.close()
        return HttpResponse(status=status, headers=resp_headers, body=body)


def _safe_cli_transport(
    method: str,
    url: str,
    headers: Mapping[str, str],
    body: bytes | None,
    timeout: float,
) -> HttpResponse:
    """Transport that closes HTTPError streams cleanly to avoid ResourceWarning."""
    req = urllib.request.Request(url, data=body, headers=dict(headers), method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return HttpResponse(
                status=resp.status,
                headers={k.lower(): v for k, v in resp.headers.items()},
                body=resp.read(),
            )
    except urllib.error.HTTPError as exc:
        try:
            resp_body = exc.read()
            resp_headers = {k.lower(): v for k, v in exc.headers.items()}
            status = exc.code
        finally:
            exc.close()
        return HttpResponse(status=status, headers=resp_headers, body=resp_body)


def _parse_int_header(raw: str | None) -> int | None:
    if not isinstance(raw, str):
        return None
    trimmed = raw.strip()
    if trimmed.isdigit():
        return int(trimmed)
    return None


@dataclass(frozen=True)
class CliRuntime:
    env: Mapping[str, str]
    stdout: TextIO
    stderr: TextIO
    stdin: TextIO | BinaryIO | None = None
    transport: HttpTransport | None = None
    now_seconds: Callable[[], int] | None = None
    python_version: tuple[int, int, int] | None = None


def _emit_json(stream: TextIO, payload: Any, redact: Callable[[str], str]) -> None:
    sanitized = _redact_obj(payload, redact)
    stream.write(json.dumps(sanitized, indent=2, ensure_ascii=False) + "\n")


def _emit_line(stream: TextIO, line: str, redact: Callable[[str], str]) -> None:
    stream.write(redact(line) + "\n")


def _validate_url_flag(
    value: str, flag_name: str, stderr: TextIO, redact: Callable[[str], str]
) -> bool:
    if is_allowed_endpoint_url(value):
        return True
    _emit_line(
        stderr,
        f"Error: {flag_name} must use https:// or local loopback http://127.0.0.1 / http://localhost / http://[::1].",
        redact,
    )
    return False


def _validate_positive_timeout(
    timeout: float,
    stderr: TextIO,
    redact: Callable[[str], str],
    *,
    flag_name: str = "--timeout",
) -> bool:
    if math.isfinite(timeout) and timeout > 0:
        return True
    _emit_line(
        stderr, f"Error: {flag_name} must be a positive finite number.", redact
    )
    return False


def _resolve_api_key(
    *,
    explicit_api_key: str | None,
    api_key_env: str,
    env: Mapping[str, str],
) -> tuple[str | None, str, bool]:
    """Return (raw_key, source_label, was_explicit)."""
    if explicit_api_key is not None:
        return explicit_api_key, "--api-key", True
    return env.get(api_key_env), api_key_env, False


def _format_api_error(
    err: DosLawApiError, redact: Callable[[str], str]
) -> dict[str, Any]:
    details: dict[str, Any] = {
        "status": err.status,
        "message": redact(str(err)),
    }
    if err.code is not None:
        details["code"] = redact(str(err.code))
    if err.error_type is not None:
        details["error_type"] = redact(str(err.error_type))
    if err.retry_after_seconds is not None:
        details["retry_after_seconds"] = err.retry_after_seconds
    if err.request_id is not None:
        details["request_id"] = redact(str(err.request_id))
    return details


def _check_python_runtime(py_ver: tuple[int, int, int]) -> dict[str, Any]:
    version_str = f"{py_ver[0]}.{py_ver[1]}.{py_ver[2]}"
    ok = (py_ver[0], py_ver[1]) >= MIN_PYTHON_VERSION
    return {
        "name": "python_runtime",
        "status": "pass" if ok else "fail",
        "message": (
            f"Python {version_str} satisfies >= 3.11 requirement."
            if ok
            else f"Python {version_str} does not satisfy >= 3.11 requirement."
        ),
        "details": {
            "version": version_str,
            "required": ">=3.11",
        },
    }


def _check_api_key_hygiene(
    raw_api_key: str | None, source_label: str, *, was_explicit: bool
) -> dict[str, Any]:
    if raw_api_key is None:
        return {
            "name": "api_key_env",
            "status": "skip",
            "message": (
                f"Environment variable {source_label} is not set; "
                "authenticated REST and MCP checks will be skipped."
            ),
            "details": {"source": source_label, "present": False},
        }

    trimmed = raw_api_key.strip()
    if not trimmed:
        return {
            "name": "api_key_env",
            "status": "fail",
            "message": f"API key from {source_label} is set but blank.",
            "details": {"source": source_label, "present": True, "blank": True},
        }

    if not raw_api_key.startswith("dos_sk_"):
        return {
            "name": "api_key_env",
            "status": "warn",
            "message": f"API key from {source_label} is set but does not start with 'dos_sk_'.",
            "details": {
                "source": source_label,
                "present": True,
                "has_dos_sk_prefix": False,
                "explicit": was_explicit,
            },
        }

    if len(trimmed) <= len("dos_sk_"):
        return {
            "name": "api_key_env",
            "status": "fail",
            "message": f"API key from {source_label} only contains the 'dos_sk_' prefix without a key suffix.",
            "details": {
                "source": source_label,
                "present": True,
                "has_dos_sk_prefix": True,
            },
        }

    if trimmed != raw_api_key:
        return {
            "name": "api_key_env",
            "status": "warn",
            "message": f"API key from {source_label} starts with 'dos_sk_' but has leading/trailing whitespace.",
            "details": {
                "source": source_label,
                "present": True,
                "has_dos_sk_prefix": True,
                "has_surrounding_whitespace": True,
            },
        }

    return {
        "name": "api_key_env",
        "status": "pass",
        "message": f"API key from {source_label} is set with expected 'dos_sk_' prefix.",
        "details": {
            "source": source_label,
            "present": True,
            "has_dos_sk_prefix": True,
        },
    }


def _check_webhook_secret_hygiene(
    secret_env: str, raw_secret: str | None
) -> dict[str, Any]:
    if raw_secret is None:
        return {
            "name": "webhook_secret_env",
            "status": "skip",
            "message": f"Environment variable {secret_env} is not set; webhook signing secret check skipped.",
            "details": {
                "env_var": secret_env,
                "present": False,
                "min_length": MIN_WEBHOOK_SECRET_LENGTH,
            },
        }

    if len(raw_secret) < MIN_WEBHOOK_SECRET_LENGTH:
        return {
            "name": "webhook_secret_env",
            "status": "fail",
            "message": (
                f"Environment variable {secret_env} is below the minimum length of "
                f"{MIN_WEBHOOK_SECRET_LENGTH} characters (got {len(raw_secret)})."
            ),
            "details": {
                "env_var": secret_env,
                "present": True,
                "min_length": MIN_WEBHOOK_SECRET_LENGTH,
                "length": len(raw_secret),
            },
        }

    return {
        "name": "webhook_secret_env",
        "status": "pass",
        "message": (
            f"Environment variable {secret_env} satisfies >= "
            f"{MIN_WEBHOOK_SECRET_LENGTH} character length requirement."
        ),
        "details": {
            "env_var": secret_env,
            "present": True,
            "min_length": MIN_WEBHOOK_SECRET_LENGTH,
            "length": len(raw_secret),
        },
    }


def _fetch_openapi_summary(
    base_url: str,
    timeout: float,
    transport: HttpTransport | None,
    redact: Callable[[str], str],
) -> tuple[bool, dict[str, Any], str]:
    url = f"{base_url}/openapi.json"
    try:
        if transport is not None:
            resp = transport(
                "GET", url, {"Accept": "application/json"}, None, timeout
            )
        else:
            resp = _http_get_raw(url, timeout=timeout, accept="application/json")
    except Exception as exc:
        return False, {"url": url}, f"GET {url} failed: {redact(str(exc))}"

    request_id = resp.headers.get("x-request-id")
    if isinstance(request_id, str):
        request_id = request_id.strip() or None
    retry_after = _parse_int_header(resp.headers.get("retry-after"))

    if resp.status < 200 or resp.status >= 300:
        details: dict[str, Any] = {"url": url, "status": resp.status}
        if retry_after is not None:
            details["retry_after_seconds"] = retry_after
        if request_id:
            details["request_id"] = redact(request_id)
        return False, details, f"GET {url} returned HTTP {resp.status}."

    try:
        parsed = json.loads(resp.body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        return False, {"url": url}, f"GET {url} returned invalid JSON: {redact(str(exc))}"

    if not isinstance(parsed, dict):
        return False, {"url": url}, f"GET {url} did not return a JSON object."

    info = parsed.get("info") if isinstance(parsed.get("info"), dict) else {}
    paths = parsed.get("paths") if isinstance(parsed.get("paths"), dict) else {}
    summary: dict[str, Any] = {"url": url, "path_count": len(paths)}
    if isinstance(parsed.get("openapi"), str):
        summary["openapi"] = parsed["openapi"]
    if isinstance(info.get("title"), str):
        summary["title"] = info["title"]
    if isinstance(info.get("version"), str):
        summary["version"] = info["version"]

    title = summary.get("title", "OpenAPI")
    version = summary.get("version", "")
    label = f"{title} {version}".strip()
    return (
        True,
        summary,
        f"GET {url} succeeded ({label}, {summary['path_count']} paths).",
    )


def _check_rest_openapi(
    base_url: str,
    timeout: float,
    transport: HttpTransport | None,
    redact: Callable[[str], str],
) -> dict[str, Any]:
    ok, details, msg = _fetch_openapi_summary(base_url, timeout, transport, redact)
    return {
        "name": "rest_openapi",
        "status": "pass" if ok else "fail",
        "message": msg,
        "details": details,
    }


def _check_rest_search(
    base_url: str,
    source_label: str,
    raw_api_key: str | None,
    query: str,
    timeout: float,
    transport: HttpTransport | None,
    redact: Callable[[str], str],
) -> dict[str, Any]:
    if not raw_api_key or not raw_api_key.strip():
        return {
            "name": "rest_search",
            "status": "skip",
            "message": f"Skipped authenticated REST search because {source_label} is not set.",
            "details": {"source": source_label, "query": query},
        }

    effective_transport = transport or _safe_cli_transport
    try:
        client = DosLawClient(
            api_key=raw_api_key,
            base_url=base_url,
            timeout=timeout,
            max_retries=0,
            transport=effective_transport,
        )
        pack = client.search_laws(query=query, limit=1)
        evidence = pack.get("evidence")
        evidence_count = len(evidence) if isinstance(evidence, list) else 0
        return {
            "name": "rest_search",
            "status": "pass",
            "message": f"POST {base_url}/search succeeded ({evidence_count} evidence item(s)).",
            "details": {
                "query": query,
                "answer_mode": pack.get("answer_mode"),
                "confidence": pack.get("confidence"),
                "evidence_count": evidence_count,
            },
        }
    except DosLawApiError as exc:
        details = _format_api_error(exc, redact)
        details["query"] = query
        return {
            "name": "rest_search",
            "status": "fail",
            "message": redact(str(exc)),
            "details": details,
        }
    except Exception as exc:
        return {
            "name": "rest_search",
            "status": "fail",
            "message": f"POST {base_url}/search failed: {redact(str(exc))}",
            "details": {"query": query},
        }


def _parse_mcp_http_error(
    message: str, redact: Callable[[str], str]
) -> dict[str, Any]:
    match = _MCP_HTTP_ERROR_RE.match(message)
    if not match:
        return {"clean_message": redact(message)}
    status = int(match.group(1))
    raw_body = match.group(2).strip()
    result: dict[str, Any] = {"status": status, "clean_message": redact(message)}
    if raw_body.startswith("{"):
        try:
            parsed = json.loads(raw_body)
        except json.JSONDecodeError:
            return result
        err = parsed.get("error") if isinstance(parsed, dict) else None
        if isinstance(err, dict):
            if err.get("code") is not None:
                code = err["code"]
                result["code"] = redact(code) if isinstance(code, str) else code
            if isinstance(err.get("type"), str):
                result["error_type"] = redact(err["type"])
            if isinstance(err.get("request_id"), str):
                result["request_id"] = redact(err["request_id"])
            if isinstance(err.get("message"), str):
                result["clean_message"] = redact(f"MCP HTTP {status}: {err['message']}")
    return result


def _check_mcp_handshake(
    mcp_url: str,
    source_label: str,
    raw_api_key: str | None,
    timeout: float,
    transport: HttpTransport | None,
    redact: Callable[[str], str],
) -> dict[str, Any]:
    if not raw_api_key or not raw_api_key.strip():
        return {
            "name": "mcp_handshake",
            "status": "skip",
            "message": f"Skipped MCP handshake because {source_label} is not set.",
            "details": {"endpoint": mcp_url, "source": source_label},
        }

    effective_transport = transport or _safe_cli_transport
    try:
        client = DosLawMcpClient(
            api_key=raw_api_key,
            endpoint=mcp_url,
            timeout=timeout,
            max_retries=0,
            transport=effective_transport,
        )
        init = client.initialize()
        client.ping()
        listed = client.list_tools()
        raw_tools = listed.get("tools") if isinstance(listed, dict) else None
        tools = raw_tools if isinstance(raw_tools, list) else []
        tool_names = [
            str(tool.get("name", ""))
            for tool in tools
            if isinstance(tool, dict) and tool.get("name")
        ]
        details: dict[str, Any] = {
            "endpoint": mcp_url,
            "tool_count": len(tool_names),
            "tools": tool_names,
        }
        if isinstance(init, dict):
            if "protocolVersion" in init:
                details["protocol_version"] = init["protocolVersion"]
            if "serverInfo" in init:
                details["server_info"] = init["serverInfo"]
        return {
            "name": "mcp_handshake",
            "status": "pass",
            "message": f"MCP {MCP_PROTOCOL_VERSION} handshake, ping, and tools/list succeeded ({len(tool_names)} tools).",
            "details": details,
        }
    except DosLawMcpError as exc:
        return {
            "name": "mcp_handshake",
            "status": "fail",
            "message": redact(str(exc)),
            "details": {
                "endpoint": mcp_url,
                "code": redact(exc.code) if isinstance(exc.code, str) else exc.code,
            },
        }
    except Exception as exc:
        parsed = _parse_mcp_http_error(str(exc), redact)
        details = {"endpoint": mcp_url}
        for key in ("status", "code", "error_type", "request_id"):
            if key in parsed:
                details[key] = parsed[key]
        return {
            "name": "mcp_handshake",
            "status": "fail",
            "message": parsed["clean_message"],
            "details": details,
        }


def _check_portal_reachability(
    portal_url: str | None,
    timeout: float,
    transport: HttpTransport | None,
    redact: Callable[[str], str],
) -> dict[str, Any]:
    if not portal_url:
        return {
            "name": "portal_reachability",
            "status": "skip",
            "message": (
                "Portal reachability check skipped "
                "(pass --portal-url <url> or --check-portal to enable)."
            ),
        }

    try:
        if transport is not None:
            resp = transport("GET", portal_url, {}, None, timeout)
        else:
            resp = _http_get_raw(portal_url, timeout=timeout, follow_redirects=False)
        ok = 200 <= resp.status < 400
        return {
            "name": "portal_reachability",
            "status": "pass" if ok else "fail",
            "message": (
                f"GET {portal_url} responded with HTTP {resp.status}."
                if ok
                else f"GET {portal_url} returned HTTP {resp.status}."
            ),
            "details": {"url": portal_url, "status": resp.status},
        }
    except Exception as exc:
        return {
            "name": "portal_reachability",
            "status": "fail",
            "message": f"GET {portal_url} failed: {redact(str(exc))}",
            "details": {"url": portal_url},
        }


def _handle_doctor(args: argparse.Namespace, runtime: CliRuntime) -> int:
    raw_api_key, source_label, was_explicit = _resolve_api_key(
        explicit_api_key=args.api_key,
        api_key_env=args.api_key_env,
        env=runtime.env,
    )
    raw_secret = runtime.env.get(args.secret_env)
    redact = create_redactor(raw_api_key, raw_secret)

    if not _validate_url_flag(args.base_url, "--base-url", runtime.stderr, redact):
        return 1
    if not _validate_url_flag(args.mcp_url, "--mcp-url", runtime.stderr, redact):
        return 1
    portal_url = (
        args.portal_url
        if args.portal_url is not None
        else (DEFAULT_PORTAL_URL if args.check_portal else None)
    )
    if portal_url is not None and not _validate_url_flag(
        portal_url, "--portal-url", runtime.stderr, redact
    ):
        return 1
    if not args.api_key_env.strip():
        _emit_line(
            runtime.stderr,
            "Error: --api-key-env must be a non-empty environment variable name.",
            redact,
        )
        return 1
    if not args.secret_env.strip():
        _emit_line(
            runtime.stderr,
            "Error: --secret-env must be a non-empty environment variable name.",
            redact,
        )
        return 1
    if not _validate_positive_timeout(args.timeout, runtime.stderr, redact):
        return 1

    base_url = args.base_url.rstrip("/")
    py_ver = runtime.python_version or (
        sys.version_info.major,
        sys.version_info.minor,
        sys.version_info.micro,
    )

    checks = [
        _check_python_runtime(py_ver),
        _check_api_key_hygiene(raw_api_key, source_label, was_explicit=was_explicit),
        _check_webhook_secret_hygiene(args.secret_env, raw_secret),
        _check_rest_openapi(base_url, args.timeout, runtime.transport, redact),
        _check_rest_search(
            base_url,
            source_label,
            raw_api_key,
            args.query,
            args.timeout,
            runtime.transport,
            redact,
        ),
        _check_mcp_handshake(
            args.mcp_url,
            source_label,
            raw_api_key,
            args.timeout,
            runtime.transport,
            redact,
        ),
        _check_portal_reachability(
            portal_url, args.timeout, runtime.transport, redact
        ),
    ]

    summary = {
        "pass": sum(1 for item in checks if item["status"] == "pass"),
        "skip": sum(1 for item in checks if item["status"] == "skip"),
        "warn": sum(1 for item in checks if item["status"] == "warn"),
        "fail": sum(1 for item in checks if item["status"] == "fail"),
    }
    ok = summary["fail"] == 0

    report: dict[str, Any] = {
        "ok": ok,
        "python_version": f"{py_ver[0]}.{py_ver[1]}.{py_ver[2]}",
        "base_url": base_url,
        "mcp_url": args.mcp_url,
        "checks": checks,
        "summary": summary,
    }
    if portal_url is not None:
        report["portal_url"] = portal_url

    if args.json:
        _emit_json(runtime.stdout, report, redact)
    else:
        _emit_line(
            runtime.stdout,
            f"DOS/Luat Doctor (Python {report['python_version']}) — base: {base_url}, mcp: {args.mcp_url}",
            redact,
        )
        for item in checks:
            tag = str(item["status"]).upper()
            _emit_line(
                runtime.stdout, f"[{tag:4s}] {item['name']}: {item['message']}", redact
            )
        _emit_line(
            runtime.stdout,
            (
                f"Summary: {summary['pass']} pass, {summary['warn']} warn, "
                f"{summary['skip']} skip, {summary['fail']} fail"
            ),
            redact,
        )

    return 0 if ok else 1


def _handle_rest_check(args: argparse.Namespace, runtime: CliRuntime) -> int:
    raw_api_key, source_label, was_explicit = _resolve_api_key(
        explicit_api_key=args.api_key,
        api_key_env=args.api_key_env,
        env=runtime.env,
    )
    redact = create_redactor(raw_api_key)

    if not _validate_url_flag(args.base_url, "--base-url", runtime.stderr, redact):
        return 1
    if not args.api_key_env.strip():
        _emit_line(
            runtime.stderr,
            "Error: --api-key-env must be a non-empty environment variable name.",
            redact,
        )
        return 1
    if not _validate_positive_timeout(args.timeout, runtime.stderr, redact):
        return 1
    if was_explicit and (not raw_api_key or not raw_api_key.strip()):
        _emit_line(runtime.stderr, "Error: --api-key must not be blank.", redact)
        return 1

    base_url = args.base_url.rstrip("/")
    spec_ok, openapi_summary, spec_msg = _fetch_openapi_summary(
        base_url, args.timeout, runtime.transport, redact
    )
    if not spec_ok:
        if args.json:
            _emit_json(
                runtime.stdout,
                {
                    "ok": False,
                    "base_url": base_url,
                    "error": spec_msg,
                    "openapi": openapi_summary,
                },
                redact,
            )
        else:
            _emit_line(runtime.stderr, f"REST check failed: {spec_msg}", redact)
        return 1

    if not raw_api_key or not raw_api_key.strip():
        payload = {
            "ok": True,
            "base_url": base_url,
            "openapi": openapi_summary,
            "authenticated_search": f"skipped ({source_label} not set)",
        }
        if args.json:
            _emit_json(runtime.stdout, payload, redact)
        else:
            _emit_line(runtime.stdout, f"[PASS] {spec_msg}", redact)
            _emit_line(
                runtime.stdout,
                f"[SKIP] Authenticated search skipped ({source_label} not set).",
                redact,
            )
        return 0

    effective_transport = runtime.transport or _safe_cli_transport
    try:
        client = DosLawClient(
            api_key=raw_api_key,
            base_url=base_url,
            timeout=args.timeout,
            max_retries=0,
            transport=effective_transport,
        )
        pack = client.search_laws(query=args.query, limit=1)
        evidence = pack.get("evidence")
        evidence_count = len(evidence) if isinstance(evidence, list) else 0
        payload = {
            "ok": True,
            "base_url": base_url,
            "openapi": openapi_summary,
            "authenticated_search": {
                "ok": True,
                "query": args.query,
                "answer_mode": pack.get("answer_mode"),
                "confidence": pack.get("confidence"),
                "evidence_count": evidence_count,
            },
        }
        if args.json:
            _emit_json(runtime.stdout, payload, redact)
        else:
            _emit_line(runtime.stdout, f"[PASS] {spec_msg}", redact)
            _emit_line(
                runtime.stdout,
                (
                    f"[PASS] POST {base_url}/search succeeded "
                    f"({evidence_count} evidence item(s), mode={pack.get('answer_mode')}, "
                    f"confidence={pack.get('confidence')})."
                ),
                redact,
            )
        return 0
    except DosLawApiError as exc:
        auth_err = _format_api_error(exc, redact)
        auth_err["ok"] = False
        payload = {
            "ok": False,
            "base_url": base_url,
            "openapi": openapi_summary,
            "authenticated_search": auth_err,
        }
        if args.json:
            _emit_json(runtime.stdout, payload, redact)
        else:
            _emit_line(runtime.stdout, f"[PASS] {spec_msg}", redact)
            _emit_line(
                runtime.stderr,
                f"[FAIL] Authenticated REST search failed (HTTP {exc.status}): {exc}",
                redact,
            )
        return 1
    except Exception as exc:
        if args.json:
            _emit_json(
                runtime.stdout,
                {
                    "ok": False,
                    "base_url": base_url,
                    "openapi": openapi_summary,
                    "authenticated_search": {"ok": False, "message": redact(str(exc))},
                },
                redact,
            )
        else:
            _emit_line(runtime.stderr, f"REST search check failed: {exc}", redact)
        return 1


def _require_api_key_for_query(
    *,
    explicit_api_key: str | None,
    api_key_env: str,
    runtime: CliRuntime,
    redact: Callable[[str], str],
) -> str | None:
    if not api_key_env.strip():
        _emit_line(
            runtime.stderr,
            "Error: --api-key-env must be a non-empty environment variable name.",
            redact,
        )
        return None
    raw_api_key, source_label, _ = _resolve_api_key(
        explicit_api_key=explicit_api_key,
        api_key_env=api_key_env,
        env=runtime.env,
    )
    if not raw_api_key or not raw_api_key.strip():
        _emit_line(
            runtime.stderr,
            f"Error: missing API key ({source_label} is not set or blank; pass --api-key or set {api_key_env}).",
            redact,
        )
        return None
    return raw_api_key


def _resolve_cli_jurisdiction_filters(
    scope: str | None,
    province: str | None,
    stderr: TextIO,
    redact: Callable[[str], str],
) -> tuple[bool, str | None]:
    """Validate --scope and --province CLI arguments cleanly without HTTP calls."""
    if province is not None and not province.strip():
        _emit_line(stderr, "Error: --province must not be blank.", redact)
        return False, None
    try:
        return True, _validate_jurisdiction_filters(
            cast(JurisdictionScope | None, scope), province
        )
    except ValueError as exc:
        _emit_line(stderr, f"Error: {exc}", redact)
        return False, None


def _format_jurisdiction_summary(item: Mapping[str, Any]) -> str | None:
    """Format optional jurisdiction_scope and province metadata for CLI output."""
    scope = item.get("jurisdiction_scope")
    province_name = item.get("province_name")
    province_code = item.get("province_code")
    province_label: str | None = None
    if province_name and province_code:
        province_label = f"{province_name} ({province_code})"
    elif province_name:
        province_label = str(province_name)
    elif province_code:
        province_label = str(province_code)

    parts: list[str] = []
    if scope:
        parts.append(f"Jurisdiction: {scope}")
    if province_label:
        parts.append(f"Province: {province_label}")
    return " | ".join(parts) if parts else None


def _format_facet_buckets(buckets: Any) -> str | None:
    """Format CatalogFacetBucket list into a concise human-readable line."""
    if not isinstance(buckets, list) or not buckets:
        return None
    parts: list[str] = []
    for bucket in buckets:
        if not isinstance(bucket, Mapping):
            continue
        key = bucket.get("key")
        label = bucket.get("label")
        count = bucket.get("count")
        if key is None or count is None:
            continue
        if label and label != key:
            parts.append(f"{label} ({key}): {count}")
        else:
            parts.append(f"{key}: {count}")
    return ", ".join(parts) if parts else None


def _resolve_catalog_query_arg(
    positional: str | None,
    q_values: Sequence[str] | None,
    query_values: Sequence[str] | None,
    *,
    stderr: TextIO,
    redact: Callable[[str], str],
) -> tuple[bool, str | None]:
    """Validate optional catalog search query across positional [query], --q, and --query."""
    supplied: list[str] = []
    if positional is not None:
        supplied.append(positional)
    if q_values:
        supplied.extend(q_values)
    if query_values:
        supplied.extend(query_values)
    if not supplied:
        return True, None
    normalized = [val.strip() for val in supplied]
    if len(set(normalized)) > 1:
        _emit_line(
            stderr,
            "Error: conflicting catalog query values supplied across positional [query], --q, and --query.",
            redact,
        )
        return False, None
    cleaned = normalized[0]
    if not cleaned:
        return True, None
    if len(cleaned) > CATALOG_QUERY_MAX_LENGTH:
        _emit_line(
            stderr,
            f"Error: catalog query must be at most {CATALOG_QUERY_MAX_LENGTH} characters after trimming.",
            redact,
        )
        return False, None
    return True, cleaned


def _handle_catalog(args: argparse.Namespace, runtime: CliRuntime) -> int:
    raw_api_key, _, _ = _resolve_api_key(
        explicit_api_key=args.api_key,
        api_key_env=args.api_key_env,
        env=runtime.env,
    )
    redact = create_redactor(raw_api_key)

    ok_query, cleaned_q = _resolve_catalog_query_arg(
        args.query,
        args.q_flag,
        args.query_flag,
        stderr=runtime.stderr,
        redact=redact,
    )
    if not ok_query:
        return 2
    ok_jurisdiction, province = _resolve_cli_jurisdiction_filters(
        args.scope, args.province, runtime.stderr, redact
    )
    if not ok_jurisdiction:
        return 2
    if not _validate_url_flag(args.base_url, "--base-url", runtime.stderr, redact):
        return 1
    if not _validate_positive_timeout(args.timeout, runtime.stderr, redact):
        return 1
    if args.page is not None and args.page < 1:
        _emit_line(runtime.stderr, "Error: --page must be >= 1.", redact)
        return 1
    if args.limit is not None and args.limit < 1:
        _emit_line(runtime.stderr, "Error: --limit must be >= 1.", redact)
        return 1
    if args.year is not None and args.year < 1:
        _emit_line(runtime.stderr, "Error: --year must be a positive integer.", redact)
        return 1

    api_key = _require_api_key_for_query(
        explicit_api_key=args.api_key,
        api_key_env=args.api_key_env,
        runtime=runtime,
        redact=redact,
    )
    if api_key is None:
        return 1

    base_url = args.base_url.rstrip("/")
    effective_transport = runtime.transport or _safe_cli_transport
    try:
        client = DosLawClient(
            api_key=api_key,
            base_url=base_url,
            timeout=args.timeout,
            transport=effective_transport,
        )
        output = client.browse_catalog(
            q=cleaned_q,
            domain=args.domain,
            doc_type=args.doc_type,
            as_of_date=args.as_of_date,
            status=args.status,
            issuer=args.issuer,
            year=args.year,
            sort=args.sort,
            page=args.page,
            limit=args.limit,
            scope=args.scope,
            province=province,
        )
    except DosLawApiError as exc:
        if args.json:
            _emit_json(
                runtime.stderr,
                {"ok": False, "error": _format_api_error(exc, redact)},
                redact,
            )
        else:
            _emit_line(
                runtime.stderr, f"Catalog request failed (HTTP {exc.status}): {exc}", redact
            )
        return 1
    except Exception as exc:
        if args.json:
            _emit_json(
                runtime.stderr,
                {"ok": False, "error": {"message": redact(str(exc))}},
                redact,
            )
        else:
            _emit_line(runtime.stderr, f"Catalog request failed: {exc}", redact)
        return 1

    if args.json:
        _emit_json(runtime.stdout, output, redact)
        return 0

    items = output.get("items", []) if isinstance(output, dict) else []
    pagination = output.get("pagination", {}) if isinstance(output, dict) else {}
    facets = output.get("facets", {}) if isinstance(output, dict) else {}
    as_of = output.get("as_of_date", "") if isinstance(output, dict) else ""
    page = pagination.get("page", 1)
    total_pages = pagination.get("total_pages", 1)
    total_items = pagination.get("total_items", len(items))
    _emit_line(
        runtime.stdout,
        f"Catalog (as of {as_of or 'latest'}) — page {page}/{total_pages} ({total_items} total)",
        redact,
    )
    if isinstance(output, Mapping) and output.get("degraded") is True:
        _emit_line(
            runtime.stdout,
            "Warning: catalog response is degraded (partial/fallback results; Cache-Control: no-store).",
            redact,
        )
    if isinstance(facets, Mapping):
        scopes_summary = _format_facet_buckets(facets.get("counts_by_scope"))
        if scopes_summary:
            _emit_line(runtime.stdout, f"Scopes: {scopes_summary}", redact)
        provinces_summary = _format_facet_buckets(facets.get("counts_by_province"))
        if provinces_summary:
            _emit_line(runtime.stdout, f"Provinces: {provinces_summary}", redact)
    if not items:
        _emit_line(runtime.stdout, "No documents matched the catalog filters.", redact)
        return 0
    for idx, item in enumerate(items, start=1):
        doc_number = item.get("doc_number", "")
        title = item.get("title", "")
        status = item.get("effectiveness_status", "")
        tier = item.get("quality_tier", "")
        doc_uri = item.get("doc_uri", "")
        issuer = item.get("issuer", "")
        effective_date = item.get("effective_date") or "-"
        domains = ", ".join(item.get("domains") or []) or "-"
        _emit_line(
            runtime.stdout,
            f"{idx}. {doc_number} — {title} [{status}, {tier}]",
            redact,
        )
        _emit_line(
            runtime.stdout,
            f"   URI: {doc_uri} | Issuer: {issuer} | Effective: {effective_date} | Domains: {domains}",
            redact,
        )
        jurisdiction_line = _format_jurisdiction_summary(item)
        if jurisdiction_line:
            _emit_line(runtime.stdout, f"   {jurisdiction_line}", redact)
    return 0


def _resolve_cli_search_filters(
    *,
    issuer: str | None,
    year: int | None,
    stderr: TextIO,
    redact: Callable[[str], str],
) -> tuple[bool, str | None]:
    """Validate search --issuer (trimmed, 1..120) and --year (1945..2100) cleanly."""
    cleaned_issuer: str | None = None
    if issuer is not None:
        cleaned_issuer = issuer.strip()
        if not cleaned_issuer:
            _emit_line(stderr, "Error: --issuer must not be blank.", redact)
            return False, None
        if len(cleaned_issuer) > 120:
            _emit_line(
                stderr, "Error: --issuer must be at most 120 characters.", redact
            )
            return False, None
    if year is not None and (year < 1945 or year > 2100):
        _emit_line(
            stderr, "Error: --year must be an integer between 1945 and 2100.", redact
        )
        return False, None
    return True, cleaned_issuer


def _handle_search(args: argparse.Namespace, runtime: CliRuntime) -> int:
    raw_api_key, _, _ = _resolve_api_key(
        explicit_api_key=args.api_key,
        api_key_env=args.api_key_env,
        env=runtime.env,
    )
    redact = create_redactor(raw_api_key)

    if not args.query.strip():
        _emit_line(runtime.stderr, "Error: search <query> must not be empty.", redact)
        return 1
    ok_jurisdiction, province = _resolve_cli_jurisdiction_filters(
        args.scope, args.province, runtime.stderr, redact
    )
    if not ok_jurisdiction:
        return 2
    ok_search_filters, issuer = _resolve_cli_search_filters(
        issuer=args.issuer, year=args.year, stderr=runtime.stderr, redact=redact
    )
    if not ok_search_filters:
        return 2
    if not _validate_url_flag(args.base_url, "--base-url", runtime.stderr, redact):
        return 1
    if not _validate_positive_timeout(args.timeout, runtime.stderr, redact):
        return 1
    if args.limit is not None and args.limit < 1:
        _emit_line(runtime.stderr, "Error: --limit must be >= 1.", redact)
        return 1

    api_key = _require_api_key_for_query(
        explicit_api_key=args.api_key,
        api_key_env=args.api_key_env,
        runtime=runtime,
        redact=redact,
    )
    if api_key is None:
        return 1

    domains: list[str] | None = None
    if args.domains:
        parsed_domains = [
            part.strip()
            for raw in args.domains
            for part in raw.split(",")
            if part.strip()
        ]
        if parsed_domains:
            domains = parsed_domains

    base_url = args.base_url.rstrip("/")
    effective_transport = runtime.transport or _safe_cli_transport
    try:
        client = DosLawClient(
            api_key=api_key,
            base_url=base_url,
            timeout=args.timeout,
            transport=effective_transport,
        )
        pack = client.search_laws(
            query=args.query,
            domains=domains,
            as_of_date=args.as_of_date,
            min_tier=args.min_tier,
            limit=args.limit,
            scope=args.scope,
            province=province,
            doc_type=args.doc_type,
            status=args.status,
            issuer=issuer,
            year=args.year,
            search_in=args.search_in,
        )
    except DosLawApiError as exc:
        if args.json:
            _emit_json(
                runtime.stderr,
                {"ok": False, "error": _format_api_error(exc, redact)},
                redact,
            )
        else:
            _emit_line(
                runtime.stderr, f"Search request failed (HTTP {exc.status}): {exc}", redact
            )
        return 1
    except Exception as exc:
        if args.json:
            _emit_json(
                runtime.stderr,
                {"ok": False, "error": {"message": redact(str(exc))}},
                redact,
            )
        else:
            _emit_line(runtime.stderr, f"Search request failed: {exc}", redact)
        return 1

    result_pack = dict(pack) if isinstance(pack, dict) else {"evidence": []}

    if args.json:
        _emit_json(runtime.stdout, result_pack, redact)
        return 0

    evidence = result_pack.get("evidence", [])
    as_of = result_pack.get("query_as_of_date", "")
    mode = result_pack.get("answer_mode", "")
    confidence = result_pack.get("confidence", "")
    _emit_line(
        runtime.stdout,
        f"Search (mode={mode}, confidence={confidence}, as of {as_of}) — {len(evidence)} evidence item(s)",
        redact,
    )
    warnings = result_pack.get("warnings") or []
    if warnings:
        _emit_line(runtime.stdout, f"Warnings: {'; '.join(str(w) for w in warnings)}", redact)
    if not evidence:
        _emit_line(runtime.stdout, "No matching legal evidence found.", redact)
        return 0

    for idx, item in enumerate(evidence, start=1):
        doc_number = item.get("doc_number", "")
        node_uri = item.get("node_uri", "")
        eff = item.get("effectiveness_at_date", "")
        tier = item.get("quality_tier", "")
        _emit_line(
            runtime.stdout,
            f"{idx}. {doc_number} ({node_uri}) [{eff}, {tier}]",
            redact,
        )
        title = item.get("title")
        breadcrumb = item.get("breadcrumb")
        if title or breadcrumb:
            meta = " — ".join(part for part in (title, breadcrumb) if part)
            _emit_line(runtime.stdout, f"   {meta}", redact)
        jurisdiction_line = _format_jurisdiction_summary(item)
        if jurisdiction_line:
            _emit_line(runtime.stdout, f"   {jurisdiction_line}", redact)
        excerpt = str(item.get("excerpt", "")).strip()
        if excerpt:
            snippet = excerpt if len(excerpt) <= 220 else excerpt[:217] + "..."
            _emit_line(runtime.stdout, f"   {snippet}", redact)
        official_url = item.get("official_url")
        if official_url:
            _emit_line(runtime.stdout, f"   URL: {official_url}", redact)
    return 0


def _handle_audit_citations(args: argparse.Namespace, runtime: CliRuntime) -> int:
    raw_api_key, source_label, was_explicit = _resolve_api_key(
        explicit_api_key=args.api_key,
        api_key_env=args.api_key_env,
        env=runtime.env,
    )
    redact = create_audit_redactor(
        raw_api_key, runtime.env.get(DEFAULT_API_KEY_ENV)
    )

    if not args.api_key_env.strip():
        _emit_line(
            runtime.stderr,
            "Error: --api-key-env must be a non-empty environment variable name.",
            redact,
        )
        return 1
    if was_explicit and (not raw_api_key or not raw_api_key.strip()):
        _emit_line(runtime.stderr, "Error: --api-key must not be blank.", redact)
        return 1
    if not _validate_url_flag(args.base_url, "--base-url", runtime.stderr, redact):
        return 1
    if not _validate_positive_timeout(args.timeout, runtime.stderr, redact):
        return 1

    if args.file is None or not str(args.file).strip():
        _emit_line(
            runtime.stderr,
            "Error: audit-citations requires a <file> path or '-' for stdin.",
            redact,
        )
        return 1

    as_of_date: str | None = None
    if args.as_of_date is not None:
        parsed_date = parse_iso_date(args.as_of_date)
        if parsed_date is None:
            _emit_line(
                runtime.stderr,
                f'Error: --as-of must be a valid YYYY-MM-DD date (got "{args.as_of_date}").',
                redact,
            )
            return 1
        as_of_date = parsed_date

    offline = bool(args.offline)
    client: DosLawClient | None = None
    if not offline:
        if not raw_api_key or not raw_api_key.strip():
            _emit_line(
                runtime.stderr,
                f"Error: API key is required in live mode ({source_label} is not set or blank; pass --api-key, set {args.api_key_env}, or pass --offline).",
                redact,
            )
            return 1
        effective_transport = runtime.transport or _safe_cli_transport
        client = DosLawClient(
            api_key=raw_api_key.strip(),
            base_url=args.base_url.rstrip("/"),
            timeout=args.timeout,
            transport=effective_transport,
        )

    target_file = str(args.file)
    if target_file == "-":
        text, read_err = read_stdin_bounded(runtime.stdin)
        source_label_out = "<stdin>"
    else:
        text, read_err = read_file_bounded(target_file)
        source_label_out = target_file

    if read_err is not None or text is None:
        _emit_line(runtime.stderr, read_err or "Error: failed to read input.", redact)
        return 1

    try:
        report = audit_citations_text(
            text,
            offline=offline,
            as_of_date=as_of_date,
            source=source_label_out,
            client=client,
        )
    except DosLawApiError as exc:
        if args.json:
            _emit_json(
                runtime.stderr,
                {"ok": False, "error": _format_api_error(exc, redact)},
                redact,
            )
        else:
            _emit_line(
                runtime.stderr,
                f"Audit citations failed (HTTP {exc.status}): {exc}",
                redact,
            )
        return 1
    except Exception as exc:
        if args.json:
            _emit_json(
                runtime.stderr,
                {"ok": False, "error": {"message": redact(str(exc))}},
                redact,
            )
        else:
            _emit_line(runtime.stderr, f"Audit citations failed: {exc}", redact)
        return 1

    if args.json:
        _emit_json(runtime.stdout, report.to_dict(), redact)
    else:
        for line in format_audit_report(report).splitlines():
            _emit_line(runtime.stdout, line, redact)

    if not offline and args.fail_on_invalid and report.summary.invalid > 0:
        return 1
    return 0


def _handle_verify_webhook(args: argparse.Namespace, runtime: CliRuntime) -> int:
    if not args.secret_env.strip():
        _emit_line(
            runtime.stderr,
            "Error: --secret-env must be a non-empty environment variable name.",
            create_redactor(),
        )
        return 1

    raw_secret = runtime.env.get(args.secret_env)
    redact = create_redactor(raw_secret)

    if args.tolerance < 0:
        _emit_line(
            runtime.stderr, "Error: --tolerance must be a non-negative integer.", redact
        )
        return 1

    if raw_secret is None:
        _emit_line(
            runtime.stderr,
            f"Error: environment variable {args.secret_env} is not set.",
            redact,
        )
        return 1

    if args.body is not None:
        raw_body: bytes = args.body.encode("utf-8")
    else:
        try:
            raw_body = Path(args.body_file).read_bytes()
        except OSError as exc:
            _emit_line(
                runtime.stderr,
                f"Error: unable to read --body-file '{args.body_file}': {exc}",
                redact,
            )
            return 1

    delivery_id_supplied = args.delivery_id is not None
    delivery_id = args.delivery_id if delivery_id_supplied else _SYNTHETIC_DELIVERY_ID

    now_sec = runtime.now_seconds() if runtime.now_seconds is not None else None
    result = verify_webhook_signature(
        secret=raw_secret,
        raw_body=raw_body,
        headers={
            HEADER_SIGNATURE: args.signature,
            HEADER_TIMESTAMP: args.timestamp,
            HEADER_DELIVERY_ID: delivery_id,
        },
        tolerance_seconds=args.tolerance,
        now_seconds=now_sec,
    )

    payload: dict[str, Any] = {"valid": result.valid}
    if result.timestamp is not None:
        payload["timestamp"] = result.timestamp
    if delivery_id_supplied and result.delivery_id is not None:
        payload["delivery_id"] = result.delivery_id
    if result.code is not None:
        payload["code"] = result.code
    if result.reason is not None:
        payload["reason"] = result.reason

    if args.json:
        _emit_json(runtime.stdout, payload, redact)
    elif result.valid:
        suffix = (
            f", delivery_id={result.delivery_id}"
            if delivery_id_supplied and result.delivery_id
            else ""
        )
        _emit_line(
            runtime.stdout,
            f"Webhook signature VALID (timestamp={result.timestamp}{suffix}).",
            redact,
        )
    else:
        _emit_line(
            runtime.stderr,
            f"Webhook signature INVALID ({result.code}: {result.reason}).",
            redact,
        )

    return 0 if result.valid else 1


def _handle_init(args: argparse.Namespace, runtime: CliRuntime) -> int:
    raw_env_secrets = (
        runtime.env.get(DEFAULT_API_KEY_ENV),
        runtime.env.get(DEFAULT_WEBHOOK_SECRET_ENV),
    )
    env_secrets_set: set[str] = set()
    for secret in raw_env_secrets:
        if not secret:
            continue
        for candidate in (secret, secret.strip()):
            if len(candidate) >= 6:
                env_secrets_set.add(candidate)
    env_secrets = sorted(env_secrets_set, key=len, reverse=True)

    redact = create_redactor(
        runtime.env.get(DEFAULT_API_KEY_ENV),
        runtime.env.get(DEFAULT_WEBHOOK_SECRET_ENV),
    )

    def _redact_init_text(text: str) -> str:
        result = text
        for secret in env_secrets:
            result = result.replace(secret, "[REDACTED]")
        result = re.sub(r"dos_sk_[A-Za-z0-9_-]{8,}", "dos_sk_[REDACTED]", result)
        result = re.sub(r"whsec_[A-Za-z0-9_-]{8,}", "whsec_[REDACTED]", result)
        result = re.sub(
            r"""Bearer\s+(?!\$\{|\{)[^\s"',;\\]+""",
            "Bearer [REDACTED]",
            result,
            flags=re.IGNORECASE,
        )
        return result

    def _emit_init_json(payload: dict[str, Any]) -> None:
        _emit_json(runtime.stdout, payload, _redact_init_text)

    list_mode = bool(getattr(args, "list_clients", False))
    dry_run = bool(getattr(args, "dry_run", False))
    format_flag = getattr(args, "format", None)

    if format_flag is not None and not str(format_flag).strip():
        _emit_line(
            runtime.stderr,
            "Error: init --format requires a non-empty value.",
            redact,
        )
        return 1

    if list_mode:
        if args.client:
            _emit_line(
                runtime.stderr,
                f'Error: --list cannot be combined with a <client> argument ("{args.client}").',
                redact,
            )
            return 1
        if args.write is not None or args.force or dry_run:
            _emit_line(
                runtime.stderr,
                "Error: --list cannot be combined with --write, --dry-run, or --force.",
                redact,
            )
            return 1
        list_fmt = format_flag if format_flag is not None else "text"
        if list_fmt not in ("text", "json"):
            _emit_line(
                runtime.stderr,
                f'Error: --format for --list must be "text" or "json" (got "{list_fmt}").',
                redact,
            )
            return 1
        entries = []
        for client_name in SUPPORTED_INIT_CLIENTS:
            tmpl = get_connector_template(client_name)
            entries.append(
                {
                    "client": tmpl.client,
                    "label": tmpl.label,
                    "format": tmpl.format,
                    "config_file": tmpl.config_file_name,
                    "default_path": tmpl.default_path,
                    "supports_merge": tmpl.format == "json"
                    and tmpl.merge_kind != "none",
                }
            )
        if list_fmt == "json":
            _emit_json(
                runtime.stdout,
                {
                    "ok": True,
                    "count": len(entries),
                    "clients": entries,
                },
                redact,
            )
        else:
            for entry in entries:
                _emit_line(
                    runtime.stdout,
                    f"{entry['client']} ({entry['format']}) -> {entry['default_path']}",
                    redact,
                )
        return 0

    client = args.client
    if not client:
        supported = ", ".join(SUPPORTED_INIT_CLIENTS)
        _emit_line(
            runtime.stderr,
            f"Error: init requires a <client> argument ({supported}) or --list.",
            redact,
        )
        return 1

    if not is_init_client(client):
        supported = ", ".join(SUPPORTED_INIT_CLIENTS)
        _emit_line(
            runtime.stderr,
            f'Error: unknown client "{client}". Supported clients: {supported}.',
            redact,
        )
        return 1

    template = get_connector_template(client)

    if format_flag is not None:
        if format_flag not in ("raw", "text", "json", "toml", "yaml"):
            _emit_line(
                runtime.stderr,
                f'Error: unsupported --format "{format_flag}". Supported values: raw, text, json, toml, yaml.',
                redact,
            )
            return 1
        if format_flag in ("toml", "yaml") and format_flag != template.format:
            _emit_line(
                runtime.stderr,
                f'Error: client "{client}" uses format "{template.format}" (not "{format_flag}"). Use --format raw or --format json.',
                redact,
            )
            return 1

    if args.write is None:
        if dry_run:
            _emit_init_json(
                {
                    "ok": True,
                    "dry_run": True,
                    "client": client,
                    "format": template.format,
                    "action": "preview",
                    "path": template.default_path,
                    "content": template.content,
                }
            )
            return 0
        if format_flag == "json":
            _emit_init_json(
                {
                    "ok": True,
                    "client": client,
                    "label": template.label,
                    "format": template.format,
                    "config_file": template.config_file_name,
                    "default_path": template.default_path,
                    "supports_merge": template.format == "json"
                    and template.merge_kind != "none",
                    "content": template.content,
                }
            )
            return 0
        runtime.stdout.write(template.content)
        return 0

    target_raw = str(args.write)
    if not target_raw.strip():
        _emit_line(
            runtime.stderr,
            "Error: init --write requires a non-empty file path.",
            redact,
        )
        return 1

    target = Path(target_raw)
    is_non_mergeable = template.format != "json" or template.merge_kind == "none"
    try:
        if target.exists():
            if target.is_dir():
                _emit_line(
                    runtime.stderr,
                    f"Error: target path is a directory: {target_raw}.",
                    redact,
                )
                return 1
            if not args.force:
                if template.format == "toml":
                    _emit_line(
                        runtime.stderr,
                        f"Error: target file already exists: {target_raw}. TOML config cannot be merged automatically; re-run with --force to overwrite.",
                        redact,
                    )
                elif template.format == "yaml":
                    _emit_line(
                        runtime.stderr,
                        f"Error: target file already exists: {target_raw}. YAML config cannot be merged automatically; re-run with --force to overwrite.",
                        redact,
                    )
                else:
                    _emit_line(
                        runtime.stderr,
                        f'Error: target file already exists: {target_raw}. Re-run with --force to merge the "dos-law" entry without removing existing servers.',
                        redact,
                    )
                return 1

            if is_non_mergeable:
                if dry_run:
                    _emit_init_json(
                        {
                            "ok": True,
                            "dry_run": True,
                            "client": client,
                            "format": template.format,
                            "action": "would_overwrite",
                            "path": target_raw,
                            "content": template.content,
                        }
                    )
                    return 0
                target.write_text(template.content, encoding="utf-8")
                _emit_json(
                    runtime.stdout,
                    {
                        "ok": True,
                        "client": client,
                        "format": template.format,
                        "action": "overwritten",
                        "path": target_raw,
                    },
                    redact,
                )
                return 0

            existing_raw = target.read_text(encoding="utf-8")
            merged = merge_connector_json(client, existing_raw)
            if dry_run:
                _emit_init_json(
                    {
                        "ok": True,
                        "dry_run": True,
                        "client": client,
                        "format": template.format,
                        "action": "would_merge",
                        "path": target_raw,
                        "content": merged,
                    }
                )
                return 0
            target.write_text(merged, encoding="utf-8")
            _emit_json(
                runtime.stdout,
                {
                    "ok": True,
                    "client": client,
                    "format": template.format,
                    "action": "merged",
                    "path": target_raw,
                },
                redact,
            )
            return 0

        if dry_run:
            _emit_init_json(
                {
                    "ok": True,
                    "dry_run": True,
                    "client": client,
                    "format": template.format,
                    "action": "would_create",
                    "path": target_raw,
                    "content": template.content,
                }
            )
            return 0

        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(template.content, encoding="utf-8")
        _emit_json(
            runtime.stdout,
            {
                "ok": True,
                "client": client,
                "format": template.format,
                "action": "created",
                "path": target_raw,
            },
            redact,
        )
        return 0
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        _emit_line(runtime.stderr, f"init failed: {exc}", redact)
        return 1


def _handle_mcp_proxy(args: argparse.Namespace, runtime: CliRuntime) -> int:
    api_key_env = args.api_key_env
    if not api_key_env.strip():
        _emit_line(
            runtime.stderr,
            "Error: --api-key-env requires a non-empty environment variable name.",
            create_redactor(runtime.env.get(DEFAULT_API_KEY_ENV)),
        )
        return 1

    raw_api_key = runtime.env.get(api_key_env)
    redact = create_redactor(raw_api_key, runtime.env.get(DEFAULT_API_KEY_ENV))

    if not raw_api_key or not raw_api_key.strip():
        _emit_line(
            runtime.stderr,
            f"Error: environment variable {api_key_env} is not set.",
            redact,
        )
        return 1

    if not _validate_url_flag(args.endpoint, "--endpoint", runtime.stderr, redact):
        return 1

    if not _validate_positive_timeout(
        args.timeout_ms, runtime.stderr, redact, flag_name="--timeout-ms"
    ):
        return 1

    try:
        run_mcp_proxy(
            api_key=raw_api_key,
            endpoint=args.endpoint,
            timeout_ms=args.timeout_ms,
            stdin=runtime.stdin,
            stdout=runtime.stdout,
            stderr=runtime.stderr,
            transport=runtime.transport,
        )
        return 0
    except Exception as exc:
        _emit_line(runtime.stderr, f"MCP proxy failed: {exc}", redact)
        return 1


def _handle_mcp_test(args: argparse.Namespace, runtime: CliRuntime) -> int:
    api_key_env = args.api_key_env
    if not api_key_env.strip():
        _emit_line(
            runtime.stderr,
            "Error: --api-key-env requires a non-empty environment variable name.",
            create_redactor(runtime.env.get(DEFAULT_API_KEY_ENV)),
        )
        return 1

    raw_api_key = runtime.env.get(api_key_env)
    redact = create_redactor(raw_api_key, runtime.env.get(DEFAULT_API_KEY_ENV))

    if not _validate_positive_timeout(
        args.timeout_ms, runtime.stderr, redact, flag_name="--timeout-ms"
    ):
        return 1

    tool_name: str | None = args.tool
    if tool_name is not None and not tool_name.strip():
        _emit_line(
            runtime.stderr,
            "Error: --tool must be a non-empty tool name.",
            redact,
        )
        return 1

    parsed_tool_args: dict[str, Any] | None = None
    if args.args is not None:
        try:
            decoded = json.loads(args.args)
        except json.JSONDecodeError as exc:
            _emit_line(
                runtime.stderr,
                f"Error: --args must be valid JSON: {exc}",
                redact,
            )
            return 1
        if not isinstance(decoded, dict):
            _emit_line(
                runtime.stderr,
                "Error: --args must be a JSON object (e.g., '{\"query\": \"hóa đơn điện tử\"}').",
                redact,
            )
            return 1
        parsed_tool_args = decoded

    if not args.mock:
        if not _validate_url_flag(args.endpoint, "--endpoint", runtime.stderr, redact):
            return 1
        if not raw_api_key or not raw_api_key.strip():
            _emit_line(
                runtime.stderr,
                f"Error: environment variable {api_key_env} is not set (pass --mock for offline mode).",
                redact,
            )
            return 1

    try:
        report = run_mcp_test(
            api_key=raw_api_key,
            endpoint=args.endpoint,
            tool=tool_name.strip() if isinstance(tool_name, str) else None,
            tool_args=parsed_tool_args,
            run_all=bool(args.all),
            mock=bool(args.mock),
            timeout_ms=args.timeout_ms,
            transport=None if args.mock else runtime.transport,
            extra_secrets=(runtime.env.get(DEFAULT_API_KEY_ENV),),
        )
    except Exception as exc:
        _emit_line(runtime.stderr, f"MCP test failed: {exc}", redact)
        return 1

    if args.json:
        _emit_json(runtime.stdout, report, redact)
    else:
        _emit_line(
            runtime.stdout,
            format_mcp_test_report(report, redact=redact),
            redact,
        )
    return 0 if report["ok"] else 1


def _resolve_optional_query_arg(
    positional: str | None,
    flag_value: str | None,
    *,
    max_length: int,
    stderr: TextIO,
    redact: Callable[[str], str],
) -> tuple[bool, str | None]:
    if positional is not None and flag_value is not None:
        _emit_line(
            stderr,
            "Error: pass either positional <query> or --query, not both.",
            redact,
        )
        return False, None
    raw = positional if positional is not None else flag_value
    if raw is None:
        return True, None
    cleaned = raw.strip()
    if not cleaned or len(cleaned) > max_length:
        _emit_line(
            stderr,
            f"Error: query must be between 1 and {max_length} characters after trimming.",
            redact,
        )
        return False, None
    return True, cleaned


_ASCII_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]")
_SAFE_DEFAULT_DOCX_FILENAME_RE = re.compile(
    r"^[A-Za-z0-9][A-Za-z0-9._-]{0,199}\.docx$", re.ASCII
)


def _strip_terminal_control_chars(value: Any) -> str:
    return _ASCII_CONTROL_RE.sub("", str(value))


def _format_template_detail(
    detail: Mapping[str, Any],
    stdout: TextIO,
    redact: Callable[[str], str],
) -> None:
    title = detail.get("title") or "(untitled)"
    template_id = detail.get("id") or ""
    status = detail.get("effectiveness_status") or "unknown"
    source_type = detail.get("source_type") or ""
    form_code = detail.get("form_code")
    header = f"{title} [{status}, {source_type}]"
    if form_code:
        header = f"{title} ({form_code}) [{status}, {source_type}]"
    _emit_line(stdout, header, redact)
    meta_parts = [f"ID: {template_id}"]
    if detail.get("as_of_date"):
        meta_parts.append(f"As of: {detail['as_of_date']}")
    if detail.get("domain"):
        meta_parts.append(f"Domain: {detail['domain']}")
    if detail.get("category"):
        meta_parts.append(f"Category: {_strip_terminal_control_chars(detail['category'])}")
    if detail.get("language"):
        meta_parts.append(f"Language: {_strip_terminal_control_chars(detail['language'])}")
    if detail.get("issuing_body"):
        meta_parts.append(f"Issuer: {detail['issuing_body']}")
    _emit_line(stdout, " | ".join(meta_parts), redact)

    if detail.get("summary"):
        _emit_line(
            stdout,
            f"Summary: {_strip_terminal_control_chars(detail['summary'])}",
            redact,
        )

    basis_parts: list[str] = []
    if detail.get("legal_basis_doc_number"):
        basis_parts.append(str(detail["legal_basis_doc_number"]))
    if detail.get("legal_basis_doc_uri"):
        basis_parts.append(f"({detail['legal_basis_doc_uri']})")
    if basis_parts:
        _emit_line(stdout, f"Legal basis: {' '.join(basis_parts)}", redact)

    file_parts: list[str] = []
    if detail.get("file_name"):
        file_parts.append(str(detail["file_name"]))
    if detail.get("file_type"):
        file_parts.append(f"[{detail['file_type']}]")
    if file_parts:
        _emit_line(stdout, f"File: {' '.join(file_parts)}", redact)

    if detail.get("download_url"):
        _emit_line(stdout, f"Download: {detail['download_url']}", redact)
    docx_download_path = detail.get("docx_download_path")
    if isinstance(docx_download_path, str) and is_valid_docx_download_path(
        docx_download_path
    ):
        _emit_line(stdout, f"DOCX Export: {docx_download_path.strip()}", redact)
    if detail.get("source_url"):
        _emit_line(stdout, f"Source: {detail['source_url']}", redact)

    legal_bases = detail.get("legal_bases")
    if isinstance(legal_bases, list) and legal_bases:
        _emit_line(stdout, f"Legal bases ({len(legal_bases)}):", redact)
        for basis in legal_bases:
            if not isinstance(basis, Mapping):
                continue
            b_num = basis.get("doc_number") or basis.get("doc_uri") or "-"
            b_uri = basis.get("doc_uri") or ""
            b_status = basis.get("effectiveness_status") or "unknown"
            b_title = basis.get("doc_title")
            suffix = f" — {b_title}" if b_title else ""
            _emit_line(
                stdout,
                f"  - {b_num} ({b_uri}) [{b_status}]{suffix}",
                redact,
            )

    preview = detail.get("preview_text")
    if isinstance(preview, str) and preview.strip():
        compact = " ".join(preview.split())
        snippet = compact if len(compact) <= 280 else compact[:277] + "..."
        _emit_line(stdout, f"Preview: {snippet}", redact)


def _handle_templates(args: argparse.Namespace, runtime: CliRuntime) -> int:
    raw_api_key, _, _ = _resolve_api_key(
        explicit_api_key=args.api_key,
        api_key_env=args.api_key_env,
        env=runtime.env,
    )
    redact = create_redactor(raw_api_key, runtime.env.get(DEFAULT_API_KEY_ENV))

    mode_count = sum(
        1
        for flag in (args.validate_id, args.check_url, args.template_id, args.docx_id)
        if flag is not None
    )
    if mode_count > 1:
        _emit_line(
            runtime.stderr,
            "Error: --validate-id, --check-url, --id, and --docx are mutually exclusive.",
            redact,
        )
        return 1

    if args.docx_id is None and (args.out_path is not None or args.force):
        _emit_line(
            runtime.stderr,
            "Error: --out and --force can only be used with --docx.",
            redact,
        )
        return 1

    # Zero-network offline validator: --validate-id
    if args.validate_id is not None:
        raw_id = str(args.validate_id)
        valid = is_valid_template_id(raw_id)
        normalized = raw_id.strip()
        source_type: str | None = None
        if valid:
            if normalized.startswith("proc:"):
                source_type = "procedure_attachment"
            elif normalized.startswith("app:"):
                source_type = "statutory_appendix"
            else:
                source_type = "curated_contract"
        payload: dict[str, Any] = {
            "valid": valid,
            "id": normalized if valid else raw_id,
        }
        if valid:
            payload["source_type"] = source_type
        else:
            payload["reason"] = (
                "Template ID must match proc:<id>, app:<version_id> (5..200 chars), "
                "or curated:<slug> (^curated:[a-z0-9]+(?:-[a-z0-9]+)*$, 9..128 chars)."
            )
        if args.json:
            _emit_json(runtime.stdout, payload, redact)
        elif valid:
            _emit_line(
                runtime.stdout,
                f"Template ID VALID: {normalized} ({source_type})",
                redact,
            )
        else:
            _emit_line(
                runtime.stderr,
                f"Template ID INVALID: {raw_id} ({payload['reason']})",
                redact,
            )
        return 0 if valid else 1

    # Zero-network offline validator: --check-url
    if args.check_url is not None:
        raw_url = str(args.check_url)
        sanitized = sanitize_official_gov_download_url(raw_url)
        valid = sanitized is not None
        url_payload: dict[str, Any] = {
            "valid": valid,
            "url": raw_url,
            "sanitized_url": sanitized,
        }
        if not valid:
            url_payload["reason"] = (
                "URL must use https:// (port 443) on an official Vietnamese government host "
                "(*.gov.vn, vbpl.vn, *.vbpl.vn, quochoi.vn, *.quochoi.vn) without credentials or control characters."
            )
        if args.json:
            _emit_json(runtime.stdout, url_payload, redact)
        elif valid:
            _emit_line(
                runtime.stdout,
                f"Official download URL VALID: {sanitized}",
                redact,
            )
        else:
            _emit_line(
                runtime.stderr,
                f"Official download URL REJECTED: {raw_url} ({url_payload['reason']})",
                redact,
            )
        return 0 if valid else 1

    # Network modes: validate URL, timeout, as-of date, and mode-specific params
    if not _validate_url_flag(args.base_url, "--base-url", runtime.stderr, redact):
        return 1
    if not _validate_positive_timeout(args.timeout, runtime.stderr, redact):
        return 1

    as_of_date: str | None = None
    if args.as_of_date is not None:
        parsed_date = parse_iso_date(args.as_of_date)
        if parsed_date is None:
            _emit_line(
                runtime.stderr,
                f'Error: --as-of must be a valid YYYY-MM-DD date (got "{args.as_of_date}").',
                redact,
            )
            return 1
        as_of_date = parsed_date

    # DOCX download mode: --docx
    if args.docx_id is not None:
        docx_incompatible = [
            name
            for name, val in (
                ("<query>", args.query),
                ("--query", args.query_flag),
                ("--source-type", args.source_type),
                ("--status", args.status),
                ("--domain", args.domain),
                ("--as-of", args.as_of_date),
                ("--page", args.page),
                ("--limit", args.limit),
            )
            if val is not None
        ]
        if docx_incompatible:
            _emit_line(
                runtime.stderr,
                f"Error: --docx cannot be combined with list/detail filters ({', '.join(docx_incompatible)}).",
                redact,
            )
            return 1
        if not is_valid_curated_template_id(args.docx_id):
            _emit_line(
                runtime.stderr,
                f'Error: invalid --docx "{args.docx_id}". Expected ^curated:[a-z0-9]+(?:-[a-z0-9]+)*$ (9..128 chars).',
                redact,
            )
            return 1
        explicit_out: Path | None = None
        if args.out_path is not None:
            raw_out = str(args.out_path).strip()
            if not raw_out:
                _emit_line(
                    runtime.stderr,
                    "Error: --out must be a non-empty file path.",
                    redact,
                )
                return 1
            explicit_out = Path(raw_out)
            if explicit_out.exists():
                if explicit_out.is_dir():
                    _emit_line(
                        runtime.stderr,
                        f"Error: output path is a directory: {raw_out}.",
                        redact,
                    )
                    return 1
                if not args.force:
                    _emit_line(
                        runtime.stderr,
                        f"Error: output file already exists: {raw_out}. Re-run with --force to overwrite.",
                        redact,
                    )
                    return 1
        api_key = _require_api_key_for_query(
            explicit_api_key=args.api_key,
            api_key_env=args.api_key_env,
            runtime=runtime,
            redact=redact,
        )
        if api_key is None:
            return 1
        validated_docx_id = args.docx_id.strip()
        base_url = args.base_url.rstrip("/")
        effective_transport = runtime.transport or _safe_cli_transport
        try:
            client = DosLawClient(
                api_key=api_key,
                base_url=base_url,
                timeout=args.timeout,
                transport=effective_transport,
            )
            result = client.download_template_docx(validated_docx_id)
        except DosLawApiError as exc:
            if args.json:
                _emit_json(
                    runtime.stderr,
                    {"ok": False, "error": _format_api_error(exc, redact)},
                    redact,
                )
            else:
                _emit_line(
                    runtime.stderr,
                    f"Templates DOCX download failed (HTTP {exc.status}): {exc}",
                    redact,
                )
            return 1
        except Exception as exc:
            if args.json:
                _emit_json(
                    runtime.stderr,
                    {"ok": False, "error": {"message": redact(str(exc))}},
                    redact,
                )
            else:
                _emit_line(
                    runtime.stderr,
                    f"Templates DOCX download failed: {exc}",
                    redact,
                )
            return 1

        default_name = (
            result.filename
            if isinstance(result.filename, str)
            and _SAFE_DEFAULT_DOCX_FILENAME_RE.fullmatch(result.filename)
            else f"{validated_docx_id.removeprefix('curated:')}.docx"
        )
        target = explicit_out if explicit_out is not None else Path(default_name)
        try:
            if target.exists() and target.is_dir():
                _emit_line(
                    runtime.stderr,
                    f"Error: output path is a directory: {target}.",
                    redact,
                )
                return 1
            if target.parent != Path("."):
                target.parent.mkdir(parents=True, exist_ok=True)
            if args.force:
                tmp_path: str | None = None
                try:
                    with tempfile.NamedTemporaryFile(
                        mode="wb",
                        delete=False,
                        dir=str(target.parent),
                        prefix=".dos-law-docx-",
                        suffix=".tmp",
                    ) as tmp_file:
                        tmp_path = tmp_file.name
                        tmp_file.write(result.data)
                        tmp_file.flush()
                    os.replace(tmp_path, target)
                    tmp_path = None
                finally:
                    if tmp_path is not None:
                        with contextlib.suppress(OSError):
                            os.unlink(tmp_path)
            else:
                try:
                    with open(target, "xb") as fh:
                        fh.write(result.data)
                except FileExistsError:
                    _emit_line(
                        runtime.stderr,
                        f"Error: output file already exists: {target}. Re-run with --force to overwrite.",
                        redact,
                    )
                    return 1
        except OSError as exc:
            if args.json:
                _emit_json(
                    runtime.stderr,
                    {"ok": False, "error": {"message": redact(str(exc))}},
                    redact,
                )
            else:
                _emit_line(
                    runtime.stderr,
                    f"Templates DOCX write failed: {exc}",
                    redact,
                )
            return 1

        docx_payload: dict[str, Any] = {
            "ok": True,
            "id": validated_docx_id,
            "path": str(target),
            "bytes": len(result.data),
            "content_type": result.content_type,
            "content_disposition": result.content_disposition,
            "filename": result.filename,
            "request_id": result.request_id,
        }
        if args.json:
            _emit_json(runtime.stdout, docx_payload, redact)
        else:
            _emit_line(
                runtime.stdout,
                f"Downloaded {validated_docx_id} ({len(result.data)} bytes) -> {target}",
                redact,
            )
        return 0

    # Detail mode: --id
    if args.template_id is not None:
        list_only_used = [
            name
            for name, val in (
                ("<query>", args.query),
                ("--query", args.query_flag),
                ("--source-type", args.source_type),
                ("--status", args.status),
                ("--domain", args.domain),
                ("--page", args.page),
                ("--limit", args.limit),
            )
            if val is not None
        ]
        if list_only_used:
            _emit_line(
                runtime.stderr,
                f"Error: --id cannot be combined with list filters ({', '.join(list_only_used)}).",
                redact,
            )
            return 1
        if not is_valid_template_id(args.template_id):
            _emit_line(
                runtime.stderr,
                f'Error: invalid --id "{args.template_id}". Expected proc:<id>, app:<version_id> (5..200 chars), or curated:<slug> (9..128 chars).',
                redact,
            )
            return 1
        api_key = _require_api_key_for_query(
            explicit_api_key=args.api_key,
            api_key_env=args.api_key_env,
            runtime=runtime,
            redact=redact,
        )
        if api_key is None:
            return 1
        base_url = args.base_url.rstrip("/")
        effective_transport = runtime.transport or _safe_cli_transport
        try:
            client = DosLawClient(
                api_key=api_key,
                base_url=base_url,
                timeout=args.timeout,
                transport=effective_transport,
            )
            detail = client.get_template_by_id(
                args.template_id.strip(), as_of_date=as_of_date
            )
        except DosLawApiError as exc:
            if args.json:
                _emit_json(
                    runtime.stderr,
                    {"ok": False, "error": _format_api_error(exc, redact)},
                    redact,
                )
            else:
                _emit_line(
                    runtime.stderr,
                    f"Templates detail request failed (HTTP {exc.status}): {exc}",
                    redact,
                )
            return 1
        except Exception as exc:
            if args.json:
                _emit_json(
                    runtime.stderr,
                    {"ok": False, "error": {"message": redact(str(exc))}},
                    redact,
                )
            else:
                _emit_line(
                    runtime.stderr, f"Templates detail request failed: {exc}", redact
                )
            return 1

        if args.json:
            _emit_json(runtime.stdout, detail, redact)
            return 0
        _format_template_detail(
            detail if isinstance(detail, Mapping) else {}, runtime.stdout, redact
        )
        return 0

    # List/query mode
    ok_q, cleaned_q = _resolve_optional_query_arg(
        args.query,
        args.query_flag,
        max_length=200,
        stderr=runtime.stderr,
        redact=redact,
    )
    if not ok_q:
        return 1

    cleaned_domain: str | None = None
    if args.domain is not None:
        cleaned_domain = args.domain.strip()
        if not cleaned_domain or len(cleaned_domain) > 160:
            _emit_line(
                runtime.stderr,
                "Error: --domain must be between 1 and 160 characters after trimming.",
                redact,
            )
            return 1

    if args.page is not None and (args.page < 1 or args.page > 1000):
        _emit_line(
            runtime.stderr,
            "Error: --page must be an integer between 1 and 1000.",
            redact,
        )
        return 1
    if args.limit is not None and (args.limit < 1 or args.limit > 100):
        _emit_line(
            runtime.stderr,
            "Error: --limit must be an integer between 1 and 100.",
            redact,
        )
        return 1

    api_key = _require_api_key_for_query(
        explicit_api_key=args.api_key,
        api_key_env=args.api_key_env,
        runtime=runtime,
        redact=redact,
    )
    if api_key is None:
        return 1

    base_url = args.base_url.rstrip("/")
    effective_transport = runtime.transport or _safe_cli_transport
    try:
        client = DosLawClient(
            api_key=api_key,
            base_url=base_url,
            timeout=args.timeout,
            transport=effective_transport,
        )
        output = client.list_templates(
            q=cleaned_q,
            domain=cleaned_domain,
            source_type=args.source_type,
            status=args.status,
            as_of_date=as_of_date,
            page=args.page,
            limit=args.limit,
        )
    except DosLawApiError as exc:
        if args.json:
            _emit_json(
                runtime.stderr,
                {"ok": False, "error": _format_api_error(exc, redact)},
                redact,
            )
        else:
            _emit_line(
                runtime.stderr,
                f"Templates request failed (HTTP {exc.status}): {exc}",
                redact,
            )
        return 1
    except Exception as exc:
        if args.json:
            _emit_json(
                runtime.stderr,
                {"ok": False, "error": {"message": redact(str(exc))}},
                redact,
            )
        else:
            _emit_line(runtime.stderr, f"Templates request failed: {exc}", redact)
        return 1

    if args.json:
        _emit_json(runtime.stdout, output, redact)
        return 0

    items = output.get("items", []) if isinstance(output, Mapping) else []
    pagination = output.get("pagination", {}) if isinstance(output, Mapping) else {}
    as_of = output.get("as_of_date", "") if isinstance(output, Mapping) else ""
    page = pagination.get("page", 1) if isinstance(pagination, Mapping) else 1
    total_pages = (
        pagination.get("total_pages", 1) if isinstance(pagination, Mapping) else 1
    )
    total = (
        pagination.get("total", len(items))
        if isinstance(pagination, Mapping)
        else len(items)
    )
    _emit_line(
        runtime.stdout,
        f"Templates (as of {as_of or 'latest'}) — page {page}/{total_pages} ({total} total)",
        redact,
    )
    counts = output.get("counts_by_source") if isinstance(output, Mapping) else None
    if isinstance(counts, Mapping):
        source_parts = [f"all={counts.get('all', 0)}"]
        if "curated_contract" in counts:
            source_parts.append(f"curated_contract={counts.get('curated_contract', 0)}")
        source_parts.append(f"procedure={counts.get('procedure', 0)}")
        source_parts.append(f"appendix={counts.get('appendix', 0)}")
        _emit_line(
            runtime.stdout,
            f"Sources: {', '.join(source_parts)}",
            redact,
        )
    if not items:
        _emit_line(runtime.stdout, "No templates matched the filters.", redact)
        return 0
    for idx, item in enumerate(items, start=1):
        if not isinstance(item, Mapping):
            continue
        title = item.get("title") or "(untitled)"
        form_code = item.get("form_code")
        status = item.get("effectiveness_status") or "unknown"
        source_type = item.get("source_type") or ""
        label = f"{title} ({form_code})" if form_code else str(title)
        _emit_line(
            runtime.stdout,
            f"{idx}. {label} [{status}, {source_type}]",
            redact,
        )
        tid = item.get("id") or ""
        domain = item.get("domain") or "-"
        basis = (
            item.get("legal_basis_doc_number")
            or item.get("legal_basis_doc_uri")
            or "-"
        )
        file_type = item.get("file_type") or "-"
        _emit_line(
            runtime.stdout,
            f"   ID: {tid} | Domain: {domain} | Basis: {basis} | Type: {file_type}",
            redact,
        )
        if item.get("download_url"):
            _emit_line(runtime.stdout, f"   Download: {item['download_url']}", redact)
    return 0


def _format_precedent_detail(
    detail: Mapping[str, Any],
    stdout: TextIO,
    redact: Callable[[str], str],
) -> None:
    number = detail.get("precedent_number") or ""
    title = detail.get("title") or "(untitled)"
    status = detail.get("status") or "unknown"
    domain = detail.get("domain_slug") or "-"
    header = f"{number} — {title} [{status}, {domain}]" if number else f"{title} [{status}, {domain}]"
    _emit_line(stdout, header, redact)
    meta_parts = [f"Slug: {detail.get('slug', '')}"]
    if detail.get("decision_number"):
        meta_parts.append(f"Decision: {detail['decision_number']}")
    if detail.get("promulgated_date"):
        meta_parts.append(f"Promulgated: {detail['promulgated_date']}")
    if detail.get("effective_date"):
        meta_parts.append(f"Effective: {detail['effective_date']}")
    _emit_line(stdout, " | ".join(meta_parts), redact)
    if detail.get("legal_issue"):
        _emit_line(stdout, f"Issue: {detail['legal_issue']}", redact)
    if detail.get("situation_summary"):
        _emit_line(stdout, f"Situation: {detail['situation_summary']}", redact)
    if detail.get("legal_solution"):
        _emit_line(stdout, f"Solution: {detail['legal_solution']}", redact)
    if detail.get("source_url"):
        _emit_line(stdout, f"Source: {detail['source_url']}", redact)
    legal_bases = detail.get("legal_bases")
    if isinstance(legal_bases, list) and legal_bases:
        _emit_line(stdout, f"Legal bases ({len(legal_bases)}):", redact)
        for basis in legal_bases:
            if not isinstance(basis, Mapping):
                continue
            cite = basis.get("citation_text") or "-"
            uri = basis.get("node_uri") or basis.get("doc_uri")
            suffix = f" -> {uri}" if uri else ""
            _emit_line(stdout, f"  - {cite}{suffix}", redact)


def _handle_precedents(args: argparse.Namespace, runtime: CliRuntime) -> int:
    raw_api_key, _, _ = _resolve_api_key(
        explicit_api_key=args.api_key,
        api_key_env=args.api_key_env,
        env=runtime.env,
    )
    redact = create_redactor(raw_api_key, runtime.env.get(DEFAULT_API_KEY_ENV))

    if args.validate_slug is not None and args.slug is not None:
        _emit_line(
            runtime.stderr,
            "Error: --validate-slug and --slug are mutually exclusive.",
            redact,
        )
        return 1

    # Zero-network offline validator: --validate-slug
    if args.validate_slug is not None:
        raw_slug = str(args.validate_slug)
        valid = is_valid_case_law_slug(raw_slug)
        normalized = raw_slug.strip()
        payload: dict[str, Any] = {
            "valid": valid,
            "slug": normalized if valid else raw_slug,
        }
        if not valid:
            payload["reason"] = (
                "Slug must be a lowercase kebab-case ASCII string between 1 and 160 characters."
            )
        if args.json:
            _emit_json(runtime.stdout, payload, redact)
        elif valid:
            _emit_line(runtime.stdout, f"Case law slug VALID: {normalized}", redact)
        else:
            _emit_line(
                runtime.stderr,
                f"Case law slug INVALID: {raw_slug} ({payload['reason']})",
                redact,
            )
        return 0 if valid else 1

    # Network modes: validate URL, timeout, and reject unsupported --as-of
    if not _validate_url_flag(args.base_url, "--base-url", runtime.stderr, redact):
        return 1
    if not _validate_positive_timeout(args.timeout, runtime.stderr, redact):
        return 1

    if args.as_of_date is not None:
        _emit_line(
            runtime.stderr,
            "Error: --as-of is not supported by GET /case-law; use --year <YYYY> to filter by promulgation year.",
            redact,
        )
        return 1

    # Detail mode: --slug
    if args.slug is not None:
        list_only_used = [
            name
            for name, val in (
                ("<query>", args.query),
                ("--query", args.query_flag),
                ("--domain", args.domain),
                ("--status", args.status),
                ("--year", args.year),
                ("--doc-uri", args.doc_uri),
                ("--page", args.page),
                ("--limit", args.limit),
            )
            if val is not None
        ]
        if list_only_used:
            _emit_line(
                runtime.stderr,
                f"Error: --slug cannot be combined with list filters ({', '.join(list_only_used)}).",
                redact,
            )
            return 1
        if not is_valid_case_law_slug(args.slug):
            _emit_line(
                runtime.stderr,
                f'Error: invalid --slug "{args.slug}". Expected lowercase kebab-case ASCII string (1..160 chars).',
                redact,
            )
            return 1
        api_key = _require_api_key_for_query(
            explicit_api_key=args.api_key,
            api_key_env=args.api_key_env,
            runtime=runtime,
            redact=redact,
        )
        if api_key is None:
            return 1
        base_url = args.base_url.rstrip("/")
        effective_transport = runtime.transport or _safe_cli_transport
        try:
            client = DosLawClient(
                api_key=api_key,
                base_url=base_url,
                timeout=args.timeout,
                transport=effective_transport,
            )
            detail = client.get_case_law_precedent(args.slug.strip())
        except DosLawApiError as exc:
            if args.json:
                _emit_json(
                    runtime.stderr,
                    {"ok": False, "error": _format_api_error(exc, redact)},
                    redact,
                )
            else:
                _emit_line(
                    runtime.stderr,
                    f"Precedents detail request failed (HTTP {exc.status}): {exc}",
                    redact,
                )
            return 1
        except Exception as exc:
            if args.json:
                _emit_json(
                    runtime.stderr,
                    {"ok": False, "error": {"message": redact(str(exc))}},
                    redact,
                )
            else:
                _emit_line(
                    runtime.stderr, f"Precedents detail request failed: {exc}", redact
                )
            return 1

        if args.json:
            _emit_json(runtime.stdout, detail, redact)
            return 0
        _format_precedent_detail(
            detail if isinstance(detail, Mapping) else {}, runtime.stdout, redact
        )
        return 0

    # List/query mode
    ok_q, cleaned_q = _resolve_optional_query_arg(
        args.query,
        args.query_flag,
        max_length=300,
        stderr=runtime.stderr,
        redact=redact,
    )
    if not ok_q:
        return 1

    if args.year is not None and (args.year < 2000 or args.year > 2100):
        _emit_line(
            runtime.stderr,
            "Error: --year must be an integer between 2000 and 2100.",
            redact,
        )
        return 1

    cleaned_doc_uri: str | None = None
    if args.doc_uri is not None:
        candidate = args.doc_uri.strip()
        if not is_valid_document_uri(candidate):
            _emit_line(
                runtime.stderr,
                f'Error: --doc-uri must be a valid canonical ELI/AKN legal document URI (got "{args.doc_uri}").',
                redact,
            )
            return 1
        cleaned_doc_uri = candidate

    if args.page is not None and (args.page < 1 or args.page > 200):
        _emit_line(
            runtime.stderr,
            "Error: --page must be an integer between 1 and 200.",
            redact,
        )
        return 1
    if args.limit is not None and (args.limit < 1 or args.limit > 50):
        _emit_line(
            runtime.stderr,
            "Error: --limit must be an integer between 1 and 50.",
            redact,
        )
        return 1

    api_key = _require_api_key_for_query(
        explicit_api_key=args.api_key,
        api_key_env=args.api_key_env,
        runtime=runtime,
        redact=redact,
    )
    if api_key is None:
        return 1

    base_url = args.base_url.rstrip("/")
    effective_transport = runtime.transport or _safe_cli_transport
    try:
        client = DosLawClient(
            api_key=api_key,
            base_url=base_url,
            timeout=args.timeout,
            transport=effective_transport,
        )
        output = client.search_case_law_precedents(
            q=cleaned_q,
            domain=args.domain,
            status=args.status,
            year=args.year,
            doc_uri=cleaned_doc_uri,
            page=args.page,
            limit=args.limit,
        )
    except DosLawApiError as exc:
        if args.json:
            _emit_json(
                runtime.stderr,
                {"ok": False, "error": _format_api_error(exc, redact)},
                redact,
            )
        else:
            _emit_line(
                runtime.stderr,
                f"Precedents request failed (HTTP {exc.status}): {exc}",
                redact,
            )
        return 1
    except Exception as exc:
        if args.json:
            _emit_json(
                runtime.stderr,
                {"ok": False, "error": {"message": redact(str(exc))}},
                redact,
            )
        else:
            _emit_line(runtime.stderr, f"Precedents request failed: {exc}", redact)
        return 1

    if args.json:
        _emit_json(runtime.stdout, output, redact)
        return 0

    items = output.get("items", []) if isinstance(output, Mapping) else []
    page = output.get("page", 1) if isinstance(output, Mapping) else 1
    limit = output.get("limit", 20) if isinstance(output, Mapping) else 20
    total = output.get("total", len(items)) if isinstance(output, Mapping) else len(items)
    _emit_line(
        runtime.stdout,
        f"Precedents — page {page} (limit {limit}, {total} total)",
        redact,
    )
    if not items:
        _emit_line(runtime.stdout, "No case law precedents matched the filters.", redact)
        return 0
    for idx, item in enumerate(items, start=1):
        if not isinstance(item, Mapping):
            continue
        number = item.get("precedent_number") or ""
        title = item.get("title") or "(untitled)"
        status = item.get("status") or "unknown"
        domain = item.get("domain_slug") or "-"
        label = f"{number} — {title}" if number else str(title)
        _emit_line(
            runtime.stdout,
            f"{idx}. {label} [{status}, {domain}]",
            redact,
        )
        slug = item.get("slug") or ""
        promulgated = item.get("promulgated_date") or "-"
        effective = item.get("effective_date") or "-"
        _emit_line(
            runtime.stdout,
            f"   Slug: {slug} | Promulgated: {promulgated} | Effective: {effective}",
            redact,
        )
        issue = str(item.get("legal_issue") or "").strip()
        if issue:
            snippet = issue if len(issue) <= 220 else issue[:217] + "..."
            _emit_line(runtime.stdout, f"   Issue: {snippet}", redact)
    return 0


_HS_MOCK_AS_OF = "2026-12-21"
_HS_MOCK_UPDATED_AT = "2026-12-20T00:00:00.000Z"

_HS_MOCK_CATALOG: tuple[dict[str, Any], ...] = (
    {
        "code": "84713020",
        "code_formatted": "8471.30.20",
        "parent_code": "847130",
        "level": 8,
        "chapter": "84",
        "description_vi": "Máy tính xách tay kể cả notebook và subnotebook",
        "description_en": "Laptops including notebooks and subnotebooks",
        "unit_vi": "Cái/chiếc",
        "unit_en": "Unit",
        "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
        "source_url": "https://customs.gov.vn/index.jsp?pageId=5281",
        "valid_range": ["2023-07-15", None],
        "mfn_rate_pct": 0,
        "mfn_rate_text": "0%",
        "best_fta_regime": "ATIGA",
        "best_fta_rate_pct": 0,
        "best_fta_rate_text": "0%",
        "best_fta_co_form": "Form D",
        "updated_at": _HS_MOCK_UPDATED_AT,
    },
    {
        "code": "09012110",
        "code_formatted": "0901.21.10",
        "parent_code": "090121",
        "level": 8,
        "chapter": "09",
        "description_vi": "Cà phê đã rang, chưa khử chất caffein, chưa xay",
        "description_en": "Coffee, roasted, not decaffeinated, unground",
        "unit_vi": "Kg",
        "unit_en": "Kg",
        "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
        "source_url": "https://customs.gov.vn/index.jsp?pageId=5281",
        "valid_range": ["2023-07-15", None],
        "mfn_rate_pct": 30,
        "mfn_rate_text": "30%",
        "best_fta_regime": "EVFTA",
        "best_fta_rate_pct": 0,
        "best_fta_rate_text": "0%",
        "best_fta_co_form": "EUR.1 / REX",
        "updated_at": _HS_MOCK_UPDATED_AT,
    },
    {
        "code": "87032351",
        "code_formatted": "8703.23.51",
        "parent_code": "870323",
        "level": 8,
        "chapter": "87",
        "description_vi": "Xe ô tô chở người loại sedan, dung tích xi lanh trên 1.500 cc đến 2.000 cc",
        "description_en": "Motor cars (sedan), cylinder capacity > 1,500 cc to 2,000 cc",
        "unit_vi": "Chiếc",
        "unit_en": "Unit",
        "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
        "source_url": "https://customs.gov.vn/index.jsp?pageId=5281",
        "valid_range": ["2023-07-15", None],
        "mfn_rate_pct": 45,
        "mfn_rate_text": "45%",
        "best_fta_regime": "ATIGA",
        "best_fta_rate_pct": 0,
        "best_fta_rate_text": "0%",
        "best_fta_co_form": "Form D",
        "updated_at": _HS_MOCK_UPDATED_AT,
    },
)


def _format_hs_code_digits(code: str) -> str:
    if len(code) == 2:
        return code
    if len(code) == 4:
        return f"{code[:2]}.{code[2:4]}"
    if len(code) == 6:
        return f"{code[:4]}.{code[4:6]}"
    if len(code) == 8:
        return f"{code[:4]}.{code[4:6]}.{code[6:8]}"
    return code


def _round_half_up_int(value: float) -> int:
    return int(math.floor(value + 0.5))


def _build_mock_hs_search(
    *,
    q: str | None,
    chapter: str | None,
    level: int | None,
    as_of: str | None,
    page: int | None,
    limit: int | None,
) -> dict[str, Any]:
    q_lower = q.lower() if q is not None else None
    q_digits = re.sub(r"[. ]+", "", q) if q is not None else None
    filtered: list[dict[str, Any]] = []
    for item in _HS_MOCK_CATALOG:
        if chapter is not None and item["chapter"] != chapter:
            continue
        if level is not None and item["level"] != level:
            continue
        if q_lower is not None:
            hay = " ".join(
                [
                    str(item["code"]),
                    str(item["code_formatted"]),
                    str(item["description_vi"]),
                    str(item.get("description_en") or ""),
                ]
            ).lower()
            if q_lower not in hay and not (q_digits and q_digits in str(item["code"])):
                continue
        filtered.append(dict(item))
    eff_page = page if page is not None else 1
    eff_limit = limit if limit is not None else 20
    start = (eff_page - 1) * eff_limit
    return {
        "items": filtered[start : start + eff_limit],
        "total": len(filtered),
        "page": eff_page,
        "limit": eff_limit,
        "as_of": as_of or _HS_MOCK_AS_OF,
    }


def _build_mock_hs_rates(
    code: str, mfn_rate_pct: int, regime_filter: str | None
) -> list[dict[str, Any]]:
    all_rates: list[dict[str, Any]] = [
        {
            "id": f"rate-{code}-mfn",
            "hs_code": code,
            "regime": "MFN",
            "rate_pct": mfn_rate_pct,
            "rate_text": f"{mfn_rate_pct}%",
            "in_quota_rate_pct": None,
            "out_quota_rate_pct": None,
            "co_form": None,
            "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
            "source_url": "https://customs.gov.vn/index.jsp?pageId=5281",
            "notes": "Preferential import tariff (MFN).",
            "effective_year": 2026,
            "is_overlay": False,
            "valid_range": ["2023-07-15", None],
            "updated_at": _HS_MOCK_UPDATED_AT,
        },
        {
            "id": f"rate-{code}-evfta",
            "hs_code": code,
            "regime": "EVFTA",
            "rate_pct": 0,
            "rate_text": "0%",
            "in_quota_rate_pct": None,
            "out_quota_rate_pct": None,
            "co_form": "EUR.1 / REX",
            "source_doc_uri": "vn/nd/2022/116-2022-nd-cp",
            "source_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158612",
            "notes": "Requires valid EUR.1 or REX self-certification.",
            "effective_year": 2026,
            "is_overlay": False,
            "valid_range": ["2026-01-01", "2026-12-31"],
            "updated_at": _HS_MOCK_UPDATED_AT,
        },
        {
            "id": f"rate-{code}-atiga",
            "hs_code": code,
            "regime": "ATIGA",
            "rate_pct": 0,
            "rate_text": "0%",
            "in_quota_rate_pct": None,
            "out_quota_rate_pct": None,
            "co_form": "Form D",
            "source_doc_uri": "vn/nd/2022/126-2022-nd-cp",
            "source_url": "https://customs.gov.vn/index.jsp?pageId=5281",
            "notes": "Requires valid ASEAN C/O Form D.",
            "effective_year": 2026,
            "is_overlay": False,
            "valid_range": ["2026-01-01", "2026-12-31"],
            "updated_at": _HS_MOCK_UPDATED_AT,
        },
    ]
    if regime_filter is None:
        return all_rates
    matched = [r for r in all_rates if r["regime"] == regime_filter]
    if matched:
        return matched
    if regime_filter == "VAT":
        rate_pct = 10
    elif regime_filter == "NORMAL":
        rate_pct = _round_half_up_int(mfn_rate_pct * 1.5)
    else:
        rate_pct = 0
    co_form = f"C/O {regime_filter}" if is_hs_fta_regime(regime_filter) else None
    return [
        {
            "id": f"rate-{code}-{regime_filter.lower()}",
            "hs_code": code,
            "regime": regime_filter,
            "rate_pct": rate_pct,
            "rate_text": f"{rate_pct}%",
            "in_quota_rate_pct": None,
            "out_quota_rate_pct": None,
            "co_form": co_form,
            "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
            "source_url": "https://customs.gov.vn/index.jsp?pageId=5281",
            "notes": None,
            "effective_year": 2026,
            "is_overlay": False,
            "valid_range": ["2026-01-01", "2026-12-31"],
            "updated_at": _HS_MOCK_UPDATED_AT,
        }
    ]


def _build_mock_hs_detail(
    normalized_code: str, *, regime: str | None, as_of: str | None
) -> dict[str, Any]:
    existing = next(
        (item for item in _HS_MOCK_CATALOG if item["code"] == normalized_code),
        None,
    )
    level = len(normalized_code)
    chapter = normalized_code[:2]
    formatted = _format_hs_code_digits(normalized_code)
    base: dict[str, Any] = (
        dict(existing)
        if existing is not None
        else {
            "code": normalized_code,
            "code_formatted": formatted,
            "parent_code": normalized_code[: level - 2] if level > 2 else None,
            "level": level,
            "chapter": chapter,
            "description_vi": f"Hàng hóa thuộc mã HS {formatted} (mock fixture)",
            "description_en": f"Goods classified under HS {formatted} (mock fixture)",
            "unit_vi": "Cái/chiếc",
            "unit_en": "Unit",
            "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
            "source_url": "https://customs.gov.vn/index.jsp?pageId=5281",
            "valid_range": ["2023-07-15", None],
            "mfn_rate_pct": 10,
            "mfn_rate_text": "10%",
            "best_fta_regime": "EVFTA",
            "best_fta_rate_pct": 0,
            "best_fta_rate_text": "0%",
            "best_fta_co_form": "EUR.1 / REX",
            "updated_at": _HS_MOCK_UPDATED_AT,
        }
    )
    mfn_rate_pct = int(base.get("mfn_rate_pct") if base.get("mfn_rate_pct") is not None else 10)
    rates = _build_mock_hs_rates(normalized_code, mfn_rate_pct, regime)
    fta_rates = [r for r in rates if is_hs_fta_regime(str(r.get("regime", "")))]
    best_pref = next(
        (r for r in fta_rates if r["regime"] == "EVFTA"),
        fta_rates[0] if fta_rates else None,
    )
    breadcrumb: list[dict[str, Any]] = [
        {
            "code": chapter,
            "code_formatted": chapter,
            "level": 2,
            "description_vi": f"Chương {chapter}",
            "description_en": f"Chapter {chapter}",
        }
    ]
    if level >= 4:
        code4 = normalized_code[:4]
        code4_fmt = _format_hs_code_digits(code4)
        breadcrumb.append(
            {
                "code": code4,
                "code_formatted": code4_fmt,
                "level": 4,
                "description_vi": f"Nhóm {code4_fmt}",
                "description_en": f"Heading {code4_fmt}",
            }
        )
    base.update(
        {
            "as_of": as_of or _HS_MOCK_AS_OF,
            "breadcrumb": breadcrumb,
            "children": [],
            "rates": rates,
            "best_preferential_rate": best_pref,
        }
    )
    return base


def _build_mock_hs_calc(
    *,
    hs_code: str,
    cif_value: float,
    currency: str,
    exchange_rate_vnd: float | None,
    regime: str,
    vat_rate_pct: float | None,
    sct_rate_pct: float | None,
    as_of: str | None,
) -> dict[str, Any]:
    existing = next(
        (item for item in _HS_MOCK_CATALOG if item["code"] == hs_code),
        None,
    )
    formatted = _format_hs_code_digits(hs_code)
    cif_value_vnd = (
        _round_half_up_int(cif_value * exchange_rate_vnd)
        if currency == "USD" and exchange_rate_vnd is not None
        else _round_half_up_int(cif_value)
    )
    base_mfn = int(
        existing["mfn_rate_pct"]
        if existing is not None and existing.get("mfn_rate_pct") is not None
        else 10
    )
    if regime == "MFN":
        import_duty_rate_pct = base_mfn
    elif regime == "NORMAL":
        import_duty_rate_pct = _round_half_up_int(base_mfn * 1.5)
    else:
        import_duty_rate_pct = 0
    import_duty_vnd = _round_half_up_int(cif_value_vnd * import_duty_rate_pct / 100.0)
    eff_sct_pct = sct_rate_pct if sct_rate_pct is not None else 0
    sct_vnd = _round_half_up_int((cif_value_vnd + import_duty_vnd) * eff_sct_pct / 100.0)
    eff_vat_pct = vat_rate_pct if vat_rate_pct is not None else 10
    vat_vnd = _round_half_up_int(
        (cif_value_vnd + import_duty_vnd + sct_vnd) * eff_vat_pct / 100.0
    )
    total_tax_vnd = import_duty_vnd + sct_vnd + vat_vnd
    landed_cost_vnd = cif_value_vnd + total_tax_vnd
    if regime == "EVFTA":
        co_form: str | None = "EUR.1 / REX"
    elif regime == "ATIGA":
        co_form = "Form D"
    elif regime in ("MFN", "NORMAL", "EXPORT", "VAT", "SCT"):
        co_form = None
    else:
        co_form = f"C/O {regime}"
    return {
        "hs_code": hs_code,
        "code_formatted": formatted,
        "description_vi": (
            existing["description_vi"]
            if existing is not None
            else f"Hàng hóa thuộc mã HS {formatted} (mock fixture)"
        ),
        "regime": regime,
        "co_form": co_form,
        "as_of": as_of or _HS_MOCK_AS_OF,
        "cif_value": cif_value,
        "currency": currency,
        "exchange_rate_vnd": exchange_rate_vnd,
        "cif_value_vnd": cif_value_vnd,
        "import_duty_rate_pct": import_duty_rate_pct,
        "import_duty_rate_text": f"{import_duty_rate_pct}%",
        "import_duty_vnd": import_duty_vnd,
        "sct_rate_pct": eff_sct_pct,
        "sct_vnd": sct_vnd,
        "vat_rate_pct": eff_vat_pct,
        "vat_rate_text": f"{eff_vat_pct:.15g}%",
        "vat_vnd": vat_vnd,
        "total_tax_vnd": total_tax_vnd,
        "landed_cost_vnd": landed_cost_vnd,
        "source_doc_uri": (
            "vn/nd/2022/116-2022-nd-cp"
            if regime == "EVFTA"
            else "vn/nd/2023/26-2023-nd-cp"
        ),
        "notes": (
            f"Offline mock calculation. Preferential rate requires valid {co_form}."
            if co_form is not None
            else "Offline mock calculation."
        ),
    }


def _emit_hs_search_text(
    output: Mapping[str, Any], stdout: TextIO, redact: Callable[[str], str]
) -> None:
    items = output.get("items") or []
    as_of_label = output.get("as_of") or "latest"
    total = output.get("total", len(items))
    page = output.get("page", 1)
    limit = output.get("limit", 20)
    _emit_line(
        stdout,
        f"Vietnam HS Codes (as of {as_of_label}) — {total} matching item(s) (page {page}, limit {limit})",
        redact,
    )
    if not items:
        _emit_line(stdout, "", redact)
        _emit_line(stdout, "No matching HS codes found.", redact)
        return
    _emit_line(stdout, "", redact)
    _emit_line(stdout, "Items:", redact)
    for idx, item in enumerate(items, start=1):
        if not isinstance(item, Mapping):
            continue
        mfn = item.get("mfn_rate_text")
        if mfn is None:
            pct = item.get("mfn_rate_pct")
            mfn = f"{pct}%" if pct is not None else "n/a"
        best_fta_regime = item.get("best_fta_regime")
        if best_fta_regime:
            fta_rate = item.get("best_fta_rate_text")
            if fta_rate is None:
                fta_pct = item.get("best_fta_rate_pct")
                fta_rate = f"{fta_pct}%" if fta_pct is not None else "n/a"
            co = item.get("best_fta_co_form")
            fta = f"{best_fta_regime} {fta_rate}" + (f" ({co})" if co else "")
        else:
            fta = "none"
        _emit_line(
            stdout,
            f"  {idx}. {item.get('code_formatted')} ({item.get('code')}, level {item.get('level')}, ch.{item.get('chapter')}) — {item.get('description_vi')}",
            redact,
        )
        _emit_line(stdout, f"     MFN: {mfn} | Best FTA: {fta}", redact)


def _emit_hs_detail_text(
    detail: Mapping[str, Any], stdout: TextIO, redact: Callable[[str], str]
) -> None:
    _emit_line(
        stdout,
        f"HS Code: {detail.get('code_formatted')} ({detail.get('code')}) — Level {detail.get('level')}, Chapter {detail.get('chapter')}",
        redact,
    )
    _emit_line(stdout, f"Description (VI): {detail.get('description_vi')}", redact)
    if detail.get("description_en"):
        _emit_line(stdout, f"Description (EN): {detail.get('description_en')}", redact)
    if detail.get("as_of"):
        _emit_line(stdout, f"As of: {detail.get('as_of')}", redact)
    if detail.get("source_doc_uri"):
        _emit_line(stdout, f"Source URI: {detail.get('source_doc_uri')}", redact)
    rates = detail.get("rates") or []
    if rates:
        _emit_line(stdout, "", redact)
        _emit_line(stdout, "Tariff Rates:", redact)
        for rate in rates:
            if not isinstance(rate, Mapping):
                continue
            rate_label = rate.get("rate_text")
            if rate_label is None:
                pct = rate.get("rate_pct")
                rate_label = f"{pct}%" if pct is not None else "n/a"
            co = f" | C/O: {rate.get('co_form')}" if rate.get("co_form") else ""
            _emit_line(stdout, f"  - {rate.get('regime')}: {rate_label}{co}", redact)


def _emit_hs_calc_text(
    result: Mapping[str, Any], stdout: TextIO, redact: Callable[[str], str]
) -> None:
    _emit_line(
        stdout,
        f"HS Tariff Calculation: {result.get('code_formatted')} ({result.get('hs_code')}) — Regime: {result.get('regime')}",
        redact,
    )
    _emit_line(stdout, f"Description: {result.get('description_vi')}", redact)
    _emit_line(
        stdout,
        f"CIF: {result.get('cif_value')} {result.get('currency')} ({result.get('cif_value_vnd')} VND)",
        redact,
    )
    duty_label = result.get("import_duty_rate_text") or f"{result.get('import_duty_rate_pct') or 0}%"
    _emit_line(
        stdout,
        f"Import Duty ({duty_label}): {result.get('import_duty_vnd')} VND",
        redact,
    )
    sct_pct = result.get("sct_rate_pct")
    sct_label = f"{sct_pct:g}%" if isinstance(sct_pct, (int, float)) else "n/a"
    _emit_line(
        stdout,
        f"SCT ({sct_label}): {result.get('sct_vnd')} VND",
        redact,
    )
    vat_pct = result.get("vat_rate_pct")
    vat_label = result.get("vat_rate_text") or (
        f"{vat_pct:g}%" if isinstance(vat_pct, (int, float)) else "n/a"
    )
    _emit_line(stdout, f"VAT ({vat_label}): {result.get('vat_vnd')} VND", redact)
    _emit_line(stdout, f"Total Tax: {result.get('total_tax_vnd')} VND", redact)
    _emit_line(stdout, f"Landed Cost: {result.get('landed_cost_vnd')} VND", redact)
    if result.get("co_form"):
        _emit_line(stdout, f"C/O Form: {result.get('co_form')}", redact)
    if result.get("source_doc_uri"):
        _emit_line(stdout, f"Legal Basis: {result.get('source_doc_uri')}", redact)
    if result.get("notes"):
        _emit_line(stdout, f"Notes: {result.get('notes')}", redact)


def _handle_hs(args: argparse.Namespace, runtime: CliRuntime) -> int:
    explicit_api_key = getattr(args, "api_key", None)
    api_key_env = getattr(args, "api_key_env", DEFAULT_API_KEY_ENV)
    raw_api_key, _, _ = _resolve_api_key(
        explicit_api_key=explicit_api_key,
        api_key_env=api_key_env,
        env=runtime.env,
    )
    redact = create_redactor(raw_api_key, runtime.env.get(DEFAULT_API_KEY_ENV))
    as_json = bool(getattr(args, "json", False))

    if args.normalize_code is not None and args.hs_action is not None:
        _emit_line(
            runtime.stderr,
            f'Error: --normalize cannot be combined with subcommand "{args.hs_action}".',
            redact,
        )
        return 1

    # Offline --normalize mode
    if args.normalize_code is not None:
        raw_code = str(args.normalize_code)
        normalized = normalize_hs_code_input(raw_code)
        if normalized is None:
            reason = (
                "HS code must contain 2, 4, 6, or 8 ASCII digits "
                "(optional '.' or ASCII space separators; no Unicode digits, letters, or '..')."
            )
            if as_json:
                _emit_json(
                    runtime.stdout,
                    {
                        "valid": False,
                        "input": raw_code,
                        "code": None,
                        "reason": reason,
                    },
                    redact,
                )
            else:
                _emit_line(
                    runtime.stderr,
                    f'Error: invalid HS code "{raw_code}". {reason}',
                    redact,
                )
            return 1
        if as_json:
            _emit_json(
                runtime.stdout,
                {
                    "valid": True,
                    "input": raw_code,
                    "code": normalized,
                    "code_formatted": _format_hs_code_digits(normalized),
                    "level": len(normalized),
                    "chapter": normalized[:2],
                },
                redact,
            )
        else:
            _emit_line(runtime.stdout, normalized, redact)
        return 0

    action = args.hs_action
    if action is None:
        parser = build_parser()
        for sub_action in parser._actions:
            if isinstance(sub_action, argparse._SubParsersAction):
                hs_parser = sub_action.choices.get("hs")
                if hs_parser is not None:
                    hs_parser.print_help(file=runtime.stdout)
                    return 0
        parser.print_help(file=runtime.stdout)
        return 0

    # Validate --as-of if supplied across search/detail/calc
    cleaned_as_of: str | None = None
    if getattr(args, "as_of_date", None) is not None:
        try:
            cleaned_as_of = parse_iso_date(args.as_of_date)
        except ValueError:
            _emit_line(
                runtime.stderr,
                "Error: --as-of must be a valid ISO date (YYYY-MM-DD).",
                redact,
            )
            return 1

    if action == "search":
        ok_q, cleaned_q = _resolve_optional_query_arg(
            args.query,
            args.query_flag,
            max_length=200,
            stderr=runtime.stderr,
            redact=redact,
        )
        if not ok_q:
            return 1

        cleaned_chapter: str | None = None
        if args.chapter is not None:
            if not is_valid_hs_chapter(args.chapter):
                _emit_line(
                    runtime.stderr,
                    "Error: --chapter must be a 2-digit ASCII HS chapter (00..99).",
                    redact,
                )
                return 1
            cleaned_chapter = args.chapter.strip()

        if args.level is not None and args.level not in HS_CODE_LEVELS:
            _emit_line(
                runtime.stderr,
                f"Error: --level must be one of {', '.join(str(x) for x in HS_CODE_LEVELS)}.",
                redact,
            )
            return 1

        if args.page is not None and (args.page < 1 or args.page > 200):
            _emit_line(
                runtime.stderr,
                "Error: --page must be an integer between 1 and 200.",
                redact,
            )
            return 1

        if args.limit is not None and (args.limit < 1 or args.limit > 50):
            _emit_line(
                runtime.stderr,
                "Error: --limit must be an integer between 1 and 50.",
                redact,
            )
            return 1

        if args.mock:
            mock_res = _build_mock_hs_search(
                q=cleaned_q,
                chapter=cleaned_chapter,
                level=args.level,
                as_of=cleaned_as_of,
                page=args.page,
                limit=args.limit,
            )
            if as_json:
                _emit_json(runtime.stdout, mock_res, redact)
            else:
                _emit_hs_search_text(mock_res, runtime.stdout, redact)
            return 0

        if not _validate_url_flag(args.base_url, "--base-url", runtime.stderr, redact):
            return 1
        if not _validate_positive_timeout(args.timeout, runtime.stderr, redact):
            return 1
        api_key = _require_api_key_for_query(
            explicit_api_key=args.api_key,
            api_key_env=args.api_key_env,
            runtime=runtime,
            redact=redact,
        )
        if api_key is None:
            return 1
        base_url = args.base_url.rstrip("/")
        effective_transport = runtime.transport or _safe_cli_transport
        try:
            client = DosLawClient(
                api_key=api_key,
                base_url=base_url,
                timeout=args.timeout,
                transport=effective_transport,
            )
            output = client.search_hs_codes(
                q=cleaned_q,
                chapter=cleaned_chapter,
                level=args.level,
                regime=args.regime,
                as_of=cleaned_as_of,
                page=args.page,
                limit=args.limit,
            )
        except DosLawApiError as exc:
            _emit_line(
                runtime.stderr,
                f"Error: hs search failed (HTTP {exc.status}): {exc}",
                redact,
            )
            return 1
        except Exception as exc:
            _emit_line(runtime.stderr, f"Error: hs search failed: {exc}", redact)
            return 1

        if as_json:
            _emit_json(runtime.stdout, output, redact)
        else:
            _emit_hs_search_text(
                output if isinstance(output, Mapping) else {}, runtime.stdout, redact
            )
        return 0

    if action == "detail":
        normalized_code = normalize_hs_code_input(str(args.code))
        if normalized_code is None:
            _emit_line(
                runtime.stderr,
                f'Error: invalid HS code "{args.code}". Expected 2, 4, 6, or 8 ASCII digits (optional \'.\' or ASCII space separators).',
                redact,
            )
            return 1

        if args.mock:
            mock_detail = _build_mock_hs_detail(
                normalized_code, regime=args.regime, as_of=cleaned_as_of
            )
            if as_json:
                _emit_json(runtime.stdout, mock_detail, redact)
            else:
                _emit_hs_detail_text(mock_detail, runtime.stdout, redact)
            return 0

        if not _validate_url_flag(args.base_url, "--base-url", runtime.stderr, redact):
            return 1
        if not _validate_positive_timeout(args.timeout, runtime.stderr, redact):
            return 1
        api_key = _require_api_key_for_query(
            explicit_api_key=args.api_key,
            api_key_env=args.api_key_env,
            runtime=runtime,
            redact=redact,
        )
        if api_key is None:
            return 1
        base_url = args.base_url.rstrip("/")
        effective_transport = runtime.transport or _safe_cli_transport
        try:
            client = DosLawClient(
                api_key=api_key,
                base_url=base_url,
                timeout=args.timeout,
                transport=effective_transport,
            )
            detail = client.get_hs_code_detail(
                normalized_code, regime=args.regime, as_of=cleaned_as_of
            )
        except DosLawApiError as exc:
            _emit_line(
                runtime.stderr,
                f"Error: hs detail failed (HTTP {exc.status}): {exc}",
                redact,
            )
            return 1
        except Exception as exc:
            _emit_line(runtime.stderr, f"Error: hs detail failed: {exc}", redact)
            return 1

        if as_json:
            _emit_json(runtime.stdout, detail, redact)
        else:
            _emit_hs_detail_text(
                detail if isinstance(detail, Mapping) else {}, runtime.stdout, redact
            )
        return 0

    if action == "calc":
        normalized_code = normalize_hs_code_input(str(args.code))
        if normalized_code is None:
            _emit_line(
                runtime.stderr,
                f'Error: invalid HS code "{args.code}". Expected 2, 4, 6, or 8 ASCII digits (optional \'.\' or ASCII space separators).',
                redact,
            )
            return 1

        cif_val = args.cif
        if not math.isfinite(cif_val) or cif_val <= 0 or cif_val > 1e15:
            _emit_line(
                runtime.stderr,
                "Error: --cif must be a finite positive number less than or equal to 1e15.",
                redact,
            )
            return 1

        currency = args.currency or "VND"
        exchange_rate = args.exchange_rate
        if exchange_rate is not None:
            if not math.isfinite(exchange_rate) or exchange_rate <= 0 or exchange_rate > 1e9:
                _emit_line(
                    runtime.stderr,
                    "Error: --exchange-rate must be a finite positive number less than or equal to 1e9.",
                    redact,
                )
                return 1
        if currency == "USD" and exchange_rate is None:
            _emit_line(
                runtime.stderr,
                "Error: --exchange-rate is required when --currency is 'USD'.",
                redact,
            )
            return 1

        vat_val = args.vat
        if vat_val is not None and (not math.isfinite(vat_val) or vat_val < 0 or vat_val > 100):
            _emit_line(
                runtime.stderr,
                "Error: --vat must be a finite number between 0 and 100.",
                redact,
            )
            return 1

        sct_val = args.sct
        if sct_val is not None and (not math.isfinite(sct_val) or sct_val < 0 or sct_val > 500):
            _emit_line(
                runtime.stderr,
                "Error: --sct must be a finite number between 0 and 500.",
                redact,
            )
            return 1

        regime = args.regime or "MFN"

        if args.mock:
            mock_calc = _build_mock_hs_calc(
                hs_code=normalized_code,
                cif_value=cif_val,
                currency=currency,
                exchange_rate_vnd=exchange_rate,
                regime=regime,
                vat_rate_pct=vat_val,
                sct_rate_pct=sct_val,
                as_of=cleaned_as_of,
            )
            if as_json:
                _emit_json(runtime.stdout, mock_calc, redact)
            else:
                _emit_hs_calc_text(mock_calc, runtime.stdout, redact)
            return 0

        if not _validate_url_flag(args.base_url, "--base-url", runtime.stderr, redact):
            return 1
        if not _validate_positive_timeout(args.timeout, runtime.stderr, redact):
            return 1
        api_key = _require_api_key_for_query(
            explicit_api_key=args.api_key,
            api_key_env=args.api_key_env,
            runtime=runtime,
            redact=redact,
        )
        if api_key is None:
            return 1
        base_url = args.base_url.rstrip("/")
        effective_transport = runtime.transport or _safe_cli_transport
        try:
            client = DosLawClient(
                api_key=api_key,
                base_url=base_url,
                timeout=args.timeout,
                transport=effective_transport,
            )
            calc_res = client.calculate_hs_tariff(
                hs_code=normalized_code,
                cif_value=cif_val,
                currency=currency,
                exchange_rate_vnd=exchange_rate,
                regime=regime,
                vat_rate_pct=vat_val,
                sct_rate_pct=sct_val,
                as_of=cleaned_as_of,
            )
        except DosLawApiError as exc:
            _emit_line(
                runtime.stderr,
                f"Error: hs calc failed (HTTP {exc.status}): {exc}",
                redact,
            )
            return 1
        except Exception as exc:
            _emit_line(runtime.stderr, f"Error: hs calc failed: {exc}", redact)
            return 1

        if as_json:
            _emit_json(runtime.stdout, calc_res, redact)
        else:
            _emit_hs_calc_text(
                calc_res if isinstance(calc_res, Mapping) else {}, runtime.stdout, redact
            )
        return 0

    _emit_line(
        runtime.stderr,
        f'Error: unknown hs subcommand "{action}". Expected search, detail, calc, or --normalize <raw_code>.',
        redact,
    )
    return 1


_PROCEDURES_MOCK_AS_OF = "2026-12-23"

_PROCEDURES_MOCK_ITEMS: tuple[dict[str, Any], ...] = (
    {
        "id": "01960000-0000-7000-8000-000000000101",
        "dvcqg_id": "2002043",
        "procedure_code": "2.002043.H26",
        "slug": "dang-ky-thanh-lap-doanh-nghiep",
        "name": "Đăng ký thành lập doanh nghiệp",
        "formality_type": "TTHC",
        "state": "active",
        "decision_number": "1234/QĐ-BTC",
        "decision_date": "2025-06-01",
        "publication_date": "2025-06-15",
        "promulgating_agency_code": "G12",
        "promulgating_agency_name": "Bộ Tài chính",
        "executing_agencies": "Sở Tài chính",
        "is_ministry": True,
        "is_province": True,
        "is_ward": False,
        "is_other_agency": False,
        "is_full_process": True,
        "is_non_territorial": False,
        "is_offline_only": False,
        "categories": ["Đăng ký doanh nghiệp"],
        "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
        "source_updated_at": "2026-01-10T00:00:00Z",
        "legal_basis_count": 1,
        "linked_legal_basis_count": 1,
        "has_drift_alert": True,
    },
    {
        "id": "01960000-0000-7000-8000-000000000102",
        "dvcqg_id": "1001193",
        "procedure_code": "1.001193",
        "slug": "1-001193-dang-ky-khai-sinh",
        "name": "Đăng ký khai sinh",
        "formality_type": "TTHC",
        "state": "active",
        "decision_number": "1872/QĐ-BTP",
        "decision_date": "2025-03-10",
        "publication_date": "2025-03-20",
        "promulgating_agency_code": "G18",
        "promulgating_agency_name": "Bộ Tư pháp",
        "executing_agencies": "Ủy ban nhân dân cấp xã",
        "is_ministry": False,
        "is_province": False,
        "is_ward": True,
        "is_other_agency": False,
        "is_full_process": True,
        "is_non_territorial": True,
        "is_offline_only": False,
        "categories": ["Hộ tịch"],
        "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
        "source_updated_at": "2026-01-10T00:00:00Z",
        "legal_basis_count": 1,
        "linked_legal_basis_count": 1,
        "has_drift_alert": False,
    },
)


def _build_mock_procedures_search(
    *,
    q: str | None = None,
    level: str | None = None,
    agency_code: str | None = None,
    category: str | None = None,
    full_process: bool | None = None,
    page: int | None = None,
    page_size: int | None = None,
) -> dict[str, Any]:
    needle = q.strip().lower() if q else None
    norm_level = level.strip().lower() if level else None
    norm_agency = agency_code.strip().upper() if agency_code else None
    norm_cat = category.strip().lower() if category else None
    filtered: list[dict[str, Any]] = []
    for item in _PROCEDURES_MOCK_ITEMS:
        if norm_level == "ministry" and not item["is_ministry"]:
            continue
        if norm_level == "province" and not item["is_province"]:
            continue
        if norm_level == "ward" and not item["is_ward"]:
            continue
        if norm_agency and (item.get("promulgating_agency_code") or "").upper() != norm_agency:
            continue
        if norm_cat and not any(norm_cat in str(c).lower() for c in item["categories"]):
            continue
        if full_process is not None and item["is_full_process"] is not full_process:
            continue
        if needle:
            haystack = f"{item['procedure_code']} {item['slug']} {item['name']}".lower()
            if needle not in haystack:
                continue
        filtered.append(dict(item))
    eff_page = page or 1
    eff_page_size = page_size or 20
    total_items = len(filtered)
    total_pages = (total_items + eff_page_size - 1) // eff_page_size if total_items else 0
    start = (eff_page - 1) * eff_page_size
    page_items = filtered[start : start + eff_page_size]
    return {
        "items": page_items,
        "pagination": {
            "page": eff_page,
            "page_size": eff_page_size,
            "total_items": total_items,
            "total_pages": total_pages,
        },
        "filters": {
            "q": q,
            "level": norm_level,
            "agency_code": agency_code,
            "category": category,
            "full_process": full_process,
        },
    }


def _build_mock_procedure_detail(
    code_or_slug: str,
    *,
    as_of_date: str | None = None,
) -> dict[str, Any]:
    existing = next(
        (
            item
            for item in _PROCEDURES_MOCK_ITEMS
            if item["procedure_code"] == code_or_slug or item["slug"] == code_or_slug
        ),
        None,
    )
    base: dict[str, Any] = (
        dict(existing)
        if existing is not None
        else {
            "id": "01960000-0000-7000-8000-000000000199",
            "dvcqg_id": "9999999",
            "procedure_code": code_or_slug,
            "slug": code_or_slug.lower().replace(".", "-"),
            "name": f"Thủ tục hành chính {code_or_slug} (mock fixture)",
            "formality_type": "TTHC",
            "state": "active",
            "decision_number": "100/QĐ-BTC",
            "decision_date": "2025-01-01",
            "publication_date": "2025-01-15",
            "promulgating_agency_code": "G12",
            "promulgating_agency_name": "Bộ Tài chính",
            "executing_agencies": "Sở Tài chính",
            "is_ministry": True,
            "is_province": False,
            "is_ward": False,
            "is_other_agency": False,
            "is_full_process": True,
            "is_non_territorial": False,
            "is_offline_only": False,
            "categories": ["Hành chính công"],
            "source_url": f"https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc={urllib.parse.quote(code_or_slug, safe='')}",
            "source_updated_at": "2026-01-10T00:00:00Z",
            "legal_basis_count": 1,
            "linked_legal_basis_count": 1,
            "has_drift_alert": True,
        }
    )
    return {
        **base,
        "executing_agencies_details": [
            {"code": "STC", "name": base.get("executing_agencies") or "Cơ quan thực hiện"}
        ],
        "categories_details": [{"name": c} for c in base["categories"]],
        "subject_types": [{"name": "Tổ chức, cá nhân"}],
        "results": [{"name": "Giấy chứng nhận / Kết quả giải quyết TTHC"}],
        "execution_methods": [
            {
                "submission_method": "ONLINE",
                "processing_time": 3,
                "processing_time_unit": "WORKING_DAYS",
                "description": "Nộp hồ sơ trực tuyến qua Cổng Dịch vụ công Quốc gia.",
                "fees": [
                    {
                        "type": "FEE",
                        "value": 0,
                        "currency_name": "VNĐ",
                        "description": "Miễn phí (mock fixture).",
                    }
                ],
            }
        ],
        "execution_steps": [
            {
                "step_order": 1,
                "name": "Nộp hồ sơ",
                "description": "Người nộp hồ sơ đăng nhập và gửi hồ sơ trực tuyến trên DVCQG.",
            }
        ],
        "execution_cases": [
            {
                "name": "Trường hợp tiêu chuẩn",
                "profile_components": [
                    {
                        "profile_component_id": "comp-01",
                        "code": "HS-01",
                        "name": "Tờ khai / Giấy đề nghị theo mẫu",
                        "original_qty": 1,
                        "copy_qty": 0,
                        "required": True,
                        "attachments": [],
                    }
                ],
            }
        ],
        "requirements_and_conditions": None,
        "legal_bases": (
            [
                {
                    "id": "01960000-0000-7000-8000-000000000202",
                    "raw_code": "60/2014/QH13",
                    "doc_number": "60/2014/QH13",
                    "title": "Luật Hộ tịch",
                    "ordinal": 0,
                    "doc_uri": "vn/luat/2014/60-2014-qh13",
                    "linked_doc_title": "Luật Hộ tịch 2014",
                    "effectiveness_status": "effective",
                    "is_partially_repealed": False,
                    "drift_alert": False,
                    "drift_severity": None,
                    "drift_message": None,
                }
            ]
            if base.get("procedure_code") == "1.001193"
            else [
                {
                    "id": "01960000-0000-7000-8000-000000000201",
                    "raw_code": "01/2021/NĐ-CP",
                    "doc_number": "01/2021/NĐ-CP",
                    "title": "Nghị định về đăng ký doanh nghiệp",
                    "ordinal": 0,
                    "doc_uri": "vn/nd/2021/01-2021-nd-cp",
                    "linked_doc_title": "Nghị định 01/2021/NĐ-CP",
                    "effectiveness_status": "expired",
                    "is_partially_repealed": False,
                    "drift_alert": True,
                    "drift_severity": "expired",
                    "drift_message": "Văn bản căn cứ pháp lý đã hết hiệu lực, được thay thế bởi Nghị định 168/2025/NĐ-CP từ ngày 2025-07-01.",
                }
            ]
        ),
        "attachments": [],
        "as_of_date": as_of_date or _PROCEDURES_MOCK_AS_OF,
        "content_sha256": "a" * 64,
    }


def _emit_procedures_search_text(
    output: Mapping[str, Any], stdout: TextIO, redact: Callable[[str], str]
) -> None:
    items = output.get("items") or []
    pagination = output.get("pagination") if isinstance(output.get("pagination"), Mapping) else {}
    total_items = pagination.get("total_items", len(items))
    page = pagination.get("page", 1)
    page_size = pagination.get("page_size", 20)
    _emit_line(
        stdout,
        f"Vietnam Administrative Procedures (TTHC) — {total_items} matching item(s) (page {page}, page_size {page_size})",
        redact,
    )
    if not items:
        _emit_line(stdout, "", redact)
        _emit_line(stdout, "No matching administrative procedures found.", redact)
        return
    _emit_line(stdout, "", redact)
    _emit_line(stdout, "Items:", redact)
    for idx, item in enumerate(items, start=1):
        if not isinstance(item, Mapping):
            continue
        levels: list[str] = []
        if item.get("is_ministry"):
            levels.append("ministry")
        if item.get("is_province"):
            levels.append("province")
        if item.get("is_ward"):
            levels.append("ward")
        level_str = ", ".join(levels) if levels else "other"
        agency = item.get("promulgating_agency_name") or item.get("promulgating_agency_code") or "n/a"
        drift = " [DRIFT ALERT]" if item.get("has_drift_alert") else ""
        full_online = "full-process" if item.get("is_full_process") else "partial/offline"
        _emit_line(
            stdout,
            f"  {idx}. {item.get('procedure_code')} — {item.get('name')}{drift}",
            redact,
        )
        _emit_line(
            stdout,
            f"     Slug: {item.get('slug')} | Level: {level_str} | Agency: {agency} | Mode: {full_online}",
            redact,
        )


def _emit_procedure_detail_text(
    detail: Mapping[str, Any], stdout: TextIO, redact: Callable[[str], str]
) -> None:
    _emit_line(
        stdout,
        f"Procedure: {detail.get('procedure_code')} — {detail.get('name')}",
        redact,
    )
    _emit_line(stdout, f"Slug: {detail.get('slug')} | State: {detail.get('state')}", redact)
    if detail.get("promulgating_agency_name") or detail.get("promulgating_agency_code"):
        _emit_line(
            stdout,
            f"Promulgating Agency: {detail.get('promulgating_agency_name') or ''} ({detail.get('promulgating_agency_code') or '-'})",
            redact,
        )
    if detail.get("as_of_date"):
        _emit_line(stdout, f"As of: {detail.get('as_of_date')}", redact)
    if detail.get("source_url"):
        _emit_line(stdout, f"Source URL: {detail.get('source_url')}", redact)
    drift_flag = "YES" if detail.get("has_drift_alert") else "NO"
    _emit_line(
        stdout,
        f"Legal Bases: {detail.get('linked_legal_basis_count', 0)}/{detail.get('legal_basis_count', 0)} linked | Drift Alert: {drift_flag}",
        redact,
    )
    legal_bases = detail.get("legal_bases") or []
    if legal_bases:
        _emit_line(stdout, "", redact)
        _emit_line(stdout, "Legal Bases:", redact)
        for basis in legal_bases:
            if not isinstance(basis, Mapping):
                continue
            status = basis.get("effectiveness_status") or "unknown"
            uri_part = f" ({basis.get('doc_uri')})" if basis.get("doc_uri") else ""
            drift_note = f" [DRIFT: {basis.get('drift_severity')}]" if basis.get("drift_alert") else ""
            _emit_line(
                stdout,
                f"  - {basis.get('doc_number')}{uri_part} [{status}]{drift_note} — {basis.get('title')}",
                redact,
            )


def _parse_cli_optional_bool(raw: str | None) -> tuple[bool, bool | None]:
    if raw is None:
        return True, None
    cleaned = raw.strip().lower()
    if cleaned in ("true", "1", "yes"):
        return True, True
    if cleaned in ("false", "0", "no"):
        return True, False
    return False, None


def _handle_procedures(args: argparse.Namespace, runtime: CliRuntime) -> int:
    explicit_api_key = getattr(args, "api_key", None)
    api_key_env = getattr(args, "api_key_env", DEFAULT_API_KEY_ENV)
    raw_api_key, _, _ = _resolve_api_key(
        explicit_api_key=explicit_api_key,
        api_key_env=api_key_env,
        env=runtime.env,
    )
    redact = create_redactor(raw_api_key, runtime.env.get(DEFAULT_API_KEY_ENV))
    as_json = bool(getattr(args, "json", False))

    if args.validate_code is not None and args.procedures_action is not None:
        _emit_line(
            runtime.stderr,
            f'Error: --validate-code cannot be combined with subcommand "{args.procedures_action}".',
            redact,
        )
        return 1

    # Offline --validate-code mode
    if args.validate_code is not None:
        raw_code = str(args.validate_code)
        if not is_valid_procedure_code_or_slug(raw_code):
            reason = (
                "Procedure code or slug must be 1..200 ASCII characters matching "
                "[A-Za-z0-9][A-Za-z0-9._-]{0,199} (must start with an ASCII letter or digit) "
                "and not contain '..' or control characters."
            )
            if as_json:
                _emit_json(
                    runtime.stdout,
                    {
                        "valid": False,
                        "input": raw_code,
                        "code_or_slug": None,
                        "reason": reason,
                    },
                    redact,
                )
            else:
                _emit_line(
                    runtime.stderr,
                    f'Error: invalid procedure code or slug "{raw_code}". {reason}',
                    redact,
                )
            return 1
        trimmed = raw_code.strip()
        if as_json:
            _emit_json(
                runtime.stdout,
                {
                    "valid": True,
                    "input": raw_code,
                    "code_or_slug": trimmed,
                },
                redact,
            )
        else:
            _emit_line(runtime.stdout, trimmed, redact)
        return 0

    action = args.procedures_action
    if action is None:
        parser = build_parser()
        for sub_action in parser._actions:
            if isinstance(sub_action, argparse._SubParsersAction):
                proc_parser = sub_action.choices.get("procedures")
                if proc_parser is not None:
                    proc_parser.print_help(file=runtime.stdout)
                    return 0
        parser.print_help(file=runtime.stdout)
        return 0

    if action == "search":
        ok_q, cleaned_q = _resolve_optional_query_arg(
            args.query,
            args.query_flag,
            max_length=200,
            stderr=runtime.stderr,
            redact=redact,
        )
        if not ok_q:
            return 1

        cleaned_agency: str | None = None
        if args.agency_code is not None:
            cleaned_agency = args.agency_code.strip()
            if not cleaned_agency or len(cleaned_agency) > 64:
                _emit_line(
                    runtime.stderr,
                    "Error: --agency-code must be between 1 and 64 characters after trimming.",
                    redact,
                )
                return 1

        cleaned_category: str | None = None
        if args.category is not None:
            cleaned_category = args.category.strip()
            if not cleaned_category or len(cleaned_category) > 200:
                _emit_line(
                    runtime.stderr,
                    "Error: --category must be between 1 and 200 characters after trimming.",
                    redact,
                )
                return 1

        ok_fp, full_process = _parse_cli_optional_bool(args.full_process)
        if not ok_fp:
            _emit_line(
                runtime.stderr,
                'Error: --full-process must be "true" or "false".',
                redact,
            )
            return 1

        if args.page is not None and (args.page < 1 or args.page > 1000):
            _emit_line(
                runtime.stderr,
                "Error: --page must be an integer between 1 and 1000.",
                redact,
            )
            return 1

        if args.page_size is not None and (args.page_size < 1 or args.page_size > 50):
            _emit_line(
                runtime.stderr,
                "Error: --page-size must be an integer between 1 and 50.",
                redact,
            )
            return 1

        if args.mock:
            mock_res = _build_mock_procedures_search(
                q=cleaned_q,
                level=args.level,
                agency_code=cleaned_agency,
                category=cleaned_category,
                full_process=full_process,
                page=args.page,
                page_size=args.page_size,
            )
            if as_json:
                _emit_json(runtime.stdout, mock_res, redact)
            else:
                _emit_procedures_search_text(mock_res, runtime.stdout, redact)
            return 0

        if not _validate_url_flag(args.base_url, "--base-url", runtime.stderr, redact):
            return 1
        if not _validate_positive_timeout(args.timeout, runtime.stderr, redact):
            return 1
        api_key = _require_api_key_for_query(
            explicit_api_key=args.api_key,
            api_key_env=args.api_key_env,
            runtime=runtime,
            redact=redact,
        )
        if api_key is None:
            return 1
        base_url = args.base_url.rstrip("/")
        effective_transport = runtime.transport or _safe_cli_transport
        try:
            client = DosLawClient(
                api_key=api_key,
                base_url=base_url,
                timeout=args.timeout,
                transport=effective_transport,
            )
            output = client.search_procedures(
                q=cleaned_q,
                level=args.level,
                agency_code=cleaned_agency,
                category=cleaned_category,
                full_process=full_process,
                page=args.page,
                page_size=args.page_size,
            )
        except DosLawApiError as exc:
            _emit_line(
                runtime.stderr,
                f"Error: procedures search failed (HTTP {exc.status}): {exc}",
                redact,
            )
            return 1
        except Exception as exc:
            _emit_line(runtime.stderr, f"Error: procedures search failed: {exc}", redact)
            return 1

        if as_json:
            _emit_json(runtime.stdout, output, redact)
        else:
            _emit_procedures_search_text(
                output if isinstance(output, Mapping) else {}, runtime.stdout, redact
            )
        return 0

    if action == "detail":
        raw_code = str(args.code_or_slug)
        if not is_valid_procedure_code_or_slug(raw_code):
            _emit_line(
                runtime.stderr,
                f'Error: invalid procedure code or slug "{raw_code}". Expected 1..200 ASCII characters matching [A-Za-z0-9][A-Za-z0-9._-]{{0,199}} (must start with an ASCII letter or digit) and no \'..\'.',
                redact,
            )
            return 1
        cleaned_code = raw_code.strip()

        cleaned_as_of: str | None = None
        if args.as_of_date is not None:
            parsed_date = parse_iso_date(str(args.as_of_date))
            if parsed_date is None:
                _emit_line(
                    runtime.stderr,
                    "Error: --as-of must be a valid ISO date (YYYY-MM-DD).",
                    redact,
                )
                return 1
            cleaned_as_of = parsed_date

        if args.mock:
            mock_detail = _build_mock_procedure_detail(
                cleaned_code, as_of_date=cleaned_as_of
            )
            if as_json:
                _emit_json(runtime.stdout, mock_detail, redact)
            else:
                _emit_procedure_detail_text(mock_detail, runtime.stdout, redact)
            return 0

        if not _validate_url_flag(args.base_url, "--base-url", runtime.stderr, redact):
            return 1
        if not _validate_positive_timeout(args.timeout, runtime.stderr, redact):
            return 1
        api_key = _require_api_key_for_query(
            explicit_api_key=args.api_key,
            api_key_env=args.api_key_env,
            runtime=runtime,
            redact=redact,
        )
        if api_key is None:
            return 1
        base_url = args.base_url.rstrip("/")
        effective_transport = runtime.transport or _safe_cli_transport
        try:
            client = DosLawClient(
                api_key=api_key,
                base_url=base_url,
                timeout=args.timeout,
                transport=effective_transport,
            )
            detail = client.get_procedure(cleaned_code, as_of_date=cleaned_as_of)
        except DosLawApiError as exc:
            _emit_line(
                runtime.stderr,
                f"Error: procedures detail failed (HTTP {exc.status}): {exc}",
                redact,
            )
            return 1
        except Exception as exc:
            _emit_line(runtime.stderr, f"Error: procedures detail failed: {exc}", redact)
            return 1

        if as_json:
            _emit_json(runtime.stdout, detail, redact)
        else:
            _emit_procedure_detail_text(
                detail if isinstance(detail, Mapping) else {}, runtime.stdout, redact
            )
        return 0

    _emit_line(
        runtime.stderr,
        f'Error: unknown procedures subcommand "{action}". Expected search, detail, or --validate-code <code_or_slug>.',
        redact,
    )
    return 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="dos-law-check",
        description=(
            "Zero-dependency Python CLI for api.dos.ai/v1/law "
            "(diagnostics, MCP config init, stdio mcp-proxy, catalog/search/templates/precedents queries, offline validators, and Legal Watch webhook verification)."
        ),
        epilog=(
            "Security: Prefer DOS_API_KEY and DOS_LEGAL_WEBHOOK_SECRET environment variables. "
            "Secrets are never printed in CLI output, JSON reports, or errors."
        ),
    )
    parser.add_argument(
        "--version",
        action="version",
        version=f"%(prog)s {_get_package_version()}",
    )

    subparsers = parser.add_subparsers(dest="command", metavar="COMMAND")

    # 1. doctor
    p_doctor = subparsers.add_parser(
        "doctor",
        help="Run runtime, env hygiene, REST OpenAPI/search, MCP 2025-03-26, and portal checks.",
    )
    p_doctor.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help=f"REST API base URL (default: {DEFAULT_BASE_URL}).",
    )
    p_doctor.add_argument(
        "--mcp-url",
        "--mcp-endpoint",
        dest="mcp_url",
        default=DEFAULT_MCP_URL,
        help=f"Streamable HTTP MCP endpoint (default: {DEFAULT_MCP_URL}).",
    )
    p_doctor.add_argument(
        "--portal-url",
        default=None,
        help="Optional web portal URL to verify HTTP reachability.",
    )
    p_doctor.add_argument(
        "--check-portal",
        action="store_true",
        help=f"Enable portal reachability check against {DEFAULT_PORTAL_URL} when --portal-url is omitted.",
    )
    p_doctor.add_argument(
        "--api-key",
        default=None,
        help="API key override (prefer DOS_API_KEY env var).",
    )
    p_doctor.add_argument(
        "--api-key-env",
        default=DEFAULT_API_KEY_ENV,
        help=f"Env var name for API key (default: {DEFAULT_API_KEY_ENV}).",
    )
    p_doctor.add_argument(
        "--secret-env",
        default=DEFAULT_WEBHOOK_SECRET_ENV,
        help=f"Env var name for webhook secret (default: {DEFAULT_WEBHOOK_SECRET_ENV}).",
    )
    p_doctor.add_argument(
        "--query",
        default=DEFAULT_QUERY,
        help=f"Probe query for authenticated search check (default: {DEFAULT_QUERY!r}).",
    )
    p_doctor.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_DOCTOR_TIMEOUT,
        help=f"HTTP timeout in seconds (default: {DEFAULT_DOCTOR_TIMEOUT}).",
    )
    p_doctor.add_argument(
        "--json",
        action="store_true",
        help="Emit structured JSON output.",
    )

    # 2. rest-check
    p_rest = subparsers.add_parser(
        "rest-check",
        help="Verify GET /openapi.json and optional authenticated POST /search.",
    )
    p_rest.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help=f"REST API base URL (default: {DEFAULT_BASE_URL}).",
    )
    p_rest.add_argument(
        "--api-key",
        default=None,
        help="API key override (prefer DOS_API_KEY env var).",
    )
    p_rest.add_argument(
        "--api-key-env",
        default=DEFAULT_API_KEY_ENV,
        help=f"Env var name for API key (default: {DEFAULT_API_KEY_ENV}).",
    )
    p_rest.add_argument(
        "--query",
        default=DEFAULT_QUERY,
        help=f"Probe query for authenticated search check (default: {DEFAULT_QUERY!r}).",
    )
    p_rest.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_DOCTOR_TIMEOUT,
        help=f"HTTP timeout in seconds (default: {DEFAULT_DOCTOR_TIMEOUT}).",
    )
    p_rest.add_argument(
        "--json",
        action="store_true",
        help="Emit structured JSON output.",
    )

    # 3. catalog
    p_catalog = subparsers.add_parser(
        "catalog",
        help="Browse legal document catalog via GET /catalog.",
    )
    p_catalog.add_argument(
        "query",
        nargs="?",
        default=None,
        help=(
            f"Optional catalog search query (max {CATALOG_QUERY_MAX_LENGTH} chars; "
            "alternative to --q / --query)."
        ),
    )
    p_catalog.add_argument(
        "--q",
        dest="q_flag",
        action="append",
        default=None,
        help=(
            f"Optional catalog search query (max {CATALOG_QUERY_MAX_LENGTH} chars; "
            "alias for --query)."
        ),
    )
    p_catalog.add_argument(
        "--query",
        dest="query_flag",
        action="append",
        default=None,
        help=f"Optional catalog search query (max {CATALOG_QUERY_MAX_LENGTH} chars).",
    )
    p_catalog.add_argument("--domain", default=None, help="Legal domain filter slug.")
    p_catalog.add_argument(
        "--doc-type",
        dest="doc_type",
        default=None,
        help="Canonical or alias document type (e.g., nd, luat, nghi_dinh).",
    )
    p_catalog.add_argument(
        "--as-of",
        "--as-of-date",
        dest="as_of_date",
        default=None,
        help="Point-in-time date (YYYY-MM-DD).",
    )
    p_catalog.add_argument(
        "--status",
        choices=_CATALOG_STATUSES,
        default=None,
        help="Effectiveness status filter.",
    )
    p_catalog.add_argument("--issuer", default=None, help="Issuing authority filter.")
    p_catalog.add_argument("--year", type=int, default=None, help="Issuance year filter.")
    p_catalog.add_argument(
        "--sort",
        choices=_CATALOG_SORTS,
        default=None,
        help="Sort order.",
    )
    p_catalog.add_argument("--page", type=int, default=None, help="Page number (>= 1).")
    p_catalog.add_argument("--limit", type=int, default=None, help="Page size (>= 1).")
    p_catalog.add_argument(
        "--scope",
        choices=_JURISDICTION_SCOPES,
        default=None,
        help="Jurisdiction scope filter (central, provincial, all).",
    )
    p_catalog.add_argument(
        "--province",
        default=None,
        help="Vietnam province slug or name filter (cannot combine with --scope central).",
    )
    p_catalog.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help=f"REST API base URL (default: {DEFAULT_BASE_URL}).",
    )
    p_catalog.add_argument(
        "--api-key",
        default=None,
        help="API key override (prefer DOS_API_KEY env var).",
    )
    p_catalog.add_argument(
        "--api-key-env",
        default=DEFAULT_API_KEY_ENV,
        help=f"Env var name for API key (default: {DEFAULT_API_KEY_ENV}).",
    )
    p_catalog.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_CLIENT_TIMEOUT,
        help=f"HTTP timeout in seconds (default: {DEFAULT_CLIENT_TIMEOUT}).",
    )
    p_catalog.add_argument(
        "--json",
        action="store_true",
        help="Emit raw JSON response.",
    )

    # 4. search
    p_search = subparsers.add_parser(
        "search",
        help="Run bitemporal Vietnamese legal search via POST /search.",
    )
    p_search.add_argument("query", help="Legal search query or citation.")
    p_search.add_argument(
        "--as-of",
        "--as-of-date",
        dest="as_of_date",
        default=None,
        help="Point-in-time date (YYYY-MM-DD).",
    )
    p_search.add_argument(
        "--domain",
        "--domains",
        dest="domains",
        action="append",
        default=None,
        help="Domain slug (repeatable or comma-separated).",
    )
    p_search.add_argument(
        "--doc-type",
        dest="doc_type",
        choices=_CATALOG_DOC_TYPE_INPUTS,
        metavar="DOC_TYPE",
        default=None,
        help="Canonical or alias document type filter (e.g., nd, luat, nghi_dinh).",
    )
    p_search.add_argument(
        "--status",
        choices=_CATALOG_STATUSES,
        default=None,
        help="Effectiveness status filter (effective, amended, expired, not_yet_effective).",
    )
    p_search.add_argument(
        "--issuer",
        default=None,
        help="Issuing authority filter (1..120 characters, trimmed).",
    )
    p_search.add_argument(
        "--year",
        type=int,
        default=None,
        help="Promulgation year filter (1945..2100).",
    )
    p_search.add_argument(
        "--search-in",
        dest="search_in",
        choices=_SEARCH_IN_SCOPES,
        default=None,
        help="Target field scope to match (all, number, title, content).",
    )
    p_search.add_argument(
        "--min-tier",
        dest="min_tier",
        choices=_QUALITY_TIERS,
        default=None,
        help="Minimum quality tier filter.",
    )
    p_search.add_argument("--limit", type=int, default=None, help="Maximum items to return.")
    p_search.add_argument(
        "--scope",
        choices=_JURISDICTION_SCOPES,
        default=None,
        help="Jurisdiction scope filter (central, provincial, all).",
    )
    p_search.add_argument(
        "--province",
        default=None,
        help="Vietnam province slug or name filter (cannot combine with --scope central).",
    )
    p_search.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help=f"REST API base URL (default: {DEFAULT_BASE_URL}).",
    )
    p_search.add_argument(
        "--api-key",
        default=None,
        help="API key override (prefer DOS_API_KEY env var).",
    )
    p_search.add_argument(
        "--api-key-env",
        default=DEFAULT_API_KEY_ENV,
        help=f"Env var name for API key (default: {DEFAULT_API_KEY_ENV}).",
    )
    p_search.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_CLIENT_TIMEOUT,
        help=f"HTTP timeout in seconds (default: {DEFAULT_CLIENT_TIMEOUT}).",
    )
    p_search.add_argument(
        "--json",
        action="store_true",
        help="Emit raw JSON response.",
    )

    # 5. verify-webhook
    p_verify = subparsers.add_parser(
        "verify-webhook",
        help="Verify X-DOS-Legal-Signature HMAC-SHA256 webhook payload offline.",
    )
    p_verify.add_argument(
        "--signature",
        required=True,
        help=f"Value of {HEADER_SIGNATURE} header (e.g., v1=<64-hex>).",
    )
    p_verify.add_argument(
        "--timestamp",
        required=True,
        help=f"Unix timestamp in seconds from {HEADER_TIMESTAMP}.",
    )
    body_group = p_verify.add_mutually_exclusive_group(required=True)
    body_group.add_argument(
        "--body",
        default=None,
        help="Raw UTF-8 webhook request body string.",
    )
    body_group.add_argument(
        "--body-file",
        dest="body_file",
        default=None,
        help="Path to raw webhook request body file (byte-exact).",
    )
    p_verify.add_argument(
        "--delivery-id",
        dest="delivery_id",
        default=None,
        help=f"Optional UUID from {HEADER_DELIVERY_ID} header.",
    )
    p_verify.add_argument(
        "--secret-env",
        dest="secret_env",
        default=DEFAULT_WEBHOOK_SECRET_ENV,
        help=f"Env var holding webhook signing secret (default: {DEFAULT_WEBHOOK_SECRET_ENV}).",
    )
    p_verify.add_argument(
        "--tolerance",
        type=int,
        default=DEFAULT_TOLERANCE_SECONDS,
        help=f"Replay window tolerance in seconds (default: {DEFAULT_TOLERANCE_SECONDS}).",
    )
    p_verify.add_argument(
        "--json",
        action="store_true",
        help="Emit structured JSON output.",
    )

    # 6. init
    client_list = ", ".join(SUPPORTED_INIT_CLIENTS)
    p_init = subparsers.add_parser(
        "init",
        help=f"Print or non-destructively write/merge MCP config for a local client ({client_list}).",
        description=f"Generate MCP client configuration for one of: {client_list}.",
    )
    p_init.add_argument(
        "client",
        nargs="?",
        default=None,
        help=f"Target client name ({client_list}).",
    )
    p_init.add_argument(
        "--list",
        dest="list_clients",
        action="store_true",
        help="List all supported local MCP clients with format and default target path.",
    )
    p_init.add_argument(
        "--format",
        default=None,
        help="Output format (for --list: text|json; for <client>: raw|text|json|toml|yaml).",
    )
    p_init.add_argument(
        "--write",
        default=None,
        help="Write template to file path (merges JSON when --force is set; refuses overwrite without --force).",
    )
    p_init.add_argument(
        "--dry-run",
        dest="dry_run",
        action="store_true",
        help="Preview the planned create/merge/overwrite action and content without writing to disk.",
    )
    p_init.add_argument(
        "--force",
        action="store_true",
        help="Merge dos-law into an existing JSON config or overwrite an existing TOML/YAML config.",
    )

    # 7. mcp-proxy
    p_mcp_proxy = subparsers.add_parser(
        "mcp-proxy",
        help="Bridge stdio JSON-RPC 2.0 streams to a Streamable HTTP MCP 2025-03-26 endpoint.",
    )
    p_mcp_proxy.add_argument(
        "--endpoint",
        default=DEFAULT_MCP_ENDPOINT,
        help=f"Streamable HTTP MCP endpoint URL (default: {DEFAULT_MCP_ENDPOINT}).",
    )
    p_mcp_proxy.add_argument(
        "--api-key-env",
        dest="api_key_env",
        default=DEFAULT_API_KEY_ENV,
        help=f"Env var holding API key (default: {DEFAULT_API_KEY_ENV}).",
    )
    p_mcp_proxy.add_argument(
        "--timeout-ms",
        dest="timeout_ms",
        type=float,
        default=DEFAULT_MCP_PROXY_TIMEOUT_MS,
        help=f"Upstream HTTP request timeout in milliseconds (default: {int(DEFAULT_MCP_PROXY_TIMEOUT_MS)}).",
    )

    # 8. audit-citations
    p_audit = subparsers.add_parser(
        "audit-citations",
        help="Scan a contract/memo file (or '-' for stdin) for Vietnamese legal citations and verify effectiveness.",
    )
    p_audit.add_argument(
        "file",
        nargs="?",
        default=None,
        help="Path to UTF-8 text/Markdown file (<= 2 MiB), or '-' to read from stdin.",
    )
    p_audit.add_argument(
        "--offline",
        "--extract-only",
        dest="offline",
        action="store_true",
        help="Extract citations locally without making network calls.",
    )
    p_audit.add_argument(
        "--as-of",
        "--as-of-date",
        dest="as_of_date",
        default=None,
        help="Point-in-time evaluation date (YYYY-MM-DD, default: today UTC+7).",
    )
    p_audit.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help=f"REST API base URL (default: {DEFAULT_BASE_URL}).",
    )
    p_audit.add_argument(
        "--api-key",
        default=None,
        help="API key override (prefer DOS_API_KEY env var).",
    )
    p_audit.add_argument(
        "--api-key-env",
        dest="api_key_env",
        default=DEFAULT_API_KEY_ENV,
        help=f"Env var name for API key (default: {DEFAULT_API_KEY_ENV}).",
    )
    p_audit.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_CLIENT_TIMEOUT,
        help=f"HTTP timeout in seconds (default: {DEFAULT_CLIENT_TIMEOUT}).",
    )
    p_audit.add_argument(
        "--json",
        action="store_true",
        help="Emit structured JSON report.",
    )
    p_audit.add_argument(
        "--fail-on-invalid",
        dest="fail_on_invalid",
        action="store_true",
        help="Exit with code 1 when any citation is expired, repealed, amended-replaced, or unresolved.",
    )

    # 9. mcp-test
    p_mcp_test = subparsers.add_parser(
        "mcp-test",
        help="Run end-to-end MCP 2025-03-26 handshake, tools/list, and tools/call verification (supports offline --mock).",
    )
    p_mcp_test.add_argument(
        "--endpoint",
        default=DEFAULT_MCP_ENDPOINT,
        help=f"Streamable HTTP MCP endpoint URL (default: {DEFAULT_MCP_ENDPOINT}).",
    )
    p_mcp_test.add_argument(
        "--api-key-env",
        dest="api_key_env",
        default=DEFAULT_API_KEY_ENV,
        help=f"Env var holding API key (default: {DEFAULT_API_KEY_ENV}).",
    )
    p_mcp_test.add_argument(
        "--tool",
        default=None,
        help="Specific MCP tool name to execute with --args (overrides --all and default search_laws).",
    )
    p_mcp_test.add_argument(
        "--args",
        default=None,
        help="JSON object of arguments for --tool (default: '{}').",
    )
    p_mcp_test.add_argument(
        "--all",
        action="store_true",
        help="Execute the 6 safe read-only smoke tools (search_laws, verify_citation, check_effectiveness, assess_regulatory_impact, search_precedents, search_templates).",
    )
    p_mcp_test.add_argument(
        "--mock",
        action="store_true",
        help="Start an ephemeral local loopback Streamable HTTP MCP mock server (offline, no API key required).",
    )
    p_mcp_test.add_argument(
        "--json",
        action="store_true",
        help="Emit structured JSON report.",
    )
    p_mcp_test.add_argument(
        "--timeout-ms",
        dest="timeout_ms",
        type=float,
        default=DEFAULT_MCP_TEST_TIMEOUT_MS,
        help=f"HTTP request timeout in milliseconds (default: {int(DEFAULT_MCP_TEST_TIMEOUT_MS)}).",
    )

    # 10. templates
    p_templates = subparsers.add_parser(
        "templates",
        help="Search/fetch Official Legal Templates (GET /templates) or run zero-network ID/URL validators.",
    )
    p_templates.add_argument(
        "query",
        nargs="?",
        default=None,
        help="Optional search query for templates (alternative to --query).",
    )
    p_templates.add_argument(
        "--query",
        dest="query_flag",
        default=None,
        help="Optional search query for templates (1..200 chars).",
    )
    p_templates.add_argument(
        "--id",
        dest="template_id",
        default=None,
        help="Fetch single template detail by canonical ID (proc:..., app:..., or curated:...).",
    )
    p_templates.add_argument(
        "--docx",
        dest="docx_id",
        default=None,
        help="Download a curated contract template as a binary .docx file (curated:<slug>).",
    )
    p_templates.add_argument(
        "--out",
        dest="out_path",
        default=None,
        help="Output file path for --docx download (defaults to server filename or <slug>.docx).",
    )
    p_templates.add_argument(
        "--force",
        action="store_true",
        help="Overwrite an existing output file when using --docx.",
    )
    p_templates.add_argument(
        "--source-type",
        dest="source_type",
        choices=TEMPLATE_SOURCE_FILTERS,
        default=None,
        help="Template source filter (all, curated_contract, procedure, appendix).",
    )
    p_templates.add_argument(
        "--status",
        choices=TEMPLATE_STATUS_FILTERS,
        default=None,
        help="Template effectiveness status filter (all, valid, amended, expired).",
    )
    p_templates.add_argument(
        "--domain",
        default=None,
        help="Legal domain filter slug (1..160 chars).",
    )
    p_templates.add_argument(
        "--as-of",
        "--as-of-date",
        dest="as_of_date",
        default=None,
        help="Point-in-time date (YYYY-MM-DD).",
    )
    p_templates.add_argument(
        "--page",
        type=int,
        default=None,
        help="Page number (1..1000).",
    )
    p_templates.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Page size (1..100).",
    )
    p_templates.add_argument(
        "--validate-id",
        dest="validate_id",
        default=None,
        help="Offline zero-network validator for a template ID (exit 0 valid, 1 invalid).",
    )
    p_templates.add_argument(
        "--check-url",
        dest="check_url",
        default=None,
        help="Offline zero-network validator for an official Vietnamese government download URL (exit 0 safe, 1 rejected).",
    )
    p_templates.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help=f"REST API base URL (default: {DEFAULT_BASE_URL}).",
    )
    p_templates.add_argument(
        "--api-key",
        default=None,
        help="API key override (prefer DOS_API_KEY env var).",
    )
    p_templates.add_argument(
        "--api-key-env",
        dest="api_key_env",
        default=DEFAULT_API_KEY_ENV,
        help=f"Env var name for API key (default: {DEFAULT_API_KEY_ENV}).",
    )
    p_templates.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_CLIENT_TIMEOUT,
        help=f"HTTP timeout in seconds (default: {DEFAULT_CLIENT_TIMEOUT}).",
    )
    p_templates.add_argument(
        "--json",
        action="store_true",
        help="Emit structured JSON output.",
    )

    # 11. precedents
    p_precedents = subparsers.add_parser(
        "precedents",
        help="Search/fetch Supreme Court Precedents / Án lệ (GET /case-law) or run zero-network slug validation.",
    )
    p_precedents.add_argument(
        "query",
        nargs="?",
        default=None,
        help="Optional search query for case law precedents (alternative to --query).",
    )
    p_precedents.add_argument(
        "--query",
        dest="query_flag",
        default=None,
        help="Optional search query for case law precedents (1..300 chars).",
    )
    p_precedents.add_argument(
        "--slug",
        default=None,
        help="Fetch single precedent detail by kebab-case slug (e.g., an-le-so-01-2016-al).",
    )
    p_precedents.add_argument(
        "--domain",
        choices=CASE_LAW_DOMAINS,
        default=None,
        help="Case law domain filter slug.",
    )
    p_precedents.add_argument(
        "--status",
        choices=CASE_LAW_STATUSES,
        default=None,
        help="Case law status filter (active, superseded, revoked).",
    )
    p_precedents.add_argument(
        "--year",
        type=int,
        default=None,
        help="Promulgation year filter (2000..2100).",
    )
    p_precedents.add_argument(
        "--doc-uri",
        dest="doc_uri",
        default=None,
        help="Filter precedents linked to a canonical ELI/AKN document URI.",
    )
    p_precedents.add_argument(
        "--as-of",
        "--as-of-date",
        dest="as_of_date",
        default=None,
        help="Unsupported by GET /case-law (returns an error; use --year instead).",
    )
    p_precedents.add_argument(
        "--page",
        type=int,
        default=None,
        help="Page number (1..200).",
    )
    p_precedents.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Page size (1..50).",
    )
    p_precedents.add_argument(
        "--validate-slug",
        dest="validate_slug",
        default=None,
        help="Offline zero-network validator for a case law slug (exit 0 valid, 1 invalid).",
    )
    p_precedents.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help=f"REST API base URL (default: {DEFAULT_BASE_URL}).",
    )
    p_precedents.add_argument(
        "--api-key",
        default=None,
        help="API key override (prefer DOS_API_KEY env var).",
    )
    p_precedents.add_argument(
        "--api-key-env",
        dest="api_key_env",
        default=DEFAULT_API_KEY_ENV,
        help=f"Env var name for API key (default: {DEFAULT_API_KEY_ENV}).",
    )
    p_precedents.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_CLIENT_TIMEOUT,
        help=f"HTTP timeout in seconds (default: {DEFAULT_CLIENT_TIMEOUT}).",
    )
    p_precedents.add_argument(
        "--json",
        action="store_true",
        help="Emit structured JSON output.",
    )

    # 12. hs
    p_hs = subparsers.add_parser(
        "hs",
        help="Search/inspect Vietnam HS codes & tariff rates, calculate landed tax, or normalize HS codes offline (/v1/law/hs-codes).",
    )
    p_hs.add_argument(
        "--normalize",
        dest="normalize_code",
        default=None,
        help="Offline HS code normalization & validation (2/4/6/8 ASCII digits; exit 0 valid, 1 invalid).",
    )
    p_hs.add_argument(
        "--json",
        action="store_true",
        help="Emit structured JSON output.",
    )
    hs_subparsers = p_hs.add_subparsers(dest="hs_action")

    # 12a. hs search
    p_hs_search = hs_subparsers.add_parser(
        "search",
        help="Search Vietnam HS codes (GET /hs-codes or offline --mock).",
    )
    p_hs_search.add_argument(
        "query",
        nargs="?",
        default=None,
        help="Optional search query for HS codes or descriptions (1..200 chars).",
    )
    p_hs_search.add_argument(
        "--query",
        dest="query_flag",
        default=None,
        help="Optional search query for HS codes (alternative to positional query).",
    )
    p_hs_search.add_argument(
        "--chapter",
        default=None,
        help="2-digit ASCII HS chapter filter (e.g., 01..97).",
    )
    p_hs_search.add_argument(
        "--level",
        type=int,
        choices=HS_CODE_LEVELS,
        default=None,
        help="HS code digit level filter (2, 4, 6, or 8).",
    )
    p_hs_search.add_argument(
        "--regime",
        choices=HS_TARIFF_REGIMES,
        default=None,
        help="Tariff regime filter (e.g., MFN, EVFTA, ATIGA, CPTPP).",
    )
    p_hs_search.add_argument(
        "--as-of",
        "--as-of-date",
        dest="as_of_date",
        default=None,
        help="Point-in-time date (YYYY-MM-DD).",
    )
    p_hs_search.add_argument(
        "--page",
        type=int,
        default=None,
        help="Page number (1..200).",
    )
    p_hs_search.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Page size (1..50).",
    )
    p_hs_search.add_argument(
        "--mock",
        action="store_true",
        help="Return deterministic offline mock HS search results (no API key or network required).",
    )
    p_hs_search.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help=f"REST API base URL (default: {DEFAULT_BASE_URL}).",
    )
    p_hs_search.add_argument(
        "--api-key",
        default=None,
        help="API key override (prefer DOS_API_KEY env var).",
    )
    p_hs_search.add_argument(
        "--api-key-env",
        dest="api_key_env",
        default=DEFAULT_API_KEY_ENV,
        help=f"Env var name for API key (default: {DEFAULT_API_KEY_ENV}).",
    )
    p_hs_search.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_CLIENT_TIMEOUT,
        help=f"HTTP timeout in seconds (default: {DEFAULT_CLIENT_TIMEOUT}).",
    )
    p_hs_search.add_argument(
        "--json",
        action="store_true",
        default=argparse.SUPPRESS,
        help="Emit structured JSON output.",
    )

    # 12b. hs detail
    p_hs_detail = hs_subparsers.add_parser(
        "detail",
        help="Inspect a single HS code and its tariff rates (GET /hs-codes/{code} or offline --mock).",
    )
    p_hs_detail.add_argument(
        "code",
        help="HS code (2, 4, 6, or 8 ASCII digits; optional '.' or space separators).",
    )
    p_hs_detail.add_argument(
        "--regime",
        choices=HS_TARIFF_REGIMES,
        default=None,
        help="Optional tariff regime filter (e.g., MFN, EVFTA, ATIGA).",
    )
    p_hs_detail.add_argument(
        "--as-of",
        "--as-of-date",
        dest="as_of_date",
        default=None,
        help="Point-in-time date (YYYY-MM-DD).",
    )
    p_hs_detail.add_argument(
        "--mock",
        action="store_true",
        help="Return deterministic offline mock HS code detail (no API key or network required).",
    )
    p_hs_detail.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help=f"REST API base URL (default: {DEFAULT_BASE_URL}).",
    )
    p_hs_detail.add_argument(
        "--api-key",
        default=None,
        help="API key override (prefer DOS_API_KEY env var).",
    )
    p_hs_detail.add_argument(
        "--api-key-env",
        dest="api_key_env",
        default=DEFAULT_API_KEY_ENV,
        help=f"Env var name for API key (default: {DEFAULT_API_KEY_ENV}).",
    )
    p_hs_detail.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_CLIENT_TIMEOUT,
        help=f"HTTP timeout in seconds (default: {DEFAULT_CLIENT_TIMEOUT}).",
    )
    p_hs_detail.add_argument(
        "--json",
        action="store_true",
        default=argparse.SUPPRESS,
        help="Emit structured JSON output.",
    )

    # 12c. hs calc
    p_hs_calc = hs_subparsers.add_parser(
        "calc",
        help="Calculate Vietnam import duty, SCT, VAT, and landed cost (POST /hs-codes/calculate or offline --mock).",
    )
    p_hs_calc.add_argument(
        "code",
        help="HS code (2, 4, 6, or 8 ASCII digits; optional '.' or space separators).",
    )
    p_hs_calc.add_argument(
        "--cif",
        type=float,
        required=True,
        help="CIF value (> 0 and <= 1e15).",
    )
    p_hs_calc.add_argument(
        "--currency",
        choices=HS_TARIFF_CURRENCIES,
        default="VND",
        help="CIF currency (VND or USD, default: VND).",
    )
    p_hs_calc.add_argument(
        "--exchange-rate",
        dest="exchange_rate",
        type=float,
        default=None,
        help="VND per USD exchange rate (required when --currency USD).",
    )
    p_hs_calc.add_argument(
        "--regime",
        choices=HS_TARIFF_REGIMES,
        default="MFN",
        help="Tariff regime (default: MFN).",
    )
    p_hs_calc.add_argument(
        "--vat",
        type=float,
        default=None,
        help="Optional VAT rate override in percent (0..100).",
    )
    p_hs_calc.add_argument(
        "--sct",
        type=float,
        default=None,
        help="Optional Special Consumption Tax (SCT) rate override in percent (0..500).",
    )
    p_hs_calc.add_argument(
        "--as-of",
        "--as-of-date",
        dest="as_of_date",
        default=None,
        help="Point-in-time date (YYYY-MM-DD).",
    )
    p_hs_calc.add_argument(
        "--mock",
        action="store_true",
        help="Return deterministic offline mock tariff calculation (no API key or network required).",
    )
    p_hs_calc.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help=f"REST API base URL (default: {DEFAULT_BASE_URL}).",
    )
    p_hs_calc.add_argument(
        "--api-key",
        default=None,
        help="API key override (prefer DOS_API_KEY env var).",
    )
    p_hs_calc.add_argument(
        "--api-key-env",
        dest="api_key_env",
        default=DEFAULT_API_KEY_ENV,
        help=f"Env var name for API key (default: {DEFAULT_API_KEY_ENV}).",
    )
    p_hs_calc.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_CLIENT_TIMEOUT,
        help=f"HTTP timeout in seconds (default: {DEFAULT_CLIENT_TIMEOUT}).",
    )
    p_hs_calc.add_argument(
        "--json",
        action="store_true",
        default=argparse.SUPPRESS,
        help="Emit structured JSON output.",
    )

    # 13. procedures
    p_procedures = subparsers.add_parser(
        "procedures",
        help="Search/inspect Vietnamese Administrative Procedures (TTHC) or validate procedure codes/slugs offline (/v1/law/procedures).",
    )
    p_procedures.add_argument(
        "--validate-code",
        dest="validate_code",
        default=None,
        help="Offline zero-network validator for a TTHC procedure code or slug (exit 0 valid, 1 invalid).",
    )
    p_procedures.add_argument(
        "--json",
        action="store_true",
        help="Emit structured JSON output.",
    )
    proc_subparsers = p_procedures.add_subparsers(dest="procedures_action")

    # 13a. procedures search
    p_proc_search = proc_subparsers.add_parser(
        "search",
        help="Search Vietnamese Administrative Procedures (GET /procedures or offline --mock).",
    )
    p_proc_search.add_argument(
        "query",
        nargs="?",
        default=None,
        help="Optional search query for procedure name or code (1..200 chars).",
    )
    p_proc_search.add_argument(
        "--query",
        "--q",
        dest="query_flag",
        default=None,
        help="Optional search query (alternative to positional query).",
    )
    p_proc_search.add_argument(
        "--level",
        choices=PROCEDURE_LEVELS,
        default=None,
        help="Implementation level filter (ministry, province, or ward).",
    )
    p_proc_search.add_argument(
        "--agency-code",
        dest="agency_code",
        default=None,
        help="Promulgating agency code filter (1..64 chars, e.g., G12).",
    )
    p_proc_search.add_argument(
        "--category",
        default=None,
        help="Procedure domain/category filter (1..200 chars).",
    )
    p_proc_search.add_argument(
        "--full-process",
        dest="full_process",
        nargs="?",
        const="true",
        default=None,
        help="Filter for full-process online services (true/false; bare flag means true).",
    )
    p_proc_search.add_argument(
        "--page",
        type=int,
        default=None,
        help="Page number (1..1000).",
    )
    p_proc_search.add_argument(
        "--page-size",
        "--limit",
        dest="page_size",
        type=int,
        default=None,
        help="Page size (1..50).",
    )
    p_proc_search.add_argument(
        "--mock",
        action="store_true",
        help="Return deterministic offline mock TTHC search results (no API key or network required).",
    )
    p_proc_search.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help=f"REST API base URL (default: {DEFAULT_BASE_URL}).",
    )
    p_proc_search.add_argument(
        "--api-key",
        default=None,
        help="API key override (prefer DOS_API_KEY env var).",
    )
    p_proc_search.add_argument(
        "--api-key-env",
        dest="api_key_env",
        default=DEFAULT_API_KEY_ENV,
        help=f"Env var name for API key (default: {DEFAULT_API_KEY_ENV}).",
    )
    p_proc_search.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_CLIENT_TIMEOUT,
        help=f"HTTP timeout in seconds (default: {DEFAULT_CLIENT_TIMEOUT}).",
    )
    p_proc_search.add_argument(
        "--json",
        action="store_true",
        default=argparse.SUPPRESS,
        help="Emit structured JSON output.",
    )

    # 13b. procedures detail
    p_proc_detail = proc_subparsers.add_parser(
        "detail",
        help="Inspect a single Administrative Procedure by code or slug (GET /procedures/{code_or_slug} or offline --mock).",
    )
    p_proc_detail.add_argument(
        "code_or_slug",
        help="Canonical DVCQG procedure code (e.g., 2.002043.H26) or slug.",
    )
    p_proc_detail.add_argument(
        "--as-of",
        "--as-of-date",
        dest="as_of_date",
        default=None,
        help="Point-in-time date for legal-basis drift evaluation (YYYY-MM-DD).",
    )
    p_proc_detail.add_argument(
        "--mock",
        action="store_true",
        help="Return deterministic offline mock TTHC detail (no API key or network required).",
    )
    p_proc_detail.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help=f"REST API base URL (default: {DEFAULT_BASE_URL}).",
    )
    p_proc_detail.add_argument(
        "--api-key",
        default=None,
        help="API key override (prefer DOS_API_KEY env var).",
    )
    p_proc_detail.add_argument(
        "--api-key-env",
        dest="api_key_env",
        default=DEFAULT_API_KEY_ENV,
        help=f"Env var name for API key (default: {DEFAULT_API_KEY_ENV}).",
    )
    p_proc_detail.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_CLIENT_TIMEOUT,
        help=f"HTTP timeout in seconds (default: {DEFAULT_CLIENT_TIMEOUT}).",
    )
    p_proc_detail.add_argument(
        "--json",
        action="store_true",
        default=argparse.SUPPRESS,
        help="Emit structured JSON output.",
    )

    return parser


def run_cli(
    argv: Sequence[str] | None = None,
    *,
    env: Mapping[str, str] | None = None,
    stdin: TextIO | BinaryIO | None = None,
    stdout: TextIO | None = None,
    stderr: TextIO | None = None,
    transport: HttpTransport | None = None,
    now_seconds: Callable[[], int] | None = None,
    python_version: tuple[int, int, int] | None = None,
) -> int:
    """Execute the dos-law-check CLI and return a process exit code."""
    eff_env = os.environ if env is None else env
    eff_stdout = sys.stdout if stdout is None else stdout
    eff_stderr = sys.stderr if stderr is None else stderr
    runtime = CliRuntime(
        env=eff_env,
        stdout=eff_stdout,
        stderr=eff_stderr,
        stdin=stdin,
        transport=transport,
        now_seconds=now_seconds,
        python_version=python_version,
    )

    arg_list = list(sys.argv[1:] if argv is None else argv)
    parser = build_parser()
    if not arg_list:
        parser.print_help(file=eff_stdout)
        return 0

    cap_out = io.StringIO()
    cap_err = io.StringIO()
    try:
        with contextlib.redirect_stdout(cap_out), contextlib.redirect_stderr(cap_err):
            args = parser.parse_args(arg_list)
    except SystemExit as exc:
        inline_secrets: list[str | None] = [
            eff_env.get(DEFAULT_API_KEY_ENV),
            eff_env.get(DEFAULT_WEBHOOK_SECRET_ENV),
        ]
        for idx, token in enumerate(arg_list):
            if token == "--api-key" and idx + 1 < len(arg_list):
                inline_secrets.append(arg_list[idx + 1])
            elif token.startswith("--api-key="):
                inline_secrets.append(token.split("=", 1)[1])
            elif token == "--api-key-env" and idx + 1 < len(arg_list):
                inline_secrets.append(eff_env.get(arg_list[idx + 1]))
            elif token.startswith("--api-key-env="):
                inline_secrets.append(eff_env.get(token.split("=", 1)[1]))
            elif token == "--secret-env" and idx + 1 < len(arg_list):
                inline_secrets.append(eff_env.get(arg_list[idx + 1]))
            elif token.startswith("--secret-env="):
                inline_secrets.append(eff_env.get(token.split("=", 1)[1]))
        redact = create_redactor(*inline_secrets)
        out_text = cap_out.getvalue()
        err_text = cap_err.getvalue()
        if out_text:
            eff_stdout.write(redact(out_text))
        if err_text:
            eff_stderr.write(redact(err_text))
        if isinstance(exc.code, int):
            return exc.code
        return 0 if exc.code is None else 1

    if cap_out.getvalue():
        eff_stdout.write(cap_out.getvalue())
    if cap_err.getvalue():
        eff_stderr.write(cap_err.getvalue())

    handlers: dict[str, Callable[[argparse.Namespace, CliRuntime], int]] = {
        "doctor": _handle_doctor,
        "rest-check": _handle_rest_check,
        "catalog": _handle_catalog,
        "search": _handle_search,
        "templates": _handle_templates,
        "precedents": _handle_precedents,
        "audit-citations": _handle_audit_citations,
        "verify-webhook": _handle_verify_webhook,
        "init": _handle_init,
        "mcp-proxy": _handle_mcp_proxy,
        "mcp-test": _handle_mcp_test,
        "hs": _handle_hs,
        "procedures": _handle_procedures,
    }
    handler = handlers.get(args.command)
    if handler is None:
        parser.print_help(file=eff_stdout)
        return 0
    return handler(args, runtime)


def main(argv: Sequence[str] | None = None) -> int:
    """Console-script entrypoint for `dos-law-check` and `python -m dos_law`."""
    return run_cli(argv)


if __name__ == "__main__":
    raise SystemExit(main())
