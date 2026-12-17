package handler

import (
	"encoding/json"
	"net/http"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

func UserMemories(w http.ResponseWriter, r *http.Request) {
	items, err := service.ListCurrentUserMemories(r.Context())
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, items)
}

func SaveUserMemory(w http.ResponseWriter, r *http.Request) {
	var item model.UserMemory
	if err := json.NewDecoder(r.Body).Decode(&item); err != nil {
		Fail(w, "记忆数据格式错误")
		return
	}
	saved, err := service.SaveCurrentUserMemory(r.Context(), item)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, saved)
}

func DeleteUserMemory(w http.ResponseWriter, r *http.Request, id string) {
	if err := service.DeleteCurrentUserMemory(r.Context(), id); err != nil {
		FailError(w, err)
		return
	}
	OK(w, true)
}
