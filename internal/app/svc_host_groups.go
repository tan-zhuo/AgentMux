package app

import "agentmux/internal/store"

// HostGroups is shared by every client of this core, independent of its
// currently open SSH connections and terminal tabs.
func (s *ServerService) HostGroups() (store.HostGroupState, error) {
	return s.core.Store.HostGroups()
}

func (s *ServerService) UpdateHostGroups(in store.HostGroupChange) (store.HostGroupState, error) {
	next, err := s.core.Store.UpdateHostGroups(in)
	if err == nil {
		s.core.Emit("host-groups:changed", "")
	}
	return next, err
}
