package handler

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
	Remember bool   `json:"remember"`
}

type changePasswordRequest struct {
	OldPassword string `json:"oldPassword"`
	NewPassword string `json:"newPassword"`
}

type registerRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type saveUserRequest struct {
	ID          string                 `json:"id"`
	Username    string                 `json:"username"`
	Password    string                 `json:"password"`
	Email       string                 `json:"email"`
	DisplayName string                 `json:"displayName"`
	Role        model.UserRole         `json:"role"`
	Status      model.UserStatus       `json:"status"`
	Permissions *model.UserPermissions `json:"permissions"`
}

type teamAuthPolicyRequest struct {
	RequireLogin  *bool `json:"requireLogin"`
	AllowRegister *bool `json:"allowRegister"`
}

type adjustUserCreditsRequest struct {
	Credits float64 `json:"credits"`
}

func Register(w http.ResponseWriter, r *http.Request) {
	var request registerRequest
	_ = json.NewDecoder(r.Body).Decode(&request)
	session, err := service.Register(request.Username, request.Password)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, session)
}

func Login(w http.ResponseWriter, r *http.Request) {
	var request loginRequest
	_ = json.NewDecoder(r.Body).Decode(&request)
	session, err := service.Login(request.Username, request.Password, request.Remember)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, session)
}

func ChangePassword(w http.ResponseWriter, r *http.Request) {
	user, ok := service.UserFromContext(r.Context())
	if !ok || strings.TrimSpace(user.ID) == "" {
		FailWithStatus(w, http.StatusUnauthorized, "请先登录")
		return
	}
	var request changePasswordRequest
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		Fail(w, "密码参数格式不正确")
		return
	}
	session, err := service.ChangePassword(user.ID, request.OldPassword, request.NewPassword)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, session)
}

func LinuxDoAuthorize(w http.ResponseWriter, r *http.Request) {
	authURL, err := service.LinuxDoAuthorizeURL(r, r.URL.Query().Get("redirect"))
	if err != nil {
		FailError(w, err)
		return
	}
	http.Redirect(w, r, authURL, http.StatusFound)
}

func LinuxDoCallback(w http.ResponseWriter, r *http.Request) {
	session, redirect, err := service.LoginWithLinuxDo(r, r.URL.Query().Get("code"), r.URL.Query().Get("state"))
	if err != nil {
		http.Redirect(w, r, loginRedirect(r, redirect, "", err.Error()), http.StatusFound)
		return
	}
	http.Redirect(w, r, loginRedirect(r, redirect, session.Token, ""), http.StatusFound)
}

func AdminLogin(w http.ResponseWriter, r *http.Request) {
	var request loginRequest
	_ = json.NewDecoder(r.Body).Decode(&request)
	session, err := service.Login(request.Username, request.Password)
	if err != nil {
		FailError(w, err)
		return
	}
	if session.User.Role != model.UserRoleAdmin {
		Fail(w, "需要管理员权限")
		return
	}
	OK(w, session)
}

func AutoLogin(w http.ResponseWriter, r *http.Request) {
	session, err := service.AutoLogin()
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, session)
}

func CurrentUser(w http.ResponseWriter, r *http.Request) {
	if user, ok := service.UserFromContext(r.Context()); ok {
		OK(w, user)
		return
	}
	OK(w, service.GuestUser())
}

func AdminUsers(w http.ResponseWriter, r *http.Request) {
	users, err := service.ListUsers(parseQuery(r))
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, users)
}

func AdminSaveUser(w http.ResponseWriter, r *http.Request) {
	var request saveUserRequest
	_ = json.NewDecoder(r.Body).Decode(&request)
	user, err := service.SaveUser(model.User{
		ID:          request.ID,
		Username:    request.Username,
		Email:       request.Email,
		DisplayName: request.DisplayName,
		Role:        request.Role,
		Status:      request.Status,
	}, request.Password, request.Permissions)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, user)
}

func AdminUpdateUserPermissions(w http.ResponseWriter, r *http.Request, id string) {
	var perms model.UserPermissions
	if err := json.NewDecoder(r.Body).Decode(&perms); err != nil {
		Fail(w, "权限参数格式不正确")
		return
	}
	user, err := service.UpdateUserPermissions(id, perms)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, user)
}

func AdminTeamAuthPolicy(w http.ResponseWriter, r *http.Request) {
	policy, err := service.GetTeamAuthPolicy()
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, policy)
}

func AdminSaveTeamAuthPolicy(w http.ResponseWriter, r *http.Request) {
	var request teamAuthPolicyRequest
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		Fail(w, "策略参数格式不正确")
		return
	}
	policy, err := service.SaveTeamAuthPolicy(request.RequireLogin, request.AllowRegister)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, policy)
}

func AdminAdjustUserCredits(w http.ResponseWriter, r *http.Request, id string) {
	var request adjustUserCreditsRequest
	_ = json.NewDecoder(r.Body).Decode(&request)
	user, err := service.AdjustUserCredits(id, request.Credits)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, user)
}

func AdminCreditLogs(w http.ResponseWriter, r *http.Request) {
	logs, err := service.ListCreditLogs(parseQuery(r))
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, logs)
}

func AdminSaveCreditLog(w http.ResponseWriter, r *http.Request) {
	var log model.CreditLog
	_ = json.NewDecoder(r.Body).Decode(&log)
	result, err := service.SaveCreditLog(log)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, result)
}

func AdminDeleteCreditLog(w http.ResponseWriter, r *http.Request, id string) {
	if err := service.DeleteCreditLog(id); err != nil {
		FailError(w, err)
		return
	}
	OK(w, true)
}

func loginRedirect(r *http.Request, redirect string, token string, message string) string {
	values := url.Values{}
	if strings.TrimSpace(token) != "" {
		values.Set("token", token)
	}
	if strings.TrimSpace(message) != "" {
		values.Set("error", message)
	}
	if strings.TrimSpace(redirect) != "" {
		values.Set("redirect", redirect)
	}
	return service.RequestOrigin(r) + "/login?" + values.Encode()
}

func AdminDeleteUser(w http.ResponseWriter, r *http.Request, id string) {
	if err := service.DeleteUser(id); err != nil {
		FailError(w, err)
		return
	}
	OK(w, true)
}
