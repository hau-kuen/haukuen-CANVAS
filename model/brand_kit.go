package model

// BrandKit 保存跨项目的品牌视觉规范、色板、光影调性与红线禁区。
type BrandKit struct {
	ID          string `json:"id" gorm:"primaryKey"`
	OwnerUserID string `json:"ownerUserId" gorm:"index"`
	Name        string `json:"name" gorm:"size:191"`
	Summary     string `json:"summary" gorm:"type:text"`
	PaletteJSON string `json:"paletteJson" gorm:"type:text"`
	Tone        string `json:"tone" gorm:"type:text"`
	Forbidden   string `json:"forbidden" gorm:"type:text"`
	LogoNotes   string `json:"logoNotes" gorm:"type:text"`
	IsDefault   bool   `json:"isDefault" gorm:"index"`
	CreatedAt   string `json:"createdAt" gorm:"size:64"`
	UpdatedAt   string `json:"updatedAt" gorm:"size:64"`
}
