package router

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/tigerowo/infinite-canvas/handler"
	"github.com/tigerowo/infinite-canvas/middleware"
)

func New() *gin.Engine {
	router := gin.Default()
	router.RedirectTrailingSlash = false
	_ = router.SetTrustedProxies(nil)
	api := router.Group("/api")
	api.GET("/health", func(c *gin.Context) {
		c.String(http.StatusOK, "ok")
	})
	api.GET("/bug-reports/diagnostics", middleware.OptionalAuth, gin.WrapF(handler.BugReportDiagnostics))
	api.POST("/bug-reports", middleware.OptionalAuth, gin.WrapF(handler.SubmitBugReport))
	api.POST("/auth/register", gin.WrapF(handler.Register))
	api.POST("/auth/login", gin.WrapF(handler.Login))
	api.POST("/auth/auto-login", gin.WrapF(handler.AutoLogin))
	api.GET("/auth/linux-do/authorize", gin.WrapF(handler.LinuxDoAuthorize))
	api.GET("/auth/linux-do/callback", gin.WrapF(handler.LinuxDoCallback))
	api.GET("/auth/me", middleware.OptionalAuth, gin.WrapF(handler.CurrentUser))
	api.POST("/auth/password", middleware.UserAuth, gin.WrapF(handler.ChangePassword))
	api.GET("/settings", gin.WrapF(handler.Settings))
	api.GET("/storage/config", gin.WrapF(handler.StorageConfig))
	api.GET("/files/:id", func(c *gin.Context) {
		handler.FileInfo(c.Writer, c.Request, c.Param("id"))
	})
	api.GET("/files/:id/content", func(c *gin.Context) {
		handler.FileContent(c.Writer, c.Request, c.Param("id"))
	})
	api.GET("/files/:id/signed", func(c *gin.Context) {
		handler.SignedFileURL(c.Writer, c.Request, c.Param("id"))
	})
	api.POST("/ai/direct-request", gin.WrapF(handler.PrepareDirectAIRequest))
	api.POST("/ai/autodl/workflows", gin.WrapF(handler.AutoDLWorkflows))
	anonymousFiles := api.Group("/anonymous/files", middleware.AnonymousStorage)
	anonymousFiles.POST("/session", func(c *gin.Context) { c.Status(http.StatusNoContent) })
	anonymousFiles.POST("", gin.WrapF(handler.UploadFile))
	anonymousFiles.POST("/temporary", gin.WrapF(handler.UploadTemporaryFile))
	anonymousFiles.DELETE("/:id", func(c *gin.Context) {
		handler.DeleteFile(c.Writer, c.Request, c.Param("id"))
	})
	v1 := api.Group("/v1", middleware.UserAuth)
	v1.POST("/images/generations", gin.WrapF(handler.AIImagesGenerations))
	v1.POST("/images/edits", gin.WrapF(handler.AIImagesEdits))
	v1.POST("/responses", gin.WrapF(handler.AIResponses))
	v1.POST("/chat/completions", gin.WrapF(handler.AIChatCompletions))
	v1.POST("/audio/speech", gin.WrapF(handler.AIAudioSpeech))
	v1.GET("/tts/voices", gin.WrapF(handler.AITTSVoices))
	v1.POST("/canvas/tasks/stop", gin.WrapF(handler.StopCanvasTask))
	v1.POST("/canvas/image-tasks", gin.WrapF(handler.CreateCanvasImageTask))
	v1.GET("/canvas/image-tasks", gin.WrapF(handler.UserCanvasImageTasks))
	v1.POST("/canvas/image-tasks/status", gin.WrapF(handler.BatchCanvasImageTasks))
	v1.GET("/canvas/image-tasks/:id", func(c *gin.Context) {
		handler.GetCanvasImageTask(c.Writer, c.Request, c.Param("id"))
	})
	v1.DELETE("/canvas/image-tasks/:id", func(c *gin.Context) {
		handler.DeleteUserCanvasImageTask(c.Writer, c.Request, c.Param("id"))
	})
	v1.POST("/canvas/audio-tasks", gin.WrapF(handler.CreateCanvasAudioTask))
	v1.GET("/canvas/audio-tasks/:id", func(c *gin.Context) {
		handler.GetCanvasAudioTask(c.Writer, c.Request, c.Param("id"))
	})
	videoAnalysis := v1.Group("/canvas/video-analysis")
	videoAnalysis.POST("", gin.WrapF(handler.StartCanvasVideoAnalysis))
	videoAnalysis.POST("/:id/frames", func(c *gin.Context) {
		handler.CanvasVideoAnalysisFrames(c.Writer, c.Request, c.Param("id"))
	})
	videoAnalysis.DELETE("/:id", func(c *gin.Context) {
		handler.CloseCanvasVideoAnalysis(c.Writer, c.Request, c.Param("id"))
	})
	v1.POST("/ai-logs", gin.WrapF(handler.ClientAICallLog))
	v1.POST("/videos", gin.WrapF(handler.AIVideos))
	v1.GET("/video-tasks", gin.WrapF(handler.UserVideoTasks))
	v1.DELETE("/video-tasks/:id", func(c *gin.Context) {
		handler.DeleteUserVideoTask(c.Writer, c.Request, c.Param("id"))
	})
	v1.GET("/videos/:id", func(c *gin.Context) {
		handler.AIVideo(c.Writer, c.Request, c.Param("id"))
	})
	v1.GET("/videos/:id/content", func(c *gin.Context) {
		handler.AIVideoContent(c.Writer, c.Request, c.Param("id"))
	})
	v1.GET("/workflows", gin.WrapF(handler.UserWorkflows))
	v1.POST("/workflows", gin.WrapF(handler.SaveUserWorkflow))
	v1.POST("/workflows/agent-draft", gin.WrapF(handler.DraftUserWorkflow))
	v1.DELETE("/workflows/:id", func(c *gin.Context) {
		handler.DeleteUserWorkflow(c.Writer, c.Request, c.Param("id"))
	})
	v1.GET("/higgsfield/soul-ids", gin.WrapF(handler.HiggsfieldSoulIDs))
	v1.POST("/higgsfield/soul-ids", gin.WrapF(handler.HiggsfieldSoulIDs))
	v1.GET("/higgsfield/soul-ids/:id", func(c *gin.Context) {
		handler.HiggsfieldSoulID(c.Writer, c.Request, c.Param("id"))
	})
	v1.GET("/agent-skills", gin.WrapF(handler.UserAgentSkills))
	v1.POST("/agent-skills", gin.WrapF(handler.SaveUserAgentSkill))
	v1.DELETE("/agent-skills/:id", func(c *gin.Context) {
		handler.DeleteUserAgentSkill(c.Writer, c.Request, c.Param("id"))
	})
	v1.GET("/user-memories", gin.WrapF(handler.UserMemories))
	v1.POST("/user-memories", gin.WrapF(handler.SaveUserMemory))
	v1.DELETE("/user-memories/:id", func(c *gin.Context) {
		handler.DeleteUserMemory(c.Writer, c.Request, c.Param("id"))
	})
	v1.GET("/brand-kits", gin.WrapF(handler.UserBrandKits))
	v1.POST("/brand-kits", gin.WrapF(handler.SaveUserBrandKit))
	v1.DELETE("/brand-kits/:id", func(c *gin.Context) {
		handler.DeleteUserBrandKit(c.Writer, c.Request, c.Param("id"))
	})
	v1.POST("/storage/measure", gin.WrapF(handler.MeasureUserStorageProvider))
	v1.POST("/files", gin.WrapF(handler.UploadFile))
	v1.POST("/files/direct", gin.WrapF(handler.RegisterDirectFile))
	v1.DELETE("/files/:id", func(c *gin.Context) {
		handler.DeleteFile(c.Writer, c.Request, c.Param("id"))
	})
	v1.DELETE("/files/:id/record", func(c *gin.Context) {
		handler.DeleteDirectFileRecord(c.Writer, c.Request, c.Param("id"))
	})
	v1.GET("/user-config", gin.WrapF(handler.UserConfig))
	v1.POST("/user-config/model", gin.WrapF(handler.SaveUserModelConfig))
	v1.POST("/workflow-providers/runninghub/inspect", gin.WrapF(handler.RunningHubInspect))
	v1.POST("/workflow-tasks", gin.WrapF(handler.CreateWorkflowTask))
	v1.GET("/workflow-tasks/:id", func(c *gin.Context) { handler.GetWorkflowTask(c.Writer, c.Request, c.Param("id")) })
	v1.GET("/comfy-bridges", gin.WrapF(handler.UserComfyBridges))
	v1.POST("/comfy-bridges", gin.WrapF(handler.UserComfyBridges))
	v1.POST("/comfy-bridges/inspect", gin.WrapF(handler.UserComfyBridgeInspect))
	v1.DELETE("/comfy-bridges/:id", func(c *gin.Context) { handler.UserDeleteComfyBridge(c.Writer, c.Request, c.Param("id")) })
	v1.POST("/user-config/storage", gin.WrapF(handler.SaveUserStorageProvider))
	v1.GET("/canvas/projects", gin.WrapF(handler.UserCanvasProjects))
	v1.POST("/canvas/projects", gin.WrapF(handler.SaveUserCanvasProject))
	v1.POST("/canvas/projects/sync", gin.WrapF(handler.SyncUserCanvasProjects))
	v1.POST("/canvas/projects/delete", gin.WrapF(handler.DeleteUserCanvasProjects))
	v1.GET("/user-data/image-history", gin.WrapF(handler.UserImageHistory))
	v1.POST("/user-data/image-history", gin.WrapF(handler.SaveUserImageHistory))
	v1.GET("/generation-logs/videos", gin.WrapF(handler.UserVideoGenerationLogs))
	v1.POST("/generation-logs/videos", gin.WrapF(handler.SaveUserVideoGenerationLogs))
	v1.POST("/generation-logs/videos/delete", gin.WrapF(handler.DeleteUserVideoGenerationLogs))
	v1.DELETE("/generation-logs/videos/:id", func(c *gin.Context) {
		handler.DeleteUserVideoGenerationLog(c.Writer, c.Request, c.Param("id"))
	})
	v1.GET("/generation-logs/images", gin.WrapF(handler.UserImageGenerationLogs))
	v1.POST("/generation-logs/images", gin.WrapF(handler.SaveUserImageGenerationLogs))
	v1.POST("/generation-logs/images/delete", gin.WrapF(handler.DeleteUserImageGenerationLogs))
	v1.DELETE("/generation-logs/images/:id", func(c *gin.Context) {
		handler.DeleteUserImageGenerationLog(c.Writer, c.Request, c.Param("id"))
	})
	v1.GET("/user-data/assets", gin.WrapF(handler.UserAssetData))
	v1.POST("/user-data/assets", gin.WrapF(handler.SaveUserAssetData))
	v1.GET("/bug-reports/mine", gin.WrapF(handler.MyBugReports))
	v1.GET("/team-assets", gin.WrapF(handler.TeamAssets))
	v1.GET("/team-assets/stats", gin.WrapF(handler.TeamAssetStats))
	v1.POST("/team-assets/upload", gin.WrapF(handler.UploadTeamAsset))
	v1.PATCH("/team-assets/:id", func(c *gin.Context) {
		handler.UpdateTeamAsset(c.Writer, c.Request, c.Param("id"))
	})
	v1.DELETE("/team-assets/:id", func(c *gin.Context) {
		handler.DeleteTeamAsset(c.Writer, c.Request, c.Param("id"))
	})
	v1.POST("/team-assets/eagle/preview", gin.WrapF(handler.PreviewEagleLibrary))
	v1.POST("/team-assets/eagle/import", gin.WrapF(handler.ImportEagleLibrary))
	api.GET("/team-assets/:id/file", func(c *gin.Context) {
		handler.ServeTeamAssetFile(c.Writer, c.Request, c.Param("id"))
	})
	api.GET("/team-assets/:id/thumb", func(c *gin.Context) {
		handler.ServeTeamAssetThumb(c.Writer, c.Request, c.Param("id"))
	})
	api.GET("/asset-hub/assets/:id/thumb", middleware.OptionalAuth, func(c *gin.Context) {
		handler.AssetHubAssetMedia(c.Writer, c.Request, c.Param("id"), "thumb")
	})
	api.GET("/asset-hub/assets/:id/file", middleware.OptionalAuth, func(c *gin.Context) {
		handler.AssetHubAssetMedia(c.Writer, c.Request, c.Param("id"), "file")
	})
	api.OPTIONS("/asset-hub/drag-blob/:key", gin.WrapF(handler.AssetHubDragBlobOptions))
	api.GET("/asset-hub/drag-blob/:key", func(c *gin.Context) {
		handler.AssetHubDragBlob(c.Writer, c.Request, c.Param("key"))
	})
	v1.GET("/asset-hub/status", gin.WrapF(handler.AssetHubStatus))
	v1.GET("/asset-hub/folders", gin.WrapF(handler.AssetHubFolders))
	v1.GET("/asset-hub/tags", gin.WrapF(handler.AssetHubTags))
	v1.GET("/asset-hub/assets", gin.WrapF(handler.AssetHubAssets))
	v1.GET("/asset-hub/assets/:id", func(c *gin.Context) {
		handler.AssetHubAssetDetail(c.Writer, c.Request, c.Param("id"))
	})
	v1.POST("/asset-hub/assets/import", gin.WrapF(handler.AssetHubImportAsset))
	v1.POST("/asset-hub/save", gin.WrapF(handler.AssetHubSaveAsset))
	v1.POST("/asset-hub/auto-sync", gin.WrapF(handler.AssetHubAutoSync))
	v1.POST("/asset-hub/projects/:id/register", func(c *gin.Context) {
		handler.AssetHubRegisterProject(c.Writer, c.Request, c.Param("id"))
	})
	v1.GET("/asset-hub/inbox", gin.WrapF(handler.AssetHubInbox))
	v1.POST("/asset-hub/inbox/:pushId/ack", func(c *gin.Context) {
		handler.AssetHubInboxAck(c.Writer, c.Request, c.Param("pushId"))
	})
	v1.GET("/asset-hub/color-looks", gin.WrapF(handler.AssetHubColorLooks))
	v1.POST("/asset-hub/color-looks/extract", gin.WrapF(handler.AssetHubColorLookExtract))
	v1.POST("/asset-hub/color-looks", gin.WrapF(handler.AssetHubColorLookCreate))
	v1.GET("/asset-hub/color-looks/:id", func(c *gin.Context) {
		handler.AssetHubColorLookDetail(c.Writer, c.Request, c.Param("id"))
	})
	v1.GET("/asset-hub/color-looks/:id/lut", func(c *gin.Context) {
		handler.AssetHubColorLookLUT(c.Writer, c.Request, c.Param("id"))
	})
	v1.PATCH("/asset-hub/color-looks/:id", func(c *gin.Context) {
		handler.AssetHubColorLookUpdate(c.Writer, c.Request, c.Param("id"))
	})
	v1.PUT("/asset-hub/color-looks/:id/lut", func(c *gin.Context) {
		handler.AssetHubColorLookReplaceLUT(c.Writer, c.Request, c.Param("id"))
	})
	v1.DELETE("/asset-hub/color-looks/:id", func(c *gin.Context) {
		handler.AssetHubColorLookDelete(c.Writer, c.Request, c.Param("id"))
	})
	v1.GET("/asset-hub/poses", gin.WrapF(handler.AssetHubPoses))
	v1.POST("/asset-hub/poses/batch", gin.WrapF(handler.AssetHubPoseBatch))
	v1.POST("/asset-hub/poses", gin.WrapF(handler.AssetHubPoseCreate))
	v1.GET("/asset-hub/poses/:id", func(c *gin.Context) {
		handler.AssetHubPoseDetail(c.Writer, c.Request, c.Param("id"))
	})
	v1.PATCH("/asset-hub/poses/:id", func(c *gin.Context) {
		handler.AssetHubPoseUpdate(c.Writer, c.Request, c.Param("id"))
	})
	v1.DELETE("/asset-hub/poses/:id", func(c *gin.Context) {
		handler.AssetHubPoseDelete(c.Writer, c.Request, c.Param("id"))
	})
	api.GET("/proxy-image", gin.WrapF(handler.ProxyImage))
	api.GET("/prompts", middleware.OptionalAuth, gin.WrapF(handler.Prompts))
	api.GET("/agent-skills", gin.WrapF(handler.AgentSkills))
	api.GET("/agent-skills/:id/file", func(c *gin.Context) {
		handler.AgentSkillFile(c.Writer, c.Request, c.Param("id"))
	})
	api.GET("/assets", middleware.OptionalAuth, gin.WrapF(handler.Assets))
	api.POST("/admin/login", gin.WrapF(handler.AdminLogin))

	admin := api.Group("/admin", middleware.AdminAuth)
	admin.GET("/users", gin.WrapF(handler.AdminUsers))
	admin.POST("/users", gin.WrapF(handler.AdminSaveUser))
	admin.POST("/users/:id/credits", func(c *gin.Context) {
		handler.AdminAdjustUserCredits(c.Writer, c.Request, c.Param("id"))
	})
	admin.POST("/users/:id/permissions", func(c *gin.Context) {
		handler.AdminUpdateUserPermissions(c.Writer, c.Request, c.Param("id"))
	})
	admin.GET("/team-auth-policy", gin.WrapF(handler.AdminTeamAuthPolicy))
	admin.POST("/team-auth-policy", gin.WrapF(handler.AdminSaveTeamAuthPolicy))
	admin.DELETE("/users/:id", func(c *gin.Context) {
		handler.AdminDeleteUser(c.Writer, c.Request, c.Param("id"))
	})
	admin.GET("/credit-logs", gin.WrapF(handler.AdminCreditLogs))
	admin.POST("/credit-logs", gin.WrapF(handler.AdminSaveCreditLog))
	admin.DELETE("/credit-logs/:id", func(c *gin.Context) {
		handler.AdminDeleteCreditLog(c.Writer, c.Request, c.Param("id"))
	})
	admin.GET("/ai-logs", gin.WrapF(handler.AdminAICallLogs))
	admin.DELETE("/ai-logs", gin.WrapF(handler.AdminDeleteAICallLogs))
	admin.GET("/bug-reports", gin.WrapF(handler.AdminBugReports))
	admin.POST("/bug-reports/:id/ai-triage", func(c *gin.Context) {
		handler.AdminTriageBugReport(c.Writer, c.Request, c.Param("id"))
	})
	admin.PATCH("/bug-reports/:id", func(c *gin.Context) {
		handler.AdminUpdateBugReport(c.Writer, c.Request, c.Param("id"))
	})
	admin.DELETE("/bug-reports/:id", func(c *gin.Context) {
		handler.AdminDeleteBugReport(c.Writer, c.Request, c.Param("id"))
	})
	admin.GET("/settings", gin.WrapF(handler.AdminSettings))
	admin.POST("/settings", gin.WrapF(handler.AdminSaveSettings))
	admin.POST("/settings/channel-models", gin.WrapF(handler.AdminChannelModels))
	admin.POST("/settings/channel-test", gin.WrapF(handler.AdminTestChannelModel))
	admin.POST("/workflow-providers/runninghub/inspect", gin.WrapF(handler.AdminRunningHubInspect))
	admin.GET("/comfy-bridges", gin.WrapF(handler.AdminComfyBridges))
	admin.POST("/comfy-bridges", gin.WrapF(handler.AdminComfyBridges))
	admin.POST("/comfy-bridges/inspect", gin.WrapF(handler.AdminComfyBridgeInspect))
	admin.DELETE("/comfy-bridges/:id", func(c *gin.Context) { handler.AdminDeleteComfyBridge(c.Writer, c.Request, c.Param("id")) })
	bridge := api.Group("/bridge/comfy")
	bridge.POST("/heartbeat", gin.WrapF(handler.BridgeComfyHeartbeat))
	bridge.GET("/poll", gin.WrapF(handler.BridgeComfyPoll))
	bridge.POST("/lease", gin.WrapF(handler.BridgeComfyLease))
	bridge.POST("/result", gin.WrapF(handler.BridgeComfyResult))
	admin.POST("/storage/measure", gin.WrapF(handler.AdminMeasureStorageProvider))
	admin.GET("/prompt-categories", gin.WrapF(handler.AdminPromptCategories))
	admin.POST("/prompt-categories/sync", gin.WrapF(handler.AdminSyncPromptCategories))
	admin.POST("/prompt-categories/sync-all", gin.WrapF(handler.AdminSyncAllPromptCategories))
	admin.GET("/prompts", gin.WrapF(handler.AdminPrompts))
	admin.POST("/prompts", gin.WrapF(handler.AdminSavePrompt))
	admin.POST("/prompts/batch-delete", gin.WrapF(handler.AdminDeletePrompts))
	admin.DELETE("/prompts/:id", func(c *gin.Context) {
		handler.AdminDeletePrompt(c.Writer, c.Request, c.Param("id"))
	})
	admin.GET("/agent-skills", gin.WrapF(handler.AdminAgentSkills))
	admin.GET("/agent-skills/:id/files", func(c *gin.Context) {
		handler.AdminAgentSkillFiles(c.Writer, c.Request, c.Param("id"))
	})
	admin.POST("/agent-skills", gin.WrapF(handler.AdminSaveAgentSkill))
	admin.DELETE("/agent-skills/:id", func(c *gin.Context) {
		handler.AdminDeleteAgentSkill(c.Writer, c.Request, c.Param("id"))
	})
	admin.GET("/assets", gin.WrapF(handler.AdminAssets))
	admin.POST("/assets", gin.WrapF(handler.AdminSaveAsset))
	admin.DELETE("/assets/:id", func(c *gin.Context) {
		handler.AdminDeleteAsset(c.Writer, c.Request, c.Param("id"))
	})

	router.NoRoute(middleware.NotFoundJSON)

	return router
}
