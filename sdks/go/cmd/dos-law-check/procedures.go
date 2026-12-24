package main

import (
	"context"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	doslaw "github.com/DOS/Luat/sdks/go"
)

const (
	proceduresMockAsOf      = "2026-12-23"
	proceduresMockUpdatedAt = "2026-12-20T00:00:00.000Z"
	proceduresMockSHA256    = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

	proceduresMaxQueryRunes      = 200
	proceduresMaxAgencyCodeRunes = 64
	proceduresMaxCategoryRunes   = 200
	proceduresMinPage            = 1
	proceduresMaxPage            = 1000
	proceduresMinPageSize        = 1
	proceduresMaxPageSize        = 50

	procedureInvalidCodeReason = "Procedure code or slug must be 1..200 ASCII alphanumeric, '.', '_', or '-' characters (starting with an alphanumeric), rejecting '..' and slashes."
)

var (
	validProcedureLevels = map[doslaw.ProcedureLevel]struct{}{
		doslaw.ProcedureLevelMinistry: {},
		doslaw.ProcedureLevelProvince: {},
		doslaw.ProcedureLevelWard:     {},
	}

	procedureSlugNonAlnum = regexp.MustCompile(`[^a-z0-9]+`)
)

func proceduresHelp() string {
	return fmt.Sprintf(`%s procedures — Search & inspect Vietnam Administrative Procedures (TTHC) with Legal-Basis Drift Alerts (/v1/law/procedures)

Usage:
  %s procedures --validate-code <code_or_slug> [--json]
  %s procedures search [query] [--query TEXT | --q TEXT] [--level ministry|province|ward] [--agency-code CODE] [--category TEXT] [--full-process[=true|false]] [--page N] [--page-size 1..50] [--mock] [--base-url URL | --endpoint URL] [--api-key KEY] [--api-key-env VAR] [--timeout-ms N] [--json]
  %s procedures detail <code_or_slug> [--as-of YYYY-MM-DD] [--mock] [--base-url URL | --endpoint URL] [--api-key KEY] [--api-key-env VAR] [--timeout-ms N] [--json]

Offline Modes (zero network, no API key required):
  --validate-code <val>    Validate a procedure code (e.g. 2.002043) or slug offline (exit 0 valid, 1 invalid)
  --mock                   Return deterministic offline TTHC fixtures for search or detail

Levels:
  ministry, province, ward

Security:
  --base-url / --endpoint enforces https:// or loopback http://127.0.0.1 / http://localhost / http://[::1].
  API keys are never printed (prefer DOS_API_KEY / --api-key-env over --api-key).`,
		cliName, cliName, cliName, cliName)
}

func hasValidateCodeFlag(args []string) bool {
	for _, tok := range args {
		if tok == "--" {
			break
		}
		if tok == "--validate-code" || strings.HasPrefix(tok, "--validate-code=") {
			return true
		}
	}
	return false
}

func boolPtr(v bool) *bool { return &v }

func effStatusPtr(s doslaw.EffectivenessStatus) *doslaw.EffectivenessStatus { return &s }

func driftSeverityPtr(s doslaw.ProcedureDriftSeverity) *doslaw.ProcedureDriftSeverity { return &s }

type procedureValidateValidOutput struct {
	Valid      bool   `json:"valid"`
	Input      string `json:"input"`
	Normalized string `json:"normalized"`
}

type procedureValidateInvalidOutput struct {
	Valid      bool    `json:"valid"`
	Input      string  `json:"input"`
	Normalized *string `json:"normalized"`
	Reason     string  `json:"reason"`
}

func runProcedures(ctx context.Context, args []string, ioCtx cliIO) int {
	if len(args) == 0 || wantsHelpFlag(args) || args[0] == "help" {
		_, _ = fmt.Fprintln(ioCtx.stdout, proceduresHelp())
		return 0
	}

	if hasValidateCodeFlag(args) {
		return runProceduresValidateCode(args, ioCtx)
	}

	subcommand := args[0]
	if strings.HasPrefix(subcommand, "-") {
		rio := makeRawRedactingIO(ioCtx, args)
		rio.Err("Error: procedures requires a subcommand (search, detail) or --validate-code <code_or_slug>.")
		return 2
	}

	switch subcommand {
	case "search":
		return runProceduresSearch(ctx, args[1:], ioCtx)
	case "detail":
		return runProceduresDetail(ctx, args[1:], ioCtx)
	default:
		rio := makeRawRedactingIO(ioCtx, args)
		rio.Err(fmt.Sprintf("Error: unknown procedures subcommand %q. Expected search, detail, or --validate-code <code_or_slug>.", subcommand))
		return 2
	}
}

func runProceduresValidateCode(args []string, ioCtx cliIO) int {
	allowedVals := map[string]struct{}{
		"validate-code": {},
	}
	allowedBools := map[string]struct{}{
		"json": {},
	}

	p, err := parseCLIArgs(args, allowedVals, allowedBools)
	rio := makeRawRedactingIO(ioCtx, args)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return 2
	}
	if len(p.positional) > 0 {
		rio.Err(fmt.Sprintf("Error: --validate-code cannot be combined with subcommand %q.", p.positional[0]))
		return 2
	}

	rawCode := p.flags["validate-code"]
	asJSON := p.boolFlags["json"]

	if !doslaw.IsValidProcedureCodeOrSlug(rawCode) {
		if asJSON {
			if err := rio.OutJSON(procedureValidateInvalidOutput{
				Valid:      false,
				Input:      rawCode,
				Normalized: nil,
				Reason:     procedureInvalidCodeReason,
			}); err != nil {
				rio.Err("Error: encode procedures validate-code JSON: " + err.Error())
			}
		} else {
			rio.Err(fmt.Sprintf("Error: invalid procedure code or slug %q. %s", rawCode, procedureInvalidCodeReason))
		}
		return 1
	}

	normalized := strings.TrimSpace(rawCode)
	if asJSON {
		if err := rio.OutJSON(procedureValidateValidOutput{
			Valid:      true,
			Input:      rawCode,
			Normalized: normalized,
		}); err != nil {
			rio.Err("Error: encode procedures validate-code JSON: " + err.Error())
			return 1
		}
	} else {
		rio.Out(normalized)
	}
	return 0
}

func runProceduresSearch(ctx context.Context, args []string, ioCtx cliIO) int {
	allowedVals := map[string]struct{}{
		"query":       {},
		"q":           {},
		"level":       {},
		"agency-code": {},
		"category":    {},
		"page":        {},
		"page-size":   {},
		"limit":       {},
		"base-url":    {},
		"endpoint":    {},
		"api-key":     {},
		"api-key-env": {},
		"timeout-ms":  {},
	}
	allowedBools := map[string]struct{}{
		"json":         {},
		"mock":         {},
		"full-process": {},
	}

	p, err := parseCLIArgs(args, allowedVals, allowedBools)
	rio := makeRawRedactingIO(ioCtx, args)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return 2
	}
	if p.boolFlags["help"] {
		rio.Out(proceduresHelp())
		return 0
	}
	if len(p.positional) > 1 {
		rio.Err(fmt.Sprintf("Error: unexpected argument %q for procedures search.", p.positional[1]))
		return 2
	}

	hasPos := len(p.positional) == 1
	queryVal, hasQuery := p.flags["query"]
	qVal, hasQ := p.flags["q"]
	if hasQuery && hasQ {
		rio.Err("Error: specify either --query or --q, not both.")
		return 2
	}
	if hasPos && (hasQuery || hasQ) {
		rio.Err("Error: specify search query either positionally or via --query/--q, not both.")
		return 2
	}

	params := &doslaw.ProcedureSearchParams{}
	if hasPos || hasQuery || hasQ {
		rawQuery := ""
		if hasPos {
			rawQuery = p.positional[0]
		} else if hasQuery {
			rawQuery = queryVal
		} else {
			rawQuery = qVal
		}
		trimmed := strings.TrimSpace(rawQuery)
		n := utf8.RuneCountInString(trimmed)
		if n < 1 || n > proceduresMaxQueryRunes {
			rio.Err(fmt.Sprintf("Error: query must be between 1 and %d non-whitespace characters.", proceduresMaxQueryRunes))
			return 2
		}
		params.Q = trimmed
	}

	if rawLevel, ok := p.flags["level"]; ok {
		normalized := doslaw.ProcedureLevel(strings.ToLower(strings.TrimSpace(rawLevel)))
		if _, valid := validProcedureLevels[normalized]; !valid {
			rio.Err("Error: --level must be one of ministry, province, ward.")
			return 2
		}
		params.Level = normalized
	}

	if rawAgency, ok := p.flags["agency-code"]; ok {
		trimmed := strings.TrimSpace(rawAgency)
		n := utf8.RuneCountInString(trimmed)
		if n < 1 || n > proceduresMaxAgencyCodeRunes {
			rio.Err(fmt.Sprintf("Error: --agency-code must be between 1 and %d non-whitespace characters.", proceduresMaxAgencyCodeRunes))
			return 2
		}
		params.AgencyCode = trimmed
	}

	if rawCategory, ok := p.flags["category"]; ok {
		trimmed := strings.TrimSpace(rawCategory)
		n := utf8.RuneCountInString(trimmed)
		if n < 1 || n > proceduresMaxCategoryRunes {
			rio.Err(fmt.Sprintf("Error: --category must be between 1 and %d non-whitespace characters.", proceduresMaxCategoryRunes))
			return 2
		}
		params.Category = trimmed
	}

	if fpVal, ok := p.boolFlags["full-process"]; ok {
		params.FullProcess = boolPtr(fpVal)
	}

	if rawPage, ok := p.flags["page"]; ok {
		page, convErr := strconv.Atoi(strings.TrimSpace(rawPage))
		if convErr != nil || page < proceduresMinPage || page > proceduresMaxPage {
			rio.Err(fmt.Sprintf("Error: --page must be an integer between %d and %d.", proceduresMinPage, proceduresMaxPage))
			return 2
		}
		params.Page = page
	}

	rawPageSize, hasPageSize := p.flags["page-size"]
	rawLimit, hasLimit := p.flags["limit"]
	if hasPageSize && hasLimit {
		rio.Err("Error: specify either --page-size or --limit, not both.")
		return 2
	}
	if hasPageSize || hasLimit {
		raw := rawPageSize
		flagName := "--page-size"
		if hasLimit {
			raw = rawLimit
			flagName = "--limit"
		}
		size, convErr := strconv.Atoi(strings.TrimSpace(raw))
		if convErr != nil || size < proceduresMinPageSize || size > proceduresMaxPageSize {
			rio.Err(fmt.Sprintf("Error: %s must be an integer between %d and %d.", flagName, proceduresMinPageSize, proceduresMaxPageSize))
			return 2
		}
		params.PageSize = size
	}

	asJSON := p.boolFlags["json"]
	if p.boolFlags["mock"] {
		mockResult := buildMockProceduresSearchResponse(params)
		if asJSON {
			if err := rio.OutJSON(mockResult); err != nil {
				rio.Err("Error: encode procedures search JSON: " + err.Error())
				return 1
			}
		} else {
			rio.Out(formatProceduresSearchSummary(mockResult))
		}
		return 0
	}

	client, code := resolveHSRESTClient(p, ioCtx, rio)
	if code != 0 {
		return code
	}

	result, err := client.SearchProcedures(ctx, params)
	if err != nil {
		rio.Err(formatAPIError("procedures search", err))
		return 1
	}

	if asJSON {
		if err := rio.OutJSON(result); err != nil {
			rio.Err("Error: encode procedures search JSON: " + err.Error())
			return 1
		}
	} else {
		rio.Out(formatProceduresSearchSummary(result))
	}
	return 0
}

func runProceduresDetail(ctx context.Context, args []string, ioCtx cliIO) int {
	allowedVals := map[string]struct{}{
		"as-of":       {},
		"as-of-date":  {},
		"base-url":    {},
		"endpoint":    {},
		"api-key":     {},
		"api-key-env": {},
		"timeout-ms":  {},
	}
	allowedBools := map[string]struct{}{
		"json": {},
		"mock": {},
	}

	p, err := parseCLIArgs(args, allowedVals, allowedBools)
	rio := makeRawRedactingIO(ioCtx, args)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return 2
	}
	if p.boolFlags["help"] {
		rio.Out(proceduresHelp())
		return 0
	}
	if len(p.positional) < 1 {
		rio.Err("Error: procedures detail requires a <code_or_slug> argument.")
		return 2
	}
	if len(p.positional) > 1 {
		rio.Err(fmt.Sprintf("Error: unexpected argument %q for procedures detail.", p.positional[1]))
		return 2
	}

	rawCode := p.positional[0]
	if !doslaw.IsValidProcedureCodeOrSlug(rawCode) {
		rio.Err(fmt.Sprintf("Error: invalid procedure code or slug %q. %s", rawCode, procedureInvalidCodeReason))
		return 2
	}
	codeOrSlug := strings.TrimSpace(rawCode)

	asOfVal, hasAsOf := p.flags["as-of"]
	asOfDateVal, hasAsOfDate := p.flags["as-of-date"]
	if hasAsOf && hasAsOfDate {
		rio.Err("Error: specify either --as-of or --as-of-date, not both.")
		return 2
	}
	asOfDate := ""
	if hasAsOf || hasAsOfDate {
		raw := asOfVal
		if hasAsOfDate {
			raw = asOfDateVal
		}
		parsedDate, dErr := parseISODate(raw)
		if dErr != nil {
			rio.Err("Error: --as-of must be a valid YYYY-MM-DD date.")
			return 2
		}
		asOfDate = parsedDate
	}

	asJSON := p.boolFlags["json"]
	if p.boolFlags["mock"] {
		mockDetail := buildMockProcedureDetailResponse(codeOrSlug, asOfDate)
		if asJSON {
			if err := rio.OutJSON(mockDetail); err != nil {
				rio.Err("Error: encode procedures detail JSON: " + err.Error())
				return 1
			}
		} else {
			rio.Out(formatProcedureDetailSummary(mockDetail))
		}
		return 0
	}

	client, code := resolveHSRESTClient(p, ioCtx, rio)
	if code != 0 {
		return code
	}

	var opts *doslaw.GetProcedureOptions
	if asOfDate != "" {
		opts = &doslaw.GetProcedureOptions{AsOfDate: asOfDate}
	}

	detail, err := client.GetProcedure(ctx, codeOrSlug, opts)
	if err != nil {
		rio.Err(formatAPIError("procedures detail", err))
		return 1
	}

	if asJSON {
		if err := rio.OutJSON(detail); err != nil {
			rio.Err("Error: encode procedures detail JSON: " + err.Error())
			return 1
		}
	} else {
		rio.Out(formatProcedureDetailSummary(detail))
	}
	return 0
}

func mockProceduresCatalog() []doslaw.ProcedureDetail {
	return []doslaw.ProcedureDetail{
		{
			ProcedureSummary: doslaw.ProcedureSummary{
				ID:                     "019d2bfc-e1a1-723a-9dd8-0513fa05b150",
				DvcqgID:                "019d2bfc-e1a1-723a-9dd8-0513fa05b150",
				ProcedureCode:          "2.002043",
				Slug:                   "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
				Name:                   "Đăng ký thành lập công ty cổ phần",
				FormalityType:          "STANDARD",
				State:                  "UPDATED",
				DecisionNumber:         strPtr("2370/BTC-QĐ"),
				DecisionDate:           strPtr("2026-08-24"),
				PublicationDate:        strPtr("2026-08-27"),
				PromulgatingAgencyCode: strPtr("G12"),
				PromulgatingAgencyName: strPtr("Bộ Tài chính"),
				ExecutingAgencies:      strPtr("Sở Tài chính các tỉnh, thành phố"),
				IsMinistry:             false,
				IsProvince:             true,
				IsWard:                 false,
				IsOtherAgency:          false,
				IsFullProcess:          true,
				IsNonTerritorial:       false,
				IsOfflineOnly:          false,
				Categories:             []string{"Thành lập và hoạt động của doanh nghiệp"},
				SourceURL:              "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
				SourceUpdatedAt:        strPtr(proceduresMockUpdatedAt),
				LegalBasisCount:        2,
				LinkedLegalBasisCount:  2,
				HasDriftAlert:          true,
			},
			ExecutingAgenciesDetails: []doslaw.ProcedureNamedRef{
				{Code: strPtr("G12.SO"), Name: "Cơ quan đăng ký kinh doanh cấp tỉnh (Sở Tài chính)"},
			},
			CategoriesDetails: []doslaw.ProcedureNamedRef{
				{Code: strPtr("DN-01"), Name: "Thành lập và hoạt động của doanh nghiệp"},
			},
			SubjectTypes: []doslaw.ProcedureNamedRef{
				{Code: strPtr("DT1"), Name: "Công dân Việt Nam"},
				{Code: strPtr("DT2"), Name: "Tổ chức, cá nhân trong nước và nước ngoài"},
			},
			Results: []doslaw.ProcedureNamedRef{
				{Name: "Giấy chứng nhận đăng ký doanh nghiệp"},
			},
			ExecutionMethods: []doslaw.ProcedureExecutionMethod{
				{
					SubmissionMethod:   "ONLINE",
					ProcessingTime:     floatPtr(3),
					ProcessingTimeUnit: strPtr("WORKING_DAY"),
					Description:        strPtr("Nộp hồ sơ qua Cổng Dịch vụ công quốc gia."),
					Fees: []doslaw.ProcedureFee{
						{
							Type:         strPtr("FEE"),
							Value:        floatPtr(0),
							CurrencyName: strPtr("VNĐ"),
							Description:  strPtr("Miễn lệ phí đăng ký doanh nghiệp qua mạng điện tử."),
						},
					},
				},
			},
			ExecutionSteps: []doslaw.ProcedureExecutionStep{
				{
					StepOrder:   1,
					Name:        strPtr("Chuẩn bị và nộp hồ sơ đăng ký thành lập"),
					Description: "Chuẩn bị hồ sơ và nộp trực tuyến hoặc trực tiếp.",
				},
				{
					StepOrder:   2,
					Name:        strPtr("Tiếp nhận và trả kết quả"),
					Description: "Trong 03 ngày làm việc cấp Giấy chứng nhận đăng ký doanh nghiệp.",
				},
			},
			ExecutionCases: []doslaw.ProcedureExecutionCase{
				{
					Name: "Hồ sơ đăng ký thành lập mới",
					ProfileComponents: []doslaw.ProcedureProfileComponent{
						{
							ProfileComponentID: strPtr("019fa6ef-0001-7000-8000-000000000001"),
							Code:               strPtr("000.00.00.G12-001"),
							Name:               "Giấy đề nghị đăng ký doanh nghiệp theo mẫu quy định.",
							OriginalQty:        intPtr(1),
							CopyQty:            intPtr(0),
							Required:           true,
							Attachments: []doslaw.ProcedureProfileAttachmentRef{
								{
									ID:       "019fa6f1-b43a-701e-8301-216a97fa1935",
									FileName: "Mau-giay-de-nghi-DKDN.docx",
								},
							},
						},
					},
				},
			},
			RequirementsAndConditions: strPtr("Tên doanh nghiệp không trùng hoặc gây nhầm lẫn; ngành nghề không bị cấm."),
			LegalBases: []doslaw.ProcedureLegalBasis{
				{
					ID:                  "019fa6f0-0001-7000-8000-000000000001",
					RawCode:             "59/2020/QH14",
					DocNumber:           "59/2020/QH14",
					Title:               "Luật Doanh nghiệp",
					Ordinal:             1,
					DocURI:              strPtr("vn/luat/2020/59-2020-qh14"),
					LinkedDocTitle:      strPtr("Luật Doanh nghiệp 2020"),
					EffectivenessStatus: effStatusPtr(doslaw.EffectivenessStatusAmended),
					IsPartiallyRepealed: false,
					DriftAlert:          true,
					DriftSeverity:       driftSeverityPtr(doslaw.ProcedureDriftSeverityAmended),
					DriftMessage:        strPtr("Văn bản căn cứ pháp lý đã được sửa đổi, bổ sung."),
				},
				{
					ID:                  "019fa6f0-0001-7000-8000-000000000002",
					RawCode:             "01/2021/NĐ-CP",
					DocNumber:           "01/2021/NĐ-CP",
					Title:               "Nghị định về đăng ký doanh nghiệp",
					Ordinal:             2,
					DocURI:              strPtr("vn/nd/2021/01-2021-nd-cp"),
					LinkedDocTitle:      strPtr("Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp"),
					EffectivenessStatus: effStatusPtr(doslaw.EffectivenessStatusExpired),
					IsPartiallyRepealed: false,
					DriftAlert:          true,
					DriftSeverity:       driftSeverityPtr(doslaw.ProcedureDriftSeverityExpired),
					DriftMessage:        strPtr("Văn bản căn cứ pháp lý đã hết hiệu lực, được thay thế bởi Nghị định 168/2025/NĐ-CP từ ngày 2025-07-01."),
				},
			},
			Attachments: []doslaw.ProcedureAttachment{
				{
					ID:            "019fa6f1-b43a-701e-8301-216a97fa1935",
					DvcqgFileID:   "file-2002043-01",
					FileName:      "Mau-giay-de-nghi-DKDN.docx",
					ComponentName: strPtr("Giấy đề nghị đăng ký doanh nghiệp theo mẫu quy định."),
					CaseName:      strPtr("Hồ sơ đăng ký thành lập mới"),
					StorageURI:    nil,
					MimeType:      strPtr("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
					ByteSize:      intPtr(48120),
					Ordinal:       1,
				},
			},
			AsOfDate:      proceduresMockAsOf,
			ContentSHA256: proceduresMockSHA256,
		},
		{
			ProcedureSummary: doslaw.ProcedureSummary{
				ID:                     "019d2bfc-e1a1-723a-9dd8-0513fa05b151",
				DvcqgID:                "019d2bfc-e1a1-723a-9dd8-0513fa05b151",
				ProcedureCode:          "1.004602",
				Slug:                   "1-004602-cap-giay-phep-kinh-doanh-lu-hanh-quoc-te",
				Name:                   "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
				FormalityType:          "STANDARD",
				State:                  "PUBLISHED",
				DecisionNumber:         strPtr("1200/QĐ-BVHTTDL"),
				DecisionDate:           strPtr("2025-05-12"),
				PublicationDate:        strPtr("2025-05-15"),
				PromulgatingAgencyCode: strPtr("G16"),
				PromulgatingAgencyName: strPtr("Bộ Văn hóa, Thể thao và Du lịch"),
				ExecutingAgencies:      strPtr("Cục Du lịch Quốc gia Việt Nam"),
				IsMinistry:             true,
				IsProvince:             false,
				IsWard:                 false,
				IsOtherAgency:          false,
				IsFullProcess:          true,
				IsNonTerritorial:       false,
				IsOfflineOnly:          false,
				Categories:             []string{"Du lịch"},
				SourceURL:              "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
				SourceUpdatedAt:        strPtr(proceduresMockUpdatedAt),
				LegalBasisCount:        1,
				LinkedLegalBasisCount:  1,
				HasDriftAlert:          false,
			},
			ExecutingAgenciesDetails: []doslaw.ProcedureNamedRef{
				{Code: strPtr("G16.CDL"), Name: "Cục Du lịch Quốc gia Việt Nam"},
			},
			CategoriesDetails: []doslaw.ProcedureNamedRef{
				{Code: strPtr("DL-01"), Name: "Du lịch"},
			},
			SubjectTypes: []doslaw.ProcedureNamedRef{
				{Code: strPtr("DT2"), Name: "Doanh nghiệp"},
			},
			Results: []doslaw.ProcedureNamedRef{
				{Name: "Giấy phép kinh doanh dịch vụ lữ hành quốc tế"},
			},
			ExecutionMethods: []doslaw.ProcedureExecutionMethod{
				{
					SubmissionMethod:   "ONLINE",
					ProcessingTime:     floatPtr(10),
					ProcessingTimeUnit: strPtr("WORKING_DAY"),
					Description:        strPtr("Nộp trực tuyến qua Cổng Dịch vụ công quốc gia."),
					Fees: []doslaw.ProcedureFee{
						{
							Type:         strPtr("FEE"),
							Value:        floatPtr(3000000),
							CurrencyName: strPtr("VNĐ"),
							Description:  strPtr("Phí thẩm định cấp Giấy phép kinh doanh lữ hành quốc tế."),
						},
					},
				},
			},
			ExecutionSteps: []doslaw.ProcedureExecutionStep{
				{
					StepOrder:   1,
					Name:        strPtr("Nộp hồ sơ đề nghị cấp phép"),
					Description: "Doanh nghiệp nộp hồ sơ đến Cục Du lịch Quốc gia Việt Nam.",
				},
			},
			ExecutionCases:            []doslaw.ProcedureExecutionCase{},
			RequirementsAndConditions: strPtr("Ký quỹ kinh doanh dịch vụ lữ hành quốc tế tại ngân hàng theo quy định."),
			LegalBases: []doslaw.ProcedureLegalBasis{
				{
					ID:                  "019fa6f0-0002-7000-8000-000000000001",
					RawCode:             "09/2017/QH14",
					DocNumber:           "09/2017/QH14",
					Title:               "Luật Du lịch",
					Ordinal:             1,
					DocURI:              strPtr("vn/luat/2017/09-2017-qh14"),
					LinkedDocTitle:      strPtr("Luật Du lịch 2017"),
					EffectivenessStatus: effStatusPtr(doslaw.EffectivenessStatusEffective),
					IsPartiallyRepealed: false,
					DriftAlert:          false,
					DriftSeverity:       nil,
					DriftMessage:        nil,
				},
			},
			Attachments:   []doslaw.ProcedureAttachment{},
			AsOfDate:      proceduresMockAsOf,
			ContentSHA256: proceduresMockSHA256,
		},
		{
			ProcedureSummary: doslaw.ProcedureSummary{
				ID:                     "019d2bfc-e1a1-723a-9dd8-0513fa05b152",
				DvcqgID:                "019d2bfc-e1a1-723a-9dd8-0513fa05b152",
				ProcedureCode:          "1.001193",
				Slug:                   "1-001193-dang-ky-khai-sinh",
				Name:                   "Đăng ký khai sinh",
				FormalityType:          "STANDARD",
				State:                  "PUBLISHED",
				DecisionNumber:         strPtr("1872/QĐ-BTP"),
				DecisionDate:           strPtr("2024-09-04"),
				PublicationDate:        strPtr("2024-09-05"),
				PromulgatingAgencyCode: strPtr("G18"),
				PromulgatingAgencyName: strPtr("Bộ Tư pháp"),
				ExecutingAgencies:      strPtr("Ủy ban nhân dân cấp xã"),
				IsMinistry:             false,
				IsProvince:             false,
				IsWard:                 true,
				IsOtherAgency:          false,
				IsFullProcess:          false,
				IsNonTerritorial:       false,
				IsOfflineOnly:          false,
				Categories:             []string{"Hộ tịch"},
				SourceURL:              "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
				SourceUpdatedAt:        strPtr(proceduresMockUpdatedAt),
				LegalBasisCount:        1,
				LinkedLegalBasisCount:  1,
				HasDriftAlert:          false,
			},
			ExecutingAgenciesDetails: []doslaw.ProcedureNamedRef{
				{Code: strPtr("G18.XA"), Name: "Ủy ban nhân dân cấp xã"},
			},
			CategoriesDetails: []doslaw.ProcedureNamedRef{
				{Code: strPtr("HT-01"), Name: "Hộ tịch"},
			},
			SubjectTypes: []doslaw.ProcedureNamedRef{
				{Code: strPtr("DT1"), Name: "Công dân Việt Nam"},
			},
			Results: []doslaw.ProcedureNamedRef{
				{Name: "Giấy khai sinh"},
			},
			ExecutionMethods: []doslaw.ProcedureExecutionMethod{
				{
					SubmissionMethod:   "DIRECT",
					ProcessingTime:     floatPtr(1),
					ProcessingTimeUnit: strPtr("WORKING_DAY"),
					Description:        strPtr("Nộp trực tiếp tại UBND cấp xã hoặc trực tuyến."),
					Fees: []doslaw.ProcedureFee{
						{
							Type:         strPtr("FEE"),
							Value:        floatPtr(0),
							CurrencyName: strPtr("VNĐ"),
							Description:  strPtr("Miễn lệ phí đăng ký khai sinh đúng hạn."),
						},
					},
				},
			},
			ExecutionSteps: []doslaw.ProcedureExecutionStep{
				{
					StepOrder:   1,
					Name:        strPtr("Nộp tờ khai đăng ký khai sinh"),
					Description: "Người đi đăng ký nộp tờ khai và giấy chứng sinh.",
				},
			},
			ExecutionCases:            []doslaw.ProcedureExecutionCase{},
			RequirementsAndConditions: nil,
			LegalBases: []doslaw.ProcedureLegalBasis{
				{
					ID:                  "019fa6f0-0003-7000-8000-000000000001",
					RawCode:             "60/2014/QH13",
					DocNumber:           "60/2014/QH13",
					Title:               "Luật Hộ tịch",
					Ordinal:             1,
					DocURI:              strPtr("vn/luat/2014/60-2014-qh13"),
					LinkedDocTitle:      strPtr("Luật Hộ tịch 2014"),
					EffectivenessStatus: effStatusPtr(doslaw.EffectivenessStatusEffective),
					IsPartiallyRepealed: false,
					DriftAlert:          false,
					DriftSeverity:       nil,
					DriftMessage:        nil,
				},
			},
			Attachments:   []doslaw.ProcedureAttachment{},
			AsOfDate:      proceduresMockAsOf,
			ContentSHA256: proceduresMockSHA256,
		},
	}
}

func buildMockProceduresSearchResponse(params *doslaw.ProcedureSearchParams) *doslaw.ProcedureSearchResponse {
	if params == nil {
		params = &doslaw.ProcedureSearchParams{}
	}
	qLower := strings.ToLower(params.Q)
	agencyUpper := strings.ToUpper(params.AgencyCode)
	categoryLower := strings.ToLower(params.Category)

	catalog := mockProceduresCatalog()
	var filtered []doslaw.ProcedureSummary
	for _, item := range catalog {
		if params.Level == doslaw.ProcedureLevelMinistry && !item.IsMinistry {
			continue
		}
		if params.Level == doslaw.ProcedureLevelProvince && !item.IsProvince {
			continue
		}
		if params.Level == doslaw.ProcedureLevelWard && !item.IsWard {
			continue
		}
		if agencyUpper != "" {
			code := ""
			if item.PromulgatingAgencyCode != nil {
				code = *item.PromulgatingAgencyCode
			}
			if strings.ToUpper(code) != agencyUpper {
				continue
			}
		}
		if categoryLower != "" {
			matched := false
			for _, c := range item.Categories {
				if strings.Contains(strings.ToLower(c), categoryLower) {
					matched = true
					break
				}
			}
			if !matched {
				continue
			}
		}
		if params.FullProcess != nil && item.IsFullProcess != *params.FullProcess {
			continue
		}
		if qLower != "" {
			agencyName := ""
			if item.PromulgatingAgencyName != nil {
				agencyName = *item.PromulgatingAgencyName
			}
			parts := append([]string{item.ProcedureCode, item.Slug, item.Name, agencyName}, item.Categories...)
			hay := strings.ToLower(strings.Join(parts, " "))
			if !strings.Contains(hay, qLower) {
				continue
			}
		}
		filtered = append(filtered, item.ProcedureSummary)
	}

	page := params.Page
	if page <= 0 {
		page = 1
	}
	pageSize := params.PageSize
	if pageSize <= 0 {
		pageSize = 20
	}

	totalItems := len(filtered)
	totalPages := 0
	if totalItems > 0 {
		totalPages = (totalItems + pageSize - 1) / pageSize
	}

	start := (page - 1) * pageSize
	items := []doslaw.ProcedureSummary{}
	if start < totalItems {
		end := start + pageSize
		if end > totalItems {
			end = totalItems
		}
		items = filtered[start:end]
	}

	filters := doslaw.ProcedureSearchFilters{
		FullProcess: params.FullProcess,
	}
	if params.Q != "" {
		filters.Q = strPtr(params.Q)
	}
	if params.Level != "" {
		lvl := params.Level
		filters.Level = &lvl
	}
	if params.AgencyCode != "" {
		filters.AgencyCode = strPtr(params.AgencyCode)
	}
	if params.Category != "" {
		filters.Category = strPtr(params.Category)
	}

	return &doslaw.ProcedureSearchResponse{
		Items: items,
		Pagination: doslaw.ProcedurePagination{
			Page:       page,
			PageSize:   pageSize,
			TotalItems: totalItems,
			TotalPages: totalPages,
		},
		Filters: filters,
	}
}

func buildMockProcedureDetailResponse(codeOrSlug, asOfDate string) *doslaw.ProcedureDetail {
	target := strings.ToLower(codeOrSlug)
	effectiveAsOf := asOfDate
	if effectiveAsOf == "" {
		effectiveAsOf = proceduresMockAsOf
	}
	catalog := mockProceduresCatalog()
	for i := range catalog {
		if strings.ToLower(catalog[i].ProcedureCode) == target || strings.ToLower(catalog[i].Slug) == target {
			detail := catalog[i]
			detail.AsOfDate = effectiveAsOf
			return &detail
		}
	}
	fallback := catalog[0]
	fallback.ProcedureCode = codeOrSlug
	fallback.Slug = strings.Trim(procedureSlugNonAlnum.ReplaceAllString(target, "-"), "-")
	fallback.Name = fmt.Sprintf("Thủ tục hành chính %s (mock fixture)", codeOrSlug)
	fallback.SourceURL = "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=" + url.QueryEscape(codeOrSlug)
	fallback.AsOfDate = effectiveAsOf
	return &fallback
}

func formatProceduresSearchSummary(output *doslaw.ProcedureSearchResponse) string {
	totalPages := output.Pagination.TotalPages
	if totalPages < 1 {
		totalPages = 1
	}
	lines := []string{
		fmt.Sprintf("Vietnam Administrative Procedures (TTHC) — %d matching item(s) (page %d/%d, page_size %d)",
			output.Pagination.TotalItems, output.Pagination.Page, totalPages, output.Pagination.PageSize),
	}
	if len(output.Items) == 0 {
		lines = append(lines, "", "No matching administrative procedures found.")
		return strings.Join(lines, "\n")
	}
	lines = append(lines, "", "Items:")
	for idx, item := range output.Items {
		var levels []string
		if item.IsMinistry {
			levels = append(levels, "ministry")
		}
		if item.IsProvince {
			levels = append(levels, "province")
		}
		if item.IsWard {
			levels = append(levels, "ward")
		}
		levelLabel := "other"
		if len(levels) > 0 {
			levelLabel = strings.Join(levels, "/")
		}
		driftTag := ""
		if item.HasDriftAlert {
			driftTag = " [DRIFT ALERT]"
		}
		agency := "n/a"
		if item.PromulgatingAgencyName != nil && *item.PromulgatingAgencyName != "" {
			agency = *item.PromulgatingAgencyName
		}
		fullProcess := "no"
		if item.IsFullProcess {
			fullProcess = "yes"
		}
		lines = append(lines, fmt.Sprintf("  %d. %s — %s%s", idx+1, item.ProcedureCode, item.Name, driftTag))
		lines = append(lines, fmt.Sprintf("     Agency: %s | Level: %s | Full-process: %s | Legal bases: %d/%d",
			agency, levelLabel, fullProcess, item.LinkedLegalBasisCount, item.LegalBasisCount))
	}
	return strings.Join(lines, "\n")
}

func formatProcedureDetailSummary(detail *doslaw.ProcedureDetail) string {
	agency := "n/a"
	if detail.PromulgatingAgencyName != nil && *detail.PromulgatingAgencyName != "" {
		agency = *detail.PromulgatingAgencyName
	}
	if detail.PromulgatingAgencyCode != nil && *detail.PromulgatingAgencyCode != "" {
		agency += fmt.Sprintf(" (%s)", *detail.PromulgatingAgencyCode)
	}
	fullProcess := "no"
	if detail.IsFullProcess {
		fullProcess = "yes"
	}
	driftAlert := "no"
	if detail.HasDriftAlert {
		driftAlert = "YES"
	}
	lines := []string{
		fmt.Sprintf("Procedure: %s — %s", detail.ProcedureCode, detail.Name),
		fmt.Sprintf("Slug: %s", detail.Slug),
		fmt.Sprintf("Agency: %s", agency),
		fmt.Sprintf("As of: %s", detail.AsOfDate),
		fmt.Sprintf("Full-process online: %s | Drift alert: %s", fullProcess, driftAlert),
		fmt.Sprintf("Source URL: %s", detail.SourceURL),
	}
	if len(detail.LegalBases) > 0 {
		lines = append(lines, "", "Legal Bases:")
		for _, basis := range detail.LegalBases {
			drift := ""
			if basis.DriftAlert {
				sev := "alert"
				if basis.DriftSeverity != nil && *basis.DriftSeverity != "" {
					sev = string(*basis.DriftSeverity)
				}
				drift = fmt.Sprintf(" [DRIFT: %s]", sev)
			}
			uri := ""
			if basis.DocURI != nil && *basis.DocURI != "" {
				uri = fmt.Sprintf(" (%s)", *basis.DocURI)
			}
			lines = append(lines, fmt.Sprintf("  - %s: %s%s%s", basis.DocNumber, basis.Title, uri, drift))
		}
	}
	if len(detail.ExecutionSteps) > 0 {
		lines = append(lines, "", "Execution Steps:")
		for _, step := range detail.ExecutionSteps {
			title := ""
			if step.Name != nil && *step.Name != "" {
				title = *step.Name + ": "
			}
			lines = append(lines, fmt.Sprintf("  %d. %s%s", step.StepOrder, title, step.Description))
		}
	}
	return strings.Join(lines, "\n")
}
