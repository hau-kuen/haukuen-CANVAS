package config

import (
	"crypto/rand"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"

	"github.com/caarlos0/env/v11"
	"github.com/joho/godotenv"
)

type Config struct {
	Port                string `env:"PORT" envDefault:"8080"`
	AdminUsername       string `env:"ADMIN_USERNAME" envDefault:"admin"`
	AdminPassword       string `env:"ADMIN_PASSWORD" envDefault:"infinite-canvas"`
	JWTSecret           string `env:"JWT_SECRET" envDefault:"infinite-canvas"`
	JWTExpireHours      int    `env:"JWT_EXPIRE_HOURS" envDefault:"168"`
	StorageDriver       string `env:"STORAGE_DRIVER" envDefault:"sqlite"`
	DatabaseDSN         string `env:"DATABASE_DSN" envDefault:"data/infinite-canvas.db"`
	// 团队局域网模式：开启后强制独立账号密码登录，禁止未登录自动顶替默认管理员。
	RequireLogin        bool   `env:"REQUIRE_LOGIN" envDefault:"false"`
	// 团队共享资产库根目录（Windows 局域网服务器可设为 D:\CanvasTeamData 等大容量盘路径）。
	TeamAssetRoot       string `env:"TEAM_ASSET_ROOT" envDefault:"data/team-assets"`
	// 画布工程 JSON 自动快照备份目录（未手动指定且使用文件型 SQLite 时自动落到数据库同级 canvas-backups）。
	CanvasBackupDir     string `env:"CANVAS_BACKUP_DIR" envDefault:"data/canvas-backups"`
	LinuxDoAuthorizeURL string `env:"LINUX_DO_AUTHORIZE_URL" envDefault:"https://connect.linux.do/oauth2/authorize"`
	LinuxDoTokenURL     string `env:"LINUX_DO_TOKEN_URL" envDefault:"https://connect.linux.do/oauth2/token"`
	LinuxDoUserInfoURL  string `env:"LINUX_DO_USERINFO_URL" envDefault:"https://connect.linux.do/api/user"`
	AILogDir            string `env:"AI_LOG_DIR" envDefault:"data/logs/ai-calls"`
	// 文件访问签名：默认关闭，开启后 /api/files/:id/content 必须带 exp+sig
	URLSignKey          string `env:"URL_SIGN_KEY" envDefault:""`
	SignedURLRequired   bool   `env:"SIGNED_URL_REQUIRED" envDefault:"false"`
	SignedURLTTLSeconds int    `env:"SIGNED_URL_TTL_SECONDS" envDefault:"3600"`
	// BUG 一键报错回传配置（均可选，未配置时仍会落库并支持前端复制/下载/mailto）
	BugReportWebhookURL string `env:"BUG_REPORT_WEBHOOK_URL" envDefault:""`
	BugReportSMTPHost   string `env:"BUG_REPORT_SMTP_HOST" envDefault:""`
	BugReportSMTPPort   int    `env:"BUG_REPORT_SMTP_PORT" envDefault:"465"`
	BugReportSMTPUser   string `env:"BUG_REPORT_SMTP_USER" envDefault:""`
	BugReportSMTPPass   string `env:"BUG_REPORT_SMTP_PASS" envDefault:""`
	BugReportSMTPFrom   string `env:"BUG_REPORT_SMTP_FROM" envDefault:""`
	BugReportToEmail    string `env:"BUG_REPORT_TO_EMAIL" envDefault:""`
	// 局域网独立团队图库（LAN Asset Hub，如 http://127.0.0.1:41600）桥接配置
	AssetHubURL       string `env:"ASSET_HUB_URL" envDefault:""`
	AssetHubPublicURL string `env:"ASSET_HUB_PUBLIC_URL" envDefault:""`
	AssetHubToken     string `env:"ASSET_HUB_TOKEN" envDefault:""`
}

var Cfg Config

func Load() error {
	_ = godotenv.Load()
	if err := env.Parse(&Cfg); err != nil {
		return err
	}
	normalizeDockerSQLiteDSN("/app/data")
	if strings.TrimSpace(Cfg.JWTSecret) == "" || Cfg.JWTSecret == "infinite-canvas" {
		secret, err := randomSecret()
		if err != nil {
			return err
		}
		Cfg.JWTSecret = secret
	}
	return nil
}

func normalizeDockerSQLiteDSN(appDataDir string) {
	driver := strings.ToLower(strings.TrimSpace(Cfg.StorageDriver))
	if driver != "" && driver != "sqlite" {
		return
	}
	dsn := strings.TrimSpace(Cfg.DatabaseDSN)
	if dsn == "" || dsn == ":memory:" || strings.HasPrefix(dsn, "file:") {
		return
	}
	pathPart, suffix := dsn, ""
	if index := strings.Index(dsn, "?"); index >= 0 {
		pathPart = dsn[:index]
		suffix = dsn[index:]
	}
	if filepath.IsAbs(pathPart) {
		return
	}
	slashPath := filepath.ToSlash(pathPart)
	if slashPath != "data" && !strings.HasPrefix(slashPath, "data/") {
		return
	}
	if _, err := os.Stat(appDataDir); err != nil {
		return
	}
	Cfg.DatabaseDSN = filepath.Join(filepath.Dir(appDataDir), filepath.FromSlash(slashPath)) + suffix
}

func randomSecret() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}
