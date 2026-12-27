//go:build !headless

package app

import (
	_ "embed"
	"html/template"
	"net/http"
	"strings"
)

// The remote app and all its assets may be unavailable. Keep this document
// self-contained. As on a successful load, only the desktop navigation hash
// (or its previous value in storage) gives this page a route back home.
//
//go:embed proxy_error.html
var proxyErrorHTML string

var proxyErrorPage = template.Must(template.New("offline").Parse(proxyErrorHTML))

type proxyLabels struct {
	Title, Hint, Details, Retry, Local, Failed string
}

var offlineLabels = map[string]proxyLabels{
	"zh":      {"无法连接远程服务器", "请检查网络和服务器地址，或确认远程 AgentMux 服务正在运行。", "错误详情", "重试", "切回本机核心", "无法切回本机，请重启 AgentMux 后再试。"},
	"zh-Hant": {"無法連線至遠端伺服器", "請檢查網路和伺服器位址，或確認遠端 AgentMux 服務正在執行。", "錯誤詳情", "重試", "切回本機核心", "無法切回本機，請重新啟動 AgentMux 後再試。"},
	"ja":      {"リモートサーバーに接続できません", "ネットワークとアドレスを確認し、接続先で AgentMux が起動していることを確認してください。", "エラーの詳細", "再試行", "このデバイスに戻る", "切り替えに失敗しました。AgentMux を再起動してください。"},
	"en":      {"Can’t reach the remote server", "Check the network and server address, and make sure AgentMux is running on the server.", "Error details", "Retry", "Back to this device", "Couldn’t switch back. Restart AgentMux and try again."},
}

func showProxyError(w http.ResponseWriter, addr string, err error, language string, light bool) {
	tag, _, _ := strings.Cut(language, ",")
	tag = strings.ToLower(strings.TrimSpace(tag))
	lang := "en"
	switch {
	case strings.HasPrefix(tag, "zh-hant"), strings.HasPrefix(tag, "zh-tw"), strings.HasPrefix(tag, "zh-hk"), strings.HasPrefix(tag, "zh-mo"):
		lang = "zh-Hant"
	case strings.HasPrefix(tag, "zh"):
		lang = "zh"
	case strings.HasPrefix(tag, "ja"):
		lang = "ja"
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusBadGateway)
	_ = proxyErrorPage.Execute(w, struct {
		proxyLabels
		Lang, Addr, Error string
		Light             bool
	}{offlineLabels[lang], lang, addr, err.Error(), light})
}
