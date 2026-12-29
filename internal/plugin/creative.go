package plugin

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"
)

// REST credentials are bound to an origin selected by the core, never a
// caller-supplied URL. These providers do not speak the model chat protocol.
const (
	FigmaAPI     = "https://api.figma.com/v1"
	V0API        = "https://api.v0.dev/v1"
	HubAPI       = "https://huggingface.co/api"
	ReplicateAPI = "https://api.replicate.com/v1"
)

type Creative struct {
	Base, Token string
	client      *http.Client
}

// The same closed catalog is used for discovery, saving and execution. A new
// action never becomes available on an existing user's role allowlist.
func CreativeTools(base string) []Tool {
	var tools []Tool
	add := func(name, description string, readOnly bool, arguments ...string) {
		props := map[string]any{}
		for _, key := range arguments {
			props[key] = map[string]string{"type": "string"}
		}
		schema, _ := json.Marshal(map[string]any{
			"type": "object", "properties": props, "required": append([]string{}, arguments...), "additionalProperties": false,
		})
		tools = append(tools, Tool{Name: name, Description: description, ReadOnly: readOnly, Schema: schema})
	}
	switch base {
	case FigmaAPI:
		add("file_outline", "页面和顶层画框 / Pages and top-level frames. Use the file key from a Figma URL.", true, "fileKey")
		add("node_outline", "指定节点及其直接子项 / Node and immediate children. Use a node ID like 12:34.", true, "fileKey", "nodeId")
	case V0API:
		add("list_projects", "列出项目 / List project names, IDs and visibility.", true)
		add("chat_status", "生成进度与预览 / Generation status and preview for one chat.", true, "chatId")
		add("generate_prototype", "创建私有原型，消耗额度 / Create one private v0 chat. Uses credits. No deployment.", false, "prompt")
	case HubAPI:
		add("model_info", "模型简介 / Model metadata for owner/model. No downloads or inference.", true, "model")
		add("dataset_info", "数据集简介 / Dataset metadata for owner/dataset. No files are downloaded.", true, "dataset")
	case ReplicateAPI:
		add("model_info", "模型简介 / Model metadata for owner/model.", true, "model")
		add("prediction_status", "生成进度与输出 / Prediction status and output by ID.", true, "predictionId")
		add("generate_prediction", "提交一次付费生成 / Run one paid prediction on an official owner/model supporting a text prompt.", false, "model", "prompt")
	}
	return tools
}

var (
	creativeID          = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)
	creativeNode        = regexp.MustCompile(`^[0-9]{1,18}:[0-9]{1,18}$`)
	creativeRepo        = regexp.MustCompile(`^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,127}/[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,127}$`)
	errCreativeArgs     = errors.New("invalid integration parameters, check the tool schema and IDs")
	errCreativeResponse = errors.New("invalid or oversized integration response")
)

func (c Creative) request(ctx context.Context, path string, data any) (map[string]any, error) {
	if c.Token == "" || len(c.Token) > 4096 || !visibleASCII(c.Token) {
		return nil, errors.New("invalid integration token")
	}
	method := http.MethodGet
	var body io.Reader
	if data != nil {
		method = http.MethodPost
		payload, err := json.Marshal(data)
		if err != nil {
			return nil, errCreativeArgs
		}
		body = bytes.NewReader(payload)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.Base+path, body)
	if err != nil {
		return nil, errCreativeArgs
	}
	switch c.Base {
	case FigmaAPI:
		req.Header.Set("X-Figma-Token", c.Token)
	case V0API, HubAPI, ReplicateAPI:
		req.Header.Set("Authorization", "Bearer "+c.Token)
	default:
		return nil, errors.New("invalid integration provider")
	}
	if data != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Accept", "application/json")
	client := c.client
	if client == nil {
		client = modelHTTPClient
	} // HTTPS only, blocks private IPs and redirects.
	resp, err := client.Do(req)
	if err != nil {
		return nil, errors.New("integration request failed, check with the provider before retrying")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		// Never reflect vendor error bodies, request paths, or credentials.
		return nil, fmt.Errorf("integration HTTP %d, check token, permissions, resource and quota", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxWireBytes+1))
	var obj map[string]any
	if err != nil || len(raw) > maxWireBytes || !utf8.Valid(raw) || json.Unmarshal(raw, &obj) != nil || obj == nil {
		return nil, errCreativeResponse
	}
	return obj, nil
}

// Probe uses only the account identity endpoint and discards the entire
// profile. Success confirms authentication, not model or project permissions.
func (c Creative) Probe(ctx context.Context) ([]Tool, error) {
	path, field := "", "id"
	switch c.Base {
	case FigmaAPI:
		path = "/me"
	case V0API:
		path = "/user"
	case HubAPI:
		path = "/whoami-v2"
	case ReplicateAPI:
		path, field = "/account", "username"
	default:
		return nil, errCreativeArgs
	}
	obj, err := c.request(ctx, path, nil)
	if err != nil {
		return nil, err
	}
	if id, _ := obj[field].(string); id == "" {
		return nil, errCreativeResponse
	}
	return CreativeTools(c.Base), nil
}

func fieldsOf(value any, fields ...string) map[string]any {
	source, _ := value.(map[string]any)
	out := map[string]any{}
	for _, field := range fields {
		switch value := source[field].(type) {
		case string, float64, bool:
			out[field] = value
		}
	}
	return out
}

func figmaOutline(value any, depth int) map[string]any {
	out := fieldsOf(value, "id", "name", "type")
	if depth > 0 {
		node, _ := value.(map[string]any)
		children, _ := node["children"].([]any)
		var result []map[string]any
		for _, child := range children {
			result = append(result, figmaOutline(child, depth-1))
		}
		if len(result) > 0 {
			out["children"] = result
		}
	}
	return out
}

// Return a deliberately small projection. In particular, never expose the
// v0 project's files, environment, instructions or chat messages, Figma
// thumbnails or Replicate input, logs and provider-internal URLs.
func (c Creative) project(tool string, obj map[string]any, args map[string]string) (map[string]any, error) {
	var out map[string]any
	switch c.Base {
	case FigmaAPI:
		if tool == "node_outline" {
			nodes, _ := obj["nodes"].(map[string]any)
			node, _ := nodes[args["nodeId"]].(map[string]any)
			out = figmaOutline(node["document"], 1)
		} else {
			out = figmaOutline(obj["document"], 2)
		}
	case HubAPI:
		out = fieldsOf(obj, "id", "author", "private", "gated", "downloads", "likes", "lastModified", "pipeline_tag", "library_name", "sha")
	case V0API:
		if tool == "list_projects" {
			projects, ok := obj["data"].([]any)
			if !ok {
				return nil, errCreativeResponse
			}
			data := make([]map[string]any, 0, len(projects))
			for _, proj := range projects {
				data = append(data, fieldsOf(proj, "id", "name", "privacy", "webUrl"))
			}
			return map[string]any{"projects": data}, nil
		}
		out = fieldsOf(obj, "id", "webUrl", "privacy", "createdAt")
		if ver := fieldsOf(obj["latestVersion"], "id", "status", "demoUrl"); len(ver) > 0 {
			out["latestVersion"] = ver
		}
	case ReplicateAPI:
		if tool == "model_info" {
			out = fieldsOf(obj, "name", "owner", "visibility", "description", "url", "run_count")
			if out["name"] == nil {
				return nil, errCreativeResponse
			}
			return out, nil
		}
		out = fieldsOf(obj, "id", "model", "status", "created_at", "completed_at", "output")
		if values, ok := obj["output"].([]any); ok {
			results := []string{}
			for _, v := range values {
				if s, ok := v.(string); ok {
					results = append(results, s)
				}
			}
			out["output"] = results
		}
	}
	if out["id"] == nil {
		return nil, errCreativeResponse
	}
	return out, nil
}

func (c Creative) Run(ctx context.Context, tool string, raw json.RawMessage, approved bool) (string, error) {
	var args map[string]string
	if len(raw) > 32768 || json.Unmarshal(raw, &args) != nil || args == nil {
		return "", errCreativeArgs
	}
	var path string
	var data any
	// Each permitted input has a fixed wire shape. No webhook, callback,
	// upload, project visibility change, publishing option or arbitrary URL.
	switch {
	case c.Base == FigmaAPI && tool == "file_outline" && len(args) == 1 && creativeID.MatchString(args["fileKey"]):
		path = "/files/" + args["fileKey"] + "?depth=2"
	case c.Base == FigmaAPI && tool == "node_outline" && len(args) == 2 && creativeID.MatchString(args["fileKey"]) && creativeNode.MatchString(args["nodeId"]):
		path = "/files/" + args["fileKey"] + "/nodes?ids=" + args["nodeId"] + "&depth=1"
	case c.Base == V0API && tool == "list_projects" && len(args) == 0:
		path = "/projects"
	case c.Base == V0API && tool == "chat_status" && len(args) == 1 && creativeID.MatchString(args["chatId"]):
		path = "/chats/" + args["chatId"]
	case c.Base == V0API && tool == "generate_prototype" && len(args) == 1:
		path = "/chats"
		data = map[string]string{"message": args["prompt"], "chatPrivacy": "private", "responseMode": "async"}
	case c.Base == HubAPI && tool == "model_info" && len(args) == 1 && creativeRepo.MatchString(args["model"]):
		path = "/models/" + args["model"] + "/revision/HEAD"
	case c.Base == HubAPI && tool == "dataset_info" && len(args) == 1 && creativeRepo.MatchString(args["dataset"]):
		path = "/datasets/" + args["dataset"] + "/revision/HEAD"
	case c.Base == ReplicateAPI && tool == "model_info" && len(args) == 1 && creativeRepo.MatchString(args["model"]):
		path = "/models/" + args["model"]
	case c.Base == ReplicateAPI && tool == "prediction_status" && len(args) == 1 && creativeID.MatchString(args["predictionId"]):
		path = "/predictions/" + args["predictionId"]
	case c.Base == ReplicateAPI && tool == "generate_prediction" && len(args) == 2 && creativeRepo.MatchString(args["model"]):
		path = "/models/" + args["model"] + "/predictions"
		data = map[string]any{"input": map[string]string{"prompt": args["prompt"]}}
	default:
		return "", errCreativeArgs
	}
	if data != nil {
		if !approved {
			return "", errors.New("explicit approval is required for generation")
		}
		if prompt := args["prompt"]; strings.TrimSpace(prompt) == "" || utf8.RuneCountInString(prompt) > 4000 {
			return "", errCreativeArgs
		}
	}
	obj, err := c.request(ctx, path, data)
	if err != nil {
		return "", err
	}
	out, err := c.project(tool, obj, args)
	if err != nil {
		return "", err
	}
	bytes, err := json.MarshalIndent(out, "", "  ")
	if err != nil {
		return "", errCreativeResponse
	}
	return strings.ReplaceAll(string(bytes), c.Token, "[redacted]"), nil
}
