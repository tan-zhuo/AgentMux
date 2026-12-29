package app

import (
	"cmp"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"agentmux/internal/store"
)

// Global load is a set of counts. Delivery and review metrics refer only to
// the selected room. No other group's identity, dates or task text leave here.
type RoomCapacityRow struct {
	AgentID     string `json:"agentId"`
	Active      int    `json:"active"`
	Assigned    int    `json:"assigned"`
	Scheduled   int    `json:"scheduled"`
	ForPM       int    `json:"forPM"`
	RoomDone    int    `json:"roomDone"`
	RoomOpen    int    `json:"roomOpen"`
	RoomBlocked int    `json:"roomBlocked"`
	RoomReview  int    `json:"roomReview"`
}

// Read only the fields needed to classify current work. Raw reports, patches,
// CLI errors and earlier attempts are not copied to any projection.
type capacityRun struct {
	ID     string `json:"id"`
	RoomID string `json:"roomId"`
	Chat   bool   `json:"chat"`
	Intake *struct {
		PMID    string `json:"pmId"`
		DueAtMS int64  `json:"dueAtMs"`
		Problem string `json:"problem"`
	} `json:"intake"`
	Tasks    []capacityTask `json:"tasks"`
	Workflow *struct {
		Steps []struct {
			Gate bool `json:"gate"`
		} `json:"steps"`
	} `json:"workflow"`
	Delivery *struct {
		Round  int    `json:"round"`
		Phase  string `json:"phase"`
		CI     string `json:"ci"`
		Events []struct {
			Kind  string `json:"kind"`
			Round int    `json:"round"`
		} `json:"events"`
	} `json:"delivery"`
}

type capacityTask struct {
	AgentID    string `json:"agentId"`
	Status     string `json:"status"`
	ActiveStep int    `json:"activeStep"`
	Attempt    int    `json:"attempt"`
	DependsOn  []int  `json:"dependsOn"`
	Exchange   *struct {
		Step   int    `json:"step"`
		Answer string `json:"answer"`
	} `json:"exchange"`
}

func (o *OrchService) RoomCapacity(roomID string) ([]RoomCapacityRow, error) {
	rows, err := o.workboard(roomID, false)
	if err != nil {
		return nil, err
	}
	out := make([]RoomCapacityRow, len(rows))
	for i := range rows {
		out[i] = rows[i].RoomCapacityRow
	}
	return out, nil
}

func (o *OrchService) RoomWorkboard(roomID string) ([]WorkboardRow, error) {
	return o.workboard(roomID, true)
}

func (o *OrchService) workboard(roomID string, details bool) ([]WorkboardRow, error) {
	d, err := o.readRoomDirectory()
	if err != nil {
		return nil, err
	}
	g, ok := d.group(roomID)
	if !ok && roomID != "all" {
		return nil, errors.New("room no longer exists")
	}
	agents, err := o.core.Store.ListAgents()
	if err != nil {
		return nil, err
	}
	book, err := o.readBook(roomID, true)
	if err != nil {
		return nil, err
	}
	if book.directory != d.Revision {
		return nil, store.ErrRoomPluginsChanged
	}
	rows := []WorkboardRow{}
	index := map[string]int{}
	add := func(id, name, provider string) {
		if _, ok := index[id]; ok || id == "" {
			return
		}
		index[id] = len(rows)
		rows = append(rows, WorkboardRow{RoomCapacityRow: RoomCapacityRow{AgentID: id}, Name: name, Provider: provider, Items: []WorkboardItem{}})
	}
	for _, a := range agents {
		if p, err := d.member(roomID, a.ID); err == nil {
			add(a.ID, cmp.Or(p.Nickname, a.Name), "")
		}
	}
	// A linked account already uses its employee ID in a delivery snapshot.
	// Standalone cloud workers use their room-local account ID instead.
	for _, entry := range book.Cloud {
		a := entry.Account
		if entry.Project == g.ProjectID && a.AgentID == "" {
			add(a.ID, a.Name, a.Provider)
		}
	}
	if len(rows) == 0 {
		return rows, nil
	}
	now := time.Now().UnixMilli()
	err = o.core.Store.VisitRoomAssignments(roomID, func(info store.TeamInfo, payload string) error {
		local := info.RoomID == roomID
		var r capacityRun
		if local && details && info.Status != "accepted" {
			projection := struct {
				*capacityRun
				Goal string `json:"goal"`
			}{capacityRun: &r}
			if err := json.Unmarshal([]byte(payload), &projection); err != nil {
				return err
			}
			info.Goal = chatExcerpt(projection.Goal, 240)
		} else if err := json.Unmarshal([]byte(payload), &r); err != nil {
			return err
		}
		// A changed database index must never move an encrypted task across rooms.
		if r.ID != info.ID || r.RoomID != info.RoomID || r.Chat {
			return errors.New("invalid room assignment scope")
		}
		for id, owner := range r.owners(info.Status) {
			n, ok := index[id]
			if !ok {
				continue
			}
			row := &rows[n]
			if info.Status == "accepted" {
				if local {
					row.RoomDone++
				}
				continue
			}
			item := r.item(info, owner, now)
			if owner.forPM || pendingAssignment(info.Status) {
				if _, err := d.member(info.RoomID, id); err != nil {
					continue
				}
			}
			row.countLoad(item, 1)
			if !local {
				continue
			}
			if owner.total > 0 {
				row.RoomOpen++
				switch info.Status {
				case "failed":
					row.RoomBlocked++
				case "review":
					row.RoomReview++
				}
			}
			if item.State == "blocked" {
				row.Blocked++
			}
			if item.Reason == "overdue" {
				row.Overdue++
			}
			if details {
				row.Items = append(row.Items, item)
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return rows, nil
}

func pendingAssignment(status string) bool {
	return slices.Contains([]string{"todo", "scheduling", "scheduled", "queued"}, status)
}
