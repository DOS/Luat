from __future__ import annotations

import json
import math
import threading
import time
from typing import Any, Callable, Mapping, Sequence

from .business_risk import (
    _build_check_business_risk_payload,
    _build_check_invoice_vendor_risk_payload,
    _build_subscribe_changes_payload,
    _validate_iso_date,
)
from .client import (
    DEFAULT_MAX_RETRIES,
    DEFAULT_RETRY_BASE_DELAY,
    DEFAULT_RETRY_MAX_DELAY,
    HttpTransport,
    _build_assess_regulatory_impact_payload,
    _build_case_law_search_params,
    _build_hs_code_mcp_search_args,
    _build_hs_tariff_mcp_get_args,
    _build_list_templates_params,
    _build_procedure_search_params,
    _build_search_laws_payload,
    _compute_retry_delay_seconds,
    _default_transport,
    _validate_case_law_slug,
    _validate_procedure_code_or_slug,
    _validate_retry_config,
    _validate_template_id,
)
from .types import (
    CaseLawDomain,
    CaseLawStatus,
    CatalogDocTypeInput,
    CoreRelationType,
    EffectivenessStatus,
    EntityProfile,
    HsCodeLevel,
    HsTariffRegime,
    ImpactLevel,
    InvoiceType,
    JurisdictionScope,
    LegalLocale,
    ProcedureLevel,
    QualityTier,
    SearchInScope,
    TemplateSourceFilter,
    TemplateStatusFilter,
    PIT_BHXH_REGIONS,
    PIT_BHXH_WORKER_TYPES,
    PIT_TAX_RESIDENCIES,
    PitBhxhRegion,
    PitBhxhWorkerType,
    PitTaxResidency,
    VAT_CUTOVER_CATEGORIES,
    VAT_TAX_METHODS,
    VAT_TRANSACTION_TYPES,
    VatCutoverCategory,
    VatTaxMethod,
    VatTransactionType,
    WatchDeliveryMode,
    WatchSubscriptionScope,
)

MCP_PROTOCOL_VERSION = "2025-03-26"
DEFAULT_MCP_URL = "https://api.dos.ai/mcp/law"
DEFAULT_MCP_ENDPOINT = DEFAULT_MCP_URL
CASE_LAW_MCP_TOOL_NAMES: tuple[str, ...] = (
    "search_precedents",
    "get_precedent",
)
TEMPLATE_MCP_TOOL_NAMES: tuple[str, ...] = (
    "search_templates",
    "get_template",
)
HS_MCP_TOOL_NAMES: tuple[str, ...] = (
    "search_hs_codes",
    "get_hs_tariff",
)
PROCEDURES_MCP_TOOL_NAMES: tuple[str, ...] = (
    "search_procedures",
    "get_procedure",
)
COMPLIANCE_SCREENER_MCP_TOOL_NAMES: tuple[str, ...] = (
    "screen_decree_141",
    "screen_decree_441",
    "check_vat_2027",
    "check_pit_bhxh_2026",
)


class DosLawMcpError(RuntimeError):
    def __init__(self, code: int, message: str, data: Any = None) -> None:
        super().__init__(f"MCP JSON-RPC error {code}: {message}")
        self.code = code
        self.data = data


def _parse_sse_jsonrpc(raw_sse: str) -> dict[str, Any]:
    data_lines: list[str] = []
    last_parsed: dict[str, Any] | None = None
    for line in raw_sse.splitlines():
        if line.startswith("data:"):
            data_lines.append(line[5:].lstrip())
        elif not line.strip() and data_lines:
            payload = "\n".join(data_lines).strip()
            data_lines.clear()
            if payload and payload != "[DONE]":
                last_parsed = json.loads(payload)
    if data_lines:
        payload = "\n".join(data_lines).strip()
        if payload and payload != "[DONE]":
            last_parsed = json.loads(payload)
    if last_parsed is None:
        raise RuntimeError("MCP SSE stream ended without a JSON-RPC payload")
    return last_parsed


class DosLawMcpClient:
    def __init__(
        self,
        api_key: str,
        *,
        endpoint: str = DEFAULT_MCP_URL,
        protocol_version: str = MCP_PROTOCOL_VERSION,
        client_name: str = "dos-law",
        client_version: str = "0.56.0",
        timeout: float = 30.0,
        max_retries: int = DEFAULT_MAX_RETRIES,
        retry_base_delay: float = DEFAULT_RETRY_BASE_DELAY,
        retry_max_delay: float = DEFAULT_RETRY_MAX_DELAY,
        sleep: Callable[[float], None] | None = None,
        transport: HttpTransport | None = None,
    ) -> None:
        if not api_key:
            raise ValueError("DosLawMcpClient requires a non-empty api_key (dos_sk_...)")
        _validate_retry_config(max_retries, retry_base_delay, retry_max_delay)
        self._api_key = api_key
        self._endpoint = endpoint
        self._protocol_version = protocol_version
        self._client_name = client_name
        self._client_version = client_version
        self._timeout = timeout
        self._max_retries = max_retries
        self._retry_base_delay = retry_base_delay
        self._retry_max_delay = retry_max_delay
        self._sleep = sleep or time.sleep
        self._transport = transport or _default_transport
        self._next_id = 1
        self._session_id: str | None = None
        self._session_generation = 0
        self._session_lock = threading.Lock()

    def _reset_session(self) -> tuple[str | None, int]:
        with self._session_lock:
            self._session_id = None
            self._session_generation += 1
            return None, self._session_generation

    def _capture_session(self) -> tuple[str | None, int]:
        with self._session_lock:
            return self._session_id, self._session_generation

    def _apply_session_from_response(
        self,
        status: int,
        returned_session: str,
        sent_session_id: str | None,
        sent_generation: int,
    ) -> None:
        with self._session_lock:
            if status == 404:
                if (
                    sent_session_id is not None
                    and self._session_generation == sent_generation
                    and self._session_id == sent_session_id
                ):
                    self._session_id = None
                    self._session_generation += 1
                return
            if returned_session and self._session_generation == sent_generation:
                self._session_id = returned_session

    def _build_headers(self, sent_session_id: str | None = None) -> dict[str, str]:
        headers: dict[str, str] = {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "MCP-Protocol-Version": self._protocol_version,
        }
        if sent_session_id:
            headers["Mcp-Session-Id"] = sent_session_id
        return headers

    def _notify(self, method: str, params: Mapping[str, Any] | None = None) -> None:
        envelope: dict[str, Any] = {
            "jsonrpc": "2.0",
            "method": method,
        }
        if params is not None:
            envelope["params"] = dict(params)

        sent_session_id, sent_generation = self._capture_session()
        response = self._transport(
            "POST",
            self._endpoint,
            self._build_headers(sent_session_id),
            json.dumps(envelope).encode("utf-8"),
            self._timeout,
        )
        lower_headers = {k.lower(): v for k, v in response.headers.items()}
        returned_session = str(lower_headers.get("mcp-session-id", "")).strip()
        self._apply_session_from_response(
            response.status, returned_session, sent_session_id, sent_generation
        )

        if response.status < 200 or response.status >= 300:
            raw_text = response.body.decode("utf-8", errors="replace")
            raise RuntimeError(f"MCP notification HTTP {response.status}: {raw_text}")

    def _rpc(
        self,
        method: str,
        params: Mapping[str, Any] | None = None,
        *,
        retryable: bool = True,
    ) -> Any:
        req_id = self._next_id
        self._next_id += 1

        envelope: dict[str, Any] = {
            "jsonrpc": "2.0",
            "id": req_id,
            "method": method,
        }
        if params is not None:
            envelope["params"] = dict(params)
        encoded_body = json.dumps(envelope).encode("utf-8")

        # Reset once per logical initialize call so retries never clear a newer
        # session started concurrently by another initialize.
        init_session = self._reset_session() if method == "initialize" else None

        attempt = 0
        while True:
            sent_session_id, sent_generation = (
                init_session if init_session is not None else self._capture_session()
            )
            response = self._transport(
                "POST",
                self._endpoint,
                self._build_headers(sent_session_id),
                encoded_body,
                self._timeout,
            )

            lower_headers = {k.lower(): v for k, v in response.headers.items()}
            returned_session = str(lower_headers.get("mcp-session-id", "")).strip()
            self._apply_session_from_response(
                response.status, returned_session, sent_session_id, sent_generation
            )

            raw_text = response.body.decode("utf-8")
            content_type = lower_headers.get("content-type", "")

            if response.status < 200 or response.status >= 300:
                if (
                    retryable
                    and response.status in (429, 503)
                    and attempt < self._max_retries
                ):
                    raw_retry_after = lower_headers.get("retry-after")
                    retry_after_seconds: int | None = None
                    if isinstance(raw_retry_after, str) and raw_retry_after.strip().isdigit():
                        retry_after_seconds = int(raw_retry_after.strip())
                    delay = _compute_retry_delay_seconds(
                        attempt,
                        retry_after_seconds,
                        self._retry_base_delay,
                        self._retry_max_delay,
                    )
                    if delay is not None:
                        self._sleep(delay)
                        attempt += 1
                        continue

                if raw_text.strip() and "application/json" in content_type:
                    try:
                        err_env = json.loads(raw_text)
                    except json.JSONDecodeError:
                        err_env = None
                    if isinstance(err_env, dict) and isinstance(err_env.get("error"), dict):
                        err = err_env["error"]
                        raise DosLawMcpError(
                            code=int(err.get("code", -32000)),
                            message=str(err.get("message", "Unknown MCP error")),
                            data=err.get("data"),
                        )
                raise RuntimeError(f"MCP HTTP {response.status}: {raw_text}")

            parsed = (
                _parse_sse_jsonrpc(raw_text)
                if "text/event-stream" in content_type
                else json.loads(raw_text)
            )

            if "error" in parsed and parsed["error"] is not None:
                err = parsed["error"]
                raise DosLawMcpError(
                    code=int(err.get("code", -32000)),
                    message=str(err.get("message", "Unknown MCP error")),
                    data=err.get("data"),
                )

            return parsed.get("result")

    def initialize(self) -> dict[str, Any]:
        """Perform full MCP 2025-03-26 handshake (`initialize` + `notifications/initialized`)."""
        result = self._rpc(
            "initialize",
            {
                "protocolVersion": self._protocol_version,
                "capabilities": {},
                "clientInfo": {
                    "name": self._client_name,
                    "version": self._client_version,
                },
            },
        )
        self._notify("notifications/initialized")
        return result

    def ping(self) -> dict[str, Any]:
        return self._rpc("ping")

    def list_tools(self) -> dict[str, Any]:
        return self._rpc("tools/list")

    def call_tool(self, name: str, arguments: Mapping[str, Any]) -> Any:
        return self._rpc(
            "tools/call",
            {"name": name, "arguments": dict(arguments)},
            retryable=name != "subscribe_changes",
        )

    # Typed convenience wrappers for all 11 canonical MCP tools

    def search_laws(
        self,
        *,
        query: str,
        domains: Sequence[str] | None = None,
        as_of_date: str | None = None,
        min_tier: QualityTier | None = None,
        limit: int | None = None,
        scope: JurisdictionScope | None = None,
        province: str | None = None,
        doc_type: CatalogDocTypeInput | None = None,
        status: EffectivenessStatus | None = None,
        issuer: str | None = None,
        year: int | None = None,
        search_in: SearchInScope | None = None,
    ) -> Any:
        args = _build_search_laws_payload(
            query=query,
            domains=domains,
            as_of_date=as_of_date,
            min_tier=min_tier,
            limit=limit,
            scope=scope,
            province=province,
            doc_type=doc_type,
            status=status,
            issuer=issuer,
            year=year,
            search_in=search_in,
        )
        return self.call_tool("search_laws", args)

    def get_article(self, *, node_uri: str, as_of_date: str | None = None) -> Any:
        args: dict[str, Any] = {"node_uri": node_uri}
        if as_of_date is not None:
            args["as_of_date"] = as_of_date
        return self.call_tool("get_article", args)

    def get_law_as_of(
        self,
        *,
        doc_uri: str,
        as_of_date: str,
        locale: LegalLocale | None = None,
    ) -> Any:
        args: dict[str, Any] = {"doc_uri": doc_uri, "as_of_date": as_of_date}
        if locale is not None:
            args["locale"] = locale
        return self.call_tool("get_law_as_of", args)

    def check_effectiveness(
        self, *, doc_uri_or_node_uri: str, as_of_date: str
    ) -> Any:
        return self.call_tool(
            "check_effectiveness",
            {"doc_uri_or_node_uri": doc_uri_or_node_uri, "as_of_date": as_of_date},
        )

    def compare_versions(
        self, *, node_uri: str, date_a: str, date_b: str
    ) -> Any:
        return self.call_tool(
            "compare_versions",
            {"node_uri": node_uri, "date_a": date_a, "date_b": date_b},
        )

    def get_related_laws(
        self,
        *,
        doc_uri: str,
        relation_types: Sequence[CoreRelationType] | None = None,
        depth: int | None = None,
    ) -> Any:
        args: dict[str, Any] = {"doc_uri": doc_uri}
        if relation_types is not None:
            args["relation_types"] = list(relation_types)
        if depth is not None:
            args["depth"] = depth
        return self.call_tool("get_related_laws", args)

    def get_recent_changes(
        self,
        *,
        since_date: str,
        domains: Sequence[str] | None = None,
        impact_level: ImpactLevel | None = None,
    ) -> Any:
        args: dict[str, Any] = {"since_date": since_date}
        if domains is not None:
            args["domains"] = list(domains)
        if impact_level is not None:
            args["impact_level"] = impact_level
        return self.call_tool("get_recent_changes", args)

    def get_wiki_topic(
        self, *, slug_or_query: str, include_stale: bool | None = None
    ) -> Any:
        args: dict[str, Any] = {"slug_or_query": slug_or_query}
        if include_stale is not None:
            args["include_stale"] = include_stale
        return self.call_tool("get_wiki_topic", args)

    def verify_citation(
        self,
        *,
        claim_text: str,
        cited_doc_number: str,
        cited_article: str | None = None,
        as_of_date: str | None = None,
    ) -> Any:
        args: dict[str, Any] = {
            "claim_text": claim_text,
            "cited_doc_number": cited_doc_number,
        }
        if cited_article is not None:
            args["cited_article"] = cited_article
        if as_of_date is not None:
            args["as_of_date"] = as_of_date
        return self.call_tool("verify_citation", args)

    def check_obligations(
        self, *, entity_profile: Mapping[str, Any], period_ym: str
    ) -> Any:
        return self.call_tool(
            "check_obligations",
            {"entity_profile": dict(entity_profile), "period_ym": period_ym},
        )

    def assess_regulatory_impact(
        self,
        *,
        date_a: str,
        date_b: str,
        node_uri: str | None = None,
        doc_uri: str | None = None,
        entity_profile: EntityProfile | Mapping[str, Any] | None = None,
        entity_profile_id: str | None = None,
        project_id: str | None = None,
        domains: Sequence[str] | None = None,
    ) -> Any:
        # tenant_org_id is strictly server-bound and never accepted here.
        args = _build_assess_regulatory_impact_payload(
            date_a=date_a,
            date_b=date_b,
            node_uri=node_uri,
            doc_uri=doc_uri,
            entity_profile=entity_profile,
            entity_profile_id=entity_profile_id,
            project_id=project_id,
            domains=domains,
        )
        return self.call_tool("assess_regulatory_impact", args)

    def subscribe_changes(
        self,
        *,
        domains: Sequence[str] | None = None,
        webhook_url: str | None = None,
        doc_uris: Sequence[str] | None = None,
        entity_profile_id: str | None = None,
        subscription_scope: WatchSubscriptionScope | None = None,
        delivery_mode: WatchDeliveryMode | None = None,
    ) -> Any:
        args = _build_subscribe_changes_payload(
            domains=domains,
            webhook_url=webhook_url,
            doc_uris=doc_uris,
            entity_profile_id=entity_profile_id,
            subscription_scope=subscription_scope,
            delivery_mode=delivery_mode,
        )
        return self.call_tool("subscribe_changes", args)

    def check_business_risk(
        self,
        *,
        tax_code: str,
        include_industries: bool | None = None,
        include_fuzzy_matches: bool | None = None,
        force_refresh: bool | None = None,
    ) -> Any:
        args = _build_check_business_risk_payload(
            tax_code=tax_code,
            include_industries=include_industries,
            include_fuzzy_matches=include_fuzzy_matches,
            force_refresh=force_refresh,
        )
        return self.call_tool("check_business_risk", args)

    def check_invoice_vendor_risk(
        self,
        *,
        tax_code: str,
        invoice_date: str,
        invoice_amount_vnd: int | float | None = None,
        same_day_total_vnd: int | float | None = None,
        invoice_type: InvoiceType | None = None,
    ) -> Any:
        args = _build_check_invoice_vendor_risk_payload(
            tax_code=tax_code,
            invoice_date=invoice_date,
            invoice_amount_vnd=invoice_amount_vnd,
            same_day_total_vnd=same_day_total_vnd,
            invoice_type=invoice_type,
        )
        return self.call_tool("check_invoice_vendor_risk", args)

    def search_precedents(
        self,
        *,
        q: str | None = None,
        domain: CaseLawDomain | None = None,
        status: CaseLawStatus | None = None,
        year: int | None = None,
        doc_uri: str | None = None,
        page: int | None = None,
        limit: int | None = None,
    ) -> Any:
        args = _build_case_law_search_params(
            q=q,
            domain=domain,
            status=status,
            year=year,
            doc_uri=doc_uri,
            page=page,
            limit=limit,
        )
        return self.call_tool("search_precedents", args)

    def get_precedent(self, *, slug: str) -> Any:
        validated_slug = _validate_case_law_slug(slug)
        return self.call_tool("get_precedent", {"slug": validated_slug})

    def search_templates(
        self,
        *,
        q: str | None = None,
        domain: str | None = None,
        source_type: TemplateSourceFilter | None = None,
        status: TemplateStatusFilter | None = None,
        as_of_date: str | None = None,
        page: int | None = None,
        limit: int | None = None,
    ) -> Any:
        args = _build_list_templates_params(
            q=q,
            domain=domain,
            source_type=source_type,
            status=status,
            as_of_date=as_of_date,
            page=page,
            limit=limit,
        )
        return self.call_tool("search_templates", args)

    def get_template(self, id: str, *, as_of_date: str | None = None) -> Any:
        validated_id = _validate_template_id(id)
        args: dict[str, Any] = {"id": validated_id}
        if as_of_date is not None:
            args["as_of_date"] = _validate_iso_date(
                as_of_date, field_name="as_of_date"
            )
        return self.call_tool("get_template", args)

    def search_hs_codes(
        self,
        query: str,
        *,
        chapter: str | None = None,
        level: HsCodeLevel | int | None = None,
        regime: HsTariffRegime | str | None = None,
        as_of: str | None = None,
        limit: int | None = None,
    ) -> Any:
        args = _build_hs_code_mcp_search_args(
            query,
            chapter=chapter,
            level=level,
            regime=regime,
            as_of=as_of,
            limit=limit,
        )
        return self.call_tool("search_hs_codes", args)

    def get_hs_tariff(
        self,
        hs_code: str,
        *,
        regime: HsTariffRegime | str | None = None,
        as_of: str | None = None,
    ) -> Any:
        args = _build_hs_tariff_mcp_get_args(
            hs_code,
            regime=regime,
            as_of=as_of,
        )
        return self.call_tool("get_hs_tariff", args)

    def search_procedures(
        self,
        *,
        q: str | None = None,
        level: ProcedureLevel | str | None = None,
        agency_code: str | None = None,
        category: str | None = None,
        full_process: bool | None = None,
        page: int | None = None,
        page_size: int | None = None,
    ) -> Any:
        args = _build_procedure_search_params(
            q=q,
            level=level,
            agency_code=agency_code,
            category=category,
            full_process=full_process,
            page=page,
            page_size=page_size,
        )
        return self.call_tool("search_procedures", args)

    def get_procedure(
        self,
        code_or_slug: str,
        *,
        as_of_date: str | None = None,
    ) -> Any:
        validated = _validate_procedure_code_or_slug(code_or_slug)
        args: dict[str, Any] = {"code_or_slug": validated}
        if as_of_date is not None:
            args["as_of_date"] = _validate_iso_date(
                as_of_date, field_name="as_of_date"
            )
        return self.call_tool("get_procedure", args)

    def screen_decree_141(self, params: Mapping[str, Any]) -> Any:
        mode = params.get("mode")
        if mode not in ("hkd_einvoice", "sme_cit_exemption"):
            raise ValueError(
                "screen_decree_141 requires mode to be 'hkd_einvoice' or 'sme_cit_exemption'"
            )
        revenue = params.get("annual_revenue_vnd")
        if (
            isinstance(revenue, bool)
            or not isinstance(revenue, int)
            or revenue < 0
            or revenue > 1_000_000_000_000
        ):
            raise ValueError(
                "screen_decree_141 annual_revenue_vnd must be an int between 0 and 1,000,000,000,000"
            )
        return self.call_tool("screen_decree_141", dict(params))

    def screen_decree_441(self, params: Mapping[str, Any]) -> Any:
        mode = params.get("mode")
        if mode not in ("cit_incentive", "cash_exception"):
            raise ValueError(
                "screen_decree_441 requires mode to be 'cit_incentive' or 'cash_exception'"
            )
        return self.call_tool("screen_decree_441", dict(params))

    def check_vat_2027(
        self,
        *,
        category: VatCutoverCategory | str,
        supply_date: str,
        invoice_date: str,
        transaction_type: VatTransactionType | str | None = None,
        tax_method: VatTaxMethod | str | None = None,
        net_amount_vnd: int | float | None = None,
        locale: LegalLocale | str | None = None,
    ) -> Any:
        if category not in VAT_CUTOVER_CATEGORIES:
            raise ValueError(
                f"check_vat_2027 category must be one of: {', '.join(VAT_CUTOVER_CATEGORIES)}"
            )
        args: dict[str, Any] = {
            "category": category,
            "supply_date": _validate_iso_date(supply_date, field_name="supply_date"),
            "invoice_date": _validate_iso_date(invoice_date, field_name="invoice_date"),
        }
        if transaction_type is not None:
            if transaction_type not in VAT_TRANSACTION_TYPES:
                raise ValueError(
                    f"check_vat_2027 transaction_type must be one of: {', '.join(VAT_TRANSACTION_TYPES)}"
                )
            args["transaction_type"] = transaction_type
        if tax_method is not None:
            if tax_method not in VAT_TAX_METHODS:
                raise ValueError(
                    f"check_vat_2027 tax_method must be one of: {', '.join(VAT_TAX_METHODS)}"
                )
            args["tax_method"] = tax_method
        if net_amount_vnd is not None:
            if (
                isinstance(net_amount_vnd, bool)
                or not isinstance(net_amount_vnd, (int, float))
                or not math.isfinite(net_amount_vnd)
                or net_amount_vnd < 0
                or net_amount_vnd > 1_000_000_000_000
            ):
                raise ValueError(
                    "check_vat_2027 net_amount_vnd must be a finite number between 0 and 1,000,000,000,000"
                )
            args["net_amount_vnd"] = net_amount_vnd
        if locale is not None:
            if locale not in ("vi", "en"):
                raise ValueError("check_vat_2027 locale must be 'vi' or 'en'")
            args["locale"] = locale
        return self.call_tool("check_vat_2027", args)

    def check_pit_bhxh_2026(
        self,
        *,
        as_of_date: str,
        gross_salary_vnd: int | float,
        worker_type: PitBhxhWorkerType | str | None = None,
        tax_residency: PitTaxResidency | str | None = None,
        region: PitBhxhRegion | str | None = None,
        insurance_salary_vnd: int | float | None = None,
        dependents_count: int | None = None,
        payments_per_month: int | None = None,
        has_valid_pit_commitment: bool | None = None,
        individual_withholding_request: bool | None = None,
        locale: LegalLocale | str | None = None,
    ) -> Any:
        if (
            isinstance(gross_salary_vnd, bool)
            or not isinstance(gross_salary_vnd, (int, float))
            or not math.isfinite(gross_salary_vnd)
            or gross_salary_vnd < 0
            or gross_salary_vnd > 10_000_000_000
        ):
            raise ValueError(
                "check_pit_bhxh_2026 gross_salary_vnd must be a finite number between 0 and 10,000,000,000"
            )
        args: dict[str, Any] = {
            "as_of_date": _validate_iso_date(as_of_date, field_name="as_of_date"),
            "gross_salary_vnd": gross_salary_vnd,
        }
        if worker_type is not None:
            if worker_type not in PIT_BHXH_WORKER_TYPES:
                raise ValueError(
                    f"check_pit_bhxh_2026 worker_type must be one of: {', '.join(PIT_BHXH_WORKER_TYPES)}"
                )
            args["worker_type"] = worker_type
        if tax_residency is not None:
            if tax_residency not in PIT_TAX_RESIDENCIES:
                raise ValueError(
                    f"check_pit_bhxh_2026 tax_residency must be one of: {', '.join(PIT_TAX_RESIDENCIES)}"
                )
            args["tax_residency"] = tax_residency
        if region is not None:
            if region not in PIT_BHXH_REGIONS:
                raise ValueError(
                    f"check_pit_bhxh_2026 region must be one of: {', '.join(PIT_BHXH_REGIONS)}"
                )
            args["region"] = region
        if insurance_salary_vnd is not None:
            if (
                isinstance(insurance_salary_vnd, bool)
                or not isinstance(insurance_salary_vnd, (int, float))
                or not math.isfinite(insurance_salary_vnd)
                or insurance_salary_vnd < 0
                or insurance_salary_vnd > 10_000_000_000
            ):
                raise ValueError(
                    "check_pit_bhxh_2026 insurance_salary_vnd must be a finite number between 0 and 10,000,000,000"
                )
            args["insurance_salary_vnd"] = insurance_salary_vnd
        if dependents_count is not None:
            if (
                isinstance(dependents_count, bool)
                or not isinstance(dependents_count, int)
                or dependents_count < 0
                or dependents_count > 20
            ):
                raise ValueError(
                    "check_pit_bhxh_2026 dependents_count must be an int between 0 and 20"
                )
            args["dependents_count"] = dependents_count
        if payments_per_month is not None:
            if (
                isinstance(payments_per_month, bool)
                or not isinstance(payments_per_month, int)
                or payments_per_month < 1
                or payments_per_month > 31
            ):
                raise ValueError(
                    "check_pit_bhxh_2026 payments_per_month must be an int between 1 and 31"
                )
            args["payments_per_month"] = payments_per_month
        if has_valid_pit_commitment is not None:
            if not isinstance(has_valid_pit_commitment, bool):
                raise ValueError(
                    "check_pit_bhxh_2026 has_valid_pit_commitment must be a bool"
                )
            args["has_valid_pit_commitment"] = has_valid_pit_commitment
        if individual_withholding_request is not None:
            if not isinstance(individual_withholding_request, bool):
                raise ValueError(
                    "check_pit_bhxh_2026 individual_withholding_request must be a bool"
                )
            args["individual_withholding_request"] = individual_withholding_request
        if locale is not None:
            if locale not in ("vi", "en"):
                raise ValueError("check_pit_bhxh_2026 locale must be 'vi' or 'en'")
            args["locale"] = locale
        return self.call_tool("check_pit_bhxh_2026", args)
