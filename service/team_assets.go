package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"image"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

const (
	teamAssetThumbMaxSide = 512
	teamAssetMaxUploadMB  = 30
)

var safePathSlugRe = regexp.MustCompile(`[^a-zA-Z0-9\p{Han}_-]+`)

func TeamAssetRootDir() string {
	root := strings.TrimSpace(config.Cfg.TeamAssetRoot)
	if root == "" {
		root = "data/team-assets"
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		return filepath.Clean(root)
	}
	return abs
}

func normalizeTeamAssetScopeBucket(scope string, bucket string) (string, string) {
	b := strings.ToLower(strings.TrimSpace(bucket))
	switch b {
	case model.TeamAssetBucketBrandKV,
		model.TeamAssetBucketProductBase,
		model.TeamAssetBucketModelsID,
		model.TeamAssetBucketLightingSets:
		return model.TeamAssetScopeGlobal, b
	case model.TeamAssetBucketRawGen,
		model.TeamAssetBucketSelected,
		model.TeamAssetBucketFinalDelivery:
		return model.TeamAssetScopeProject, b
	}
	if strings.EqualFold(strings.TrimSpace(scope), model.TeamAssetScopeProject) {
		return model.TeamAssetScopeProject, model.TeamAssetBucketSelected
	}
	return model.TeamAssetScopeGlobal, model.TeamAssetBucketLightingSets
}

func normalizeTeamAssetQCStatus(status string, bucket string) string {
	switch strings.ToLower(strings.TrimSpace(status)) {
	case model.TeamAssetQCRaw,
		model.TeamAssetQCStructureOK,
		model.TeamAssetQCNeedsRetouch,
		model.TeamAssetQCLightMaster,
		model.TeamAssetQCClientApproved:
		return strings.ToLower(strings.TrimSpace(status))
	}
	if bucket == model.TeamAssetBucketRawGen {
		return model.TeamAssetQCRaw
	}
	return model.TeamAssetQCStructureOK
}

func sanitizePathSlug(raw string, fallback string) string {
	cleaned := strings.Trim(safePathSlugRe.ReplaceAllString(strings.TrimSpace(raw), "_"), "_-")
	if cleaned == "" {
		return fallback
	}
	runes := []rune(cleaned)
	if len(runes) > 48 {
		return string(runes[:48])
	}
	return cleaned
}

func teamAssetBucketRelDir(scope string, bucket string, projectName string) string {
	if scope == model.TeamAssetScopeProject {
		proj := sanitizePathSlug(projectName, "Default_Project")
		switch bucket {
		case model.TeamAssetBucketRawGen:
			return filepath.Join("02_Projects", proj, "01_Raw_Gen")
		case model.TeamAssetBucketFinalDelivery:
			return filepath.Join("02_Projects", proj, "03_Final_Delivery")
		default:
			return filepath.Join("02_Projects", proj, "02_Selected")
		}
	}
	switch bucket {
	case model.TeamAssetBucketBrandKV:
		return filepath.Join("01_Global_Assets", "Brand_KV")
	case model.TeamAssetBucketProductBase:
		return filepath.Join("01_Global_Assets", "Product_Base")
	case model.TeamAssetBucketModelsID:
		return filepath.Join("01_Global_Assets", "Models_ID")
	default:
		return filepath.Join("01_Global_Assets", "Lighting_Sets")
	}
}

func cleanTeamAssetTags(tags []string) []string {
	out := make([]string, 0, len(tags))
	seen := map[string]bool{}
	for _, raw := range tags {
		t := strings.TrimSpace(raw)
		if t == "" || seen[t] {
			continue
		}
		seen[t] = true
		out = append(out, t)
	}
	return out
}

func decorateTeamAssetURLs(item *model.TeamAsset) {
	if item.ID == "" {
		return
	}
	item.FileURL = fmt.Sprintf("/api/team-assets/%s/file", item.ID)
	item.ThumbURL = fmt.Sprintf("/api/team-assets/%s/thumb", item.ID)
}

func ListTeamAssets(ctx context.Context, q model.TeamAssetQuery) (model.TeamAssetList, error) {
	if _, ok := UserFromContext(ctx); !ok {
		return model.TeamAssetList{}, safeMessageError{message: "请先登录"}
	}
	items, total, err := repository.ListTeamAssets(q)
	if err != nil {
		return model.TeamAssetList{}, err
	}
	for i := range items {
		decorateTeamAssetURLs(&items[i])
	}
	topTags, buckets, projects, folders, err := repository.ListTeamAssetFacets(q)
	if err != nil {
		return model.TeamAssetList{}, err
	}
	return model.TeamAssetList{
		Items:     items,
		Total:     total,
		TopTags:   topTags,
		Buckets:   buckets,
		Projects:  projects,
		Folders:   folders,
		AssetRoot: TeamAssetRootDir(),
	}, nil
}

func GetTeamAssetStats(ctx context.Context) (model.TeamAssetStats, error) {
	if _, ok := UserFromContext(ctx); !ok {
		return model.TeamAssetStats{}, safeMessageError{message: "请先登录"}
	}
	stats, err := repository.GetTeamAssetStats()
	if err != nil {
		return model.TeamAssetStats{}, err
	}
	stats.AssetRoot = TeamAssetRootDir()
	return stats, nil
}

type UploadTeamAssetInput struct {
	Scope          string
	Bucket         string
	ProjectName    string
	Title          string
	SourceType     string
	Filename       string
	Data           []byte
	DataURL        string
	Tags           []string
	QCStatus       string
	Featured       bool
	Annotation     string
	Prompt         string
	ModelName      string
	ParentAssetIDs []string
	LineageExtra   string
}

func UploadTeamAsset(ctx context.Context, input UploadTeamAssetInput) (model.TeamAsset, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return model.TeamAsset{}, safeMessageError{message: "请先登录"}
	}
	if !UserHasPermission(user, "upload_team_asset") {
		return model.TeamAsset{}, safeMessageError{message: "无权上传团队资产，请联系管理员在权限操控板开通「上传资产」"}
	}

	rawBytes, mimeType, ext, err := decodeTeamAssetPayload(input.Data, input.DataURL, input.Filename)
	if err != nil {
		return model.TeamAsset{}, err
	}
	if len(rawBytes) == 0 {
		return model.TeamAsset{}, safeMessageError{message: "图片内容为空"}
	}
	if len(rawBytes) > teamAssetMaxUploadMB*1024*1024 {
		return model.TeamAsset{}, safeMessageError{message: fmt.Sprintf("单张资产不能超过 %dMB", teamAssetMaxUploadMB)}
	}

	scope, bucket := normalizeTeamAssetScopeBucket(input.Scope, input.Bucket)
	qcStatus := normalizeTeamAssetQCStatus(input.QCStatus, bucket)
	if (input.Featured || qcStatus == model.TeamAssetQCClientApproved) && !UserHasPermission(user, "curate_team_asset") {
		return model.TeamAsset{}, safeMessageError{message: "无权标精选或标记甲方已过，请联系管理员开通「标精选」权限"}
	}

	sum := sha256.Sum256(rawBytes)
	hashHex := hex.EncodeToString(sum[:])
	if existing, found, err := repository.FindTeamAssetBySHA256(hashHex); err == nil && found {
		// SHA256 命中已存在资产：合并新标签/血缘并直接复用，避免局域网重复存图
		mergedTags := cleanTeamAssetTags(append(existing.Tags, input.Tags...))
		existing.Tags = mergedTags
		if existing.Prompt == "" && strings.TrimSpace(input.Prompt) != "" {
			existing.Prompt = strings.TrimSpace(input.Prompt)
		}
		if existing.Annotation == "" && strings.TrimSpace(input.Annotation) != "" {
			existing.Annotation = strings.TrimSpace(input.Annotation)
		}
		existing.UpdatedAt = now()
		saved, saveErr := repository.SaveTeamAsset(existing)
		if saveErr != nil {
			return model.TeamAsset{}, saveErr
		}
		decorateTeamAssetURLs(&saved)
		return saved, nil
	}

	width, height := decodeImageSize(rawBytes)
	id := newID("tasset")
	title := strings.TrimSpace(input.Title)
	if title == "" {
		title = strings.TrimSuffix(filepath.Base(strings.TrimSpace(input.Filename)), filepath.Ext(strings.TrimSpace(input.Filename)))
	}
	if title == "" {
		title = id
	}

	root := TeamAssetRootDir()
	relDir := teamAssetBucketRelDir(scope, bucket, input.ProjectName)
	fileName := fmt.Sprintf("%s_%s%s", sanitizePathSlug(title, "asset"), hashHex[:8], ext)
	relPath := filepath.ToSlash(filepath.Join(relDir, fileName))
	absPath := filepath.Join(root, filepath.FromSlash(relPath))
	if err := os.MkdirAll(filepath.Dir(absPath), 0755); err != nil {
		return model.TeamAsset{}, fmt.Errorf("创建资产目录失败: %w", err)
	}
	if err := os.WriteFile(absPath, rawBytes, 0644); err != nil {
		return model.TeamAsset{}, fmt.Errorf("写入资产文件失败: %w", err)
	}

	thumbRel := filepath.ToSlash(filepath.Join(".thumbs", hashHex[:16]+".jpg"))
	thumbAbs := filepath.Join(root, filepath.FromSlash(thumbRel))
	if err := writeJPEGThumbnail(rawBytes, thumbAbs, teamAssetThumbMaxSide); err != nil {
		thumbRel = ""
	}

	sourceType := strings.TrimSpace(input.SourceType)
	if sourceType == "" {
		sourceType = model.TeamAssetSourceUpload
	}
	ownerName := strings.TrimSpace(user.DisplayName)
	if ownerName == "" {
		ownerName = user.Username
	}
	ts := now()
	item := model.TeamAsset{
		ID:             id,
		Scope:          scope,
		Bucket:         bucket,
		ProjectName:    strings.TrimSpace(input.ProjectName),
		Title:          title,
		SourceType:     sourceType,
		StorageMode:    model.TeamAssetStorageManaged,
		FilePath:       relPath,
		ThumbPath:      thumbRel,
		SHA256:         hashHex,
		MimeType:       mimeType,
		Width:          width,
		Height:         height,
		SizeBytes:      int64(len(rawBytes)),
		Tags:           cleanTeamAssetTags(input.Tags),
		QCStatus:       qcStatus,
		Featured:       input.Featured,
		Annotation:     strings.TrimSpace(input.Annotation),
		Prompt:         strings.TrimSpace(input.Prompt),
		ModelName:      strings.TrimSpace(input.ModelName),
		ParentAssetIDs: cleanTeamAssetTags(input.ParentAssetIDs),
		LineageExtra:   strings.TrimSpace(input.LineageExtra),
		OwnerUserID:    user.ID,
		OwnerName:      ownerName,
		CreatedAt:      ts,
		UpdatedAt:      ts,
	}
	saved, err := repository.SaveTeamAsset(item)
	if err != nil {
		return model.TeamAsset{}, err
	}
	decorateTeamAssetURLs(&saved)
	return saved, nil
}

type UpdateTeamAssetInput struct {
	Title       *string   `json:"title"`
	Scope       *string   `json:"scope"`
	Bucket      *string   `json:"bucket"`
	ProjectName *string   `json:"projectName"`
	Tags        *[]string `json:"tags"`
	QCStatus    *string   `json:"qcStatus"`
	Featured    *bool     `json:"featured"`
	Annotation  *string   `json:"annotation"`
	Prompt      *string   `json:"prompt"`
}

func UpdateTeamAsset(ctx context.Context, id string, patch UpdateTeamAssetInput) (model.TeamAsset, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return model.TeamAsset{}, safeMessageError{message: "请先登录"}
	}
	item, found, err := repository.GetTeamAsset(strings.TrimSpace(id))
	if err != nil {
		return model.TeamAsset{}, err
	}
	if !found {
		return model.TeamAsset{}, safeMessageError{message: "资产不存在"}
	}

	canCurate := UserHasPermission(user, "curate_team_asset")
	isOwner := item.OwnerUserID != "" && item.OwnerUserID == user.ID
	if !isOwner && !canCurate {
		return model.TeamAsset{}, safeMessageError{message: "无权修改他人资产，请联系管理员开通「标精选」权限"}
	}
	if patch.Featured != nil && *patch.Featured != item.Featured && !canCurate {
		return model.TeamAsset{}, safeMessageError{message: "无权修改精选状态，请联系管理员开通「标精选」权限"}
	}
	if patch.QCStatus != nil {
		nextStatus := normalizeTeamAssetQCStatus(*patch.QCStatus, item.Bucket)
		if (nextStatus == model.TeamAssetQCClientApproved || nextStatus == model.TeamAssetQCLightMaster) && !canCurate {
			return model.TeamAsset{}, safeMessageError{message: "无权标记终稿/主光影参考，请联系管理员开通「标精选」权限"}
		}
		item.QCStatus = nextStatus
	}
	if patch.Title != nil && strings.TrimSpace(*patch.Title) != "" {
		item.Title = strings.TrimSpace(*patch.Title)
	}
	if patch.Bucket != nil || patch.Scope != nil {
		s := item.Scope
		b := item.Bucket
		if patch.Scope != nil {
			s = *patch.Scope
		}
		if patch.Bucket != nil {
			b = *patch.Bucket
		}
		item.Scope, item.Bucket = normalizeTeamAssetScopeBucket(s, b)
	}
	if patch.ProjectName != nil {
		item.ProjectName = strings.TrimSpace(*patch.ProjectName)
	}
	if patch.Tags != nil {
		item.Tags = cleanTeamAssetTags(*patch.Tags)
	}
	if patch.Featured != nil {
		item.Featured = *patch.Featured
	}
	if patch.Annotation != nil {
		item.Annotation = strings.TrimSpace(*patch.Annotation)
	}
	if patch.Prompt != nil {
		item.Prompt = strings.TrimSpace(*patch.Prompt)
	}
	item.UpdatedAt = now()

	saved, err := repository.SaveTeamAsset(item)
	if err != nil {
		return model.TeamAsset{}, err
	}
	decorateTeamAssetURLs(&saved)
	return saved, nil
}

func DeleteTeamAsset(ctx context.Context, id string) error {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return safeMessageError{message: "请先登录"}
	}
	item, found, err := repository.GetTeamAsset(strings.TrimSpace(id))
	if err != nil {
		return err
	}
	if !found {
		return safeMessageError{message: "资产不存在"}
	}
	isOwner := item.OwnerUserID != "" && item.OwnerUserID == user.ID
	if !isOwner && !UserHasPermission(user, "delete_team_asset") {
		return safeMessageError{message: "无权删除他人资产，请联系管理员开通「删他人资产」权限"}
	}
	if err := repository.DeleteTeamAsset(item.ID); err != nil {
		return err
	}
	// 严禁删除 external_readonly（Eagle 原库）里的原图！仅清理托管文件及缩略图缓存。
	root := TeamAssetRootDir()
	if item.StorageMode == model.TeamAssetStorageManaged && item.FilePath != "" {
		if abs, ok := safeJoinUnderRoot(root, item.FilePath); ok {
			_ = os.Remove(abs)
		}
	}
	if item.ThumbPath != "" {
		if abs, ok := safeJoinUnderRoot(root, item.ThumbPath); ok {
			_ = os.Remove(abs)
		}
	}
	return nil
}

func ResolveTeamAssetFilePath(id string) (string, model.TeamAsset, error) {
	item, found, err := repository.GetTeamAsset(strings.TrimSpace(id))
	if err != nil {
		return "", model.TeamAsset{}, err
	}
	if !found {
		return "", model.TeamAsset{}, safeMessageError{message: "资产不存在"}
	}
	if item.StorageMode == model.TeamAssetStorageExternalReadOnly {
		cleanPath := filepath.Clean(item.FilePath)
		if _, err := os.Stat(cleanPath); err != nil {
			return "", item, safeMessageError{message: "外部只读原图不存在或已被移动"}
		}
		return cleanPath, item, nil
	}
	abs, ok := safeJoinUnderRoot(TeamAssetRootDir(), item.FilePath)
	if !ok {
		return "", item, safeMessageError{message: "非法资产路径"}
	}
	if _, err := os.Stat(abs); err != nil {
		return "", item, safeMessageError{message: "资产文件不存在"}
	}
	return abs, item, nil
}

func ResolveTeamAssetThumbPath(id string) (string, model.TeamAsset, error) {
	origPath, item, err := ResolveTeamAssetFilePath(id)
	if err != nil {
		return "", item, err
	}
	root := TeamAssetRootDir()
	if item.ThumbPath != "" {
		if abs, ok := safeJoinUnderRoot(root, item.ThumbPath); ok {
			if _, statErr := os.Stat(abs); statErr == nil {
				return abs, item, nil
			}
		}
	}
	// 按需懒生成 512px 缩略图（特别适用于 5 万张 Eagle 只读引用，零初始等待）
	thumbKey := item.ID
	if len(item.SHA256) >= 16 {
		thumbKey = item.SHA256[:16]
	}
	thumbRel := filepath.ToSlash(filepath.Join(".thumbs", thumbKey+".jpg"))
	thumbAbs := filepath.Join(root, filepath.FromSlash(thumbRel))
	if _, statErr := os.Stat(thumbAbs); statErr == nil {
		return thumbAbs, item, nil
	}
	raw, readErr := os.ReadFile(origPath)
	if readErr != nil {
		return origPath, item, nil
	}
	if err := writeJPEGThumbnail(raw, thumbAbs, teamAssetThumbMaxSide); err != nil {
		return origPath, item, nil
	}
	item.ThumbPath = thumbRel
	_, _ = repository.SaveTeamAsset(item)
	return thumbAbs, item, nil
}

func safeJoinUnderRoot(root string, rel string) (string, bool) {
	cleanRoot, err := filepath.Abs(root)
	if err != nil {
		return "", false
	}
	candidate := filepath.Clean(filepath.Join(cleanRoot, filepath.FromSlash(rel)))
	relCheck, err := filepath.Rel(cleanRoot, candidate)
	if err != nil || relCheck == ".." || strings.HasPrefix(relCheck, ".."+string(os.PathSeparator)) || filepath.IsAbs(relCheck) {
		return "", false
	}
	return candidate, true
}

func decodeTeamAssetPayload(data []byte, dataURL string, filename string) ([]byte, string, string, error) {
	if len(data) > 0 {
		mimeType, ext := detectImageFormat(data, filename)
		return data, mimeType, ext, nil
	}
	trimmed := strings.TrimSpace(dataURL)
	if trimmed == "" {
		return nil, "", "", safeMessageError{message: "缺少图片文件或 dataUrl"}
	}
	mimeHint := ""
	b64Part := trimmed
	if strings.HasPrefix(trimmed, "data:") {
		header, payload, ok := strings.Cut(trimmed, ",")
		if !ok {
			return nil, "", "", safeMessageError{message: "图片 dataUrl 格式无效"}
		}
		b64Part = payload
		if semi := strings.Index(header, ";"); semi > 5 {
			mimeHint = strings.ToLower(strings.TrimSpace(header[5:semi]))
		}
	}
	decoded, err := base64.StdEncoding.DecodeString(strings.TrimSpace(b64Part))
	if err != nil {
		return nil, "", "", safeMessageError{message: "图片 Base64 解码失败"}
	}
	mimeType, ext := detectImageFormat(decoded, filename)
	if mimeHint != "" && strings.HasPrefix(mimeHint, "image/") {
		mimeType = mimeHint
		switch mimeHint {
		case "image/png":
			ext = ".png"
		case "image/webp":
			ext = ".webp"
		case "image/jpeg", "image/jpg":
			ext = ".jpg"
		}
	}
	return decoded, mimeType, ext, nil
}

func detectImageFormat(data []byte, filename string) (string, string) {
	if len(data) >= 12 && string(data[:4]) == "RIFF" && string(data[8:12]) == "WEBP" {
		return "image/webp", ".webp"
	}
	if len(data) >= 8 && string(data[:8]) == "\x89PNG\r\n\x1a\n" {
		return "image/png", ".png"
	}
	if len(data) >= 3 && data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF {
		return "image/jpeg", ".jpg"
	}
	ext := strings.ToLower(filepath.Ext(strings.TrimSpace(filename)))
	switch ext {
	case ".png":
		return "image/png", ".png"
	case ".webp":
		return "image/webp", ".webp"
	default:
		return "image/jpeg", ".jpg"
	}
}

func decodeImageSize(data []byte) (int, int) {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return 0, 0
	}
	return cfg.Width, cfg.Height
}

func writeJPEGThumbnail(raw []byte, targetPath string, maxSide int) error {
	src, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return err
	}
	bounds := src.Bounds()
	w := bounds.Dx()
	h := bounds.Dy()
	if w <= 0 || h <= 0 {
		return fmt.Errorf("invalid image bounds")
	}
	dstW, dstH := w, h
	if w > maxSide || h > maxSide {
		if w >= h {
			dstW = maxSide
			dstH = max(1, int(float64(h)*float64(maxSide)/float64(w)))
		} else {
			dstH = maxSide
			dstW = max(1, int(float64(w)*float64(maxSide)/float64(h)))
		}
	}
	dst := resizeNearestBilinear(src, dstW, dstH)
	if err := os.MkdirAll(filepath.Dir(targetPath), 0755); err != nil {
		return err
	}
	var out bytes.Buffer
	if err := jpeg.Encode(&out, dst, &jpeg.Options{Quality: 82}); err != nil {
		return err
	}
	return os.WriteFile(targetPath, out.Bytes(), 0644)
}

func resizeNearestBilinear(src image.Image, dstW int, dstH int) *image.RGBA {
	bounds := src.Bounds()
	srcW := bounds.Dx()
	srcH := bounds.Dy()
	dst := image.NewRGBA(image.Rect(0, 0, dstW, dstH))
	if dstW == srcW && dstH == srcH {
		for y := 0; y < dstH; y++ {
			for x := 0; x < dstW; x++ {
				dst.Set(x, y, src.At(bounds.Min.X+x, bounds.Min.Y+y))
			}
		}
		return dst
	}
	scaleX := float64(srcW) / float64(dstW)
	scaleY := float64(srcH) / float64(dstH)
	for y := 0; y < dstH; y++ {
		sy := bounds.Min.Y + int(float64(y)*scaleY)
		if sy >= bounds.Max.Y {
			sy = bounds.Max.Y - 1
		}
		for x := 0; x < dstW; x++ {
			sx := bounds.Min.X + int(float64(x)*scaleX)
			if sx >= bounds.Max.X {
				sx = bounds.Max.X - 1
			}
			dst.Set(x, y, src.At(sx, sy))
		}
	}
	return dst
}
