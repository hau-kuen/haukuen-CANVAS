package handler

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

// AssetHubStatus 探活团队图库并返回前端所需的公网地址与跨窗拖图令牌。
func AssetHubStatus(w http.ResponseWriter, r *http.Request) {
	user, _ := service.UserFromContext(r.Context())
	if !service.AssetHubEnabled() {
		OK(w, map[string]any{
			"enabled":     false,
			"online":      false,
			"publicUrl":   "",
			"libraryName": "",
			"dragToken":   "",
		})
		return
	}

	resp, err := service.AssetHubRequest(r.Context(), user, http.MethodGet, "/api/v1/health", nil, "")
	if err != nil {
		OK(w, map[string]any{
			"enabled":     true,
			"online":      false,
			"publicUrl":   service.AssetHubPublicURL(),
			"libraryName": "团队图库",
			"dragToken":   service.AssetHubDragToken(),
			"error":       err.Error(),
		})
		return
	}
	defer resp.Body.Close()

	var health map[string]any
	_ = json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&health)
	online := resp.StatusCode >= 200 && resp.StatusCode < 300
	libraryName, _ := health["libraryName"].(string)
	if strings.TrimSpace(libraryName) == "" {
		libraryName = "团队图库"
	}

	OK(w, map[string]any{
		"enabled":     true,
		"online":      online,
		"publicUrl":   service.AssetHubPublicURL(),
		"libraryName": libraryName,
		"dragToken":   service.AssetHubDragToken(),
		"user":        health["user"],
	})
}

// AssetHubFolders 代理获取团队图库文件夹树与平铺列表。
func AssetHubFolders(w http.ResponseWriter, r *http.Request) {
	proxyAssetHubJSON(w, r, http.MethodGet, "/api/v1/folders", nil, "")
}

// AssetHubTags 代理获取团队图库标签列表。
func AssetHubTags(w http.ResponseWriter, r *http.Request) {
	proxyAssetHubJSON(w, r, http.MethodGet, "/api/v1/tags", nil, "")
}

// AssetHubAssets 代理多维查询团队图库资产，并为前端附加签名代理缩略图/原图地址。
func AssetHubAssets(w http.ResponseWriter, r *http.Request) {
	user, _ := service.UserFromContext(r.Context())
	endpoint := "/api/v1/assets"
	if rawQuery := r.URL.RawQuery; rawQuery != "" {
		endpoint += "?" + rawQuery
	}
	resp, err := service.AssetHubRequest(r.Context(), user, http.MethodGet, endpoint, nil, "")
	if err != nil {
		FailWithStatus(w, http.StatusBadGateway, "无法连接团队图库服务")
		return
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 10<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		FailWithStatus(w, resp.StatusCode, readHubErrorMessage(body, "读取团队图库列表失败"))
		return
	}
	var payload map[string]any
	if err := json.Unmarshal(body, &payload); err != nil {
		FailWithStatus(w, http.StatusBadGateway, "团队图库响应格式异常")
		return
	}
	if items, ok := payload["items"].([]any); ok {
		for _, raw := range items {
			if item, ok := raw.(map[string]any); ok {
				attachSignedProxyURLs(item, user.Username)
			}
		}
	}
	OK(w, payload)
}

// AssetHubAssetDetail 代理获取单个图库资产详情。
func AssetHubAssetDetail(w http.ResponseWriter, r *http.Request, id string) {
	user, _ := service.UserFromContext(r.Context())
	resp, err := service.AssetHubRequest(r.Context(), user, http.MethodGet, "/api/v1/assets/"+url.PathEscape(id), nil, "")
	if err != nil {
		FailWithStatus(w, http.StatusBadGateway, "无法连接团队图库服务")
		return
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		FailWithStatus(w, resp.StatusCode, readHubErrorMessage(body, "读取图库资产详情失败"))
		return
	}
	var payload map[string]any
	if err := json.Unmarshal(body, &payload); err != nil {
		FailWithStatus(w, http.StatusBadGateway, "团队图库响应格式异常")
		return
	}
	attachSignedProxyURLs(payload, user.Username)
	OK(w, payload)
}

// AssetHubAssetMedia 代理团队图库缩略图或原图流（支持签名 Query 参数或 Bearer JWT）。
func AssetHubAssetMedia(w http.ResponseWriter, r *http.Request, id string, kind string) {
	if !service.AssetHubEnabled() {
		FailWithStatus(w, http.StatusServiceUnavailable, "团队图库未配置")
		return
	}
	var user model.AuthUser
	if authUser, ok := service.UserFromContext(r.Context()); ok && authUser.Username != "" {
		user = authUser
	} else {
		q := r.URL.Query()
		uname := strings.TrimSpace(q.Get("u"))
		if !service.VerifyAssetHubMediaSignature(id, kind, uname, q.Get("exp"), q.Get("sig")) {
			FailWithStatus(w, http.StatusUnauthorized, "图片访问签名无效或已过期")
			return
		}
		user = model.AuthUser{Username: uname}
	}

	endpoint := fmt.Sprintf("/api/v1/assets/%s/%s", url.PathEscape(id), kind)
	if kind == "thumb" && r.URL.Query().Get("size") == "1200" {
		endpoint += "?size=1200"
	}
	resp, err := service.AssetHubRequest(r.Context(), user, http.MethodGet, endpoint, nil, "")
	if err != nil {
		FailWithStatus(w, http.StatusBadGateway, "无法连接团队图库服务")
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		w.WriteHeader(resp.StatusCode)
		return
	}
	if ct := resp.Header.Get("Content-Type"); ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	if cl := resp.Header.Get("Content-Length"); cl != "" {
		w.Header().Set("Content-Length", cl)
	}
	w.Header().Set("Cache-Control", "private, max-age=300")
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, resp.Body)
}

// AssetHubImportAsset 从团队图库拉取原图并直接转存至无限画布存储对象，返回画布可直接落位的图片信息。
func AssetHubImportAsset(w http.ResponseWriter, r *http.Request) {
	user, _ := service.UserFromContext(r.Context())
	var req struct {
		AssetID      string `json:"assetId"`
		ProjectID    string `json:"projectId"`
		ProjectTitle string `json:"projectTitle"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.AssetID) == "" {
		Fail(w, "缺少图库资产 ID")
		return
	}
	assetID := strings.TrimSpace(req.AssetID)

	detailResp, err := service.AssetHubRequest(r.Context(), user, http.MethodGet, "/api/v1/assets/"+url.PathEscape(assetID), nil, "")
	if err != nil {
		FailWithStatus(w, http.StatusBadGateway, "无法连接团队图库服务")
		return
	}
	defer detailResp.Body.Close()
	detailBytes, _ := io.ReadAll(io.LimitReader(detailResp.Body, 2<<20))
	if detailResp.StatusCode < 200 || detailResp.StatusCode >= 300 {
		FailWithStatus(w, detailResp.StatusCode, readHubErrorMessage(detailBytes, "图库资产不存在或无权访问"))
		return
	}
	var detail map[string]any
	_ = json.Unmarshal(detailBytes, &detail)

	fileResp, err := service.AssetHubRequest(r.Context(), user, http.MethodGet, "/api/v1/assets/"+url.PathEscape(assetID)+"/file", nil, "")
	if err != nil {
		FailWithStatus(w, http.StatusBadGateway, "拉取团队图库原图失败")
		return
	}
	defer fileResp.Body.Close()
	if fileResp.StatusCode < 200 || fileResp.StatusCode >= 300 {
		FailWithStatus(w, fileResp.StatusCode, "拉取团队图库原图失败")
		return
	}
	data, err := io.ReadAll(io.LimitReader(fileResp.Body, 50<<20+1))
	if err != nil || len(data) == 0 {
		FailWithStatus(w, http.StatusBadGateway, "读取团队图库原图失败")
		return
	}
	mimeType := strings.TrimSpace(strings.Split(fileResp.Header.Get("Content-Type"), ";")[0])
	if mimeType == "" || mimeType == "application/octet-stream" {
		mimeType = strings.TrimSpace(strings.Split(http.DetectContentType(data), ";")[0])
	}

	name, _ := detail["name"].(string)
	ext, _ := detail["ext"].(string)
	if strings.TrimSpace(name) == "" {
		name = "hub-asset-" + assetID
	}
	filename := name
	if strings.TrimSpace(ext) != "" && !strings.HasSuffix(strings.ToLower(filename), "."+strings.ToLower(ext)) {
		filename = filename + "." + ext
	}

	width, height := service.DecodeImageDimensions(data)
	if width == 0 {
		if wVal, ok := detail["width"].(float64); ok {
			width = int(wVal)
		}
	}
	if height == 0 {
		if hVal, ok := detail["height"].(float64); ok {
			height = int(hVal)
		}
	}

	projectTitle := strings.TrimSpace(req.ProjectTitle)
	if projectTitle == "" && strings.TrimSpace(req.ProjectID) != "" {
		projectTitle = service.CanvasProjectTitle(req.ProjectID)
	}

	var resultURL, storageKey string
	if uploaded, uploadErr := service.UploadStorageObjectForProject(r.Context(), filename, mimeType, data, nil, strings.TrimSpace(req.ProjectID), projectTitle); uploadErr == nil {
		resultURL = uploaded.URL
		storageKey = uploaded.StorageKey
	} else {
		resultURL = "data:" + mimeType + ";base64," + base64.StdEncoding.EncodeToString(data)
	}

	attachSignedProxyURLs(detail, user.Username)
	OK(w, map[string]any{
		"url":        resultURL,
		"storageKey": storageKey,
		"width":      width,
		"height":     height,
		"bytes":      len(data),
		"mimeType":   mimeType,
		"asset":      detail,
	})
}

// AssetHubSaveAsset 将画布图片节点精存到团队图库（支持原地转正与指定文件夹/标签）。
func AssetHubSaveAsset(w http.ResponseWriter, r *http.Request) {
	user, _ := service.UserFromContext(r.Context())
	var req struct {
		HubAssetID       string   `json:"hubAssetId"`
		StorageKey       string   `json:"storageKey"`
		ImageURL         string   `json:"imageUrl"`
		DataURL          string   `json:"dataUrl"`
		Name             string   `json:"name"`
		FolderIDs        []string `json:"folderIds"`
		Tags             []string `json:"tags"`
		Annotation       string   `json:"annotation"`
		Prompt           string   `json:"prompt"`
		NegativePrompt   string   `json:"negativePrompt"`
		Model            string   `json:"model"`
		Provider         string   `json:"provider"`
		ProjectID        string   `json:"projectId"`
		ProjectTitle     string   `json:"projectTitle"`
		NodeID           string   `json:"nodeId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		Fail(w, "保存参数格式错误")
		return
	}

	projectTitle := strings.TrimSpace(req.ProjectTitle)
	if projectTitle == "" && strings.TrimSpace(req.ProjectID) != "" {
		projectTitle = service.CanvasProjectTitle(req.ProjectID)
	}

	// 1. 若已有 hubAssetId，优先原地 attach 转正（0 流量）
	if hubID := strings.TrimSpace(req.HubAssetID); hubID != "" {
		attachBody := map[string]any{
			"promoteToSourceType": "canvas_saved",
		}
		if len(req.FolderIDs) > 0 {
			attachBody["folderIds"] = req.FolderIDs
		}
		if len(req.Tags) > 0 {
			attachBody["tags"] = req.Tags
		}
		if v := strings.TrimSpace(req.Annotation); v != "" {
			attachBody["annotation"] = v
		}
		if v := strings.TrimSpace(req.Prompt); v != "" {
			attachBody["aiPrompt"] = v
		}
		if v := strings.TrimSpace(req.NegativePrompt); v != "" {
			attachBody["aiNegativePrompt"] = v
		}
		if v := strings.TrimSpace(req.Model); v != "" {
			attachBody["aiModel"] = v
		}
		if v := strings.TrimSpace(req.Provider); v != "" {
			attachBody["aiProvider"] = v
		}
		if strings.TrimSpace(req.ProjectID) != "" && strings.TrimSpace(req.NodeID) != "" {
			attachBody["canvasRef"] = map[string]any{
				"projectId":    strings.TrimSpace(req.ProjectID),
				"projectTitle": projectTitle,
				"nodeId":       strings.TrimSpace(req.NodeID),
			}
		}
		encoded, _ := json.Marshal(attachBody)
		resp, err := service.AssetHubRequest(r.Context(), user, http.MethodPost, "/api/v1/assets/"+url.PathEscape(hubID)+"/attach", bytes.NewReader(encoded), "application/json")
		if err == nil {
			defer resp.Body.Close()
			if resp.StatusCode >= 200 && resp.StatusCode < 300 {
				var detail map[string]any
				_ = json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&detail)
				OK(w, map[string]any{"asset": detail, "deduplicated": true})
				return
			}
		}
	}

	// 2. 读取原图上传为 canvas_saved
	rawSrc := firstNonEmpty(req.DataURL, req.ImageURL)
	data, mimeType, err := service.ResolveImageSourceBytes(r.Context(), req.StorageKey, rawSrc)
	if err != nil {
		Fail(w, "读取画布图片失败："+err.Error())
		return
	}

	uploaded, err := service.UploadAssetToHub(r.Context(), user, service.AssetHubUploadInput{
		Data:               data,
		Filename:           firstNonEmpty(strings.TrimSpace(req.Name), "canvas-image"),
		MimeType:           mimeType,
		Name:               strings.TrimSpace(req.Name),
		SourceType:         "canvas_saved",
		OwnerName:          firstNonEmpty(user.DisplayName, user.Username),
		AIPrompt:           req.Prompt,
		AINegativePrompt:   req.NegativePrompt,
		AIModel:            req.Model,
		AIProvider:         req.Provider,
		SourceProjectID:    strings.TrimSpace(req.ProjectID),
		SourceProjectTitle: projectTitle,
		SourceNodeID:       strings.TrimSpace(req.NodeID),
		FolderIDs:          req.FolderIDs,
		Tags:               req.Tags,
		Annotation:         req.Annotation,
	})
	if err != nil {
		FailWithStatus(w, http.StatusBadGateway, err.Error())
		return
	}
	OK(w, uploaded)
}

// AssetHubAutoSync 前端兜底触发画布生成图片自动沉淀（服务端已按 sha256 天然去重）。
func AssetHubAutoSync(w http.ResponseWriter, r *http.Request) {
	user, _ := service.UserFromContext(r.Context())
	if !service.AssetHubEnabled() {
		OK(w, map[string]any{"accepted": false})
		return
	}
	var req struct {
		ImageURLs      []string `json:"imageUrls"`
		ImageURL       string   `json:"imageUrl"`
		StorageKey     string   `json:"storageKey"`
		Name           string   `json:"name"`
		Prompt         string   `json:"prompt"`
		NegativePrompt string   `json:"negativePrompt"`
		Model          string   `json:"model"`
		Provider       string   `json:"provider"`
		ProjectID      string   `json:"projectId"`
		ProjectTitle   string   `json:"projectTitle"`
		NodeID         string   `json:"nodeId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		Fail(w, "参数格式错误")
		return
	}
	urls := req.ImageURLs
	if len(urls) == 0 && strings.TrimSpace(req.ImageURL) != "" {
		urls = []string{strings.TrimSpace(req.ImageURL)}
	}
	go service.AutoSyncGeneratedImagesToAssetHub(user, service.AssetHubAutoSyncInput{
		ImageURLs:      urls,
		StorageKey:     req.StorageKey,
		Name:           req.Name,
		Prompt:         req.Prompt,
		NegativePrompt: req.NegativePrompt,
		Model:          req.Model,
		Provider:       req.Provider,
		ProjectID:      req.ProjectID,
		ProjectTitle:   req.ProjectTitle,
		NodeID:         req.NodeID,
	})
	OK(w, map[string]any{"accepted": true})
}

// AssetHubRegisterProject 向团队图库登记/更新当前打开的画布项目摘要，便于图库侧「发送到指定画布」。
func AssetHubRegisterProject(w http.ResponseWriter, r *http.Request, projectID string) {
	user, _ := service.UserFromContext(r.Context())
	if !service.AssetHubEnabled() {
		OK(w, map[string]any{"registered": false})
		return
	}
	var req struct {
		Title      string `json:"title"`
		NodeCount  int    `json:"nodeCount"`
		ImageCount int    `json:"imageCount"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = firstNonEmpty(service.CanvasProjectTitle(projectID), "未命名画布")
	}
	payload := map[string]any{
		"title":        title,
		"ownerName":    firstNonEmpty(user.DisplayName, user.Username),
		"machineName":  "web",
		"nodeCount":    req.NodeCount,
		"imageCount":   req.ImageCount,
		"assetSha256s": []string{},
		"snapshot": map[string]any{
			"source":    "haukuen-canvas-web",
			"projectId": projectID,
			"title":     title,
			"updatedAt": time.Now().UTC().Format(time.RFC3339),
		},
	}
	encoded, _ := json.Marshal(payload)
	proxyAssetHubJSON(w, r, http.MethodPut, "/api/v1/canvas-projects/"+url.PathEscape(projectID), bytes.NewReader(encoded), "application/json")
}

// AssetHubInbox 拉取当前画布项目及本人活跃画布的待消费图库推送记录。
func AssetHubInbox(w http.ResponseWriter, r *http.Request) {
	user, _ := service.UserFromContext(r.Context())
	if !service.AssetHubEnabled() {
		OK(w, map[string]any{"items": []any{}})
		return
	}
	q := url.Values{}
	if pid := strings.TrimSpace(r.URL.Query().Get("projectId")); pid != "" {
		q.Set("projectId", pid)
	}
	includeActive := r.URL.Query().Get("includeActive")
	if includeActive == "" {
		includeActive = "1"
	}
	q.Set("includeActive", includeActive)

	resp, err := service.AssetHubRequest(r.Context(), user, http.MethodGet, "/api/v1/canvas-projects/inbox?"+q.Encode(), nil, "")
	if err != nil {
		OK(w, map[string]any{"items": []any{}})
		return
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		OK(w, map[string]any{"items": []any{}})
		return
	}
	var payload map[string]any
	if err := json.Unmarshal(body, &payload); err != nil {
		OK(w, map[string]any{"items": []any{}})
		return
	}
	if records, ok := payload["items"].([]any); ok {
		for _, recRaw := range records {
			if rec, ok := recRaw.(map[string]any); ok {
				if assets, ok := rec["assets"].([]any); ok {
					for _, aRaw := range assets {
						if asset, ok := aRaw.(map[string]any); ok {
							attachSignedProxyURLs(asset, user.Username)
						}
					}
				}
			}
		}
	}
	OK(w, payload)
}

// AssetHubInboxAck 原子确认消费单条图库推送记录，防止多窗口重复落图。
func AssetHubInboxAck(w http.ResponseWriter, r *http.Request, pushID string) {
	proxyAssetHubJSON(w, r, http.MethodPost, "/api/v1/canvas-projects/inbox/"+url.PathEscape(pushID)+"/ack", nil, "")
}

// AssetHubColorLooks 代理查询团队图库 Color Look 色调资产列表。
func AssetHubColorLooks(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	for _, key := range []string{"keyword", "category", "sourceAssetId"} {
		if v := strings.TrimSpace(r.URL.Query().Get(key)); v != "" {
			q.Set(key, v)
		}
	}
	endpoint := "/api/v1/color-looks"
	if encoded := q.Encode(); encoded != "" {
		endpoint += "?" + encoded
	}
	proxyAssetHubJSON(w, r, http.MethodGet, endpoint, nil, "")
}

// AssetHubColorLookDetail 代理获取单个 Color Look 色调资产详情。
func AssetHubColorLookDetail(w http.ResponseWriter, r *http.Request, id string) {
	proxyAssetHubJSON(w, r, http.MethodGet, "/api/v1/color-looks/"+url.PathEscape(strings.TrimSpace(id)), nil, "")
}

// AssetHubColorLookLUT 代理下载 Color Look 的标准 3D .cube LUT 文本。
func AssetHubColorLookLUT(w http.ResponseWriter, r *http.Request, id string) {
	user, _ := service.UserFromContext(r.Context())
	if !service.AssetHubEnabled() {
		FailWithStatus(w, http.StatusServiceUnavailable, "团队图库未配置")
		return
	}
	endpoint := "/api/v1/color-looks/" + url.PathEscape(strings.TrimSpace(id)) + "/lut"
	resp, err := service.AssetHubRequest(r.Context(), user, http.MethodGet, endpoint, nil, "")
	if err != nil {
		FailWithStatus(w, http.StatusBadGateway, "无法连接团队图库服务")
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		errBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		FailWithStatus(w, resp.StatusCode, readHubErrorMessage(errBytes, "读取色调 LUT 失败"))
		return
	}
	ct := strings.TrimSpace(resp.Header.Get("Content-Type"))
	if ct == "" {
		ct = "text/plain; charset=utf-8"
	}
	w.Header().Set("Content-Type", ct)
	if disp := strings.TrimSpace(resp.Header.Get("Content-Disposition")); disp != "" {
		w.Header().Set("Content-Disposition", disp)
	}
	if cl := strings.TrimSpace(resp.Header.Get("Content-Length")); cl != "" {
		w.Header().Set("Content-Length", cl)
	}
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, resp.Body)
}

// AssetHubColorLookExtract 代理从参考图自动提取 5 色色盘与 33³ OKLab .cube LUT。
func AssetHubColorLookExtract(w http.ResponseWriter, r *http.Request) {
	proxyAssetHubWithRequestBody(w, r, http.MethodPost, "/api/v1/color-looks/extract", 20<<20, "application/json")
}

// AssetHubColorLookCreate 代理创建团队 Color Look 色调资产卡。
func AssetHubColorLookCreate(w http.ResponseWriter, r *http.Request) {
	proxyAssetHubWithRequestBody(w, r, http.MethodPost, "/api/v1/color-looks", 10<<20, "application/json")
}

// AssetHubColorLookUpdate 代理更新团队 Color Look 元数据或提示词碎片。
func AssetHubColorLookUpdate(w http.ResponseWriter, r *http.Request, id string) {
	proxyAssetHubWithRequestBody(w, r, http.MethodPatch, "/api/v1/color-looks/"+url.PathEscape(strings.TrimSpace(id)), 2<<20, "application/json")
}

// AssetHubColorLookReplaceLUT 代理覆盖团队 Color Look 的 .cube LUT 内容。
func AssetHubColorLookReplaceLUT(w http.ResponseWriter, r *http.Request, id string) {
	proxyAssetHubWithRequestBody(w, r, http.MethodPut, "/api/v1/color-looks/"+url.PathEscape(strings.TrimSpace(id))+"/lut", 10<<20, "application/json")
}

// AssetHubColorLookDelete 代理删除团队 Color Look 色调资产卡。
func AssetHubColorLookDelete(w http.ResponseWriter, r *http.Request, id string) {
	proxyAssetHubJSON(w, r, http.MethodDelete, "/api/v1/color-looks/"+url.PathEscape(strings.TrimSpace(id)), nil, "")
}

// AssetHubPoses 代理查询团队图库动作姿势库列表。
func AssetHubPoses(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	for _, key := range []string{"keyword", "framing", "poseCategory", "cameraAngle", "focusTarget", "assetId", "limit"} {
		if v := strings.TrimSpace(r.URL.Query().Get(key)); v != "" {
			q.Set(key, v)
		}
	}
	endpoint := "/api/v1/poses"
	if encoded := q.Encode(); encoded != "" {
		endpoint += "?" + encoded
	}
	proxyAssetHubPoseJSON(w, r, http.MethodGet, endpoint, nil, "")
}

// AssetHubPoseBatch 代理批量创建/更新团队动作姿势记录。
func AssetHubPoseBatch(w http.ResponseWriter, r *http.Request) {
	proxyAssetHubPoseWithRequestBody(w, r, http.MethodPost, "/api/v1/poses/batch", 10<<20, "application/json")
}

// AssetHubPoseDetail 代理获取单个团队动作姿势详情。
func AssetHubPoseDetail(w http.ResponseWriter, r *http.Request, id string) {
	proxyAssetHubPoseJSON(w, r, http.MethodGet, "/api/v1/poses/"+url.PathEscape(strings.TrimSpace(id)), nil, "")
}

// AssetHubPoseCreate 代理创建或按 assetId 更新团队动作姿势记录。
func AssetHubPoseCreate(w http.ResponseWriter, r *http.Request) {
	proxyAssetHubPoseWithRequestBody(w, r, http.MethodPost, "/api/v1/poses", 10<<20, "application/json")
}

// AssetHubPoseUpdate 代理更新单个团队动作姿势元数据。
func AssetHubPoseUpdate(w http.ResponseWriter, r *http.Request, id string) {
	proxyAssetHubPoseWithRequestBody(w, r, http.MethodPatch, "/api/v1/poses/"+url.PathEscape(strings.TrimSpace(id)), 4<<20, "application/json")
}

// AssetHubPoseDelete 代理删除单个团队动作姿势记录。
func AssetHubPoseDelete(w http.ResponseWriter, r *http.Request, id string) {
	proxyAssetHubJSON(w, r, http.MethodDelete, "/api/v1/poses/"+url.PathEscape(strings.TrimSpace(id)), nil, "")
}

func proxyAssetHubPoseWithRequestBody(w http.ResponseWriter, r *http.Request, method, endpoint string, maxBytes int64, defaultContentType string) {
	bodyBytes, err := io.ReadAll(io.LimitReader(r.Body, maxBytes+1))
	if err != nil {
		Fail(w, "读取请求体失败")
		return
	}
	if int64(len(bodyBytes)) > maxBytes {
		FailWithStatus(w, http.StatusRequestEntityTooLarge, "请求体过大")
		return
	}
	ct := strings.TrimSpace(r.Header.Get("Content-Type"))
	if ct == "" {
		ct = defaultContentType
	}
	proxyAssetHubPoseJSON(w, r, method, endpoint, bytes.NewReader(bodyBytes), ct)
}

func proxyAssetHubPoseJSON(w http.ResponseWriter, r *http.Request, method, endpoint string, body io.Reader, contentType string) {
	user, _ := service.UserFromContext(r.Context())
	if !service.AssetHubEnabled() {
		FailWithStatus(w, http.StatusServiceUnavailable, "团队图库未配置")
		return
	}
	resp, err := service.AssetHubRequest(r.Context(), user, method, endpoint, body, contentType)
	if err != nil {
		FailWithStatus(w, http.StatusBadGateway, "无法连接团队图库服务")
		return
	}
	defer resp.Body.Close()
	respBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 10<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		FailWithStatus(w, resp.StatusCode, readHubErrorMessage(respBytes, "团队图库请求失败"))
		return
	}
	var parsed any
	if err := json.Unmarshal(respBytes, &parsed); err != nil {
		FailWithStatus(w, http.StatusBadGateway, "团队图库响应格式异常")
		return
	}
	attachPoseSignedURLs(parsed, user.Username)
	OK(w, parsed)
}

func attachPoseSignedURLs(node any, username string) {
	switch v := node.(type) {
	case []any:
		for _, item := range v {
			attachPoseSignedURLs(item, username)
		}
	case map[string]any:
		if assetID, ok := v["assetId"].(string); ok && strings.TrimSpace(assetID) != "" {
			cleanID := strings.TrimSpace(assetID)
			v["thumbProxyUrl"] = service.SignAssetHubMediaURL(cleanID, "thumb", username, 6*time.Hour)
			v["fileProxyUrl"] = service.SignAssetHubMediaURL(cleanID, "file", username, 6*time.Hour)
		}
		for _, key := range []string{"pose", "item", "items"} {
			if child, exists := v[key]; exists {
				attachPoseSignedURLs(child, username)
			}
		}
	}
}

func proxyAssetHubWithRequestBody(w http.ResponseWriter, r *http.Request, method, endpoint string, maxBytes int64, defaultContentType string) {
	bodyBytes, err := io.ReadAll(io.LimitReader(r.Body, maxBytes+1))
	if err != nil {
		Fail(w, "读取请求体失败")
		return
	}
	if int64(len(bodyBytes)) > maxBytes {
		FailWithStatus(w, http.StatusRequestEntityTooLarge, "请求体过大")
		return
	}
	ct := strings.TrimSpace(r.Header.Get("Content-Type"))
	if ct == "" {
		ct = defaultContentType
	}
	proxyAssetHubJSON(w, r, method, endpoint, bytes.NewReader(bodyBytes), ct)
}

// AssetHubDragBlobOptions 处理画布→图库跨窗拖曳原图的 CORS 预检。
func AssetHubDragBlobOptions(w http.ResponseWriter, r *http.Request) {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if !service.IsAllowedAssetHubOrigin(origin) {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	w.Header().Set("Access-Control-Allow-Origin", origin)
	w.Header().Set("Vary", "Origin")
	w.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "X-Asset-Hub-Drag-Token, Content-Type")
	w.Header().Set("Access-Control-Max-Age", "300")
	w.WriteHeader(http.StatusNoContent)
}

// AssetHubDragBlob 供团队图库窗口在跨窗拖曳时跨域读取画布原图（严格校验图库 Origin + 进程随机令牌）。
func AssetHubDragBlob(w http.ResponseWriter, r *http.Request, key string) {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin != "" {
		if !service.IsAllowedAssetHubOrigin(origin) {
			FailWithStatus(w, http.StatusForbidden, "不允许的跨窗来源")
			return
		}
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Set("Vary", "Origin")
	}

	token := firstNonEmpty(strings.TrimSpace(r.URL.Query().Get("token")), strings.TrimSpace(r.Header.Get("X-Asset-Hub-Drag-Token")))
	if !service.VerifyAssetHubDragToken(token) {
		FailWithStatus(w, http.StatusForbidden, "无效的跨窗拖图令牌")
		return
	}

	objectID := service.ExtractStorageObjectIDFromRef(key, "")
	if objectID == "" {
		FailWithStatus(w, http.StatusBadRequest, "无效的文件标识")
		return
	}
	dl, err := service.DownloadStorageObject(objectID, "")
	if err != nil {
		FailWithStatus(w, http.StatusNotFound, "文件不存在")
		return
	}
	defer dl.Stream.Close()

	w.Header().Set("Content-Type", firstNonEmpty(dl.Object.MimeType, "image/png"))
	w.Header().Set("Cache-Control", "no-store")
	if dl.ContentLength >= 0 {
		w.Header().Set("Content-Length", fmt.Sprintf("%d", dl.ContentLength))
	}
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, dl.Stream)
}

func proxyAssetHubJSON(w http.ResponseWriter, r *http.Request, method, endpoint string, body io.Reader, contentType string) {
	user, _ := service.UserFromContext(r.Context())
	if !service.AssetHubEnabled() {
		FailWithStatus(w, http.StatusServiceUnavailable, "团队图库未配置")
		return
	}
	resp, err := service.AssetHubRequest(r.Context(), user, method, endpoint, body, contentType)
	if err != nil {
		FailWithStatus(w, http.StatusBadGateway, "无法连接团队图库服务")
		return
	}
	defer resp.Body.Close()
	respBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 10<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		FailWithStatus(w, resp.StatusCode, readHubErrorMessage(respBytes, "团队图库请求失败"))
		return
	}
	var parsed any
	if err := json.Unmarshal(respBytes, &parsed); err != nil {
		FailWithStatus(w, http.StatusBadGateway, "团队图库响应格式异常")
		return
	}
	OK(w, parsed)
}

func attachSignedProxyURLs(item map[string]any, username string) {
	id, _ := item["id"].(string)
	if strings.TrimSpace(id) == "" {
		return
	}
	item["thumbProxyUrl"] = service.SignAssetHubMediaURL(id, "thumb", username, 6*time.Hour)
	item["fileProxyUrl"] = service.SignAssetHubMediaURL(id, "file", username, 6*time.Hour)
}

func readHubErrorMessage(body []byte, fallback string) string {
	var parsed struct {
		Error string `json:"error"`
		Msg   string `json:"msg"`
	}
	if json.Unmarshal(body, &parsed) == nil {
		if v := strings.TrimSpace(parsed.Error); v != "" {
			return v
		}
		if v := strings.TrimSpace(parsed.Msg); v != "" {
			return v
		}
	}
	return fallback
}
