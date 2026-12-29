package forge

import "context"

// Checks considers only reported results attached to this exact commit.
// Missing, incomplete, skipped or unknown results never establish success.
func (c Client) Checks(ctx context.Context, sha string) (string, error) {
	if !shaRE.MatchString(sha) {
		return "", errTarget
	}
	c = c.withClient()
	defer c.client.CloseIdleConnections()
	if c.Provider == "github" {
		return c.githubChecks(ctx, sha)
	}
	var commit struct {
		ID, Status string
		Pipeline   *struct{ SHA, Status string } `json:"last_pipeline"`
	}
	if err := c.send(ctx, c.root()+"/repository/commits/"+sha, nil, &commit); err != nil {
		return "", err
	}
	if commit.ID != sha {
		return "", errResponse
	}
	if commit.Pipeline == nil {
		return "missing", nil
	}
	if commit.Pipeline.SHA != sha {
		return "", errResponse
	}
	if failed(commit.Status) || failed(commit.Pipeline.Status) {
		return "failed", nil
	}
	if commit.Pipeline.Status == "success" && (commit.Status == "" || commit.Status == "success") {
		return "success", nil
	}
	return "pending", nil
}

func failed(state string) bool {
	switch state {
	case "failed", "failure", "error", "cancelled", "canceled", "timed_out", "action_required", "startup_failure", "stale":
		return true
	}
	return false
}

// GitHub exposes legacy commit statuses and check runs separately. Neither
// may override failures in the other. A truncated list cannot prove success.
func (c Client) githubChecks(ctx context.Context, sha string) (string, error) {
	root := c.root() + "/commits/" + sha
	var statuses struct {
		SHA, State string
		Total      *int `json:"total_count"`
		Statuses   []struct{ State string }
	}
	if err := c.send(ctx, root+"/status", nil, &statuses); err != nil {
		return "", err
	}
	if statuses.SHA != sha || statuses.Total == nil || *statuses.Total < len(statuses.Statuses) || statuses.Statuses == nil {
		return "", errResponse
	}
	if failed(statuses.State) {
		return "failed", nil
	}
	pending := *statuses.Total != len(statuses.Statuses) || *statuses.Total > 0 && statuses.State != "success"
	for _, s := range statuses.Statuses {
		if failed(s.State) {
			return "failed", nil
		}
		if s.State != "success" {
			pending = true
		}
	}
	var checks struct {
		Total *int `json:"total_count"`
		Runs  []struct {
			SHA                string `json:"head_sha"`
			Status, Conclusion string
		} `json:"check_runs"`
	}
	if err := c.send(ctx, root+"/check-runs", nil, &checks); err != nil {
		return "", err
	}
	if checks.Total == nil || *checks.Total < len(checks.Runs) || checks.Runs == nil {
		return "", errResponse
	}
	if *checks.Total == 0 && *statuses.Total == 0 {
		return "missing", nil
	}
	for _, run := range checks.Runs {
		if run.SHA != sha {
			return "", errResponse
		}
		if failed(run.Conclusion) {
			return "failed", nil
		}
		if run.Status != "completed" || run.Conclusion != "success" {
			pending = true
		}
	}
	if pending || *checks.Total != len(checks.Runs) {
		return "pending", nil
	}
	return "success", nil
}
