package doslaw

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestNewMCPClientValidation(t *testing.T) {
	if _, err := NewMCPClient(""); err == nil {
		t.Fatal("expected error for empty apiKey")
	}
	if _, err := NewMCPClient("dos_sk_test", WithMCPEndpoint("http://api.dos.ai/mcp/law")); err == nil {
		t.Fatal("expected error for non-loopback http:// MCP endpoint")
	}
	if _, err := NewMCPClient("dos_sk_test", WithMCPEndpoint("http://127.0.0.1:8787/mcp")); err != nil {
		t.Fatalf("expected loopback http://127.0.0.1 MCP endpoint to be allowed, got %v", err)
	}
	if _, err := NewMCPClient("dos_sk_test", WithMCPEndpoint("https://api.dos.ai/mcp/law")); err != nil {
		t.Fatalf("expected https:// MCP endpoint to be allowed, got %v", err)
	}
}

func TestMCPHandshakeAndPing(t *testing.T) {
	type capturedReq struct {
		Headers http.Header
		Body    map[string]any
	}
	var mu sync.Mutex
	var captured []capturedReq

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body map[string]any
		_ = json.Unmarshal(raw, &body)

		mu.Lock()
		captured = append(captured, capturedReq{Headers: r.Header.Clone(), Body: body})
		mu.Unlock()

		method, _ := body["method"].(string)
		switch method {
		case "initialize":
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Mcp-Session-Id", "sess-go-001")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      body["id"],
				"result": map[string]any{
					"protocolVersion": MCPProtocolVersion,
					"capabilities":    map[string]any{"tools": map[string]any{"listChanged": false}},
					"serverInfo":      map[string]any{"name": "dos-luat-mock", "version": "1.0.0"},
				},
			})
		case "notifications/initialized":
			w.WriteHeader(http.StatusAccepted)
		case "ping":
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      body["id"],
				"result":  map[string]any{},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	mcp, err := NewMCPClient(
		"dos_sk_test",
		WithMCPEndpoint(srv.URL),
		WithMCPHTTPClient(srv.Client()),
	)
	if err != nil {
		t.Fatal(err)
	}

	ctx := context.Background()
	initRes, err := mcp.Initialize(ctx)
	if err != nil {
		t.Fatalf("Initialize failed: %v", err)
	}
	if initRes.ProtocolVersion != MCPProtocolVersion {
		t.Errorf("ProtocolVersion = %q, want %q", initRes.ProtocolVersion, MCPProtocolVersion)
	}
	if mcp.SessionID() != "sess-go-001" {
		t.Errorf("SessionID = %q, want sess-go-001", mcp.SessionID())
	}
	if err := mcp.Ping(ctx); err != nil {
		t.Fatalf("Ping failed: %v", err)
	}

	if len(captured) != 3 {
		t.Fatalf("expected 3 MCP requests, got %d", len(captured))
	}
	if captured[0].Headers.Get("MCP-Protocol-Version") != MCPProtocolVersion {
		t.Errorf("missing MCP-Protocol-Version header")
	}
	if captured[0].Headers.Get("Authorization") != "Bearer dos_sk_test" {
		t.Errorf("unexpected Authorization header: %s", captured[0].Headers.Get("Authorization"))
	}
	if _, hasID := captured[1].Body["id"]; hasID {
		t.Errorf("notifications/initialized must NOT include JSON-RPC id")
	}
	if captured[1].Headers.Get("Mcp-Session-Id") != "sess-go-001" {
		t.Errorf("notifications/initialized missing Mcp-Session-Id header")
	}
	if captured[2].Headers.Get("Mcp-Session-Id") != "sess-go-001" {
		t.Errorf("ping missing Mcp-Session-Id header")
	}
}

func TestMCPSSEParsingAndLargePayload(t *testing.T) {
	largeExcerpt := strings.Repeat("Điều 10 Hóa đơn điện tử ", 3500) // > 70KB to verify no 64KB line buffer overflow
	sseBody := strings.Join([]string{
		"event: progress",
		`data: {"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"placeholder"}]}}`,
		"",
		"event: message",
		`data: {"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"search_laws","description":"` + largeExcerpt + `"}]}}`,
		"",
		"data: [DONE]",
		"",
	}, "\n")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, sseBody)
	}))
	defer srv.Close()

	mcp, err := NewMCPClient("dos_sk_test", WithMCPEndpoint(srv.URL), WithMCPHTTPClient(srv.Client()))
	if err != nil {
		t.Fatal(err)
	}

	listed, err := mcp.ListTools(context.Background())
	if err != nil {
		t.Fatalf("ListTools SSE failed: %v", err)
	}
	if len(listed.Tools) != 1 || listed.Tools[0].Name != "search_laws" {
		t.Fatalf("unexpected tools result: %+v", listed.Tools)
	}
	if len(listed.Tools[0].Description) != len(largeExcerpt) {
		t.Fatalf("SSE description truncated: got %d bytes, want %d", len(listed.Tools[0].Description), len(largeExcerpt))
	}
}

func TestMCPRetriesErrorsAnd11Tools(t *testing.T) {
	var readAttempts atomic.Int32
	var writeAttempts atomic.Int32
	var seenMu sync.Mutex
	seenTools := make(map[string]map[string]any)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var env struct {
			ID     int64          `json:"id"`
			Method string         `json:"method"`
			Params map[string]any `json:"params"`
		}
		_ = json.Unmarshal(raw, &env)

		if env.Method == "tools/list" {
			if readAttempts.Add(1) == 1 {
				w.WriteHeader(http.StatusServiceUnavailable)
				_, _ = io.WriteString(w, "temporarily unavailable")
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      env.ID,
				"result":  map[string]any{"tools": []map[string]any{{"name": "search_laws"}}},
			})
			return
		}

		if env.Method == "tools/call" {
			toolName, _ := env.Params["name"].(string)
			args, _ := env.Params["arguments"].(map[string]any)

			if toolName == "unknown_tool" {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusBadRequest)
				_ = json.NewEncoder(w).Encode(map[string]any{
					"jsonrpc": "2.0",
					"id":      env.ID,
					"error":   map[string]any{"code": -32602, "message": "Unknown MCP tool"},
				})
				return
			}

			if toolName == "subscribe_changes" {
				if writeAttempts.Add(1) == 1 {
					w.WriteHeader(http.StatusServiceUnavailable)
					_, _ = io.WriteString(w, "busy")
					return
				}
			}

			seenMu.Lock()
			seenTools[toolName] = args
			seenMu.Unlock()

			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      env.ID,
				"result": map[string]any{
					"content":           []map[string]any{{"type": "text", "text": "{}"}},
					"structuredContent": map[string]any{"ok": true, "tool": toolName},
					"isError":           false,
				},
			})
			return
		}
	}))
	defer srv.Close()

	mcp, err := NewMCPClient(
		"dos_sk_test",
		WithMCPEndpoint(srv.URL),
		WithMCPHTTPClient(srv.Client()),
		WithMCPMaxRetries(2),
		WithMCPRetryDelays(time.Millisecond, 50*time.Millisecond),
	)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()

	// Retry 503 on read-only ListTools
	listed, err := mcp.ListTools(ctx)
	if err != nil || len(listed.Tools) != 1 {
		t.Fatalf("ListTools failed after retry: %v", err)
	}
	if readAttempts.Load() != 2 {
		t.Fatalf("expected 2 attempts on ListTools, got %d", readAttempts.Load())
	}

	// JSON-RPC error envelope on HTTP 400
	_, err = mcp.CallTool(ctx, "unknown_tool", map[string]any{})
	var mcpErr *MCPError
	if !errors.As(err, &mcpErr) || mcpErr.Code != -32602 {
		t.Fatalf("expected *MCPError(-32602), got %#v", err)
	}

	// subscribe_changes must NEVER retry 503
	hookURL := "https://example.com/hook"
	_, err = mcp.SubscribeChanges(ctx, &SubscribeChangesRequest{
		Domains:    []string{"tax"},
		WebhookURL: &hookURL,
	})
	if err == nil || writeAttempts.Load() != 1 {
		t.Fatalf("subscribe_changes should fail immediately without retry, attempts=%d err=%v", writeAttempts.Load(), err)
	}

	// Client-side validation rejects scope=central + province before sending RPC
	if _, err := mcp.SearchLaws(ctx, &SearchLawsRequest{
		Query:    "thuế",
		Scope:    JurisdictionScopeCentral,
		Province: "ha-noi",
	}); err == nil {
		t.Fatal("expected error for scope=central + province")
	}

	// Invoke remaining 10 tools + concurrent calls under -race
	var wg sync.WaitGroup
	errs := make(chan error, 10)
	calls := []func() error{
		func() error {
			_, e := mcp.SearchLaws(ctx, &SearchLawsRequest{Query: "hóa đơn", DocType: CatalogDocTypeND, SearchIn: SearchInScopeContent})
			return e
		},
		func() error {
			_, e := mcp.GetArticle(ctx, &GetArticleRequest{NodeURI: "vn/nd/2020/123-nd-cp/art-10"})
			return e
		},
		func() error {
			_, e := mcp.GetLawAsOf(ctx, &GetLawAsOfRequest{DocURI: "vn/nd/2020/123-nd-cp", AsOfDate: "2025-12-31", Locale: LegalLocaleEN})
			return e
		},
		func() error {
			res, e := mcp.CheckEffectiveness(ctx, &CheckEffectivenessRequest{DocURIOrNodeURI: "vn/nd/2020/123-nd-cp", AsOfDate: "2025-12-31"})
			if e != nil {
				return e
			}
			var decoded map[string]any
			return res.UnmarshalStructured(&decoded)
		},
		func() error {
			_, e := mcp.CompareVersions(ctx, &CompareVersionsRequest{NodeURI: "vn/nd/2020/123-nd-cp/art-10", DateA: "2025-01-01", DateB: "2026-07-01"})
			return e
		},
		func() error {
			_, e := mcp.GetRelatedLaws(ctx, &GetRelatedLawsRequest{DocURI: "vn/nd/2020/123-nd-cp", Depth: 2})
			return e
		},
		func() error {
			_, e := mcp.GetRecentChanges(ctx, &GetRecentChangesRequest{SinceDate: "2026-01-01", Domains: []string{"tax"}})
			return e
		},
		func() error {
			_, e := mcp.GetWikiTopic(ctx, &GetWikiTopicRequest{SlugOrQuery: "hoa-don-dien-tu"})
			return e
		},
		func() error {
			_, e := mcp.VerifyCitation(ctx, &VerifyCitationRequest{ClaimText: "claim", CitedDocNumber: "123/2020/ND-CP"})
			return e
		},
		func() error {
			_, e := mcp.CheckObligations(ctx, &CheckObligationsRequest{EntityProfile: &EntityProfile{EntityType: EntityTypeSME}, PeriodYM: "2026-07"})
			return e
		},
	}

	for _, fn := range calls {
		wg.Add(1)
		go func(call func() error) {
			defer wg.Done()
			if e := call(); e != nil {
				errs <- e
			}
		}(fn)
	}
	wg.Wait()
	close(errs)
	for e := range errs {
		t.Fatalf("concurrent MCP tool call failed: %v", e)
	}
	if len(seenTools) != 10 {
		t.Fatalf("expected 10 tools invoked, got %d", len(seenTools))
	}
	if seenTools["get_law_as_of"]["locale"] != "en" {
		t.Errorf("expected locale=en in get_law_as_of args, got %#v", seenTools["get_law_as_of"])
	}
}
