package sshx

import (
	"bytes"
	"context"
	"errors"
	"io"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

func TestOutputTail(t *testing.T) {
	var tail OutputTail
	var all string
	for _, chunk := range []string{"first", strings.Repeat("a", len(tail.buf)-3), "next", strings.Repeat("b", 2*len(tail.buf)), "last"} {
		all += chunk
		n, err := io.WriteString(&tail, chunk)
		if err != nil || n != len(chunk) || tail.String() != all[max(0, len(all)-len(tail.buf)):] {
			t.Fatalf("wrong output after %d bytes", len(all))
		}
	}
}

// Drive a real ssh.Session over an in-memory channel. The "wait" command
// keeps the session open until it is explicitly closed.
type inputChannel struct {
	io.Reader
	stdin     strings.Builder
	requests  chan *ssh.Request
	commands  chan string
	signals   chan string
	closeOnce sync.Once
	wait      bool
}

func (c *inputChannel) Write(b []byte) (int, error) { return c.stdin.Write(b) }
func (c *inputChannel) Stderr() io.ReadWriter       { return bytes.NewBufferString("stderr") }
func (c *inputChannel) Close() error {
	c.closeOnce.Do(func() { close(c.requests) })
	return nil
}
func (c *inputChannel) CloseWrite() error {
	if !c.wait {
		c.requests <- &ssh.Request{Type: "exit-status", Payload: ssh.Marshal(struct{ Code uint32 }{7})}
		return c.Close()
	}
	return nil
}
func (c *inputChannel) SendRequest(name string, _ bool, payload []byte) (bool, error) {
	var arg struct{ Value string }
	if err := ssh.Unmarshal(payload, &arg); err != nil {
		return false, err
	}
	switch name {
	case "exec":
		c.wait = arg.Value == "wait"
		c.commands <- arg.Value
	case "signal":
		c.signals <- arg.Value
	}
	return true, nil
}

type inputConn struct {
	ssh.Conn
	ch *inputChannel
}

func (c inputConn) SendRequest(string, bool, []byte) (bool, []byte, error) { return true, nil, nil }
func (c inputConn) OpenChannel(string, []byte) (ssh.Channel, <-chan *ssh.Request, error) {
	return c.ch, c.ch.requests, nil
}
func (c inputConn) Close() error { return c.ch.Close() }

type inputResolver struct{ Resolver }

func (inputResolver) Resolve(string) (Target, error) { return Target{}, nil }

func inputPool(t *testing.T) (*Pool, *inputChannel) {
	t.Helper()
	p := NewPool(inputResolver{}, 0, nil)
	ch := &inputChannel{Reader: strings.NewReader("stdout"), requests: make(chan *ssh.Request, 1),
		commands: make(chan string, 1), signals: make(chan string, 1)}
	p.slotFor("host").client = &ssh.Client{Conn: inputConn{ch: ch}}
	t.Cleanup(p.Stop)
	return p, ch
}

func TestExecInput(t *testing.T) {
	p, ch := inputPool(t)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	const prompt = "line one\n$(whoami) ' \""
	got, err := p.ExecInput(ctx, "host", "read", prompt)
	if err != nil || got != (ExecResult{Stdout: "stdout", Stderr: "stderr", Code: 7}) {
		t.Fatalf("got %+v, %v", got, err)
	}
	if <-ch.commands != "read" || ch.stdin.String() != prompt || p.ActiveRefs("host") != 0 {
		t.Fatal("wrong command, prompt or lease count")
	}
}

func TestExecInputCancellation(t *testing.T) {
	p, ch := inputPool(t)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	done := make(chan error, 1)
	go func() {
		_, err := p.ExecInput(ctx, "host", "wait", "")
		done <- err
	}()
	select {
	case <-ch.commands:
	case <-ctx.Done():
		t.Fatal("command did not start")
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("want cancellation, got %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("command did not stop on cancellation")
	}
	select {
	case sig := <-ch.signals:
		if sig != "TERM" {
			t.Fatalf("got signal %q", sig)
		}
	case <-time.After(time.Second):
		t.Fatal("no termination signal")
	}
	waitFor(t, "release cancelled channel", func() bool { return p.ActiveRefs("host") == 0 })
	if !p.IsConnected("host") {
		t.Fatal("cancellation disconnected the shared client")
	}
}

func TestFleetProbeCancellationLeavesHostAlone(t *testing.T) {
	p, ch := inputPool(t)
	sl := p.slotFor("host")
	sl.refs = 2
	sl.lastUsed = time.Unix(10, 0)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		_, err := p.ExecConnected(ctx, "host", "wait")
		done <- err
	}()
	select {
	case <-ch.commands:
	case <-time.After(2 * time.Second):
		t.Fatal("no sample")
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("cancellation: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("sample did not stop")
	}
	select {
	case <-ch.signals:
	case <-time.After(2 * time.Second):
		t.Fatal("sample was not terminated")
	}
	sl.mu.Lock()
	defer sl.mu.Unlock()
	if sl.client == nil || sl.refs != 2 || sl.lastUsed != time.Unix(10, 0) {
		t.Fatal("monitoring changed the underlying session or its leases")
	}
}

type stalledInputConn struct {
	inputConn
	started chan struct{}
	resume  chan struct{}
}

func (c stalledInputConn) OpenChannel(string, []byte) (ssh.Channel, <-chan *ssh.Request, error) {
	c.started <- struct{}{}
	<-c.resume
	return nil, nil, errors.New("channel unavailable")
}

func TestFleetStalledSessionIsNotMultiplied(t *testing.T) {
	p, ch := inputPool(t)
	conn := stalledInputConn{inputConn: inputConn{ch: ch}, started: make(chan struct{}, 2), resume: make(chan struct{})}
	defer close(conn.resume)
	slot := p.slotFor("host")
	slot.client = &ssh.Client{Conn: conn}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() { _, err := p.ExecConnected(ctx, "host", "wait"); done <- err }()
	select {
	case <-conn.started:
	case <-time.After(time.Second):
		t.Fatal("probe did not open a session")
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("caller did not unblock")
	}
	next, stop := context.WithTimeout(t.Context(), time.Second)
	defer stop()
	if _, err := p.ExecConnected(next, "host", "wait"); err == nil || next.Err() != nil || len(conn.started) != 0 {
		t.Fatalf("stalled open was repeated: %v", err)
	}
	// A replacement client has a distinct identity and can be probed.
	slot.mu.Lock()
	slot.client = &ssh.Client{Conn: inputConn{ch: ch}}
	slot.mu.Unlock()
	if row, err := p.ExecConnected(next, "host", "read"); err != nil || row.Code != 7 {
		t.Fatalf("replacement connection blocked: %+v, %v", row, err)
	}
}
