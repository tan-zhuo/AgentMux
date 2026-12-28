package app

import (
	"errors"
	"maps"
	"slices"
	"strings"
	"time"

	"agentmux/internal/memory"
	"agentmux/internal/orch"
)

// RoomKnowledge belongs to the encrypted, revisioned directory, independent
// of the optional embedding service. A department scope never inherits.
type RoomKnowledge struct {
	ID           string `json:"id"`
	Title        string `json:"title"`
	Body         string `json:"body"`
	DepartmentID string `json:"departmentId"`
	Enabled      bool   `json:"enabled"`
	ProjectID    string `json:"projectId,omitempty"`
	Version      int    `json:"version,omitempty"`
	EditedAt     int64  `json:"editedAt,omitempty"`
}

func validateRoomKnowledge(items []RoomKnowledge, departments map[string]string) ([]RoomKnowledge, error) {
	items = slices.Clone(items)
	ids := make(map[string]bool, len(items))
	count := map[string]int{}
	for i, doc := range items {
		if doc.ProjectID != "" || doc.Version != 0 || doc.EditedAt != 0 {
			return nil, errors.New("project documents must stay in their own project library")
		}
		if !roomUUID(doc.ID) || ids[doc.ID] {
			return nil, errors.New("knowledge documents need distinct UUIDs")
		}
		ids[doc.ID] = true
		if _, ok := departments[doc.DepartmentID]; doc.DepartmentID != "" && !ok {
			return nil, errors.New("unknown knowledge department, refresh before removing a department with documents")
		}
		count[doc.DepartmentID]++
		if count[doc.DepartmentID] > 8 {
			return nil, errors.New("the company and each department can each have up to 8 knowledge documents")
		}
		if err := doc.normalizeText(); err != nil {
			return nil, err
		}
		items[i] = doc
	}
	return items, nil
}

func (doc *RoomKnowledge) normalizeText() error {
	doc.Title, doc.Body = strings.TrimSpace(doc.Title), strings.TrimSpace(doc.Body)
	if doc.Title == "" || !roomText(doc.Title, 80, false) || doc.Body == "" || !roomText(doc.Body, 2000, true) {
		return errors.New("enter a knowledge title of 1–80 characters and text of 1–2000 characters")
	}
	return nil
}

// Keep project documents out of the original knowledge array. An older
// service or client would otherwise read a missing department as company-wide.
// History never enters an agent prompt or a team record.
type RoomProjectDocument struct {
	RoomKnowledge
	History []RoomKnowledge `json:"history,omitempty"`
}

const projectHistoryLimit = 5

func (o *OrchService) projectDocuments(d, previous RoomDirectory) ([]RoomProjectDocument, error) {
	prior := make(map[string]RoomProjectDocument, len(previous.ProjectKnowledge))
	for _, doc := range previous.ProjectKnowledge {
		prior[doc.ID] = doc
	}
	ids := map[string]bool{}
	for _, doc := range d.Knowledge {
		if _, wasProject := prior[doc.ID]; wasProject {
			return nil, errors.New("cannot move a project document to a different scope")
		}
		ids[doc.ID] = true
	}
	if len(d.ProjectKnowledge) == 0 {
		return []RoomProjectDocument{}, nil
	}
	projects, err := o.core.Store.ListProjects()
	if err != nil {
		return nil, err
	}
	exists := map[string]bool{}
	for _, p := range projects {
		exists[p.ID] = true
	}
	count := map[string]int{}
	out := make([]RoomProjectDocument, 0, len(d.ProjectKnowledge))
	for _, doc := range d.ProjectKnowledge {
		if !roomUUID(doc.ID) || ids[doc.ID] || doc.ProjectID == "" || doc.DepartmentID != "" {
			return nil, errors.New("each project document needs a distinct UUID and one project")
		}
		ids[doc.ID] = true
		old, known := prior[doc.ID]
		if known && old.ProjectID != doc.ProjectID {
			return nil, errors.New("cannot change a document's project")
		}
		if !exists[doc.ProjectID] {
			// A deleted project must never turn into a company-wide scope or
			// block edits to other teams. Reject writes to that deleted project.
			if known && old.RoomKnowledge == doc.RoomKnowledge {
				continue
			}
			return nil, errors.New("unknown knowledge project, refresh the project list")
		}
		count[doc.ProjectID]++
		if count[doc.ProjectID] > 8 {
			return nil, errors.New("each project can have up to 8 documents")
		}
		if err := doc.normalizeText(); err != nil {
			return nil, err
		}
		if doc.Version != old.Version || doc.EditedAt != old.EditedAt ||
			(doc.History != nil && !slices.Equal(doc.History, old.History)) {
			return nil, errors.New("document version changed, refresh before saving")
		}
		// History can be omitted by clients but it can never be replaced.
		doc.History = old.History
		if doc.RoomKnowledge != old.RoomKnowledge {
			if doc.Enabled {
				if err := doc.checkPrompt(); err != nil {
					return nil, err
				}
			}
			if known {
				doc.History = append([]RoomKnowledge{old.RoomKnowledge}, old.History...)
				doc.History = doc.History[:min(len(doc.History), projectHistoryLimit)]
			}
			doc.Version, doc.EditedAt = old.Version+1, time.Now().Unix()
		}
		out = append(out, doc)
	}
	return out, nil
}

// A legacy caller may edit unrelated roster fields, but cannot dispatch a
// worker with a project document that was not shown in the approval dialog.
func (d RoomDirectory) checkProjectVersions(m TeamMember) error {
	current := map[string]int{}
	for _, doc := range d.ProjectKnowledge {
		if doc.Enabled && doc.ProjectID != "" && doc.ProjectID == m.ProjectID {
			current[doc.ID] = doc.Version
		}
	}
	if !maps.Equal(current, m.ProjectDocs) {
		return errors.New("project documents changed or unconfirmed, refresh and check their versions")
	}
	return nil
}

// Check on activation and again before dispatch. This catches known patterns,
// not arbitrary instructions, so even checked documents remain untrusted data.
func (doc RoomKnowledge) checkPrompt() error {
	normalized := strings.Join(strings.Fields(doc.Title+" "+doc.Body), " ")
	if flagged, _ := orch.SuspectsInjection(normalized); flagged {
		return errors.New("possible prompt injection in knowledge, edit or disable the document before use")
	}
	return nil
}

type RoomResourceTitles struct {
	SkillTitles  []string `json:"skillTitles"`
	MemoryTitles []string `json:"memoryTitles"`
}

// Return only this agent's still-applicable personal references. A missing
// title is never replaced by an excerpt from a private memory.
func (o *OrchService) RoomResourceTitles(agentID string) (RoomResourceTitles, error) {
	if _, err := o.core.Store.GetAgent(agentID); err != nil {
		return RoomResourceTitles{}, err
	}
	dir, err := o.readRoomDirectory()
	if err != nil {
		return RoomResourceTitles{}, err
	}
	p, err := dir.member("all", agentID)
	if err != nil {
		return RoomResourceTitles{}, err
	}
	skills, memories, err := o.resolveRoomReferences(p, p)
	if err != nil {
		return RoomResourceTitles{}, err
	}
	out := RoomResourceTitles{SkillTitles: []string{}, MemoryTitles: []string{}}
	for _, skill := range skills {
		name, _ := memory.Redact(skill.Name)
		out.SkillTitles = append(out.SkillTitles, name)
	}
	for _, m := range memories {
		title, _ := memory.Redact(m.Title)
		out.MemoryTitles = append(out.MemoryTitles, title)
	}
	return out, nil
}
