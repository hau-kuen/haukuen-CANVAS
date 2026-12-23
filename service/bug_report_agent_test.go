package service

import (
	"strings"
	"testing"
)

func TestParseBugTriageModelOutputStructuredJSON(t *testing.T) {
	raw := "```json\n" + `{
  "rootCause": "用户个人 grsai 渠道积分余额不足",
  "category": "上游渠道余额不足",
  "severity": "medium",
  "confidence": "high",
  "evidence": ["节点报错 insufficient credits", "channelMode=local"],
  "devActions": ["引导用户核查 grsai 后台余额"],
  "suggestedStatus": "in_progress",
  "suggestedReply": "你好，经排查该报错来自 grsai 余额不足，请充值后重试。"
}` + "\n```"
	result := parseBugTriageModelOutput(raw, "open")
	if result.RootCause != "用户个人 grsai 渠道积分余额不足" {
		t.Fatalf("unexpected rootCause: %q", result.RootCause)
	}
	if result.Category != "上游渠道余额不足" || result.Severity != "medium" || result.Confidence != "high" {
		t.Fatalf("unexpected classification: %+v", result)
	}
	if result.SuggestedStatus != "in_progress" {
		t.Fatalf("unexpected suggestedStatus: %q", result.SuggestedStatus)
	}
	if len(result.Evidence) != 2 || len(result.DevActions) != 1 {
		t.Fatalf("unexpected lists: %+v", result)
	}
}

func TestParseBugTriageModelOutputFallbackText(t *testing.T) {
	result := parseBugTriageModelOutput("建议先确认线上服务是否已重启部署最新修复。", "open")
	if result.SuggestedStatus != "open" {
		t.Fatalf("expected fallback status open, got %q", result.SuggestedStatus)
	}
	if !strings.Contains(result.SuggestedReply, "重启部署") {
		t.Fatalf("expected raw text fallback in reply, got %q", result.SuggestedReply)
	}
}

func TestSummarizeSanitizedUserModelConfigRedactsAPIKeys(t *testing.T) {
	raw := `{"channelMode":"local","imageModel":"nano-banana-3","localChannels":[{"id":"grsai","name":"grsai","protocol":"openai","apiKey":"sk-secret-value-123456","models":["nano-banana-3"]}]}`
	summary := summarizeSanitizedUserModelConfig(raw)
	if summary == nil {
		t.Fatal("expected non-nil summary")
	}
	channels, ok := summary["localChannels"].([]map[string]any)
	if !ok || len(channels) != 1 {
		t.Fatalf("unexpected channels: %#v", summary["localChannels"])
	}
	if _, leaked := channels[0]["apiKey"]; leaked {
		t.Fatal("apiKey must never be included in sanitized triage context")
	}
	if hasKey, _ := channels[0]["hasApiKey"].(bool); !hasKey {
		t.Fatal("expected hasApiKey=true")
	}
}

func TestIsLikelyTextModel(t *testing.T) {
	if !isLikelyTextModel("deepseek-chat") || !isLikelyTextModel("gpt-5") || !isLikelyTextModel("gemini-2.5-pro") {
		t.Fatal("expected text models to match")
	}
	if isLikelyTextModel("nano-banana-3") || isLikelyTextModel("nanobanana3") || isLikelyTextModel("wan-3.0") || isLikelyTextModel("gpt-image-2") {
		t.Fatal("expected image/video models to be excluded")
	}
}
