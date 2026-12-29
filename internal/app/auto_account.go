package app

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

// AutoSetup is the public scope of a service-wide, revocable account grant.
// The AI only sees capability flags. It never selects accounts or DNS zones.
type AutoSetup struct {
	ID       string `json:"id"`
	Provider string `json:"provider"`
	Owner    string `json:"owner"`
	Team     string `json:"team"`
	Org      string `json:"org"`
	Region   string `json:"region"`
	Zone     string `json:"zone"`
	Root     string `json:"root"`
	Preview  bool   `json:"preview"`
}
type autoAccount struct {
	Scope    AutoSetup
	Keys     SetupKeys
	revision int
}

var errAutoAccount = errors.New("长期授权已变更或不覆盖这次资源，请在自动立项中核对平台账号后继续")

func (a autoAccount) public() *AutoSetup {
	if a.Scope.ID == "" {
		return nil
	}
	return &a.Scope
}
func (o *OrchService) readAutoAccount() (autoAccount, error) {
	var a autoAccount
	rev, body, err := o.core.Store.RoomPlugins(store.SetupAccountID)
	if err != nil {
		return a, err
	}
	if body != "" && (json.Unmarshal([]byte(body), &a) != nil || a.Scope.ID != "" && !roomUUID(a.Scope.ID)) {
		return autoAccount{}, errAutoAccount
	}
	a.revision = rev
	return a, nil
}

// Probe a random unused name on the authorized platforms. This only reads
// account metadata. The final targets are checked again before the first write.
func (a autoAccount) probe() *setupGrant {
	c := a.Scope
	m := uuid.NewString()
	name := "am-check-" + m[:8]
	spec := SetupSpec{Provider: c.Provider, Repository: c.Owner + "/" + name, Team: c.Team, Org: c.Org, Region: c.Region, Zone: c.Zone, Preview: c.Preview}
	if c.Root != "" {
		spec.Domain = name + "." + c.Root
	}
	return &setupGrant{Marker: m, Keys: a.Keys, State: SetupState{Spec: spec}}
}

func (a autoAccount) reuse(c AutoSetup, k SetupKeys) SetupKeys {
	old := a.Scope
	if k.Git == "" && c.Owner == old.Owner && c.Provider == old.Provider {
		k.Git = a.Keys.Git
	}
	if k.Vercel == "" && c.Team != "" && c.Team == old.Team {
		k.Vercel = a.Keys.Vercel
	}
	if k.Neon == "" && c.Org != "" && c.Org == old.Org {
		k.Neon = a.Keys.Neon
	}
	if k.Cloudflare == "" && c.Root != "" && c.Root == old.Root && c.Zone == old.Zone {
		k.Cloudflare = a.Keys.Cloudflare
	}
	return k
}

func (s *CloudService) AutoAuthorize(room string, revision int64, previous string, c AutoSetup, keys SetupKeys, confirmation string) (LaunchState, error) {
	b, err := NewOrchService(s.core).readBook(room, true)
	if err != nil {
		return LaunchState{}, err
	}
	if b.version() != revision || b.account.Scope.ID != previous || confirmation != c.Owner || c.Owner == "" {
		return LaunchState{}, errAutoAccount
	}
	if c.Root != "" && (!launchDomain.MatchString(c.Root) || len(c.Root) > 204 || c.Root != strings.ToLower(c.Root)) {
		return LaunchState{}, errors.New("请填写可管理的域名后缀，不含协议或通配符")
	}
	c.ID = uuid.NewString()
	a := autoAccount{Scope: c, Keys: b.account.reuse(c, keys)}
	f := a.probe()
	if err = f.validateAccount(b); err != nil {
		return LaunchState{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 55*time.Second)
	defer cancel()
	if err = s.setupOp()(ctx, f, "check", false); err != nil {
		return LaunchState{}, setupError(f, err)
	}
	return s.setAutoAccount(room, revision, b.account.revision, a)
}

func (s *CloudService) AutoRevoke(room string, revision int64, id string) (LaunchState, error) {
	b, err := NewOrchService(s.core).readBook(room, true)
	if err != nil {
		return LaunchState{}, err
	}
	if id == "" || b.account.Scope.ID != id {
		return LaunchState{}, errAutoAccount
	}
	return s.setAutoAccount(room, revision, b.account.revision, autoAccount{})
}

func (s *CloudService) setAutoAccount(room string, revision int64, expected int, next autoAccount) (LaunchState, error) {
	b, release, err := s.edit(room, revision)
	if err != nil {
		return LaunchState{}, err
	}
	defer release()
	if b.account.revision != expected {
		return LaunchState{}, errAutoAccount
	}
	payload, err := json.Marshal(next)
	if err != nil {
		return LaunchState{}, err
	}
	if err = s.core.Store.SaveRoomPlugins(store.SetupAccountID, expected, b.directory, string(payload)); err != nil {
		return LaunchState{}, err
	}
	next.revision = expected + 1
	b.account = next
	s.core.Emit("rooms:changed", "")
	return s.setupOptions(b), nil
}

// Reuse is allowed only for a credential of the same service. Check all
// public strings against the complete book first, then validate key isolation.
func (f *setupGrant) validateAccount(b pluginBook) error {
	raw, _ := json.Marshal(f.State.Spec)
	if b.bossSensitive(string(raw)) || b.account.Keys.contains(f.State.Title+" "+f.State.Reason) {
		return errAutoAccount
	}
	a := b.account
	for i, k := range f.Keys.list() {
		if k == "" {
			continue
		}
		for j, old := range a.Keys.list() {
			if (i != j || i == 0 && a.Scope.Provider != f.State.Spec.Provider) && k == old {
				return errAutoAccount
			}
		}
	}
	return f.validate(f.sameServiceBook(b))
}

// Validate a copy, leaving the live book and any inherited grant intact.
// Only ignore credentials which are already authorized for this provider.
func (f *setupGrant) sameServiceBook(b pluginBook) pluginBook {
	b.account = autoAccount{}
	if b.parent != nil {
		p := f.sameServiceBook(*b.parent)
		b.parent = &p
	}
	if b.Factory != nil {
		old := *b.Factory
		if old.State.Spec.Provider == f.State.Spec.Provider && old.Keys.Git == f.Keys.Git {
			old.Keys.Git = ""
		}
		if old.Keys.Vercel == f.Keys.Vercel {
			old.Keys.Vercel = ""
		}
		if old.Keys.Neon == f.Keys.Neon {
			old.Keys.Neon = ""
		}
		if old.Keys.Cloudflare == f.Keys.Cloudflare {
			old.Keys.Cloudflare = ""
		}
		b.Factory = &old
	}
	if b.Repo != nil && b.Repo.Token == f.Keys.Git && b.Repo.Provider == f.State.Spec.Provider {
		copyRepo := *b.Repo
		copyRepo.Token = ""
		b.Repo = &copyRepo
	}
	if b.Launch != nil {
		x := *b.Launch
		x.Targets = append([]launchBinding(nil), x.Targets...)
		for i, e := range x.Targets {
			if e.View.Provider == "vercel" && e.Token == f.Keys.Vercel {
				x.Targets[i].Token = ""
			}
		}
		b.Launch = &x
	}
	return b
}

// Never persist shared account credentials in a pending project. Resolve
// the authorized subset afresh before each step, including after restart.
func (a autoAccount) resolve(spec SetupSpec) (SetupKeys, error) {
	c := a.Scope
	slug, ok := strings.CutPrefix(spec.Repository, c.Owner+"/")
	if !ok || !setupName.MatchString(slug) || strings.Contains(slug, "---") || c.ID == "" || spec.Provider != c.Provider {
		return SetupKeys{}, errAutoAccount
	}
	keys := SetupKeys{Git: a.Keys.Git}
	if spec.Team != "" {
		if spec.Team != c.Team || spec.Preview && !c.Preview {
			return SetupKeys{}, errAutoAccount
		}
		keys.Vercel = a.Keys.Vercel
	} else if spec.Org != "" || spec.Domain != "" || spec.Preview {
		return SetupKeys{}, errAutoAccount
	}
	if spec.Org != "" {
		if spec.Org != c.Org || spec.Region != c.Region {
			return SetupKeys{}, errAutoAccount
		}
		keys.Neon = a.Keys.Neon
	} else if spec.Region != "" {
		return SetupKeys{}, errAutoAccount
	}
	if spec.Domain != "" {
		if c.Root == "" || spec.Zone != c.Zone || spec.Domain != slug+"."+c.Root {
			return SetupKeys{}, errAutoAccount
		}
		keys.Cloudflare = a.Keys.Cloudflare
	} else if spec.Zone != "" {
		return SetupKeys{}, errAutoAccount
	}
	return keys, nil
}
