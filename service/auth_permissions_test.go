package service

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
)

func TestUserPermissionsEncodeParseAndPreserveExtra(t *testing.T) {
	// Admin always receives full permissions regardless of stored Extra JSON.
	adminPerms := model.ParseUserPermissions(model.UserRoleAdmin, `{"permissions":{"canDeleteTeamAsset":false}}`)
	if !adminPerms.CanDeleteTeamAsset || !adminPerms.CanCurateTeamAsset || !adminPerms.CanUseLocalGPU {
		t.Fatalf("expected admin to always have full permissions, got %+v", adminPerms)
	}

	// Regular user defaults: upload/localGPU/requestShare enabled, curate/delete disabled.
	def := model.ParseUserPermissions(model.UserRoleUser, "")
	if !def.CanUploadTeamAsset || def.CanCurateTeamAsset || def.CanDeleteTeamAsset || !def.CanUseLocalGPU || !def.CanRequestExternalShare {
		t.Fatalf("unexpected default user permissions: %+v", def)
	}

	// Encode preserves unrelated keys inside User.Extra.
	existingExtra := `{"department":"footwear","note":"senior"}`
	custom := model.UserPermissions{
		CanUploadTeamAsset:      true,
		CanCurateTeamAsset:      true,
		CanDeleteTeamAsset:      false,
		CanUseLocalGPU:          false,
		CanRequestExternalShare: true,
	}
	encoded := model.EncodeUserPermissions(existingExtra, custom)
	var raw map[string]any
	if err := json.Unmarshal([]byte(encoded), &raw); err != nil {
		t.Fatalf("encoded extra is not valid json: %v", err)
	}
	if raw["department"] != "footwear" || raw["note"] != "senior" {
		t.Fatalf("unrelated extra fields lost: %+v", raw)
	}

	parsed := model.ParseUserPermissions(model.UserRoleUser, encoded)
	if parsed != custom {
		t.Fatalf("parsed mismatch: got %+v want %+v", parsed, custom)
	}

	authUser := model.AuthUser{ID: "u1", Role: model.UserRoleUser, Permissions: parsed}
	if !UserHasPermission(authUser, "curate_team_asset") || UserHasPermission(authUser, "use_local_gpu") || UserHasPermission(authUser, "delete_team_asset") {
		t.Fatalf("UserHasPermission mismatch for user: %+v", authUser.Permissions)
	}
}

func TestRequireLoginBlocksAutoLogin(t *testing.T) {
	prev := config.Cfg.RequireLogin
	config.Cfg.RequireLogin = true
	defer func() { config.Cfg.RequireLogin = prev }()

	if !IsLoginRequired() {
		t.Fatal("expected IsLoginRequired() to be true when config.Cfg.RequireLogin=true")
	}
	if _, err := AutoLogin(); err == nil {
		t.Fatal("expected AutoLogin() to fail when RequireLogin is enabled")
	}
}

func TestRememberMeAndSelfChangePassword(t *testing.T) {
	if config.Cfg.DatabaseDSN == "" {
		config.Cfg.StorageDriver = "sqlite"
		config.Cfg.DatabaseDSN = ":memory:"
	}
	prevSecret := config.Cfg.JWTSecret
	prevHours := config.Cfg.JWTExpireHours
	config.Cfg.JWTSecret = "test-secret-for-auth-flow"
	config.Cfg.JWTExpireHours = 24
	t.Cleanup(func() {
		config.Cfg.JWTSecret = prevSecret
		config.Cfg.JWTExpireHours = prevHours
	})

	username := "designer-" + newID("t")
	created, err := SaveUser(model.User{
		Username: username,
		Role:     model.UserRoleUser,
		Status:   model.UserStatusActive,
	}, "init1234")
	if err != nil {
		t.Fatalf("SaveUser failed: %v", err)
	}
	t.Cleanup(func() { _ = DeleteUser(created.ID) })

	// remember=true 应签发约 30 天（720 小时）有效期 token
	remembered, err := Login(username, "init1234", true)
	if err != nil {
		t.Fatalf("Login(remember=true) failed: %v", err)
	}
	claims, err := ParseToken(remembered.Token)
	if err != nil {
		t.Fatalf("ParseToken failed: %v", err)
	}
	ttl := time.Until(claims.ExpiresAt.Time)
	if ttl < 700*time.Hour || ttl > 721*time.Hour {
		t.Fatalf("expected ~720h ttl for remember=true, got %v", ttl)
	}

	// 校验自助改密边界：旧密码错误 / 新密码过短 / 与旧密码相同均拒绝
	if _, err := ChangePassword(created.ID, "wrongpwd", "newpass123"); err == nil {
		t.Fatal("expected wrong old password to fail")
	}
	if _, err := ChangePassword(created.ID, "init1234", "12345"); err == nil {
		t.Fatal("expected short new password to fail")
	}
	if _, err := ChangePassword(created.ID, "init1234", "init1234"); err == nil {
		t.Fatal("expected identical password to fail")
	}

	// 正常修改密码
	updatedSession, err := ChangePassword(created.ID, "init1234", "newpass123")
	if err != nil {
		t.Fatalf("ChangePassword failed: %v", err)
	}
	if updatedSession.Token == "" || updatedSession.User.ID != created.ID {
		t.Fatalf("unexpected updated session: %+v", updatedSession)
	}
	if _, err := Login(username, "init1234"); err == nil {
		t.Fatal("expected old password to be rejected after change")
	}
	if _, err := Login(username, "newpass123"); err != nil {
		t.Fatalf("expected login with new password to succeed: %v", err)
	}
}
