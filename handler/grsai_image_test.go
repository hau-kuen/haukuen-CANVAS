package handler

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
)

func TestIsGrsaiNanoBananaImageChannel(t *testing.T) {
	ch := model.ModelChannel{Protocol: "openai", BaseURL: "https://api.grsai.ai"}
	if !isGrsaiNanoBananaImageChannel(ch, "nano-banana-3") {
		t.Fatal("expected api.grsai.ai + nano-banana-3 to match")
	}
	if !isGrsaiNanoBananaImageChannel(model.ModelChannel{Protocol: "openai", BaseURL: "https://grsai.dakka.com.cn"}, "nanobanana3") {
		t.Fatal("expected grsai.dakka.com.cn + nanobanana3 to match")
	}
	if isGrsaiNanoBananaImageChannel(ch, "deepseek-chat") {
		t.Fatal("expected non-nano-banana text model not to match")
	}
	if isGrsaiNanoBananaImageChannel(model.ModelChannel{Protocol: "openai", BaseURL: "https://api.openai.com"}, "nano-banana-3") {
		t.Fatal("expected non-grsai openai base url not to match")
	}
	if isGrsaiNanoBananaImageChannel(model.ModelChannel{Protocol: "apimart", BaseURL: "https://api.grsai.ai"}, "nano-banana-3") {
		t.Fatal("expected non-openai protocol not to match")
	}
}

func TestNormalizeGrsaiImageBody_ChatEdit4K(t *testing.T) {
	// 复现陈伟镇工单 bug-32d4bd74：/chat/completions 带 image_config 4K + 3:4 + 参考图
	chatReq := map[string]any{
		"model": "nano-banana-3",
		"image_config": map[string]any{
			"aspect_ratio": "3:4",
			"image_size":   "4K",
		},
		"modalities": []string{"image", "text"},
		"messages": []any{
			map[string]any{
				"role": "user",
				"content": []any{
					map[string]any{"type": "text", "text": "移除掉人物跟文字"},
					map[string]any{
						"type":      "image_url",
						"image_url": map[string]any{"url": "data:image/png;base64,iVBORw0KGgo="},
					},
				},
			},
		},
		"stream": false,
	}
	raw, _ := json.Marshal(chatReq)

	encoded, ct, err := normalizeGrsaiImageBody(raw, "application/json", "nano-banana-3")
	if err != nil {
		t.Fatalf("normalize failed: %v", err)
	}
	if ct != "application/json" {
		t.Fatalf("expected application/json, got %q", ct)
	}

	var got map[string]any
	if err := json.Unmarshal(encoded, &got); err != nil {
		t.Fatalf("unmarshal normalized body: %v", err)
	}
	if got["model"] != "nano-banana-3" {
		t.Fatalf("unexpected model: %v", got["model"])
	}
	if got["prompt"] != "移除掉人物跟文字" {
		t.Fatalf("unexpected prompt: %v", got["prompt"])
	}
	if got["aspectRatio"] != "3:4" {
		t.Fatalf("expected aspectRatio=3:4, got %v", got["aspectRatio"])
	}
	if got["imageSize"] != "4K" {
		t.Fatalf("expected imageSize=4K, got %v", got["imageSize"])
	}
	if got["webHook"] != "-1" {
		t.Fatalf("expected webHook=-1, got %v", got["webHook"])
	}
	urls, _ := got["urls"].([]any)
	if len(urls) != 1 || urls[0] != "data:image/png;base64,iVBORw0KGgo=" {
		t.Fatalf("expected urls with reference image, got %v", got["urls"])
	}
}

func TestNormalizeGrsaiImageBody_TextToImageAndMultipartEdit(t *testing.T) {
	// 文生图：通过 size=2160x3840 推算 9:16 + 4K
	genRaw := []byte(`{"model":"nano-banana-pro","prompt":"sport shoe kv","size":"2160x3840","quality":"medium"}`)
	encoded, _, err := normalizeGrsaiImageBody(genRaw, "application/json", "nano-banana-pro")
	if err != nil {
		t.Fatalf("normalize gen failed: %v", err)
	}
	var genGot map[string]any
	_ = json.Unmarshal(encoded, &genGot)
	if genGot["aspectRatio"] != "9:16" || genGot["imageSize"] != "4K" {
		t.Fatalf("expected 9:16 + 4K, got aspectRatio=%v imageSize=%v", genGot["aspectRatio"], genGot["imageSize"])
	}
	if _, hasURLs := genGot["urls"]; hasURLs {
		t.Fatalf("expected no urls for text-to-image, got %v", genGot["urls"])
	}

	// Multipart 图生图
	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)
	_ = writer.WriteField("model", "nano-banana-3")
	_ = writer.WriteField("prompt", "换纯白背景")
	_ = writer.WriteField("quality", "high")
	_ = writer.WriteField("size", "4:3")
	part, _ := writer.CreateFormFile("image", "ref.png")
	_, _ = part.Write([]byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A})
	_ = writer.Close()

	mpEncoded, _, err := normalizeGrsaiImageBody(buf.Bytes(), writer.FormDataContentType(), "nano-banana-3")
	if err != nil {
		t.Fatalf("normalize multipart failed: %v", err)
	}
	var mpGot map[string]any
	_ = json.Unmarshal(mpEncoded, &mpGot)
	if mpGot["aspectRatio"] != "4:3" || mpGot["imageSize"] != "4K" {
		t.Fatalf("expected 4:3 + 4K, got %v", mpGot)
	}
	urls, _ := mpGot["urls"].([]any)
	if len(urls) != 1 || !strings.HasPrefix(urls[0].(string), "data:image/png;base64,") {
		t.Fatalf("expected data:image/png base64 url, got %v", mpGot["urls"])
	}
}

func TestCopyGrsaiImageResponse_PollSuccessAndFailure(t *testing.T) {
	pollCalls := 0
	mockGrsai := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/draw/result" {
			t.Fatalf("unexpected poll path: %s", r.URL.Path)
		}
		pollCalls++
		w.Header().Set("Content-Type", "application/json")
		if pollCalls == 1 {
			_, _ = w.Write([]byte(`{"code":0,"msg":"success","data":{"id":"task-4k","status":"running","progress":40}}`))
			return
		}
		_, _ = w.Write([]byte(`{"code":0,"msg":"success","data":{"id":"task-4k","status":"succeeded","progress":100,"results":[{"url":"https://cdn.example.com/4k-output.png"}]}}`))
	}))
	defer mockGrsai.Close()

	channel := model.ModelChannel{
		ID:       "grsai",
		Name:     "grsai",
		Protocol: "openai",
		BaseURL:  mockGrsai.URL,
		APIKey:   "test-key",
	}
	req := httptest.NewRequest(http.MethodPost, mockGrsai.URL+"/v1/draw/nano-banana", nil)
	submitResp := &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(strings.NewReader(`{"code":0,"msg":"success","data":{"id":"task-4k"}}`)),
	}
	rec := httptest.NewRecorder()
	failedCalled := false
	handled := copyGrsaiImageResponse(rec, submitResp, req, channel, aiLogContext{
		Endpoint: "/chat/completions",
		Model:    "nano-banana-3",
		Channel:  channel,
	}, func() { failedCalled = true })
	if !handled {
		t.Fatal("expected copyGrsaiImageResponse to handle draw/nano-banana response")
	}
	if failedCalled {
		t.Fatal("expected onFailure not called on success")
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "https://cdn.example.com/4k-output.png") {
		t.Fatalf("expected output url in response, got %s", rec.Body.String())
	}
	// 验证 canvas_task 解析器能正确提取出图 URL
	urls, _, _, err := imageURLsFromAIResponse(rec.Body.Bytes(), "application/json", false, true)
	if err != nil || len(urls) != 1 || urls[0] != "https://cdn.example.com/4k-output.png" {
		t.Fatalf("canvas imageURLsFromAIResponse failed: urls=%v err=%v", urls, err)
	}
	// 验证 /chat/completions 返回不会在 content 里重复写 markdown 图片，避免前端 parseChatImagesPayload 产出重复图
	var chatPayload struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
				Images  []struct {
					ImageURL struct {
						URL string `json:"url"`
					} `json:"image_url"`
				} `json:"images"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &chatPayload); err != nil {
		t.Fatalf("unmarshal chat payload failed: %v", err)
	}
	if len(chatPayload.Choices) != 1 || chatPayload.Choices[0].Message.Content != "" || len(chatPayload.Choices[0].Message.Images) != 1 {
		t.Fatalf("unexpected chat choices format (must avoid duplicate images): %s", rec.Body.String())
	}

	// 验证上游返回 insufficient credits 时触发退费与中文提示
	errResp := &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(strings.NewReader(`{"code":-1,"msg":"insufficient credits"}`)),
	}
	errRec := httptest.NewRecorder()
	refunded := false
	copyGrsaiImageResponse(errRec, errResp, req, channel, aiLogContext{
		Endpoint: "/images/generations",
		Model:    "nano-banana-3",
		Channel:  channel,
	}, func() { refunded = true })
	if !refunded {
		t.Fatal("expected onFailure refund on insufficient credits")
	}
	if errRec.Code < 400 || !strings.Contains(errRec.Body.String(), "上游模型渠道余额/积分不足") {
		t.Fatalf("expected formatted error, got code=%d body=%s", errRec.Code, errRec.Body.String())
	}
}
