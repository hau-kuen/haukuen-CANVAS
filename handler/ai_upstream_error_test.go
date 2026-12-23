package handler

import (
	"net/http"
	"strings"
	"testing"
)

func TestReadUpstreamBusinessError(t *testing.T) {
	if got := readUpstreamBusinessError([]byte(`{"code":-22,"msg":"insufficient credits"}`), "application/json"); got != "insufficient credits" {
		t.Fatalf("expected insufficient credits, got %q", got)
	}
	if got := readUpstreamBusinessError([]byte(`{"error":{"message":"insufficient credits"}}`), "application/json"); got != "insufficient credits" {
		t.Fatalf("expected insufficient credits from error object, got %q", got)
	}
	if got := readUpstreamBusinessError([]byte(`{"code":0,"data":{"ok":true}}`), "application/json"); got != "" {
		t.Fatalf("code 0 should not be treated as error, got %q", got)
	}
	if got := readUpstreamBusinessError([]byte(`{"code":200,"msg":"success","data":{}}`), "application/json"); got != "" {
		t.Fatalf("code 200 should not be treated as error, got %q", got)
	}
	if got := readUpstreamBusinessError([]byte(`data: {"choices":[]}`), "text/event-stream"); got != "" {
		t.Fatalf("SSE stream should be skipped, got %q", got)
	}
}

func TestFormatUpstreamAIErrorMessage(t *testing.T) {
	formatted := formatUpstreamAIErrorMessage("insufficient credits")
	if !strings.Contains(formatted, "上游模型渠道余额/积分不足") || !strings.Contains(formatted, "insufficient credits") {
		t.Fatalf("unexpected formatted message: %q", formatted)
	}
	if again := formatUpstreamAIErrorMessage(formatted); again != formatted {
		t.Fatalf("formatting should be idempotent, got %q", again)
	}
	if got := readUpstreamAIErrorMessage([]byte(`{"msg":"insufficient credits"}`), http.StatusPaymentRequired); !strings.Contains(got, "上游模型渠道余额/积分不足") {
		t.Fatalf("readUpstreamAIErrorMessage should format insufficient credits, got %q", got)
	}
	if got := readWrappedTaskError([]byte(`{"code":-22,"msg":"insufficient credits"}`)); !strings.Contains(got, "上游模型渠道余额/积分不足") {
		t.Fatalf("readWrappedTaskError should format insufficient credits, got %q", got)
	}
}
