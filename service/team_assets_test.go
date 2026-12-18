package service

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
)

func makeTestPNG(w, h int, c color.RGBA) []byte {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, c)
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

func TestTeamAssetUploadDedupPermissionsAndLineage(t *testing.T) {
	if config.Cfg.DatabaseDSN == "" {
		config.Cfg.DatabaseDSN = ":memory:"
	}
	tmpRoot := t.TempDir()
	prevRoot := config.Cfg.TeamAssetRoot
	config.Cfg.TeamAssetRoot = tmpRoot
	t.Cleanup(func() { config.Cfg.TeamAssetRoot = prevRoot })

	admin := model.AuthUser{
		ID:          "u_admin_test",
		Username:    "admin",
		Role:        model.UserRoleAdmin,
		Permissions: model.DefaultUserPermissions(model.UserRoleAdmin),
	}
	designerA := model.AuthUser{
		ID:          "u_designer_a",
		Username:    "designer_a",
		Role:        model.UserRoleUser,
		Permissions: model.DefaultUserPermissions(model.UserRoleUser), // canUpload=true, canCurate=false, canDelete=false
	}
	designerB := model.AuthUser{
		ID:          "u_designer_b",
		Username:    "designer_b",
		Role:        model.UserRoleUser,
		Permissions: model.DefaultUserPermissions(model.UserRoleUser),
	}

	ctxA := WithUser(context.Background(), designerA)
	ctxB := WithUser(context.Background(), designerB)
	ctxAdmin := WithUser(context.Background(), admin)

	pngBytes := makeTestPNG(800, 1000, color.RGBA{R: 220, G: 80, B: 40, A: 255})

	// 1. 普通用户无 canCurateTeamAsset 权限时，不能直接标精选
	if _, err := UploadTeamAsset(ctxA, UploadTeamAssetInput{
		Bucket:   model.TeamAssetBucketSelected,
		Title:    "forbidden_featured",
		Filename: "kv.png",
		Data:     pngBytes,
		Featured: true,
	}); err == nil {
		t.Fatal("expected error when user without canCurateTeamAsset uploads featured asset")
	}

	// 2. 普通用户正常上传项目初选图（带血缘和分面标签）
	saved, err := UploadTeamAsset(ctxA, UploadTeamAssetInput{
		Scope:          model.TeamAssetScopeProject,
		Bucket:         model.TeamAssetBucketSelected,
		ProjectName:    "Run_FW26",
		Title:          "天桥仰拍跑鞋POP",
		Filename:       "run_pop.png",
		Data:           pngBytes,
		Tags:           []string{"赛道/专业跑步", "动作/抬脚秀鞋", "机位/贴地仰拍"},
		Prompt:         "10mm tilted overpass running shoe POP",
		ModelName:      "nano-banana-2",
		ParentAssetIDs: []string{"tasset_ref_01", "tasset_sku_02"},
	})
	if err != nil {
		t.Fatalf("upload failed: %v", err)
	}
	t.Cleanup(func() { _ = DeleteTeamAsset(ctxAdmin, saved.ID) })

	if !strings.HasPrefix(saved.FilePath, "02_Projects/Run_FW26/02_Selected/") {
		t.Fatalf("unexpected readable folder path: %s", saved.FilePath)
	}
	if saved.Width != 800 || saved.Height != 1000 {
		t.Fatalf("unexpected image dimensions: %dx%d", saved.Width, saved.Height)
	}
	if saved.ThumbPath == "" {
		t.Fatal("expected 512px thumbnail to be generated")
	}
	if len(saved.ParentAssetIDs) != 2 {
		t.Fatalf("expected 2 parent lineage IDs, got %v", saved.ParentAssetIDs)
	}

	// 3. SHA256 自动去重并合并标签
	dup, err := UploadTeamAsset(ctxA, UploadTeamAssetInput{
		Bucket:   model.TeamAssetBucketSelected,
		Filename: "dup.png",
		Data:     pngBytes,
		Tags:     []string{"布光/正午硬直射光"},
	})
	if err != nil {
		t.Fatalf("dedup upload failed: %v", err)
	}
	if dup.ID != saved.ID {
		t.Fatalf("expected SHA256 dedup to reuse ID %s, got %s", saved.ID, dup.ID)
	}

	// 4. 另一位普通成员不能删除他人资产
	if err := DeleteTeamAsset(ctxB, saved.ID); err == nil {
		t.Fatal("expected designerB without canDeleteTeamAsset to be blocked from deleting designerA's asset")
	}

	// 5. 管理员可标精选并按多标签交集精准检索
	feat := true
	updated, err := UpdateTeamAsset(ctxAdmin, saved.ID, UpdateTeamAssetInput{Featured: &feat})
	if err != nil || !updated.Featured {
		t.Fatalf("admin should be able to mark featured: %v", err)
	}
	list, err := ListTeamAssets(ctxB, model.TeamAssetQuery{
		Tags: []string{"赛道/专业跑步", "布光/正午硬直射光"},
	})
	if err != nil {
		t.Fatalf("list failed: %v", err)
	}
	found := false
	for _, it := range list.Items {
		if it.ID == saved.ID {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected asset %s in multi-tag intersection query", saved.ID)
	}
}

func TestEagleReadOnlyPreviewImportAndSafeDelete(t *testing.T) {
	if config.Cfg.DatabaseDSN == "" {
		config.Cfg.DatabaseDSN = ":memory:"
	}
	tmpRoot := t.TempDir()
	prevRoot := config.Cfg.TeamAssetRoot
	config.Cfg.TeamAssetRoot = filepath.Join(tmpRoot, "team-assets")
	t.Cleanup(func() { config.Cfg.TeamAssetRoot = prevRoot })

	// 构造临时模拟 Eagle .library
	eagleRoot := filepath.Join(tmpRoot, "Mock.library")
	infoDir := filepath.Join(eagleRoot, "images", "EAGLE001.info")
	if err := os.MkdirAll(infoDir, 0755); err != nil {
		t.Fatal(err)
	}
	origImgPath := filepath.Join(infoDir, "editorial_shot.png")
	if err := os.WriteFile(origImgPath, makeTestPNG(600, 800, color.RGBA{R: 30, G: 120, B: 200, A: 255}), 0644); err != nil {
		t.Fatal(err)
	}
	libMeta := `{"folders":[{"id":"F1","name":"韩国摄影师","children":[{"id":"F2","name":"权炯大","children":[]}]}]}`
	if err := os.WriteFile(filepath.Join(eagleRoot, "metadata.json"), []byte(libMeta), 0644); err != nil {
		t.Fatal(err)
	}
	itemMeta := map[string]any{
		"id":         "EAGLE001",
		"name":       "editorial_shot",
		"ext":        "png",
		"size":       1024,
		"width":      600,
		"height":     800,
		"star":       5,
		"tags":       []string{"机位/贴地仰拍", "风格/韩系清冷Editorial"},
		"folders":    []string{"F2"},
		"annotation": "【核心看点】低角度极简留白",
		"isDeleted":  false,
	}
	rawMeta, _ := json.Marshal(itemMeta)
	if err := os.WriteFile(filepath.Join(infoDir, "metadata.json"), rawMeta, 0644); err != nil {
		t.Fatal(err)
	}

	admin := model.AuthUser{
		ID:          "u_admin_eagle",
		Username:    "admin",
		Role:        model.UserRoleAdmin,
		Permissions: model.DefaultUserPermissions(model.UserRoleAdmin),
	}
	ctx := WithUser(context.Background(), admin)

	preview, err := PreviewEagleLibrary(ctx, eagleRoot)
	if err != nil {
		t.Fatalf("preview failed: %v", err)
	}
	if preview.TotalItems != 1 || preview.TaggedItems != 1 || preview.StarredItems != 1 {
		t.Fatalf("unexpected preview stats: %+v", preview)
	}

	res1, err := ImportEagleLibrary(ctx, model.EagleImportRequest{
		LibraryPath: eagleRoot,
		Mode:        "readonly_ref",
		FolderIDs:   []string{"F2"},
		MinStar:     4,
		OnlyTagged:  true,
	})
	if err != nil {
		t.Fatalf("import failed: %v", err)
	}
	if res1.Created != 1 || res1.Updated != 0 {
		t.Fatalf("expected 1 created, got %+v", res1)
	}

	// 第二次增量导入应更新而非重复创建
	res2, err := ImportEagleLibrary(ctx, model.EagleImportRequest{
		LibraryPath: eagleRoot,
		Mode:        "readonly_ref",
		FolderIDs:   []string{"F2"},
	})
	if err != nil {
		t.Fatalf("re-import failed: %v", err)
	}
	if res2.Created != 0 || res2.Updated != 1 {
		t.Fatalf("expected 1 updated on incremental re-import, got %+v", res2)
	}

	// 验证按需缩略图生成 & 删除团队库记录绝不删除 Eagle 原图
	list, err := ListTeamAssets(ctx, model.TeamAssetQuery{SourceType: model.TeamAssetSourceEagleRef, EagleFolder: "权炯大"})
	if err != nil || len(list.Items) == 0 {
		t.Fatalf("expected imported eagle asset in query: err=%v len=%d", err, len(list.Items))
	}
	assetID := list.Items[0].ID
	thumbPath, _, err := ResolveTeamAssetThumbPath(assetID)
	if err != nil || thumbPath == "" {
		t.Fatalf("expected lazy thumb generation to succeed: %v", err)
	}
	if err := DeleteTeamAsset(ctx, assetID); err != nil {
		t.Fatalf("delete failed: %v", err)
	}
	if _, err := os.Stat(origImgPath); err != nil {
		t.Fatalf("CRITICAL: Eagle original file must NEVER be deleted when removing readonly_ref team asset: %v", err)
	}
}
