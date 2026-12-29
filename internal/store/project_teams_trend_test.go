package store

import (
	"fmt"
	"slices"
	"testing"
	"time"
)

func projectTimedRun(t *testing.T, s *Store, room, id, status string, created, updated time.Time) {
	t.Helper()
	saveProjectRun(t, s, 1, room, id, status, false)
	if _, err := s.db.Exec("UPDATE room_messages SET created_at=? WHERE run_id=?", created.UnixMilli(), id); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec("UPDATE team_runs SET updated_at=? WHERE id=?", updated.UnixMilli(), id); err != nil {
		t.Fatal(err)
	}
}

func TestProjectTeamTrendCalendarAndStale(t *testing.T) {
	s, left, right := teamProjects(t)
	d := fmt.Sprintf(`{"groups":[{"id":"a","projectId":%q,"scopeStamp":"first"},{"id":"b","projectId":%q,"scopeStamp":"second"}]}`, left, right)
	if err := s.SaveRoomDirectory(0, d, nil); err != nil {
		t.Fatal(err)
	}
	const zone = "America/New_York"
	utc := func(day, hour int) time.Time {
		return time.Date(2026, time.March, day, hour, 0, 0, 0, time.UTC)
	}
	now := utc(10, 16)
	cutoff := now.Add(-24 * time.Hour)
	old := now.AddDate(0, 0, -32)
	projectTimedRun(t, s, "a", "oldDraft", "draft", old, old)
	projectTimedRun(t, s, "a", "outside", "cancelled", utc(4, 5).Add(-time.Millisecond), utc(4, 5))
	projectTimedRun(t, s, "a", "first", "accepted", utc(4, 5), utc(5, 0))
	projectTimedRun(t, s, "a", "before", "running", utc(8, 5).Add(-time.Millisecond), cutoff)
	projectTimedRun(t, s, "a", "midnight", "failed", utc(8, 5), cutoff.Add(-time.Millisecond))
	projectTimedRun(t, s, "a", "late", "accepted", utc(9, 4).Add(-time.Millisecond), now)
	projectTimedRun(t, s, "a", "next", "review", utc(9, 4), utc(9, 10))
	projectTimedRun(t, s, "b", "other", "todo", utc(8, 10), utc(9, 5))
	projectTimedRun(t, s, "b", "today", "running", now, now)
	saveProjectRun(t, s, 1, "a", "chat", "accepted", true)
	if _, err := s.db.Exec("UPDATE room_messages SET created_at=? WHERE run_id='chat'", now.UnixMilli()); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`INSERT INTO room_messages(room_id,body,run_id,created_at)
		SELECT room_id,body,run_id,? FROM room_messages WHERE run_id='first'`, now.UnixMilli()); err != nil {
		t.Fatal(err)
	}
	want := []ProjectTeamDay{
		{"2026-03-04", 1, 1}, {"2026-03-05", 0, 0}, {"2026-03-06", 0, 0},
		{"2026-03-07", 1, 0}, {"2026-03-08", 2, 1}, {"2026-03-09", 1, 0}, {"2026-03-10", 0, 0},
	}
	trend, err := s.projectTeamTrend(left, 7, zone, now)
	if err != nil || !slices.Equal(trend.Days, want) || trend.Stale != 3 {
		t.Fatal(trend, err)
	}
	want[4].Created++
	want[6].Created++
	all, err := s.projectTeamTrend("", 30, zone, now)
	if err != nil || len(all.Days) != 30 || !slices.Equal(all.Days[23:], want) || all.Stale != 4 || all.Days[22] != (ProjectTeamDay{"2026-03-03", 1, 0}) {
		t.Fatal(all, err)
	}
	for _, tc := range []struct {
		project, room, bucket, date string
		stale                       bool
		ids                         []string
	}{
		{"", "", "", "2026-03-08", false, []string{"late", "midnight", "other"}},
		{left, "a", "", "2026-03-08", true, []string{"midnight"}},
		{"", "", "accepted", "2026-03-08", false, []string{"late"}},
		{"", "", "accepted", "", true, nil},
		{left, "b", "", "", false, nil},
		{right, "", "pending", "2026-03-08", true, []string{"other"}},
		{"", "", "", "", true, []string{"midnight", "next", "other", "oldDraft"}},
		{"", "", "pending", "", true, []string{"other", "oldDraft"}},
		{left, "", "", "2026-03-04", false, []string{"first"}},
	} {
		rows, err := s.projectTeamDetails(tc.project, tc.room, tc.bucket, tc.date, tc.stale, zone, now)
		if err != nil || rows == nil || len(rows) != len(tc.ids) {
			t.Fatalf("%+v: %+v, %v", tc, rows, err)
		}
		for i, item := range rows {
			if item.ID != tc.ids[i] || item.Goal != "private "+item.ID || item.Chat || item.ProjectID == "" || item.ID == "first" && item.CreatedAt != utc(4, 5).UnixMilli() {
				t.Fatal(tc, item)
			}
		}
	}
	if _, err := s.db.Exec("UPDATE team_runs SET goal=randomblob(8),payload=randomblob(8)"); err != nil {
		t.Fatal(err)
	}
	if again, err := s.projectTeamTrend("", 30, zone, now); err != nil || !slices.Equal(again.Days, all.Days) || again.Stale != all.Stale {
		t.Fatal("trend opened encrypted content", again, err)
	}
}

func TestProjectTeamTrendRepeatingHourAndLimit(t *testing.T) {
	s, left, _ := teamProjects(t)
	if err := s.SaveRoomDirectory(0, fmt.Sprintf(`{"groups":[{"id":"a","projectId":%q}]}`, left), nil); err != nil {
		t.Fatal(err)
	}
	const zone = "America/New_York"
	now := time.Date(2026, time.November, 2, 5, 0, 0, 0, time.UTC)
	// Both 01:30 local instants, plus 23:59:59.999 in the 25th hour.
	for i, delta := range []time.Duration{-23*time.Hour - 30*time.Minute, -22*time.Hour - 30*time.Minute, -time.Millisecond} {
		projectTimedRun(t, s, "a", fmt.Sprint(i), "running", now.Add(delta), now.Add(delta))
	}
	for i := 3; i < 108; i++ {
		projectTimedRun(t, s, "a", fmt.Sprint(i), "running", now, now)
	}
	trend, err := s.projectTeamTrend("", 7, zone, now)
	if err != nil || trend.Days[5] != (ProjectTeamDay{"2026-11-01", 3, 0}) || trend.Days[6].Created != 105 {
		t.Fatal(trend, err)
	}
	rows, err := s.projectTeamDetails("", "", "", "2026-11-01", false, zone, now)
	if err != nil || len(rows) != 3 || rows[0].ID != "2" {
		t.Fatal("date applied after limit", len(rows), err)
	}
	rows, err = s.projectTeamDetails("", "", "", "2026-11-02", false, zone, now)
	if err != nil || len(rows) != 100 || rows[0].ID != "107" || rows[99].ID != "8" {
		t.Fatal("wrong limit or ordering", len(rows), err)
	}
}

func TestProjectTeamTrendValidation(t *testing.T) {
	s, _, _ := teamProjects(t)
	empty, err := s.ProjectTeamTrend("", 7, "Asia/Kathmandu")
	if err != nil || len(empty.Days) != 7 || empty.Stale != 0 || empty.Days[0].Date == "" {
		t.Fatal(empty, err)
	}
	for _, name := range []string{"Local", "../UTC", "Missing/Planet"} {
		if _, err := s.ProjectTeamTrend("", 7, name); err == nil {
			t.Fatal("invalid time zone", name)
		}
		if _, err := s.ProjectTeamDetails("", "", "", "", false, name); err == nil {
			t.Fatal("invalid detail zone", name)
		}
	}
	if _, err := s.ProjectTeamTrend("", 365, "UTC"); err == nil {
		t.Fatal("invalid window")
	}
	if _, err := s.ProjectTeamDetails("", "", "", "2026-02-29", false, "UTC"); err == nil {
		t.Fatal("invalid date")
	}
	if _, err := s.ProjectTeamDetails("", "", "draft", "", false, "UTC"); err == nil {
		t.Fatal("invalid bucket")
	}
}
