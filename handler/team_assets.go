package handler

import (
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

func TeamAssets(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	page, _ := strconv.Atoi(q.Get("page"))
	pageSize, _ := strconv.Atoi(q.Get("pageSize"))
	var featured *bool
	if raw := strings.TrimSpace(q.Get("featured")); raw != "" {
		v := raw == "true" || raw == "1"
		featured = &v
	}
	query := model.TeamAssetQuery{
		Keyword:     q.Get("keyword"),
		Scope:       q.Get("scope"),
		Bucket:      q.Get("bucket"),
		ProjectName: q.Get("projectName"),
		QCStatus:    q.Get("qcStatus"),
		SourceType:  q.Get("sourceType"),
		EagleFolder: q.Get("eagleFolder"),
		Tags:        q["tag"],
		Featured:    featured,
		IncludeRaw:  q.Get("includeRaw") == "true" || q.Get("includeRaw") == "1",
		OwnerUserID: q.Get("ownerUserId"),
		Page:        page,
		PageSize:    pageSize,
	}
	res, err := service.ListTeamAssets(r.Context(), query)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, res)
}

func TeamAssetStats(w http.ResponseWriter, r *http.Request) {
	stats, err := service.GetTeamAssetStats(r.Context())
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, stats)
}

type uploadTeamAssetJSONRequest struct {
	Scope          string   `json:"scope"`
	Bucket         string   `json:"bucket"`
	ProjectName    string   `json:"projectName"`
	Title          string   `json:"title"`
	SourceType     string   `json:"sourceType"`
	Filename       string   `json:"filename"`
	DataURL        string   `json:"dataUrl"`
	Tags           []string `json:"tags"`
	QCStatus       string   `json:"qcStatus"`
	Featured       bool     `json:"featured"`
	Annotation     string   `json:"annotation"`
	Prompt         string   `json:"prompt"`
	ModelName      string   `json:"modelName"`
	ParentAssetIDs []string `json:"parentAssetIds"`
	LineageExtra   string   `json:"lineageExtra"`
}

func UploadTeamAsset(w http.ResponseWriter, r *http.Request) {
	ct := strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type")))
	var input service.UploadTeamAssetInput

	if strings.HasPrefix(ct, "multipart/form-data") {
		if err := r.ParseMultipartForm(32 << 20); err != nil {
			Fail(w, "解析上传表单失败")
			return
		}
		file, header, err := r.FormFile("file")
		if err != nil {
			Fail(w, "缺少上传文件字段 file")
			return
		}
		defer file.Close()
		data, err := io.ReadAll(io.LimitReader(file, 31<<20))
		if err != nil {
			Fail(w, "读取上传文件失败")
			return
		}
		var tags []string
		if rawTags := strings.TrimSpace(r.FormValue("tags")); rawTags != "" {
			if err := json.Unmarshal([]byte(rawTags), &tags); err != nil {
				tags = strings.Split(rawTags, ",")
			}
		}
		var parentIDs []string
		if rawParents := strings.TrimSpace(r.FormValue("parentAssetIds")); rawParents != "" {
			_ = json.Unmarshal([]byte(rawParents), &parentIDs)
		}
		input = service.UploadTeamAssetInput{
			Scope:          r.FormValue("scope"),
			Bucket:         r.FormValue("bucket"),
			ProjectName:    r.FormValue("projectName"),
			Title:          r.FormValue("title"),
			SourceType:     r.FormValue("sourceType"),
			Filename:       header.Filename,
			Data:           data,
			Tags:           tags,
			QCStatus:       r.FormValue("qcStatus"),
			Featured:       r.FormValue("featured") == "true",
			Annotation:     r.FormValue("annotation"),
			Prompt:         r.FormValue("prompt"),
			ModelName:      r.FormValue("modelName"),
			ParentAssetIDs: parentIDs,
			LineageExtra:   r.FormValue("lineageExtra"),
		}
	} else {
		var body uploadTeamAssetJSONRequest
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			Fail(w, "上传参数格式无效")
			return
		}
		input = service.UploadTeamAssetInput{
			Scope:          body.Scope,
			Bucket:         body.Bucket,
			ProjectName:    body.ProjectName,
			Title:          body.Title,
			SourceType:     body.SourceType,
			Filename:       body.Filename,
			DataURL:        body.DataURL,
			Tags:           body.Tags,
			QCStatus:       body.QCStatus,
			Featured:       body.Featured,
			Annotation:     body.Annotation,
			Prompt:         body.Prompt,
			ModelName:      body.ModelName,
			ParentAssetIDs: body.ParentAssetIDs,
			LineageExtra:   body.LineageExtra,
		}
	}

	saved, err := service.UploadTeamAsset(r.Context(), input)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, saved)
}

func UpdateTeamAsset(w http.ResponseWriter, r *http.Request, id string) {
	var patch service.UpdateTeamAssetInput
	if err := json.NewDecoder(r.Body).Decode(&patch); err != nil {
		Fail(w, "更新参数格式无效")
		return
	}
	saved, err := service.UpdateTeamAsset(r.Context(), id, patch)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, saved)
}

func DeleteTeamAsset(w http.ResponseWriter, r *http.Request, id string) {
	if err := service.DeleteTeamAsset(r.Context(), id); err != nil {
		FailError(w, err)
		return
	}
	OK(w, true)
}

func ServeTeamAssetFile(w http.ResponseWriter, r *http.Request, id string) {
	path, item, err := service.ResolveTeamAssetFilePath(id)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if item.MimeType != "" {
		w.Header().Set("Content-Type", item.MimeType)
	}
	w.Header().Set("Cache-Control", "public, max-age=604800")
	http.ServeFile(w, r, path)
}

func ServeTeamAssetThumb(w http.ResponseWriter, r *http.Request, id string) {
	path, _, err := service.ResolveTeamAssetThumbPath(id)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=604800")
	http.ServeFile(w, r, path)
}

type eaglePreviewRequest struct {
	LibraryPath string `json:"libraryPath"`
}

func PreviewEagleLibrary(w http.ResponseWriter, r *http.Request) {
	var req eaglePreviewRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		Fail(w, "请求参数格式无效")
		return
	}
	preview, err := service.PreviewEagleLibrary(r.Context(), req.LibraryPath)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, preview)
}

func ImportEagleLibrary(w http.ResponseWriter, r *http.Request) {
	var req model.EagleImportRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		Fail(w, "导入参数格式无效")
		return
	}
	result, err := service.ImportEagleLibrary(r.Context(), req)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, result)
}
