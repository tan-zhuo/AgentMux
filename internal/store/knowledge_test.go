package store

import (
	"bytes"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"sync"
	"testing"
)

func TestRoomKnowledgeFileScopes(t *testing.T) {
	db := newRoomStore(t)
	project, err := db.SaveProject(Project{Name: "研发"})
	if err != nil {
		t.Fatal(err)
	}
	company := KnowledgeScope{Scope: "company"}
	dept := KnowledgeScope{"department", project.ID}
	other := KnowledgeScope{"department", "测试"}
	prj := KnowledgeScope{"project", project.ID}
	chunks := []KnowledgeChunk{{Location: "页 4", Text: "订单金额单位为分。"}}
	if _, err := db.AddKnowledgeFile(KnowledgeScope{"project", "missing"}, "x", "test", chunks, ""); !errors.Is(err, ErrKnowledgeChanged) {
		t.Fatal("accepted invalid project", err)
	}
	for _, k := range []KnowledgeScope{{}, {"company", "bad"}, {"department", ""}, {"project", ""}, {"projects", project.ID}} {
		if _, err := db.AddKnowledgeFile(k, "x", "test", chunks, ""); !errors.Is(err, ErrKnowledgeChanged) {
			t.Fatal("accepted invalid scope", k, err)
		}
	}
	var files []KnowledgeFile
	for _, k := range []KnowledgeScope{company, dept, prj, other} {
		// Duplicate content is independent across all three libraries, even
		// if a department and project happen to have exactly the same ID.
		f, err := db.AddKnowledgeFile(k, "订单.docx", "identical", chunks, "")
		if err != nil || f.Enabled || f.Version != 1 || f.Chars != 9 || f.Chunks != 1 {
			t.Fatal(f, err)
		}
		if _, err := db.AddKnowledgeFile(k, "改名.docx", "identical", chunks, ""); !errors.Is(err, ErrKnowledgeDuplicate) {
			t.Fatal("duplicate accepted", err)
		}
		if k != company {
			f, err = db.SetKnowledgeEnabled(k, f.ID, f.Version, true)
			if err != nil || !f.Enabled || f.Version != 2 {
				t.Fatal(f, err)
			}
		}
		files = append(files, f)
	}
	if visible, err := db.ListKnowledgeFiles(nil, false); err != nil || len(visible) != 4 {
		t.Fatal("admin", visible, err)
	}
	if visible, err := db.ListKnowledgeFiles([]KnowledgeScope{}, false); err != nil || len(visible) > 0 {
		t.Fatal("empty list granted access", visible, err)
	}
	search := func(scopes []KnowledgeScope, enabled bool, n int) {
		t.Helper()
		hits, err := db.SearchKnowledge(scopes, enabled, "订单金额", "", nil, 10)
		if err != nil || len(hits) != n {
			t.Fatalf("scopes %v, enabled %t: %+v %v", scopes, enabled, hits, err)
		}
		for _, hit := range hits {
			if !slices.Contains(scopes, KnowledgeScope{hit.Scope, hit.ScopeID}) || hit.Number != 1 || hit.Location != "页 4" || hit.Version == 1 && enabled {
				t.Fatal("unauthorized or incorrect source", hit)
			}
		}
	}
	search(nil, false, 0)
	search([]KnowledgeScope{}, true, 0)
	search([]KnowledgeScope{company}, false, 1)
	search([]KnowledgeScope{company}, true, 0)
	search([]KnowledgeScope{dept}, true, 1)
	search([]KnowledgeScope{prj}, true, 1)
	search([]KnowledgeScope{dept, prj, company}, true, 2)
	search([]KnowledgeScope{dept, prj, company}, false, 3)
	for _, bad := range []KnowledgeScope{other, prj, company} {
		if _, err := db.KnowledgeChunks(bad, files[1].ID, 2); !errors.Is(err, ErrKnowledgeChanged) {
			t.Fatal("cross-scope preview", err)
		}
		if _, err := db.SetKnowledgeEnabled(bad, files[1].ID, 2, false); !errors.Is(err, ErrKnowledgeChanged) {
			t.Fatal("cross-scope change", err)
		}
		if err := db.SetKnowledgeVectors(bad, files[1].ID, 2, "m", [][]float32{{1}}); !errors.Is(err, ErrKnowledgeChanged) {
			t.Fatal("cross-scope reindex", err)
		}
		if err := db.DeleteKnowledgeFile(bad, files[1].ID, 2); !errors.Is(err, ErrKnowledgeChanged) {
			t.Fatal("cross-scope deletion", err)
		}
	}
	if _, err := db.SetKnowledgeEnabled(dept, files[1].ID, 1, false); !errors.Is(err, ErrKnowledgeChanged) {
		t.Fatal("stale change", err)
	}
	if _, err := db.KnowledgeChunks(dept, files[1].ID, 1); !errors.Is(err, ErrKnowledgeChanged) {
		t.Fatal("stale preview", err)
	}
	if err := db.DeleteKnowledgeFile(dept, files[1].ID, 1); !errors.Is(err, ErrKnowledgeChanged) {
		t.Fatal("stale deletion", err)
	}
	revoked, err := db.SetKnowledgeEnabled(dept, files[1].ID, 2, false)
	if err != nil || revoked.Version != 3 {
		t.Fatal(revoked, err)
	}
	if err := db.SetKnowledgeVectors(dept, files[1].ID, 2, "m", [][]float32{{1}}); !errors.Is(err, ErrKnowledgeChanged) {
		t.Fatal("stale reindex", err)
	}
	search([]KnowledgeScope{dept}, true, 0)
	if err := db.DeleteKnowledgeFile(dept, files[1].ID, 3); err != nil {
		t.Fatal(err)
	}
	if err := db.DeleteProject(prj.ScopeID); err != nil {
		t.Fatal(err)
	}
	search([]KnowledgeScope{prj, dept}, false, 0)
	for _, id := range []string{files[1].ID, files[2].ID} {
		for _, table := range []string{"knowledge_chunks", "knowledge_index"} {
			var n int
			if err := db.db.QueryRow("SELECT count(*) FROM "+table+" WHERE file_id=?", id).Scan(&n); err != nil || n != 0 {
				t.Fatal("leftover content", table, n, err)
			}
		}
	}
	search([]KnowledgeScope{other}, true, 1)
}

func TestRoomKnowledgeIndexAndEncryption(t *testing.T) {
	db := newRoomStore(t)
	k := KnowledgeScope{Scope: "company"}
	chunks := []KnowledgeChunk{
		{Location: "Page Alpha", Text: "退款金额单位是分。订单接口 error_code=409.", Vector: []float32{1, 0}},
		{Location: "Page Beta", Text: "财务退款审批流程，需要复核。", Vector: []float32{0, 5}},
		{Location: "Page Gamma", Text: "营业日报", Vector: []float32{-1, 0}},
	}
	f, err := db.AddKnowledgeFile(k, "payment.xlsx", "privateDigest", chunks, "m")
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{`SELECT metadata FROM knowledge_files`, `SELECT body FROM knowledge_chunks`, `SELECT postings FROM knowledge_index`, `SELECT vector FROM knowledge_chunks`} {
		rows, err := db.db.Query(q)
		if err != nil {
			t.Fatal(err)
		}
		n := 0
		for rows.Next() {
			n++
			var b []byte
			if err := rows.Scan(&b); err != nil {
				t.Fatal(err)
			}
			plain, err := db.cipher.Open(b)
			if err != nil || plain == "" {
				t.Fatal(q, err)
			}
			for _, s := range []string{"Page", "退款", "营业日报", "error_code", "payment", "privateDigest", string(EncodeVector(chunks[0].Vector))} {
				if bytes.Contains(b, []byte(s)) {
					t.Fatal("unencrypted", q)
				}
			}
		}
		if n == 0 || rows.Err() != nil {
			t.Fatal(q, rows.Err())
		}
		rows.Close()
	}
	page, err := db.KnowledgePage(k, f.ID, 1, 1, 1)
	if err != nil || len(page) != 1 || page[0].Text != chunks[1].Text || page[0].Location != chunks[1].Location || len(page[0].Vector) != 0 {
		t.Fatal(page, err)
	}
	if page, err := db.KnowledgePage(k, f.ID, 1, 3, 2); err != nil || len(page) != 0 {
		t.Fatal(page, err)
	}
	if _, err := db.KnowledgePage(k, f.ID, 1, -1, 1); !errors.Is(err, ErrKnowledgeLimit) {
		t.Fatal(err)
	}
	search := func(q, duty, model string, v []float32, want ...int) {
		t.Helper()
		hits, err := db.SearchKnowledge([]KnowledgeScope{k}, false, q, model, v, 10, duty)
		if err != nil || len(hits) != len(want) {
			t.Fatal(q, hits, err)
		}
		for i, h := range hits {
			if h.Number != want[i] || h.Text != chunks[h.Number-1].Text || h.Score <= 0 || h.Score > 1 || i > 0 && hits[i-1].Score < h.Score {
				t.Fatal("wrong rank", q, hits)
			}
		}
	}
	search("分", "", "", nil, 1)
	search("订单接口错误", "", "", nil, 1)
	search("ERROR_CODE ４０９", "", "", nil, 1)
	search("payment", "", "", nil, 1)
	search("退款", "", "", nil, 1, 2)
	search("退款", "财务审批", "", nil, 2, 1)
	search("unknown", "财务审批", "", nil)
	search("unknown", "", "other", []float32{0, 1})
	search("unknown", "", "m", []float32{1})
	search("unknown", "", "m", []float32{0, 1}, 2)
	search("unknown", "", "m", []float32{-1, 0}, 3)
	search("unknown", "", "m", []float32{0, 0})
	search("unknown", "", "m", []float32{float32(math.NaN()), 0})
	for _, vs := range [][][]float32{nil, {{1}}, {{1}, {2, 3}, {4}}, {{1}, {2}, {0}}, {{1}, {2}, {float32(math.Inf(1))}}} {
		if err := db.SetKnowledgeVectors(k, f.ID, 1, "new", vs); !errors.Is(err, errKnowledgeVector) {
			t.Fatal("bad vector", vs, err)
		}
	}
	search("unknown", "", "m", []float32{0, 1}, 2)
	if err := db.SetKnowledgeVectors(k, f.ID, 1, "new", [][]float32{{2, 0}, {-1, 0}, {0, 1}}); err != nil {
		t.Fatal(err)
	}
	files, err := db.ListKnowledgeFiles([]KnowledgeScope{k}, false)
	if err != nil || len(files) != 1 || files[0].Version != 2 || files[0].Enabled || files[0].Model != "new" {
		t.Fatal(files, err)
	}
	search("unknown", "", "m", []float32{0, 1})
	search("unknown", "", "new", []float32{0, 1}, 3)
}

func TestRoomKnowledgeIsolationBeforeDecryption(t *testing.T) {
	db := newRoomStore(t)
	dept := KnowledgeScope{"department", "product"}
	company := KnowledgeScope{Scope: "company"}
	var ids []string
	for _, k := range []KnowledgeScope{dept, company} {
		f, err := db.AddKnowledgeFile(k, "notes", "digest", []KnowledgeChunk{{Text: "review"}}, "")
		if err != nil {
			t.Fatal(err)
		}
		if _, err = db.SetKnowledgeEnabled(k, f.ID, 1, true); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, f.ID)
	}
	// An unrelated corrupted department must not even be decrypted.
	if _, err := db.db.Exec("UPDATE knowledge_files SET metadata=x'01' WHERE id=?", ids[0]); err != nil {
		t.Fatal(err)
	}
	hits, err := db.SearchKnowledge([]KnowledgeScope{company}, true, "review", "", nil, 10)
	if err != nil || len(hits) != 1 || hits[0].ID != ids[1] {
		t.Fatal(hits, err)
	}
	// Copying an intact encrypted row into the authorized file cannot
	// cause a cross-file disclosure.
	if _, err := db.db.Exec("UPDATE knowledge_chunks SET body=(SELECT body FROM knowledge_chunks WHERE file_id=?) WHERE file_id=?", ids[0], ids[1]); err != nil {
		t.Fatal(err)
	}
	if _, err := db.KnowledgeChunks(company, ids[1], 2); !errors.Is(err, errKnowledgeIndex) {
		t.Fatal(err)
	}
	if _, err := db.SearchKnowledge([]KnowledgeScope{company}, true, "review", "", nil, 10); !errors.Is(err, errKnowledgeIndex) {
		t.Fatal(err)
	}
}

func TestRoomKnowledgeAtomicityAndLimits(t *testing.T) {
	db := newRoomStore(t)
	k := KnowledgeScope{Scope: "company"}
	chunks := []KnowledgeChunk{{Text: "review"}}
	if _, err := db.db.Exec(`CREATE TRIGGER fail_index BEFORE INSERT ON knowledge_index BEGIN SELECT RAISE(ABORT,'write failed'); END;`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.AddKnowledgeFile(k, "notes", "digest", chunks, ""); err == nil {
		t.Fatal("partial import accepted")
	}
	if _, err := db.db.Exec("DROP TRIGGER fail_index"); err != nil {
		t.Fatal(err)
	}
	if files, err := db.ListKnowledgeFiles(nil, false); err != nil || len(files) != 0 {
		t.Fatal(files, err)
	}
	if _, err := db.AddKnowledgeFile(k, "x", "large", []KnowledgeChunk{{Text: strings.Repeat("审", 500001)}}, ""); !errors.Is(err, ErrKnowledgeLimit) {
		t.Fatal(err)
	}
	if _, err := db.AddKnowledgeFile(k, "x", "large", make([]KnowledgeChunk, 1001), ""); !errors.Is(err, ErrKnowledgeLimit) {
		t.Fatal(err)
	}
	for i := 0; i < 99; i++ {
		if _, err := db.AddKnowledgeFile(k, "notes", fmt.Sprint(i), chunks, ""); err != nil {
			t.Fatal(err)
		}
	}
	var wg sync.WaitGroup
	for i := 0; i < 5; i++ {
		wg.Go(func() {
			if _, err := db.AddKnowledgeFile(k, "notes", "same", chunks, ""); err != nil && !errors.Is(err, ErrKnowledgeDuplicate) {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	files, err := db.ListKnowledgeFiles(nil, false)
	if err != nil || len(files) != 100 {
		t.Fatal(len(files), err)
	}
	if _, err := db.AddKnowledgeFile(k, "notes", "over", chunks, ""); !errors.Is(err, ErrKnowledgeLimit) {
		t.Fatal(err)
	}
}
