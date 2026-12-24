/**
 * Sample TypeScript module annotated with Vietnamese Canonical ELI/AKN URIs,
 * DVCQG TTHC codes, and HS tariff codes for JetBrains External Tool auditing.
 *
 * Statutory references:
 * - Enterprise registration: vn/nd/2025/168-nd-cp (https://luat.app/law/vn/nd/2025/168-nd-cp)
 * - Labor contract types: vn/bl/2019/45-2019-qh14/art-20
 * - Civil registration procedure: Mã TTHC: 1.001193
 * - International travel licensing: Mã TTHC: 1.004602
 * - Laptop customs heading: HS Code: 8471.30.20
 */

export interface InvoiceCheckInput {
  readonly decreeUri: string;
  readonly hsCode: string;
  readonly procedureCode: string;
}

export const DEFAULT_COMPLIANCE_REFS: InvoiceCheckInput = {
  decreeUri: "vn/nd/2025/168-nd-cp",
  hsCode: "84713020",
  procedureCode: "1.001193",
};
