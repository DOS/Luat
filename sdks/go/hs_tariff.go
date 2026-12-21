package doslaw

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	maxHsQueryRunes       = 200
	minHsPage             = 1
	maxHsPage             = 200
	minHsLimit            = 1
	maxHsLimit            = 50
	maxHsCifValue         = 1e15
	maxHsExchangeRateVND  = 1e9
	maxHsVATRatePct       = 100.0
	maxHsSCTRatePct       = 500.0
	maxHsSourceURLBytes   = 2048
)

// HSTariffRegime identifies a Vietnam customs tariff or tax regime supported by /hs-codes.
type HSTariffRegime string

const (
	HSTariffRegimeMFN     HSTariffRegime = "MFN"
	HSTariffRegimeNORMAL  HSTariffRegime = "NORMAL"
	HSTariffRegimeEXPORT  HSTariffRegime = "EXPORT"
	HSTariffRegimeVAT     HSTariffRegime = "VAT"
	HSTariffRegimeSCT     HSTariffRegime = "SCT"
	HSTariffRegimeATIGA   HSTariffRegime = "ATIGA"
	HSTariffRegimeACFTA   HSTariffRegime = "ACFTA"
	HSTariffRegimeAJCEP   HSTariffRegime = "AJCEP"
	HSTariffRegimeVJEPA   HSTariffRegime = "VJEPA"
	HSTariffRegimeAKFTA   HSTariffRegime = "AKFTA"
	HSTariffRegimeAANZFTA HSTariffRegime = "AANZFTA"
	HSTariffRegimeAIFTA   HSTariffRegime = "AIFTA"
	HSTariffRegimeVKFTA   HSTariffRegime = "VKFTA"
	HSTariffRegimeVCFTA   HSTariffRegime = "VCFTA"
	HSTariffRegimeVNEAEU  HSTariffRegime = "VN_EAEU"
	HSTariffRegimeCPTPP   HSTariffRegime = "CPTPP"
	HSTariffRegimeEVFTA   HSTariffRegime = "EVFTA"
	HSTariffRegimeUKVFTA  HSTariffRegime = "UKVFTA"
	HSTariffRegimeRCEP    HSTariffRegime = "RCEP"
	HSTariffRegimeAHKFTA  HSTariffRegime = "AHKFTA"
	HSTariffRegimeVIFTA   HSTariffRegime = "VIFTA"
)

// HSTariffRegimes lists all 21 canonical Vietnam HS tariff regimes in schema order.
var HSTariffRegimes = []HSTariffRegime{
	HSTariffRegimeMFN,
	HSTariffRegimeNORMAL,
	HSTariffRegimeEXPORT,
	HSTariffRegimeVAT,
	HSTariffRegimeSCT,
	HSTariffRegimeATIGA,
	HSTariffRegimeACFTA,
	HSTariffRegimeAJCEP,
	HSTariffRegimeVJEPA,
	HSTariffRegimeAKFTA,
	HSTariffRegimeAANZFTA,
	HSTariffRegimeAIFTA,
	HSTariffRegimeVKFTA,
	HSTariffRegimeVCFTA,
	HSTariffRegimeVNEAEU,
	HSTariffRegimeCPTPP,
	HSTariffRegimeEVFTA,
	HSTariffRegimeUKVFTA,
	HSTariffRegimeRCEP,
	HSTariffRegimeAHKFTA,
	HSTariffRegimeVIFTA,
}

// HSFTARegimes lists all 16 canonical preferential FTA tariff regimes in schema order.
var HSFTARegimes = []HSTariffRegime{
	HSTariffRegimeATIGA,
	HSTariffRegimeACFTA,
	HSTariffRegimeAJCEP,
	HSTariffRegimeVJEPA,
	HSTariffRegimeAKFTA,
	HSTariffRegimeAANZFTA,
	HSTariffRegimeAIFTA,
	HSTariffRegimeVKFTA,
	HSTariffRegimeVCFTA,
	HSTariffRegimeVNEAEU,
	HSTariffRegimeCPTPP,
	HSTariffRegimeEVFTA,
	HSTariffRegimeUKVFTA,
	HSTariffRegimeRCEP,
	HSTariffRegimeAHKFTA,
	HSTariffRegimeVIFTA,
}

// HSCodeLevels lists all 4 canonical Vietnam HS nomenclature hierarchy digit levels.
var HSCodeLevels = []int{2, 4, 6, 8}

// HSTariffCurrency identifies the CIF valuation currency for POST /hs-codes/calculate.
type HSTariffCurrency string

const (
	HSTariffCurrencyVND HSTariffCurrency = "VND"
	HSTariffCurrencyUSD HSTariffCurrency = "USD"
)

// HSTariffCurrencies lists all 2 canonical HS tariff calculation currencies.
var HSTariffCurrencies = []HSTariffCurrency{
	HSTariffCurrencyVND,
	HSTariffCurrencyUSD,
}

// HSMCPToolNames lists the 2 canonical HS Code & FTA Tariff MCP tool names.
var HSMCPToolNames = []string{
	"search_hs_codes",
	"get_hs_tariff",
}

var (
	hsCodeCanonicalPattern = regexp.MustCompile(`^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$`)
	hsChapterPattern       = regexp.MustCompile(`^[0-9]{2}$`)

	hsTariffRegimeSet = func() map[HSTariffRegime]struct{} {
		m := make(map[HSTariffRegime]struct{}, len(HSTariffRegimes))
		for _, r := range HSTariffRegimes {
			m[r] = struct{}{}
		}
		return m
	}()

	hsFTARegimeSet = func() map[HSTariffRegime]struct{} {
		m := make(map[HSTariffRegime]struct{}, len(HSFTARegimes))
		for _, r := range HSFTARegimes {
			m[r] = struct{}{}
		}
		return m
	}()

	hsCodeLevelSet = map[int]struct{}{
		2: {},
		4: {},
		6: {},
		8: {},
	}

	hsTariffCurrencySet = map[HSTariffCurrency]struct{}{
		HSTariffCurrencyVND: {},
		HSTariffCurrencyUSD: {},
	}
)

// NormalizeHsCodeInput trims and normalizes a raw Vietnam HS code input (e.g. "8471.30.20"
// or " 8471 30 20 ") into a canonical 2, 4, 6, or 8 ASCII-digit code.
// Rejects empty strings, control characters, path traversal (".."), non-ASCII characters
// (including Unicode digits), letters, slashes, or invalid digit lengths.
func NormalizeHsCodeInput(raw string) (string, error) {
	if raw == "" {
		return "", errors.New("doslaw: HS code must not be empty")
	}
	if strings.Contains(raw, "..") {
		return "", fmt.Errorf("doslaw: invalid HS code %q (path traversal not allowed)", raw)
	}
	var b strings.Builder
	b.Grow(8)
	for i := 0; i < len(raw); i++ {
		c := raw[i]
		if c >= '0' && c <= '9' {
			b.WriteByte(c)
			continue
		}
		if c == '.' || c == ' ' || c == '\t' {
			continue
		}
		return "", fmt.Errorf("doslaw: invalid HS code %q (only ASCII digits, dots, and spaces allowed)", raw)
	}
	normalized := b.String()
	if !hsCodeCanonicalPattern.MatchString(normalized) {
		return "", fmt.Errorf("doslaw: invalid HS code %q (must normalize to 2, 4, 6, or 8 ASCII digits)", raw)
	}
	return normalized, nil
}

// IsHsFtaRegime reports whether regime is one of the 16 preferential FTA tariff regimes.
func IsHsFtaRegime(regime HSTariffRegime) bool {
	_, ok := hsFTARegimeSet[regime]
	return ok
}

// IsValidHsCode reports whether code is a canonical 2, 4, 6, or 8 ASCII-digit HS code.
func IsValidHsCode(code string) bool {
	return hsCodeCanonicalPattern.MatchString(code)
}

// IsValidHsChapter reports whether chapter is a canonical 2 ASCII-digit HS chapter ("01".."99").
func IsValidHsChapter(chapter string) bool {
	return hsChapterPattern.MatchString(chapter)
}

// IsSafeHsSourceURL reports whether raw is a strict https:// URL with a valid host,
// max 2048 bytes, no ASCII control characters or whitespace, and no embedded credentials/userinfo.
func IsSafeHsSourceURL(raw string) bool {
	if raw == "" || len(raw) > maxHsSourceURLBytes {
		return false
	}
	for i := 0; i < len(raw); i++ {
		if raw[i] < 0x20 || raw[i] == 0x7f {
			return false
		}
	}
	trimmed := strings.Trim(raw, " ")
	if trimmed == "" || len(trimmed) > maxHsSourceURLBytes {
		return false
	}
	for _, r := range trimmed {
		if unicode.IsSpace(r) {
			return false
		}
	}

	u, err := url.Parse(trimmed)
	if err != nil || u == nil {
		return false
	}
	if !strings.EqualFold(u.Scheme, "https") {
		return false
	}
	if u.User != nil {
		return false
	}

	schemeIdx := strings.Index(trimmed, "://")
	if schemeIdx < 0 {
		return false
	}
	authority := trimmed[schemeIdx+3:]
	if sepIdx := strings.IndexAny(authority, "/?#"); sepIdx >= 0 {
		authority = authority[:sepIdx]
	}
	if authority == "" || strings.Contains(authority, "@") || strings.HasSuffix(authority, ":") {
		return false
	}

	if u.Hostname() == "" {
		return false
	}
	if port := u.Port(); port != "" {
		p, pErr := strconv.Atoi(port)
		if pErr != nil || p < 1 || p > 65535 {
			return false
		}
	}
	return true
}

// HsCodeBreadcrumbItem represents a single ancestor node in an HS code hierarchy breadcrumb.
type HsCodeBreadcrumbItem struct {
	Code          string  `json:"code"`
	CodeFormatted string  `json:"code_formatted"`
	Level         int     `json:"level"`
	DescriptionVI string  `json:"description_vi"`
	DescriptionEN *string `json:"description_en"`
}

// HsTariffRate represents an effective point-in-time tariff or tax rate for an HS code and regime.
type HsTariffRate struct {
	ID              string         `json:"id"`
	HsCode          string         `json:"hs_code"`
	Regime          HSTariffRegime `json:"regime"`
	RatePct         *float64       `json:"rate_pct"`
	RateText        string         `json:"rate_text"`
	InQuotaRatePct  *float64       `json:"in_quota_rate_pct"`
	OutQuotaRatePct *float64       `json:"out_quota_rate_pct"`
	COForm          *string        `json:"co_form"`
	SourceDocURI    *string        `json:"source_doc_uri"`
	SourceURL       *string        `json:"source_url"`
	Notes           *string        `json:"notes"`
	EffectiveYear   *int           `json:"effective_year"`
	IsOverlay       bool           `json:"is_overlay,omitempty"`
	ValidRange      []*string      `json:"valid_range"`
	UpdatedAt       string         `json:"updated_at"`
}

// HsCodeSummary represents a Vietnam HS nomenclature entry with MFN and best FTA highlights.
type HsCodeSummary struct {
	Code            string          `json:"code"`
	CodeFormatted   string          `json:"code_formatted"`
	ParentCode      *string         `json:"parent_code"`
	Level           int             `json:"level"`
	Chapter         string          `json:"chapter"`
	DescriptionVI   string          `json:"description_vi"`
	DescriptionEN   *string         `json:"description_en"`
	UnitVI          *string         `json:"unit_vi"`
	UnitEN          *string         `json:"unit_en"`
	MFNRatePct      *float64        `json:"mfn_rate_pct,omitempty"`
	MFNRateText     *string         `json:"mfn_rate_text,omitempty"`
	BestFTARegime   *HSTariffRegime `json:"best_fta_regime,omitempty"`
	BestFTARatePct  *float64        `json:"best_fta_rate_pct,omitempty"`
	BestFTARateText *string         `json:"best_fta_rate_text,omitempty"`
	BestFTACOForm   *string         `json:"best_fta_co_form,omitempty"`
	SourceDocURI    *string         `json:"source_doc_uri"`
	SourceURL       *string         `json:"source_url"`
	ValidRange      []*string       `json:"valid_range"`
	UpdatedAt       string          `json:"updated_at"`
}

// HsCodeDetail represents the full HS code hierarchy breadcrumb, child subheadings,
// and point-in-time MFN/FTA/VAT/SCT tariff rates returned by GET /hs-codes/{code}.
type HsCodeDetail struct {
	HsCodeSummary
	AsOf                 string                 `json:"as_of,omitempty"`
	Breadcrumb           []HsCodeBreadcrumbItem `json:"breadcrumb"`
	Children             []HsCodeSummary        `json:"children"`
	Rates                []HsTariffRate         `json:"rates"`
	BestPreferentialRate *HsTariffRate          `json:"best_preferential_rate,omitempty"`
}

// HsCodeSearchParams specifies query parameters for GET /hs-codes.
type HsCodeSearchParams struct {
	Q       string         `json:"q,omitempty"`
	Chapter string         `json:"chapter,omitempty"`
	Level   int            `json:"level,omitempty"`
	Regime  HSTariffRegime `json:"regime,omitempty"`
	AsOf    string         `json:"as_of,omitempty"`
	Page    int            `json:"page,omitempty"`
	Limit   int            `json:"limit,omitempty"`
}

// HsCodeSearchResponse is the paginated response returned by GET /hs-codes.
type HsCodeSearchResponse struct {
	Items []HsCodeSummary `json:"items"`
	Total int             `json:"total"`
	Page  int             `json:"page"`
	Limit int             `json:"limit"`
	AsOf  *string         `json:"as_of"`
}

// HsCodeDetailOptions specifies optional query parameters for GET /hs-codes/{code}.
type HsCodeDetailOptions struct {
	Regime HSTariffRegime `json:"regime,omitempty"`
	AsOf   string         `json:"as_of,omitempty"`
}

// HsTariffCalculateRequest specifies inputs for POST /hs-codes/calculate.
type HsTariffCalculateRequest struct {
	HsCode          string           `json:"hs_code"`
	CifValue        float64          `json:"cif_value"`
	Currency        HSTariffCurrency `json:"currency,omitempty"`
	ExchangeRateVND *float64         `json:"exchange_rate_vnd,omitempty"`
	Regime          HSTariffRegime   `json:"regime,omitempty"`
	VATRatePct      *float64         `json:"vat_rate_pct,omitempty"`
	SCTRatePct      *float64         `json:"sct_rate_pct,omitempty"`
	AsOf            string           `json:"as_of,omitempty"`
}

// HsTariffCalculateResponse is the deterministic import duty, SCT, VAT, and landed cost
// estimate returned by POST /hs-codes/calculate.
type HsTariffCalculateResponse struct {
	HsCode             string           `json:"hs_code"`
	CodeFormatted      string           `json:"code_formatted"`
	DescriptionVI      string           `json:"description_vi"`
	Regime             HSTariffRegime   `json:"regime"`
	COForm             *string          `json:"co_form"`
	AsOf               string           `json:"as_of"`
	CifValue           float64          `json:"cif_value"`
	Currency           HSTariffCurrency `json:"currency"`
	ExchangeRateVND    *float64         `json:"exchange_rate_vnd"`
	CifValueVND        float64          `json:"cif_value_vnd"`
	ImportDutyRatePct  *float64         `json:"import_duty_rate_pct"`
	ImportDutyRateText string           `json:"import_duty_rate_text"`
	ImportDutyVND      float64          `json:"import_duty_vnd"`
	SCTRatePct         *float64         `json:"sct_rate_pct"`
	SCTVND             float64          `json:"sct_vnd"`
	VATRatePct         *float64         `json:"vat_rate_pct"`
	VATRateText        string           `json:"vat_rate_text"`
	VATVND             float64          `json:"vat_vnd"`
	TotalTaxVND        float64          `json:"total_tax_vnd"`
	LandedCostVND      float64          `json:"landed_cost_vnd"`
	SourceDocURI       *string          `json:"source_doc_uri"`
	Notes              *string          `json:"notes"`
}

// SearchHsCodesMCPInput specifies arguments for the `search_hs_codes` MCP tool.
type SearchHsCodesMCPInput struct {
	Q       string         `json:"q,omitempty"`
	Chapter string         `json:"chapter,omitempty"`
	Level   int            `json:"level,omitempty"`
	Regime  HSTariffRegime `json:"regime,omitempty"`
	AsOf    string         `json:"as_of,omitempty"`
	Page    int            `json:"page,omitempty"`
	Limit   int            `json:"limit,omitempty"`
}

// GetHsTariffMCPInput specifies arguments for the `get_hs_tariff` MCP tool.
type GetHsTariffMCPInput struct {
	Code            string           `json:"code"`
	Regime          HSTariffRegime   `json:"regime,omitempty"`
	AsOf            string           `json:"as_of,omitempty"`
	CifValue        *float64         `json:"cif_value,omitempty"`
	Currency        HSTariffCurrency `json:"currency,omitempty"`
	ExchangeRateVND *float64         `json:"exchange_rate_vnd,omitempty"`
	VATRatePct      *float64         `json:"vat_rate_pct,omitempty"`
	SCTRatePct      *float64         `json:"sct_rate_pct,omitempty"`
}

func validateHsTariffRegime(raw HSTariffRegime, fieldName string) (HSTariffRegime, error) {
	clean := HSTariffRegime(strings.TrimSpace(string(raw)))
	if _, ok := hsTariffRegimeSet[clean]; !ok {
		return "", fmt.Errorf("doslaw: invalid %s %q (must be one of the 21 canonical HS tariff regimes)", fieldName, raw)
	}
	return clean, nil
}

func validateHsTariffCurrency(raw HSTariffCurrency, fieldName string) (HSTariffCurrency, error) {
	clean := HSTariffCurrency(strings.TrimSpace(string(raw)))
	if _, ok := hsTariffCurrencySet[clean]; !ok {
		return "", fmt.Errorf("doslaw: invalid %s %q (must be VND or USD)", fieldName, raw)
	}
	return clean, nil
}

func isFinite(v float64) bool {
	return !math.IsNaN(v) && !math.IsInf(v, 0)
}

func buildHsCodeSearchPayload(params *HsCodeSearchParams) (*HsCodeSearchParams, error) {
	if params == nil {
		return &HsCodeSearchParams{}, nil
	}

	out := &HsCodeSearchParams{}

	if params.Q != "" {
		cleanQ := strings.TrimSpace(params.Q)
		if cleanQ == "" {
			return nil, errors.New("doslaw: HsCodeSearchParams.Q must not be whitespace-only")
		}
		if utf8.RuneCountInString(cleanQ) > maxHsQueryRunes {
			return nil, fmt.Errorf("doslaw: HsCodeSearchParams.Q exceeds maximum length of %d characters", maxHsQueryRunes)
		}
		out.Q = cleanQ
	}

	if params.Chapter != "" {
		cleanChapter := strings.TrimSpace(params.Chapter)
		if !IsValidHsChapter(cleanChapter) {
			return nil, fmt.Errorf("doslaw: HsCodeSearchParams.Chapter must be a 2-digit ASCII chapter (^[0-9]{2}$), got %q", params.Chapter)
		}
		out.Chapter = cleanChapter
	}

	if params.Level != 0 {
		if _, ok := hsCodeLevelSet[params.Level]; !ok {
			return nil, fmt.Errorf("doslaw: HsCodeSearchParams.Level must be 2, 4, 6, or 8, got %d", params.Level)
		}
		out.Level = params.Level
	}

	if params.Regime != "" {
		cleanRegime, err := validateHsTariffRegime(params.Regime, "HsCodeSearchParams.Regime")
		if err != nil {
			return nil, err
		}
		out.Regime = cleanRegime
	}

	if params.AsOf != "" {
		cleanAsOf, err := validateISODate(params.AsOf, "HsCodeSearchParams.AsOf")
		if err != nil {
			return nil, err
		}
		out.AsOf = cleanAsOf
	}

	if params.Page != 0 {
		if params.Page < minHsPage || params.Page > maxHsPage {
			return nil, fmt.Errorf("doslaw: HsCodeSearchParams.Page must be between %d and %d, got %d", minHsPage, maxHsPage, params.Page)
		}
		out.Page = params.Page
	}

	if params.Limit != 0 {
		if params.Limit < minHsLimit || params.Limit > maxHsLimit {
			return nil, fmt.Errorf("doslaw: HsCodeSearchParams.Limit must be between %d and %d, got %d", minHsLimit, maxHsLimit, params.Limit)
		}
		out.Limit = params.Limit
	}

	return out, nil
}

func buildHsCodeSearchQuery(params *HsCodeSearchParams) (url.Values, error) {
	clean, err := buildHsCodeSearchPayload(params)
	if err != nil {
		return nil, err
	}

	q := make(url.Values)
	if clean.Q != "" {
		q.Set("q", clean.Q)
	}
	if clean.Chapter != "" {
		q.Set("chapter", clean.Chapter)
	}
	if clean.Level != 0 {
		q.Set("level", strconv.Itoa(clean.Level))
	}
	if clean.Regime != "" {
		q.Set("regime", string(clean.Regime))
	}
	if clean.AsOf != "" {
		q.Set("as_of", clean.AsOf)
	}
	if clean.Page != 0 {
		q.Set("page", strconv.Itoa(clean.Page))
	}
	if clean.Limit != 0 {
		q.Set("limit", strconv.Itoa(clean.Limit))
	}
	return q, nil
}

func buildHsTariffCalculatePayload(req *HsTariffCalculateRequest) (*HsTariffCalculateRequest, error) {
	if req == nil {
		return nil, errors.New("doslaw: CalculateHsTariff requires a non-nil request")
	}

	cleanCode, err := NormalizeHsCodeInput(req.HsCode)
	if err != nil {
		return nil, err
	}

	if !isFinite(req.CifValue) || req.CifValue <= 0 || req.CifValue > maxHsCifValue {
		return nil, fmt.Errorf("doslaw: HsTariffCalculateRequest.CifValue must be a finite number > 0 and <= 1e15, got %v", req.CifValue)
	}

	currency := HSTariffCurrencyVND
	if req.Currency != "" {
		currency, err = validateHsTariffCurrency(req.Currency, "HsTariffCalculateRequest.Currency")
		if err != nil {
			return nil, err
		}
	}

	var cleanExchangeRate *float64
	if req.ExchangeRateVND != nil {
		v := *req.ExchangeRateVND
		if !isFinite(v) || v <= 0 || v > maxHsExchangeRateVND {
			return nil, fmt.Errorf("doslaw: HsTariffCalculateRequest.ExchangeRateVND must be a finite number > 0 and <= 1e9, got %v", v)
		}
		cleanExchangeRate = &v
	}
	if currency == HSTariffCurrencyUSD && cleanExchangeRate == nil {
		return nil, errors.New("doslaw: HsTariffCalculateRequest.ExchangeRateVND is required when Currency is USD")
	}

	regime := HSTariffRegimeMFN
	if req.Regime != "" {
		regime, err = validateHsTariffRegime(req.Regime, "HsTariffCalculateRequest.Regime")
		if err != nil {
			return nil, err
		}
	}

	var cleanVAT *float64
	if req.VATRatePct != nil {
		v := *req.VATRatePct
		if !isFinite(v) || v < 0 || v > maxHsVATRatePct {
			return nil, fmt.Errorf("doslaw: HsTariffCalculateRequest.VATRatePct must be a finite number between 0 and 100, got %v", v)
		}
		cleanVAT = &v
	}

	var cleanSCT *float64
	if req.SCTRatePct != nil {
		v := *req.SCTRatePct
		if !isFinite(v) || v < 0 || v > maxHsSCTRatePct {
			return nil, fmt.Errorf("doslaw: HsTariffCalculateRequest.SCTRatePct must be a finite number between 0 and 500, got %v", v)
		}
		cleanSCT = &v
	}

	cleanAsOf := ""
	if req.AsOf != "" {
		cleanAsOf, err = validateISODate(req.AsOf, "HsTariffCalculateRequest.AsOf")
		if err != nil {
			return nil, err
		}
	}

	return &HsTariffCalculateRequest{
		HsCode:          cleanCode,
		CifValue:        req.CifValue,
		Currency:        currency,
		ExchangeRateVND: cleanExchangeRate,
		Regime:          regime,
		VATRatePct:      cleanVAT,
		SCTRatePct:      cleanSCT,
		AsOf:            cleanAsOf,
	}, nil
}

func buildGetHsTariffMCPPayload(input *GetHsTariffMCPInput) (*GetHsTariffMCPInput, error) {
	if input == nil {
		return nil, errors.New("doslaw: MCP GetHsTariff requires a non-nil input")
	}

	cleanCode, err := NormalizeHsCodeInput(input.Code)
	if err != nil {
		return nil, err
	}

	out := &GetHsTariffMCPInput{
		Code: cleanCode,
	}

	if input.Regime != "" {
		cleanRegime, rErr := validateHsTariffRegime(input.Regime, "GetHsTariffMCPInput.Regime")
		if rErr != nil {
			return nil, rErr
		}
		out.Regime = cleanRegime
	}

	if input.AsOf != "" {
		cleanAsOf, dErr := validateISODate(input.AsOf, "GetHsTariffMCPInput.AsOf")
		if dErr != nil {
			return nil, dErr
		}
		out.AsOf = cleanAsOf
	}

	if input.CifValue != nil {
		v := *input.CifValue
		if !isFinite(v) || v <= 0 || v > maxHsCifValue {
			return nil, fmt.Errorf("doslaw: GetHsTariffMCPInput.CifValue must be a finite number > 0 and <= 1e15, got %v", v)
		}
		out.CifValue = &v
	}

	if input.Currency != "" {
		cleanCurrency, cErr := validateHsTariffCurrency(input.Currency, "GetHsTariffMCPInput.Currency")
		if cErr != nil {
			return nil, cErr
		}
		out.Currency = cleanCurrency
	}

	if input.ExchangeRateVND != nil {
		v := *input.ExchangeRateVND
		if !isFinite(v) || v <= 0 || v > maxHsExchangeRateVND {
			return nil, fmt.Errorf("doslaw: GetHsTariffMCPInput.ExchangeRateVND must be a finite number > 0 and <= 1e9, got %v", v)
		}
		out.ExchangeRateVND = &v
	}

	if out.Currency == HSTariffCurrencyUSD && out.ExchangeRateVND == nil {
		return nil, errors.New("doslaw: GetHsTariffMCPInput.ExchangeRateVND is required when Currency is USD")
	}

	if input.VATRatePct != nil {
		v := *input.VATRatePct
		if !isFinite(v) || v < 0 || v > maxHsVATRatePct {
			return nil, fmt.Errorf("doslaw: GetHsTariffMCPInput.VATRatePct must be a finite number between 0 and 100, got %v", v)
		}
		out.VATRatePct = &v
	}

	if input.SCTRatePct != nil {
		v := *input.SCTRatePct
		if !isFinite(v) || v < 0 || v > maxHsSCTRatePct {
			return nil, fmt.Errorf("doslaw: GetHsTariffMCPInput.SCTRatePct must be a finite number between 0 and 500, got %v", v)
		}
		out.SCTRatePct = &v
	}

	return out, nil
}

// SearchHsCodes calls GET /hs-codes to search Vietnam HS nomenclature codes (2/4/6/8-digit)
// with MFN and best preferential FTA tariff summaries.
func (c *Client) SearchHsCodes(ctx context.Context, params *HsCodeSearchParams) (*HsCodeSearchResponse, error) {
	q, err := buildHsCodeSearchQuery(params)
	if err != nil {
		return nil, err
	}
	var out HsCodeSearchResponse
	if err := c.doRequest(ctx, http.MethodGet, "/hs-codes", q, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetHsCodeDetail calls GET /hs-codes/{code} to fetch full HS code hierarchy breadcrumb,
// child subheadings, and point-in-time MFN/FTA/VAT/SCT tariff rates.
func (c *Client) GetHsCodeDetail(ctx context.Context, code string, opts *HsCodeDetailOptions) (*HsCodeDetail, error) {
	cleanCode, err := NormalizeHsCodeInput(code)
	if err != nil {
		return nil, err
	}
	q := make(url.Values)
	if opts != nil {
		if opts.Regime != "" {
			cleanRegime, rErr := validateHsTariffRegime(opts.Regime, "HsCodeDetailOptions.Regime")
			if rErr != nil {
				return nil, rErr
			}
			q.Set("regime", string(cleanRegime))
		}
		if opts.AsOf != "" {
			cleanAsOf, dErr := validateISODate(opts.AsOf, "HsCodeDetailOptions.AsOf")
			if dErr != nil {
				return nil, dErr
			}
			q.Set("as_of", cleanAsOf)
		}
	}
	var out HsCodeDetail
	if err := c.doRequest(ctx, http.MethodGet, "/hs-codes/"+cleanCode, q, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// CalculateHsTariff calls POST /hs-codes/calculate to run the deterministic Vietnam import duty,
// SCT, VAT, and landed cost estimator with statutory Decree provenance.
func (c *Client) CalculateHsTariff(ctx context.Context, req *HsTariffCalculateRequest) (*HsTariffCalculateResponse, error) {
	payload, err := buildHsTariffCalculatePayload(req)
	if err != nil {
		return nil, err
	}
	var out HsTariffCalculateResponse
	if err := c.doRequest(ctx, http.MethodPost, "/hs-codes/calculate", nil, payload, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}
