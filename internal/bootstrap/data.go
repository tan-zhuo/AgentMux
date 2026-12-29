package bootstrap

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"agentmux/internal/plugin"
	"github.com/google/uuid"
)

var ErrDataUnknown = errors.New("资源创建结果未知，请先在平台核对，勿重复创建")
var errDataTarget = errors.New("请核对数据库或 DNS 服务的授权和配置")

// Database carries an ephemeral application secret. Never store the URI in
// the room, expose it in a receipt, or pass it to an agent.
type Database struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Ready bool   `json:"ready"`
	URI   string `json:"-"`
}

type Neon struct {
	Marker                   string `json:"-"`
	Token                    string `json:"-"`
	Org, Region, Name, Stage string
	client                   *http.Client
}
type Cloudflare struct {
	Marker                 string `json:"-"`
	Token                  string `json:"-"`
	ZoneID, Domain, Target string
	client                 *http.Client
}

var errDataResponse = errors.New("服务返回的数据缺失或与当前项目不符，请核对平台记录")

func validDataMarker(marker string) bool {
	id, err := uuid.Parse(marker)
	return err == nil && id != uuid.Nil && id.String() == marker
}

func validDataToken(key string) bool {
	return len(key) >= 8 && len(key) <= 4096 && strings.IndexFunc(key, func(r rune) bool { return r < '!' || r > '~' }) < 0
}

func dataClient(client *http.Client) *http.Client {
	if client == nil {
		client = plugin.DataClient()
	}
	c := *client
	c.Timeout = 12 * time.Second
	c.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &c
}

// Read only bounded JSON. Drop provider response bodies and transport error
// strings, both of which can contain tokens, credentials or a connection URI.
// No retry after issuing a write, even if the peer closes the connection.
func sendData(ctx context.Context, client *http.Client, token, endpoint string, body, out any) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if strings.Contains(endpoint, token) {
		return errDataTarget
	}
	method := http.MethodGet
	var payload io.Reader
	if body != nil {
		method = http.MethodPost
		encoded, err := json.Marshal(body)
		if err != nil || bytes.Contains(encoded, []byte(token)) {
			return errDataTarget
		}
		payload = bytes.NewReader(encoded)
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, payload)
	if err != nil {
		return errDataTarget
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.GetBody = nil
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := client.Do(req)
	if err != nil {
		if body != nil {
			return ErrDataUnknown
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return errors.New("无法连接数据服务，请检查网络")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusCreated {
		if body != nil {
			return ErrDataUnknown
		}
		return fmt.Errorf("数据服务返回 HTTP %d，请检查令牌权限和项目配置", resp.StatusCode)
	}
	const limit = 1 << 20
	raw, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(raw) > limit || !utf8.Valid(raw) || json.Unmarshal(raw, out) != nil {
		if body != nil {
			return ErrDataUnknown
		}
		return errDataResponse
	}
	return nil
}
