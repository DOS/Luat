package main

import (
	"context"
	"fmt"
	"math"
	"strconv"
	"strings"
	"unicode/utf8"

	doslaw "github.com/DOS/Luat/sdks/go"
)

const (
	hsMockAsOf      = "2026-12-21"
	hsMockUpdatedAt = "2026-12-20T00:00:00.000Z"

	hsMaxQueryRunes      = 200
	hsMinPage            = 1
	hsMaxPage            = 200
	hsMinLimit           = 1
	hsMaxLimit           = 50
	hsMaxCifValue        = 1e15
	hsMaxExchangeRateVND = 1e9
	hsMaxVATRatePct      = 100.0
	hsMaxSCTRatePct      = 500.0

	hsInvalidCodeReason = "HS code must contain 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators; no Unicode digits, letters, or '..')."
)

var (
	validHSRegimes = func() map[doslaw.HSTariffRegime]struct{} {
		m := make(map[doslaw.HSTariffRegime]struct{}, len(doslaw.HSTariffRegimes))
		for _, r := range doslaw.HSTariffRegimes {
			m[r] = struct{}{}
		}
		return m
	}()

	validHSLevels = map[int]struct{}{
		2: {},
		4: {},
		6: {},
		8: {},
	}

	validHSCurrencies = map[doslaw.HSTariffCurrency]struct{}{
		doslaw.HSTariffCurrencyVND: {},
		doslaw.HSTariffCurrencyUSD: {},
	}

	hsRegimeListText = func() string {
		parts := make([]string, len(doslaw.HSTariffRegimes))
		for i, r := range doslaw.HSTariffRegimes {
			parts[i] = string(r)
		}
		return strings.Join(parts, ", ")
	}()
)

func hsHelp() string {
	return fmt.Sprintf(`%s hs — Search/inspect Vietnam HS codes & tariff rates, calculate landed tax, and normalize HS codes offline (/v1/law/hs-codes)

Usage:
  %s hs --normalize <raw_code> [--json]
  %s hs search [query] [--query TEXT] [--chapter 00-99] [--level 2|4|6|8] [--regime MFN|EVFTA|...] [--as-of YYYY-MM-DD] [--page N] [--limit N] [--mock] [--base-url URL | --endpoint URL] [--api-key KEY] [--api-key-env VAR] [--timeout-ms N] [--json]
  %s hs detail <code> [--regime MFN|EVFTA|...] [--as-of YYYY-MM-DD] [--mock] [--base-url URL | --endpoint URL] [--api-key KEY] [--api-key-env VAR] [--timeout-ms N] [--json]
  %s hs calc <code> --cif <amount> [--currency VND|USD] [--exchange-rate VND] [--regime MFN|EVFTA|...] [--vat PCT] [--sct PCT] [--as-of YYYY-MM-DD] [--mock] [--base-url URL | --endpoint URL] [--api-key KEY] [--api-key-env VAR] [--timeout-ms N] [--json]

Offline Modes (zero network, no API key required):
  --normalize <raw_code>   Validate & normalize a raw HS code to canonical 2/4/6/8 ASCII digits (exit 0 valid, 1 invalid)
  --mock                   Return deterministic offline fixtures for search, detail, or calc

Regimes:
  %s

Security:
  --base-url / --endpoint enforces https:// or loopback http://127.0.0.1 / http://localhost / http://[::1].
  API keys are never printed (prefer DOS_API_KEY / --api-key-env over --api-key).`,
		cliName, cliName, cliName, cliName, cliName, hsRegimeListText)
}

func formatHSCodeDigits(code string) string {
	switch len(code) {
	case 2:
		return code
	case 4:
		return code[:2] + "." + code[2:4]
	case 6:
		return code[:4] + "." + code[4:6]
	case 8:
		return code[:4] + "." + code[4:6] + "." + code[6:8]
	default:
		return code
	}
}

func normalizeHSCodeCLI(raw string) (string, error) {
	if strings.ContainsRune(raw, '\t') {
		return "", fmt.Errorf("invalid HS code %q (tabs not allowed)", raw)
	}
	return doslaw.NormalizeHsCodeInput(raw)
}

func strPtr(s string) *string    { return &s }
func floatPtr(v float64) *float64 { return &v }
func intPtr(v int) *int          { return &v }
func regimePtr(r doslaw.HSTariffRegime) *doslaw.HSTariffRegime {
	return &r
}

func parseFiniteFloat(raw string) (float64, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return 0, false
	}
	v, err := strconv.ParseFloat(trimmed, 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		return 0, false
	}
	return v, true
}

func formatNum(v float64) string {
	if v == math.Trunc(v) && math.Abs(v) < 1e15 {
		return strconv.FormatInt(int64(v), 10)
	}
	return strconv.FormatFloat(v, 'f', -1, 64)
}

func makeRawRedactingIO(ioCtx cliIO, args []string) *redactingIO {
	var secrets []string
	if ioCtx.env != nil {
		secrets = append(secrets, ioCtx.env(defaultAPIKeyEnv))
	}
	for i := 0; i < len(args); i++ {
		tok := args[i]
		if tok == "--api-key" && i+1 < len(args) {
			secrets = append(secrets, args[i+1])
		} else if strings.HasPrefix(tok, "--api-key=") {
			secrets = append(secrets, tok[len("--api-key="):])
		} else if tok == "--api-key-env" && i+1 < len(args) && ioCtx.env != nil {
			if name := strings.TrimSpace(args[i+1]); name != "" {
				secrets = append(secrets, ioCtx.env(name))
			}
		} else if strings.HasPrefix(tok, "--api-key-env=") && ioCtx.env != nil {
			if name := strings.TrimSpace(tok[len("--api-key-env="):]); name != "" {
				secrets = append(secrets, ioCtx.env(name))
			}
		}
	}
	return &redactingIO{
		stdout: ioCtx.stdout,
		stderr: ioCtx.stderr,
		redact: newRedactor(secrets...),
	}
}

func wantsHelpFlag(args []string) bool {
	for _, tok := range args {
		if tok == "--" {
			break
		}
		if tok == "-h" || tok == "--help" {
			return true
		}
	}
	return false
}

func hasNormalizeFlag(args []string) bool {
	for _, tok := range args {
		if tok == "--" {
			break
		}
		if tok == "--normalize" || strings.HasPrefix(tok, "--normalize=") {
			return true
		}
	}
	return false
}

func resolveHSRESTClient(p *parsedArgs, ioCtx cliIO, rio *redactingIO) (*doslaw.Client, int) {
	baseVal, hasBase := p.flags["base-url"]
	endpointVal, hasEndpoint := p.flags["endpoint"]
	if hasBase && hasEndpoint && strings.TrimSpace(baseVal) != strings.TrimSpace(endpointVal) {
		rio.Err("Error: conflicting --base-url and --endpoint values supplied; pass only one.")
		return nil, 2
	}

	rawBaseURL := doslaw.DefaultBaseURL
	flagName := "--base-url"
	if hasBase {
		rawBaseURL = baseVal
	} else if hasEndpoint {
		rawBaseURL = endpointVal
		flagName = "--endpoint"
	}

	baseURL, err := validateEndpointURL(rawBaseURL, flagName)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return nil, 2
	}

	timeout, err := parseTimeout(p)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return nil, 2
	}

	apiKey, _, envVar, err := resolveAPIKey(p, ioCtx.env)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return nil, 2
	}
	if apiKey == "" {
		rio.Err(fmt.Sprintf("Error: API key is required. Set %s or pass --api-key <key> (or pass --mock for offline fixtures).", envVar))
		return nil, 1
	}

	client, err := doslaw.NewClient(
		apiKey,
		doslaw.WithBaseURL(baseURL),
		doslaw.WithTimeout(timeout),
		doslaw.WithMaxRetries(0),
	)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return nil, 2
	}
	return client, 0
}

type hsNormalizeValidOutput struct {
	Valid         bool   `json:"valid"`
	Input         string `json:"input"`
	Code          string `json:"code"`
	CodeFormatted string `json:"code_formatted"`
	Level         int    `json:"level"`
	Chapter       string `json:"chapter"`
}

type hsNormalizeInvalidOutput struct {
	Valid  bool    `json:"valid"`
	Input  string  `json:"input"`
	Code   *string `json:"code"`
	Reason string  `json:"reason"`
}

func runHS(ctx context.Context, args []string, ioCtx cliIO) int {
	if len(args) == 0 || wantsHelpFlag(args) || args[0] == "help" {
		_, _ = fmt.Fprintln(ioCtx.stdout, hsHelp())
		return 0
	}

	if hasNormalizeFlag(args) {
		return runHSNormalize(args, ioCtx)
	}

	subcommand := args[0]
	if strings.HasPrefix(subcommand, "-") {
		rio := makeRawRedactingIO(ioCtx, args)
		rio.Err("Error: hs requires a subcommand (search, detail, calc) or --normalize <raw_code>.")
		return 2
	}

	switch subcommand {
	case "search":
		return runHSSearch(ctx, args[1:], ioCtx)
	case "detail":
		return runHSDetail(ctx, args[1:], ioCtx)
	case "calc":
		return runHSCalc(ctx, args[1:], ioCtx)
	default:
		rio := makeRawRedactingIO(ioCtx, args)
		rio.Err(fmt.Sprintf("Error: unknown hs subcommand %q. Expected search, detail, calc, or --normalize <raw_code>.", subcommand))
		return 2
	}
}

func runHSNormalize(args []string, ioCtx cliIO) int {
	allowedVals := map[string]struct{}{
		"normalize": {},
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
		rio.Err(fmt.Sprintf("Error: --normalize cannot be combined with subcommand %q.", p.positional[0]))
		return 2
	}

	rawCode := p.flags["normalize"]
	asJson := p.boolFlags["json"]

	normalized, normErr := normalizeHSCodeCLI(rawCode)
	if normErr != nil {
		if asJson {
			if err := rio.OutJSON(hsNormalizeInvalidOutput{
				Valid:  false,
				Input:  rawCode,
				Code:   nil,
				Reason: hsInvalidCodeReason,
			}); err != nil {
				rio.Err("Error: encode hs normalize JSON: " + err.Error())
			}
		} else {
			rio.Err(fmt.Sprintf("Error: invalid HS code %q. %s", rawCode, hsInvalidCodeReason))
		}
		return 1
	}

	if asJson {
		if err := rio.OutJSON(hsNormalizeValidOutput{
			Valid:         true,
			Input:         rawCode,
			Code:          normalized,
			CodeFormatted: formatHSCodeDigits(normalized),
			Level:         len(normalized),
			Chapter:       normalized[:2],
		}); err != nil {
			rio.Err("Error: encode hs normalize JSON: " + err.Error())
			return 1
		}
	} else {
		rio.Out(normalized)
	}
	return 0
}

func runHSSearch(ctx context.Context, args []string, ioCtx cliIO) int {
	allowedVals := map[string]struct{}{
		"query":       {},
		"chapter":     {},
		"level":       {},
		"regime":      {},
		"as-of":       {},
		"page":        {},
		"limit":       {},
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
		rio.Out(hsHelp())
		return 0
	}
	if len(p.positional) > 1 {
		rio.Err(fmt.Sprintf("Error: unexpected argument %q for hs search.", p.positional[1]))
		return 2
	}

	var rawQuery string
	hasPos := len(p.positional) == 1
	flagQuery, hasFlagQuery := p.flags["query"]
	if hasPos && hasFlagQuery {
		rio.Err("Error: specify search query either positionally or with --query, not both.")
		return 2
	}
	if hasPos {
		rawQuery = p.positional[0]
	} else if hasFlagQuery {
		rawQuery = flagQuery
	}

	params := &doslaw.HsCodeSearchParams{}
	if hasPos || hasFlagQuery {
		trimmed := strings.TrimSpace(rawQuery)
		n := utf8.RuneCountInString(trimmed)
		if n < 1 || n > hsMaxQueryRunes {
			rio.Err(fmt.Sprintf("Error: search query must be between 1 and %d non-whitespace characters.", hsMaxQueryRunes))
			return 2
		}
		params.Q = trimmed
	}

	if rawChapter, ok := p.flags["chapter"]; ok {
		trimmed := strings.TrimSpace(rawChapter)
		if !doslaw.IsValidHsChapter(trimmed) {
			rio.Err("Error: --chapter must be a 2-digit ASCII HS chapter (00..99).")
			return 2
		}
		params.Chapter = trimmed
	}

	if rawLevel, ok := p.flags["level"]; ok {
		lvl, lErr := parseIntInRange(rawLevel, 2, 8)
		if lErr != nil {
			rio.Err("Error: --level must be one of 2, 4, 6, 8.")
			return 2
		}
		if _, valid := validHSLevels[lvl]; !valid {
			rio.Err("Error: --level must be one of 2, 4, 6, 8.")
			return 2
		}
		params.Level = lvl
	}

	if rawRegime, ok := p.flags["regime"]; ok {
		r := doslaw.HSTariffRegime(rawRegime)
		if _, valid := validHSRegimes[r]; !valid {
			rio.Err(fmt.Sprintf("Error: invalid --regime %q. Expected one of: %s.", rawRegime, hsRegimeListText))
			return 2
		}
		params.Regime = r
	}

	if rawAsOf, ok := p.flags["as-of"]; ok {
		parsedDate, dErr := parseISODate(rawAsOf)
		if dErr != nil {
			rio.Err("Error: --as-of must be a valid ISO date (YYYY-MM-DD).")
			return 2
		}
		params.AsOf = parsedDate
	}

	if rawPage, ok := p.flags["page"]; ok {
		page, pErr := parseIntInRange(rawPage, hsMinPage, hsMaxPage)
		if pErr != nil {
			rio.Err(fmt.Sprintf("Error: --page must be an integer between %d and %d.", hsMinPage, hsMaxPage))
			return 2
		}
		params.Page = page
	}

	if rawLimit, ok := p.flags["limit"]; ok {
		limit, lErr := parseIntInRange(rawLimit, hsMinLimit, hsMaxLimit)
		if lErr != nil {
			rio.Err(fmt.Sprintf("Error: --limit must be an integer between %d and %d.", hsMinLimit, hsMaxLimit))
			return 2
		}
		params.Limit = limit
	}

	asJson := p.boolFlags["json"]
	if p.boolFlags["mock"] {
		resp := buildMockHSSearchResponse(params)
		if asJson {
			if err := rio.OutJSON(resp); err != nil {
				rio.Err("Error: encode hs search JSON: " + err.Error())
				return 1
			}
		} else {
			rio.Out(formatHSSearchSummary(resp))
		}
		return 0
	}

	client, code := resolveHSRESTClient(p, ioCtx, rio)
	if code != 0 {
		return code
	}

	resp, err := client.SearchHsCodes(ctx, params)
	if err != nil {
		rio.Err(formatAPIError("hs search", err))
		return 1
	}

	if asJson {
		if err := rio.OutJSON(resp); err != nil {
			rio.Err("Error: encode hs search JSON: " + err.Error())
			return 1
		}
	} else {
		rio.Out(formatHSSearchSummary(resp))
	}
	return 0
}

func runHSDetail(ctx context.Context, args []string, ioCtx cliIO) int {
	allowedVals := map[string]struct{}{
		"regime":      {},
		"as-of":       {},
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
		rio.Out(hsHelp())
		return 0
	}
	if len(p.positional) == 0 {
		rio.Err("Error: hs detail requires a <code> argument (e.g., 8471.30.20).")
		return 2
	}
	if len(p.positional) > 1 {
		rio.Err(fmt.Sprintf("Error: unexpected argument %q for hs detail.", p.positional[1]))
		return 2
	}

	rawCode := p.positional[0]
	normalizedCode, normErr := normalizeHSCodeCLI(rawCode)
	if normErr != nil {
		rio.Err(fmt.Sprintf("Error: invalid HS code %q. Expected 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators).", rawCode))
		return 2
	}

	opts := &doslaw.HsCodeDetailOptions{}
	if rawRegime, ok := p.flags["regime"]; ok {
		r := doslaw.HSTariffRegime(rawRegime)
		if _, valid := validHSRegimes[r]; !valid {
			rio.Err(fmt.Sprintf("Error: invalid --regime %q. Expected one of: %s.", rawRegime, hsRegimeListText))
			return 2
		}
		opts.Regime = r
	}

	if rawAsOf, ok := p.flags["as-of"]; ok {
		parsedDate, dErr := parseISODate(rawAsOf)
		if dErr != nil {
			rio.Err("Error: --as-of must be a valid ISO date (YYYY-MM-DD).")
			return 2
		}
		opts.AsOf = parsedDate
	}

	asJson := p.boolFlags["json"]
	if p.boolFlags["mock"] {
		detail := buildMockHSDetailResponse(normalizedCode, opts)
		if asJson {
			if err := rio.OutJSON(detail); err != nil {
				rio.Err("Error: encode hs detail JSON: " + err.Error())
				return 1
			}
		} else {
			rio.Out(formatHSDetailSummary(detail))
		}
		return 0
	}

	client, code := resolveHSRESTClient(p, ioCtx, rio)
	if code != 0 {
		return code
	}

	detail, err := client.GetHsCodeDetail(ctx, normalizedCode, opts)
	if err != nil {
		rio.Err(formatAPIError("hs detail", err))
		return 1
	}

	if asJson {
		if err := rio.OutJSON(detail); err != nil {
			rio.Err("Error: encode hs detail JSON: " + err.Error())
			return 1
		}
	} else {
		rio.Out(formatHSDetailSummary(detail))
	}
	return 0
}

func runHSCalc(ctx context.Context, args []string, ioCtx cliIO) int {
	allowedVals := map[string]struct{}{
		"cif":           {},
		"currency":      {},
		"exchange-rate": {},
		"regime":        {},
		"vat":           {},
		"sct":           {},
		"as-of":         {},
		"base-url":      {},
		"endpoint":      {},
		"api-key":       {},
		"api-key-env":   {},
		"timeout-ms":    {},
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
		rio.Out(hsHelp())
		return 0
	}
	if len(p.positional) == 0 {
		rio.Err("Error: hs calc requires a <code> argument (e.g., 8471.30.20).")
		return 2
	}
	if len(p.positional) > 1 {
		rio.Err(fmt.Sprintf("Error: unexpected argument %q for hs calc.", p.positional[1]))
		return 2
	}

	rawCode := p.positional[0]
	normalizedCode, normErr := normalizeHSCodeCLI(rawCode)
	if normErr != nil {
		rio.Err(fmt.Sprintf("Error: invalid HS code %q. Expected 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators).", rawCode))
		return 2
	}

	rawCif, hasCif := p.flags["cif"]
	if !hasCif {
		rio.Err("Error: hs calc requires --cif <amount>.")
		return 2
	}
	cifVal, ok := parseFiniteFloat(rawCif)
	if !ok || cifVal <= 0 || cifVal > hsMaxCifValue {
		rio.Err("Error: --cif must be a finite positive number less than or equal to 1e15.")
		return 2
	}

	currency := doslaw.HSTariffCurrencyVND
	if rawCurrency, hasCur := p.flags["currency"]; hasCur {
		c := doslaw.HSTariffCurrency(rawCurrency)
		if _, valid := validHSCurrencies[c]; !valid {
			rio.Err(fmt.Sprintf("Error: invalid --currency %q. Expected one of: VND, USD.", rawCurrency))
			return 2
		}
		currency = c
	}

	var exchangeRateVND *float64
	if rawRate, hasRate := p.flags["exchange-rate"]; hasRate {
		rateVal, rOk := parseFiniteFloat(rawRate)
		if !rOk || rateVal <= 0 || rateVal > hsMaxExchangeRateVND {
			rio.Err("Error: --exchange-rate must be a finite positive number less than or equal to 1e9.")
			return 2
		}
		exchangeRateVND = &rateVal
	}
	if currency == doslaw.HSTariffCurrencyUSD && exchangeRateVND == nil {
		rio.Err("Error: --exchange-rate is required when --currency is 'USD'.")
		return 2
	}

	regime := doslaw.HSTariffRegimeMFN
	if rawRegime, hasReg := p.flags["regime"]; hasReg {
		r := doslaw.HSTariffRegime(rawRegime)
		if _, valid := validHSRegimes[r]; !valid {
			rio.Err(fmt.Sprintf("Error: invalid --regime %q. Expected one of: %s.", rawRegime, hsRegimeListText))
			return 2
		}
		regime = r
	}

	var vatRatePct *float64
	if rawVat, hasVat := p.flags["vat"]; hasVat {
		v, vOk := parseFiniteFloat(rawVat)
		if !vOk || v < 0 || v > hsMaxVATRatePct {
			rio.Err("Error: --vat must be a finite number between 0 and 100.")
			return 2
		}
		vatRatePct = &v
	}

	var sctRatePct *float64
	if rawSct, hasSct := p.flags["sct"]; hasSct {
		v, sOk := parseFiniteFloat(rawSct)
		if !sOk || v < 0 || v > hsMaxSCTRatePct {
			rio.Err("Error: --sct must be a finite number between 0 and 500.")
			return 2
		}
		sctRatePct = &v
	}

	asOf := ""
	if rawAsOf, hasAsOf := p.flags["as-of"]; hasAsOf {
		parsedDate, dErr := parseISODate(rawAsOf)
		if dErr != nil {
			rio.Err("Error: --as-of must be a valid ISO date (YYYY-MM-DD).")
			return 2
		}
		asOf = parsedDate
	}

	req := &doslaw.HsTariffCalculateRequest{
		HsCode:          normalizedCode,
		CifValue:        cifVal,
		Currency:        currency,
		ExchangeRateVND: exchangeRateVND,
		Regime:          regime,
		VATRatePct:      vatRatePct,
		SCTRatePct:      sctRatePct,
		AsOf:            asOf,
	}

	asJson := p.boolFlags["json"]
	if p.boolFlags["mock"] {
		resp := buildMockHSCalculateResponse(req)
		if asJson {
			if err := rio.OutJSON(resp); err != nil {
				rio.Err("Error: encode hs calc JSON: " + err.Error())
				return 1
			}
		} else {
			rio.Out(formatHSCalcSummary(resp))
		}
		return 0
	}

	client, code := resolveHSRESTClient(p, ioCtx, rio)
	if code != 0 {
		return code
	}

	resp, err := client.CalculateHsTariff(ctx, req)
	if err != nil {
		rio.Err(formatAPIError("hs calc", err))
		return 1
	}

	if asJson {
		if err := rio.OutJSON(resp); err != nil {
			rio.Err("Error: encode hs calc JSON: " + err.Error())
			return 1
		}
	} else {
		rio.Out(formatHSCalcSummary(resp))
	}
	return 0
}

// ============================================================================
// Offline Deterministic Mock Fixtures (--mock)
// ============================================================================

func mockHSCatalog() []doslaw.HsCodeSummary {
	return []doslaw.HsCodeSummary{
		{
			Code:            "84713020",
			CodeFormatted:   "8471.30.20",
			ParentCode:      strPtr("847130"),
			Level:           8,
			Chapter:         "84",
			DescriptionVI:   "Máy tính xách tay kể cả notebook và subnotebook",
			DescriptionEN:   strPtr("Laptops including notebooks and subnotebooks"),
			UnitVI:          strPtr("Cái/chiếc"),
			UnitEN:          strPtr("Unit"),
			SourceDocURI:    strPtr("vn/nd/2023/26-2023-nd-cp"),
			SourceURL:       strPtr("https://customs.gov.vn/index.jsp?pageId=5281"),
			ValidRange:      []*string{strPtr("2023-07-15"), nil},
			MFNRatePct:      floatPtr(0),
			MFNRateText:     strPtr("0%"),
			BestFTARegime:   regimePtr(doslaw.HSTariffRegimeATIGA),
			BestFTARatePct:  floatPtr(0),
			BestFTARateText: strPtr("0%"),
			BestFTACOForm:   strPtr("Form D"),
			UpdatedAt:       hsMockUpdatedAt,
		},
		{
			Code:            "09012110",
			CodeFormatted:   "0901.21.10",
			ParentCode:      strPtr("090121"),
			Level:           8,
			Chapter:         "09",
			DescriptionVI:   "Cà phê đã rang, chưa khử chất caffein, chưa xay",
			DescriptionEN:   strPtr("Coffee, roasted, not decaffeinated, unground"),
			UnitVI:          strPtr("Kg"),
			UnitEN:          strPtr("Kg"),
			SourceDocURI:    strPtr("vn/nd/2023/26-2023-nd-cp"),
			SourceURL:       strPtr("https://customs.gov.vn/index.jsp?pageId=5281"),
			ValidRange:      []*string{strPtr("2023-07-15"), nil},
			MFNRatePct:      floatPtr(30),
			MFNRateText:     strPtr("30%"),
			BestFTARegime:   regimePtr(doslaw.HSTariffRegimeEVFTA),
			BestFTARatePct:  floatPtr(0),
			BestFTARateText: strPtr("0%"),
			BestFTACOForm:   strPtr("EUR.1 / REX"),
			UpdatedAt:       hsMockUpdatedAt,
		},
		{
			Code:            "87032351",
			CodeFormatted:   "8703.23.51",
			ParentCode:      strPtr("870323"),
			Level:           8,
			Chapter:         "87",
			DescriptionVI:   "Xe ô tô chở người loại sedan, dung tích xi lanh trên 1.500 cc đến 2.000 cc",
			DescriptionEN:   strPtr("Motor cars (sedan), cylinder capacity > 1,500 cc to 2,000 cc"),
			UnitVI:          strPtr("Chiếc"),
			UnitEN:          strPtr("Unit"),
			SourceDocURI:    strPtr("vn/nd/2023/26-2023-nd-cp"),
			SourceURL:       strPtr("https://customs.gov.vn/index.jsp?pageId=5281"),
			ValidRange:      []*string{strPtr("2023-07-15"), nil},
			MFNRatePct:      floatPtr(45),
			MFNRateText:     strPtr("45%"),
			BestFTARegime:   regimePtr(doslaw.HSTariffRegimeATIGA),
			BestFTARatePct:  floatPtr(0),
			BestFTARateText: strPtr("0%"),
			BestFTACOForm:   strPtr("Form D"),
			UpdatedAt:       hsMockUpdatedAt,
		},
	}
}

func buildMockHSSearchResponse(params *doslaw.HsCodeSearchParams) *doslaw.HsCodeSearchResponse {
	catalog := mockHSCatalog()
	qLower := strings.ToLower(params.Q)
	qDigits := strings.ReplaceAll(strings.ReplaceAll(params.Q, ".", ""), " ", "")

	filtered := make([]doslaw.HsCodeSummary, 0, len(catalog))
	for _, item := range catalog {
		if params.Chapter != "" && item.Chapter != params.Chapter {
			continue
		}
		if params.Level != 0 && item.Level != params.Level {
			continue
		}
		if qLower != "" {
			descEN := ""
			if item.DescriptionEN != nil {
				descEN = *item.DescriptionEN
			}
			hay := strings.ToLower(item.Code + " " + item.CodeFormatted + " " + item.DescriptionVI + " " + descEN)
			if !strings.Contains(hay, qLower) && (qDigits == "" || !strings.Contains(item.Code, qDigits)) {
				continue
			}
		}
		filtered = append(filtered, item)
	}

	page := params.Page
	if page == 0 {
		page = 1
	}
	limit := params.Limit
	if limit == 0 {
		limit = 20
	}
	start := (page - 1) * limit
	var items []doslaw.HsCodeSummary
	if start >= len(filtered) {
		items = []doslaw.HsCodeSummary{}
	} else {
		end := start + limit
		if end > len(filtered) {
			end = len(filtered)
		}
		items = filtered[start:end]
	}

	asOf := params.AsOf
	if asOf == "" {
		asOf = hsMockAsOf
	}
	return &doslaw.HsCodeSearchResponse{
		Items: items,
		Total: len(filtered),
		Page:  page,
		Limit: limit,
		AsOf:  strPtr(asOf),
	}
}

func buildMockHSRatesForCode(code string, mfnRatePct float64, regimeFilter doslaw.HSTariffRegime) []doslaw.HsTariffRate {
	allRates := []doslaw.HsTariffRate{
		{
			ID:            "rate-" + code + "-mfn",
			HsCode:        code,
			Regime:        doslaw.HSTariffRegimeMFN,
			RatePct:       floatPtr(mfnRatePct),
			RateText:      formatNum(mfnRatePct) + "%",
			SourceDocURI:  strPtr("vn/nd/2023/26-2023-nd-cp"),
			SourceURL:     strPtr("https://customs.gov.vn/index.jsp?pageId=5281"),
			Notes:         strPtr("Preferential import tariff (MFN)."),
			EffectiveYear: intPtr(2026),
			ValidRange:    []*string{strPtr("2023-07-15"), nil},
			UpdatedAt:     hsMockUpdatedAt,
		},
		{
			ID:            "rate-" + code + "-evfta",
			HsCode:        code,
			Regime:        doslaw.HSTariffRegimeEVFTA,
			RatePct:       floatPtr(0),
			RateText:      "0%",
			COForm:        strPtr("EUR.1 / REX"),
			SourceDocURI:  strPtr("vn/nd/2022/116-2022-nd-cp"),
			SourceURL:     strPtr("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158612"),
			Notes:         strPtr("Requires valid EUR.1 or REX self-certification."),
			EffectiveYear: intPtr(2026),
			ValidRange:    []*string{strPtr("2026-01-01"), strPtr("2026-12-31")},
			UpdatedAt:     hsMockUpdatedAt,
		},
		{
			ID:            "rate-" + code + "-atiga",
			HsCode:        code,
			Regime:        doslaw.HSTariffRegimeATIGA,
			RatePct:       floatPtr(0),
			RateText:      "0%",
			COForm:        strPtr("Form D"),
			SourceDocURI:  strPtr("vn/nd/2022/126-2022-nd-cp"),
			SourceURL:     strPtr("https://customs.gov.vn/index.jsp?pageId=5281"),
			Notes:         strPtr("Requires valid ASEAN C/O Form D."),
			EffectiveYear: intPtr(2026),
			ValidRange:    []*string{strPtr("2026-01-01"), strPtr("2026-12-31")},
			UpdatedAt:     hsMockUpdatedAt,
		},
	}

	if regimeFilter == "" {
		return allRates
	}
	var matched []doslaw.HsTariffRate
	for _, r := range allRates {
		if r.Regime == regimeFilter {
			matched = append(matched, r)
		}
	}
	if len(matched) > 0 {
		return matched
	}

	ratePct := 0.0
	switch regimeFilter {
	case doslaw.HSTariffRegimeVAT:
		ratePct = 10
	case doslaw.HSTariffRegimeNORMAL:
		ratePct = math.Round(mfnRatePct * 1.5)
	}
	var coForm *string
	if doslaw.IsHsFtaRegime(regimeFilter) {
		coForm = strPtr("C/O " + string(regimeFilter))
	}
	return []doslaw.HsTariffRate{
		{
			ID:            "rate-" + code + "-" + strings.ToLower(string(regimeFilter)),
			HsCode:        code,
			Regime:        regimeFilter,
			RatePct:       floatPtr(ratePct),
			RateText:      formatNum(ratePct) + "%",
			COForm:        coForm,
			SourceDocURI:  strPtr("vn/nd/2023/26-2023-nd-cp"),
			SourceURL:     strPtr("https://customs.gov.vn/index.jsp?pageId=5281"),
			EffectiveYear: intPtr(2026),
			ValidRange:    []*string{strPtr("2026-01-01"), strPtr("2026-12-31")},
			UpdatedAt:     hsMockUpdatedAt,
		},
	}
}

func buildMockHSDetailResponse(normalizedCode string, opts *doslaw.HsCodeDetailOptions) *doslaw.HsCodeDetail {
	var base *doslaw.HsCodeSummary
	for _, item := range mockHSCatalog() {
		if item.Code == normalizedCode {
			c := item
			base = &c
			break
		}
	}
	level := len(normalizedCode)
	chapter := normalizedCode[:2]
	if base == nil {
		var parent *string
		if level > 2 {
			parent = strPtr(normalizedCode[:level-2])
		}
		formatted := formatHSCodeDigits(normalizedCode)
		base = &doslaw.HsCodeSummary{
			Code:            normalizedCode,
			CodeFormatted:   formatted,
			ParentCode:      parent,
			Level:           level,
			Chapter:         chapter,
			DescriptionVI:   fmt.Sprintf("Hàng hóa thuộc mã HS %s (mock fixture)", formatted),
			DescriptionEN:   strPtr(fmt.Sprintf("Goods classified under HS %s (mock fixture)", formatted)),
			UnitVI:          strPtr("Cái/chiếc"),
			UnitEN:          strPtr("Unit"),
			SourceDocURI:    strPtr("vn/nd/2023/26-2023-nd-cp"),
			SourceURL:       strPtr("https://customs.gov.vn/index.jsp?pageId=5281"),
			ValidRange:      []*string{strPtr("2023-07-15"), nil},
			MFNRatePct:      floatPtr(10),
			MFNRateText:     strPtr("10%"),
			BestFTARegime:   regimePtr(doslaw.HSTariffRegimeEVFTA),
			BestFTARatePct:  floatPtr(0),
			BestFTARateText: strPtr("0%"),
			BestFTACOForm:   strPtr("EUR.1 / REX"),
			UpdatedAt:       hsMockUpdatedAt,
		}
	}

	mfnRatePct := 10.0
	if base.MFNRatePct != nil {
		mfnRatePct = *base.MFNRatePct
	}
	rates := buildMockHSRatesForCode(normalizedCode, mfnRatePct, opts.Regime)
	var bestPref *doslaw.HsTariffRate
	for i := range rates {
		if doslaw.IsHsFtaRegime(rates[i].Regime) {
			if rates[i].Regime == doslaw.HSTariffRegimeEVFTA {
				c := rates[i]
				bestPref = &c
				break
			}
			if bestPref == nil {
				c := rates[i]
				bestPref = &c
			}
		}
	}

	breadcrumb := []doslaw.HsCodeBreadcrumbItem{
		{
			Code:          chapter,
			CodeFormatted: chapter,
			Level:         2,
			DescriptionVI: "Chương " + chapter,
			DescriptionEN: strPtr("Chapter " + chapter),
		},
	}
	if level >= 4 {
		code4 := normalizedCode[:4]
		fmt4 := formatHSCodeDigits(code4)
		breadcrumb = append(breadcrumb, doslaw.HsCodeBreadcrumbItem{
			Code:          code4,
			CodeFormatted: fmt4,
			Level:         4,
			DescriptionVI: "Nhóm " + fmt4,
			DescriptionEN: strPtr("Heading " + fmt4),
		})
	}

	asOf := opts.AsOf
	if asOf == "" {
		asOf = hsMockAsOf
	}
	return &doslaw.HsCodeDetail{
		HsCodeSummary:        *base,
		AsOf:                 asOf,
		Breadcrumb:           breadcrumb,
		Children:             []doslaw.HsCodeSummary{},
		Rates:                rates,
		BestPreferentialRate: bestPref,
	}
}

func buildMockHSCalculateResponse(req *doslaw.HsTariffCalculateRequest) *doslaw.HsTariffCalculateResponse {
	var existing *doslaw.HsCodeSummary
	for _, item := range mockHSCatalog() {
		if item.Code == req.HsCode {
			c := item
			existing = &c
			break
		}
	}

	currency := req.Currency
	if currency == "" {
		currency = doslaw.HSTariffCurrencyVND
	}
	regime := req.Regime
	if regime == "" {
		regime = doslaw.HSTariffRegimeMFN
	}

	cifValueVND := math.Round(req.CifValue)
	if currency == doslaw.HSTariffCurrencyUSD && req.ExchangeRateVND != nil {
		cifValueVND = math.Round(req.CifValue * (*req.ExchangeRateVND))
	}

	baseMFNRate := 10.0
	if existing != nil && existing.MFNRatePct != nil {
		baseMFNRate = *existing.MFNRatePct
	}
	importDutyRatePct := 0.0
	switch regime {
	case doslaw.HSTariffRegimeMFN:
		importDutyRatePct = baseMFNRate
	case doslaw.HSTariffRegimeNORMAL:
		importDutyRatePct = math.Round(baseMFNRate * 1.5)
	}
	importDutyVND := math.Round((cifValueVND * importDutyRatePct) / 100.0)

	sctRatePct := 0.0
	if req.SCTRatePct != nil {
		sctRatePct = *req.SCTRatePct
	}
	sctVND := math.Round(((cifValueVND + importDutyVND) * sctRatePct) / 100.0)

	vatRatePct := 10.0
	if req.VATRatePct != nil {
		vatRatePct = *req.VATRatePct
	}
	vatVND := math.Round(((cifValueVND + importDutyVND + sctVND) * vatRatePct) / 100.0)
	totalTaxVND := importDutyVND + sctVND + vatVND
	landedCostVND := cifValueVND + totalTaxVND

	var coForm *string
	switch regime {
	case doslaw.HSTariffRegimeEVFTA:
		coForm = strPtr("EUR.1 / REX")
	case doslaw.HSTariffRegimeATIGA:
		coForm = strPtr("Form D")
	case doslaw.HSTariffRegimeMFN, doslaw.HSTariffRegimeNORMAL, doslaw.HSTariffRegimeEXPORT, doslaw.HSTariffRegimeVAT, doslaw.HSTariffRegimeSCT:
		coForm = nil
	default:
		coForm = strPtr("C/O " + string(regime))
	}

	formatted := formatHSCodeDigits(req.HsCode)
	descVI := fmt.Sprintf("Hàng hóa thuộc mã HS %s (mock fixture)", formatted)
	if existing != nil {
		descVI = existing.DescriptionVI
	}
	sourceDocURI := "vn/nd/2023/26-2023-nd-cp"
	if regime == doslaw.HSTariffRegimeEVFTA {
		sourceDocURI = "vn/nd/2022/116-2022-nd-cp"
	}
	notes := "Offline mock calculation."
	if coForm != nil {
		notes = fmt.Sprintf("Offline mock calculation. Preferential rate requires valid %s.", *coForm)
	}
	asOf := req.AsOf
	if asOf == "" {
		asOf = hsMockAsOf
	}

	return &doslaw.HsTariffCalculateResponse{
		HsCode:             req.HsCode,
		CodeFormatted:      formatted,
		DescriptionVI:      descVI,
		Regime:             regime,
		COForm:             coForm,
		AsOf:               asOf,
		CifValue:           req.CifValue,
		Currency:           currency,
		ExchangeRateVND:    req.ExchangeRateVND,
		CifValueVND:        cifValueVND,
		ImportDutyRatePct:  floatPtr(importDutyRatePct),
		ImportDutyRateText: formatNum(importDutyRatePct) + "%",
		ImportDutyVND:      importDutyVND,
		SCTRatePct:         floatPtr(sctRatePct),
		SCTVND:             sctVND,
		VATRatePct:         floatPtr(vatRatePct),
		VATRateText:        formatNum(vatRatePct) + "%",
		VATVND:             vatVND,
		TotalTaxVND:        totalTaxVND,
		LandedCostVND:      landedCostVND,
		SourceDocURI:       strPtr(sourceDocURI),
		Notes:              strPtr(notes),
	}
}

// ============================================================================
// Human-Readable Formatters
// ============================================================================

func formatHSSearchSummary(resp *doslaw.HsCodeSearchResponse) string {
	asOfLabel := "latest"
	if resp.AsOf != nil && *resp.AsOf != "" {
		asOfLabel = *resp.AsOf
	}
	var b strings.Builder
	fmt.Fprintf(&b, "Vietnam HS Codes (as of %s) — %d matching item(s) (page %d, limit %d)",
		asOfLabel, resp.Total, resp.Page, resp.Limit)
	if len(resp.Items) == 0 {
		b.WriteString("\n\nNo matching HS codes found.")
		return b.String()
	}
	b.WriteString("\n\nItems:")
	for i, item := range resp.Items {
		mfn := "n/a"
		if item.MFNRateText != nil && *item.MFNRateText != "" {
			mfn = *item.MFNRateText
		} else if item.MFNRatePct != nil {
			mfn = formatNum(*item.MFNRatePct) + "%"
		}
		fta := "none"
		if item.BestFTARegime != nil && *item.BestFTARegime != "" {
			rateLabel := "n/a"
			if item.BestFTARateText != nil && *item.BestFTARateText != "" {
				rateLabel = *item.BestFTARateText
			} else if item.BestFTARatePct != nil {
				rateLabel = formatNum(*item.BestFTARatePct) + "%"
			}
			co := ""
			if item.BestFTACOForm != nil && *item.BestFTACOForm != "" {
				co = " (" + *item.BestFTACOForm + ")"
			}
			fta = fmt.Sprintf("%s %s%s", *item.BestFTARegime, rateLabel, co)
		}
		fmt.Fprintf(&b, "\n  %d. %s (%s, level %d, ch.%s) — %s",
			i+1, item.CodeFormatted, item.Code, item.Level, item.Chapter, item.DescriptionVI)
		fmt.Fprintf(&b, "\n     MFN: %s | Best FTA: %s", mfn, fta)
	}
	return b.String()
}

func formatHSDetailSummary(detail *doslaw.HsCodeDetail) string {
	var b strings.Builder
	fmt.Fprintf(&b, "HS Code: %s (%s) — Level %d, Chapter %s",
		detail.CodeFormatted, detail.Code, detail.Level, detail.Chapter)
	fmt.Fprintf(&b, "\nDescription (VI): %s", detail.DescriptionVI)
	if detail.DescriptionEN != nil && *detail.DescriptionEN != "" {
		fmt.Fprintf(&b, "\nDescription (EN): %s", *detail.DescriptionEN)
	}
	if detail.AsOf != "" {
		fmt.Fprintf(&b, "\nAs of: %s", detail.AsOf)
	}
	if detail.SourceDocURI != nil && *detail.SourceDocURI != "" {
		fmt.Fprintf(&b, "\nSource URI: %s", *detail.SourceDocURI)
	}
	if len(detail.Rates) > 0 {
		b.WriteString("\n\nTariff Rates:")
		for _, rate := range detail.Rates {
			rateLabel := rate.RateText
			if rateLabel == "" {
				if rate.RatePct != nil {
					rateLabel = formatNum(*rate.RatePct) + "%"
				} else {
					rateLabel = "n/a"
				}
			}
			co := ""
			if rate.COForm != nil && *rate.COForm != "" {
				co = " | C/O: " + *rate.COForm
			}
			fmt.Fprintf(&b, "\n  - %s: %s%s", rate.Regime, rateLabel, co)
		}
	}
	return b.String()
}

func formatHSCalcSummary(res *doslaw.HsTariffCalculateResponse) string {
	dutyLabel := res.ImportDutyRateText
	if dutyLabel == "" {
		if res.ImportDutyRatePct != nil {
			dutyLabel = formatNum(*res.ImportDutyRatePct) + "%"
		} else {
			dutyLabel = "0%"
		}
	}
	sctLabel := "n/a"
	if res.SCTRatePct != nil {
		sctLabel = formatNum(*res.SCTRatePct) + "%"
	}
	vatLabel := res.VATRateText
	if vatLabel == "" {
		if res.VATRatePct != nil {
			vatLabel = formatNum(*res.VATRatePct) + "%"
		} else {
			vatLabel = "n/a"
		}
	}

	var b strings.Builder
	fmt.Fprintf(&b, "HS Tariff Calculation: %s (%s) — Regime: %s", res.CodeFormatted, res.HsCode, res.Regime)
	fmt.Fprintf(&b, "\nDescription: %s", res.DescriptionVI)
	fmt.Fprintf(&b, "\nCIF: %s %s (%s VND)", formatNum(res.CifValue), res.Currency, formatNum(res.CifValueVND))
	fmt.Fprintf(&b, "\nImport Duty (%s): %s VND", dutyLabel, formatNum(res.ImportDutyVND))
	fmt.Fprintf(&b, "\nSCT (%s): %s VND", sctLabel, formatNum(res.SCTVND))
	fmt.Fprintf(&b, "\nVAT (%s): %s VND", vatLabel, formatNum(res.VATVND))
	fmt.Fprintf(&b, "\nTotal Tax: %s VND", formatNum(res.TotalTaxVND))
	fmt.Fprintf(&b, "\nLanded Cost: %s VND", formatNum(res.LandedCostVND))
	if res.COForm != nil && *res.COForm != "" {
		fmt.Fprintf(&b, "\nC/O Form: %s", *res.COForm)
	}
	if res.SourceDocURI != nil && *res.SourceDocURI != "" {
		fmt.Fprintf(&b, "\nLegal Basis: %s", *res.SourceDocURI)
	}
	if res.Notes != nil && *res.Notes != "" {
		fmt.Fprintf(&b, "\nNotes: %s", *res.Notes)
	}
	return b.String()
}
