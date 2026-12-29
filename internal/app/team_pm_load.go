package app

// Build only anonymous numeric signals. Never marshal the operator-facing
// board, run IDs, dates, goals, account details or employee names to a PM.
func (row WorkboardRow) pmLoad(excludeRunID string) map[string]int {
	counts := map[string]int{}
	for _, item := range row.Items {
		if excludeRunID != "" && item.RunID == excludeRunID {
			row.countLoad(item, -1)
			continue
		}
		counts["stepsDoneHere"] += item.Done
		counts["stepsTotalHere"] += item.Total
		if item.State == "blocked" {
			counts["blockedHere"]++
		}
		switch item.Reason {
		case "acceptance":
			counts["reviewHere"]++
		case "failed":
			counts["failedHere"]++
		case "overdue":
			counts["overdueHere"]++
		case "schedule_failed":
			counts["scheduleIssuesHere"]++
		case "ci_failed", "ci_missing", "ci_pending":
			if item.State == "blocked" {
				counts["ciBlockedHere"]++
			} else {
				counts["ciPendingHere"]++
			}
		case "dependency":
			counts["dependencyWaitHere"]++
		case "upstream_failed":
			counts["upstreamBlockedHere"]++
		case "handoff":
			counts["handoffHere"]++
		case "changes":
			counts["changesRequestedHere"]++
		case "repair":
			counts["repairingHere"]++
		case "review":
			counts["reviewingHere"]++
		}
	}
	counts["active"] = row.Active
	counts["otherWaiting"] = row.Assigned
	counts["scheduled"] = row.Scheduled
	counts["waitingInRunningOrders"] = row.Waiting
	counts["forPM"] = row.ForPM
	counts["load"] = row.Load
	counts["acceptedHere"] = row.RoomDone
	return counts
}
