//go:build !windows

package kbparse

import "os/exec"

func hideWindow(*exec.Cmd) {}
