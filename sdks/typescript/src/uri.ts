export type StructuralSegmentPrefix =
  | "part"
  | "ch"
  | "sec"
  | "art"
  | "cl"
  | "pt"
  | "app";

export interface StructuralSegment {
  prefix: StructuralSegmentPrefix;
  id: string;
}

export interface ParsedCanonicalUri {
  raw: string;
  country: "vn";
  docType: string;
  year: number;
  normalizedNumber: string;
  docUri: string;
  segments: StructuralSegment[];
}

const DOC_URI_PATTERN =
  /^vn\/([a-z0-9]{1,8})\/([0-9]{4})\/([a-z0-9]+(?:-[a-z0-9]+)*)$/;

const NODE_SEGMENT_PATTERN =
  /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidCanonicalUri(uri: string): boolean {
  return parseCanonicalUri(uri) !== null;
}

export function parseCanonicalUri(uri: string): ParsedCanonicalUri | null {
  if (typeof uri !== "string" || uri.length === 0) {
    return null;
  }

  const parts = uri.split("/");
  if (parts.length < 4) {
    return null;
  }

  const docUri = parts.slice(0, 4).join("/");
  const docMatch = DOC_URI_PATTERN.exec(docUri);
  if (!docMatch) {
    return null;
  }

  const docType = docMatch[1]!;
  const year = Number.parseInt(docMatch[2]!, 10);
  const normalizedNumber = docMatch[3]!;

  const segments: StructuralSegment[] = [];
  for (const rawSeg of parts.slice(4)) {
    const segMatch = NODE_SEGMENT_PATTERN.exec(rawSeg);
    if (!segMatch) {
      return null;
    }
    segments.push({
      prefix: segMatch[1] as StructuralSegmentPrefix,
      id: segMatch[2]!,
    });
  }

  return {
    raw: uri,
    country: "vn",
    docType,
    year,
    normalizedNumber,
    docUri,
    segments,
  };
}

export function buildDocumentUri(
  docType: string,
  year: number | string,
  normalizedNumber: string
): string {
  const cleanType = docType.trim().toLowerCase();
  const cleanYear = String(year).trim();
  const cleanNumber = normalizedNumber.trim().toLowerCase();
  const uri = `vn/${cleanType}/${cleanYear}/${cleanNumber}`;
  if (!DOC_URI_PATTERN.test(uri)) {
    throw new Error(`Invalid Canonical Document URI components: ${uri}`);
  }
  return uri;
}

export function buildNodeUri(
  docUri: string,
  segments: StructuralSegment[]
): string {
  if (!DOC_URI_PATTERN.test(docUri)) {
    throw new Error(`Invalid Canonical Document URI: ${docUri}`);
  }
  const encoded = segments.map((seg) => {
    const cleanId = seg.id.trim().toLowerCase();
    if (!SLUG_PATTERN.test(cleanId)) {
      throw new Error(`Invalid structural segment id: ${seg.id}`);
    }
    const token = `${seg.prefix}-${cleanId}`;
    if (!NODE_SEGMENT_PATTERN.test(token)) {
      throw new Error(`Invalid structural segment: ${token}`);
    }
    return token;
  });
  return encoded.length > 0 ? `${docUri}/${encoded.join("/")}` : docUri;
}
