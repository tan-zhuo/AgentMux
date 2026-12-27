package integration

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"agentmux/internal/app"
	"agentmux/internal/memory"
	"agentmux/internal/store"
)

// newCore builds the real application core against a throwaway data directory.
// Nothing here needs a network: the whole point is that the memory library and
// the settings screen work on a machine with no model runtime installed.
func newCore(t *testing.T) *app.Core {
	t.Helper()
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())

	core, err := app.NewCore()
	if err != nil {
		t.Fatalf("core: %v", err)
	}
	t.Cleanup(core.Shutdown)
	return core
}

// TestMemorySurvivesWithoutAModelRuntime is the offline path end to end: a
// memory written while nothing is listening is stored, is listed, and is
// honestly reported as not searchable rather than silently lost.
func TestMemorySurvivesWithoutAModelRuntime(t *testing.T) {
	core := newCore(t)
	llmSvc := app.NewLLMService(core)
	memSvc := app.NewMemoryService(core)

	// Point at a port nothing listens on, so the result does not depend on
	// whether the developer running the tests happens to have Ollama up.
	if _, err := llmSvc.SaveConfig(app.LLMConfig{
		BaseURL: "http://127.0.0.1:1", ChatModel: "qwen3:8b", EmbedModel: "bge-m3",
	}); err != nil {
		t.Fatalf("save config: %v", err)
	}

	status := llmSvc.Status()
	if status.Reachable {
		t.Fatal("nothing should be reachable on port 1")
	}
	// Whichever way the machine words the failure, the hint has to leave the
	// reader with something to do. Which branch of the diagnosis produced it is
	// pinned by the unit tests in the llm package, not here.
	if !strings.Contains(status.Hint, "ollama serve") {
		t.Errorf("the status should say how to start the runtime, got %q", status.Hint)
	}

	res, err := memSvc.Add(store.Memory{
		Kind:  store.MemUserPref,
		Title: "Deploys",
		Body:  "always deploy from the release branch, never from main",
	})
	if err != nil {
		t.Fatalf("add: %v", err)
	}
	if res.EmbedError == "" {
		t.Error("the unreachable embedder should have been reported")
	}
	if res.Memory.ID == "" {
		t.Fatal("the memory was not stored")
	}

	rows, err := memSvc.List(store.MemoryFilter{})
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(rows) != 1 || !strings.Contains(rows[0].Body, "release branch") {
		t.Fatalf("expected the memory to be listed, got %+v", rows)
	}

	stats, err := memSvc.Stats()
	if err != nil {
		t.Fatalf("stats: %v", err)
	}
	if stats.Total != 1 || stats.Pending != 1 || !stats.NeedsRebuild {
		t.Errorf("the library should report one pending memory: %+v", stats)
	}

	// Searching has to fail loudly. Returning an empty list would be
	// indistinguishable from "nothing was ever remembered".
	if _, err := memSvc.Search(memoryQuery("release branch")); err == nil {
		t.Error("semantic search should fail when the embedder is unreachable")
	}

	if err := memSvc.Delete(res.Memory.ID); err != nil {
		t.Fatalf("delete: %v", err)
	}
	if n, _ := memSvc.Count(store.MemoryFilter{}); n != 0 {
		t.Errorf("after deleting, the library should be empty, got %d", n)
	}
}

// TestMemoryTextFilterIsLiteral guards the search box against a user typing a
// character SQL treats as a wildcard.
func TestMemoryTextFilterIsLiteral(t *testing.T) {
	core := newCore(t)
	memSvc := app.NewMemoryService(core)

	for _, body := range []string{"disk is 100% full", "disk is fine"} {
		if _, err := memSvc.Add(store.Memory{Kind: store.MemSystemLog, Body: body}); err != nil {
			t.Fatalf("add: %v", err)
		}
	}

	rows, err := memSvc.List(store.MemoryFilter{Text: "100%"})
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(rows) != 1 {
		t.Fatalf("searching for \"100%%\" matched %d rows, want 1", len(rows))
	}
}

// memoryQuery keeps the test readable; the service takes the full query shape.
func memoryQuery(text string) memory.Query {
	return memory.Query{Text: text, TopK: 5}
}

type waitingEmbedder struct {
	request chan struct{}
}

func (e *waitingEmbedder) Embed(ctx context.Context, _ string, _ []string) ([][]float32, error) {
	close(e.request)
	<-ctx.Done()
	return nil, ctx.Err()
}

func TestMemoryCancelAndRecover(t *testing.T) {
	core := newCore(t)
	svc := app.NewMemoryService(core)
	core.Memory.SetEmbedder(nil)
	result, err := svc.Add(store.Memory{Body: "payment note", HasVector: true, EmbeddingModel: "forged", Dim: 12})
	if err != nil || result.EmbedError == "" || result.Memory.HasVector || result.Memory.EmbeddingModel != "" {
		t.Fatalf("offline add reported invalid state: %+v, %v", result, err)
	}
	finished := make(chan app.ReindexStatus, 4)
	core.SetEmitter(func(name string, data any) {
		if name == "memory:reindex" {
			status := data.(app.ReindexStatus)
			if !status.Running {
				finished <- status
			}
		}
	})
	wait := func() app.ReindexStatus {
		t.Helper()
		select {
		case status := <-finished:
			if state := svc.ReindexState(); state != status {
				t.Fatalf("late subscriber sees %+v, expected %+v", state, status)
			}
			return status
		case <-time.After(5 * time.Second):
			t.Fatal("missing reindex completion")
			return app.ReindexStatus{}
		}
	}
	if err := svc.Reindex(); err != nil {
		t.Fatal(err)
	}
	if status := wait(); status.Error == "" || status.Canceled {
		t.Fatalf("offline rebuild: %+v", status)
	}
	mock := &waitingEmbedder{request: make(chan struct{})}
	core.Memory.SetEmbedder(mock)
	if err := svc.Reindex(); err != nil {
		t.Fatal(err)
	}
	defer svc.CancelReindex()
	select {
	case <-mock.request:
	case <-time.After(5 * time.Second):
		t.Fatal("rebuild did not request embeddings")
	}
	if !svc.ReindexState().Running || svc.Reindex() == nil {
		t.Fatal("active rebuild must be visible and single-flight")
	}
	svc.CancelReindex()
	if status := wait(); !status.Canceled || status.Error != "" {
		t.Fatalf("cancel must not report a successful rebuild: %+v", status)
	}
	if rows, err := svc.List(store.MemoryFilter{Text: "payment"}); err != nil || len(rows) != 1 || rows[0].HasVector {
		t.Fatalf("text after failed/canceled rebuild: %+v, %v", rows, err)
	}

	// Exercise the real HTTP client against an isolated, deterministic Ollama fixture.
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/embed":
			_, _ = w.Write([]byte(`{"embeddings":[[1,0]]}`))
		case "/api/version":
			_, _ = w.Write([]byte(`{"version":"test"}`))
		case "/api/tags":
			_, _ = w.Write([]byte(`{"models":[{"name":"bge-m3:latest"}]}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	status, err := app.NewLLMService(core).SaveConfig(app.LLMConfig{BaseURL: server.URL, EmbedModel: "bge-m3"})
	if err != nil || !status.Reachable || !status.EmbedModelReady {
		t.Fatalf("model probe: %+v, %v", status, err)
	}
	if err := svc.Reindex(); err != nil {
		t.Fatal(err)
	}
	if status := wait(); status.Canceled || status.Error != "" || status.Done != 1 || status.Total != 1 {
		t.Fatalf("successful rebuild: %+v", status)
	}
	if hits, err := svc.Search(memoryQuery("payment")); err != nil || len(hits) != 1 || hits[0].Memory.ID != result.Memory.ID {
		t.Fatalf("search after recovery: %+v, %v", hits, err)
	}
}
