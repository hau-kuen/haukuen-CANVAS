package model

const (
	UserMemoryCategoryPreference = "preference"
	UserMemoryCategoryStyle      = "style"
	UserMemoryCategoryAvoid      = "avoid"
	UserMemoryCategoryWorkflow   = "workflow"
)

// UserMemory 保存用户跨画布项目的长期偏好与规则，自动注入到 Canvas Agent 上下文。
type UserMemory struct {
	ID          string `json:"id" gorm:"primaryKey"`
	OwnerUserID string `json:"ownerUserId" gorm:"index"`
	Category    string `json:"category" gorm:"size:64;index"`
	Title       string `json:"title" gorm:"size:191"`
	Content     string `json:"content" gorm:"type:text"`
	Enabled     bool   `json:"enabled" gorm:"index"`
	CreatedAt   string `json:"createdAt" gorm:"size:64"`
	UpdatedAt   string `json:"updatedAt" gorm:"size:64"`
}
