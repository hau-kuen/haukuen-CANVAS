package repository

import (
	"errors"
	"sort"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
)

func ListTeamAssets(q model.TeamAssetQuery) ([]model.TeamAsset, int64, error) {
	db, err := DB()
	if err != nil {
		return nil, 0, err
	}
	q.Normalize()
	tx := applyTeamAssetFilters(db.Model(&model.TeamAsset{}), q)

	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var items []model.TeamAsset
	err = tx.Order("featured desc, updated_at desc, id desc").Offset(q.Offset()).Limit(q.PageSize).Find(&items).Error
	return items, total, err
}

func ListTeamAssetFacets(q model.TeamAssetQuery) ([]model.TeamAssetFacet, []model.TeamAssetFacet, []string, []string, error) {
	db, err := DB()
	if err != nil {
		return nil, nil, nil, nil, err
	}
	q.Tags = nil
	tx := applyTeamAssetFilters(db.Model(&model.TeamAsset{}), q)

	var rows []model.TeamAsset
	if err := tx.Select("tags", "bucket", "project_name", "eagle_folder").Limit(5000).Find(&rows).Error; err != nil {
		return nil, nil, nil, nil, err
	}

	tagCounts := map[string]int{}
	bucketCounts := map[string]int{}
	projectSeen := map[string]bool{}
	folderSeen := map[string]bool{}
	for _, r := range rows {
		if r.Bucket != "" {
			bucketCounts[r.Bucket]++
		}
		if r.ProjectName != "" {
			projectSeen[r.ProjectName] = true
		}
		if r.EagleFolder != "" {
			folderSeen[r.EagleFolder] = true
		}
		for _, t := range r.Tags {
			t = strings.TrimSpace(t)
			if t != "" {
				tagCounts[t]++
			}
		}
	}

	topTags := sortFacets(tagCounts, 80)
	buckets := sortFacets(bucketCounts, 20)
	projects := sortedMapKeys(projectSeen)
	folders := sortedMapKeys(folderSeen)
	return topTags, buckets, projects, folders, nil
}

func GetTeamAsset(id string) (model.TeamAsset, bool, error) {
	db, err := DB()
	if err != nil {
		return model.TeamAsset{}, false, err
	}
	var item model.TeamAsset
	err = db.Where("id = ?", id).First(&item).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return model.TeamAsset{}, false, nil
	}
	return item, err == nil, err
}

func FindTeamAssetBySHA256(sha string) (model.TeamAsset, bool, error) {
	if strings.TrimSpace(sha) == "" {
		return model.TeamAsset{}, false, nil
	}
	db, err := DB()
	if err != nil {
		return model.TeamAsset{}, false, err
	}
	var item model.TeamAsset
	err = db.Where("sha256 = ?", sha).First(&item).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return model.TeamAsset{}, false, nil
	}
	return item, err == nil, err
}

func FindTeamAssetByEagleID(eagleItemID string) (model.TeamAsset, bool, error) {
	if strings.TrimSpace(eagleItemID) == "" {
		return model.TeamAsset{}, false, nil
	}
	db, err := DB()
	if err != nil {
		return model.TeamAsset{}, false, err
	}
	var item model.TeamAsset
	err = db.Where("eagle_item_id = ?", eagleItemID).First(&item).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return model.TeamAsset{}, false, nil
	}
	return item, err == nil, err
}

func SaveTeamAsset(item model.TeamAsset) (model.TeamAsset, error) {
	db, err := DB()
	if err != nil {
		return item, err
	}
	return item, db.Save(&item).Error
}

func DeleteTeamAsset(id string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Delete(&model.TeamAsset{}, "id = ?", id).Error
}

func GetTeamAssetStats() (model.TeamAssetStats, error) {
	db, err := DB()
	if err != nil {
		return model.TeamAssetStats{}, err
	}
	stats := model.TeamAssetStats{ByBucket: map[string]int64{}}
	if err := db.Model(&model.TeamAsset{}).Count(&stats.TotalAssets).Error; err != nil {
		return stats, err
	}
	_ = db.Model(&model.TeamAsset{}).Where("featured = ?", true).Count(&stats.FeaturedCount).Error
	_ = db.Model(&model.TeamAsset{}).Where("source_type = ?", model.TeamAssetSourceEagleRef).Count(&stats.EagleRefCount).Error
	_ = db.Model(&model.TeamAsset{}).Where("storage_mode = ?", model.TeamAssetStorageManaged).Select("COALESCE(SUM(size_bytes), 0)").Scan(&stats.ManagedBytes).Error

	type bucketRow struct {
		Bucket string
		Count  int64
	}
	var rows []bucketRow
	if err := db.Model(&model.TeamAsset{}).Select("bucket, count(*) as count").Group("bucket").Scan(&rows).Error; err == nil {
		for _, r := range rows {
			if r.Bucket != "" {
				stats.ByBucket[r.Bucket] = r.Count
			}
		}
	}
	return stats, nil
}

func applyTeamAssetFilters(tx *gorm.DB, q model.TeamAssetQuery) *gorm.DB {
	if kw := strings.TrimSpace(q.Keyword); kw != "" {
		like := "%" + kw + "%"
		tagsColumn := "CAST(tags AS TEXT)"
		if tx.Dialector.Name() == "mysql" {
			tagsColumn = "CAST(tags AS CHAR)"
		}
		tx = tx.Where(
			"title LIKE ? OR annotation LIKE ? OR prompt LIKE ? OR eagle_folder LIKE ? OR project_name LIKE ? OR "+tagsColumn+" LIKE ?",
			like, like, like, like, like, like,
		)
	}
	if isActiveAssetOption(q.Scope) {
		tx = tx.Where("scope = ?", q.Scope)
	}
	if isActiveAssetOption(q.Bucket) {
		tx = tx.Where("bucket = ?", q.Bucket)
	} else if !q.IncludeRaw && q.QCStatus == "" {
		// 默认隐藏画布抽卡废片池，避免 5 台电脑日常抽卡污染团队精选默认视图
		tx = tx.Where("bucket <> ?", model.TeamAssetBucketRawGen)
	}
	if isActiveAssetOption(q.ProjectName) {
		tx = tx.Where("project_name = ?", q.ProjectName)
	}
	if isActiveAssetOption(q.QCStatus) {
		tx = tx.Where("qc_status = ?", q.QCStatus)
	}
	if isActiveAssetOption(q.SourceType) {
		tx = tx.Where("source_type = ?", q.SourceType)
	}
	if isActiveAssetOption(q.EagleFolder) {
		tx = tx.Where("eagle_folder LIKE ?", "%"+q.EagleFolder+"%")
	}
	if q.Featured != nil {
		tx = tx.Where("featured = ?", *q.Featured)
	}
	if strings.TrimSpace(q.OwnerUserID) != "" {
		tx = tx.Where("owner_user_id = ?", strings.TrimSpace(q.OwnerUserID))
	}
	// ShotDeck 风格多标签交集筛选（AND）：同时点选多个分面标签时精准缩小范围
	for _, rawTag := range q.Tags {
		tag := strings.TrimSpace(rawTag)
		if tag == "" {
			continue
		}
		tx = tx.Where(assetJSONTagsContains(tx), tag)
	}
	return tx
}

func sortFacets(counts map[string]int, limit int) []model.TeamAssetFacet {
	items := make([]model.TeamAssetFacet, 0, len(counts))
	for k, v := range counts {
		items = append(items, model.TeamAssetFacet{Name: k, Count: v})
	}
	sort.Slice(items, func(i, j int) bool {
		if items[i].Count != items[j].Count {
			return items[i].Count > items[j].Count
		}
		return items[i].Name < items[j].Name
	})
	if limit > 0 && len(items) > limit {
		items = items[:limit]
	}
	return items
}

func sortedMapKeys(m map[string]bool) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}
