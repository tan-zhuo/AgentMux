package store

import (
	"errors"
	"regexp"
	"strings"
	"time"
	_ "time/tzdata" // IANA fallback for desktop and minimal server installations.
)

type ProjectTeamDay struct {
	Date     string `json:"date"`
	Created  int    `json:"created"`
	Accepted int    `json:"accepted"`
}

type ProjectTeamTrend struct {
	Days  []ProjectTeamDay `json:"days"`
	Stale int              `json:"stale"`
}

type ProjectTeamDetail struct {
	TeamInfo
	CreatedAt int64 `json:"createdAt"`
}

// SaveTeamForRoom inserts the first message and the run in one transaction.
// Later replies or state changes must never move or multiply a creation.
const projectTimedTeamsFrom = projectTeamsJoin + `
	JOIN room_messages m ON m.id=(
		SELECT x.id FROM room_messages x
		WHERE x.run_id<>'' AND x.run_id=t.id AND x.room_id=t.room_id
		ORDER BY x.id LIMIT 1
	)
	WHERE 1=1`

// Across all history (including failed, draft and scheduled work), stale
// means strictly more than 24 elapsed hours since the last run update.
// This is independent of calendar day, DST and any selected chart window.
const staleProjectTeam = " AND t.status NOT IN ('accepted','cancelled') AND t.updated_at<?"

var projectZoneName = regexp.MustCompile(`^[A-Za-z0-9_+-]+(/[A-Za-z0-9_+-]+)*$`)

func projectTeamZone(name string) (*time.Location, error) {
	if name == "" {
		return time.UTC, nil
	}
	if len(name) <= 80 && name != "Local" && projectZoneName.MatchString(name) {
		if loc, err := time.LoadLocation(name); err == nil {
			return loc, nil
		}
	}
	return nil, errors.New("invalid project time zone")
}

// first is a calendar label expressed at midnight UTC. Cover an extra UTC
// day on either side and use each instant's actual IANA offset in SQLite.
// A local day may span 23/25 hours or even skip midnight at a transition.
func projectLocalDate(first time.Time, days int, zone *time.Location) (string, []any) {
	var offsets strings.Builder
	var args []any
	cursor, end := first.AddDate(0, 0, -1), first.AddDate(0, 0, days+1)
	for cursor.Before(end) {
		local := cursor.In(zone)
		_, offset := local.Zone()
		_, next := local.ZoneBounds()
		if next.IsZero() || !next.After(cursor) || next.After(end) {
			next = end
		}
		offsets.WriteString(" WHEN m.created_at>=? AND m.created_at<? THEN ?")
		args = append(args, cursor.UnixMilli(), next.UnixMilli(), offset)
		cursor = next
	}
	return "date(m.created_at/1000 + CASE" + offsets.String() + " END,'unixepoch')", args
}

// ProjectTeamTrend includes today through now and the preceding 6 or 29
// local calendar dates. Accepted counts the runs created on that date whose
// current status is accepted, regardless of when acceptance happened.
func (s *Store) ProjectTeamTrend(projectID string, days int, timezone string) (ProjectTeamTrend, error) {
	return s.projectTeamTrend(projectID, days, timezone, time.Now())
}

func (s *Store) projectTeamTrend(projectID string, days int, timezone string, now time.Time) (ProjectTeamTrend, error) {
	var out ProjectTeamTrend
	if days != 7 && days != 30 {
		return out, errors.New("project trend requires 7 or 30 days")
	}
	loc, err := projectTeamZone(timezone)
	if err != nil {
		return out, err
	}
	y, m, d := now.In(loc).Date()
	first := time.Date(y, m, d+1-days, 0, 0, 0, 0, time.UTC)
	out.Days = make([]ProjectTeamDay, days)
	positions := make(map[string]int, days)
	for i := range out.Days {
		label := first.AddDate(0, 0, i).Format(time.DateOnly)
		out.Days[i].Date = label
		positions[label] = i
	}

	tx, err := s.db.Begin()
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	visible, err := s.visibleProjectTeams(tx, projectID, "")
	if err != nil || len(visible) == 0 {
		return out, err
	}
	bindings := jsonEncode(visible)
	if err := tx.QueryRow("SELECT COUNT(*)"+projectTeamsFrom+staleProjectTeam,
		bindings, now.Add(-24*time.Hour).UnixMilli()).Scan(&out.Stale); err != nil {
		return out, err
	}
	expr, args := projectLocalDate(first, days, loc)
	args = append(args, bindings, first.AddDate(0, 0, -1).UnixMilli(), now.UnixMilli())
	rows, err := tx.Query("SELECT "+expr+` AS local_day,COUNT(*),COUNT(*) FILTER (WHERE t.status='accepted')`+
		projectTimedTeamsFrom+" AND m.created_at BETWEEN ? AND ? GROUP BY local_day", args...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var day ProjectTeamDay
		if err := rows.Scan(&day.Date, &day.Created, &day.Accepted); err != nil {
			return out, err
		}
		if i, ok := positions[day.Date]; ok {
			out.Days[i] = day
		}
	}
	return out, rows.Err()
}

// ProjectTeamDetails intersects all filters before limiting to the 100
// most recently updated matches. An empty date includes all creation dates.
func (s *Store) ProjectTeamDetails(projectID, roomID, bucket, date string, stale bool, timezone string) ([]ProjectTeamDetail, error) {
	return s.projectTeamDetails(projectID, roomID, bucket, date, stale, timezone, time.Now())
}

func (s *Store) projectTeamDetails(projectID, roomID, bucket, date string, stale bool, timezone string, now time.Time) ([]ProjectTeamDetail, error) {
	filter, params, err := projectTeamBucket(bucket)
	if err != nil {
		return nil, err
	}
	loc, err := projectTeamZone(timezone)
	if err != nil {
		return nil, err
	}
	if date != "" {
		day, err := time.Parse(time.DateOnly, date)
		if err != nil {
			return nil, errors.New("invalid project task date")
		}
		expr, args := projectLocalDate(day, 1, loc)
		filter += " AND " + expr + "=? AND m.created_at<=?"
		params = append(params, args...)
		params = append(params, date, now.UnixMilli())
	}
	if stale {
		filter += staleProjectTeam
		params = append(params, now.Add(-24*time.Hour).UnixMilli())
	}
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	out := []ProjectTeamDetail{}
	visible, err := s.visibleProjectTeams(tx, projectID, roomID)
	if err != nil || len(visible) == 0 {
		return out, err
	}
	args := append([]any{jsonEncode(visible)}, params...)
	rows, err := tx.Query(`SELECT t.id,t.revision,t.status,t.updated_at,t.goal,t.room_id,p.id,m.created_at`+
		projectTimedTeamsFrom+filter+" ORDER BY t.updated_at DESC,t.rowid DESC LIMIT 100", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var item ProjectTeamDetail
		var goal []byte
		if err := rows.Scan(&item.ID, &item.Revision, &item.Status, &item.UpdatedAt, &goal, &item.RoomID, &item.ProjectID, &item.CreatedAt); err != nil {
			return nil, err
		}
		if item.Goal, err = s.cipher.Open(goal); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}
