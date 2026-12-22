package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/tigerowo/infinite-canvas/config"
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

func TestBugReportAdminReplyAndUserVisibility(t *testing.T) {
	if config.Cfg.DatabaseDSN == "" {
		config.Cfg.StorageDriver = "sqlite"
		config.Cfg.DatabaseDSN = ":memory:"
	}
	userA := &model.AuthUser{ID: newID("u"), Username: "alice", DisplayName: "爱丽丝", Role: model.UserRoleUser}
	userB := &model.AuthUser{ID: newID("u"), Username: "bob", DisplayName: "鲍勃", Role: model.UserRoleUser}
	admin := model.AuthUser{ID: newID("u"), Username: "admin", DisplayName: "管理员", Role: model.UserRoleAdmin}

	created, err := SubmitBugReport(context.Background(), userA, SubmitBugReportInput{
		Category:    "canvas",
		Title:       "生图节点报错",
		Description: "点击生成后一直转圈",
		DiagnosticsJSON: `{"debug":true}`,
	})
	if err != nil {
		t.Fatalf("SubmitBugReport failed: %v", err)
	}
	t.Cleanup(func() { _ = DeleteBugReport(created.ID) })

	if created.Status != "open" {
		t.Fatalf("expected initial status open, got %s", created.Status)
	}
	reply := "已定位是通道超时，刚已更新修复，请刷新重试。"
	updated, err := UpdateBugReport(created.ID, admin, "resolved", &reply)
	if err != nil {
		t.Fatalf("UpdateBugReport failed: %v", err)
	}
	if updated.Status != "resolved" || updated.AdminReply != reply || updated.RepliedBy != "管理员" || updated.RepliedAt == "" {
		t.Fatalf("unexpected updated report: %+v", updated)
	}

	mineA, err := ListMyBugReports(userA.ID, model.Query{Page: 1, PageSize: 20})
	if err != nil || len(mineA.Items) != 1 || mineA.Items[0].AdminReply != reply || mineA.Items[0].DiagnosticsJSON != "" {
		t.Fatalf("unexpected userA bug list: %+v err=%v", mineA, err)
	}
	mineB, err := ListMyBugReports(userB.ID, model.Query{Page: 1, PageSize: 20})
	if err != nil || len(mineB.Items) != 0 {
		t.Fatalf("expected userB not to see userA ticket, got: %+v err=%v", mineB, err)
	}
}
