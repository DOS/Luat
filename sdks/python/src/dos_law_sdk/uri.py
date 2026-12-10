from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal, Sequence

StructuralPrefix = Literal["part", "ch", "sec", "art", "cl", "pt", "app"]

_DOC_URI_RE = re.compile(
    r"^vn/([a-z0-9]{1,8})/([0-9]{4})/([a-z0-9]+(?:-[a-z0-9]+)*)$"
)
_NODE_SEG_RE = re.compile(
    r"^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$"
)
_SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


@dataclass(frozen=True)
class StructuralSegment:
    prefix: StructuralPrefix
    id: str


@dataclass(frozen=True)
class ParsedCanonicalUri:
    raw: str
    country: Literal["vn"]
    doc_type: str
    year: int
    normalized_number: str
    doc_uri: str
    segments: tuple[StructuralSegment, ...]


def parse_canonical_uri(uri: str) -> ParsedCanonicalUri | None:
    if not isinstance(uri, str) or not uri:
        return None
    parts = uri.split("/")
    if len(parts) < 4:
        return None

    doc_uri = "/".join(parts[:4])
    doc_match = _DOC_URI_RE.match(doc_uri)
    if not doc_match:
        return None

    segments: list[StructuralSegment] = []
    for raw_seg in parts[4:]:
        seg_match = _NODE_SEG_RE.match(raw_seg)
        if not seg_match:
            return None
        prefix = seg_match.group(1)
        seg_id = seg_match.group(2)
        segments.append(
            StructuralSegment(prefix=prefix, id=seg_id)  # type: ignore[arg-type]
        )

    return ParsedCanonicalUri(
        raw=uri,
        country="vn",
        doc_type=doc_match.group(1),
        year=int(doc_match.group(2)),
        normalized_number=doc_match.group(3),
        doc_uri=doc_uri,
        segments=tuple(segments),
    )


def is_valid_canonical_uri(uri: str) -> bool:
    return parse_canonical_uri(uri) is not None


def build_document_uri(
    doc_type: str, year: int | str, normalized_number: str
) -> str:
    uri = f"vn/{doc_type.strip().lower()}/{str(year).strip()}/{normalized_number.strip().lower()}"
    if not _DOC_URI_RE.match(uri):
        raise ValueError(f"Invalid Canonical Document URI components: {uri}")
    return uri


def build_node_uri(doc_uri: str, segments: Sequence[StructuralSegment]) -> str:
    if not _DOC_URI_RE.match(doc_uri):
        raise ValueError(f"Invalid Canonical Document URI: {doc_uri}")
    encoded: list[str] = []
    for seg in segments:
        clean_id = seg.id.strip().lower()
        if not _SLUG_RE.match(clean_id):
            raise ValueError(f"Invalid structural segment id: {seg.id}")
        token = f"{seg.prefix}-{clean_id}"
        if not _NODE_SEG_RE.match(token):
            raise ValueError(f"Invalid structural segment: {token}")
        encoded.append(token)
    return f"{doc_uri}/{'/'.join(encoded)}" if encoded else doc_uri
