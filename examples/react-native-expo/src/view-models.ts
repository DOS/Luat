import type {
  CaseLawPrecedentSummary,
  EffectivenessStatus,
  EvidenceItem,
  HsCodeSummary,
  HsTariffCalculateResponse,
  ProcedureSummary,
  QualityTier,
  TemplateDetail,
  TemplateItem,
} from "@dos.ai/law";
import {
  HS_CUSTOMS_DISCLAIMER_EN,
  HS_CUSTOMS_DISCLAIMER_VI,
  TTHC_PROCEDURE_DISCLAIMER_EN,
  TTHC_PROCEDURE_DISCLAIMER_VI,
  isConsolidatedLegalDocRef,
  sanitizeAnlePortalUrl,
  sanitizeDvcqgPortalUrl,
  sanitizeExternalLegalUrl,
} from "./legal-validators.ts";

export interface VbhnBadgeViewModel {
  visible: true;
  code: "VBHN";
  label: string;
  disclaimer: string;
}

export interface DegradedBannerViewModel {
  visible: boolean;
  severity: "warning" | "none";
  title: string;
  message: string;
}

export interface EvidenceCardViewModel {
  id: string;
  nodeUri: string;
  docNumber: string;
  title: string;
  excerpt: string;
  breadcrumb: string | null;
  qualityTier: QualityTier;
  effectivenessStatus: EffectivenessStatus;
  effectivenessLabel: string;
  effectivenessTone: "positive" | "warning" | "danger" | "info";
  vbhnBadge: VbhnBadgeViewModel | null;
  safeOfficialUrl: string | null;
}

export interface PrecedentCardViewModel {
  id: string;
  slug: string;
  precedentNumber: string;
  title: string;
  status: CaseLawPrecedentSummary["status"];
  domainSlug: CaseLawPrecedentSummary["domain_slug"];
  legalIssue: string;
  situationSummary: string;
  legalSolution: string;
  safePortalUrl: string | null;
  hasVerifiedPortalUrl: boolean;
}

export interface TemplateCardViewModel {
  id: string;
  title: string;
  formCode: string | null;
  sourceType: TemplateItem["source_type"];
  domain: string;
  effectivenessStatus: TemplateItem["effectiveness_status"];
  safeDocxUrl: string | null;
  safeDownloadUrl: string | null;
}

const EFFECTIVENESS_LABELS: Record<
  EffectivenessStatus,
  { label: string; tone: EvidenceCardViewModel["effectivenessTone"] }
> = {
  effective: { label: "Còn hiệu lực", tone: "positive" },
  amended: { label: "Đã được sửa đổi, bổ sung", tone: "warning" },
  expired: { label: "Hết hiệu lực", tone: "danger" },
  not_yet_effective: { label: "Chưa có hiệu lực", tone: "info" },
};

/**
 * Returns a VBHN (Văn bản hợp nhất) editorial badge view-model when the document URI or
 * document number refers to a consolidated editorial text, or `null` otherwise.
 */
export function formatVbhnBadge(
  docUri?: string | null,
  docNumber?: string | null
): VbhnBadgeViewModel | null {
  if (!isConsolidatedLegalDocRef(docUri, docNumber)) {
    return null;
  }
  return {
    visible: true,
    code: "VBHN",
    label: "Văn bản hợp nhất (VBHN)",
    disclaimer:
      "Văn bản hợp nhất chỉ có giá trị tham khảo biên tập; khi viện dẫn chính thức, cần đối chiếu văn bản gốc và các văn bản sửa đổi, bổ sung.",
  };
}

/**
 * Maps a catalog `degraded` boolean and optional server warning into a mobile banner view-model.
 */
export function formatDegradedBanner(
  degraded: boolean,
  warning?: string | null
): DegradedBannerViewModel {
  if (!degraded) {
    return {
      visible: false,
      severity: "none",
      title: "",
      message: "",
    };
  }
  const trimmedWarning =
    typeof warning === "string" && warning.trim().length > 0
      ? warning.trim()
      : "Hệ thống tra cứu đang ở chế độ giới hạn (degraded); kết quả có thể chưa đầy đủ và không được lưu vào bộ nhớ đệm.";
  return {
    visible: true,
    severity: "warning",
    title: "Kết quả đang ở chế độ giới hạn",
    message: trimmedWarning,
  };
}

/**
 * Validates whether an external legal or `.docx` export URL is safe to open from a mobile app
 * (e.g., via React Native `Linking.openURL`).
 */
export function isSafeExternalLegalUrl(
  rawUrl: string | null | undefined,
  options?: { allowedOrigins?: readonly string[] }
): boolean {
  return sanitizeExternalLegalUrl(rawUrl, options) !== null;
}

/**
 * Maps an `EvidenceItem` from `searchLaws` into a mobile-friendly card view-model.
 */
export function formatEvidenceCard(item: EvidenceItem): EvidenceCardViewModel {
  const meta = EFFECTIVENESS_LABELS[item.effectiveness_at_date] ?? {
    label: item.effectiveness_at_date,
    tone: "info" as const,
  };

  return {
    id: `${item.node_uri}:${item.version_id}`,
    nodeUri: item.node_uri,
    docNumber: item.doc_number,
    title: item.title?.trim() || item.doc_number,
    excerpt: item.excerpt,
    breadcrumb: item.breadcrumb?.trim() || null,
    qualityTier: item.quality_tier,
    effectivenessStatus: item.effectiveness_at_date,
    effectivenessLabel: meta.label,
    effectivenessTone: meta.tone,
    vbhnBadge: formatVbhnBadge(item.node_uri, item.doc_number),
    safeOfficialUrl: sanitizeExternalLegalUrl(item.official_url),
  };
}

/**
 * Maps an Án lệ TANDTC precedent summary into a mobile card view-model with strict
 * `https://anle.toaan.gov.vn/` portal URL validation.
 */
export function formatPrecedentCard(
  item: CaseLawPrecedentSummary
): PrecedentCardViewModel {
  const safePortalUrl = sanitizeAnlePortalUrl(item.source_url);
  return {
    id: item.id,
    slug: item.slug,
    precedentNumber: item.precedent_number,
    title: item.title,
    status: item.status,
    domainSlug: item.domain_slug,
    legalIssue: item.legal_issue,
    situationSummary: item.situation_summary,
    legalSolution: item.legal_solution,
    safePortalUrl,
    hasVerifiedPortalUrl: safePortalUrl !== null,
  };
}

/**
 * Maps a legal template item or detail into a mobile card view-model with guarded `.docx` URLs.
 */
export function formatTemplateCard(
  item: (TemplateItem | TemplateDetail) & {
    safe_docx_url?: string | null;
    safe_download_url?: string | null;
  },
  options?: { allowedOrigins?: readonly string[] }
): TemplateCardViewModel {
  const safeDocxUrl = item.safe_docx_url
    ? sanitizeExternalLegalUrl(item.safe_docx_url, options)
    : null;
  const safeDownloadUrl = item.safe_download_url
    ? sanitizeExternalLegalUrl(item.safe_download_url, options)
    : sanitizeExternalLegalUrl(item.download_url, options);

  return {
    id: item.id,
    title: item.title,
    formCode: item.form_code,
    sourceType: item.source_type,
    domain: item.domain,
    effectivenessStatus: item.effectiveness_status,
    safeDocxUrl,
    safeDownloadUrl,
  };
}

export interface BilingualDisclaimerViewModel {
  en: string;
  vi: string;
}

export interface HsCodeCardViewModel {
  code: string;
  codeFormatted: string;
  chapter: string;
  level: HsCodeSummary["level"];
  descriptionVi: string;
  descriptionEn: string | null;
  mfnRateText: string | null;
  bestFtaRegime: HsCodeSummary["best_fta_regime"];
  bestFtaRateText: string | null;
  bestFtaCoForm: string | null;
  safeSourceUrl: string | null;
  disclaimer: BilingualDisclaimerViewModel;
}

export interface HsTariffCalculationViewModel {
  hsCode: string;
  codeFormatted: string;
  descriptionVi: string;
  regime: HsTariffCalculateResponse["regime"];
  coForm: string | null;
  asOf: string;
  cifValueVnd: number;
  importDutyVnd: number;
  sctVnd: number;
  vatVnd: number;
  totalTaxVnd: number;
  landedCostVnd: number;
  disclaimer: BilingualDisclaimerViewModel;
}

export interface ProcedureCardViewModel {
  id: string;
  procedureCode: string;
  slug: string;
  name: string;
  promulgatingAgencyName: string | null;
  isFullProcess: boolean;
  hasDriftAlert: boolean;
  legalBasisCount: number;
  safePortalUrl: string | null;
  hasVerifiedPortalUrl: boolean;
  disclaimer: BilingualDisclaimerViewModel;
}

/**
 * Maps an HS Code summary into a mobile card view-model with sanitized official URL and
 * explicit EN/VI non-professional-advice customs disclaimer.
 */
export function formatHsCodeCard(item: HsCodeSummary): HsCodeCardViewModel {
  return {
    code: item.code,
    codeFormatted: item.code_formatted,
    chapter: item.chapter,
    level: item.level,
    descriptionVi: item.description_vi,
    descriptionEn: item.description_en,
    mfnRateText:
      item.mfn_rate_text ??
      (typeof item.mfn_rate_pct === "number" ? `${item.mfn_rate_pct}%` : null),
    bestFtaRegime: item.best_fta_regime ?? null,
    bestFtaRateText:
      item.best_fta_rate_text ??
      (typeof item.best_fta_rate_pct === "number"
        ? `${item.best_fta_rate_pct}%`
        : null),
    bestFtaCoForm: item.best_fta_co_form ?? null,
    safeSourceUrl: sanitizeExternalLegalUrl(item.source_url),
    disclaimer: {
      en: HS_CUSTOMS_DISCLAIMER_EN,
      vi: HS_CUSTOMS_DISCLAIMER_VI,
    },
  };
}

/**
 * Maps an HS tariff calculation response into a mobile summary view-model with explicit
 * EN/VI non-professional-advice disclaimer.
 */
export function formatHsTariffCalculation(
  result: HsTariffCalculateResponse
): HsTariffCalculationViewModel {
  return {
    hsCode: result.hs_code,
    codeFormatted: result.code_formatted,
    descriptionVi: result.description_vi,
    regime: result.regime,
    coForm: result.co_form,
    asOf: result.as_of,
    cifValueVnd: result.cif_value_vnd,
    importDutyVnd: result.import_duty_vnd,
    sctVnd: result.sct_vnd,
    vatVnd: result.vat_vnd,
    totalTaxVnd: result.total_tax_vnd,
    landedCostVnd: result.landed_cost_vnd,
    disclaimer: {
      en: HS_CUSTOMS_DISCLAIMER_EN,
      vi: HS_CUSTOMS_DISCLAIMER_VI,
    },
  };
}

/**
 * Maps a TTHC Administrative Procedure summary into a mobile card view-model with strict
 * `https://dichvucong.gov.vn/` portal URL allowlist enforcement and EN/VI disclaimer.
 */
export function formatProcedureCard(
  item: ProcedureSummary
): ProcedureCardViewModel {
  const safePortalUrl = sanitizeDvcqgPortalUrl(item.source_url);
  return {
    id: item.id,
    procedureCode: item.procedure_code,
    slug: item.slug,
    name: item.name,
    promulgatingAgencyName: item.promulgating_agency_name,
    isFullProcess: item.is_full_process,
    hasDriftAlert: item.has_drift_alert,
    legalBasisCount: item.legal_basis_count,
    safePortalUrl,
    hasVerifiedPortalUrl: safePortalUrl !== null,
    disclaimer: {
      en: TTHC_PROCEDURE_DISCLAIMER_EN,
      vi: TTHC_PROCEDURE_DISCLAIMER_VI,
    },
  };
}
