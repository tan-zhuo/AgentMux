package app

import (
	"strings"

	"agentmux/internal/store"
)

// Only public reports, questions and handoff messages may appear here.
// Never include prompts, private knowledge or diagnostics.
func latestRoomReply(run TeamRun) *store.RoomReply {
	if run.RoomID == "" {
		return nil
	}
	if d := run.Delivery; d != nil && len(d.Events) > 0 {
		e := d.Events[len(d.Events)-1]
		return &store.RoomReply{AgentID: e.AccountID, Name: e.Name, Text: e.Body, At: e.At}
	}
	var last *store.RoomReply
	if m := run.Intake; m != nil && m.Advice != "" && m.AdviceAtMS > 0 {
		last = &store.RoomReply{AgentID: m.PMID, Name: m.PMName, Text: m.Advice, At: m.AdviceAtMS}
	}
	consider := func(from int, at int64, text string) {
		if from < 1 || from > len(run.Tasks) || at <= 0 || text == "" || (last != nil && at < last.At) {
			return
		}
		author := run.Tasks[from-1]
		last = &store.RoomReply{AgentID: author.AgentID, Name: author.AgentName, Text: text, At: at}
	}
	for i, task := range run.Tasks {
		speech := func(dialogue []HandoffTurn, queries []WorkflowExchange) {
			for _, turn := range dialogue {
				consider(turn.From, turn.AtMS, turn.Text)
			}
			for _, q := range queries {
				consider(i+1, q.QuestionAtMS, q.Question)
				consider(q.Step, q.AnswerAtMS, q.Answer)
			}
		}
		for _, prior := range task.Previous {
			speech(prior.Dialogue, prior.Exchanges)
			consider(i+1, prior.EndedAtMS, prior.Result)
		}
		speech(task.Dialogue, task.Exchanges)
		consider(i+1, task.EndedAtMS, task.Result)
	}
	if last != nil {
		last.Text = previewLine(last.Text)
	}
	return last
}

func previewLine(s string) string {
	r := []rune(strings.Join(strings.Fields(s), " "))
	if len(r) > 100 {
		return string(r[:99]) + "…"
	}
	return string(r)
}

// RoomPreviews reads only the rooms present in the server-side directory.
func (o *OrchService) RoomPreviews() ([]store.RoomPreview, error) {
	d, err := o.readRoomDirectory()
	if err != nil {
		return nil, err
	}
	ids := []string{"all"}
	for _, g := range d.Groups {
		ids = append(ids, g.ID)
	}
	previews, err := o.core.Store.RoomPreviews(ids)
	if err != nil {
		return nil, err
	}
	for i := range previews {
		previews[i].Text = previewLine(previews[i].Text)
	}
	return previews, nil
}
