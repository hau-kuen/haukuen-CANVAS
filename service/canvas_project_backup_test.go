package service

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestWriteCanvasProjectBackupIntervalRetentionAndSafety(t *testing.T) {
	root := t.TempDir()
	baseTime := time.Date(2026, 12, 22, 16, 0, 0, 0, time.Local)

	// 1. 首次保存：生成 latest.json + 第 1 份历史快照
	v1 := []byte(`{"id":"proj-1","title":"v1","nodes":[]}`)
	if err := writeCanvasProjectBackup(root, "陈伟镇", "proj-1", v1, baseTime, 5*time.Minute, 20); err != nil {
		t.Fatalf("first backup failed: %v", err)
	}
	projectDir := filepath.Join(root, "陈伟镇", "proj-1")
	snapshotsDir := filepath.Join(projectDir, "snapshots")

	latest, err := os.ReadFile(filepath.Join(projectDir, "latest.json"))
	if err != nil || string(latest) != string(v1) {
		t.Fatalf("latest.json mismatch: %q err=%v", string(latest), err)
	}
	snaps, err := listCanvasBackupSnapshots(snapshotsDir)
	if err != nil || len(snaps) != 1 {
		t.Fatalf("expected 1 snapshot, got %d err=%v", len(snaps), err)
	}

	// 2. 2 分钟后改动保存：更新 latest.json，但未到 5 分钟不新增历史快照
	v2 := []byte(`{"id":"proj-1","title":"v2","nodes":[{"id":"n1"}]}`)
	if err := writeCanvasProjectBackup(root, "陈伟镇", "proj-1", v2, baseTime.Add(2*time.Minute), 5*time.Minute, 20); err != nil {
		t.Fatalf("second backup failed: %v", err)
	}
	latest, _ = os.ReadFile(filepath.Join(projectDir, "latest.json"))
	if string(latest) != string(v2) {
		t.Fatalf("expected latest.json updated to v2, got %q", string(latest))
	}
	snaps, _ = listCanvasBackupSnapshots(snapshotsDir)
	if len(snaps) != 1 {
		t.Fatalf("expected still 1 snapshot within 5m interval, got %d", len(snaps))
	}

	// 3. 超过 5 分钟但内容未变：不新增重复快照
	if err := writeCanvasProjectBackup(root, "陈伟镇", "proj-1", v2, baseTime.Add(10*time.Minute), 5*time.Minute, 20); err != nil {
		t.Fatalf("unchanged backup failed: %v", err)
	}
	snaps, _ = listCanvasBackupSnapshots(snapshotsDir)
	if len(snaps) != 1 {
		t.Fatalf("expected unchanged content not to create snapshot, got %d", len(snaps))
	}

	// 4. 连续每隔 5 分钟写入 25 份不同内容：最多保留最近 20 份
	for i := 1; i <= 25; i++ {
		payload := []byte(fmt.Sprintf(`{"id":"proj-1","title":"step-%d"}`, i))
		ts := baseTime.Add(time.Duration(i*5) * time.Minute)
		if err := writeCanvasProjectBackup(root, "陈伟镇", "proj-1", payload, ts, 5*time.Minute, 20); err != nil {
			t.Fatalf("step %d backup failed: %v", i, err)
		}
	}
	snaps, _ = listCanvasBackupSnapshots(snapshotsDir)
	if len(snaps) != 20 {
		t.Fatalf("expected retention capped at 20 snapshots, got %d", len(snaps))
	}
	newest, _ := os.ReadFile(filepath.Join(snapshotsDir, snaps[len(snaps)-1]))
	if string(newest) != `{"id":"proj-1","title":"step-25"}` {
		t.Fatalf("unexpected newest snapshot content: %q", string(newest))
	}

	// 5. 路径穿越字符会被清洗，安全落在 root 内
	if err := writeCanvasProjectBackup(root, "../evil", "../../escape", v1, baseTime, 5*time.Minute, 20); err != nil {
		t.Fatalf("sanitized path backup failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "unknown-user", "unknown-project", "latest.json")); err != nil {
		t.Fatalf("expected fallback safe path inside root, err=%v", err)
	}
}
