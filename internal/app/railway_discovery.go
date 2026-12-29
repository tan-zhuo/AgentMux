package app

import (
	"context"
	"errors"
	"strings"
	"time"

	"agentmux/internal/hosting"
	"agentmux/internal/store"
)

// RailwayTargets is an explicit read. Never accept the repository, a token or
// an API endpoint from the chooser, or cache a provider's project inventory.
func (s *CloudService) RailwayTargets(room string, revision int64, stage, accessID string) ([]hosting.RailwayTarget, error) {
	if !roomUUID(accessID) || stage != "test" && stage != "production" {
		return nil, errLaunchTarget
	}
	resolve := func() (hosting.Client, error) {
		b, err := NewOrchService(s.core).readBook(room, true)
		if err != nil {
			return hosting.Client{}, err
		}
		if b.version() != revision {
			return hosting.Client{}, store.ErrRoomPluginsChanged
		}
		if b.Repo == nil || b.Repo.Project != b.room.ProjectID || b.Repo.Provider != "github" {
			return hosting.Client{}, errors.New("请先关联本群的 GitHub 仓库")
		}
		token, err := s.railwayTokenForBook(b, accessID)
		if err != nil {
			return hosting.Client{}, err
		}
		return hosting.Client{Token: token, Target: hosting.Target{
			Provider: "railway", Forge: b.Repo.Provider, Repository: b.Repo.Repository, Stage: stage,
		}}, nil
	}
	c, err := resolve()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	var items []hosting.RailwayTarget
	if s.railwayDiscover != nil {
		items, err = s.railwayDiscover(ctx, c)
	} else {
		items, err = c.RailwayTargets(ctx)
	}
	if err != nil {
		if strings.Contains(err.Error(), c.Token) {
			return nil, errLaunchTarget
		}
		return nil, err
	}
	// Revocation, repo changes or rebinding the room during the read invalidate
	// even an otherwise valid result.
	if current, err := resolve(); err != nil || current.Target != c.Target || current.Token != c.Token {
		return nil, store.ErrRoomPluginsChanged
	}
	for _, item := range items {
		if strings.Contains(strings.Join([]string{item.Project, item.Service, item.Environment,
			item.ProjectName, item.ServiceName, item.EnvironmentName}, "\n"), c.Token) {
			return nil, errLaunchTarget
		}
	}
	if items == nil {
		items = []hosting.RailwayTarget{}
	}
	return items, nil
}
