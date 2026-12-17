package repository

import (
	"github.com/tigerowo/infinite-canvas/model"
)

func CreateBugReport(item model.BugReport) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Create(&item).Error
}

func ListBugReports(q model.Query) (model.BugReportList, error) {
	q.Normalize()
	db, err := DB()
	if err != nil {
		return model.BugReportList{}, err
	}
	tx := db.Model(&model.BugReport{})
	if q.Keyword != "" {
		like := "%" + q.Keyword + "%"
		tx = tx.Where("title LIKE ? OR description LIKE ? OR diagnosis LIKE ? OR user_display_name LIKE ?", like, like, like, like)
	}
	if q.Category != "" {
		tx = tx.Where("category = ?", q.Category)
	}
	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return model.BugReportList{}, err
	}
	var items []model.BugReport
	if err := tx.Order("created_at DESC").Offset((q.Page - 1) * q.PageSize).Limit(q.PageSize).Find(&items).Error; err != nil {
		return model.BugReportList{}, err
	}
	return model.BugReportList{Items: items, Total: int(total)}, nil
}

func DeleteBugReport(id string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Delete(&model.BugReport{}, "id = ?", id).Error
}

func ListRecentFailedAICallLogs(userID string, limit int) ([]model.AICallLog, error) {
	if limit <= 0 {
		limit = 10
	}
	db, err := DB()
	if err != nil {
		return nil, err
	}
	tx := db.Model(&model.AICallLog{}).Where("(status >= 400 OR error <> '')")
	if userID != "" {
		tx = tx.Where("user_id = ?", userID)
	}
	var items []model.AICallLog
	if err := tx.Order("created_at DESC").Limit(limit).Find(&items).Error; err != nil {
		return nil, err
	}
	return items, nil
}
