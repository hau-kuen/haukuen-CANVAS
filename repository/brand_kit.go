package repository

import (
	"errors"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
)

func ListBrandKits(userID string) ([]model.BrandKit, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	items := make([]model.BrandKit, 0)
	err = db.Where("owner_user_id = ?", userID).Order("is_default desc, updated_at desc").Find(&items).Error
	return items, err
}

func GetBrandKit(id string) (model.BrandKit, bool, error) {
	db, err := DB()
	if err != nil {
		return model.BrandKit{}, false, err
	}
	var item model.BrandKit
	err = db.First(&item, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return model.BrandKit{}, false, nil
	}
	return item, err == nil, err
}

func SaveBrandKit(item model.BrandKit) (model.BrandKit, error) {
	db, err := DB()
	if err != nil {
		return item, err
	}
	err = db.Transaction(func(tx *gorm.DB) error {
		if item.IsDefault {
			if err := tx.Model(&model.BrandKit{}).
				Where("owner_user_id = ? AND id <> ?", item.OwnerUserID, item.ID).
				Update("is_default", false).Error; err != nil {
				return err
			}
		}
		return tx.Save(&item).Error
	})
	return item, err
}

func DeleteBrandKit(id string, userID string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Delete(&model.BrandKit{}, "id = ? AND owner_user_id = ?", id, userID).Error
}
