from __future__ import annotations

import concurrent.futures
import io
import re
import sys
import unicodedata
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, BinaryIO, Callable, Mapping, Sequence, TextIO

from .client import DEFAULT_BASE_URL, DosLawApiError, DosLawClient
from .mcp_proxy import DEFAULT_API_KEY_ENV, is_allowed_endpoint_url
from .types import CitationVerdict, EffectivenessStatus, LegalDocType
from .uri import (
    ParsedCanonicalUri,
    StructuralPrefix,
    StructuralSegment,
    build_node_uri,
    normalize_doc_number,
    parse_canonical_uri,
)

MAX_AUDIT_FILE_BYTES = 2 * 1024 * 1024  # 2 MiB
DEFAULT_AUDIT_CONCURRENCY = 4

_VALID_EFFECTIVENESS_STATUSES: frozenset[str] = frozenset(
    {"effective", "amended", "expired", "not_yet_effective"}
)
_REPEAL_RELATIONS: frozenset[str] = frozenset({"repeals", "repealed_by"})
_REPLACE_RELATIONS: frozenset[str] = frozenset({"replaces", "replaced_by"})

_BEARER_RE = re.compile(r"Bearer\s+[^\s\"',;]+", re.IGNORECASE)
_DOS_KEY_RE = re.compile(r"dos_sk_[A-Za-z0-9_.-]+")
_WHSEC_RE = re.compile(r"whsec_[A-Za-z0-9_.-]+")
_ISO_DATE_RE = re.compile(r"^([0-9]{4})-([0-9]{2})-([0-9]{2})$")
_FRAGMENT_ARTICLE_RE = re.compile(
    r"^(?:dieu|art)[_-]?([0-9]+[a-z]?)(?:[_-](?:khoan|cl)[_-]?([0-9]+[a-z]?))?",
    re.IGNORECASE,
)
_ADJACENT_ARTICLE_RE = re.compile(
    r"(?:(?:Khoản[ \t]+[0-9]+[a-zđ]?[ \t]+)?Điều[ \t]+[0-9]+[a-zđ]?)(?:[ \t]*,[ \t]*Khoản[ \t]+[0-9]+[a-zđ]?)?(?:[ \t]+của)?[ \t]+$",
    re.IGNORECASE | re.UNICODE,
)

_CANONICAL_URI_CANDIDATE_RE = re.compile(
    r"vn/(?:hp|bl|luat|nq|pl|l|nd|qd|tt|ttlt|ct|vbhn|cv|tb|khac)/(?:19|20|21)[0-9]{2}/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:/[a-z0-9]+(?:-[a-z0-9]+)*)*(?:#[A-Za-z0-9][A-Za-z0-9_-]*)?"
)

_TITLE_WORD_EXCLUDE = (
    r"(?!(?:và|hoặc|theo|tại|nhưng|của|số|luật|bộ[ \t]+luật|nghị[ \t]+định|"
    r"nghị[ \t]+quyết|thông[ \t]+tư|quyết[ \t]+định|công[ \t]+văn|pháp[ \t]+lệnh|chỉ[ \t]+thị)(?=[ \t]))"
)
_TITLE_WORD = (
    _TITLE_WORD_EXCLUDE
    + r"[^\s0-9,.;:!?()\[\]{}\"'«»“”‘’/\n\r]+"
)
_ISSUER_TOKEN = r"[A-ZĐ0-9][A-Za-zĐđ0-9]*(?:-[A-Za-zĐđ0-9]+)*"


@dataclass(frozen=True)
class ExtractedCitationOccurrence:
    matched_text: str
    line: int

    def to_dict(self) -> dict[str, Any]:
        return {"matched_text": self.matched_text, "line": self.line}


@dataclass(frozen=True)
class ExtractedCitation:
    key: str
    kind: str
    matched_text: str
    doc_type: LegalDocType
    claim_text: str
    lines: tuple[int, ...]
    occurrences: tuple[ExtractedCitationOccurrence, ...]
    doc_number: str | None = None
    canonical_uri: str | None = None
    fragment: str | None = None
    article: str | None = None


@dataclass(frozen=True)
class AuditModifyingEdge:
    relation_type: str
    source_or_target_uri: str | None = None
    target_doc: str | None = None
    effective_from: str | None = None
    notes: str | None = None

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {"relation_type": self.relation_type}
        if self.source_or_target_uri is not None:
            payload["source_or_target_uri"] = self.source_or_target_uri
        if self.target_doc is not None:
            payload["target_doc"] = self.target_doc
        if self.effective_from is not None:
            payload["effective_from"] = self.effective_from
        if self.notes is not None:
            payload["notes"] = self.notes
        return payload


@dataclass(frozen=True)
class AuditCitationItem:
    key: str
    kind: str
    matched_text: str
    doc_type: LegalDocType
    lines: tuple[int, ...]
    occurrences: tuple[ExtractedCitationOccurrence, ...]
    status: str
    invalid: bool
    warnings: tuple[str, ...] = ()
    modifying_edges: tuple[AuditModifyingEdge, ...] = ()
    doc_number: str | None = None
    canonical_uri: str | None = None
    resolved_uri: str | None = None
    fragment: str | None = None
    replaced: bool = False
    repealed: bool = False
    effectiveness_status: EffectivenessStatus | None = None
    verdict: CitationVerdict | None = None
    valid_range: tuple[str, str | None] | None = None
    official_url: str | None = None
    error: str | None = None

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "key": self.key,
            "kind": self.kind,
            "matched_text": self.matched_text,
            "doc_type": self.doc_type,
        }
        if self.doc_number is not None:
            payload["doc_number"] = self.doc_number
        if self.canonical_uri is not None:
            payload["canonical_uri"] = self.canonical_uri
        if self.resolved_uri is not None:
            payload["resolved_uri"] = self.resolved_uri
        if self.fragment is not None:
            payload["fragment"] = self.fragment
        payload["lines"] = list(self.lines)
        payload["occurrences"] = [occ.to_dict() for occ in self.occurrences]
        payload["status"] = self.status
        payload["invalid"] = self.invalid
        if self.replaced:
            payload["replaced"] = True
        if self.repealed:
            payload["repealed"] = True
        if self.effectiveness_status is not None:
            payload["effectiveness_status"] = self.effectiveness_status
        if self.verdict is not None:
            payload["verdict"] = self.verdict
        if self.valid_range is not None:
            payload["valid_range"] = list(self.valid_range)
        if self.official_url is not None:
            payload["official_url"] = self.official_url
        payload["warnings"] = list(self.warnings)
        payload["modifying_edges"] = [edge.to_dict() for edge in self.modifying_edges]
        if self.error is not None:
            payload["error"] = self.error
        return payload


@dataclass(frozen=True)
class AuditCitationsSummary:
    valid: int
    amended: int
    expired: int
    not_yet_effective: int
    unresolved: int
    invalid: int

    def to_dict(self) -> dict[str, int]:
        return {
            "valid": self.valid,
            "amended": self.amended,
            "expired": self.expired,
            "not_yet_effective": self.not_yet_effective,
            "unresolved": self.unresolved,
            "invalid": self.invalid,
        }


@dataclass(frozen=True)
class AuditCitationsReport:
    ok: bool
    mode: str
    source: str
    total_occurrences: int
    unique_citations: int
    summary: AuditCitationsSummary
    citations: tuple[AuditCitationItem, ...]
    as_of_date: str | None = None

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "ok": self.ok,
            "mode": self.mode,
            "source": self.source,
        }
        if self.as_of_date is not None:
            payload["as_of_date"] = self.as_of_date
        payload["total_occurrences"] = self.total_occurrences
        payload["unique_citations"] = self.unique_citations
        payload["summary"] = self.summary.to_dict()
        payload["citations"] = [item.to_dict() for item in self.citations]
        return payload


def get_vietnam_today_iso_date() -> str:
    """Return today's date in YYYY-MM-DD in Vietnam time (UTC+7)."""
    vn_tz = timezone(timedelta(hours=7))
    return datetime.now(vn_tz).strftime("%Y-%m-%d")


def parse_iso_date(raw: str) -> str | None:
    match = _ISO_DATE_RE.fullmatch(raw)
    if not match:
        return None
    year, month, day = int(match.group(1)), int(match.group(2)), int(match.group(3))
    try:
        date(year, month, day)
    except ValueError:
        return None
    return raw


def create_audit_redactor(*secrets: str | None) -> Callable[[str], str]:
    literals = sorted(
        {
            candidate
            for value in secrets
            if isinstance(value, str) and value
            for candidate in (value, value.strip())
            if len(candidate) >= 4
        },
        key=len,
        reverse=True,
    )

    def redact(text: str) -> str:
        out = _BEARER_RE.sub("Bearer [REDACTED]", text)
        out = _DOS_KEY_RE.sub("dos_sk_[REDACTED]", out)
        out = _WHSEC_RE.sub("whsec_[REDACTED]", out)
        for literal in literals:
            out = out.replace(literal, "[REDACTED]")
        return out

    return redact


def _is_token_boundary_char(ch: str | None, *, include_underscore: bool) -> bool:
    if not ch:
        return False
    if ch in ("/", "-"):
        return True
    if include_underscore and ch == "_":
        return True
    cat = unicodedata.category(ch)
    return bool(cat) and cat[0] in ("L", "N", "M")


def _build_line_starts(text: str) -> list[int]:
    starts = [0]
    for idx, ch in enumerate(text):
        if ch == "\n":
            starts.append(idx + 1)
    return starts


def _get_line_info(text: str, line_starts: Sequence[int], offset: int) -> tuple[int, str]:
    lo = 0
    hi = len(line_starts) - 1
    while lo <= hi:
        mid = (lo + hi) >> 1
        if line_starts[mid] <= offset:
            lo = mid + 1
        else:
            hi = mid - 1
    line_idx = hi
    start = line_starts[line_idx]
    next_start = line_starts[line_idx + 1] if line_idx + 1 < len(line_starts) else len(text)
    raw_line = text[start:next_start].rstrip("\r\n")
    return line_idx + 1, raw_line


_FRAGMENT_STRUCTURAL_RE = re.compile(
    r"^(?:(?:phan|part)[_-]?([a-z0-9]+))?(?:[_-]?(?:chuong|ch)[_-]?([a-z0-9]+))?(?:[_-]?(?:muc|sec)[_-]?([a-z0-9]+))?(?:[_-]?(?:dieu|art)[_-]?([a-z0-9]+))?(?:[_-]?(?:khoan|cl)[_-]?([a-z0-9]+))?(?:[_-]?(?:diem|pt)[_-]?([a-z0-9]+))?$",
    re.IGNORECASE,
)
_FRAGMENT_APPENDIX_RE = re.compile(
    r"^(?:phu[_-]?luc|phuluc|app)[_-]?([a-z0-9]+)$",
    re.IGNORECASE,
)


def _resolve_fragment_node_uri(
    parsed: ParsedCanonicalUri, fragment: str | None
) -> str:
    if not fragment:
        return parsed.raw
    extra_segments: list[StructuralSegment] = []
    app_match = _FRAGMENT_APPENDIX_RE.match(fragment)
    if app_match:
        extra_segments.append(
            StructuralSegment(prefix="app", id=app_match.group(1).lower())
        )
    else:
        struct_match = _FRAGMENT_STRUCTURAL_RE.match(fragment)
        if not struct_match:
            return parsed.raw
        prefixes: tuple[StructuralPrefix, ...] = (
            "part",
            "ch",
            "sec",
            "art",
            "cl",
            "pt",
        )
        for idx, prefix in enumerate(prefixes, start=1):
            val = struct_match.group(idx)
            if val:
                extra_segments.append(
                    StructuralSegment(prefix=prefix, id=val.lower())
                )
    if not extra_segments:
        return parsed.raw
    try:
        return build_node_uri(parsed.doc_uri, [*parsed.segments, *extra_segments])
    except ValueError:
        return parsed.raw


def _parse_fragment_article(fragment: str | None) -> str | None:
    if not fragment:
        return None
    match = _FRAGMENT_ARTICLE_RE.match(fragment)
    if not match:
        return None
    art = f"Điều {match.group(1)}"
    return f"{art} Khoản {match.group(2)}" if match.group(2) else art


def _extract_adjacent_article(text: str, match_start: int) -> str | None:
    window_start = max(0, match_start - 64)
    prefix = text[window_start:match_start]
    last_nl = max(prefix.rfind("\n"), prefix.rfind("\r"))
    same_line_prefix = prefix[last_nl + 1 :] if last_nl >= 0 else prefix
    match = _ADJACENT_ARTICLE_RE.search(same_line_prefix)
    if not match:
        return None
    cleaned = re.sub(r"(?:[ \t]+của)?[ \t]+$", "", match.group(0), flags=re.IGNORECASE)
    return re.sub(r"\s+", " ", cleaned).strip()


@dataclass(frozen=True)
class _RawCandidateMatch:
    start: int
    end: int
    key: str
    kind: str
    matched_text: str
    doc_type: LegalDocType
    doc_number: str | None = None
    canonical_uri: str | None = None
    fragment: str | None = None
    article: str | None = None


def _resolve_nghi_quyet(m: re.Match[str]) -> tuple[LegalDocType, str]:
    return ("nq", m.group(1))


def _resolve_luat_or_bo_luat(m: re.Match[str]) -> tuple[LegalDocType, str]:
    doc_type: LegalDocType = "bl" if m.group(1).lower().startswith("bộ") else "luat"
    return (doc_type, m.group(2))


def _resolve_nghi_dinh(m: re.Match[str]) -> tuple[LegalDocType, str]:
    return ("nd", m.group(1))


def _resolve_thong_tu(m: re.Match[str]) -> tuple[LegalDocType, str]:
    doc_number = m.group(1)
    upper = doc_number.upper()
    doc_type: LegalDocType = (
        "ttlt"
        if "/TTLT-" in upper or "liên tịch" in m.group(0).lower()
        else "tt"
    )
    return (doc_type, doc_number)


def _resolve_quyet_dinh(m: re.Match[str]) -> tuple[LegalDocType, str]:
    return ("qd", m.group(1))


def _resolve_phap_lenh(m: re.Match[str]) -> tuple[LegalDocType, str]:
    return ("pl", m.group(1))


def _resolve_chi_thi(m: re.Match[str]) -> tuple[LegalDocType, str]:
    return ("ct", m.group(1))


def _resolve_vbhn(m: re.Match[str]) -> tuple[LegalDocType, str]:
    return ("vbhn", m.group(1))


def _resolve_cong_van(m: re.Match[str]) -> tuple[LegalDocType, str] | None:
    doc_number = m.group(1)
    last_slash = doc_number.rfind("/")
    issuer = doc_number[last_slash + 1 :] if last_slash >= 0 else ""
    if len(issuer) < 2 or not any(("A" <= ch <= "Z") or ch == "Đ" for ch in issuer):
        return None
    return ("cv", doc_number)


def _resolve_bare_luat(m: re.Match[str]) -> tuple[LegalDocType, str]:
    return ("luat", m.group(0))


def _resolve_bare_nd(m: re.Match[str]) -> tuple[LegalDocType, str]:
    return ("nd", m.group(0))


def _resolve_bare_tt(m: re.Match[str]) -> tuple[LegalDocType, str]:
    doc_type: LegalDocType = "ttlt" if "/TTLT-" in m.group(0) else "tt"
    return (doc_type, m.group(0))


def _resolve_bare_qd(m: re.Match[str]) -> tuple[LegalDocType, str]:
    return ("qd", m.group(0))


def _resolve_bare_nq(m: re.Match[str]) -> tuple[LegalDocType, str]:
    return ("nq", m.group(0))


def _resolve_bare_ct(m: re.Match[str]) -> tuple[LegalDocType, str]:
    return ("ct", m.group(0))


def _resolve_bare_vbhn(m: re.Match[str]) -> tuple[LegalDocType, str]:
    return ("vbhn", m.group(0))


def _resolve_bare_pl(m: re.Match[str]) -> tuple[LegalDocType, str]:
    return ("pl", m.group(0))


def _resolve_bare_cv(m: re.Match[str]) -> tuple[LegalDocType, str]:
    return ("cv", m.group(0))


_DOC_CITATION_PATTERNS: tuple[
    tuple[re.Pattern[str], Callable[[re.Match[str]], tuple[LegalDocType, str] | None]],
    ...,
] = (
    # 1. Nghị quyết (must run before Luật/QH so "Nghị quyết số 43/2022/QH15" is "nq")
    (
        re.compile(
            rf"Nghị[ \t]+quyết(?:[ \t]+liên[ \t]+tịch)?(?:[ \t]+số)?[ \t]+([0-9]{{1,5}}[a-zA-Z]?(?:/(?:19|20|21)[0-9]{{2}})?/(?:NQ(?:LT)?-{_ISSUER_TOKEN}|QH[0-9]{{1,2}}))",
            re.IGNORECASE | re.UNICODE,
        ),
        _resolve_nghi_quyet,
    ),
    # 2. Bộ luật / Luật
    (
        re.compile(
            rf"(Bộ[ \t]+luật|Luật)[ \t]+(?:{_TITLE_WORD}[ \t]+){{0,7}}(?:số[ \t]+)?([0-9]{{1,5}}[a-zA-Z]?/(?:19|20|21)[0-9]{{2}}/QH[0-9]{{1,2}})",
            re.IGNORECASE | re.UNICODE,
        ),
        _resolve_luat_or_bo_luat,
    ),
    # 3. Nghị định
    (
        re.compile(
            rf"Nghị[ \t]+định(?:[ \t]+số)?[ \t]+([0-9]{{1,5}}[a-zA-Z]?/(?:19|20|21)[0-9]{{2}}/N[ĐD]-{_ISSUER_TOKEN})",
            re.IGNORECASE | re.UNICODE,
        ),
        _resolve_nghi_dinh,
    ),
    # 4. Thông tư / Thông tư liên tịch
    (
        re.compile(
            rf"Thông[ \t]+tư(?:[ \t]+liên[ \t]+tịch)?(?:[ \t]+số)?[ \t]+([0-9]{{1,5}}[a-zA-Z]?(?:/(?:19|20|21)[0-9]{{2}})?/(?:TTLT|TT)-{_ISSUER_TOKEN})",
            re.IGNORECASE | re.UNICODE,
        ),
        _resolve_thong_tu,
    ),
    # 5. Quyết định
    (
        re.compile(
            rf"Quyết[ \t]+định(?:[ \t]+số)?[ \t]+([0-9]{{1,5}}[a-zA-Z]?(?:/(?:19|20|21)[0-9]{{2}})?/Q[ĐD]-{_ISSUER_TOKEN})",
            re.IGNORECASE | re.UNICODE,
        ),
        _resolve_quyet_dinh,
    ),
    # 6. Pháp lệnh
    (
        re.compile(
            r"Pháp[ \t]+lệnh(?:[ \t]+số)?[ \t]+([0-9]{1,5}[a-zA-Z]?/(?:19|20|21)[0-9]{2}/(?:PL-)?UBTVQH[0-9]{1,2})",
            re.IGNORECASE | re.UNICODE,
        ),
        _resolve_phap_lenh,
    ),
    # 7. Chỉ thị
    (
        re.compile(
            rf"Chỉ[ \t]+thị(?:[ \t]+số)?[ \t]+([0-9]{{1,5}}[a-zA-Z]?(?:/(?:19|20|21)[0-9]{{2}})?/CT-{_ISSUER_TOKEN})",
            re.IGNORECASE | re.UNICODE,
        ),
        _resolve_chi_thi,
    ),
    # 8. Văn bản hợp nhất
    (
        re.compile(
            rf"Văn[ \t]+bản[ \t]+hợp[ \t]+nhất(?:[ \t]+số)?[ \t]+([0-9]{{1,5}}[a-zA-Z]?(?:/(?:19|20|21)[0-9]{{2}})?/VBHN-{_ISSUER_TOKEN})",
            re.IGNORECASE | re.UNICODE,
        ),
        _resolve_vbhn,
    ),
    # 9. Công văn
    (
        re.compile(
            rf"Công[ \t]+văn(?:[ \t]+số)?[ \t]+([0-9]{{1,6}}[a-zA-Z]?(?:/(?:19|20|21)[0-9]{{2}})?/{_ISSUER_TOKEN})",
            re.IGNORECASE | re.UNICODE,
        ),
        _resolve_cong_van,
    ),
    # 10. Bare document numbers (case-sensitive suffix codes)
    (
        re.compile(r"[0-9]{1,5}[a-zA-Z]?/(?:19|20|21)[0-9]{2}/QH[0-9]{1,2}", re.UNICODE),
        _resolve_bare_luat,
    ),
    (
        re.compile(
            rf"[0-9]{{1,5}}[a-zA-Z]?/(?:19|20|21)[0-9]{{2}}/N[ĐD]-{_ISSUER_TOKEN}",
            re.UNICODE,
        ),
        _resolve_bare_nd,
    ),
    (
        re.compile(
            rf"[0-9]{{1,5}}[a-zA-Z]?(?:/(?:19|20|21)[0-9]{{2}})?/(?:TTLT|TT)-{_ISSUER_TOKEN}",
            re.UNICODE,
        ),
        _resolve_bare_tt,
    ),
    (
        re.compile(
            rf"[0-9]{{1,5}}[a-zA-Z]?(?:/(?:19|20|21)[0-9]{{2}})?/Q[ĐD]-{_ISSUER_TOKEN}",
            re.UNICODE,
        ),
        _resolve_bare_qd,
    ),
    (
        re.compile(
            rf"[0-9]{{1,5}}[a-zA-Z]?(?:/(?:19|20|21)[0-9]{{2}})?/NQ(?:LT)?-{_ISSUER_TOKEN}",
            re.UNICODE,
        ),
        _resolve_bare_nq,
    ),
    (
        re.compile(
            rf"[0-9]{{1,5}}[a-zA-Z]?(?:/(?:19|20|21)[0-9]{{2}})?/CT-{_ISSUER_TOKEN}",
            re.UNICODE,
        ),
        _resolve_bare_ct,
    ),
    (
        re.compile(
            rf"[0-9]{{1,5}}[a-zA-Z]?(?:/(?:19|20|21)[0-9]{{2}})?/VBHN-{_ISSUER_TOKEN}",
            re.UNICODE,
        ),
        _resolve_bare_vbhn,
    ),
    (
        re.compile(
            r"[0-9]{1,5}[a-zA-Z]?/(?:19|20|21)[0-9]{2}/(?:PL-)?UBTVQH[0-9]{1,2}",
            re.UNICODE,
        ),
        _resolve_bare_pl,
    ),
    (
        re.compile(
            rf"[0-9]{{1,6}}[a-zA-Z]?/(?:19|20|21)[0-9]{{2}}/CV-{_ISSUER_TOKEN}",
            re.UNICODE,
        ),
        _resolve_bare_cv,
    ),
)


def _merge_sorted_candidates(
    accepted: list[_RawCandidateMatch],
    pass_matches: list[_RawCandidateMatch],
) -> list[_RawCandidateMatch]:
    if not pass_matches:
        return accepted
    merged: list[_RawCandidateMatch] = []
    i = 0
    j = 0
    n_acc = len(accepted)
    n_pass = len(pass_matches)
    while i < n_acc and j < n_pass:
        if accepted[i].start <= pass_matches[j].start:
            merged.append(accepted[i])
            i += 1
        else:
            merged.append(pass_matches[j])
            j += 1
    if i < n_acc:
        merged.extend(accepted[i:])
    if j < n_pass:
        merged.extend(pass_matches[j:])
    return merged


def extract_citations_from_text(text: str) -> list[ExtractedCitation]:
    """Extract and deduplicate Vietnamese legal citations and Canonical URIs from text."""
    if not text:
        return []

    accepted: list[_RawCandidateMatch] = []

    # Pass 1: Canonical URIs (with optional #dieu_N / node fragment)
    pass_uris: list[_RawCandidateMatch] = []
    last_pass_end = -1
    for match in _CANONICAL_URI_CANDIDATE_RE.finditer(text):
        start, end = match.start(), match.end()
        raw = match.group(0)
        if start < last_pass_end:
            continue
        prev_ch = text[start - 1] if start > 0 else None
        next_ch = text[end] if end < len(text) else None
        if _is_token_boundary_char(prev_ch, include_underscore=True) or _is_token_boundary_char(
            next_ch, include_underscore=True
        ):
            continue
        if "#" in raw:
            base_uri, fragment = raw.split("#", 1)
        else:
            base_uri, fragment = raw, None
        parsed = parse_canonical_uri(base_uri)
        if parsed is None:
            continue
        resolved_uri = _resolve_fragment_node_uri(parsed, fragment)
        key = (
            f"uri:{parsed.raw}#{fragment}"
            if fragment and resolved_uri == parsed.raw
            else f"uri:{resolved_uri}"
        )
        article = _parse_fragment_article(fragment)
        pass_uris.append(
            _RawCandidateMatch(
                start=start,
                end=end,
                key=key,
                kind="canonical_uri",
                matched_text=raw,
                doc_type=parsed.doc_type,
                canonical_uri=resolved_uri,
                fragment=fragment,
                article=article,
            )
        )
        last_pass_end = end
    accepted = _merge_sorted_candidates(accepted, pass_uris)

    # Pass 2: Vietnamese document citations in priority order (O(N) sorted overlap check per pass)
    for pattern, resolver in _DOC_CITATION_PATTERNS:
        pass_docs: list[_RawCandidateMatch] = []
        acc_idx = 0
        n_acc = len(accepted)
        last_pass_end = -1
        for match in pattern.finditer(text):
            start, end = match.start(), match.end()
            raw = match.group(0)
            if start < last_pass_end:
                continue
            prev_ch = text[start - 1] if start > 0 else None
            next_ch = text[end] if end < len(text) else None
            if _is_token_boundary_char(
                prev_ch, include_underscore=False
            ) or _is_token_boundary_char(next_ch, include_underscore=False):
                continue
            while acc_idx < n_acc and accepted[acc_idx].end <= start:
                acc_idx += 1
            if acc_idx < n_acc and accepted[acc_idx].start < end:
                continue
            resolved = resolver(match)
            if resolved is None:
                continue
            doc_type, doc_number = resolved
            normalized_key = normalize_doc_number(doc_number)
            if not normalized_key:
                continue
            article = _extract_adjacent_article(text, start)
            pass_docs.append(
                _RawCandidateMatch(
                    start=start,
                    end=end,
                    key=f"doc:{normalized_key}",
                    kind="doc_citation",
                    matched_text=raw,
                    doc_type=doc_type,
                    doc_number=doc_number,
                    article=article,
                )
            )
            last_pass_end = end
        accepted = _merge_sorted_candidates(accepted, pass_docs)

    line_starts = _build_line_starts(text)
    grouped: dict[str, dict[str, Any]] = {}

    for item in accepted:
        line_num, line_text = _get_line_info(text, line_starts, item.start)
        trimmed_line = line_text.strip()
        claim_source = trimmed_line if trimmed_line else item.matched_text
        claim_text = (
            claim_source if len(claim_source) <= 500 else f"{claim_source[:497]}..."
        )
        occurrence = ExtractedCitationOccurrence(
            matched_text=item.matched_text, line=line_num
        )

        existing = grouped.get(item.key)
        if existing is None:
            grouped[item.key] = {
                "first": item,
                "claim_text": claim_text,
                "lines": [line_num],
                "line_set": {line_num},
                "occurrences": [occurrence],
                "articles": {item.article} if item.article else set(),
            }
        else:
            existing["occurrences"].append(occurrence)
            if line_num not in existing["line_set"]:
                existing["line_set"].add(line_num)
                existing["lines"].append(line_num)
            if item.article:
                existing["articles"].add(item.article)

    result: list[ExtractedCitation] = []
    for entry in grouped.values():
        first: _RawCandidateMatch = entry["first"]
        articles: set[str] = entry["articles"]
        resolved_article = next(iter(articles)) if len(articles) == 1 else None
        result.append(
            ExtractedCitation(
                key=first.key,
                kind=first.kind,
                matched_text=first.matched_text,
                doc_type=first.doc_type,
                doc_number=first.doc_number,
                canonical_uri=first.canonical_uri,
                fragment=first.fragment,
                article=resolved_article,
                claim_text=entry["claim_text"],
                lines=tuple(entry["lines"]),
                occurrences=tuple(entry["occurrences"]),
            )
        )
    return result


def _is_active_edge(effective_from: str | None, as_of_date: str) -> bool:
    if not effective_from:
        return True
    return effective_from <= as_of_date


def _evaluate_effectiveness_payload(
    citation: ExtractedCitation,
    eff: Mapping[str, Any],
    as_of_date: str,
    *,
    resolved_uri: str | None = None,
    verdict: CitationVerdict | None = None,
    official_url: str | None = None,
    extra_warnings: Sequence[str] = (),
) -> AuditCitationItem:
    raw_edges = eff.get("modifying_edges")
    edges: list[AuditModifyingEdge] = []
    if isinstance(raw_edges, list):
        for edge in raw_edges:
            if not isinstance(edge, Mapping):
                continue
            rel = str(edge.get("relation_type") or "")
            src = edge.get("source_node_uri")
            eff_from = edge.get("effective_from")
            raw_notes = edge.get("notes")
            edges.append(
                AuditModifyingEdge(
                    relation_type=rel,
                    source_or_target_uri=str(src) if src is not None else None,
                    effective_from=str(eff_from) if eff_from is not None else None,
                    notes=str(raw_notes) if isinstance(raw_notes, str) and raw_notes else None,
                )
            )

    # In CheckEffectivenessResponse.modifying_edges, edges point from modifying
    # `source_node_uri` onto the checked `uri` (`repeals`/`replaces`).
    has_active_repeal = any(
        e.relation_type in _REPEAL_RELATIONS
        and _is_active_edge(e.effective_from, as_of_date)
        for e in edges
    )
    has_active_replace = any(
        e.relation_type in _REPLACE_RELATIONS
        and _is_active_edge(e.effective_from, as_of_date)
        for e in edges
    )

    raw_warnings = eff.get("warnings")
    warnings_list: list[str] = []
    seen_warnings: set[str] = set()
    for w in [
        *(raw_warnings if isinstance(raw_warnings, list) else []),
        *extra_warnings,
    ]:
        w_str = str(w)
        if w_str not in seen_warnings:
            seen_warnings.add(w_str)
            warnings_list.append(w_str)

    eff_status_raw = eff.get("effectiveness_status")
    eff_status: EffectivenessStatus | None = (
        eff_status_raw
        if isinstance(eff_status_raw, str)
        and eff_status_raw in _VALID_EFFECTIVENESS_STATUSES
        else None  # type: ignore[assignment]
    )

    if eff_status == "expired" or has_active_repeal:
        status = "EXPIRED"
        invalid = True
    elif eff_status == "not_yet_effective":
        status = "NOT_YET_EFFECTIVE"
        invalid = True
    elif eff_status == "amended":
        status = "AMENDED"
        invalid = has_active_replace or has_active_repeal
    else:
        status = "VALID"
        invalid = has_active_replace or has_active_repeal

    raw_vr = eff.get("valid_range")
    valid_range: tuple[str, str | None] | None = None
    if isinstance(raw_vr, list) and len(raw_vr) >= 2:
        valid_range = (
            str(raw_vr[0]),
            str(raw_vr[1]) if raw_vr[1] is not None else None,
        )

    eff_uri = eff.get("uri")
    final_resolved_uri = (
        resolved_uri
        or (str(eff_uri) if isinstance(eff_uri, str) and eff_uri else None)
        or citation.canonical_uri
    )

    return AuditCitationItem(
        key=citation.key,
        kind=citation.kind,
        matched_text=citation.matched_text,
        doc_type=citation.doc_type,
        doc_number=citation.doc_number,
        canonical_uri=citation.canonical_uri,
        resolved_uri=final_resolved_uri,
        fragment=citation.fragment,
        lines=citation.lines,
        occurrences=citation.occurrences,
        status=status,
        invalid=invalid,
        replaced=has_active_replace,
        repealed=has_active_repeal,
        effectiveness_status=eff_status,
        verdict=verdict,
        valid_range=valid_range,
        official_url=official_url,
        warnings=tuple(warnings_list),
        modifying_edges=tuple(edges),
    )


def _evaluate_verify_citation_only(
    citation: ExtractedCitation,
    verify_res: Mapping[str, Any],
    as_of_date: str,
) -> AuditCitationItem:
    evidence_pack = verify_res.get("evidence_pack")
    pack_map = evidence_pack if isinstance(evidence_pack, Mapping) else {}
    raw_evidence = pack_map.get("evidence")
    primary = (
        raw_evidence[0]
        if isinstance(raw_evidence, list) and raw_evidence and isinstance(raw_evidence[0], Mapping)
        else {}
    )
    node_uri = primary.get("node_uri")
    resolved_uri = str(node_uri) if isinstance(node_uri, str) and node_uri else None
    raw_official_url = primary.get("official_url")
    official_url = str(raw_official_url) if isinstance(raw_official_url, str) else None
    raw_warnings = pack_map.get("warnings")
    warnings = tuple(
        str(w) for w in (raw_warnings if isinstance(raw_warnings, list) else [])
    )

    raw_mods = primary.get("related_modifications")
    edges: list[AuditModifyingEdge] = []
    if isinstance(raw_mods, list):
        for mod in raw_mods:
            if not isinstance(mod, Mapping):
                continue
            edges.append(
                AuditModifyingEdge(
                    relation_type=str(mod.get("relation_type") or ""),
                    target_doc=(
                        str(mod["target_doc"])
                        if mod.get("target_doc") is not None
                        else None
                    ),
                    source_or_target_uri=(
                        str(mod["target_uri"])
                        if mod.get("target_uri") is not None
                        else None
                    ),
                    effective_from=(
                        str(mod["effective_from"])
                        if mod.get("effective_from") is not None
                        else None
                    ),
                )
            )

    # In EvidenceItem.related_modifications, outgoing `repeals`/`replaces` mean this
    # instrument modified an older one; only inverse `repealed_by`/`replaced_by`
    # indicate this cited instrument itself was revoked or superseded.
    has_active_repeal = any(
        e.relation_type == "repealed_by"
        and _is_active_edge(e.effective_from, as_of_date)
        for e in edges
    )
    has_active_replace = any(
        e.relation_type == "replaced_by"
        and _is_active_edge(e.effective_from, as_of_date)
        for e in edges
    )

    verdict_raw = verify_res.get("verdict")
    verdict: CitationVerdict | None = (
        verdict_raw if isinstance(verdict_raw, str) else None  # type: ignore[assignment]
    )
    citation_exists = bool(verify_res.get("citation_exists"))
    effective_on_date = verify_res.get("effective_on_date")

    if not citation_exists or verdict == "not_found":
        return AuditCitationItem(
            key=citation.key,
            kind=citation.kind,
            matched_text=citation.matched_text,
            doc_type=citation.doc_type,
            doc_number=citation.doc_number,
            resolved_uri=resolved_uri,
            lines=citation.lines,
            occurrences=citation.occurrences,
            status="UNRESOLVED",
            invalid=True,
            verdict=verdict,
            official_url=official_url,
            warnings=warnings,
            modifying_edges=tuple(edges),
            error="Citation could not be resolved in DOS Legal Core.",
        )

    raw_eff = primary.get("effectiveness_at_date")
    eff_status: EffectivenessStatus | None = (
        raw_eff
        if isinstance(raw_eff, str) and raw_eff in _VALID_EFFECTIVENESS_STATUSES
        else None  # type: ignore[assignment]
    )

    if verdict == "expired" or eff_status == "expired" or has_active_repeal:
        status = "EXPIRED"
        invalid = True
        resolved_eff_status: EffectivenessStatus | None = eff_status or "expired"
    elif eff_status == "not_yet_effective":
        status = "NOT_YET_EFFECTIVE"
        invalid = True
        resolved_eff_status = eff_status
    elif eff_status == "amended":
        status = "AMENDED"
        invalid = has_active_replace or has_active_repeal
        resolved_eff_status = eff_status
    elif eff_status == "effective" or effective_on_date is True:
        status = "VALID"
        invalid = has_active_replace or has_active_repeal
        resolved_eff_status = eff_status or "effective"
    elif effective_on_date is False:
        status = "EXPIRED"
        invalid = True
        resolved_eff_status = "expired"
    else:
        status = "UNRESOLVED"
        invalid = True
        resolved_eff_status = None

    raw_vr = primary.get("valid_range")
    valid_range: tuple[str, str | None] | None = None
    if isinstance(raw_vr, list) and len(raw_vr) >= 2:
        valid_range = (
            str(raw_vr[0]),
            str(raw_vr[1]) if raw_vr[1] is not None else None,
        )

    return AuditCitationItem(
        key=citation.key,
        kind=citation.kind,
        matched_text=citation.matched_text,
        doc_type=citation.doc_type,
        doc_number=citation.doc_number,
        resolved_uri=resolved_uri,
        lines=citation.lines,
        occurrences=citation.occurrences,
        status=status,
        invalid=invalid,
        replaced=has_active_replace,
        repealed=has_active_repeal,
        effectiveness_status=resolved_eff_status,
        verdict=verdict,
        valid_range=valid_range,
        official_url=official_url,
        warnings=warnings,
        modifying_edges=tuple(edges),
        error=(
            "Effectiveness status could not be determined."
            if status == "UNRESOLVED"
            else None
        ),
    )


def _is_per_citation_not_found_error(exc: DosLawApiError) -> bool:
    return exc.status == 404 or exc.code in ("NOT_FOUND", "INVALID_URI")


def _verify_single_citation(
    citation: ExtractedCitation,
    client: DosLawClient,
    as_of_date: str,
) -> AuditCitationItem:
    if citation.kind == "canonical_uri" and citation.canonical_uri:
        try:
            eff = client.check_effectiveness(
                doc_uri_or_node_uri=citation.canonical_uri,
                as_of_date=as_of_date,
            )
            return _evaluate_effectiveness_payload(citation, eff, as_of_date)
        except DosLawApiError as exc:
            if _is_per_citation_not_found_error(exc):
                return AuditCitationItem(
                    key=citation.key,
                    kind=citation.kind,
                    matched_text=citation.matched_text,
                    doc_type=citation.doc_type,
                    canonical_uri=citation.canonical_uri,
                    fragment=citation.fragment,
                    lines=citation.lines,
                    occurrences=citation.occurrences,
                    status="UNRESOLVED",
                    invalid=True,
                    error=str(exc),
                )
            raise

    cited_doc_number = (citation.doc_number or citation.matched_text)[:128]
    cited_article = citation.article[:128] if citation.article is not None else None
    try:
        verify_res = client.verify_citation(
            claim_text=citation.claim_text,
            cited_doc_number=cited_doc_number,
            cited_article=cited_article,
            as_of_date=as_of_date,
        )
    except DosLawApiError as exc:
        if _is_per_citation_not_found_error(exc):
            return AuditCitationItem(
                key=citation.key,
                kind=citation.kind,
                matched_text=citation.matched_text,
                doc_type=citation.doc_type,
                doc_number=citation.doc_number,
                lines=citation.lines,
                occurrences=citation.occurrences,
                status="UNRESOLVED",
                invalid=True,
                error=str(exc),
            )
        raise

    pack_map = verify_res.get("evidence_pack")
    raw_evidence = pack_map.get("evidence") if isinstance(pack_map, Mapping) else None
    primary = (
        raw_evidence[0]
        if isinstance(raw_evidence, list)
        and raw_evidence
        and isinstance(raw_evidence[0], Mapping)
        else {}
    )
    node_uri = primary.get("node_uri")
    resolved_uri = str(node_uri) if isinstance(node_uri, str) and node_uri else None
    raw_eff = primary.get("effectiveness_at_date")
    eff_already_returned = (
        verify_res.get("verdict") == "expired"
        or (
            isinstance(raw_eff, str)
            and raw_eff in _VALID_EFFECTIVENESS_STATUSES
        )
        or verify_res.get("effective_on_date") is True
    )

    if (
        bool(verify_res.get("citation_exists"))
        and verify_res.get("verdict") != "not_found"
        and resolved_uri
        and not eff_already_returned
    ):
        try:
            eff = client.check_effectiveness(
                doc_uri_or_node_uri=resolved_uri,
                as_of_date=as_of_date,
            )
            raw_official_url = primary.get("official_url")
            official_url = (
                str(raw_official_url) if isinstance(raw_official_url, str) else None
            )
            raw_warnings = pack_map.get("warnings") if isinstance(pack_map, Mapping) else None
            extra_warnings = (
                [str(w) for w in raw_warnings]
                if isinstance(raw_warnings, list)
                else []
            )
            verdict_val = verify_res.get("verdict")
            return _evaluate_effectiveness_payload(
                citation,
                eff,
                as_of_date,
                resolved_uri=resolved_uri,
                verdict=verdict_val if isinstance(verdict_val, str) else None,  # type: ignore[arg-type]
                official_url=official_url,
                extra_warnings=extra_warnings,
            )
        except DosLawApiError as exc:
            if not _is_per_citation_not_found_error(exc):
                raise

    return _evaluate_verify_citation_only(citation, verify_res, as_of_date)


def audit_citations_text(
    text: str,
    *,
    offline: bool = False,
    as_of_date: str | None = None,
    source: str = "<input>",
    client: DosLawClient | None = None,
    concurrency: int = DEFAULT_AUDIT_CONCURRENCY,
) -> AuditCitationsReport:
    """Extract and optionally verify Vietnamese legal citations in text."""
    extracted = extract_citations_from_text(text)
    total_occurrences = sum(len(item.occurrences) for item in extracted)

    if offline:
        items = tuple(
            AuditCitationItem(
                key=c.key,
                kind=c.kind,
                matched_text=c.matched_text,
                doc_type=c.doc_type,
                doc_number=c.doc_number,
                canonical_uri=c.canonical_uri,
                fragment=c.fragment,
                lines=c.lines,
                occurrences=c.occurrences,
                status="EXTRACTED",
                invalid=False,
            )
            for c in extracted
        )
        return AuditCitationsReport(
            ok=True,
            mode="offline",
            source=source,
            as_of_date=as_of_date,
            total_occurrences=total_occurrences,
            unique_citations=len(items),
            summary=AuditCitationsSummary(
                valid=0,
                amended=0,
                expired=0,
                not_yet_effective=0,
                unresolved=0,
                invalid=0,
            ),
            citations=items,
        )

    if client is None:
        raise ValueError("audit_citations_text requires client in live mode.")

    eff_date = as_of_date or get_vietnam_today_iso_date()
    if not extracted:
        results: tuple[AuditCitationItem, ...] = ()
    elif concurrency <= 1 or len(extracted) == 1:
        results = tuple(
            _verify_single_citation(c, client, eff_date) for c in extracted
        )
    else:
        max_workers = max(1, min(concurrency, len(extracted)))
        with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
            futures = [
                pool.submit(_verify_single_citation, c, client, eff_date)
                for c in extracted
            ]
            results = tuple(fut.result() for fut in futures)

    summary = AuditCitationsSummary(
        valid=sum(1 for i in results if i.status == "VALID"),
        amended=sum(1 for i in results if i.status == "AMENDED"),
        expired=sum(1 for i in results if i.status == "EXPIRED"),
        not_yet_effective=sum(1 for i in results if i.status == "NOT_YET_EFFECTIVE"),
        unresolved=sum(1 for i in results if i.status == "UNRESOLVED"),
        invalid=sum(1 for i in results if i.invalid),
    )

    return AuditCitationsReport(
        ok=summary.invalid == 0,
        mode="live",
        source=source,
        as_of_date=eff_date,
        total_occurrences=total_occurrences,
        unique_citations=len(results),
        summary=summary,
        citations=results,
    )


def format_audit_report(report: AuditCitationsReport) -> str:
    """Format an AuditCitationsReport into a concise human-readable terminal report."""
    header_prefix = (
        "Citation Audit (offline)"
        if report.mode == "offline"
        else f"Citation Audit (as of {report.as_of_date})"
    )
    lines: list[str] = [
        f"{header_prefix} — {report.source} | {report.unique_citations} unique citation(s) ({report.total_occurrences} occurrence(s))"
    ]

    if not report.citations:
        lines.extend(["", "No Vietnamese legal citations found."])
        return "\n".join(lines)

    lines.extend(["", "Citations:"])
    for idx, item in enumerate(report.citations, start=1):
        line_list = ", ".join(str(ln) for ln in item.lines)
        lines.append(
            f"  {idx}. [{item.status}] {item.matched_text} | lines: {line_list}"
        )

        meta: list[str] = [f"Type: {item.doc_type}"]
        if item.doc_number:
            meta.append(f"Doc: {item.doc_number}")
        display_uri = item.resolved_uri or item.canonical_uri
        if display_uri:
            meta.append(f"URI: {display_uri}")
        if item.fragment:
            meta.append(f"Fragment: #{item.fragment}")
        if item.effectiveness_status:
            meta.append(f"Effectiveness: {item.effectiveness_status}")
        if item.verdict:
            meta.append(f"Verdict: {item.verdict}")
        if item.valid_range:
            meta.append(
                f"Valid: {item.valid_range[0]} .. {item.valid_range[1] or 'present'}"
            )
        lines.append(f"     {' | '.join(meta)}")

        if item.modifying_edges:
            edge_summaries: list[str] = []
            for edge in item.modifying_edges[:3]:
                target = edge.target_doc or edge.source_or_target_uri or "related"
                if edge.effective_from:
                    edge_summaries.append(
                        f"{edge.relation_type} {target} ({edge.effective_from})"
                    )
                else:
                    edge_summaries.append(f"{edge.relation_type} {target}")
            extra = len(item.modifying_edges) - len(edge_summaries)
            suffix = f", +{extra} more" if extra > 0 else ""
            lines.append(f"     Modifications: {'; '.join(edge_summaries)}{suffix}")

        if item.warnings:
            lines.append(f"     Warnings: {'; '.join(item.warnings)}")
        if item.official_url:
            lines.append(f"     Official URL: {item.official_url}")
        if item.error:
            lines.append(f"     Note: {item.error}")

    lines.append("")
    if report.mode == "offline":
        lines.append(
            f"Summary: {report.unique_citations} unique citation(s) extracted across "
            f"{report.total_occurrences} occurrence(s) (offline mode, no network checks performed)."
        )
    else:
        parts = [
            f"{report.summary.valid} valid",
            f"{report.summary.amended} amended",
            f"{report.summary.expired} expired",
        ]
        if report.summary.not_yet_effective > 0:
            parts.append(f"{report.summary.not_yet_effective} not_yet_effective")
        parts.append(f"{report.summary.unresolved} unresolved")
        if report.summary.invalid > 0:
            parts.append(f"{report.summary.invalid} invalid")
        lines.append(f"Summary: {', '.join(parts)}")

    return "\n".join(lines)


def _decode_utf8_bounded(raw: bytes) -> str | None:
    if len(raw) > MAX_AUDIT_FILE_BYTES:
        return None
    text = raw.decode("utf-8")
    return text[1:] if text.startswith("\ufeff") else text


def read_stdin_bounded(stream: TextIO | BinaryIO | None) -> tuple[str | None, str | None]:
    raw_stream = sys.stdin if stream is None else stream
    target = getattr(raw_stream, "buffer", raw_stream)
    chunks: list[bytes] = []
    total = 0

    try:
        while True:
            chunk = target.read(65536)
            if not chunk:
                break
            buf = chunk.encode("utf-8") if isinstance(chunk, str) else bytes(chunk)
            total += len(buf)
            if total > MAX_AUDIT_FILE_BYTES:
                return (
                    None,
                    f"Error: stdin exceeds maximum allowed size of 2 MiB ({MAX_AUDIT_FILE_BYTES} bytes).",
                )
            chunks.append(buf)
        decoded = _decode_utf8_bounded(b"".join(chunks))
        if decoded is None:
            return (
                None,
                f"Error: stdin exceeds maximum allowed size of 2 MiB ({MAX_AUDIT_FILE_BYTES} bytes).",
            )
        return decoded, None
    except UnicodeDecodeError:
        return None, "Error: stdin input is not valid UTF-8 text."
    except OSError as exc:
        return None, f"Error: unable to read stdin: {exc}"


def read_file_bounded(file_path: str) -> tuple[str | None, str | None]:
    path = Path(file_path)
    try:
        st = path.stat()
    except OSError as exc:
        return None, f'Error: unable to access file "{file_path}": {exc}'

    if path.is_dir():
        return None, f'Error: "{file_path}" is a directory, expected a file.'

    if st.st_size > MAX_AUDIT_FILE_BYTES:
        return (
            None,
            f'Error: file "{file_path}" ({st.st_size} bytes) exceeds maximum allowed size of 2 MiB ({MAX_AUDIT_FILE_BYTES} bytes).',
        )

    try:
        with path.open("rb") as fh:
            raw = fh.read(MAX_AUDIT_FILE_BYTES + 1)
    except OSError as exc:
        return None, f'Error: unable to read file "{file_path}": {exc}'

    if len(raw) > MAX_AUDIT_FILE_BYTES:
        return (
            None,
            f'Error: file "{file_path}" ({len(raw)} bytes) exceeds maximum allowed size of 2 MiB ({MAX_AUDIT_FILE_BYTES} bytes).',
        )

    try:
        decoded = _decode_utf8_bounded(raw)
        if decoded is None:
            return (
                None,
                f'Error: file "{file_path}" exceeds maximum allowed size of 2 MiB ({MAX_AUDIT_FILE_BYTES} bytes).',
            )
        return decoded, None
    except UnicodeDecodeError:
        return None, f'Error: file "{file_path}" is not valid UTF-8 text.'
