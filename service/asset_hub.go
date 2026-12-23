package service

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"log"
	"mime"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
)

const assetHubMaxAutoSyncBytes = 50 << 20 // 50MB

var (
	assetHubDragTokenOnce sync.Once
	assetHubDragToken     string
	assetHubDirectClient  = &http.Client{
		Timeout: 30 * time.Second,
		Transport: &http.Transport{
			Proxy: nil,
		},
	}
	fileContentPathPattern = regexp.MustCompile(`^/api/files/([^/]+)/content$`)
)

// AssetHubEnabled 判断服务端是否配置了局域网独立团队图库地址。
func AssetHubEnabled() bool {
	return AssetHubBaseURL() != ""
}

// AssetHubBaseURL 返回后端直连图库的地址（已去尾斜杠）。
func AssetHubBaseURL() string {
	return strings.TrimRight(strings.TrimSpace(config.Cfg.AssetHubURL), "/")
}

// AssetHubPublicURL 返回给浏览器展示与跨窗 CORS 校验用的图库对外地址。
func AssetHubPublicURL() string {
	if pub := strings.TrimRight(strings.TrimSpace(config.Cfg.AssetHubPublicURL), "/"); pub != "" {
		return pub
	}
	return AssetHubBaseURL()
}

// AssetHubDragToken 返回当前进程生命周期内有效的跨窗拉图令牌。
func AssetHubDragToken() string {
	assetHubDragTokenOnce.Do(func() {
		buf := make([]byte, 24)
		if _, err := rand.Read(buf); err == nil {
			assetHubDragToken = hex.EncodeToString(buf)
		} else {
			assetHubDragToken = fmt.Sprintf("drag-%d", time.Now().UnixNano())
		}
	})
	return assetHubDragToken
}

// VerifyAssetHubDragToken 使用常量时间比对校验跨窗拉图令牌。
func VerifyAssetHubDragToken(provided string) bool {
	expected := AssetHubDragToken()
	provided = strings.TrimSpace(provided)
	if expected == "" || provided == "" || len(expected) != len(provided) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(expected), []byte(provided)) == 1
}

// IsAllowedAssetHubOrigin 严格校验跨窗拖拽 Origin 是否匹配已配置的图库地址。
func IsAllowedAssetHubOrigin(origin string) bool {
	origin = strings.TrimSpace(origin)
	if origin == "" {
		return false
	}
	parsedOrigin, err := url.Parse(origin)
	if err != nil || parsedOrigin.Scheme == "" || parsedOrigin.Host == "" {
		return false
	}
	candidates := []string{AssetHubPublicURL(), AssetHubBaseURL()}
	for _, raw := range candidates {
		if raw == "" {
			continue
		}
		parsedCfg, err := url.Parse(raw)
		if err != nil || parsedCfg.Scheme == "" || parsedCfg.Host == "" {
			continue
		}
		if strings.EqualFold(parsedOrigin.Scheme, parsedCfg.Scheme) &&
			strings.EqualFold(parsedOrigin.Host, parsedCfg.Host) {
			return true
		}
		if strings.EqualFold(parsedOrigin.Scheme, parsedCfg.Scheme) &&
			parsedOrigin.Port() == parsedCfg.Port() &&
			isLoopbackHostname(parsedOrigin.Hostname()) &&
			isLoopbackHostname(parsedCfg.Hostname()) {
			return true
		}
	}
	return false
}

func isLoopbackHostname(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	return h == "127.0.0.1" || h == "localhost" || h == "::1"
}

func assetHubSignSecret() []byte {
	secret := strings.TrimSpace(config.Cfg.JWTSecret)
	if secret == "" {
		secret = AssetHubDragToken()
	}
	return []byte("asset-hub-media:" + secret)
}

// SignAssetHubMediaURL 生成供 <img> 标签直接使用的短效签名代理地址（透传用户归属以维持权限隔离）。
func SignAssetHubMediaURL(assetID, kind, username string, ttl time.Duration) string {
	if ttl <= 0 {
		ttl = 6 * time.Hour
	}
	exp := strconv.FormatInt(time.Now().Add(ttl).Unix(), 10)
	sig := computeAssetHubMediaSig(assetID, kind, username, exp)
	q := url.Values{}
	q.Set("u", username)
	q.Set("exp", exp)
	q.Set("sig", sig)
	return fmt.Sprintf("/api/asset-hub/assets/%s/%s?%s", url.PathEscape(assetID), kind, q.Encode())
}

// VerifyAssetHubMediaSignature 校验短效图片代理签名。
func VerifyAssetHubMediaSignature(assetID, kind, username, expStr, sig string) bool {
	exp, err := strconv.ParseInt(strings.TrimSpace(expStr), 10, 64)
	if err != nil || time.Now().Unix() > exp {
		return false
	}
	expected := computeAssetHubMediaSig(assetID, kind, username, strings.TrimSpace(expStr))
	if len(expected) != len(sig) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(expected), []byte(sig)) == 1
}

func computeAssetHubMediaSig(assetID, kind, username, expStr string) string {
	mac := hmac.New(sha256.New, assetHubSignSecret())
	_, _ = mac.Write([]byte(assetID + "|" + kind + "|" + username + "|" + expStr))
	return hex.EncodeToString(mac.Sum(nil))
}

// AssetHubRequest 向局域网图库发送带服务端代持身份头的直连请求。
func AssetHubRequest(ctx context.Context, user model.AuthUser, method, endpoint string, body io.Reader, contentType string) (*http.Response, error) {
	base := AssetHubBaseURL()
	if base == "" {
		return nil, errors.New("团队图库未配置")
	}
	target := base + endpoint
	req, err := http.NewRequestWithContext(ctx, method, target, body)
	if err != nil {
		return nil, err
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	if tok := strings.TrimSpace(config.Cfg.AssetHubToken); tok != "" {
		req.Header.Set("X-Hub-Token", tok)
	}
	if uname := strings.TrimSpace(user.Username); uname != "" {
		req.Header.Set("X-Hub-Act-As-Username", uname)
	}
	req.Header.Set("X-Hub-Source-App", "infinite_canvas")
	return assetHubDirectClient.Do(req)
}

// AssetHubUploadInput 描述上传到团队图库的原图与元数据。
type AssetHubUploadInput struct {
	Data               []byte
	Filename           string
	MimeType           string
	Name               string
	SourceType         string // "canvas_auto" | "canvas_saved" | "manual"
	OwnerName          string
	AIPrompt           string
	AINegativePrompt   string
	AIModel            string
	AIProvider         string
	SourceProjectID    string
	SourceProjectTitle string
	SourceNodeID       string
	FolderIDs          []string
	Tags               []string
	Annotation         string
}

// UploadAssetToHub 以 multipart/form-data 上传原图与完整元数据到团队图库。
func UploadAssetToHub(ctx context.Context, user model.AuthUser, input AssetHubUploadInput) (map[string]any, error) {
	if len(input.Data) == 0 {
		return nil, errors.New("图片内容为空")
	}
	mimeType := strings.TrimSpace(strings.Split(input.MimeType, ";")[0])
	if mimeType == "" || mimeType == "application/octet-stream" {
		mimeType = strings.TrimSpace(strings.Split(http.DetectContentType(input.Data), ";")[0])
	}
	ext := assetHubExtForMime(mimeType)
	filename := strings.TrimSpace(input.Filename)
	if filename == "" {
		filename = "canvas-image." + ext
	} else if !strings.Contains(filename, ".") {
		filename = filename + "." + ext
	}

	sourceType := strings.TrimSpace(input.SourceType)
	if sourceType == "" {
		sourceType = "canvas_saved"
	}
	ownerName := strings.TrimSpace(input.OwnerName)
	if ownerName == "" {
		ownerName = strings.TrimSpace(user.DisplayName)
	}
	if ownerName == "" {
		ownerName = strings.TrimSpace(user.Username)
	}
	name := strings.TrimSpace(input.Name)
	if name == "" {
		name = strings.TrimSuffix(path.Base(filename), path.Ext(filename))
	}
	if name == "" {
		name = "画布图片"
	}

	meta := map[string]any{
		"name":       name,
		"sourceType": sourceType,
	}
	if ownerName != "" {
		meta["ownerName"] = ownerName
	}
	if v := strings.TrimSpace(input.AIPrompt); v != "" {
		meta["aiPrompt"] = v
	}
	if v := strings.TrimSpace(input.AINegativePrompt); v != "" {
		meta["aiNegativePrompt"] = v
	}
	if v := strings.TrimSpace(input.AIModel); v != "" {
		meta["aiModel"] = v
	}
	if v := strings.TrimSpace(input.AIProvider); v != "" {
		meta["aiProvider"] = v
	}
	if v := strings.TrimSpace(input.SourceProjectID); v != "" {
		meta["sourceProjectId"] = v
	}
	if v := strings.TrimSpace(input.SourceProjectTitle); v != "" {
		meta["sourceProjectTitle"] = v
	}
	if v := strings.TrimSpace(input.SourceNodeID); v != "" {
		meta["sourceNodeId"] = v
	}
	if len(input.FolderIDs) > 0 {
		meta["folderIds"] = input.FolderIDs
	}
	if len(input.Tags) > 0 {
		meta["tags"] = input.Tags
	}
	if v := strings.TrimSpace(input.Annotation); v != "" {
		meta["annotation"] = v
	}

	metaJSON, err := json.Marshal(meta)
	if err != nil {
		return nil, err
	}

	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)
	h := make(textproto.MIMEHeader)
	h.Set("Content-Disposition", fmt.Sprintf(`form-data; name="file"; filename="%s"`, escapeMultipartQuote(filename)))
	h.Set("Content-Type", mimeType)
	part, err := writer.CreatePart(h)
	if err != nil {
		return nil, err
	}
	if _, err := part.Write(input.Data); err != nil {
		return nil, err
	}
	if err := writer.WriteField("metadata", string(metaJSON)); err != nil {
		return nil, err
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}

	resp, err := AssetHubRequest(ctx, user, http.MethodPost, "/api/v1/assets/upload", &buf, writer.FormDataContentType())
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("图库上传失败 (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(respBody)))
	}
	var parsed map[string]any
	if err := json.Unmarshal(respBody, &parsed); err != nil {
		return nil, err
	}
	return parsed, nil
}

// ExtractStorageObjectIDFromRef 从 storageKey（server:<id> 或裸 id）或 /api/files/<id>/content URL 提取文件对象 ID。
func ExtractStorageObjectIDFromRef(storageKey, rawURL string) string {
	key := strings.TrimSpace(storageKey)
	if strings.HasPrefix(key, "server:webdav:") {
		return ""
	}
	if strings.HasPrefix(key, "server:") {
		id := strings.TrimSpace(strings.TrimPrefix(key, "server:"))
		if id != "" && !strings.ContainsAny(id, "/\\") {
			return id
		}
	}
	rawURL = strings.TrimSpace(rawURL)
	if rawURL != "" {
		pathPart := rawURL
		if parsed, err := url.Parse(rawURL); err == nil && parsed.Path != "" {
			pathPart = parsed.Path
		}
		if m := fileContentPathPattern.FindStringSubmatch(pathPart); len(m) == 2 {
			if decoded, err := url.PathUnescape(m[1]); err == nil && strings.TrimSpace(decoded) != "" {
				return strings.TrimSpace(decoded)
			}
		}
	}
	if key != "" && !strings.Contains(key, ":") && !strings.ContainsAny(key, "/\\") {
		return key
	}
	return ""
}

// ResolveImageSourceBytes 读取画布图片来源（storageKey、data URL、/api/files/:id/content 或远程 http(s) URL）的字节与 MIME。
func ResolveImageSourceBytes(ctx context.Context, storageKey, rawURL string) ([]byte, string, error) {
	if objectID := ExtractStorageObjectIDFromRef(storageKey, rawURL); objectID != "" {
		dl, err := DownloadStorageObject(objectID, "")
		if err == nil {
			defer dl.Stream.Close()
			data, readErr := io.ReadAll(io.LimitReader(dl.Stream, assetHubMaxAutoSyncBytes+1))
			if readErr == nil && len(data) > 0 && int64(len(data)) <= assetHubMaxAutoSyncBytes {
				return data, dl.Object.MimeType, nil
			}
		}
	}

	src := strings.TrimSpace(rawURL)
	if strings.HasPrefix(src, "data:") {
		comma := strings.Index(src, ",")
		if comma <= 5 {
			return nil, "", errors.New("无效的 data URL")
		}
		header := src[5:comma]
		mimeType := strings.Split(header, ";")[0]
		if mimeType == "" {
			mimeType = "image/png"
		}
		if !strings.Contains(header, ";base64") {
			return nil, "", errors.New("仅支持 base64 data URL")
		}
		decoded, err := base64.StdEncoding.DecodeString(src[comma+1:])
		if err != nil {
			return nil, "", err
		}
		return decoded, mimeType, nil
	}

	if strings.HasPrefix(src, "http://") || strings.HasPrefix(src, "https://") {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, src, nil)
		if err != nil {
			return nil, "", err
		}
		req.Header.Set("Accept", "image/*,*/*;q=0.8")
		resp, err := SafeProxyHTTPClient().Do(req)
		if err != nil {
			return nil, "", err
		}
		defer resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return nil, "", fmt.Errorf("下载图片失败 (HTTP %d)", resp.StatusCode)
		}
		data, err := io.ReadAll(io.LimitReader(resp.Body, assetHubMaxAutoSyncBytes+1))
		if err != nil {
			return nil, "", err
		}
		if int64(len(data)) > assetHubMaxAutoSyncBytes {
			return nil, "", errors.New("图片超过 50MB 上限")
		}
		mimeType := strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0])
		if mimeType == "" || mimeType == "application/octet-stream" {
			mimeType = strings.TrimSpace(strings.Split(http.DetectContentType(data), ";")[0])
		}
		return data, mimeType, nil
	}

	return nil, "", errors.New("无法读取图片源")
}

// AssetHubAutoSyncInput 描述画布出图自动沉淀到团队图库的参数。
type AssetHubAutoSyncInput struct {
	ImageURLs        []string
	StorageKey       string
	Name             string
	Prompt           string
	NegativePrompt   string
	Model            string
	Provider         string
	ProjectID        string
	ProjectTitle     string
	NodeID           string
}

// AutoSyncGeneratedImagesToAssetHub 将无限画布生成的图片静默自动落入团队图库的「画布自动沉淀」（canvas_auto）并记录提示词。
func AutoSyncGeneratedImagesToAssetHub(user model.AuthUser, input AssetHubAutoSyncInput) {
	if !AssetHubEnabled() {
		return
	}
	sources := make([]string, 0, len(input.ImageURLs)+1)
	for _, u := range input.ImageURLs {
		if trimmed := strings.TrimSpace(u); trimmed != "" {
			sources = append(sources, trimmed)
		}
	}
	if len(sources) == 0 && strings.TrimSpace(input.StorageKey) != "" {
		sources = append(sources, "")
	}
	if len(sources) == 0 {
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()

	projectTitle := strings.TrimSpace(input.ProjectTitle)
	if projectTitle == "" && strings.TrimSpace(input.ProjectID) != "" {
		projectTitle = CanvasProjectTitle(input.ProjectID)
	}
	baseTitle := strings.TrimSpace(input.Name)
	if baseTitle == "" {
		baseTitle = truncateRunes(strings.TrimSpace(input.Prompt), 28)
	}
	if baseTitle == "" {
		baseTitle = "画布生成图片"
	}

	for idx, rawURL := range sources {
		sKey := ""
		if idx == 0 {
			sKey = input.StorageKey
		}
		data, mimeType, err := ResolveImageSourceBytes(ctx, sKey, rawURL)
		if err != nil {
			log.Printf("[asset-hub] auto-sync read image failed (user=%s project=%s idx=%d): %v", user.Username, input.ProjectID, idx, err)
			continue
		}
		if !strings.HasPrefix(strings.ToLower(mimeType), "image/") {
			detected := strings.TrimSpace(strings.Split(http.DetectContentType(data), ";")[0])
			if strings.HasPrefix(strings.ToLower(detected), "image/") {
				mimeType = detected
			} else {
				log.Printf("[asset-hub] auto-sync skip non-image mime=%s (user=%s)", mimeType, user.Username)
				continue
			}
		}

		name := baseTitle
		if len(sources) > 1 {
			name = fmt.Sprintf("%s #%d", baseTitle, idx+1)
		}
		ext := assetHubExtForMime(mimeType)
		_, err = UploadAssetToHub(ctx, user, AssetHubUploadInput{
			Data:               data,
			Filename:           fmt.Sprintf("canvas-gen-%d.%s", idx+1, ext),
			MimeType:           mimeType,
			Name:               name,
			SourceType:         "canvas_auto",
			OwnerName:          strings.TrimSpace(firstNonEmptyString(user.DisplayName, user.Username)),
			AIPrompt:           input.Prompt,
			AINegativePrompt:   input.NegativePrompt,
			AIModel:            input.Model,
			AIProvider:         input.Provider,
			SourceProjectID:    input.ProjectID,
			SourceProjectTitle: projectTitle,
			SourceNodeID:       input.NodeID,
		})
		if err != nil {
			log.Printf("[asset-hub] auto-sync upload failed (user=%s project=%s idx=%d): %v", user.Username, input.ProjectID, idx, err)
		}
	}
}

// DecodeImageDimensions 解析常见图片格式宽高（解析失败返回 0,0）。
func DecodeImageDimensions(data []byte) (int, int) {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return 0, 0
	}
	return cfg.Width, cfg.Height
}

func assetHubExtForMime(mimeType string) string {
	clean := strings.ToLower(strings.TrimSpace(strings.Split(mimeType, ";")[0]))
	switch clean {
	case "image/png":
		return "png"
	case "image/jpeg", "image/jpg":
		return "jpg"
	case "image/webp":
		return "webp"
	case "image/gif":
		return "gif"
	case "image/avif":
		return "avif"
	case "image/svg+xml":
		return "svg"
	case "image/bmp":
		return "bmp"
	}
	if exts, err := mime.ExtensionsByType(clean); err == nil && len(exts) > 0 {
		return strings.TrimPrefix(exts[0], ".")
	}
	return "png"
}

func escapeMultipartQuote(value string) string {
	r := strings.NewReplacer("\\", "_", "\"", "_", "\r", "", "\n", "")
	return r.Replace(value)
}

func truncateRunes(s string, maxLen int) string {
	runes := []rune(s)
	if len(runes) <= maxLen {
		return s
	}
	return string(runes[:maxLen])
}

func firstNonEmptyString(values ...string) string {
	for _, v := range values {
		if trimmed := strings.TrimSpace(v); trimmed != "" {
			return trimmed
		}
	}
	return ""
}
