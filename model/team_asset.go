package model

// TeamAsset 团队局域网共享资产库记录（支持 全局母库 / 单项目库、Eagle 只读引用、生成血缘与商业质检状态）。
type TeamAsset struct {
	ID             string   `json:"id" gorm:"primaryKey;size:64"`
	Scope          string   `json:"scope" gorm:"size:32;index"`          // global | project
	Bucket         string   `json:"bucket" gorm:"size:64;index"`         // brand_kv | product_base | models_id | lighting_sets | raw_gen | selected | final_delivery
	ProjectName    string   `json:"projectName" gorm:"size:128;index"`   // scope=project 时的项目/企划名
	Title          string   `json:"title" gorm:"size:255"`
	SourceType     string   `json:"sourceType" gorm:"size:32;index"`     // upload | canvas_gen | eagle_ref | eagle_copy
	EagleItemID    string   `json:"eagleItemId" gorm:"size:64;index"`    // Eagle 增量同步去重 ID
	EagleFolder    string   `json:"eagleFolder" gorm:"size:255;index"`   // Eagle 摄影师/原目录路径
	StorageMode    string   `json:"storageMode" gorm:"size:32"`          // managed | external_readonly
	FilePath       string   `json:"filePath" gorm:"size:1024"`           // managed 存相对路径；external_readonly 存只读原图路径
	ThumbPath      string   `json:"thumbPath" gorm:"size:1024"`          // 相对 TeamAssetRoot 的 512px 缩略图缓存路径
	SHA256         string   `json:"sha256" gorm:"size:64;index"`         // 文件去重指纹
	MimeType       string   `json:"mimeType" gorm:"size:64"`
	Width          int      `json:"width"`
	Height         int      `json:"height"`
	SizeBytes      int64    `json:"sizeBytes"`
	Tags           []string `json:"tags" gorm:"serializer:json"`         // 支持分面短词前缀，如 动作/抬脚秀鞋、布光/硬直射日光
	QCStatus       string   `json:"qcStatus" gorm:"size:32;index"`       // raw | structure_ok | needs_retouch | light_master | client_approved
	Featured       bool     `json:"featured" gorm:"index"`               // 主图/精选标记（受 canCurateTeamAsset 权限控制）
	Annotation     string   `json:"annotation" gorm:"type:text"`         // 美术指导笔记（【核心看点】/【KV复用】）
	Prompt         string   `json:"prompt" gorm:"type:text"`             // 生成提示词（若有）
	ModelName      string   `json:"modelName" gorm:"size:128"`           // 生成模型（Soul 2.0 / Nano Banana 2 等）
	ParentAssetIDs []string `json:"parentAssetIds" gorm:"serializer:json"` // 上游参考图/SKU 血缘 ID
	LineageExtra   string   `json:"lineageExtra" gorm:"type:text"`       // 扩展血缘 JSON（焦段/seed/canvasId/nodeId）
	OwnerUserID    string   `json:"ownerUserId" gorm:"size:64;index"`
	OwnerName      string   `json:"ownerName" gorm:"size:128"`
	CreatedAt      string   `json:"createdAt" gorm:"size:64;index"`
	UpdatedAt      string   `json:"updatedAt" gorm:"size:64;index"`

	// 仅接口返回的访问路径，不落库。
	FileURL  string `json:"fileUrl" gorm:"-"`
	ThumbURL string `json:"thumbUrl" gorm:"-"`
}

const (
	TeamAssetScopeGlobal  = "global"
	TeamAssetScopeProject = "project"

	TeamAssetBucketBrandKV       = "brand_kv"
	TeamAssetBucketProductBase   = "product_base"
	TeamAssetBucketModelsID      = "models_id"
	TeamAssetBucketLightingSets  = "lighting_sets"
	TeamAssetBucketRawGen        = "raw_gen"
	TeamAssetBucketSelected      = "selected"
	TeamAssetBucketFinalDelivery = "final_delivery"

	TeamAssetSourceUpload    = "upload"
	TeamAssetSourceCanvasGen = "canvas_gen"
	TeamAssetSourceEagleRef  = "eagle_ref"
	TeamAssetSourceEagleCopy = "eagle_copy"

	TeamAssetStorageManaged          = "managed"
	TeamAssetStorageExternalReadOnly = "external_readonly"

	TeamAssetQCRaw            = "raw"
	TeamAssetQCStructureOK    = "structure_ok"
	TeamAssetQCNeedsRetouch   = "needs_retouch"
	TeamAssetQCLightMaster    = "light_master"
	TeamAssetQCClientApproved = "client_approved"
)

type TeamAssetQuery struct {
	Keyword     string
	Scope       string
	Bucket      string
	ProjectName string
	QCStatus    string
	SourceType  string
	EagleFolder string
	Tags        []string
	Featured    *bool
	IncludeRaw  bool
	OwnerUserID string
	Page        int
	PageSize    int
}

func (q *TeamAssetQuery) Normalize() {
	if q.Page <= 0 {
		q.Page = 1
	}
	if q.PageSize <= 0 {
		q.PageSize = 36
	}
	if q.PageSize > 200 {
		q.PageSize = 200
	}
}

func (q TeamAssetQuery) Offset() int {
	return (q.Page - 1) * q.PageSize
}

type TeamAssetList struct {
	Items      []TeamAsset      `json:"items"`
	Total      int64            `json:"total"`
	TopTags    []TeamAssetFacet `json:"topTags"`
	Buckets    []TeamAssetFacet `json:"buckets"`
	Projects   []string         `json:"projects"`
	Folders    []string         `json:"folders"`
	AssetRoot  string           `json:"assetRoot"`
}

type TeamAssetFacet struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

type TeamAssetStats struct {
	TotalAssets   int64            `json:"totalAssets"`
	FeaturedCount int64            `json:"featuredCount"`
	EagleRefCount int64            `json:"eagleRefCount"`
	ManagedBytes  int64            `json:"managedBytes"`
	AssetRoot     string           `json:"assetRoot"`
	ByBucket      map[string]int64 `json:"byBucket"`
}

type EagleFolderInfo struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	FullPath   string `json:"fullPath"`
	ItemCount  int    `json:"itemCount"`
	TaggedHint int    `json:"taggedCount"`
}

type EagleLibraryPreview struct {
	LibraryPath  string            `json:"libraryPath"`
	LibraryName  string            `json:"libraryName"`
	TotalItems   int               `json:"totalItems"`
	TaggedItems  int               `json:"taggedItems"`
	StarredItems int               `json:"starredItems"`
	Folders      []EagleFolderInfo `json:"folders"`
}

type EagleImportRequest struct {
	LibraryPath string   `json:"libraryPath"`
	Mode        string   `json:"mode"`        // readonly_ref (默认，零磁盘复制) | copy
	Bucket      string   `json:"bucket"`      // 默认 lighting_sets
	FolderIDs   []string `json:"folderIds"`   // 为空则不限文件夹
	MinStar     int      `json:"minStar"`     // 最低星级 0..5
	OnlyTagged  bool     `json:"onlyTagged"`  // 仅导入已打标签项
	Limit       int      `json:"limit"`       // 单次最多导入条数（0 表示不限制，安全上限 50000）
	MarkFeature bool     `json:"markFeature"` // 是否标为精选
}

type EagleImportResult struct {
	Scanned int    `json:"scanned"`
	Matched int    `json:"matched"`
	Created int    `json:"created"`
	Updated int    `json:"updated"`
	Skipped int    `json:"skipped"`
	Mode    string `json:"mode"`
	Bucket  string `json:"bucket"`
}
