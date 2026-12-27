//go:build !headless

package app

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestProxyError(t *testing.T) {
	for lang, want := range map[string]string{"zh-CN, en;q=0.8": "zh", "zh-HK": "zh-Hant", "zh-Hant": "zh-Hant", "ja-JP": "ja", "fr": "en"} {
		w := httptest.NewRecorder()
		showProxyError(w, "https://example.invalid/<host>", errors.New("</code><script>bad()</script>"), lang, true)
		body := w.Body.String()
		if w.Code != http.StatusBadGateway || w.Header().Get("Cache-Control") != "no-store" ||
			!strings.Contains(body, offlineLabels[want].Title) || !strings.Contains(body, `class="light"`) ||
			!strings.Contains(body, "&lt;host&gt;") || !strings.Contains(body, "&lt;script&gt;bad()") ||
			strings.Contains(body, "<script>bad()") || strings.Contains(body, "/connect?key=") {
			t.Errorf("invalid offline response for %q", lang)
		}
	}
}
