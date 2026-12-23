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
	PreferRule  bool   `json:"preferRule"`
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
	Mode             string                   `json:"mode"`
	Model            string                   `json:"model"`
	ChannelName      string                   `json:"channelName"`
	FallbackNotice   string                   `json:"fallbackNotice,omitempty"`
	RootCause        string                   `json:"rootCause"`
	Category         string                   `json:"category"`
	Severity         string                   `json:"severity"`
	Confidence       string                   `json:"confidence"`
	Evidence         []string                 `json:"evidence"`
	DevActions       []string                 `json:"devActions"`
	SuggestedStatus  string                   `json:"suggestedStatus"`
	SuggestedReply   string                   `json:"suggestedReply"`
	EvidenceMarkdown string                   `json:"evidenceMarkdown,omitempty"`
	CheckedSignals   BugReportAITriageSignals `json:"checkedSignals"`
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

	bundle := collectBugTriageEvidence(report, strings.TrimSpace(input.Instruction))
	evidenceMD := buildBugTriageEvidenceMarkdown(report, bundle)

	if input.PreferRule {
		result := runRuleBasedBugTriage(report, bundle)
		result.EvidenceMarkdown = evidenceMD
		return result, nil
	}

	channel, modelName, err := selectBugTriageChannel(admin, input.Model, input.ChannelID)
	if err != nil {
		result := runRuleBasedBugTriage(report, bundle)
		result.FallbackNotice = "当前未配置可用文本模型 API，已自动使用内置规则引擎结合后端真实日志完成排查（无需外部 API）。"
		result.EvidenceMarkdown = evidenceMD
		return result, nil
	}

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
		fallback := runRuleBasedBugTriage(report, bundle)
		fallback.FallbackNotice = "外部文本模型调用失败（" + truncateBugText(err.Error(), 120) + "），已自动降级为内置规则引擎排查。"
		fallback.EvidenceMarkdown = evidenceMD
		return fallback, nil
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
		fallback := runRuleBasedBugTriage(report, bundle)
		fallback.FallbackNotice = "外部文本模型返回异常（" + truncateBugText(errMsg.Error(), 120) + "），已自动降级为内置规则引擎排查。"
		fallback.EvidenceMarkdown = evidenceMD
		return fallback, nil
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
		fallback := runRuleBasedBugTriage(report, bundle)
		fallback.FallbackNotice = "外部文本模型返回内容为空，已自动降级为内置规则引擎排查。"
		fallback.EvidenceMarkdown = evidenceMD
		return fallback, nil
	}

	result := parseBugTriageModelOutput(content, report.Status)
	result.Mode = "llm"
	result.Model = modelName
	result.ChannelName = channel.Name
	result.CheckedSignals = bundle.Signals
	result.EvidenceMarkdown = evidenceMD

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

func runRuleBasedBugTriage(report model.BugReport, bundle bugTriageEvidenceBundle) BugReportAITriageResult {
	combinedParts := []string{
		report.Title,
		report.Description,
		report.Diagnosis,
		report.DiagnosticsJSON,
		bundle.AdminInstruction,
	}
	for _, task := range bundle.RecentCanvasTasks {
		if s, ok := task["error"].(string); ok && s != "" {
			combinedParts = append(combinedParts, s)
		}
		if s, ok := task["model"].(string); ok && s != "" {
			combinedParts = append(combinedParts, s)
		}
	}
	for _, logItem := range bundle.RecentAILogs {
		if s, ok := logItem["error"].(string); ok && s != "" {
			combinedParts = append(combinedParts, s)
		}
	}
	combined := strings.Join(combinedParts, "\n")
	lower := strings.ToLower(combined)

	channelMode := ""
	imageModel := ""
	if bundle.SubmitterConfig != nil {
		if v, ok := bundle.SubmitterConfig["channelMode"].(string); ok {
			channelMode = strings.TrimSpace(v)
		}
		if v, ok := bundle.SubmitterConfig["imageModel"].(string); ok {
			imageModel = strings.TrimSpace(v)
		}
	}
	if channelMode == "" && strings.Contains(lower, `"channelmode":"local"`) {
		channelMode = "local"
	} else if channelMode == "" && strings.Contains(lower, `"channelmode":"remote"`) {
		channelMode = "remote"
	}

	evidence := make([]string, 0, 8)
	if channelMode != "" {
		modeText := "个人本地渠道（local）"
		if channelMode == "remote" {
			modeText = "平台公共渠道（remote）"
		}
		if imageModel != "" {
			evidence = append(evidence, "提交人当前使用 "+modeText+"，默认生图模型："+imageModel)
		} else {
			evidence = append(evidence, "提交人当前使用 "+modeText)
		}
	}

	var failedTasks []string
	var lastFailedChannel, lastFailedModel, lastFailedEndpoint, lastFailedErr string
	for _, task := range bundle.RecentCanvasTasks {
		errText, _ := task["error"].(string)
		statusText, _ := task["status"].(string)
		if strings.TrimSpace(errText) == "" && !strings.EqualFold(statusText, "failed") {
			continue
		}
		m, _ := task["model"].(string)
		ch, _ := task["channelName"].(string)
		ep, _ := task["endpoint"].(string)
		if lastFailedErr == "" {
			lastFailedChannel, lastFailedModel, lastFailedEndpoint, lastFailedErr = ch, m, ep, errText
		}
		failedTasks = append(failedTasks, strings.TrimSpace(m)+" / "+firstNonEmpty(ch, "未知渠道")+" ("+firstNonEmpty(ep, "-")+") -> "+truncateBugText(errText, 120))
		if len(failedTasks) >= 3 {
			break
		}
	}
	for _, item := range failedTasks {
		evidence = append(evidence, "画布失败任务："+item)
	}

	hasGenSuccess, hasChatFail := false, false
	for _, logItem := range bundle.RecentAILogs {
		ep, _ := logItem["endpoint"].(string)
		errText, _ := logItem["error"].(string)
		st, _ := logItem["status"].(int)
		if ep == "/images/generations" && st >= 200 && st < 400 && strings.TrimSpace(errText) == "" {
			hasGenSuccess = true
		}
		if ep == "/chat/completions" && (st >= 400 || strings.TrimSpace(errText) != "") {
			hasChatFail = true
		}
	}
	if hasGenSuccess && hasChatFail {
		evidence = append(evidence, "近期 AI 日志呈现明显分化：文生图（/images/generations）成功，带参考图编辑（/chat/completions）失败")
	}

	hasMusic404 := strings.Contains(lower, "/music") && strings.Contains(lower, "404")
	if hasMusic404 {
		evidence = append(evidence, "诊断附带的 HTTP 404 GET /music 属于旧版顶部导航预取未上线页面产生的噪音，不影响生图主链路")
	}

	result := BugReportAITriageResult{
		Mode:           "rule",
		Model:          "内置规则引擎（免 API）",
		ChannelName:    "本地自动取证",
		CheckedSignals: bundle.Signals,
	}

	// 1. 上游渠道余额 / 积分不足
	if strings.Contains(lower, "insufficient credits") || strings.Contains(lower, "insufficient_quota") || strings.Contains(lower, "insufficient balance") || strings.Contains(lower, "算力点不足") {
		isLocal := channelMode != "remote" && !strings.Contains(lower, "算力点不足")
		targetModel := firstNonEmpty(lastFailedModel, imageModel, "当前生图模型")
		targetChannel := firstNonEmpty(lastFailedChannel, "上游模型渠道")
		if isLocal {
			result.Category = "上游渠道余额不足"
			result.Severity = "medium"
			result.Confidence = "high"
			result.SuggestedStatus = "in_progress"
			result.RootCause = "报错 `insufficient credits` 由上游模型渠道（" + targetChannel + "，模型 " + targetModel + "）直接返回；提交人当前为个人本地渠道（local），确认系该个人渠道账户积分/余额不足（或二次带图/高分辨率预扣额度高于当前余量），非画布本地算力扣除。"
			result.DevActions = []string{
				"确认提交人在对应上游平台（如 grsai / APIMart）检查个人 API Key 剩余积分并充值。",
				"若提交人确认余额充足且「全新文生图正常、仅带参考图二次生成仍报 insufficient credits」，进一步核对 `/chat/completions` 与 `/images/generations` 的清晰度档位（1K/2K/4K）与渠道扣费差异。",
			}
			extraStep := ""
			if strings.Contains(combined, "二次") || strings.Contains(combined, "再生成") || lastFailedEndpoint == "/chat/completions" {
				extraStep = "\n2. 充值后重试，或先在画布新建节点试一次**全新文生图**对比：若全新文生图也报同样错误，即可确认是账户余额不足；若全新文生图正常、仅用生成结果再生成仍报错，请告知当前清晰度/张数设置我们继续核查。"
			} else {
				extraStep = "\n2. 充值后刷新页面重试即可；如切换其他有余额渠道也可立即恢复使用。"
			}
			musicNote := ""
			if hasMusic404 {
				musicNote = "\n\n（诊断中附带的 `/music` 404 为历史导航预取噪音，新版已清理，不影响生图。）"
			}
			result.SuggestedReply = "你好，已排查工单诊断与调用记录，报错节点（" + targetModel + "）返回的 `insufficient credits` 来自上游模型渠道（" + targetChannel + "）的**账户积分/余额不足**提示，当前你使用的是个人本地渠道配置。\n\n请按以下步骤核查：\n1. 登录上游渠道后台确认当前 API Key 对应的剩余积分/余额是否足够单次扣费（高分辨率 2K/4K 或一次多张会预扣更多额度）；" + extraStep + musicNote
		} else {
			result.Category = "平台算力点不足"
			result.Severity = "low"
			result.Confidence = "high"
			result.SuggestedStatus = "in_progress"
			result.RootCause = "提交人当前使用平台公共渠道，账号剩余算力点不足以覆盖本次模型调用费用。"
			result.DevActions = []string{"在管理后台「用户管理」查看该用户剩余算力点并按需补充额度。"}
			result.SuggestedReply = "你好，当前账号使用公共渠道的剩余算力点不足，请联系管理员补充额度，或切换为个人本地渠道后重试。"
		}
		evidence = append(evidence, "命中余额不足特征错误："+firstNonEmpty(lastFailedErr, "insufficient credits"))
		result.Evidence = evidence
		return result
	}

	// 2. 4K / 2K / 1K 清晰度或尺寸固定不生效
	if (strings.Contains(lower, "4k") || strings.Contains(lower, "2k") || strings.Contains(lower, "1k") || strings.Contains(combined, "分辨率") || strings.Contains(combined, "清晰度") || strings.Contains(combined, "尺寸")) &&
		(strings.Contains(lower, "nano-banana") || strings.Contains(lower, "nanobanana") || strings.Contains(combined, "画布") || strings.Contains(combined, "生图")) {
		matchedFixes := matchChangelogItems(bundle.UnreleasedChanges, "nano-banana", "4k", "2k", "清晰度", "尺寸", "w×h")
		for _, fix := range matchedFixes {
			evidence = append(evidence, "命中 Unreleased 已修复记录："+fix)
		}
		result.Category = "已修复待部署/强刷验证"
		result.Severity = "medium"
		result.Confidence = "high"
		result.SuggestedStatus = "resolved"
		result.RootCause = "此前 `nano-banana`（含 `nano-banana-3` / `nanobanana3`）未完整透传 2K/4K 清晰度参数（`image_size`/`image_config`），且图像设置面板切质量档位时下方 W×H 未同步联动，导致出图固定停在 1K。该问题已在代码库修复并更新至 Unreleased。"
		result.DevActions = []string{
			"确认线上服务已重新构建并重启至最新提交（包含 e173886、aaff6db 及 3ca67c4）。",
			"通知提交人按 Ctrl+Shift+R 强刷浏览器后复测 2K/4K 档位切换与出图分辨率。",
		}
		musicNote := ""
		if hasMusic404 {
			musicNote = "\n3. 附带的 `/music` 404 预取噪音已一并清理。"
		}
		result.SuggestedReply = "你好，该问题已定位并修复：\n1. 已补齐 `nano-banana-3`（含 `nanobanana3`）文生图与图生图的 2K/4K 清晰度与比例参数透传，并修复图像设置面板切换 1K/2K/4K 质量档位时下方 W×H 尺寸联动；\n2. 请按 `Ctrl + Shift + R` 强制刷新页面后重新选择「中 · 2K」或「高 · 4K」（或 `16:9(2k)` / `16:9(4k)` 预设）再生成验证。" + musicNote
		result.Evidence = evidence
		return result
	}

	// 3. 刷新页面丢画布 / 图片 / 会话
	if (strings.Contains(combined, "刷新") || strings.Contains(combined, "重开")) &&
		(strings.Contains(combined, "丢失") || strings.Contains(combined, "没了") || strings.Contains(combined, "空白") || strings.Contains(combined, "清空")) {
		matchedFixes := matchChangelogItems(bundle.UnreleasedChanges, "刷新", "丢失", "快照备份")
		for _, fix := range matchedFixes {
			evidence = append(evidence, "命中 Unreleased 已修复记录："+fix)
		}
		result.Category = "已修复待部署/强刷验证"
		result.Severity = "high"
		result.Confidence = "high"
		result.SuggestedStatus = "resolved"
		result.RootCause = "此前前端刷新存在登录态未就绪覆写及卸载前未及时落盘的问题，已在最新代码中修复并补齐服务端画布自动快照备份（`canvas-backups`）。"
		result.DevActions = []string{
			"确认线上已部署含 `e173886` / `bc5cf0a` 的版本。",
			"如用户需要找回历史画布，可从服务端数据库同级 `canvas-backups/<用户>/<项目ID>/snapshots/` 导入历史 JSON。",
		}
		result.SuggestedReply = "你好，刷新丢画布/图片/会话的问题已在新版修复，并新增了服务端自动快照备份。请按 `Ctrl + Shift + R` 强制刷新页面后复测；若需要找回此前丢失的画布，请提供画布名称或项目 ID，我们可从服务端快照目录协助恢复。"
		result.Evidence = evidence
		return result
	}

	// 4. 鉴权 / API Key 无效
	if strings.Contains(lower, "invalid api key") || strings.Contains(lower, "incorrect api key") || strings.Contains(lower, "unauthorized") || strings.Contains(lower, "status 401") || strings.Contains(lower, "http 401") || strings.Contains(lower, "403") {
		result.Category = "渠道凭据/鉴权异常"
		result.Severity = "medium"
		result.Confidence = "medium"
		result.SuggestedStatus = "in_progress"
		result.RootCause = "日志或诊断中出现 401/403 鉴权失败特征，通常为当前模型渠道的 API Key 无效、过期、无该模型权限或账号登录态过期。"
		result.DevActions = []string{
			"核对失败调用对应的模型渠道与模型权限，确认 API Key 未过期且无多余空格。",
			"若为画布自身接口 401，请引导用户重新登录刷新 Token。",
		}
		result.SuggestedReply = "你好，经排查本次报错属于渠道鉴权失败（401/403）。请在右上角「配置」中核对当前生图/文本渠道的 API Key 是否正确、未过期且已开通对应模型权限；若提示未登录请重新登录后重试。"
		result.Evidence = evidence
		return result
	}

	// 5. 网络超时 / 上游 5xx
	if strings.Contains(lower, "timeout") || strings.Contains(lower, "请求超时") || strings.Contains(lower, "econnreset") || strings.Contains(lower, "502") || strings.Contains(lower, "503") || strings.Contains(lower, "504") {
		result.Category = "上游接口超时/网络波动"
		result.Severity = "medium"
		result.Confidence = "medium"
		result.SuggestedStatus = "in_progress"
		result.RootCause = "上游模型服务响应超时或返回 502/503/504 网关异常，属于上游渠道瞬时拥堵或网络链路波动。"
		result.DevActions = []string{
			"查看「AI 调用日志」中对应渠道的耗时与状态码，确认是否为上游渠道整体波动。",
			"如持续超时，建议临时切换备用渠道或降低单次并发张数/分辨率。",
		}
		result.SuggestedReply = "你好，经查对应请求在上游模型服务侧发生超时或 5xx 网关波动。建议稍后重试，或降低单次并发张数/切换备用渠道；如果持续复现，请告知具体时间和所用模型我们继续跟进。"
		result.Evidence = evidence
		return result
	}

	// 6. 通用兜底
	result.Category = "待补充信息/进一步排查"
	result.Severity = "medium"
	result.Confidence = "low"
	result.SuggestedStatus = "in_progress"
	if lastFailedErr != "" {
		result.RootCause = "已在后端画布任务中定位到提交人近期失败记录（模型 " + firstNonEmpty(lastFailedModel, "-") + "，渠道 " + firstNonEmpty(lastFailedChannel, "-") + "，报错：" + truncateBugText(lastFailedErr, 180) + "），建议结合上述日志进一步核对参数与渠道配置。"
		result.SuggestedReply = "你好，已收到你的反馈并查到近期失败记录（模型：" + firstNonEmpty(lastFailedModel, "当前模型") + "，报错：" + truncateBugText(lastFailedErr, 140) + "）。我们正在进一步排查定位，麻烦补充下操作步骤和当前渠道设置，有进展会第一时间更新。"
	} else {
		result.RootCause = "已自动收集工单诊断与提交人近期日志（AI 日志 " + formatCount(bundle.Signals.AILogCount) + " 条、失败 " + formatCount(bundle.Signals.FailedAILogCount) + " 条；画布任务 " + formatCount(bundle.Signals.CanvasTaskCount) + " 条），暂未命中单一高置信故障模式，建议结合「脱敏取证包」或配置文本模型进一步深度分析。"
		result.SuggestedReply = "你好，已收到反馈并完成初步自检排查。为加快定位，麻烦补充复现步骤、使用的具体模型名称及报错截图/时间点，我们确认后立即处理。"
	}
	result.DevActions = []string{
		"点击「复制脱敏取证包」交给外部 AI 助手或对照「AI 调用日志」查看完整请求与响应细节。",
		"如需在后台直接启用大模型深度分析，可在右上角「配置」中任选配置一个文本模型渠道（如 DeepSeek）。",
	}
	result.Evidence = evidence
	return result
}

func matchChangelogItems(changes []string, keywords ...string) []string {
	var matched []string
	for _, item := range changes {
		lower := strings.ToLower(item)
		for _, kw := range keywords {
			if strings.Contains(lower, strings.ToLower(kw)) {
				matched = append(matched, item)
				break
			}
		}
		if len(matched) >= 3 {
			break
		}
	}
	return matched
}

func formatCount(n int) string {
	if n <= 0 {
		return "0"
	}
	buf := [20]byte{}
	pos := len(buf)
	for n > 0 {
		pos--
		buf[pos] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[pos:])
}

func buildBugTriageEvidenceMarkdown(report model.BugReport, bundle bugTriageEvidenceBundle) string {
	encoded, _ := json.MarshalIndent(bundle, "", "  ")
	var b strings.Builder
	b.WriteString("## 无限画布工单脱敏取证包\n\n")
	b.WriteString("- 工单编号：" + report.ID + "\n")
	b.WriteString("- 标题：" + report.Title + "\n")
	b.WriteString("- 提交人：" + firstNonEmpty(report.UserDisplayName, "未登录用户") + "\n")
	b.WriteString("- 提交时间：" + report.CreatedAt + "\n")
	b.WriteString("- 页面：" + firstNonEmpty(report.PageURL, "-") + "\n\n")
	b.WriteString("请基于以下脱敏取证 JSON 分析根因并起草给用户的中文回复：\n\n```json\n")
	b.WriteString(truncateBugText(string(encoded), 12000))
	b.WriteString("\n```\n")
	return b.String()
}
