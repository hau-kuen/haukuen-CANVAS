package handler

import (
	"encoding/json"
	"net/http"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

type submitBugReportRequest struct {
	Category        string `json:"category"`
	Title           string `json:"title"`
	Description     string `json:"description"`
	Contact         string `json:"contact"`
	Diagnosis       string `json:"diagnosis"`
	DiagnosticsJSON string `json:"diagnosticsJson"`
	PageURL         string `json:"pageUrl"`
}

func BugReportDiagnostics(w http.ResponseWriter, r *http.Request) {
	var userPtr *model.AuthUser
	if user, ok := service.UserFromContext(r.Context()); ok {
		userPtr = &user
	}
	OK(w, service.GetBugReportDiagnostics(userPtr))
}

func SubmitBugReport(w http.ResponseWriter, r *http.Request) {
	var request submitBugReportRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512*1024)).Decode(&request); err != nil {
		Fail(w, "请求格式无效")
		return
	}
	var userPtr *model.AuthUser
	if user, ok := service.UserFromContext(r.Context()); ok {
		userPtr = &user
	}
	report, err := service.SubmitBugReport(r.Context(), userPtr, service.SubmitBugReportInput{
		Category:        request.Category,
		Title:           request.Title,
		Description:     request.Description,
		Contact:         request.Contact,
		Diagnosis:       request.Diagnosis,
		DiagnosticsJSON: request.DiagnosticsJSON,
		PageURL:         request.PageURL,
	})
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, report)
}

type updateBugReportRequest struct {
	Status     string  `json:"status"`
	AdminReply *string `json:"adminReply"`
}

type triageBugReportRequest struct {
	Instruction string `json:"instruction"`
	Model       string `json:"model"`
	ChannelID   string `json:"channelId"`
	PreferRule  bool   `json:"preferRule"`
}

func MyBugReports(w http.ResponseWriter, r *http.Request) {
	user, ok := service.UserFromContext(r.Context())
	if !ok || user.ID == "" {
		FailWithStatus(w, http.StatusUnauthorized, "请先登录")
		return
	}
	list, err := service.ListMyBugReports(user.ID, parseQuery(r))
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, list)
}

func AdminBugReports(w http.ResponseWriter, r *http.Request) {
	list, err := service.ListBugReports(parseQuery(r), r.URL.Query().Get("status"))
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, list)
}

func AdminUpdateBugReport(w http.ResponseWriter, r *http.Request, id string) {
	admin, _ := service.UserFromContext(r.Context())
	var request updateBugReportRequest
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		Fail(w, "工单参数格式不正确")
		return
	}
	updated, err := service.UpdateBugReport(id, admin, request.Status, request.AdminReply)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, updated)
}

func AdminDeleteBugReport(w http.ResponseWriter, _ *http.Request, id string) {
	if err := service.DeleteBugReport(id); err != nil {
		FailError(w, err)
		return
	}
	OK(w, map[string]bool{"deleted": true})
}

func AdminTriageBugReport(w http.ResponseWriter, r *http.Request, id string) {
	admin, _ := service.UserFromContext(r.Context())
	var request triageBugReportRequest
	if r.Body != nil {
		_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&request)
	}
	result, err := service.TriageBugReportWithAI(r.Context(), id, admin, service.BugReportAITriageInput{
		Instruction: request.Instruction,
		Model:       request.Model,
		ChannelID:   request.ChannelID,
		PreferRule:  request.PreferRule,
	})
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, result)
}
