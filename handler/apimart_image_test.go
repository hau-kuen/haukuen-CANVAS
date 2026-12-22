package handler

import "testing"

func TestAPIMartNanoBanana2And3ResolutionNotClampedTo1K(t *testing.T) {
	for _, modelName := range []string{"nano-banana-2", "nano-banana2", "nano-banana-3", "nano-banana3", "nano-banana-pro"} {
		cfg := apimartImageConfig(modelName)
		if cfg.maxResolution != "" {
			t.Fatalf("model %s should not clamp maxResolution, got %q", modelName, cfg.maxResolution)
		}
	}
	if got := apimartImageConfig("nano-banana").maxResolution; got != "1K" {
		t.Fatalf("legacy nano-banana expected maxResolution=1K, got %q", got)
	}
}
