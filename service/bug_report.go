package service

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/smtp"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

type SubmitBugReportInput struct {
	Category        string
	Title           string
	Description     string
	Contact         string
	Diagnosis       string
	DiagnosticsJSON string
	PageURL         string
}

var (
	secretBearerPattern = regexp.MustCompile(`(?i)\bBearer\s+[A-Za-z0-9._\-]{8,}`)
	secretKeyPattern    = regexp.MustCompile(`\b(?:sk|rk|pk|ghp|gho|xoxb|xoxp)-[A-Za-z0-9_\-]{12,}\b`)
	secretFieldPattern  = regexp.MustCompile(`(?i)("?(?:api[_-]?key|token|password|secret|authorization|cookie)"?\s*[:=]\s*"?)([^",\s\}]{6,})("?)`)
)

func SanitizeBugReportText(raw string) string {
	text := strings.TrimSpace(raw)
	if text == "" {
		return ""
	}
	text = secretBearerPattern.ReplaceAllString(text, "Bearer [REDACTED]")
	text = secretKeyPattern.ReplaceAllString(text, "[REDACTED_KEY]")
	text = secretFieldPattern.ReplaceAllString(text, "${1}[REDACTED]${3}")
	return text
}

func truncateBugText(text string, maxRunes int) string {
	runes := []rune(text)
	if len(runes) <= maxRunes {
		return text
	}
	return string(runes[:maxRunes]) + "...(truncated)"
}

func currentAppVersion() string {
	data, err := os.ReadFile("VERSION")
	if err != nil {
		return "unknown"
	}
	v := strings.TrimSpace(string(data))
	if v == "" {
		return "unknown"
	}
	return v
}

func GetBugReportDiagnostics(user *model.AuthUser) model.BugReportDiagnosticsResponse {
	resp := model.BugReportDiagnosticsResponse{
		ServerOK:    true,
		AppVersion:  currentAppVersion(),
		ReportEmail: strings.TrimSpace(config.Cfg.BugReportToEmail),
	}
	resp.Channels.Webhook = strings.TrimSpace(config.Cfg.BugReportWebhookURL) != ""
	resp.Channels.SMTP = strings.TrimSpace(config.Cfg.BugReportSMTPHost) != "" && strings.TrimSpace(config.Cfg.BugReportToEmail) != ""

	db, err := repository.DB()
	if err == nil && db != nil {
		if sqlDB, err := db.DB(); err == nil && sqlDB.Ping() == nil {
			resp.DBOK = true
		}
	}

	if user != nil && user.ID != "" && user.Role != "guest" {
		if logs, err := repository.ListRecentFailedAICallLogs(user.ID, 8); err == nil {
			items := make([]model.BugReportServerErrorItem, 0, len(logs))
			for _, item := range logs {
				items = append(items, model.BugReportServerErrorItem{
					ID:         item.ID,
					Endpoint:   item.Endpoint,
					Method:     item.Method,
					Model:      item.Model,
					Status:     item.Status,
					DurationMs: item.DurationMs,
					Error:      truncateBugText(SanitizeBugReportText(item.Error), 300),
					CreatedAt:  item.CreatedAt,
				})
			}
			resp.RecentServerErrors = items
		}
	}
	if resp.RecentServerErrors == nil {
		resp.RecentServerErrors = []model.BugReportServerErrorItem{}
	}
	return resp
}

func SubmitBugReport(ctx context.Context, user *model.AuthUser, input SubmitBugReportInput) (model.BugReport, error) {
	description := truncateBugText(SanitizeBugReportText(input.Description), 4000)
	if description == "" {
		return model.BugReport{}, safeMessageError{message: "请先填写你遇到的 BUG 描述"}
	}
	title := truncateBugText(SanitizeBugReportText(input.Title), 160)
	if title == "" {
		title = truncateBugText(strings.Split(description, "\n")[0], 48)
	}
	category := strings.TrimSpace(input.Category)
	if category == "" {
		category = "general"
	}
	report := model.BugReport{
		ID:              newID("bug"),
		Category:        truncateBugText(category, 48),
		Title:           title,
		Description:     description,
		Contact:         truncateBugText(SanitizeBugReportText(input.Contact), 160),
		Diagnosis:       truncateBugText(SanitizeBugReportText(input.Diagnosis), 4000),
		DiagnosticsJSON: truncateBugText(SanitizeBugReportText(input.DiagnosticsJSON), 48000),
		AppVersion:      currentAppVersion(),
		PageURL:         truncateBugText(SanitizeBugReportText(input.PageURL), 480),
		Status:          "open",
		CreatedAt:       now(),
		UpdatedAt:       now(),
	}
	if user != nil && user.ID != "" {
		report.UserID = user.ID
		report.UserDisplayName = strings.TrimSpace(user.DisplayName)
		if report.UserDisplayName == "" {
			report.UserDisplayName = user.Username
		}
	} else {
		report.UserDisplayName = "未登录用户"
	}

	var notes []string
	notifyCtx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()

	if webhookURL := strings.TrimSpace(config.Cfg.BugReportWebhookURL); webhookURL != "" {
		if err := sendBugReportWebhook(notifyCtx, webhookURL, report); err != nil {
			notes = append(notes, "webhook:failed")
		} else {
			notes = append(notes, "webhook:sent")
		}
	}
	if strings.TrimSpace(config.Cfg.BugReportSMTPHost) != "" && strings.TrimSpace(config.Cfg.BugReportToEmail) != "" {
		if err := sendBugReportEmail(report); err != nil {
			notes = append(notes, "email:failed")
		} else {
			notes = append(notes, "email:sent")
		}
	}
	if len(notes) == 0 {
		report.NotifyStatus = "saved_only"
	} else {
		report.NotifyStatus = strings.Join(notes, ",")
	}

	if err := repository.CreateBugReport(report); err != nil {
		return model.BugReport{}, err
	}
	return report, nil
}

func ListBugReports(q model.Query, status ...string) (model.BugReportList, error) {
	statusFilter := ""
	if len(status) > 0 {
		statusFilter = strings.TrimSpace(status[0])
	}
	return repository.ListBugReports(q, statusFilter, "")
}

func ListMyBugReports(userID string, q model.Query) (model.BugReportList, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return model.BugReportList{}, safeMessageError{message: "请先登录"}
	}
	list, err := repository.ListBugReports(q, "", userID)
	if err != nil {
		return model.BugReportList{}, err
	}
	for i := range list.Items {
		list.Items[i].DiagnosticsJSON = ""
	}
	return list, nil
}

func UpdateBugReport(id string, admin model.AuthUser, status string, adminReply *string) (model.BugReport, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return model.BugReport{}, safeMessageError{message: "缺少工单 ID"}
	}
	item, ok, err := repository.GetBugReportByID(id)
	if err != nil {
		return model.BugReport{}, err
	}
	if !ok {
		return model.BugReport{}, safeMessageError{message: "工单不存在"}
	}
	nextStatus := strings.TrimSpace(status)
	if nextStatus != "" {
		switch nextStatus {
		case "open", "in_progress", "resolved", "closed":
			item.Status = nextStatus
		default:
			return model.BugReport{}, safeMessageError{message: "无效的工单状态"}
		}
	}
	if adminReply != nil {
		cleaned := truncateBugText(strings.TrimSpace(*adminReply), 4000)
		item.AdminReply = cleaned
		if cleaned != "" {
			replier := strings.TrimSpace(admin.DisplayName)
			if replier == "" {
				replier = strings.TrimSpace(admin.Username)
			}
			if replier == "" {
				replier = "管理员"
			}
			item.RepliedBy = replier
			item.RepliedAt = now()
		}
	}
	item.UpdatedAt = now()
	return repository.UpdateBugReport(item)
}

func DeleteBugReport(id string) error {
	if strings.TrimSpace(id) == "" {
		return safeMessageError{message: "缺少报告 ID"}
	}
	return repository.DeleteBugReport(strings.TrimSpace(id))
}

func formatBugReportMarkdown(report model.BugReport) string {
	var b strings.Builder
	b.WriteString(fmt.Sprintf("## [BUG %s] %s\n", report.ID, report.Title))
	b.WriteString(fmt.Sprintf("- **提交人**：%s", report.UserDisplayName))
	if report.Contact != "" {
		b.WriteString(fmt.Sprintf("（%s）", report.Contact))
	}
	b.WriteString("\n")
	b.WriteString(fmt.Sprintf("- **分类 / 版本**：%s / %s\n", report.Category, report.AppVersion))
	if report.PageURL != "" {
		b.WriteString(fmt.Sprintf("- **页面**：%s\n", report.PageURL))
	}
	b.WriteString(fmt.Sprintf("- **时间**：%s\n\n", report.CreatedAt))
	b.WriteString("### 用户描述\n")
	b.WriteString(report.Description + "\n\n")
	if report.Diagnosis != "" {
		b.WriteString("### 程序自检定位\n")
		b.WriteString(report.Diagnosis + "\n")
	}
	return b.String()
}

func buildBugWebhookPayload(webhookURL string, report model.BugReport) ([]byte, error) {
	lower := strings.ToLower(webhookURL)
	md := formatBugReportMarkdown(report)
	switch {
	case strings.Contains(lower, "feishu.cn") || strings.Contains(lower, "larksuite.com"):
		return json.Marshal(map[string]any{
			"msg_type": "text",
			"content":  map[string]string{"text": md},
		})
	case strings.Contains(lower, "dingtalk.com"):
		return json.Marshal(map[string]any{
			"msgtype": "markdown",
			"markdown": map[string]string{
				"title": fmt.Sprintf("[BUG] %s", report.Title),
				"text":  md,
			},
		})
	case strings.Contains(lower, "weixin.qq.com"):
		return json.Marshal(map[string]any{
			"msgtype":  "markdown",
			"markdown": map[string]string{"content": md},
		})
	default:
		return json.Marshal(map[string]any{
			"event":    "bug_report",
			"report":   report,
			"markdown": md,
		})
	}
}

func sendBugReportWebhook(ctx context.Context, webhookURL string, report model.BugReport) error {
	payload, err := buildBugWebhookPayload(webhookURL, report)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, webhookURL, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	client := &http.Client{Timeout: 6 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	if resp.StatusCode >= 400 {
		return fmt.Errorf("webhook status %d", resp.StatusCode)
	}
	return nil
}

func sendBugReportEmail(report model.BugReport) error {
	host := strings.TrimSpace(config.Cfg.BugReportSMTPHost)
	port := config.Cfg.BugReportSMTPPort
	if port <= 0 {
		port = 465
	}
	user := strings.TrimSpace(config.Cfg.BugReportSMTPUser)
	pass := config.Cfg.BugReportSMTPPass
	from := strings.TrimSpace(config.Cfg.BugReportSMTPFrom)
	if from == "" {
		from = user
	}
	toRaw := strings.TrimSpace(config.Cfg.BugReportToEmail)
	if host == "" || from == "" || toRaw == "" {
		return fmt.Errorf("smtp not configured")
	}
	var recipients []string
	for _, part := range strings.Split(toRaw, ",") {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			recipients = append(recipients, trimmed)
		}
	}
	if len(recipients) == 0 {
		return fmt.Errorf("no recipients")
	}

	subject := fmt.Sprintf("[Haukuen CANVAS BUG] %s (%s)", report.Title, report.ID)
	encodedSubject := "=?UTF-8?B?" + base64.StdEncoding.EncodeToString([]byte(subject)) + "?="
	bodyText := formatBugReportMarkdown(report)
	if report.DiagnosticsJSON != "" {
		bodyText += "\n---\n完整脱敏诊断 JSON：\n" + truncateBugText(report.DiagnosticsJSON, 12000) + "\n"
	}
	msg := strings.Join([]string{
		"From: " + from,
		"To: " + strings.Join(recipients, ", "),
		"Subject: " + encodedSubject,
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=UTF-8",
		"Content-Transfer-Encoding: base64",
		"",
		base64.StdEncoding.EncodeToString([]byte(bodyText)),
	}, "\r\n")

	addr := net.JoinHostPort(host, strconv.Itoa(port))
	var auth smtp.Auth
	if user != "" {
		auth = smtp.PlainAuth("", user, pass, host)
	}
	if port == 465 {
		conn, err := tls.DialWithDialer(&net.Dialer{Timeout: 6 * time.Second}, "tcp", addr, &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12})
		if err != nil {
			return err
		}
		client, err := smtp.NewClient(conn, host)
		if err != nil {
			_ = conn.Close()
			return err
		}
		defer client.Close()
		if auth != nil {
			if err := client.Auth(auth); err != nil {
				return err
			}
		}
		if err := client.Mail(from); err != nil {
			return err
		}
		for _, rcpt := range recipients {
			if err := client.Rcpt(rcpt); err != nil {
				return err
			}
		}
		wc, err := client.Data()
		if err != nil {
			return err
		}
		if _, err := wc.Write([]byte(msg)); err != nil {
			_ = wc.Close()
			return err
		}
		if err := wc.Close(); err != nil {
			return err
		}
		return client.Quit()
	}
	return smtp.SendMail(addr, auth, from, recipients, []byte(msg))
}
