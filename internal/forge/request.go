package forge

import (
	"context"
	"strconv"
	"strings"
)

func (c Client) Open(ctx context.Context, branch, base, title, body string) (Request, error) {
	title = strings.TrimSpace(title)
	if title == "" || len(title) > 1024 || len(body) > 64000 || !textFile(title) || strings.ContainsAny(title, "\n\r") || !textFile(body) {
		return Request{}, errTarget
	}
	data := map[string]string{"title": title}
	if c.Provider == "github" {
		data["head"], data["base"], data["body"] = branch, base, body
	} else {
		data["source_branch"], data["target_branch"], data["description"] = branch, base, body
	}
	result, err := c.request(ctx, 0, branch, base, data)
	if err == nil && !result.Open {
		return Request{}, errChanged
	}
	return result, err
}

// Check rejects a retargeted proposal or a branch from a fork. Callers must
// compare Head with the SHA under review, and require Open before advancing.
func (c Client) Check(ctx context.Context, number int, branch, base string) (Request, error) {
	if number < 1 {
		return Request{}, errTarget
	}
	return c.request(ctx, number, branch, base, nil)
}

func (c Client) request(ctx context.Context, number int, branch, base string, data any) (Request, error) {
	if !deliveryBranch(branch) || Validate(c.Provider, c.Repository, base) != nil {
		return Request{}, errTarget
	}
	c = c.withClient()
	defer c.client.CloseIdleConnections()
	suffix := ""
	if number != 0 {
		suffix = "/" + strconv.Itoa(number)
	}
	var result Request
	if c.Provider == "github" {
		var pr struct {
			Number     int
			State      string
			Merged     bool
			MergedAt   *string `json:"merged_at"`
			Head, Base struct {
				Ref, SHA string
				Repo     repository
			}
		}
		if err := c.send(ctx, c.root()+"/pulls"+suffix, data, &pr); err != nil {
			return Request{}, err
		}
		if pr.Head.Ref != branch || pr.Base.Ref != base || !strings.EqualFold(pr.Head.Repo.FullName, c.Repository) || !strings.EqualFold(pr.Base.Repo.FullName, c.Repository) {
			return Request{}, errChanged
		}
		if pr.State != "open" && pr.State != "closed" {
			return Request{}, errResponse
		}
		result = Request{Number: pr.Number, URL: "https://github.com/" + c.Repository + "/pull/" + strconv.Itoa(pr.Number), Head: pr.Head.SHA, Open: pr.State == "open" && !pr.Merged && pr.MergedAt == nil}
	} else {
		project, err := c.metadata(ctx)
		if err != nil {
			return Request{}, err
		}
		var mr struct {
			IID        int
			SHA, State string
			Project    int     `json:"project_id"`
			SourceID   int     `json:"source_project_id"`
			TargetID   int     `json:"target_project_id"`
			Source     string  `json:"source_branch"`
			Target     string  `json:"target_branch"`
			MergedAt   *string `json:"merged_at"`
			ClosedAt   *string `json:"closed_at"`
		}
		if err := c.send(ctx, c.root()+"/merge_requests"+suffix, data, &mr); err != nil {
			return Request{}, err
		}
		if mr.Source != branch || mr.Target != base || mr.Project != project.ID || mr.SourceID != project.ID || mr.TargetID != project.ID {
			return Request{}, errChanged
		}
		switch mr.State {
		case "opened", "merged", "closed", "locked":
		default:
			return Request{}, errResponse
		}
		result = Request{Number: mr.IID, URL: "https://gitlab.com/" + c.Repository + "/-/merge_requests/" + strconv.Itoa(mr.IID), Head: mr.SHA, Open: mr.State == "opened" && mr.MergedAt == nil && mr.ClosedAt == nil}
		// Newly created merge requests can lack a SHA during diff preparation.
		// Re-read the same object once, never repeat the POST.
		if result.Head == "" && number == 0 && result.Number > 0 && result.Open {
			return c.Check(ctx, result.Number, branch, base)
		}
	}
	if result.Number <= 0 || number != 0 && result.Number != number || !shaRE.MatchString(result.Head) {
		return Request{}, errResponse
	}
	return result, nil
}
