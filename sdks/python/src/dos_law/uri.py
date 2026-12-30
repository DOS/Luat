from __future__ import annotations

import re
import unicodedata
import urllib.parse
from dataclasses import dataclass
from typing import Literal, Sequence

from .types import HS_FTA_REGIMES, LegalDocType, NodeType

LEGAL_DOC_TYPES: tuple[LegalDocType, ...] = (
    "hp",
    "bl",
    "luat",
    "nq",
    "pl",
    "l",
    "nd",
    "qd",
    "tt",
    "ttlt",
    "ct",
    "vbhn",
    "cv",
    "tb",
    "khac",
)
_LEGAL_DOC_TYPE_SET = frozenset(LEGAL_DOC_TYPES)

StructuralPrefix = Literal["part", "ch", "sec", "art", "cl", "pt", "app"]

_SEGMENT_TO_NODE_TYPE: dict[StructuralPrefix, NodeType] = {
    "part": "chapter",
    "ch": "chapter",
    "sec": "section",
    "art": "article",
    "cl": "clause",
    "pt": "point",
    "app": "appendix",
}

_SEGMENT_DEPTH: dict[StructuralPrefix, int] = {
    "part": 1,
    "ch": 2,
    "sec": 3,
    "art": 4,
    "cl": 5,
    "pt": 6,
    "app": 1,
}

_YEAR_RE = re.compile(r"^(19\d{2}|20\d{2}|21\d{2})$")
_DOC_NUMBER_SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$")
_NODE_SEG_RE = re.compile(
    r"^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$"
)
_CONSOLIDATED_URI_PREFIX_RE = re.compile(r"^vn/vbhn/", re.IGNORECASE)
_CONSOLIDATED_DOC_NUMBER_RE = re.compile(
    r"(?:^|[/\s-])vbhn(?:[/\s-]|$)", re.IGNORECASE
)
ANLE_SOURCE_URL_PREFIX = "https://anle.toaan.gov.vn/"
_CASE_LAW_SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$", re.ASCII)
TEMPLATE_ID_RE = re.compile(
    r"^(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}$", re.ASCII
)
CURATED_TEMPLATE_ID_RE = re.compile(
    r"^curated:[a-z0-9]+(?:-[a-z0-9]+)*$", re.ASCII
)
DOCX_DOWNLOAD_PATH_RE = re.compile(
    r"^/v1/law/templates/curated:[a-z0-9]+(?:-[a-z0-9]+)*/docx$", re.ASCII
)
_OFFICIAL_GOV_DOWNLOAD_HOST_RE = re.compile(
    r"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:gov\.vn|vbpl\.vn|quochoi\.vn)$|^(?:vbpl\.vn|quochoi\.vn)$",
    re.ASCII,
)
_ASCII_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]")
_CONTROL_OR_WHITESPACE_RE = re.compile(r"[\x00-\x1f\x7f\s]")
_MAX_DOWNLOAD_URL_LENGTH = 2048
_HS_FTA_REGIME_SET = frozenset(HS_FTA_REGIMES)
_HS_CODE_NORMALIZED_RE = re.compile(
    r"\A(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})\Z", re.ASCII
)
_HS_CODE_INPUT_RE = re.compile(r"\A[0-9. ]+\Z", re.ASCII)
_HS_CODE_SEP_RE = re.compile(r"[. ]+", re.ASCII)
_HS_CHAPTER_RE = re.compile(r"\A[0-9]{2}\Z", re.ASCII)
DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/"
_PROCEDURE_CODE_OR_SLUG_RE = re.compile(
    r"\A(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}\Z", re.ASCII
)


@dataclass(frozen=True)
class StructuralSegment:
    prefix: StructuralPrefix
    id: str


@dataclass(frozen=True)
class ParsedCanonicalUri:
    raw: str
    country: Literal["vn"]
    doc_type: LegalDocType
    year: int
    normalized_number: str
    doc_uri: str
    segments: tuple[StructuralSegment, ...]
    node_type: NodeType
    is_document_uri: bool


def normalize_doc_number(raw_number: str) -> str:
    decomposed = unicodedata.normalize("NFD", raw_number)
    stripped = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
    ascii_like = stripped.replace("đ", "d").replace("Đ", "d").lower()
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_like).strip("-")
    return re.sub(r"-{2,}", "-", slug)


def parse_canonical_uri(uri: str) -> ParsedCanonicalUri | None:
    if not isinstance(uri, str) or len(uri) < 8 or len(uri) > 256:
        return None
    if uri != uri.strip() or ".." in uri or "//" in uri or "\\" in uri:
        return None

    parts = uri.split("/")
    if len(parts) < 4:
        return None

    country, raw_doc_type, raw_year, normalized_number = parts[:4]
    if country != "vn":
        return None
    if raw_doc_type not in _LEGAL_DOC_TYPE_SET:
        return None
    if not _YEAR_RE.match(raw_year):
        return None
    if not _DOC_NUMBER_SLUG_RE.match(normalized_number):
        return None

    segments: list[StructuralSegment] = []
    last_depth = 0
    for raw_seg in parts[4:]:
        seg_match = _NODE_SEG_RE.match(raw_seg)
        if not seg_match:
            return None
        prefix: StructuralPrefix = seg_match.group(1)  # type: ignore[assignment]
        seg_id = seg_match.group(2)
        depth = _SEGMENT_DEPTH[prefix]
        if depth <= last_depth:
            return None
        last_depth = depth
        segments.append(StructuralSegment(prefix=prefix, id=seg_id))

    doc_type: LegalDocType = raw_doc_type  # type: ignore[assignment]
    doc_uri = f"vn/{doc_type}/{raw_year}/{normalized_number}"
    node_type: NodeType = (
        _SEGMENT_TO_NODE_TYPE[segments[-1].prefix] if segments else "document"
    )

    return ParsedCanonicalUri(
        raw=uri,
        country="vn",
        doc_type=doc_type,
        year=int(raw_year),
        normalized_number=normalized_number,
        doc_uri=doc_uri,
        segments=tuple(segments),
        node_type=node_type,
        is_document_uri=len(segments) == 0,
    )


def is_valid_canonical_uri(uri: str) -> bool:
    return parse_canonical_uri(uri) is not None


def is_valid_document_uri(uri: str) -> bool:
    parsed = parse_canonical_uri(uri)
    return parsed is not None and parsed.is_document_uri


def is_valid_node_uri(uri: str) -> bool:
    return is_valid_canonical_uri(uri)


def extract_document_uri(uri: str) -> str:
    parsed = parse_canonical_uri(uri)
    if parsed is None:
        raise ValueError(f"Invalid Canonical Legal URI: {uri}")
    return parsed.doc_uri


def build_document_uri(
    doc_type: str, year: int | str, normalized_number: str
) -> str:
    candidate = f"vn/{doc_type.strip().lower()}/{str(year).strip()}/{normalized_number.strip().lower()}"
    parsed = parse_canonical_uri(candidate)
    if parsed is None or not parsed.is_document_uri:
        raise ValueError(f"Invalid Canonical Document URI components: {candidate}")
    return parsed.doc_uri


def build_node_uri(doc_uri: str, segments: Sequence[StructuralSegment]) -> str:
    parsed_doc = parse_canonical_uri(doc_uri)
    if parsed_doc is None or not parsed_doc.is_document_uri:
        raise ValueError(f"Invalid Canonical Document URI: {doc_uri}")
    suffix = "/".join(f"{seg.prefix}-{seg.id.strip().lower()}" for seg in segments)
    candidate = f"{parsed_doc.doc_uri}/{suffix}" if suffix else parsed_doc.doc_uri
    parsed = parse_canonical_uri(candidate)
    if parsed is None:
        raise ValueError(f"Invalid Canonical Node URI: {candidate}")
    return parsed.raw


def is_consolidated_legal_doc_ref(
    doc_uri: str | None = None,
    doc_number: str | None = None,
) -> bool:
    trimmed_uri = doc_uri.strip() if isinstance(doc_uri, str) else ""
    if trimmed_uri:
        if _CONSOLIDATED_URI_PREFIX_RE.match(trimmed_uri):
            return True
        try:
            parsed = parse_canonical_uri(trimmed_uri)
            if parsed is not None and parsed.doc_type == "vbhn":
                return True
        except Exception:
            pass

    trimmed_number = doc_number.strip() if isinstance(doc_number, str) else ""
    if trimmed_number:
        return bool(_CONSOLIDATED_DOC_NUMBER_RE.search(trimmed_number))

    return False


def is_valid_case_law_slug(slug: str) -> bool:
    if not isinstance(slug, str):
        return False
    trimmed = slug.strip()
    if len(trimmed) < 1 or len(trimmed) > 160:
        return False
    return bool(_CASE_LAW_SLUG_RE.fullmatch(trimmed))


def is_valid_curated_template_id(value: str) -> bool:
    if not isinstance(value, str):
        return False
    trimmed = value.strip()
    if len(trimmed) < 9 or len(trimmed) > 128:
        return False
    return bool(CURATED_TEMPLATE_ID_RE.fullmatch(trimmed))


def is_valid_template_id(value: str) -> bool:
    if not isinstance(value, str):
        return False
    trimmed = value.strip()
    if trimmed.startswith("curated:"):
        return is_valid_curated_template_id(trimmed)
    if len(trimmed) < 5 or len(trimmed) > 200:
        return False
    return bool(TEMPLATE_ID_RE.fullmatch(trimmed))


def is_valid_docx_download_path(value: str) -> bool:
    if not isinstance(value, str):
        return False
    if _ASCII_CONTROL_RE.search(value):
        return False
    trimmed = value.strip()
    if not trimmed or len(trimmed) > 160:
        return False
    return bool(DOCX_DOWNLOAD_PATH_RE.fullmatch(trimmed))


def sanitize_official_gov_download_url(raw: str | None) -> str | None:
    if not isinstance(raw, str):
        return None
    if _ASCII_CONTROL_RE.search(raw):
        return None
    trimmed = raw.strip()
    if not trimmed or len(trimmed) > _MAX_DOWNLOAD_URL_LENGTH:
        return None
    if _CONTROL_OR_WHITESPACE_RE.search(trimmed):
        return None
    try:
        parsed = urllib.parse.urlsplit(trimmed)
        port = parsed.port
    except ValueError:
        return None
    if parsed.scheme != "https":
        return None
    if parsed.username is not None or parsed.password is not None:
        return None
    if port not in (None, 443):
        return None
    hostname = parsed.hostname
    if not hostname or len(hostname) > 253:
        return None
    if not _OFFICIAL_GOV_DOWNLOAD_HOST_RE.fullmatch(hostname):
        return None
    return trimmed


def is_hs_fta_regime(regime: str) -> bool:
    if not isinstance(regime, str):
        return False
    return regime in _HS_FTA_REGIME_SET


def normalize_hs_code_input(raw: str) -> str | None:
    if not isinstance(raw, str):
        return None
    if _ASCII_CONTROL_RE.search(raw):
        return None
    trimmed = raw.strip()
    if not trimmed or len(trimmed) > 32 or ".." in trimmed:
        return None
    if not _HS_CODE_INPUT_RE.fullmatch(trimmed):
        return None
    digits = _HS_CODE_SEP_RE.sub("", trimmed)
    return digits if _HS_CODE_NORMALIZED_RE.fullmatch(digits) else None


def is_valid_hs_code(raw: str) -> bool:
    return normalize_hs_code_input(raw) is not None


def is_valid_hs_chapter(raw: str) -> bool:
    if not isinstance(raw, str) or _ASCII_CONTROL_RE.search(raw):
        return False
    return bool(_HS_CHAPTER_RE.fullmatch(raw.strip()))


def is_safe_hs_source_url(raw: str) -> bool:
    if not isinstance(raw, str):
        return False
    if _ASCII_CONTROL_RE.search(raw):
        return False
    trimmed = raw.strip()
    if not trimmed or len(trimmed) > _MAX_DOWNLOAD_URL_LENGTH:
        return False
    if _CONTROL_OR_WHITESPACE_RE.search(trimmed):
        return False
    if not trimmed.startswith("https://"):
        return False
    try:
        parsed = urllib.parse.urlsplit(trimmed)
        _ = parsed.port
    except ValueError:
        return False
    if parsed.scheme != "https":
        return False
    if parsed.username is not None or parsed.password is not None:
        return False
    if "@" in parsed.netloc or "\\" in parsed.netloc:
        return False
    hostname = parsed.hostname
    if not hostname or len(hostname) > 253:
        return False
    return True


def is_valid_procedure_code_or_slug(raw: str) -> bool:
    """Validate an Administrative Procedure (TTHC) code or slug (1..200 ASCII chars, starts with alnum, no path traversal)."""
    if not isinstance(raw, str):
        return False
    if _ASCII_CONTROL_RE.search(raw):
        return False
    trimmed = raw.strip()
    if not trimmed or len(trimmed) > 200 or ".." in trimmed:
        return False
    return bool(_PROCEDURE_CODE_OR_SLUG_RE.fullmatch(trimmed))


def is_valid_dvcqg_source_url(raw: str) -> bool:
    """Validate that a TTHC source_url points canonically to https://dichvucong.gov.vn/."""
    if not isinstance(raw, str):
        return False
    if _ASCII_CONTROL_RE.search(raw):
        return False
    trimmed = raw.strip()
    if not trimmed or len(trimmed) > _MAX_DOWNLOAD_URL_LENGTH:
        return False
    if _CONTROL_OR_WHITESPACE_RE.search(trimmed):
        return False
    if not trimmed.startswith(DVCQG_SOURCE_URL_PREFIX):
        return False
    try:
        parsed = urllib.parse.urlsplit(trimmed)
        port = parsed.port
    except ValueError:
        return False
    if parsed.scheme != "https":
        return False
    if parsed.username is not None or parsed.password is not None:
        return False
    if "@" in parsed.netloc or "\\" in parsed.netloc:
        return False
    if port not in (None, 443):
        return False
    hostname = parsed.hostname
    if not hostname or hostname.lower() != "dichvucong.gov.vn":
        return False
    return True
