package service

import (
	"encoding/json"
	"testing"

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
