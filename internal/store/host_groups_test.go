package store

import (
	"bytes"
	"errors"
	"fmt"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
)

func hostGroupsForTest(t *testing.T, s *Store) HostGroupState {
	t.Helper()
	st, err := s.HostGroups()
	if err != nil || st.Revision == "" || st.Groups == nil || st.Membership == nil {
		t.Fatal("invalid group state", err)
	}
	return st
}

func applyHostGroup(t *testing.T, s *Store, before HostGroupState, c HostGroupChange) HostGroupState {
	t.Helper()
	c.Revision = before.Revision
	after, err := s.UpdateHostGroups(c)
	if err != nil || after.Revision == before.Revision || !reflect.DeepEqual(after, hostGroupsForTest(t, s)) {
		t.Fatal("group mutation failed", c.Action, err)
	}
	return after
}

func TestHostGroupsAtomicFleetMove(t *testing.T) {
	s := newRoomStore(t)
	const n = 1507
	_, err := s.db.Exec(`WITH RECURSIVE fleet(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM fleet WHERE i<?)
		INSERT INTO servers(id, name, host, port, username, auth_type, created_at)
		SELECT 'host-'||i, 'Host '||i,'example.invalid',22,'user','key',1 FROM fleet`, n)
	if err != nil {
		t.Fatal(err)
	}
	ids := make([]string, n)
	for i := range ids {
		ids[i] = fmt.Sprintf("host-%d", i+1)
	}
	st := hostGroupsForTest(t, s)
	st = applyHostGroup(t, s, st, HostGroupChange{Action: "create", Name: " East ", ServerIDs: ids})
	if len(st.Groups) != 1 || st.Groups[0].Name != "East" || len(st.Membership) != n {
		t.Fatal("incomplete group creation")
	}
	east := st.Groups[0].ID
	st = applyHostGroup(t, s, st, HostGroupChange{Action: "create", Name: "West"})
	west := st.Groups[1].ID
	for _, bad := range [][]string{nil, {"missing"}, append(ids, "missing"), append(ids, ids[0])} {
		if _, err := s.UpdateHostGroups(HostGroupChange{Revision: st.Revision, Action: "move", GroupID: west, ServerIDs: bad}); !errors.Is(err, ErrHostGroupSelection) {
			t.Fatal("invalid batch accepted", err)
		}
	}
	if _, err = s.UpdateHostGroups(HostGroupChange{Revision: st.Revision, Action: "create", Name: "rollback", ServerIDs: []string{ids[0], "missing"}}); !errors.Is(err, ErrHostGroupSelection) {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(st, hostGroupsForTest(t, s)) {
		t.Fatal("invalid request changed membership")
	}
	// Force a late SQLite failure, after validating all IDs and after some
	// rows would already have moved without an atomic batch.
	if _, err = s.db.Exec(`CREATE TRIGGER fail_group_move BEFORE UPDATE ON host_group_members
		WHEN NEW.server_id='host-1499' BEGIN SELECT RAISE(ABORT,'test'); END`); err != nil {
		t.Fatal(err)
	}
	if _, err = s.UpdateHostGroups(HostGroupChange{Revision: st.Revision, Action: "move", GroupID: west, ServerIDs: ids}); err == nil {
		t.Fatal("ignored failed row")
	}
	if !reflect.DeepEqual(st, hostGroupsForTest(t, s)) {
		t.Fatal("late error left a partial batch")
	}
	if _, err = s.db.Exec("DROP TRIGGER fail_group_move"); err != nil {
		t.Fatal(err)
	}
	st = applyHostGroup(t, s, st, HostGroupChange{Action: "move", GroupID: west, ServerIDs: ids})
	for _, id := range ids {
		if st.Membership[id] != west {
			t.Fatal("missing moved host", id)
		}
	}
	st = applyHostGroup(t, s, st, HostGroupChange{Action: "move", GroupID: east, ServerIDs: ids[:2]})
	st = applyHostGroup(t, s, st, HostGroupChange{Action: "move", ServerIDs: ids[2 : n-1]})
	if len(st.Membership) != 3 || st.Membership[ids[0]] != east || st.Membership[ids[n-1]] != west {
		t.Fatal("incorrect ungrouping")
	}
	st = applyHostGroup(t, s, st, HostGroupChange{Action: "delete", GroupID: east})
	if len(st.Groups) != 1 || len(st.Membership) != 1 || st.Membership[ids[n-1]] != west {
		t.Fatal("group removal changed unrelated hosts")
	}
	var count int
	if err = s.db.QueryRow("SELECT count(*) FROM servers").Scan(&count); err != nil || count != n {
		t.Fatal("group removal deleted hosts", count, err)
	}
	if err = s.DeleteServer(ids[n-1]); err != nil {
		t.Fatal(err)
	}
	after := hostGroupsForTest(t, s)
	if after.Revision == st.Revision || len(after.Membership) != 0 || len(after.Groups) != 1 {
		t.Fatal("deleted server left dangling membership")
	}
	if _, err = s.UpdateHostGroups(HostGroupChange{Revision: st.Revision, Action: "delete", GroupID: west}); !errors.Is(err, ErrHostGroupsChanged) {
		t.Fatal("stale view after host removal", err)
	}
}

func TestHostGroupsValidationAndConcurrency(t *testing.T) {
	s, _, _ := backupFixture(t)
	second, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	defer second.Close()
	clients := []*Store{s, second}
	st := hostGroupsForTest(t, s)
	st = applyHostGroup(t, s, st, HostGroupChange{Action: "create", Name: "  Cafe\u0301  "})
	if st.Groups[0].Name != "Café" {
		t.Fatal(st.Groups)
	}
	first := st.Groups[0].ID
	st = applyHostGroup(t, s, st, HostGroupChange{Action: "create", Name: strings.Repeat("测", 64)})
	reject := func(c HostGroupChange, want error) {
		t.Helper()
		c.Revision = st.Revision
		if _, err := s.UpdateHostGroups(c); !errors.Is(err, want) {
			t.Fatal(c.Action, want, err)
		}
	}
	for _, name := range []string{"", "  ", "\u3000", "bad\nname", "\tbad", "\u2066bad", "\u200b", "\u0301", strings.Repeat("测", 65)} {
		reject(HostGroupChange{Action: "create", Name: name}, ErrHostGroupName)
		reject(HostGroupChange{Action: "rename", Name: name, GroupID: first}, ErrHostGroupName)
	}
	reject(HostGroupChange{Action: "create", Name: "CAFÉ"}, ErrHostGroupDuplicate)
	reject(HostGroupChange{Action: "rename", Name: "café", GroupID: st.Groups[1].ID}, ErrHostGroupDuplicate)
	reject(HostGroupChange{Action: "move", GroupID: "missing", ServerIDs: []string{"server"}}, ErrHostGroupNotFound)
	reject(HostGroupChange{Action: "delete", GroupID: "missing"}, ErrHostGroupNotFound)
	for _, c := range []HostGroupChange{{Action: "overwrite"}, {Action: "create", GroupID: first, Name: "evil"}, {Action: "rename", Name: "new"}, {Action: "delete", GroupID: first, ServerIDs: []string{"host"}}, {Action: "move", Name: "new"}} {
		reject(c, ErrHostGroupChange)
	}
	if !reflect.DeepEqual(st, hostGroupsForTest(t, s)) {
		t.Fatal("rejected change modified state")
	}
	const contenders = 10
	results := make(chan error, contenders)
	var wg sync.WaitGroup
	for i := range contenders {
		wg.Go(func() {
			_, err := clients[i%len(clients)].UpdateHostGroups(HostGroupChange{Revision: st.Revision, Action: "rename", GroupID: first, Name: fmt.Sprintf("changed %d", i)})
			results <- err
		})
	}
	wg.Wait()
	close(results)
	success := 0
	for err := range results {
		if err == nil {
			success++
		} else if !errors.Is(err, ErrHostGroupsChanged) {
			t.Fatal(err)
		}
	}
	if success != 1 {
		t.Fatal("concurrent updates accepted", success)
	}
	now := hostGroupsForTest(t, s)
	if !reflect.DeepEqual(now, hostGroupsForTest(t, second)) {
		t.Fatal("inconsistent views of shared groups")
	}
	same := applyHostGroup(t, s, now, HostGroupChange{Action: "rename", GroupID: first, Name: st.Groups[0].Name})
	if !reflect.DeepEqual(same.Groups, st.Groups) || same.Revision == st.Revision {
		t.Fatal("earlier revision became valid again")
	}
}

func TestHostGroupsRestartAndRecovery(t *testing.T) {
	s, pub, key := backupFixture(t)
	password, passphrase := "credential-fixture", "other-credential"
	server, err := s.SaveServer(ServerInput{Name: "ssh", Host: "example.invalid", Username: "ops", Password: &password, Passphrase: &passphrase, AuthType: AuthPassword, Tags: []string{"existing", "host:blue"}, Favorite: true})
	if err != nil {
		t.Fatal(err)
	}
	if err = s.PinHostKey(server.ID, "pinned-key"); err != nil {
		t.Fatal(err)
	}
	before, err := s.GetServer(server.ID)
	if err != nil {
		t.Fatal(err)
	}
	st := applyHostGroup(t, s, hostGroupsForTest(t, s), HostGroupChange{Action: "create", Name: "Production East", ServerIDs: []string{server.ID}})
	st = applyHostGroup(t, s, st, HostGroupChange{Action: "create", Name: "Empty group"})
	assertUnchanged := func(profile *Store) {
		t.Helper()
		if got := hostGroupsForTest(t, profile); !reflect.DeepEqual(got, st) {
			t.Fatal("groups did not round-trip")
		}
		if got, err := profile.GetServer(server.ID); err != nil || !reflect.DeepEqual(got, before) {
			t.Fatal("host settings changed", err)
		}
		if pw, pp, err := profile.Secrets(server.ID); err != nil || pw != password || pp != passphrase {
			t.Fatal("credentials changed", err)
		}
	}
	assertUnchanged(s)
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	assertUnchanged(reopened)
	var archive bytes.Buffer
	if err = reopened.WriteBackup(t.Context(), &archive, pub); err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(archive.Bytes(), []byte("Production East")) || bytes.Contains(archive.Bytes(), []byte(password)) {
		t.Fatal("unencrypted backup contents")
	}
	if _, err = VerifyBackup(t.Context(), bytes.NewReader(archive.Bytes()), key); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(t.TempDir(), "recovered")
	if _, err = RestoreBackup(t.Context(), bytes.NewReader(archive.Bytes()), key, dir); err != nil {
		t.Fatal(err)
	}
	t.Setenv("AGENTMUX_DATA_DIR", dir)
	restored, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	defer restored.Close()
	assertUnchanged(restored)
}

func TestHostGroupsLegacyAndDamagedBackup(t *testing.T) {
	s := newRoomStore(t)
	if _, err := s.db.Exec("DROP TABLE host_group_members; DROP TABLE host_groups; DROP TABLE host_group_state"); err != nil {
		t.Fatal(err)
	}
	if err := checkSnapshot(t.Context(), s.db, false); err == nil {
		t.Fatal("export accepted incomplete schema")
	}
	if err := checkSnapshot(t.Context(), s.db, true); err != nil {
		t.Fatal("cannot restore pre-group profile", err)
	}
	if got := hostGroupsForTest(t, s); len(got.Groups) > 0 || len(got.Membership) > 0 {
		t.Fatal("legacy profile must start ungrouped")
	}
	if _, err := s.db.Exec("DROP TABLE host_group_members"); err != nil {
		t.Fatal(err)
	}
	if err := checkSnapshot(t.Context(), s.db, true); err == nil {
		t.Fatal("partial host group schema accepted as legacy")
	}
}
