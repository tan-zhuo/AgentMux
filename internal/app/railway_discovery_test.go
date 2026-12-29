package app

import (
	"context"
	"errors"
	"testing"

	"agentmux/internal/hosting"
	"agentmux/internal/store"
)

func TestRailwayDiscoveryBoundToSavedRepo(t *testing.T) {
	s, _, _ := newLaunch(t)
	const token = "railway-discovery-test-only"
	s.railwayCheck = func(_ context.Context, c hosting.Client) error {
		if c.Token != token || c.Target.Provider != "railway" {
			t.Fatal("wrong credential")
		}
		return nil
	}
	initial, err := s.RailwayAccess()
	if err != nil {
		t.Fatal(err)
	}
	grant, err := s.SetRailwayAccess(initial.Revision, RailwayAccessGrant{RoomID: "all"}, token)
	if err != nil {
		t.Fatal(err)
	}
	st, err := s.LaunchOptions("all")
	if err != nil || st.RailwayAccessID != grant.ID || grant.ID == "" {
		t.Fatal("missing Railway access", err)
	}
	checks := 0
	s.railwayDiscover = func(_ context.Context, c hosting.Client) ([]hosting.RailwayTarget, error) {
		checks++
		if c.Token != token || c.Target.Provider != "railway" || c.Target.Stage != "test" ||
			c.Target.Forge != "github" || c.Target.Repository != "owner/shop" {
			t.Fatal("discovery did not use stored repo")
		}
		return []hosting.RailwayTarget{{ProjectName: "Shop"}}, nil
	}
	for _, bad := range []struct{ stage, id string }{{"main", grant.ID}, {"test", ""}, {"test", "dddddddd-aaaa-4444-aaaa-dddddddddddd"}} {
		if _, err := s.RailwayTargets("all", st.Revision, bad.stage, bad.id); err == nil {
			t.Fatal("invalid query accepted")
		}
	}
	if _, err = s.RailwayTargets("all", st.Revision+1, "test", grant.ID); !errors.Is(err, store.ErrRoomPluginsChanged) || checks != 0 {
		t.Fatal("unexpected lookup for a stale or invalid request")
	}
	results, err := s.RailwayTargets("all", st.Revision, "test", grant.ID)
	if err != nil || checks != 1 || len(results) != 1 || results[0].ProjectName != "Shop" {
		t.Fatal("cannot discover project", err)
	}
	s.railwayDiscover = func(_ context.Context, c hosting.Client) ([]hosting.RailwayTarget, error) {
		if _, err := s.SetRailwayAccess(grant.Revision, RailwayAccessGrant{Revoke: true}, ""); err != nil {
			t.Fatal(err)
		}
		return []hosting.RailwayTarget{{ProjectName: "private"}}, nil
	}
	if items, err := s.RailwayTargets("all", st.Revision, "test", grant.ID); !errors.Is(err, store.ErrRoomPluginsChanged) || items != nil {
		t.Fatal("exposed a response after revocation")
	}
}
