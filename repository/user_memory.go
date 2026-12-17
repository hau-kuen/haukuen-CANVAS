package repository

import (
	"errors"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
)

func ListUserMemories(userID string) ([]model.UserMemory, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	items := make([]model.UserMemory, 0)
	err = db.Where("owner_user_id = ?", userID).Order("updated_at desc").Find(&items).Error
	return items, err
}

func GetUserMemory(id string) (model.UserMemory, bool, error) {
	db, err := DB()
	if err != nil {
		return model.UserMemory{}, false, err
	}
	var item model.UserMemory
	err = db.First(&item, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return model.UserMemory{}, false, nil
	}
	return item, err == nil, err
}

func SaveUserMemory(item model.UserMemory) (model.UserMemory, error) {
	db, err := DB()
	if err != nil {
		return item, err
	}
	return item, db.Save(&item).Error
}

func DeleteUserMemory(id string, userID string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Delete(&model.UserMemory{}, "id = ? AND owner_user_id = ?", id, userID).Error
}
