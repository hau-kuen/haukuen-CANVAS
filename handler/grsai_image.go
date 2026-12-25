package handler

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"mime"
	"mime/multipart"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

// grsai nano-banana 官方生图/图生图协议：
// POST {base}/v1/draw/nano-banana（支持 imageSize: 1K/2K/4K、aspectRatio、urls 参考图、webHook: "-1"）
// POST {base}/v1/draw/result（轮询 {"id": "..."} 获取 results[].url）
// 注意：grsai 的 OpenAI 兼容 /v1/chat/completions 与 /v1/images/generations 会忽略 image_config.image_size，
// 始终只返回 1K（约 912x1128），必须经 /v1/draw/nano-banana 才能输出真实 2K/4K 原图。

const (
	grsaiNanoBananaDrawPath   = "/draw/nano-banana"
	grsaiNanoBananaResultPath = "/draw/result"
)

func isGrsaiNanoBananaImageChannel(channel model.ModelChannel, modelName string) bool {
	if !isGrsaiBaseURL(channel.BaseURL) {
		return false
	}
	protocol := strings.TrimSpace(strings.ToLower(channel.Protocol))
	if protocol != "" && protocol != service.ModelChannelProtocolOpenAI {
		return false
	}
	return isNanoBananaModelName(modelName)
}

func isGrsaiNanoBananaImageEndpoint(endpoint string) bool {
	switch strings.TrimSpace(endpoint) {
	case "/images/generations", "/images/edits", "/chat/completions":
		return true
	default:
		return false
	}
}

func isGrsaiBaseURL(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false
	}
	if !strings.Contains(trimmed, "://") {
		trimmed = "https://" + trimmed
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	return host == "grsai.ai" ||
		strings.HasSuffix(host, ".grsai.ai") ||
		host == "grsai.com" ||
		strings.HasSuffix(host, ".grsai.com") ||
		host == "grsai.dakka.com.cn" ||
		strings.HasSuffix(host, ".grsai.dakka.com.cn")
}

func isNanoBananaModelName(modelName string) bool {
	lower := strings.ToLower(strings.TrimSpace(modelName))
	return strings.Contains(lower, "nano-banana") || strings.Contains(lower, "nanobanana")
}

func normalizeGrsaiImageBody(body []byte, contentType string, modelName string) ([]byte, string, error) {
	payload, urlsFromFiles, err := readGrsaiImagePayload(body, contentType)
	if err != nil {
		return body, contentType, err
	}

	finalModel := strings.TrimSpace(modelName)
	if finalModel == "" {
		finalModel = strings.TrimSpace(toStringSafe(payload["model"]))
	}

	prompt, messageURLs := extractGrsaiPromptAndMessageURLs(payload)
	if prompt == "" {
		return body, contentType, errors.New("缺少生图提示词")
	}

	aspectRatio, imageSize := resolveGrsaiImageDimensions(payload, finalModel)
	urls := collectGrsaiReferenceURLs(payload, messageURLs, urlsFromFiles)

	out := map[string]any{
		"model":        finalModel,
		"prompt":       prompt,
		"aspectRatio":  firstNonEmpty(aspectRatio, "auto"),
		"webHook":      "-1",
		"shutProgress": false,
	}
	if imageSize != "" {
		out["imageSize"] = imageSize
	}
	if len(urls) > 0 {
		out["urls"] = urls
	}

	encoded, err := json.Marshal(out)
	if err != nil {
		return body, contentType, err
	}
	return encoded, "application/json", nil
}

func readGrsaiImagePayload(body []byte, contentType string) (map[string]any, []string, error) {
	if !strings.HasPrefix(strings.ToLower(contentType), "multipart/form-data") {
		payload := map[string]any{}
		if len(bytes.TrimSpace(body)) > 0 {
			if err := json.Unmarshal(body, &payload); err != nil {
				return nil, nil, err
			}
		}
		return payload, nil, nil
	}

	_, params, err := mime.ParseMediaType(contentType)
	if err != nil {
		return nil, nil, err
	}
	form, err := multipart.NewReader(bytes.NewReader(body), params["boundary"]).ReadForm(64 << 20)
	if err != nil {
		return nil, nil, err
	}
	defer form.RemoveAll()

	payload := map[string]any{}
	for key, values := range form.Value {
		if len(values) == 0 {
			continue
		}
		if len(values) == 1 {
			payload[key] = strings.TrimSpace(values[0])
		} else {
			payload[key] = values
		}
	}

	fileURLs := make([]string, 0)
	for _, headers := range form.File {
		for _, header := range headers {
			file, openErr := header.Open()
			if openErr != nil {
				continue
			}
			raw, readErr := io.ReadAll(io.LimitReader(file, 32<<20))
			_ = file.Close()
			if readErr != nil || len(raw) == 0 {
				continue
			}
			mimeType := strings.TrimSpace(header.Header.Get("Content-Type"))
			if mimeType == "" || mimeType == "application/octet-stream" {
				mimeType = http.DetectContentType(raw)
			}
			if !strings.HasPrefix(strings.ToLower(mimeType), "image/") {
				mimeType = "image/png"
			}
			fileURLs = append(fileURLs, "data:"+mimeType+";base64,"+base64.StdEncoding.EncodeToString(raw))
		}
	}
	return payload, fileURLs, nil
}

func extractGrsaiPromptAndMessageURLs(payload map[string]any) (string, []string) {
	prompt := strings.TrimSpace(toStringSafe(payload["prompt"]))
	var urls []string

	messages, ok := payload["messages"].([]any)
	if !ok || len(messages) == 0 {
		return prompt, urls
	}

	var systemParts []string
	var userTextParts []string
	for _, item := range messages {
		msg, ok := item.(map[string]any)
		if !ok {
			continue
		}
		role := strings.ToLower(strings.TrimSpace(toStringSafe(msg["role"])))
		content := msg["content"]
		switch typed := content.(type) {
		case string:
			text := strings.TrimSpace(typed)
			if text == "" {
				continue
			}
			if role == "system" {
				systemParts = append(systemParts, text)
			} else if role == "user" || role == "" {
				userTextParts = append(userTextParts, text)
			}
		case []any:
			for _, partRaw := range typed {
				part, ok := partRaw.(map[string]any)
				if !ok {
					continue
				}
				partType := strings.ToLower(strings.TrimSpace(toStringSafe(part["type"])))
				if partType == "text" || partType == "input_text" {
					if text := strings.TrimSpace(toStringSafe(part["text"])); text != "" {
						if role == "system" {
							systemParts = append(systemParts, text)
						} else {
							userTextParts = append(userTextParts, text)
						}
					}
					continue
				}
				if partType == "image_url" || partType == "input_image" {
					if imgObj, ok := part["image_url"].(map[string]any); ok {
						if u := strings.TrimSpace(toStringSafe(imgObj["url"])); u != "" {
							urls = append(urls, u)
						}
					} else if u := strings.TrimSpace(toStringSafe(part["image_url"])); u != "" {
						urls = append(urls, u)
					}
				}
			}
		}
	}

	if prompt == "" {
		allParts := append(systemParts, userTextParts...)
		prompt = strings.TrimSpace(strings.Join(allParts, "\n"))
	}
	return prompt, urls
}

func collectGrsaiReferenceURLs(payload map[string]any, messageURLs []string, fileURLs []string) []string {
	seen := map[string]bool{}
	result := make([]string, 0, len(messageURLs)+len(fileURLs))
	add := func(raw string) {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" || seen[trimmed] {
			return
		}
		if strings.HasPrefix(trimmed, "http://") || strings.HasPrefix(trimmed, "https://") || strings.HasPrefix(trimmed, "data:image/") {
			seen[trimmed] = true
			result = append(result, trimmed)
		}
	}

	for _, key := range []string{"urls", "image_urls", "images", "image"} {
		for _, v := range grsaiPayloadStrings(payload[key]) {
			add(v)
		}
	}
	for _, u := range messageURLs {
		add(u)
	}
	for _, u := range fileURLs {
		add(u)
	}
	return result
}

func resolveGrsaiImageDimensions(payload map[string]any, modelName string) (string, string) {
	imageConfig, _ := payload["image_config"].(map[string]any)
	if imageConfig == nil {
		imageConfig, _ = payload["imageConfig"].(map[string]any)
	}

	rawAspect := firstNonEmpty(
		toStringSafe(imageConfig["aspect_ratio"]),
		toStringSafe(imageConfig["aspectRatio"]),
		toStringSafe(payload["aspectRatio"]),
		toStringSafe(payload["aspect_ratio"]),
	)
	rawSize := strings.TrimSpace(toStringSafe(payload["size"]))
	aspectRatio := normalizeGrsaiImageAspectRatio(firstNonEmpty(rawAspect, rawSize))

	explicitTier := normalizeGrsaiImageSizeTier(firstNonEmpty(
		toStringSafe(imageConfig["image_size"]),
		toStringSafe(imageConfig["imageSize"]),
		toStringSafe(payload["imageSize"]),
		toStringSafe(payload["image_size"]),
		toStringSafe(payload["resolution"]),
	))
	qualityTier := normalizeGrsaiImageSizeTier(toStringSafe(payload["quality"]))
	pixelTier := grsaiTierFromPixelSize(rawSize)

	rank := map[string]int{"1K": 1, "2K": 2, "4K": 3}
	imageSize := explicitTier
	for _, candidate := range []string{qualityTier, pixelTier} {
		if candidate != "" && rank[candidate] > rank[imageSize] {
			imageSize = candidate
		}
	}

	// 旧版 1 代 nano-banana / nano-banana-fast 不支持 2K/4K 时不强传高档位
	lowerModel := strings.ToLower(strings.TrimSpace(modelName))
	supportsHighRes := strings.Contains(lowerModel, "pro") ||
		strings.Contains(lowerModel, "2") ||
		strings.Contains(lowerModel, "3")
	if !supportsHighRes && imageSize != "" && imageSize != "1K" {
		imageSize = "1K"
	}

	return aspectRatio, imageSize
}

func normalizeGrsaiImageSizeTier(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "4k", "high", "ultra":
		return "4K"
	case "2k", "medium", "hd":
		return "2K"
	case "1k", "low", "standard":
		return "1K"
	default:
		return ""
	}
}

func grsaiTierFromPixelSize(raw string) string {
	w, h, ok := parsePixelDimensions(raw)
	if !ok {
		return ""
	}
	longSide := max(w, h)
	if longSide >= 3500 || w*h >= 8_000_000 {
		return "4K"
	}
	if longSide >= 1700 {
		return "2K"
	}
	return ""
}

func normalizeGrsaiImageAspectRatio(raw string) string {
	trimmed := strings.TrimSpace(strings.ToLower(raw))
	if trimmed == "" || trimmed == "auto" {
		return "auto"
	}
	if strings.Contains(trimmed, ":") {
		parts := strings.Split(trimmed, ":")
		if len(parts) == 2 {
			w, err1 := strconv.Atoi(strings.TrimSpace(parts[0]))
			h, err2 := strconv.Atoi(strings.TrimSpace(parts[1]))
			if err1 == nil && err2 == nil && w > 0 && h > 0 {
				return fmt.Sprintf("%d:%d", w, h)
			}
		}
	}
	w, h, ok := parsePixelDimensions(trimmed)
	if !ok {
		return "auto"
	}
	target := float64(w) / float64(h)
	candidates := []struct {
		label string
		ratio float64
	}{
		{"1:1", 1},
		{"3:2", 1.5},
		{"2:3", 2.0 / 3.0},
		{"4:3", 4.0 / 3.0},
		{"3:4", 3.0 / 4.0},
		{"4:5", 4.0 / 5.0},
		{"5:4", 5.0 / 4.0},
		{"16:9", 16.0 / 9.0},
		{"9:16", 9.0 / 16.0},
		{"21:9", 21.0 / 9.0},
	}
	best := candidates[0]
	bestDiff := math.Abs(best.ratio - target)
	for _, cand := range candidates[1:] {
		if diff := math.Abs(cand.ratio - target); diff < bestDiff {
			best = cand
			bestDiff = diff
		}
	}
	return best.label
}

func parsePixelDimensions(raw string) (int, int, bool) {
	lower := strings.ToLower(strings.TrimSpace(raw))
	parts := strings.Split(lower, "x")
	if len(parts) != 2 {
		return 0, 0, false
	}
	w, err1 := strconv.Atoi(strings.TrimSpace(parts[0]))
	h, err2 := strconv.Atoi(strings.TrimSpace(parts[1]))
	if err1 != nil || err2 != nil || w <= 0 || h <= 0 {
		return 0, 0, false
	}
	return w, h, true
}

func copyGrsaiImageResponse(w http.ResponseWriter, response *http.Response, request *http.Request, channel model.ModelChannel, logContext aiLogContext, onFailure func()) bool {
	if !strings.Contains(request.URL.Path, grsaiNanoBananaDrawPath) {
		return false
	}

	payload, _ := io.ReadAll(io.LimitReader(response.Body, 4<<20))
	taskID, directURLs, errMsg := parseGrsaiDrawSubmitResponse(payload, response.Header.Get("Content-Type"))
	if errMsg != "" {
		if onFailure != nil {
			onFailure()
		}
		writeGrsaiImageError(w, response.StatusCode, formatUpstreamAIErrorMessage(errMsg), logContext)
		return true
	}
	if len(directURLs) > 0 {
		writeGrsaiImageSuccess(w, http.StatusOK, directURLs, logContext)
		return true
	}
	if taskID == "" {
		if onFailure != nil {
			onFailure()
		}
		writeGrsaiImageError(w, http.StatusBadGateway, "grsai 生图任务提交成功但未返回任务 ID", logContext)
		return true
	}

	imageURLs, pollErr := pollGrsaiDrawResult(request, channel, taskID)
	if pollErr != "" {
		if onFailure != nil {
			onFailure()
		}
		writeGrsaiImageError(w, http.StatusBadGateway, formatUpstreamAIErrorMessage(pollErr), logContext)
		return true
	}
	writeGrsaiImageSuccess(w, http.StatusOK, imageURLs, logContext)
	return true
}

func parseGrsaiDrawSubmitResponse(payload []byte, contentType string) (string, []string, string) {
	// 兼容部分镜像忽略 webHook:"-1" 直接返回 SSE 流的情况
	if isServerSentEventResponse(payload, contentType) {
		events, err := parseServerSentJSONEvents(payload)
		if err != nil {
			return "", nil, err.Error()
		}
		for i := len(events) - 1; i >= 0; i-- {
			encoded, _ := json.Marshal(events[i].data)
			taskID, urls, errMsg := parseGrsaiDrawJSON(encoded)
			if errMsg != "" || len(urls) > 0 || taskID != "" {
				return taskID, urls, errMsg
			}
		}
		return "", nil, "grsai 生图流式响应未包含结果"
	}
	return parseGrsaiDrawJSON(payload)
}

func parseGrsaiDrawJSON(payload []byte) (string, []string, string) {
	var envelope struct {
		Code          *int            `json:"code"`
		Msg           string          `json:"msg"`
		Message       string          `json:"message"`
		ID            string          `json:"id"`
		Status        string          `json:"status"`
		FailureReason string          `json:"failure_reason"`
		Error         any             `json:"error"`
		Results       []grsaiImageRes `json:"results"`
		Data          json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(payload, &envelope); err != nil {
		return "", nil, fmt.Sprintf("解析 grsai 响应失败: %v", err)
	}
	if envelope.Code != nil && *envelope.Code != 0 {
		msg := firstNonEmpty(envelope.Msg, envelope.Message, grsaiErrorMessage(envelope.Error), fmt.Sprintf("grsai 请求失败 (code=%d)", *envelope.Code))
		return "", nil, msg
	}

	// 若有 data 对象，优先从 data 解包
	if len(envelope.Data) > 0 && envelope.Data[0] == '{' {
		var inner struct {
			ID            string          `json:"id"`
			Status        string          `json:"status"`
			FailureReason string          `json:"failure_reason"`
			Error         any             `json:"error"`
			Results       []grsaiImageRes `json:"results"`
		}
		if json.Unmarshal(envelope.Data, &inner) == nil {
			if strings.EqualFold(inner.Status, "failed") || strings.EqualFold(inner.Status, "error") {
				return "", nil, firstNonEmpty(inner.FailureReason, grsaiErrorMessage(inner.Error), envelope.Msg, "grsai 生图任务失败")
			}
			if urls := extractGrsaiResultURLs(inner.Results); len(urls) > 0 {
				return inner.ID, urls, ""
			}
			if strings.TrimSpace(inner.ID) != "" {
				return strings.TrimSpace(inner.ID), nil, ""
			}
		}
	}

	if strings.EqualFold(envelope.Status, "failed") || strings.EqualFold(envelope.Status, "error") {
		return "", nil, firstNonEmpty(envelope.FailureReason, grsaiErrorMessage(envelope.Error), envelope.Msg, "grsai 生图任务失败")
	}
	if urls := extractGrsaiResultURLs(envelope.Results); len(urls) > 0 {
		return strings.TrimSpace(envelope.ID), urls, ""
	}
	if msg := firstNonEmpty(envelope.FailureReason, grsaiErrorMessage(envelope.Error)); msg != "" {
		return "", nil, msg
	}
	return strings.TrimSpace(envelope.ID), nil, ""
}

type grsaiImageRes struct {
	URL    string `json:"url"`
	Base64 string `json:"base64"`
}

func extractGrsaiResultURLs(results []grsaiImageRes) []string {
	urls := make([]string, 0, len(results))
	for _, r := range results {
		if u := strings.TrimSpace(r.URL); u != "" {
			urls = append(urls, u)
		} else if b64 := strings.TrimSpace(r.Base64); b64 != "" {
			if strings.HasPrefix(b64, "data:image/") {
				urls = append(urls, b64)
			} else {
				urls = append(urls, "data:image/png;base64,"+b64)
			}
		}
	}
	return urls
}

func pollGrsaiDrawResult(request *http.Request, channel model.ModelChannel, taskID string) ([]string, string) {
	pollURL := service.BuildModelChannelURL(channel, grsaiNanoBananaResultPath)
	reqPayload, _ := json.Marshal(map[string]string{"id": taskID})

	transientFailures := 0
	for attempt := 0; attempt < 300; attempt++ {
		if attempt > 0 {
			select {
			case <-request.Context().Done():
				return nil, request.Context().Err().Error()
			case <-time.After(2 * time.Second):
			}
		}

		pollReq, err := http.NewRequestWithContext(request.Context(), http.MethodPost, pollURL, bytes.NewReader(reqPayload))
		if err != nil {
			return nil, err.Error()
		}
		service.SetModelChannelAuthHeader(pollReq, channel)
		pollReq.Header.Set("Content-Type", "application/json")

		resp, err := service.HTTPClientForChannel(channel).Do(pollReq)
		if err != nil {
			if request.Context().Err() != nil {
				return nil, request.Context().Err().Error()
			}
			transientFailures++
			if transientFailures <= 3 {
				continue
			}
			return nil, err.Error()
		}
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
		_ = resp.Body.Close()

		if resp.StatusCode >= http.StatusInternalServerError {
			transientFailures++
			if transientFailures <= 3 {
				continue
			}
			return nil, readUpstreamAIErrorMessage(body, resp.StatusCode)
		}
		transientFailures = 0

		if resp.StatusCode >= http.StatusBadRequest {
			return nil, readUpstreamAIErrorMessage(body, resp.StatusCode)
		}

		urls, done, errMsg := readGrsaiDrawPollBody(body)
		if errMsg != "" {
			return nil, errMsg
		}
		if done {
			if len(urls) == 0 {
				return nil, "grsai 生图任务已完成但未返回图片地址"
			}
			return urls, ""
		}
	}
	return nil, "grsai 生图任务轮询超时"
}

func readGrsaiDrawPollBody(payload []byte) ([]string, bool, string) {
	var envelope struct {
		Code          *int            `json:"code"`
		Msg           string          `json:"msg"`
		Message       string          `json:"message"`
		Status        string          `json:"status"`
		Progress      float64         `json:"progress"`
		FailureReason string          `json:"failure_reason"`
		Error         any             `json:"error"`
		Results       []grsaiImageRes `json:"results"`
		Data          json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(payload, &envelope); err != nil {
		return nil, false, err.Error()
	}
	if envelope.Code != nil && *envelope.Code != 0 {
		return nil, false, firstNonEmpty(envelope.Msg, envelope.Message, grsaiErrorMessage(envelope.Error), fmt.Sprintf("grsai 查询任务失败 (code=%d)", *envelope.Code))
	}

	status := envelope.Status
	progress := envelope.Progress
	failureReason := envelope.FailureReason
	errVal := envelope.Error
	results := envelope.Results

	if len(envelope.Data) > 0 && envelope.Data[0] == '{' {
		var inner struct {
			Status        string          `json:"status"`
			Progress      float64         `json:"progress"`
			FailureReason string          `json:"failure_reason"`
			Error         any             `json:"error"`
			Results       []grsaiImageRes `json:"results"`
		}
		if json.Unmarshal(envelope.Data, &inner) == nil {
			status = firstNonEmpty(inner.Status, status)
			if inner.Progress > 0 {
				progress = inner.Progress
			}
			failureReason = firstNonEmpty(inner.FailureReason, failureReason)
			if inner.Error != nil {
				errVal = inner.Error
			}
			if len(inner.Results) > 0 {
				results = inner.Results
			}
		}
	}

	urls := extractGrsaiResultURLs(results)
	switch strings.ToLower(strings.TrimSpace(status)) {
	case "succeeded", "success", "completed", "complete", "done":
		return urls, true, ""
	case "failed", "error", "cancelled", "canceled":
		return nil, false, firstNonEmpty(failureReason, grsaiErrorMessage(errVal), envelope.Msg, "grsai 生图任务失败")
	default:
		if len(urls) > 0 && progress >= 100 {
			return urls, true, ""
		}
		return nil, false, ""
	}
}

func writeGrsaiImageSuccess(w http.ResponseWriter, statusCode int, imageURLs []string, logContext aiLogContext) {
	dataItems := make([]map[string]any, 0, len(imageURLs))
	for _, u := range imageURLs {
		dataItems = append(dataItems, map[string]any{"url": u})
	}

	var converted map[string]any
	if logContext.Endpoint == "/chat/completions" {
		// 注意：前端 parseChatImagesPayload 会同时提取 message.images 与 message.content 中的 markdown 图片且不去重，
		// 因此仅写入 message.images、保持 content 为空，避免 /image 生图工作区同一张图被重复解析出 2 张。
		chatImages := make([]map[string]any, 0, len(imageURLs))
		for _, u := range imageURLs {
			chatImages = append(chatImages, map[string]any{
				"type":      "image_url",
				"image_url": map[string]any{"url": u},
			})
		}
		converted = map[string]any{
			"id":      fmt.Sprintf("grsai-%d", time.Now().UnixNano()),
			"object":  "chat.completion",
			"created": time.Now().Unix(),
			"model":   logContext.Model,
			"data":    dataItems,
			"choices": []map[string]any{
				{
					"index": 0,
					"message": map[string]any{
						"role":    "assistant",
						"content": "",
						"images":  chatImages,
					},
					"finish_reason": "stop",
				},
			},
		}
	} else {
		converted = map[string]any{
			"created": time.Now().Unix(),
			"data":    dataItems,
		}
	}

	encoded, err := json.Marshal(converted)
	if err != nil {
		writeGrsaiImageError(w, http.StatusInternalServerError, err.Error(), logContext)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(statusCode)
	_, _ = w.Write(encoded)
	saveAIProxyLog(logContext, statusCode, string(encoded), "")
}

func writeGrsaiImageError(w http.ResponseWriter, statusCode int, message string, logContext aiLogContext) {
	if statusCode < http.StatusBadRequest {
		statusCode = http.StatusBadGateway
	}
	body, _ := json.Marshal(map[string]any{
		"error": map[string]any{
			"message": message,
		},
	})
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(statusCode)
	_, _ = w.Write(body)
	saveAIProxyLog(logContext, statusCode, string(body), message)
}
