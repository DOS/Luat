from __future__ import annotations

import datetime
import math
import re
from typing import Any, Literal, Mapping, Sequence

from .types import (
    InvoiceType,
    TaxCodeKind,
    TaxStatusCode,
    WatchDeliveryMode,
    WatchSubscriptionScope,
    WatchSweepCadence,
    WatchlistPlan,
)

# Strict ASCII-only Vietnamese tax code pattern (never Unicode \d; \A...\Z rejects trailing newlines).
VIETNAM_TAX_CODE_RE = re.compile(r"\A(?:[0-9]{10}(?:-[0-9]{3})?|[0-9]{12})\Z")

_UUID_STRICT_RE = re.compile(
    r"\A[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\Z"
)
_ISO_DATE_STRICT_RE = re.compile(r"\A[0-9]{4}-[0-9]{2}-[0-9]{2}\Z")

_INVOICE_TYPE_SET = frozenset(("vat_einvoice", "sales_einvoice", "pos_cash_register"))
_WATCH_SUBSCRIPTION_SCOPE_SET = frozenset(("legal", "business_risk_mst", "both"))
_WATCH_DELIVERY_MODE_SET = frozenset(("in_app_only", "webhook"))
_WATCHLIST_ITEM_ALLOWED_KEYS = frozenset(("tax_code", "label"))

ABNORMAL_TAX_STATUS_CODES: frozenset[TaxStatusCode] = frozenset(
    ("01", "03", "04", "05", "06")
)

WATCHLIST_MAX_MSTS_BY_PLAN: dict[WatchlistPlan, Literal[5, 50, 200, 500]] = {
    "free": 5,
    "starter": 50,
    "business": 200,
    "enterprise": 500,
}

WATCHLIST_SWEEP_CADENCE_BY_PLAN: dict[WatchlistPlan, WatchSweepCadence] = {
    "free": "weekly",
    "starter": "daily",
    "business": "daily",
    "enterprise": "daily",
}


def is_valid_tax_code(code: str) -> bool:
    """Return True iff `code` is a strict ASCII Vietnamese tax code.

    Accepts:
    - 10-digit enterprise MST (`[0-9]{10}`)
    - 10-3 branch MST (`[0-9]{10}-[0-9]{3}`)
    - 12-digit household / individual CCCD HKD (`[0-9]{12}`)

    Rejects Unicode digits, leading/trailing whitespace, and trailing newlines.
    """
    if not isinstance(code, str):
        return False
    return VIETNAM_TAX_CODE_RE.match(code) is not None


def classify_tax_code_kind(code: str) -> TaxCodeKind:
    """Classify a strict ASCII Vietnamese tax code into 'enterprise', 'branch', or 'household'."""
    if not is_valid_tax_code(code):
        raise ValueError(
            "Expected a valid Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD)."
        )
    if len(code) == 12:
        return "household"
    if "-" in code:
        return "branch"
    return "enterprise"


def _validate_tax_code(tax_code: str) -> str:
    if not is_valid_tax_code(tax_code):
        raise ValueError(
            "Expected a valid Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD)."
        )
    return tax_code


def _validate_uuid(value: str, *, field_name: str) -> str:
    if not isinstance(value, str) or _UUID_STRICT_RE.match(value) is None:
        raise ValueError(f"{field_name} must be a valid UUID.")
    return value


def _validate_iso_date(value: str, *, field_name: str) -> str:
    if not isinstance(value, str) or _ISO_DATE_STRICT_RE.match(value) is None:
        raise ValueError(f"{field_name} must be a valid ISO date (YYYY-MM-DD).")
    try:
        datetime.date.fromisoformat(value)
    except ValueError as exc:
        raise ValueError(f"{field_name} must be a valid calendar date (YYYY-MM-DD).") from exc
    return value


def _validate_non_negative_number(
    value: int | float, *, field_name: str
) -> int | float:
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or not math.isfinite(value)
        or value < 0
    ):
        raise ValueError(f"{field_name} must be a non-negative finite number.")
    return value


def _validate_int_range(
    value: int, *, field_name: str, minimum: int, maximum: int
) -> int:
    if (
        isinstance(value, bool)
        or not isinstance(value, int)
        or value < minimum
        or value > maximum
    ):
        raise ValueError(
            f"{field_name} must be an integer between {minimum} and {maximum}."
        )
    return value


def _validate_optional_bool(value: bool | None, *, field_name: str) -> bool | None:
    if value is None:
        return None
    if not isinstance(value, bool):
        raise ValueError(f"{field_name} must be a boolean.")
    return value


def _build_check_business_risk_payload(
    *,
    tax_code: str,
    include_industries: bool | None = None,
    include_fuzzy_matches: bool | None = None,
    force_refresh: bool | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {"tax_code": _validate_tax_code(tax_code)}
    inc_ind = _validate_optional_bool(
        include_industries, field_name="include_industries"
    )
    if inc_ind is not None:
        payload["include_industries"] = inc_ind
    inc_fuzzy = _validate_optional_bool(
        include_fuzzy_matches, field_name="include_fuzzy_matches"
    )
    if inc_fuzzy is not None:
        payload["include_fuzzy_matches"] = inc_fuzzy
    refresh = _validate_optional_bool(force_refresh, field_name="force_refresh")
    if refresh is not None:
        payload["force_refresh"] = refresh
    return payload


def _build_check_invoice_vendor_risk_payload(
    *,
    tax_code: str,
    invoice_date: str,
    invoice_amount_vnd: int | float | None = None,
    same_day_total_vnd: int | float | None = None,
    invoice_type: InvoiceType | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "tax_code": _validate_tax_code(tax_code),
        "invoice_date": _validate_iso_date(invoice_date, field_name="invoice_date"),
    }
    if invoice_amount_vnd is not None:
        payload["invoice_amount_vnd"] = _validate_non_negative_number(
            invoice_amount_vnd, field_name="invoice_amount_vnd"
        )
    if same_day_total_vnd is not None:
        payload["same_day_total_vnd"] = _validate_non_negative_number(
            same_day_total_vnd, field_name="same_day_total_vnd"
        )
    if invoice_type is not None:
        if not isinstance(invoice_type, str) or invoice_type not in _INVOICE_TYPE_SET:
            raise ValueError(
                "invoice_type must be one of 'vat_einvoice', 'sales_einvoice', or 'pos_cash_register'."
            )
        payload["invoice_type"] = invoice_type
    return payload


def _build_list_mst_watchlist_query(
    *, limit: int | None = None, offset: int | None = None
) -> dict[str, Any]:
    query: dict[str, Any] = {}
    if limit is not None:
        query["limit"] = _validate_int_range(
            limit, field_name="limit", minimum=1, maximum=500
        )
    if offset is not None:
        query["offset"] = _validate_int_range(
            offset, field_name="offset", minimum=0, maximum=10_000
        )
    return query


def _build_add_mst_watchlist_payload(
    *,
    items: Sequence[Mapping[str, Any]],
    subscription_id: str | None = None,
) -> dict[str, Any]:
    if not isinstance(items, Sequence) or isinstance(items, (str, bytes)):
        raise ValueError("items must be a non-empty sequence of watchlist items.")
    if len(items) < 1 or len(items) > 500:
        raise ValueError("items must contain between 1 and 500 entries.")

    normalized_items: list[dict[str, Any]] = []
    for idx, raw_item in enumerate(items):
        if not isinstance(raw_item, Mapping):
            raise ValueError(f"items[{idx}] must be a mapping.")
        unknown_keys = set(raw_item.keys()) - _WATCHLIST_ITEM_ALLOWED_KEYS
        if unknown_keys:
            raise ValueError(
                f"items[{idx}] contains unexpected keys: {sorted(unknown_keys)}"
            )
        if "tax_code" not in raw_item:
            raise ValueError(f"items[{idx}] requires tax_code.")
        entry: dict[str, Any] = {"tax_code": _validate_tax_code(raw_item["tax_code"])}
        if "label" in raw_item:
            raw_label = raw_item["label"]
            if raw_label is None:
                entry["label"] = None
            elif isinstance(raw_label, str):
                cleaned_label = raw_label.strip()
                if not cleaned_label or len(cleaned_label) > 120:
                    raise ValueError(
                        f"items[{idx}].label must be between 1 and 120 non-whitespace characters."
                    )
                entry["label"] = cleaned_label
            else:
                raise ValueError(f"items[{idx}].label must be a string or None.")
        normalized_items.append(entry)

    payload: dict[str, Any] = {"items": normalized_items}
    if subscription_id is not None:
        payload["subscription_id"] = _validate_uuid(
            subscription_id, field_name="subscription_id"
        )
    return payload


def _build_create_business_risk_correction_payload(
    *,
    tax_code: str,
    evidence_note: str,
    target_record_id: str | None = None,
    reinstatement_notice_number: str | None = None,
) -> dict[str, Any]:
    validated_tax_code = _validate_tax_code(tax_code)
    if not isinstance(evidence_note, str):
        raise ValueError("evidence_note must be a non-empty string.")
    cleaned_note = evidence_note.strip()
    if not cleaned_note or len(cleaned_note) > 4000:
        raise ValueError(
            "evidence_note must be between 1 and 4000 non-whitespace characters."
        )

    payload: dict[str, Any] = {
        "tax_code": validated_tax_code,
        "evidence_note": cleaned_note,
    }
    if target_record_id is not None:
        payload["target_record_id"] = _validate_uuid(
            target_record_id, field_name="target_record_id"
        )
    if reinstatement_notice_number is not None:
        if not isinstance(reinstatement_notice_number, str):
            raise ValueError("reinstatement_notice_number must be a string.")
        cleaned_notice = reinstatement_notice_number.strip()
        if not cleaned_notice or len(cleaned_notice) > 128:
            raise ValueError(
                "reinstatement_notice_number must be between 1 and 128 non-whitespace characters."
            )
        payload["reinstatement_notice_number"] = cleaned_notice
    return payload


def _build_subscribe_changes_payload(
    *,
    domains: Sequence[str] | None = None,
    webhook_url: str | None = None,
    doc_uris: Sequence[str] | None = None,
    entity_profile_id: str | None = None,
    subscription_scope: WatchSubscriptionScope | None = None,
    delivery_mode: WatchDeliveryMode | None = None,
) -> dict[str, Any]:
    """Build and validate a flexible Legal Watch / MST Watch subscription payload.

    tenant_org_id is strictly server-bound and never accepted here.
    """
    if subscription_scope is not None and (
        not isinstance(subscription_scope, str)
        or subscription_scope not in _WATCH_SUBSCRIPTION_SCOPE_SET
    ):
        raise ValueError(
            "subscription_scope must be one of 'legal', 'business_risk_mst', or 'both'."
        )
    if delivery_mode is not None and (
        not isinstance(delivery_mode, str)
        or delivery_mode not in _WATCH_DELIVERY_MODE_SET
    ):
        raise ValueError("delivery_mode must be 'in_app_only' or 'webhook'.")

    if domains is not None and (
        not isinstance(domains, Sequence) or isinstance(domains, (str, bytes))
    ):
        raise ValueError("domains must be a sequence of strings.")
    if doc_uris is not None and (
        not isinstance(doc_uris, Sequence) or isinstance(doc_uris, (str, bytes))
    ):
        raise ValueError("doc_uris must be a sequence of strings.")

    domains_list = list(domains) if domains is not None else []
    doc_uris_list = list(doc_uris) if doc_uris is not None else None

    if (
        subscription_scope != "business_risk_mst"
        and len(domains_list) == 0
        and not doc_uris_list
    ):
        raise ValueError(
            "Provide at least one domain or one document URI to subscribe (unless subscription_scope is business_risk_mst)."
        )

    if delivery_mode == "webhook":
        if not isinstance(webhook_url, str) or not webhook_url.strip():
            raise ValueError("webhook_url is required when delivery_mode is webhook.")
    elif delivery_mode == "in_app_only":
        if webhook_url is not None:
            raise ValueError(
                "webhook_url must be omitted or None when delivery_mode is in_app_only."
            )

    payload: dict[str, Any] = {}
    if domains is not None:
        payload["domains"] = domains_list
    if doc_uris_list is not None:
        payload["doc_uris"] = doc_uris_list
    if entity_profile_id is not None:
        payload["entity_profile_id"] = _validate_uuid(
            entity_profile_id, field_name="entity_profile_id"
        )
    if webhook_url is not None:
        payload["webhook_url"] = webhook_url
    if subscription_scope is not None:
        payload["subscription_scope"] = subscription_scope
    if delivery_mode is not None:
        payload["delivery_mode"] = delivery_mode
    return payload
