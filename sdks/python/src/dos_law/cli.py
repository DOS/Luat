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
    TEMPLATE_SOURCE_FILTERS,
    TEMPLATE_STATUS_FILTERS,
    CatalogDocTypeInput,
    JurisdictionScope,
    SearchInScope,
)
from .uri import (
    is_valid_case_law_slug,
    is_valid_curated_template_id,
    is_valid_document_uri,
    is_valid_docx_download_path,
    is_valid_template_id,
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
    redact = create_redactor(
        runtime.env.get(DEFAULT_API_KEY_ENV),
        runtime.env.get(DEFAULT_WEBHOOK_SECRET_ENV),
    )
    client = args.client
    if not client:
        supported = ", ".join(SUPPORTED_INIT_CLIENTS)
        _emit_line(
            runtime.stderr,
            f"Error: init requires a <client> argument ({supported}).",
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
    if args.write is None:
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
                else:
                    _emit_line(
                        runtime.stderr,
                        f'Error: target file already exists: {target_raw}. Re-run with --force to merge the "dos-law" entry without removing existing servers.',
                        redact,
                    )
                return 1

            if template.format == "toml":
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
        "--write",
        default=None,
        help="Write template to file path (merges JSON when --force is set; refuses overwrite without --force).",
    )
    p_init.add_argument(
        "--force",
        action="store_true",
        help="Merge dos-law into an existing JSON config or overwrite an existing TOML config.",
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
