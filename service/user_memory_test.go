package service

import (
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
)

func TestValidateUserMemoryInputDefaultsAndLimits(t *testing.T) {
	item, err := validateUserMemoryInput(model.UserMemory{
		Category: "unknown-cat",
		Content:  "所有科技跑鞋 KV 保持 45 度低机位，鞋面本色不受环境光染偏",
		Enabled:  true,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if item.Category != model.UserMemoryCategoryPreference {
		t.Fatalf("expected default category preference, got %q", item.Category)
	}
	if item.Title == "" {
		t.Fatalf("expected auto-derived title when title is empty")
	}

	if _, err := validateUserMemoryInput(model.UserMemory{Content: "   "}); err == nil {
		t.Fatalf("expected error on empty content")
	}
}

func TestValidateBrandKitInputNormalizesPalette(t *testing.T) {
	item, err := validateBrandKitInput(model.BrandKit{
		Name:        "  AeroStride 科技跑鞋  ",
		PaletteJSON: "#111827, #0EA5E9，#F8FAFC",
		Summary:     "高反差冷峻棚拍 + 清晰中底结构",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if item.Name != "AeroStride 科技跑鞋" {
		t.Fatalf("unexpected trimmed name: %q", item.Name)
	}
	if item.PaletteJSON != `["#111827","#0EA5E9","#F8FAFC"]` {
		t.Fatalf("unexpected normalized palette: %s", item.PaletteJSON)
	}

	if _, err := validateBrandKitInput(model.BrandKit{Name: ""}); err == nil {
		t.Fatalf("expected error on empty brand name")
	}
}
