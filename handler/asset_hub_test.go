package handler

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

func makeTinyPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 8, 6))
	for y := 0; y < 6; y++ {
		for x := 0; x < 8; x++ {
			img.Set(x, y, color.RGBA{R: 220, G: 90, B: 40, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	return buf.Bytes()
}

func TestAssetHubBridgeAndAutoSync(t *testing.T) {
	pngBytes := makeTinyPNG(t)

	var (
		mu             sync.Mutex
		capturedHeader http.Header
		capturedMeta   map[string]any
		capturedInboxQ string
	)

	mockHub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/health":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true,"libraryName":"测试团队图库","user":{"id":"u1","username":"alice","displayName":"爱丽丝"}}`))
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/assets":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"items":[{"id":"asset-1","name":"测试鞋图"}],"nextCursor":null,"hasMore":false}`))
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/assets/asset-1/thumb":
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(pngBytes)
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/canvas-projects/inbox":
			mu.Lock()
			capturedInboxQ = r.URL.RawQuery
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"items":[{"id":"push-1","targetProjectId":"__active__","assetIds":["asset-1"],"assets":[{"id":"asset-1","name":"测试鞋图"}],"senderName":"爱丽丝","groupTitle":"推送组"}]}`))
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/assets/upload":
			if err := r.ParseMultipartForm(10 << 20); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			var meta map[string]any
			_ = json.Unmarshal([]byte(r.FormValue("metadata")), &meta)
			mu.Lock()
			capturedHeader = r.Header.Clone()
			capturedMeta = meta
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"asset":{"id":"auto-1","sourceType":"canvas_auto"},"deduplicated":false}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockHub.Close()

	prevCfg := config.Cfg
	config.Cfg.AssetHubURL = mockHub.URL
	config.Cfg.AssetHubPublicURL = "http://192.168.31.69:41600"
	config.Cfg.AssetHubToken = "bridge-secret-token"
	config.Cfg.JWTSecret = "test-jwt-secret"
	defer func() { config.Cfg = prevCfg }()

	alice := model.AuthUser{ID: "u-alice", Username: "alice", DisplayName: "爱丽丝", Role: model.UserRoleUser}

	// 1. 状态接口返回 online + publicUrl + dragToken
	req := httptest.NewRequest(http.MethodGet, "/api/v1/asset-hub/status", nil)
	req = req.WithContext(service.WithUser(req.Context(), alice))
	rec := httptest.NewRecorder()
	AssetHubStatus(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status HTTP=%d body=%s", rec.Code, rec.Body.String())
	}
	var statusResp struct {
		Code int `json:"code"`
		Data struct {
			Enabled     bool   `json:"enabled"`
			Online      bool   `json:"online"`
			PublicURL   string `json:"publicUrl"`
			LibraryName string `json:"libraryName"`
			DragToken   string `json:"dragToken"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &statusResp); err != nil {
		t.Fatalf("decode status: %v", err)
	}
	if !statusResp.Data.Enabled || !statusResp.Data.Online || statusResp.Data.LibraryName != "测试团队图库" || statusResp.Data.DragToken == "" {
		t.Fatalf("unexpected status data: %+v", statusResp.Data)
	}

	// 2. 资产列表附带签名 thumbProxyUrl，且凭签名能正确取到缩略图，篡改签名返回 401
	listReq := httptest.NewRequest(http.MethodGet, "/api/v1/asset-hub/assets?limit=20", nil)
	listReq = listReq.WithContext(service.WithUser(listReq.Context(), alice))
	listRec := httptest.NewRecorder()
	AssetHubAssets(listRec, listReq)
	var listResp struct {
		Data struct {
			Items []struct {
				ID            string `json:"id"`
				ThumbProxyURL string `json:"thumbProxyUrl"`
			} `json:"items"`
		} `json:"data"`
	}
	_ = json.Unmarshal(listRec.Body.Bytes(), &listResp)
	if len(listResp.Data.Items) != 1 || !strings.HasPrefix(listResp.Data.Items[0].ThumbProxyURL, "/api/asset-hub/assets/asset-1/thumb?") {
		t.Fatalf("unexpected thumbProxyUrl: %+v", listResp.Data.Items)
	}

	thumbReq := httptest.NewRequest(http.MethodGet, listResp.Data.Items[0].ThumbProxyURL, nil)
	thumbRec := httptest.NewRecorder()
	AssetHubAssetMedia(thumbRec, thumbReq, "asset-1", "thumb")
	if thumbRec.Code != http.StatusOK || !bytes.Equal(thumbRec.Body.Bytes(), pngBytes) {
		t.Fatalf("signed thumb failed: code=%d len=%d", thumbRec.Code, thumbRec.Body.Len())
	}

	badThumbReq := httptest.NewRequest(http.MethodGet, listResp.Data.Items[0].ThumbProxyURL+"tampered", nil)
	badThumbRec := httptest.NewRecorder()
	AssetHubAssetMedia(badThumbRec, badThumbReq, "asset-1", "thumb")
	if badThumbRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for tampered sig, got %d", badThumbRec.Code)
	}

	// 3. 收件箱查询透传 projectId 与 includeActive
	inboxReq := httptest.NewRequest(http.MethodGet, "/api/v1/asset-hub/inbox?projectId=proj-99", nil)
	inboxReq = inboxReq.WithContext(service.WithUser(inboxReq.Context(), alice))
	inboxRec := httptest.NewRecorder()
	AssetHubInbox(inboxRec, inboxReq)
	if inboxRec.Code != http.StatusOK || !strings.Contains(inboxRec.Body.String(), "push-1") {
		t.Fatalf("inbox failed: code=%d body=%s", inboxRec.Code, inboxRec.Body.String())
	}
	mu.Lock()
	if !strings.Contains(capturedInboxQ, "projectId=proj-99") || !strings.Contains(capturedInboxQ, "includeActive=1") {
		t.Fatalf("unexpected inbox query: %s", capturedInboxQ)
	}
	mu.Unlock()

	// 4. 跨窗拉图 CORS 与 dragToken 严格拦截非法 Origin / 非法 Token
	badOriginReq := httptest.NewRequest(http.MethodGet, "/api/asset-hub/drag-blob/f1?token="+statusResp.Data.DragToken, nil)
	badOriginReq.Header.Set("Origin", "http://evil.example.com")
	badOriginRec := httptest.NewRecorder()
	AssetHubDragBlob(badOriginRec, badOriginReq, "f1")
	if badOriginRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for evil origin, got %d", badOriginRec.Code)
	}

	badTokenReq := httptest.NewRequest(http.MethodGet, "/api/asset-hub/drag-blob/f1?token=wrong", nil)
	badTokenReq.Header.Set("Origin", "http://192.168.31.69:41600")
	badTokenRec := httptest.NewRecorder()
	AssetHubDragBlob(badTokenRec, badTokenReq, "f1")
	if badTokenRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for wrong token, got %d", badTokenRec.Code)
	}

	optReq := httptest.NewRequest(http.MethodOptions, "/api/asset-hub/drag-blob/f1", nil)
	optReq.Header.Set("Origin", "http://192.168.31.69:41600")
	optRec := httptest.NewRecorder()
	AssetHubDragBlobOptions(optRec, optReq)
	if optRec.Code != http.StatusNoContent || optRec.Header().Get("Access-Control-Allow-Origin") != "http://192.168.31.69:41600" {
		t.Fatalf("options CORS failed: code=%d acao=%s", optRec.Code, optRec.Header().Get("Access-Control-Allow-Origin"))
	}

	// 5. 自动沉淀画布生图：携带提示词、模型、sourceType=canvas_auto 以及服务代持头
	dataURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString(pngBytes)
	service.AutoSyncGeneratedImagesToAssetHub(alice, service.AssetHubAutoSyncInput{
		ImageURLs:    []string{dataURL},
		Prompt:       "商业运动鞋棚拍主视觉，冷暖双色光影",
		Model:        "nano-banana-3",
		Provider:     "grsai",
		ProjectID:    "proj-99",
		ProjectTitle: "秋冬主视觉",
		NodeID:       "node-1",
	})

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		done := capturedMeta != nil
		mu.Unlock()
		if done {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	mu.Lock()
	defer mu.Unlock()
	if capturedMeta == nil {
		t.Fatal("auto-sync did not upload to mock hub")
	}
	if capturedHeader.Get("X-Hub-Token") != "bridge-secret-token" {
		t.Fatalf("missing X-Hub-Token: %q", capturedHeader.Get("X-Hub-Token"))
	}
	if capturedHeader.Get("X-Hub-Act-As-Username") != "alice" {
		t.Fatalf("missing X-Hub-Act-As-Username: %q", capturedHeader.Get("X-Hub-Act-As-Username"))
	}
	if capturedMeta["sourceType"] != "canvas_auto" {
		t.Fatalf("expected sourceType=canvas_auto, got %v", capturedMeta["sourceType"])
	}
	if capturedMeta["aiPrompt"] != "商业运动鞋棚拍主视觉，冷暖双色光影" {
		t.Fatalf("expected aiPrompt recorded, got %v", capturedMeta["aiPrompt"])
	}
	if capturedMeta["aiModel"] != "nano-banana-3" || capturedMeta["ownerName"] != "爱丽丝" {
		t.Fatalf("unexpected auto-sync metadata: %+v", capturedMeta)
	}
	_ = io.Discard
}

func TestAssetHubColorLookProxy(t *testing.T) {
	var (
		mu             sync.Mutex
		capturedCalls  []string
		capturedQuery  string
		capturedHeader http.Header
		capturedLUT    string
	)
	sampleCube := "TITLE \"Studio Flash\"\nLUT_3D_SIZE 17\n"

	mockHub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		capturedCalls = append(capturedCalls, r.Method+" "+r.URL.Path)
		capturedHeader = r.Header.Clone()
		mu.Unlock()

		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/color-looks":
			mu.Lock()
			capturedQuery = r.URL.RawQuery
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"items":[{"id":"look-1","name":"硬闪银盐","lutSize":33,"lutSource":"auto_oklab"}]}`))
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/color-looks/look-1":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"look":{"id":"look-1","name":"硬闪银盐","lutSize":33}}`))
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/color-looks/look-1/lut":
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			w.Header().Set("Content-Disposition", `attachment; filename="look-1.cube"`)
			_, _ = w.Write([]byte(sampleCube))
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/color-looks/extract":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"palette":[{"role":"shadow","hex":"#111111","weight":0.25}],"cubeText":"TITLE \"Extract\"\nLUT_3D_SIZE 17\n"}`))
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/color-looks":
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"look":{"id":"look-2","name":"新建色调卡"}}`))
		case r.Method == http.MethodPatch && r.URL.Path == "/api/v1/color-looks/look-1":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"look":{"id":"look-1","name":"硬闪银盐V2"}}`))
		case r.Method == http.MethodPut && r.URL.Path == "/api/v1/color-looks/look-1/lut":
			raw, _ := io.ReadAll(r.Body)
			mu.Lock()
			capturedLUT = string(raw)
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true,"lutSize":33}`))
		case r.Method == http.MethodDelete && r.URL.Path == "/api/v1/color-looks/look-1":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockHub.Close()

	prevCfg := config.Cfg
	config.Cfg.AssetHubURL = mockHub.URL
	config.Cfg.AssetHubToken = "color-look-token"
	defer func() { config.Cfg = prevCfg }()

	bob := model.AuthUser{ID: "u-bob", Username: "bob", DisplayName: "鲍勃", Role: model.UserRoleUser}

	// 1. 列表透传 keyword/category/sourceAssetId，过滤无关参数
	listReq := httptest.NewRequest(http.MethodGet, "/api/v1/asset-hub/color-looks?keyword=silver&category=film&sourceAssetId=a1&ignored=foo", nil)
	listReq = listReq.WithContext(service.WithUser(listReq.Context(), bob))
	listRec := httptest.NewRecorder()
	AssetHubColorLooks(listRec, listReq)
	if listRec.Code != http.StatusOK || !strings.Contains(listRec.Body.String(), "look-1") {
		t.Fatalf("list color looks failed: code=%d body=%s", listRec.Code, listRec.Body.String())
	}
	mu.Lock()
	if !strings.Contains(capturedQuery, "keyword=silver") || !strings.Contains(capturedQuery, "category=film") || !strings.Contains(capturedQuery, "sourceAssetId=a1") || strings.Contains(capturedQuery, "ignored=") {
		t.Fatalf("unexpected color looks query: %q", capturedQuery)
	}
	if capturedHeader.Get("X-Hub-Token") != "color-look-token" || capturedHeader.Get("X-Hub-Act-As-Username") != "bob" {
		t.Fatalf("missing hub auth headers: token=%q actAs=%q", capturedHeader.Get("X-Hub-Token"), capturedHeader.Get("X-Hub-Act-As-Username"))
	}
	mu.Unlock()

	// 2. 详情
	detReq := httptest.NewRequest(http.MethodGet, "/api/v1/asset-hub/color-looks/look-1", nil)
	detReq = detReq.WithContext(service.WithUser(detReq.Context(), bob))
	detRec := httptest.NewRecorder()
	AssetHubColorLookDetail(detRec, detReq, "look-1")
	if detRec.Code != http.StatusOK || !strings.Contains(detRec.Body.String(), "look-1") {
		t.Fatalf("detail failed: code=%d body=%s", detRec.Code, detRec.Body.String())
	}

	// 3. LUT 文本下载透传 Content-Type 与 Content-Disposition
	lutReq := httptest.NewRequest(http.MethodGet, "/api/v1/asset-hub/color-looks/look-1/lut", nil)
	lutReq = lutReq.WithContext(service.WithUser(lutReq.Context(), bob))
	lutRec := httptest.NewRecorder()
	AssetHubColorLookLUT(lutRec, lutReq, "look-1")
	if lutRec.Code != http.StatusOK || lutRec.Body.String() != sampleCube {
		t.Fatalf("lut download failed: code=%d body=%s", lutRec.Code, lutRec.Body.String())
	}
	if !strings.Contains(lutRec.Header().Get("Content-Type"), "text/plain") || !strings.Contains(lutRec.Header().Get("Content-Disposition"), "look-1.cube") {
		t.Fatalf("unexpected lut headers: ct=%q disp=%q", lutRec.Header().Get("Content-Type"), lutRec.Header().Get("Content-Disposition"))
	}

	// 4. 提取、创建、更新、覆盖 LUT、删除
	extReq := httptest.NewRequest(http.MethodPost, "/api/v1/asset-hub/color-looks/extract", strings.NewReader(`{"assetId":"a1"}`))
	extReq = extReq.WithContext(service.WithUser(extReq.Context(), bob))
	extRec := httptest.NewRecorder()
	AssetHubColorLookExtract(extRec, extReq)
	if extRec.Code != http.StatusOK || !strings.Contains(extRec.Body.String(), "#111111") {
		t.Fatalf("extract failed: code=%d body=%s", extRec.Code, extRec.Body.String())
	}

	createReq := httptest.NewRequest(http.MethodPost, "/api/v1/asset-hub/color-looks", strings.NewReader(`{"name":"新建色调卡"}`))
	createReq = createReq.WithContext(service.WithUser(createReq.Context(), bob))
	createRec := httptest.NewRecorder()
	AssetHubColorLookCreate(createRec, createReq)
	if createRec.Code != http.StatusOK || !strings.Contains(createRec.Body.String(), "look-2") {
		t.Fatalf("create failed: code=%d body=%s", createRec.Code, createRec.Body.String())
	}

	updReq := httptest.NewRequest(http.MethodPatch, "/api/v1/asset-hub/color-looks/look-1", strings.NewReader(`{"name":"硬闪银盐V2"}`))
	updReq = updReq.WithContext(service.WithUser(updReq.Context(), bob))
	updRec := httptest.NewRecorder()
	AssetHubColorLookUpdate(updRec, updReq, "look-1")
	if updRec.Code != http.StatusOK || !strings.Contains(updRec.Body.String(), "硬闪银盐V2") {
		t.Fatalf("update failed: code=%d body=%s", updRec.Code, updRec.Body.String())
	}

	putReq := httptest.NewRequest(http.MethodPut, "/api/v1/asset-hub/color-looks/look-1/lut", strings.NewReader(`{"cubeText":"TITLE \"Custom\"\nLUT_3D_SIZE 17\n"}`))
	putReq.Header.Set("Content-Type", "application/json")
	putReq = putReq.WithContext(service.WithUser(putReq.Context(), bob))
	putRec := httptest.NewRecorder()
	AssetHubColorLookReplaceLUT(putRec, putReq, "look-1")
	if putRec.Code != http.StatusOK || !strings.Contains(capturedLUT, "Custom") {
		t.Fatalf("replace lut failed: code=%d body=%s", putRec.Code, putRec.Body.String())
	}

	delReq := httptest.NewRequest(http.MethodDelete, "/api/v1/asset-hub/color-looks/look-1", nil)
	delReq = delReq.WithContext(service.WithUser(delReq.Context(), bob))
	delRec := httptest.NewRecorder()
	AssetHubColorLookDelete(delRec, delReq, "look-1")
	if delRec.Code != http.StatusOK || !strings.Contains(delRec.Body.String(), "true") {
		t.Fatalf("delete failed: code=%d body=%s", delRec.Code, delRec.Body.String())
	}
	if len(capturedCalls) != 8 {
		t.Fatalf("expected 8 upstream calls, got %d: %v", len(capturedCalls), capturedCalls)
	}
}

func TestAssetHubPoseProxy(t *testing.T) {
	var (
		mu             sync.Mutex
		capturedCalls  []string
		capturedQuery  string
		capturedHeader http.Header
	)

	mockHub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		capturedCalls = append(capturedCalls, r.Method+" "+r.URL.Path)
		capturedHeader = r.Header.Clone()
		mu.Unlock()

		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/poses":
			mu.Lock()
			capturedQuery = r.URL.RawQuery
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"items":[{"id":"pose-1","assetId":"a-pose-1","name":"低机位蹲姿","framing":"full_body","poseCategory":"squatting"}]}`))
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/poses/batch":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"items":[{"id":"pose-1","assetId":"a-pose-1","name":"批量动作1"}]}`))
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/poses/pose-1":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"pose":{"id":"pose-1","assetId":"a-pose-1","name":"低机位蹲姿"}}`))
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/poses":
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"pose":{"id":"pose-2","assetId":"a-pose-2","name":"新建动作卡"}}`))
		case r.Method == http.MethodPatch && r.URL.Path == "/api/v1/poses/pose-1":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"pose":{"id":"pose-1","assetId":"a-pose-1","name":"低机位蹲姿V2"}}`))
		case r.Method == http.MethodDelete && r.URL.Path == "/api/v1/poses/pose-1":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockHub.Close()

	prevCfg := config.Cfg
	config.Cfg.AssetHubURL = mockHub.URL
	config.Cfg.AssetHubToken = "pose-hub-token"
	defer func() { config.Cfg = prevCfg }()

	carol := model.AuthUser{ID: "u-carol", Username: "carol", DisplayName: "卡罗尔", Role: model.UserRoleUser}

	// 1. 列表透传 7 个查询参数，过滤无关参数并附加签名缩略图地址
	listReq := httptest.NewRequest(
		http.MethodGet,
		"/api/v1/asset-hub/poses?keyword=squat&framing=full_body&poseCategory=squatting&cameraAngle=low_angle&focusTarget=footwear&assetId=a-pose-1&limit=20&ignored=foo",
		nil,
	)
	listReq = listReq.WithContext(service.WithUser(listReq.Context(), carol))
	listRec := httptest.NewRecorder()
	AssetHubPoses(listRec, listReq)
	if listRec.Code != http.StatusOK || !strings.Contains(listRec.Body.String(), "pose-1") || !strings.Contains(listRec.Body.String(), "thumbProxyUrl") {
		t.Fatalf("list poses failed: code=%d body=%s", listRec.Code, listRec.Body.String())
	}
	mu.Lock()
	for _, expected := range []string{"keyword=squat", "framing=full_body", "poseCategory=squatting", "cameraAngle=low_angle", "focusTarget=footwear", "assetId=a-pose-1", "limit=20"} {
		if !strings.Contains(capturedQuery, expected) {
			t.Fatalf("missing query param %q in %q", expected, capturedQuery)
		}
	}
	if strings.Contains(capturedQuery, "ignored=") {
		t.Fatalf("unexpected ignored query param in %q", capturedQuery)
	}
	if capturedHeader.Get("X-Hub-Token") != "pose-hub-token" || capturedHeader.Get("X-Hub-Act-As-Username") != "carol" {
		t.Fatalf("missing hub auth headers: token=%q actAs=%q", capturedHeader.Get("X-Hub-Token"), capturedHeader.Get("X-Hub-Act-As-Username"))
	}
	mu.Unlock()

	// 2. 批量导入/更新
	batchReq := httptest.NewRequest(http.MethodPost, "/api/v1/asset-hub/poses/batch", strings.NewReader(`{"items":[{"assetId":"a-pose-1"}]}`))
	batchReq = batchReq.WithContext(service.WithUser(batchReq.Context(), carol))
	batchRec := httptest.NewRecorder()
	AssetHubPoseBatch(batchRec, batchReq)
	if batchRec.Code != http.StatusOK || !strings.Contains(batchRec.Body.String(), "批量动作1") {
		t.Fatalf("batch poses failed: code=%d body=%s", batchRec.Code, batchRec.Body.String())
	}

	// 3. 详情
	detReq := httptest.NewRequest(http.MethodGet, "/api/v1/asset-hub/poses/pose-1", nil)
	detReq = detReq.WithContext(service.WithUser(detReq.Context(), carol))
	detRec := httptest.NewRecorder()
	AssetHubPoseDetail(detRec, detReq, "pose-1")
	if detRec.Code != http.StatusOK || !strings.Contains(detRec.Body.String(), "pose-1") {
		t.Fatalf("pose detail failed: code=%d body=%s", detRec.Code, detRec.Body.String())
	}

	// 4. 创建
	createReq := httptest.NewRequest(http.MethodPost, "/api/v1/asset-hub/poses", strings.NewReader(`{"name":"新建动作卡"}`))
	createReq = createReq.WithContext(service.WithUser(createReq.Context(), carol))
	createRec := httptest.NewRecorder()
	AssetHubPoseCreate(createRec, createReq)
	if createRec.Code != http.StatusOK || !strings.Contains(createRec.Body.String(), "pose-2") {
		t.Fatalf("create pose failed: code=%d body=%s", createRec.Code, createRec.Body.String())
	}

	// 5. 更新
	updReq := httptest.NewRequest(http.MethodPatch, "/api/v1/asset-hub/poses/pose-1", strings.NewReader(`{"name":"低机位蹲姿V2"}`))
	updReq = updReq.WithContext(service.WithUser(updReq.Context(), carol))
	updRec := httptest.NewRecorder()
	AssetHubPoseUpdate(updRec, updReq, "pose-1")
	if updRec.Code != http.StatusOK || !strings.Contains(updRec.Body.String(), "低机位蹲姿V2") {
		t.Fatalf("update pose failed: code=%d body=%s", updRec.Code, updRec.Body.String())
	}

	// 6. 删除
	delReq := httptest.NewRequest(http.MethodDelete, "/api/v1/asset-hub/poses/pose-1", nil)
	delReq = delReq.WithContext(service.WithUser(delReq.Context(), carol))
	delRec := httptest.NewRecorder()
	AssetHubPoseDelete(delRec, delReq, "pose-1")
	if delRec.Code != http.StatusOK || !strings.Contains(delRec.Body.String(), "true") {
		t.Fatalf("delete pose failed: code=%d body=%s", delRec.Code, delRec.Body.String())
	}

	if len(capturedCalls) != 6 {
		t.Fatalf("expected 6 upstream pose calls, got %d: %v", len(capturedCalls), capturedCalls)
	}
}
