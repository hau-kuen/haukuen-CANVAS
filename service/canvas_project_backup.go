package service

import (
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
)

const (
	defaultCanvasBackupDir       = "data/canvas-backups"
	canvasSnapshotMinInterval    = 5 * time.Minute
	canvasSnapshotMaxRetainCount = 20
	canvasSnapshotTimeFormat     = "20060102_150405"
)

var (
	canvasBackupLocksMu sync.Mutex
	canvasBackupLocks   = map[string]*sync.Mutex{}
)

func canvasBackupProjectLock(key string) *sync.Mutex {
	canvasBackupLocksMu.Lock()
	defer canvasBackupLocksMu.Unlock()
	if lock, ok := canvasBackupLocks[key]; ok {
		return lock
	}
	lock := &sync.Mutex{}
	canvasBackupLocks[key] = lock
	return lock
}

func resolveCanvasBackupRoot() string {
	dir := strings.TrimSpace(config.Cfg.CanvasBackupDir)
	if dir != "" && dir != defaultCanvasBackupDir {
		return filepath.Clean(dir)
	}
	dsn := strings.TrimSpace(config.Cfg.DatabaseDSN)
	driver := strings.ToLower(strings.TrimSpace(config.Cfg.StorageDriver))
	if (driver == "" || driver == "sqlite") && dsn != "" && dsn != ":memory:" && !strings.HasPrefix(dsn, "file:") {
		pathPart := dsn
		if idx := strings.Index(pathPart, "?"); idx >= 0 {
			pathPart = pathPart[:idx]
		}
		if dbDir := filepath.Dir(filepath.Clean(pathPart)); dbDir != "" && dbDir != "." {
			return filepath.Join(dbDir, "canvas-backups")
		}
	}
	if dir == "" {
		return filepath.Clean(defaultCanvasBackupDir)
	}
	return filepath.Clean(dir)
}

func backupCanvasProjectSnapshot(user model.AuthUser, project model.CanvasProject) {
	if strings.TrimSpace(project.ID) == "" || strings.TrimSpace(project.ProjectData) == "" || project.DeletedAt != "" {
		return
	}
	userSegment := firstNonEmptyBackupSegment(user.Username, user.ID, project.UserID)
	if err := writeCanvasProjectBackup(resolveCanvasBackupRoot(), userSegment, project.ID, []byte(project.ProjectData), time.Now(), canvasSnapshotMinInterval, canvasSnapshotMaxRetainCount); err != nil {
		log.Printf("canvas project backup failed: user=%s project=%s err=%v", userSegment, project.ID, err)
	}
}

func writeCanvasProjectBackup(root string, userKey string, projectID string, data []byte, now time.Time, minInterval time.Duration, maxSnapshots int) error {
	if strings.TrimSpace(root) == "" || len(data) == 0 {
		return nil
	}
	safeUser := sanitizeBackupSegment(userKey, "unknown-user")
	safeProject := sanitizeBackupSegment(projectID, "unknown-project")

	lock := canvasBackupProjectLock(safeUser + "/" + safeProject)
	lock.Lock()
	defer lock.Unlock()

	absRoot, err := filepath.Abs(root)
	if err != nil {
		return err
	}
	projectDir := filepath.Join(absRoot, safeUser, safeProject)
	if !pathWithinRoot(absRoot, projectDir) {
		return os.ErrPermission
	}
	snapshotsDir := filepath.Join(projectDir, "snapshots")
	if err := os.MkdirAll(snapshotsDir, 0755); err != nil {
		return err
	}

	latestPath := filepath.Join(projectDir, "latest.json")
	newHash := sha256Hex(data)
	sameAsLatest := false
	if prev, err := os.ReadFile(latestPath); err == nil && sha256Hex(prev) == newHash {
		sameAsLatest = true
	}
	if !sameAsLatest {
		if err := atomicWriteFile(latestPath, data); err != nil {
			return err
		}
	}

	existingSnapshots, err := listCanvasBackupSnapshots(snapshotsDir)
	if err != nil {
		return err
	}
	shouldCreateSnapshot := len(existingSnapshots) == 0
	if !shouldCreateSnapshot && !sameAsLatest {
		last := existingSnapshots[len(existingSnapshots)-1]
		if lastTime, ok := parseCanvasSnapshotTime(last); ok {
			shouldCreateSnapshot = now.Sub(lastTime) >= minInterval
		} else {
			shouldCreateSnapshot = true
		}
	}
	if shouldCreateSnapshot {
		snapshotName := now.Format(canvasSnapshotTimeFormat) + ".json"
		snapshotPath := filepath.Join(snapshotsDir, snapshotName)
		if err := atomicWriteFile(snapshotPath, data); err != nil {
			return err
		}
		existingSnapshots, err = listCanvasBackupSnapshots(snapshotsDir)
		if err != nil {
			return err
		}
	}

	if maxSnapshots > 0 && len(existingSnapshots) > maxSnapshots {
		for _, oldName := range existingSnapshots[:len(existingSnapshots)-maxSnapshots] {
			_ = os.Remove(filepath.Join(snapshotsDir, oldName))
		}
	}
	return nil
}

func listCanvasBackupSnapshots(dir string) ([]string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if strings.HasSuffix(name, ".json") {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	return names, nil
}

func parseCanvasSnapshotTime(filename string) (time.Time, bool) {
	base := strings.TrimSuffix(filename, ".json")
	parsed, err := time.ParseInLocation(canvasSnapshotTimeFormat, base, time.Local)
	if err != nil {
		return time.Time{}, false
	}
	return parsed, true
}

func atomicWriteFile(target string, data []byte) error {
	tmp := target + ".tmp"
	if err := os.WriteFile(tmp, data, 0644); err != nil {
		return err
	}
	if err := os.Rename(tmp, target); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func firstNonEmptyBackupSegment(values ...string) string {
	for _, v := range values {
		if trimmed := strings.TrimSpace(v); trimmed != "" {
			return trimmed
		}
	}
	return ""
}

func sanitizeBackupSegment(raw string, fallback string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.Contains(trimmed, "..") || strings.ContainsAny(trimmed, `/\`) {
		return fallback
	}
	var b strings.Builder
	for _, r := range trimmed {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_', r == '.':
			b.WriteRune(r)
		case r >= 0x4E00 && r <= 0x9FFF:
			b.WriteRune(r)
		default:
			b.WriteByte('_')
		}
	}
	cleaned := strings.Trim(b.String(), "._ ")
	if cleaned == "" || cleaned == "." || cleaned == ".." || strings.Contains(cleaned, "..") {
		return fallback
	}
	return cleaned
}

func pathWithinRoot(absRoot string, target string) bool {
	rel, err := filepath.Rel(absRoot, target)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}
