export const VIETNAM_TAX_CODE_REGEX =
  /^(?:[0-9]{10}(?:-[0-9]{3})?|[0-9]{12})$/;

export const TAX_CODE_KINDS = ["enterprise", "branch", "household"] as const;
export type TaxCodeKind = (typeof TAX_CODE_KINDS)[number];
export type TaxCode = string;

/**
 * Returns `true` when `code` is a syntactically valid Vietnamese tax code
 * using strict ASCII digits (`[0-9]`):
 * - 10 digits: enterprise (`enterprise`)
 * - 10 digits + `-` + 3 digits: branch (`branch`)
 * - 12 digits: CCCD household/individual business (`household`)
 */
export function isValidTaxCode(code: string): boolean {
  if (typeof code !== "string") {
    return false;
  }
  return VIETNAM_TAX_CODE_REGEX.test(code.trim());
}

/**
 * Trims and validates a Vietnamese tax code using strict ASCII digits (`[0-9]`).
 * Throws `RangeError` if invalid.
 */
export function normalizeTaxCode(code: string): TaxCode {
  if (typeof code !== "string") {
    throw new RangeError(
      "Expected a valid Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD)."
    );
  }
  const normalized = code.trim();
  if (!VIETNAM_TAX_CODE_REGEX.test(normalized)) {
    throw new RangeError(
      "Expected a valid Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD)."
    );
  }
  return normalized;
}

/**
 * Classifies a syntactically valid Vietnamese tax code into
 * `'enterprise'` (10 digits), `'branch'` (10-3), or `'household'` (12-digit CCCD HKD).
 * Throws `RangeError` if `code` is not a valid ASCII Vietnamese tax code.
 */
export function classifyTaxCodeKind(code: string): TaxCodeKind {
  const normalized = normalizeTaxCode(code);
  if (normalized.length === 12) {
    return "household";
  }
  if (normalized.includes("-")) {
    return "branch";
  }
  return "enterprise";
}
