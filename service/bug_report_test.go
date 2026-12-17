package service

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
)

func TestSanitizeBugReportTextRedactsSecrets(t *testing.T) {
	raw := `Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9 key=sk-proj1234567890abcdef "apiKey":"my-secret-value-123"`
	clean := SanitizeBugReportText(raw)
	if strings.Contains(clean, "eyJhbGciOiJIUzI1Ni") || strings.Contains(clean, "sk-proj1234567890") || strings.Contains(clean, "my-secret-value-123") {
		t.Fatalf("secret leaked in sanitized text: %s", clean)
	}
	if !strings.Contains(clean, "[REDACTED]") {
		t.Fatalf("expected redaction marker, got: %s", clean)
	}
}

func TestBuildBugWebhookPayloadAdaptsProviders(t *testing.T) {
	report := model.BugReport{
		ID:              "bug-1",
		Title:           "切图无响应",
		Description:     "点击 2x2 切图后卡住",
		Diagnosis:       "检测到 1 个失败节点",
		UserDisplayName: "tester",
		Category:        "canvas",
		AppVersion:      "0.8.7",
		CreatedAt:       "2026-12-16T00:00:00Z",
	}

	feishu, err := buildBugWebhookPayload("https://open.feishu.cn/open-apis/bot/v2/hook/abc", report)
	if err != nil {
		t.Fatal(err)
	}
	var feishuBody map[string]any
	if err := json.Unmarshal(feishu, &feishuBody); err != nil || feishuBody["msg_type"] != "text" {
		t.Fatalf("unexpected feishu payload: %s", string(feishu))
	}

	wecom, err := buildBugWebhookPayload("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abc", report)
	if err != nil {
		t.Fatal(err)
	}
	var wecomBody map[string]any
	if err := json.Unmarshal(wecom, &wecomBody); err != nil || wecomBody["msgtype"] != "markdown" {
		t.Fatalf("unexpected wecom payload: %s", string(wecom))
	}
}
