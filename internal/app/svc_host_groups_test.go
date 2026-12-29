package app

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"

	"agentmux/internal/store"

	"github.com/zalando/go-keyring"
)

func TestHostGroupsRPCIsolatedFromSSH(t *testing.T) {
	keyring.MockInit()
	agentSvc, _, local := newLaunchTest(t)
	core := agentSvc.core // No SSH pool. Group edits must not try to disconnect.
	s := NewServerService(core)
	secret := "test-only-credential"
	host, err := core.Store.SaveServer(store.ServerInput{Name: "private-host", Host: "example.invalid", Username: "operator", Password: &secret, Tags: []string{"private-tag"}})
	if err != nil {
		t.Fatal(err)
	}
	var events []string
	core.SetEmitter(func(name string, data any) {
		if data != "" {
			t.Fatal("unexpected event data")
		}
		events = append(events, name)
	})
	before, err := s.HostGroups()
	if err != nil {
		t.Fatal(err)
	}
	edit := store.HostGroupChange{Revision: before.Revision, Action: "create", Name: "Engineering", ServerIDs: []string{host.ID, local}}
	got, err := s.UpdateHostGroups(edit)
	if err != nil || len(got.Groups) != 1 || got.Membership[local] != got.Groups[0].ID || got.Membership[host.ID] != got.Groups[0].ID {
		t.Fatal("cannot group both hosts", err)
	}
	if _, err = s.UpdateHostGroups(edit); !errors.Is(err, store.ErrHostGroupsChanged) {
		t.Fatal("stale edit accepted", err)
	}
	if !slices.Equal(events, []string{"host-groups:changed"}) {
		t.Fatal("unexpected events", events)
	}
	body, err := json.Marshal(got)
	if err != nil || !strings.Contains(string(body), `"membership"`) || strings.Contains(string(body), "private-") || strings.Contains(string(body), secret) || strings.Contains(string(body), host.Host) {
		t.Fatal("host data exposed", err)
	}
}
