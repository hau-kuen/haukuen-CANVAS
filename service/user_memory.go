package service

import (
	"context"
	"strings"
	"unicode/utf8"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

const (
	maxUserMemoryTitleLength   = 120
	maxUserMemoryContentLength = 4000
)

func normalizeUserMemoryCategory(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case model.UserMemoryCategoryStyle:
		return model.UserMemoryCategoryStyle
	case model.UserMemoryCategoryAvoid:
		return model.UserMemoryCategoryAvoid
	case model.UserMemoryCategoryWorkflow:
		return model.UserMemoryCategoryWorkflow
	default:
		return model.UserMemoryCategoryPreference
	}
}

func validateUserMemoryInput(input model.UserMemory) (model.UserMemory, error) {
	title := strings.TrimSpace(input.Title)
	content := strings.TrimSpace(input.Content)
	if content == "" {
		return model.UserMemory{}, safeMessageError{message: "记忆内容不能为空"}
	}
	if title == "" {
		runes := []rune(content)
		if len(runes) > 24 {
			title = string(runes[:24]) + "…"
		} else {
			title = content
		}
	}
	if utf8.RuneCountInString(title) > maxUserMemoryTitleLength {
		return model.UserMemory{}, safeMessageError{message: "记忆标题不能超过 120 字"}
	}
	if utf8.RuneCountInString(content) > maxUserMemoryContentLength {
		return model.UserMemory{}, safeMessageError{message: "记忆内容不能超过 4000 字"}
	}
	input.Title = title
	input.Content = content
	input.Category = normalizeUserMemoryCategory(input.Category)
	return input, nil
}

func ListCurrentUserMemories(ctx context.Context) ([]model.UserMemory, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return nil, safeMessageError{message: "请先登录"}
	}
	return repository.ListUserMemories(user.ID)
}

func SaveCurrentUserMemory(ctx context.Context, input model.UserMemory) (model.UserMemory, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return model.UserMemory{}, safeMessageError{message: "请先登录"}
	}
	normalized, err := validateUserMemoryInput(input)
	if err != nil {
		return model.UserMemory{}, err
	}

	current := now()
	id := strings.TrimSpace(normalized.ID)
	createdAt := current
	if id != "" {
		existing, found, err := repository.GetUserMemory(id)
		if err != nil {
			return model.UserMemory{}, err
		}
		if !found || existing.OwnerUserID != user.ID {
			return model.UserMemory{}, safeMessageError{message: "记忆不存在或无权修改"}
		}
		createdAt = existing.CreatedAt
	} else {
		id = newID("mem")
	}

	item := model.UserMemory{
		ID:          id,
		OwnerUserID: user.ID,
		Category:    normalized.Category,
		Title:       normalized.Title,
		Content:     normalized.Content,
		Enabled:     normalized.Enabled,
		CreatedAt:   createdAt,
		UpdatedAt:   current,
	}
	return repository.SaveUserMemory(item)
}

func DeleteCurrentUserMemory(ctx context.Context, id string) error {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return safeMessageError{message: "请先登录"}
	}
	return repository.DeleteUserMemory(strings.TrimSpace(id), user.ID)
}
