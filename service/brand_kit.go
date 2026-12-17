package service

import (
	"context"
	"encoding/json"
	"strings"
	"unicode/utf8"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

const (
	maxBrandKitNameLength = 120
	maxBrandKitTextLength = 4000
)

func normalizeBrandKitPaletteJSON(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "[]"
	}
	var colors []string
	if err := json.Unmarshal([]byte(trimmed), &colors); err == nil {
		cleaned := make([]string, 0, len(colors))
		for _, color := range colors {
			color = strings.TrimSpace(color)
			if color != "" && len(cleaned) < 12 {
				cleaned = append(cleaned, color)
			}
		}
		if encoded, err := json.Marshal(cleaned); err == nil {
			return string(encoded)
		}
	}
	parts := strings.FieldsFunc(trimmed, func(r rune) bool {
		return r == ',' || r == '，' || r == '\n' || r == ';'
	})
	cleaned := make([]string, 0, len(parts))
	for _, part := range parts {
		part = strings.TrimSpace(part)
		if part != "" && len(cleaned) < 12 {
			cleaned = append(cleaned, part)
		}
	}
	encoded, err := json.Marshal(cleaned)
	if err != nil {
		return "[]"
	}
	return string(encoded)
}

func validateBrandKitInput(input model.BrandKit) (model.BrandKit, error) {
	name := strings.TrimSpace(input.Name)
	if name == "" {
		return model.BrandKit{}, safeMessageError{message: "请输入品牌名称"}
	}
	if utf8.RuneCountInString(name) > maxBrandKitNameLength {
		return model.BrandKit{}, safeMessageError{message: "品牌名称不能超过 120 字"}
	}
	for _, field := range []string{input.Summary, input.Tone, input.Forbidden, input.LogoNotes} {
		if utf8.RuneCountInString(strings.TrimSpace(field)) > maxBrandKitTextLength {
			return model.BrandKit{}, safeMessageError{message: "品牌规范单字段不能超过 4000 字"}
		}
	}
	input.Name = name
	input.Summary = strings.TrimSpace(input.Summary)
	input.Tone = strings.TrimSpace(input.Tone)
	input.Forbidden = strings.TrimSpace(input.Forbidden)
	input.LogoNotes = strings.TrimSpace(input.LogoNotes)
	input.PaletteJSON = normalizeBrandKitPaletteJSON(input.PaletteJSON)
	return input, nil
}

func ListCurrentUserBrandKits(ctx context.Context) ([]model.BrandKit, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return nil, safeMessageError{message: "请先登录"}
	}
	return repository.ListBrandKits(user.ID)
}

func SaveCurrentUserBrandKit(ctx context.Context, input model.BrandKit) (model.BrandKit, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return model.BrandKit{}, safeMessageError{message: "请先登录"}
	}
	normalized, err := validateBrandKitInput(input)
	if err != nil {
		return model.BrandKit{}, err
	}

	current := now()
	id := strings.TrimSpace(normalized.ID)
	createdAt := current
	if id != "" {
		existing, found, err := repository.GetBrandKit(id)
		if err != nil {
			return model.BrandKit{}, err
		}
		if !found || existing.OwnerUserID != user.ID {
			return model.BrandKit{}, safeMessageError{message: "品牌资产包不存在或无权修改"}
		}
		createdAt = existing.CreatedAt
	} else {
		id = newID("brand")
	}

	item := model.BrandKit{
		ID:          id,
		OwnerUserID: user.ID,
		Name:        normalized.Name,
		Summary:     normalized.Summary,
		PaletteJSON: normalized.PaletteJSON,
		Tone:        normalized.Tone,
		Forbidden:   normalized.Forbidden,
		LogoNotes:   normalized.LogoNotes,
		IsDefault:   normalized.IsDefault,
		CreatedAt:   createdAt,
		UpdatedAt:   current,
	}
	return repository.SaveBrandKit(item)
}

func DeleteCurrentUserBrandKit(ctx context.Context, id string) error {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return safeMessageError{message: "请先登录"}
	}
	return repository.DeleteBrandKit(strings.TrimSpace(id), user.ID)
}
