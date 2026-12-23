package service

import (
	"strings"
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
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

func TestRunRuleBasedBugTriageInsufficientCredits(t *testing.T) {
	report := model.BugReport{
		ID:          "bug-credit-1",
		Title:       "二次生成的时候会生成失败",
		Description: "在画布二次生成的时候会生成失败，只能生成1次，用生成的结果再生成的时候会报错",
		Diagnosis:   "1. 画布发现 1 个报错节点（nano-banana-3）-> insufficient credits\n2. HTTP 404 GET http://192.168.31.69:3000/music",
		Status:      "open",
	}
	bundle := bugTriageEvidenceBundle{
		SubmitterConfig: map[string]any{"channelMode": "local", "imageModel": "nano-banana-3"},
		RecentCanvasTasks: []map[string]any{
			{"status": "failed", "model": "nano-banana-3", "channelName": "grsai", "endpoint": "/chat/completions", "error": "insufficient credits"},
		},
	}
	result := runRuleBasedBugTriage(report, bundle)
	if result.Mode != "rule" || result.Category != "上游渠道余额不足" || result.Confidence != "high" {
		t.Fatalf("unexpected triage result: %+v", result)
	}
	if !strings.Contains(result.SuggestedReply, "grsai") || !strings.Contains(result.SuggestedReply, "全新文生图") {
		t.Fatalf("unexpected suggested reply: %q", result.SuggestedReply)
	}
}

func TestRunRuleBasedBugTriageNanoBanana4K(t *testing.T) {
	report := model.BugReport{
		ID:          "bug-4k-1",
		Title:       "还是选择不了4k，选择其他也是固定在1k的尺寸",
		Description: "使用模型nanobanana3，",
		Status:      "open",
	}
	bundle := bugTriageEvidenceBundle{
		UnreleasedChanges: []string{
			"+ [修复] 修复 nano-banana（含 grsai nano-banana-3）生图选尺寸与 2K/4K 清晰度不生效的问题",
		},
	}
	result := runRuleBasedBugTriage(report, bundle)
	if result.Mode != "rule" || result.SuggestedStatus != "resolved" {
		t.Fatalf("expected resolved 4K triage result, got %+v", result)
	}
	if !strings.Contains(result.SuggestedReply, "Ctrl + Shift + R") {
		t.Fatalf("expected force-refresh guidance in reply: %q", result.SuggestedReply)
	}
}
