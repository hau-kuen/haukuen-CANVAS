package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

type eagleLibraryMeta struct {
	Folders []eagleFolderNode `json:"folders"`
}

type eagleFolderNode struct {
	ID       string            `json:"id"`
	Name     string            `json:"name"`
	Children []eagleFolderNode `json:"children"`
}

type eagleItemMeta struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Ext        string   `json:"ext"`
	Size       int64    `json:"size"`
	Width      int      `json:"width"`
	Height     int      `json:"height"`
	Star       int      `json:"star"`
	Tags       []string `json:"tags"`
	Folders    []string `json:"folders"`
	Annotation string   `json:"annotation"`
	IsDeleted  bool     `json:"isDeleted"`
}

func validateEagleLibraryRoot(libraryPath string) (string, eagleLibraryMeta, error) {
	cleaned := filepath.Clean(strings.TrimSpace(libraryPath))
	if cleaned == "" || cleaned == "." {
		return "", eagleLibraryMeta{}, safeMessageError{message: "请填写 Eagle .library 文件夹路径"}
	}
	metaPath := filepath.Join(cleaned, "metadata.json")
	raw, err := os.ReadFile(metaPath)
	if err != nil {
		return "", eagleLibraryMeta{}, safeMessageError{message: "未找到有效的 Eagle 资源库 metadata.json，请检查路径"}
	}
	var meta eagleLibraryMeta
	if err := json.Unmarshal(raw, &meta); err != nil {
		return "", eagleLibraryMeta{}, safeMessageError{message: "解析 Eagle metadata.json 失败"}
	}
	imagesDir := filepath.Join(cleaned, "images")
	if info, err := os.Stat(imagesDir); err != nil || !info.IsDir() {
		return "", eagleLibraryMeta{}, safeMessageError{message: "Eagle 资源库缺少 images 目录"}
	}
	return cleaned, meta, nil
}

func flattenEagleFolders(nodes []eagleFolderNode, prefix string) (map[string]string, []model.EagleFolderInfo) {
	pathMap := map[string]string{}
	list := []model.EagleFolderInfo{}
	var walk func(items []eagleFolderNode, curPrefix string)
	walk = func(items []eagleFolderNode, curPrefix string) {
		for _, n := range items {
			full := n.Name
			if curPrefix != "" {
				full = curPrefix + "/" + n.Name
			}
			if n.ID != "" {
				pathMap[n.ID] = full
				list = append(list, model.EagleFolderInfo{
					ID:       n.ID,
					Name:     n.Name,
					FullPath: full,
				})
			}
			if len(n.Children) > 0 {
				walk(n.Children, full)
			}
		}
	}
	walk(nodes, prefix)
	return pathMap, list
}

func isSupportedEagleImageExt(ext string) bool {
	switch strings.ToLower(strings.TrimPrefix(strings.TrimSpace(ext), ".")) {
	case "jpg", "jpeg", "png", "webp":
		return true
	default:
		return false
	}
}

func findEagleImageFile(infoDir string, meta eagleItemMeta) (string, bool) {
	ext := strings.ToLower(strings.TrimPrefix(strings.TrimSpace(meta.Ext), "."))
	direct := filepath.Join(infoDir, meta.Name+"."+ext)
	if info, err := os.Stat(direct); err == nil && !info.IsDir() {
		return direct, true
	}
	entries, err := os.ReadDir(infoDir)
	if err != nil {
		return "", false
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if strings.HasSuffix(strings.ToLower(name), "_thumbnail.png") {
			continue
		}
		if isSupportedEagleImageExt(filepath.Ext(name)) {
			return filepath.Join(infoDir, name), true
		}
	}
	return "", false
}

// PreviewEagleLibrary 纯只读扫描 Eagle 资源库目录结构与标签统计（绝不写入 Eagle 原库）。
func PreviewEagleLibrary(ctx context.Context, libraryPath string) (model.EagleLibraryPreview, error) {
	user, ok := UserFromContext(ctx)
	if !ok || !UserHasPermission(user, "curate_team_asset") {
		return model.EagleLibraryPreview{}, safeMessageError{message: "需要管理员或「标精选」权限才能扫描 Eagle 资源库"}
	}
	root, meta, err := validateEagleLibraryRoot(libraryPath)
	if err != nil {
		return model.EagleLibraryPreview{}, err
	}
	_, folderList := flattenEagleFolders(meta.Folders, "")
	folderCounts := map[string]int{}
	folderTagged := map[string]int{}

	entries, err := os.ReadDir(filepath.Join(root, "images"))
	if err != nil {
		return model.EagleLibraryPreview{}, fmt.Errorf("读取 Eagle images 目录失败: %w", err)
	}

	preview := model.EagleLibraryPreview{
		LibraryPath: root,
		LibraryName: strings.TrimSuffix(filepath.Base(root), ".library"),
	}
	for _, entry := range entries {
		if !entry.IsDir() || !strings.HasSuffix(entry.Name(), ".info") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(root, "images", entry.Name(), "metadata.json"))
		if err != nil {
			continue
		}
		var item eagleItemMeta
		if err := json.Unmarshal(raw, &item); err != nil || item.IsDeleted || !isSupportedEagleImageExt(item.Ext) {
			continue
		}
		preview.TotalItems++
		hasTags := len(cleanTeamAssetTags(item.Tags)) > 0
		if hasTags {
			preview.TaggedItems++
		}
		if item.Star > 0 {
			preview.StarredItems++
		}
		for _, fid := range item.Folders {
			folderCounts[fid]++
			if hasTags {
				folderTagged[fid]++
			}
		}
	}

	for i := range folderList {
		folderList[i].ItemCount = folderCounts[folderList[i].ID]
		folderList[i].TaggedHint = folderTagged[folderList[i].ID]
	}
	sort.Slice(folderList, func(i, j int) bool {
		if folderList[i].ItemCount != folderList[j].ItemCount {
			return folderList[i].ItemCount > folderList[j].ItemCount
		}
		return folderList[i].FullPath < folderList[j].FullPath
	})
	preview.Folders = folderList
	return preview, nil
}

// ImportEagleLibrary 纯只读增量导入 Eagle 资源库到团队资产库（默认 readonly_ref 零磁盘复制）。
func ImportEagleLibrary(ctx context.Context, req model.EagleImportRequest) (model.EagleImportResult, error) {
	user, ok := UserFromContext(ctx)
	if !ok || !UserHasPermission(user, "curate_team_asset") {
		return model.EagleImportResult{}, safeMessageError{message: "需要管理员或「标精选」权限才能导入 Eagle 资源库"}
	}
	root, meta, err := validateEagleLibraryRoot(req.LibraryPath)
	if err != nil {
		return model.EagleImportResult{}, err
	}
	folderPathMap, _ := flattenEagleFolders(meta.Folders, "")
	allowedFolders := map[string]bool{}
	for _, fid := range req.FolderIDs {
		if trimmed := strings.TrimSpace(fid); trimmed != "" {
			allowedFolders[trimmed] = true
		}
	}

	mode := strings.ToLower(strings.TrimSpace(req.Mode))
	if mode != "copy" {
		mode = "readonly_ref"
	}
	scope, bucket := normalizeTeamAssetScopeBucket(model.TeamAssetScopeGlobal, req.Bucket)
	limit := req.Limit
	if limit <= 0 || limit > 50000 {
		limit = 50000
	}

	entries, err := os.ReadDir(filepath.Join(root, "images"))
	if err != nil {
		return model.EagleImportResult{}, fmt.Errorf("读取 Eagle images 目录失败: %w", err)
	}

	ownerName := strings.TrimSpace(user.DisplayName)
	if ownerName == "" {
		ownerName = user.Username
	}
	result := model.EagleImportResult{Mode: mode, Bucket: bucket}
	teamRoot := TeamAssetRootDir()

	for _, entry := range entries {
		if result.Matched >= limit {
			break
		}
		if !entry.IsDir() || !strings.HasSuffix(entry.Name(), ".info") {
			continue
		}
		infoDir := filepath.Join(root, "images", entry.Name())
		raw, err := os.ReadFile(filepath.Join(infoDir, "metadata.json"))
		if err != nil {
			continue
		}
		var item eagleItemMeta
		if err := json.Unmarshal(raw, &item); err != nil || item.IsDeleted || !isSupportedEagleImageExt(item.Ext) {
			continue
		}
		result.Scanned++

		if req.MinStar > 0 && item.Star < req.MinStar {
			continue
		}
		itemTags := cleanTeamAssetTags(item.Tags)
		if req.OnlyTagged && len(itemTags) == 0 {
			continue
		}
		if len(allowedFolders) > 0 {
			folderHit := false
			for _, fid := range item.Folders {
				if allowedFolders[fid] {
					folderHit = true
					break
				}
			}
			if !folderHit {
				continue
			}
		}

		imgAbsPath, foundFile := findEagleImageFile(infoDir, item)
		if !foundFile {
			result.Skipped++
			continue
		}
		result.Matched++

		eagleFolder := ""
		if len(item.Folders) > 0 {
			eagleFolder = folderPathMap[item.Folders[0]]
		}
		ts := now()

		if existing, exists, err := repository.FindTeamAssetByEagleID(item.ID); err == nil && exists {
			existing.Title = strings.TrimSpace(item.Name)
			existing.EagleFolder = eagleFolder
			existing.Tags = cleanTeamAssetTags(append(existing.Tags, itemTags...))
			if strings.TrimSpace(item.Annotation) != "" {
				existing.Annotation = strings.TrimSpace(item.Annotation)
			}
			if req.MarkFeature {
				existing.Featured = true
			}
			if existing.StorageMode == model.TeamAssetStorageExternalReadOnly {
				existing.FilePath = imgAbsPath
			}
			existing.UpdatedAt = ts
			if _, err := repository.SaveTeamAsset(existing); err == nil {
				result.Updated++
			} else {
				result.Skipped++
			}
			continue
		}

		storageMode := model.TeamAssetStorageExternalReadOnly
		sourceType := model.TeamAssetSourceEagleRef
		storedPath := imgAbsPath
		hashHex := ""
		sizeBytes := item.Size
		mimeType, ext := detectImageFormat(nil, imgAbsPath)

		if mode == "copy" {
			fileBytes, readErr := os.ReadFile(imgAbsPath)
			if readErr != nil {
				result.Skipped++
				continue
			}
			sum := sha256.Sum256(fileBytes)
			hashHex = hex.EncodeToString(sum[:])
			mimeType, ext = detectImageFormat(fileBytes, imgAbsPath)
			sizeBytes = int64(len(fileBytes))
			relDir := teamAssetBucketRelDir(scope, bucket, "")
			relPath := filepath.ToSlash(filepath.Join(relDir, fmt.Sprintf("%s_%s%s", sanitizePathSlug(item.Name, "eagle"), hashHex[:8], ext)))
			absDest := filepath.Join(teamRoot, filepath.FromSlash(relPath))
			if mkErr := os.MkdirAll(filepath.Dir(absDest), 0755); mkErr != nil {
				result.Skipped++
				continue
			}
			if wrErr := os.WriteFile(absDest, fileBytes, 0644); wrErr != nil {
				result.Skipped++
				continue
			}
			storageMode = model.TeamAssetStorageManaged
			sourceType = model.TeamAssetSourceEagleCopy
			storedPath = relPath
		}

		asset := model.TeamAsset{
			ID:          newID("tasset"),
			Scope:       scope,
			Bucket:      bucket,
			Title:       strings.TrimSpace(item.Name),
			SourceType:  sourceType,
			EagleItemID: item.ID,
			EagleFolder: eagleFolder,
			StorageMode: storageMode,
			FilePath:    storedPath,
			SHA256:      hashHex,
			MimeType:    mimeType,
			Width:       item.Width,
			Height:      item.Height,
			SizeBytes:   sizeBytes,
			Tags:        itemTags,
			QCStatus:    model.TeamAssetQCLightMaster,
			Featured:    req.MarkFeature,
			Annotation:  strings.TrimSpace(item.Annotation),
			OwnerUserID: user.ID,
			OwnerName:   ownerName,
			CreatedAt:   ts,
			UpdatedAt:   ts,
		}
		if _, err := repository.SaveTeamAsset(asset); err == nil {
			result.Created++
		} else {
			result.Skipped++
		}
	}

	return result, nil
}
