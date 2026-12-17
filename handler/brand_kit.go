package handler

import (
	"encoding/json"
	"net/http"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

func UserBrandKits(w http.ResponseWriter, r *http.Request) {
	items, err := service.ListCurrentUserBrandKits(r.Context())
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, items)
}

func SaveUserBrandKit(w http.ResponseWriter, r *http.Request) {
	var item model.BrandKit
	if err := json.NewDecoder(r.Body).Decode(&item); err != nil {
		Fail(w, "品牌资产包数据格式错误")
		return
	}
	saved, err := service.SaveCurrentUserBrandKit(r.Context(), item)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, saved)
}

func DeleteUserBrandKit(w http.ResponseWriter, r *http.Request, id string) {
	if err := service.DeleteCurrentUserBrandKit(r.Context(), id); err != nil {
		FailError(w, err)
		return
	}
	OK(w, true)
}
