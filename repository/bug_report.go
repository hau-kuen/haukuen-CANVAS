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

func ListBugReports(q model.Query, status string, userID string) (model.BugReportList, error) {
	q.Normalize()
	db, err := DB()
	if err != nil {
		return model.BugReportList{}, err
	}
	tx := db.Model(&model.BugReport{})
	if userID != "" {
		tx = tx.Where("user_id = ?", userID)
	}
	if q.Keyword != "" {
		like := "%" + q.Keyword + "%"
		tx = tx.Where("title LIKE ? OR description LIKE ? OR diagnosis LIKE ? OR user_display_name LIKE ? OR admin_reply LIKE ?", like, like, like, like, like)
	}
	if q.Category != "" {
		tx = tx.Where("category = ?", q.Category)
	}
	if status != "" {
		tx = tx.Where("status = ?", status)
	}
	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return model.BugReportList{}, err
	}
	var items []model.BugReport
	if err := tx.Order("created_at DESC").Offset((q.Page - 1) * q.PageSize).Limit(q.PageSize).Find(&items).Error; err != nil {
		return model.BugReportList{}, err
	}
	var openCount int64
	openTx := db.Model(&model.BugReport{}).Where("status IN ?", []string{"open", "in_progress"})
	if userID != "" {
		openTx = openTx.Where("user_id = ?", userID)
	}
	_ = openTx.Count(&openCount).Error
	return model.BugReportList{Items: items, Total: int(total), OpenCount: int(openCount)}, nil
}

func GetBugReportByID(id string) (model.BugReport, bool, error) {
	db, err := DB()
	if err != nil {
		return model.BugReport{}, false, err
	}
	var item model.BugReport
	if err := db.Where("id = ?", id).First(&item).Error; err != nil {
		if err.Error() == "record not found" {
			return model.BugReport{}, false, nil
		}
		return model.BugReport{}, false, err
	}
	return item, true, nil
}

func UpdateBugReport(item model.BugReport) (model.BugReport, error) {
	db, err := DB()
	if err != nil {
		return model.BugReport{}, err
	}
	if err := db.Save(&item).Error; err != nil {
		return model.BugReport{}, err
	}
	return item, nil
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

func ListRecentUserAICallLogs(userID string, limit int) ([]model.AICallLog, error) {
	if limit <= 0 {
		limit = 15
	}
	db, err := DB()
	if err != nil {
		return nil, err
	}
	tx := db.Model(&model.AICallLog{})
	if userID != "" {
		tx = tx.Where("user_id = ?", userID)
	}
	var items []model.AICallLog
	if err := tx.Order("created_at DESC").Limit(limit).Find(&items).Error; err != nil {
		return nil, err
	}
	return items, nil
}
