package service

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

type BugReportAITriageInput struct {
	Instruction string `json:"instruction"`
	Model       string `json:"model"`
	ChannelID   string `json:"channelId"`
}

type BugReportAITriageSignals struct {
	AILogCount            int  `json:"aiLogCount"`
	FailedAILogCount      int  `json:"failedAiLogCount"`
	CanvasTaskCount       int  `json:"canvasTaskCount"`
	FailedCanvasTaskCount int  `json:"failedCanvasTaskCount"`
	RelatedTicketCount    int  `json:"relatedTicketCount"`
	HasUserConfig         bool `json:"hasUserConfig"`
	HasChangelogContext   bool `json:"hasChangelogContext"`
}

type BugReportAITriageResult struct {
	Model           string                   `json:"model"`
	ChannelName     string                   `json:"channelName"`
	RootCause       string                   `json:"rootCause"`
	Category        string                   `json:"category"`
	Severity        string                   `json:"severity"`
	Confidence      string                   `json:"confidence"`
	Evidence        []string                 `json:"evidence"`
	DevActions      []string                 `json:"devActions"`
	SuggestedStatus string                   `json:"suggestedStatus"`
	SuggestedReply  string                   `json:"suggestedReply"`
	CheckedSignals  BugReportAITriageSignals `json:"checkedSignals"`
}

type bugTriageEvidenceBundle struct {
	Ticket             map[string]any           `json:"ticket"`
	Submitter          map[string]any           `json:"submitter,omitempty"`
	SubmitterConfig    map[string]any           `json:"submitterConfig,omitempty"`
	RecentAILogs       []map[string]any         `json:"recentAiLogs,omitempty"`
	RecentCanvasTasks  []map[string]any         `json:"recentCanvasTasks,omitempty"`
	RelatedTickets     []map[string]any         `json:"relatedTickets,omitempty"`
	UnreleasedChanges  []string                 `json:"unreleasedChanges,omitempty"`
	PublicChannels     []map[string]any         `json:"publicChannels,omitempty"`
	AdminInstruction   string                   `json:"adminInstruction,omitempty"`
	Signals            BugReportAITriageSignals `json:"-"`
}

func TriageBugReportWithAI(ctx context.Context, id string, admin model.AuthUser, input BugReportAITriageInput) (BugReportAITriageResult, error) {
	startedAt := time.Now()
	id = strings.TrimSpace(id)
	if id == "" {
		return BugReportAITriageResult{}, safeMessageError{message: "缺少工单 ID"}
	}
	report, ok, err := repository.GetBugReportByID(id)
	if err != nil {
		return BugReportAITriageResult{}, err
	}
	if !ok {
		return BugReportAITriageResult{}, safeMessageError{message: "工单不存在"}
	}

	channel, modelName, err := selectBugTriageChannel(admin, input.Model, input.ChannelID)
	if err != nil {
		return BugReportAITriageResult{}, err
	}

	bundle := collectBugTriageEvidence(report, strings.TrimSpace(input.Instruction))
	messages := buildBugTriageMessages(bundle)

	body, _ := json.Marshal(map[string]any{
		"model":       modelName,
		"messages":    messages,
		"temperature": 0.2,
	})
	upstreamPath := "/chat/completions"
	if IsGeminiChannel(channel) {
		body = GeminiMessagesRequestBody(modelName, messages)
		body, _ = StripGeminiModelField(body, "application/json")
		upstreamPath = GeminiModelActionPath(modelName, "generateContent")
	}

	reqCtx, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()
	httpRequest, err := http.NewRequestWithContext(reqCtx, http.MethodPost, BuildModelChannelURL(channel, upstreamPath), bytes.NewReader(body))
	if err != nil {
		return BugReportAITriageResult{}, err
	}
	SetModelChannelAuthHeader(httpRequest, channel)
	httpRequest.Header.Set("Content-Type", "application/json")

	response, err := HTTPClientForChannel(channel).Do(httpRequest)
	if err != nil {
		SaveAICallLog(AICallLogInput{
			UserID:          admin.ID,
			UserDisplayName: firstNonEmpty(admin.DisplayName, admin.Username),
			Endpoint:        "/admin/bug-reports/ai-triage",
			Method:          http.MethodPost,
			Model:           modelName,
			ChannelID:       channel.ID,
			ChannelName:     channel.Name,
			Status:          0,
			DurationMs:      time.Since(startedAt).Milliseconds(),
			RequestBody:     truncateBugText(SanitizeBugReportText(string(body)), 4000),
			Error:           err.Error(),
		})
		return BugReportAITriageResult{}, safeMessageError{message: "工单 AI Agent 调用失败：" + err.Error()}
	}
	defer response.Body.Close()

	responseBody, _ := io.ReadAll(io.LimitReader(response.Body, 512*1024))
	if response.StatusCode >= http.StatusBadRequest {
		errMsg := readChannelError(string(responseBody), "工单 AI Agent 调用失败")
		SaveAICallLog(AICallLogInput{
			UserID:          admin.ID,
			UserDisplayName: firstNonEmpty(admin.DisplayName, admin.Username),
			Endpoint:        "/admin/bug-reports/ai-triage",
			Method:          http.MethodPost,
			Model:           modelName,
			ChannelID:       channel.ID,
			ChannelName:     channel.Name,
			Status:          response.StatusCode,
			DurationMs:      time.Since(startedAt).Milliseconds(),
			RequestBody:     truncateBugText(SanitizeBugReportText(string(body)), 4000),
			ResponseBody:    truncateBugText(string(responseBody), 4000),
			Error:           errMsg.Error(),
		})
		return BugReportAITriageResult{}, errMsg
	}

	content := extractChatMessage(string(responseBody))
	if IsGeminiChannel(channel) {
		content = GeminiResponseText(responseBody)
	}
	if strings.TrimSpace(content) == "" {
		SaveAICallLog(AICallLogInput{
			UserID:          admin.ID,
			UserDisplayName: firstNonEmpty(admin.DisplayName, admin.Username),
			Endpoint:        "/admin/bug-reports/ai-triage",
			Method:          http.MethodPost,
			Model:           modelName,
			ChannelID:       channel.ID,
			ChannelName:     channel.Name,
			Status:          response.StatusCode,
			DurationMs:      time.Since(startedAt).Milliseconds(),
			RequestBody:     truncateBugText(SanitizeBugReportText(string(body)), 4000),
			ResponseBody:    truncateBugText(string(responseBody), 4000),
			Error:           "模型返回为空",
		})
		return BugReportAITriageResult{}, safeMessageError{message: "工单 AI Agent 返回内容为空，请重试或切换文本模型"}
	}

	result := parseBugTriageModelOutput(content, report.Status)
	result.Model = modelName
	result.ChannelName = channel.Name
	result.CheckedSignals = bundle.Signals

	SaveAICallLog(AICallLogInput{
		UserID:          admin.ID,
		UserDisplayName: firstNonEmpty(admin.DisplayName, admin.Username),
		Endpoint:        "/admin/bug-reports/ai-triage",
		Method:          http.MethodPost,
		Model:           modelName,
		ChannelID:       channel.ID,
		ChannelName:     channel.Name,
		Status:          response.StatusCode,
		DurationMs:      time.Since(startedAt).Milliseconds(),
		RequestBody:     truncateBugText(SanitizeBugReportText(string(body)), 4000),
		ResponseBody:    truncateBugText(string(responseBody), 4000),
	})
	return result, nil
}

func selectBugTriageChannel(admin model.AuthUser, requestedModel string, requestedChannelID string) (model.ModelChannel, string, error) {
	requestedModel = strings.TrimSpace(requestedModel)
	requestedChannelID = strings.TrimSpace(requestedChannelID)

	if admin.ID != "" {
		if ch, modelName, ok := pickUserTextChannel(admin.ID, requestedModel, requestedChannelID); ok {
			return ch, modelName, nil
		}
	}

	settings, err := repository.GetSettings()
	if err == nil {
		normalized := normalizeSettings(settings)
		if ch, modelName, ok := pickPublicTextChannel(normalized, requestedModel, requestedChannelID); ok {
			return ch, modelName, nil
		}
	}

	return model.ModelChannel{}, "", safeMessageError{message: "未找到可用的文本模型渠道，请先在设置中配置 DeepSeek / OpenAI / Gemini 等文本模型"}
}

func isBugTriageCompatibleProtocol(protocol string) bool {
	switch strings.ToLower(strings.TrimSpace(protocol)) {
	case "", "openai", "gemini", "ark", "88api", "tokendance", "mimo":
		return true
	default:
		return false
	}
}

func isLikelyTextModel(modelName string) bool {
	lower := strings.ToLower(strings.TrimSpace(modelName))
	if lower == "" {
		return false
	}
	for _, excluded := range []string{
		"nano-banana", "nanobanana", "gpt-image", "flux", "imagen", "seedream", "z-image", "grok-imagine", "cogview", "glm-image",
		"wan-", "wan2", "kling", "seedance", "veo", "sora", "runway", "minimax-h", "tts", "whisper", "speech", "suno", "soul",
	} {
		if strings.Contains(lower, excluded) {
			return false
		}
	}
	return true
}

func pickUserTextChannel(userID string, requestedModel string, requestedChannelID string) (model.ModelChannel, string, bool) {
	cfg, ok, err := repository.GetUserConfig(userID)
	if err != nil || !ok || strings.TrimSpace(cfg.ModelConfig) == "" {
		return model.ModelChannel{}, "", false
	}
	var parsed struct {
		TextModel     string                       `json:"textModel"`
		TextChannelID string                       `json:"textChannelId"`
		Model         string                       `json:"model"`
		LocalChannels []userLocalModelChannelInput `json:"localChannels"`
	}
	if json.Unmarshal([]byte(cfg.ModelConfig), &parsed) != nil {
		return model.ModelChannel{}, "", false
	}

	buildChannel := func(item userLocalModelChannelInput) (model.ModelChannel, bool) {
		baseURL := strings.TrimSpace(item.BaseURL)
		apiKey := strings.TrimSpace(item.APIKey)
		protocol := strings.ToLower(strings.TrimSpace(item.Protocol))
		if protocol == "" {
			protocol = "openai"
		}
		if baseURL == "" || apiKey == "" || !isBugTriageCompatibleProtocol(protocol) {
			return model.ModelChannel{}, false
		}
		return model.ModelChannel{
			ID:       strings.TrimSpace(item.ID),
			Protocol: protocol,
			Name:     firstNonEmpty(strings.TrimSpace(item.Name), "管理员本地渠道"),
			BaseURL:  baseURL,
			APIKey:   apiKey,
			Models:   userLocalChannelModels(item.Models),
			Timeout:  120,
			Enabled:  true,
		}, true
	}

	preferredID := firstNonEmpty(requestedChannelID, strings.TrimSpace(parsed.TextChannelID))
	preferredModel := firstNonEmpty(requestedModel, strings.TrimSpace(parsed.TextModel))

	if preferredID != "" {
		for _, item := range parsed.LocalChannels {
			if strings.TrimSpace(item.ID) != preferredID {
				continue
			}
			ch, valid := buildChannel(item)
			if !valid {
				continue
			}
			if preferredModel != "" && (len(ch.Models) == 0 || userLocalChannelHasModel(ch.Models, preferredModel)) {
				return ch, preferredModel, true
			}
			for _, m := range ch.Models {
				if isLikelyTextModel(m) {
					return ch, m, true
				}
			}
		}
	}

	if preferredModel != "" {
		for _, item := range parsed.LocalChannels {
			ch, valid := buildChannel(item)
			if !valid {
				continue
			}
			if userLocalChannelHasModel(ch.Models, preferredModel) {
				return ch, preferredModel, true
			}
		}
	}

	for _, item := range parsed.LocalChannels {
		ch, valid := buildChannel(item)
		if !valid {
			continue
		}
		for _, m := range ch.Models {
			if isLikelyTextModel(m) {
				return ch, m, true
			}
		}
	}
	return model.ModelChannel{}, "", false
}

func pickPublicTextChannel(settings model.Settings, requestedModel string, requestedChannelID string) (model.ModelChannel, string, bool) {
	preferredModel := firstNonEmpty(requestedModel, strings.TrimSpace(settings.Public.ModelChannel.DefaultTextModel))
	for _, ch := range settings.Private.Channels {
		if !ch.Enabled || strings.TrimSpace(ch.BaseURL) == "" || strings.TrimSpace(ch.APIKey) == "" || !isBugTriageCompatibleProtocol(ch.Protocol) {
			continue
		}
		if requestedChannelID != "" && ch.ID != requestedChannelID {
			continue
		}
		if preferredModel != "" && (len(ch.Models) == 0 || userLocalChannelHasModel(ch.Models, preferredModel)) {
			return ch, preferredModel, true
		}
	}
	for _, ch := range settings.Private.Channels {
		if !ch.Enabled || strings.TrimSpace(ch.BaseURL) == "" || strings.TrimSpace(ch.APIKey) == "" || !isBugTriageCompatibleProtocol(ch.Protocol) {
			continue
		}
		for _, m := range ch.Models {
			if isLikelyTextModel(m) {
				return ch, m, true
			}
		}
	}
	return model.ModelChannel{}, "", false
}

func collectBugTriageEvidence(report model.BugReport, adminInstruction string) bugTriageEvidenceBundle {
	bundle := bugTriageEvidenceBundle{
		Ticket: map[string]any{
			"id":              report.ID,
			"title":           report.Title,
			"category":        report.Category,
			"status":          report.Status,
			"appVersion":      report.AppVersion,
			"pageUrl":         report.PageURL,
			"createdAt":       report.CreatedAt,
			"userDisplayName": report.UserDisplayName,
			"description":     truncateBugText(SanitizeBugReportText(report.Description), 2000),
			"diagnosis":       truncateBugText(SanitizeBugReportText(report.Diagnosis), 2000),
			"diagnosticsJson": truncateBugText(SanitizeBugReportText(report.DiagnosticsJSON), 6000),
			"existingReply":   truncateBugText(report.AdminReply, 1000),
		},
		AdminInstruction: truncateBugText(adminInstruction, 800),
	}

	if report.UserID != "" {
		if user, ok, err := repository.GetUserByID(report.UserID); err == nil && ok {
			authUser := model.PublicUser(user)
			bundle.Submitter = map[string]any{
				"username":           user.Username,
				"displayName":        user.DisplayName,
				"role":               user.Role,
				"status":             user.Status,
				"credits":            user.Credits,
				"canUseRemoteModels": UserCanUseRemoteModelChannel(authUser),
			}
		}

		if cfg, ok, err := repository.GetUserConfig(report.UserID); err == nil && ok && strings.TrimSpace(cfg.ModelConfig) != "" {
			if summary := summarizeSanitizedUserModelConfig(cfg.ModelConfig); len(summary) > 0 {
				bundle.SubmitterConfig = summary
				bundle.Signals.HasUserConfig = true
			}
		}

		if logs, err := repository.ListRecentUserAICallLogs(report.UserID, 15); err == nil && len(logs) > 0 {
			bundle.Signals.AILogCount = len(logs)
			items := make([]map[string]any, 0, len(logs))
			for _, item := range logs {
				if item.Status >= 400 || strings.TrimSpace(item.Error) != "" {
					bundle.Signals.FailedAILogCount++
				}
				items = append(items, map[string]any{
					"createdAt":   item.CreatedAt,
					"endpoint":    item.Endpoint,
					"model":       item.Model,
					"channelName": item.ChannelName,
					"status":      item.Status,
					"durationMs":  item.DurationMs,
					"credits":     item.Credits,
					"error":       truncateBugText(SanitizeBugReportText(item.Error), 400),
				})
			}
			bundle.RecentAILogs = items
		}

		if tasks, err := repository.ListUserCanvasImageTasks(report.UserID, nil, 10); err == nil && len(tasks) > 0 {
			bundle.Signals.CanvasTaskCount = len(tasks)
			items := make([]map[string]any, 0, len(tasks))
			for _, task := range tasks {
				if strings.EqualFold(task.Status, "failed") || strings.TrimSpace(task.Error) != "" {
					bundle.Signals.FailedCanvasTaskCount++
				}
				items = append(items, map[string]any{
					"createdAt":      task.CreatedAt,
					"status":         task.Status,
					"model":          task.Model,
					"channelName":    task.ChannelName,
					"generationType": task.GenerationType,
					"endpoint":       task.Endpoint,
					"prompt":         truncateBugText(task.Prompt, 120),
					"error":          truncateBugText(SanitizeBugReportText(task.Error), 400),
					"errorDetail":    truncateBugText(SanitizeBugReportText(task.ErrorDetail), 240),
				})
			}
			bundle.RecentCanvasTasks = items
		}

		if related, err := repository.ListBugReports(model.Query{Page: 1, PageSize: 6}, "", report.UserID); err == nil {
			items := make([]map[string]any, 0, len(related.Items))
			for _, item := range related.Items {
				if item.ID == report.ID {
					continue
				}
				items = append(items, map[string]any{
					"id":         item.ID,
					"title":      item.Title,
					"status":     item.Status,
					"createdAt":  item.CreatedAt,
					"adminReply": truncateBugText(item.AdminReply, 200),
				})
				if len(items) >= 5 {
					break
				}
			}
			bundle.RelatedTickets = items
			bundle.Signals.RelatedTicketCount = len(items)
		}
	}

	if changes := readUnreleasedChangelogSummary(15); len(changes) > 0 {
		bundle.UnreleasedChanges = changes
		bundle.Signals.HasChangelogContext = true
	}

	if settings, err := repository.GetSettings(); err == nil {
		normalized := normalizeSettings(settings)
		channels := make([]map[string]any, 0, len(normalized.Private.Channels))
		for _, ch := range normalized.Private.Channels {
			if !ch.Enabled {
				continue
			}
			channels = append(channels, map[string]any{
				"name":       ch.Name,
				"protocol":   ch.Protocol,
				"modelCount": len(ch.Models),
			})
		}
		bundle.PublicChannels = channels
	}

	return bundle
}

func summarizeSanitizedUserModelConfig(raw string) map[string]any {
	var parsed struct {
		ChannelMode   string                       `json:"channelMode"`
		TextModel     string                       `json:"textModel"`
		ImageModel    string                       `json:"imageModel"`
		VideoModel    string                       `json:"videoModel"`
		Size          string                       `json:"size"`
		Quality       string                       `json:"quality"`
		Count         string                       `json:"count"`
		LocalChannels []userLocalModelChannelInput `json:"localChannels"`
	}
	if json.Unmarshal([]byte(raw), &parsed) != nil {
		return nil
	}
	channels := make([]map[string]any, 0, len(parsed.LocalChannels))
	for _, ch := range parsed.LocalChannels {
		channels = append(channels, map[string]any{
			"id":        ch.ID,
			"name":      ch.Name,
			"protocol":  firstNonEmpty(ch.Protocol, "openai"),
			"hasApiKey": strings.TrimSpace(ch.APIKey) != "",
			"models":    ch.Models,
		})
	}
	return map[string]any{
		"channelMode":   parsed.ChannelMode,
		"textModel":     parsed.TextModel,
		"imageModel":    parsed.ImageModel,
		"videoModel":    parsed.VideoModel,
		"size":          parsed.Size,
		"quality":       parsed.Quality,
		"count":         parsed.Count,
		"localChannels": channels,
	}
}

func readUnreleasedChangelogSummary(maxItems int) []string {
	raw, err := os.ReadFile("CHANGELOG.md")
	if err != nil {
		return nil
	}
	lines := strings.Split(string(raw), "\n")
	inUnreleased := false
	items := make([]string, 0, maxItems)
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "## ") {
			if inUnreleased {
				break
			}
			if strings.EqualFold(trimmed, "## Unreleased") {
				inUnreleased = true
			}
			continue
		}
		if !inUnreleased {
			continue
		}
		if strings.HasPrefix(trimmed, "+ ") || strings.HasPrefix(trimmed, "- ") {
			items = append(items, truncateBugText(trimmed, 240))
			if len(items) >= maxItems {
				break
			}
		}
	}
	return items
}

func buildBugTriageMessages(bundle bugTriageEvidenceBundle) []map[string]any {
	evidenceJSON, _ := json.MarshalIndent(bundle, "", "  ")
	systemPrompt := `你是「无限画布」管理后台的资深全栈工单排查 AI Agent。
你的任务是基于提供的工单详情、脱敏诊断 JSON、提交人近期 AI 调用日志、画布任务记录、提交人脱敏渠道配置以及服务端 Unreleased 变更记录，进行客观精准的根因排查，并生成可直接发给用户的专业中文回复草稿。

严格遵守以下规则：
1. 事实导向、禁止编造：只能基于提供的证据得出结论，严格区分「已证实的证据」与「需要进一步确认的假设」。
2. 明确判断问题归因：例如「上游渠道余额/积分不足」「渠道/协议配置问题」「代码缺陷」「代码已修复待重部署/强刷」「网络异常」「信息不足待补充」等。
3. 关注关键特征：
   - 若出现 insufficient credits / insufficient_quota 且提交人 channelMode=local，优先指出是上游个人渠道余额/积分不足；同时核对近期日志对比文生图(/images/generations)与图生图(/chat/completions)是否存在渠道或参数差异。
   - 若出现 HTTP 404 GET /music，说明属于历史导航预取噪音，不影响核心生图。
   - 若工单提交时间早于 Unreleased 中已修复的同类问题，提醒确认线上服务是否已重启部署新包，并让用户强刷浏览器重试。
4. 只返回严格合法的 JSON 对象（不要任何多余说明文字），字段如下：
{
  "rootCause": "一句话核心根因结论 + 简要证据说明（中文）",
  "category": "问题归因标签，如：上游渠道余额不足 / 代码缺陷 / 已修复待部署验证 / 配置问题 / 网络超时 / 待补充信息",
  "severity": "low | medium | high | critical",
  "confidence": "high | medium | low",
  "evidence": ["证据1", "证据2"],
  "devActions": ["给开发/运维的具体核查或处理步骤1", "步骤2"],
  "suggestedStatus": "open | in_progress | resolved | closed",
  "suggestedReply": "给用户的中文回复草稿，礼貌简洁、结论清晰、给出明确下一步操作"
}`

	userPrompt := "请排查以下工单并输出 JSON 结果：\n\n" + string(evidenceJSON)
	return []map[string]any{
		{"role": "system", "content": systemPrompt},
		{"role": "user", "content": userPrompt},
	}
}

func parseBugTriageModelOutput(raw string, fallbackStatus string) BugReportAITriageResult {
	cleaned := extractJSONObject(raw)
	var parsed struct {
		RootCause       string   `json:"rootCause"`
		Category        string   `json:"category"`
		Severity        string   `json:"severity"`
		Confidence      string   `json:"confidence"`
		Evidence        []string `json:"evidence"`
		DevActions      []string `json:"devActions"`
		SuggestedStatus string   `json:"suggestedStatus"`
		SuggestedReply  string   `json:"suggestedReply"`
	}
	if cleaned != "" && json.Unmarshal([]byte(cleaned), &parsed) == nil && (strings.TrimSpace(parsed.RootCause) != "" || strings.TrimSpace(parsed.SuggestedReply) != "") {
		return BugReportAITriageResult{
			RootCause:       strings.TrimSpace(parsed.RootCause),
			Category:        firstNonEmpty(strings.TrimSpace(parsed.Category), "综合排查"),
			Severity:        normalizeTriageSeverity(parsed.Severity),
			Confidence:      normalizeTriageConfidence(parsed.Confidence),
			Evidence:        compactStringSlice(parsed.Evidence),
			DevActions:      compactStringSlice(parsed.DevActions),
			SuggestedStatus: normalizeTriageStatus(parsed.SuggestedStatus, fallbackStatus),
			SuggestedReply:  strings.TrimSpace(parsed.SuggestedReply),
		}
	}

	text := strings.TrimSpace(raw)
	return BugReportAITriageResult{
		RootCause:       truncateBugText(text, 600),
		Category:        "综合排查",
		Severity:        "medium",
		Confidence:      "medium",
		Evidence:        []string{},
		DevActions:      []string{},
		SuggestedStatus: normalizeTriageStatus("", fallbackStatus),
		SuggestedReply:  truncateBugText(text, 2000),
	}
}

func extractJSONObject(raw string) string {
	text := strings.TrimSpace(raw)
	if strings.HasPrefix(text, "```") {
		if idx := strings.Index(text, "\n"); idx >= 0 {
			text = text[idx+1:]
		}
		if end := strings.LastIndex(text, "```"); end >= 0 {
			text = text[:end]
		}
		text = strings.TrimSpace(text)
	}
	start := strings.IndexByte(text, '{')
	end := strings.LastIndexByte(text, '}')
	if start >= 0 && end > start {
		return text[start : end+1]
	}
	return ""
}

func normalizeTriageSeverity(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "low", "medium", "high", "critical":
		return strings.ToLower(strings.TrimSpace(value))
	default:
		return "medium"
	}
}

func normalizeTriageConfidence(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "high", "medium", "low":
		return strings.ToLower(strings.TrimSpace(value))
	default:
		return "medium"
	}
}

func normalizeTriageStatus(value string, fallback string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "open", "in_progress", "resolved", "closed":
		return strings.ToLower(strings.TrimSpace(value))
	}
	switch strings.ToLower(strings.TrimSpace(fallback)) {
	case "open", "in_progress", "resolved", "closed":
		return strings.ToLower(strings.TrimSpace(fallback))
	default:
		return "in_progress"
	}
}

func compactStringSlice(values []string) []string {
	out := make([]string, 0, len(values))
	for _, item := range values {
		if trimmed := strings.TrimSpace(item); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}
