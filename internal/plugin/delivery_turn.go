package plugin

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
)

// Each session has exactly one user message and one root turn. Reject incomplete
// pages rather than accepting an early answer or missing a later interruption.
type deliveryPage[T any] struct {
	Data     []T
	HasMore  bool   `json:"has_more"`
	NextPage string `json:"next_page"`
}

func (p deliveryPage[T]) complete() bool {
	return p.Data != nil && !p.HasMore && p.NextPage == ""
}

type deliveryContent []struct{ Type, Text string }

func (c deliveryContent) text(kind string) string {
	var text strings.Builder
	for _, b := range c {
		if b.Type != kind {
			return ""
		}
		text.WriteString(b.Text)
	}
	return text.String()
}

// The OpenAI event endpoint acknowledges enqueueing, not completion. Poll
// canonical turns and require a completed root turn before reading its items.
func (h Hosted) openAITurn(ctx context.Context, s cloudSession, prompt string) (string, error) {
	event := map[string]any{
		"type": "agent.session.input.message",
		"input": []any{map[string]any{
			"role": "user", "type": "message",
			"content": []any{map[string]string{"type": "input_text", "text": prompt}},
		}},
	}
	if err := h.sendDeliveryEvent(ctx, s.ID, event, nil); err != nil {
		return "", err
	}
	type turn struct {
		ID, Object, Status string
		Session            string `json:"session_id"`
		Agent              string `json:"agent_id"`
		Subagent           string `json:"subagent_id"`
		Error              *json.RawMessage
	}
	var id string
	for {
		var page deliveryPage[turn]
		if err := h.deliveryRequest(ctx, "/"+s.ID+"/turns", nil, &page); err != nil {
			return "", err
		}
		if !page.complete() || len(page.Data) > 1 {
			return "", errDeliveryProtocol
		}
		if len(page.Data) == 1 {
			t := page.Data[0]
			if !hostedID.MatchString(t.ID) || (id != "" && t.ID != id) || t.Object != "agent.session.turn" ||
				t.Agent != s.Agent.ID || t.Session != s.ID || t.Subagent != "" {
				return "", errDeliveryProtocol
			}
			id = t.ID
			if t.Error != nil || t.Status == "failed" || t.Status == "cancelled" {
				return "", errors.New("OpenAI agent turn failed or was cancelled")
			}
			switch t.Status {
			case "completed":
				return h.openAIAnswer(ctx, s.ID, id, prompt)
			case "queued", "in_progress":
			case "waiting":
				return "", errors.New("OpenAI agent requested external input, no action was approved")
			default:
				return "", errDeliveryProtocol
			}
		}
		if err := waitDelivery(ctx); err != nil {
			return "", err
		}
	}
}

func (h Hosted) openAIAnswer(ctx context.Context, session, turn, prompt string) (string, error) {
	var items deliveryPage[struct {
		Type, Role, Phase, Status string
		Turn                      string `json:"turn_id"`
		Content                   deliveryContent
	}]
	if err := h.deliveryRequest(ctx, "/"+session+"/items", nil, &items); err != nil {
		return "", err
	}
	if !items.complete() {
		return "", errDeliveryProtocol
	}
	var user, final bool
	var answer string
	for _, item := range items.Data {
		if item.Type == "reasoning" {
			continue
		}
		if item.Type != "message" || item.Turn != turn || item.Status != "completed" {
			return "", errDeliveryAnswer
		}
		switch {
		case item.Role == "user" && !user && item.Content.text("input_text") == prompt:
			user = true
		case item.Role == "assistant" && item.Phase == "commentary":
		case item.Role == "assistant" && item.Phase == "final_answer" && !final:
			final = true
			answer = item.Content.text("output_text")
		default:
			return "", errDeliveryAnswer
		}
	}
	if !user || !final {
		return "", errDeliveryAnswer
	}
	return answer, nil
}

func (h Hosted) claudeTurn(ctx context.Context, s cloudSession, prompt string) (string, error) {
	event := map[string]any{
		"type": "user.message", "content": []any{map[string]string{"type": "text", "text": prompt}},
	}
	var ack struct{ Data []struct{ ID, Type string } }
	if err := h.sendDeliveryEvent(ctx, s.ID, event, &ack); err != nil {
		return "", err
	}
	var eventID string
	if ack.Data != nil {
		if len(ack.Data) != 1 || ack.Data[0].Type != "user.message" || ack.Data[0].ID == "" {
			return "", errDeliveryProtocol
		}
		eventID = ack.Data[0].ID
	}
	for {
		var events deliveryPage[claudeEvent]
		if err := h.deliveryRequest(ctx, "/"+s.ID+"/events", nil, &events); err != nil {
			return "", err
		}
		if !events.complete() {
			return "", errDeliveryProtocol
		}
		answer, done, err := claudeAnswer(events.Data, eventID, prompt)
		if err != nil || done {
			return answer, err
		}
		if err := waitDelivery(ctx); err != nil {
			return "", err
		}
	}
}

type claudeEvent struct {
	ID, Type string
	Content  deliveryContent
	Stop     struct{ Type string } `json:"stop_reason"`
}

// Claude events default to chronological order. Ignore an initial idle
// notification. Only natural end_turn after our message counts as success.
func claudeAnswer(events []claudeEvent, eventID, prompt string) (string, bool, error) {
	var user, done bool
	var answer string
	for _, e := range events {
		switch e.Type {
		case "user.message":
			if user || e.ID == "" || eventID != "" && eventID != e.ID || e.Content.text("text") != prompt {
				return "", false, errDeliveryProtocol
			}
			user = true
		case "agent.message":
			if !user || done {
				return "", false, errDeliveryProtocol
			}
			answer = e.Content.text("text")
		case "session.status_idle":
			if !user {
				continue
			}
			if done || e.Stop.Type != "end_turn" {
				return "", false, errors.New("Claude stopped without completing the turn, check refusals, permissions and budget")
			}
			done = true
		case "session.error", "session.status_terminated", "user.interrupt":
			return "", false, errors.New("Claude session failed or was interrupted")
		case "session.status_running", "session.status_rescheduled":
			if done {
				return "", false, errDeliveryProtocol
			}
		case "agent.thinking", "session.usage", "session.updated", "span.model_request_start", "span.model_request_end":
			// Never return thinking, snapshots, metrics or trace data.
		default:
			return "", false, errDeliveryProtocol
		}
	}
	if !done {
		return "", false, nil
	}
	return answer, true, nil
}
