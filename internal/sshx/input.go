package sshx

import (
	"context"
	"errors"
	"strings"

	"golang.org/x/crypto/ssh"
)

// OutputTail retains the final 128 KiB of a command stream. A verbose CLI
// may write for minutes before printing its answer.
type OutputTail struct {
	buf        [128 << 10]byte
	next, size int
}

func (t *OutputTail) Write(p []byte) (int, error) {
	n := len(p)
	if n > len(t.buf) {
		p = p[n-len(t.buf):]
	}
	i := copy(t.buf[t.next:], p)
	copy(t.buf[:], p[i:])
	t.next = (t.next + len(p)) % len(t.buf)
	t.size = min(t.size+len(p), len(t.buf))
	return n, nil
}

func (t *OutputTail) String() string {
	if t.size < len(t.buf) {
		return string(t.buf[:t.size])
	}
	return string(t.buf[t.next:]) + string(t.buf[:t.next])
}

// ExecInput sends the prompt over stdin on a dedicated session. Acquiring
// a connection and opening a channel can both block. Let cancellation
// return promptly without disconnecting other sessions on this client.
func (p *Pool) ExecInput(ctx context.Context, serverID, cmd, input string) (ExecResult, error) {
	return runInput(ctx, p.Acquire, serverID, cmd, input, true)
}

// ExecConnected takes a passive reading. It never resolves credentials,
// redials a disconnected machine, or resets its idle timeout. A concurrent
// disconnect or reap may interrupt this sample, which is fine.
func (p *Pool) ExecConnected(ctx context.Context, serverID, cmd string) (ExecResult, error) {
	return runInput(ctx, p.passiveClient, serverID, cmd, "", false)
}

func (p *Pool) passiveClient(serverID string) (*Lease, error) {
	p.mu.Lock()
	sl := p.slots[serverID]
	p.mu.Unlock()
	if sl != nil && sl.mu.TryLock() {
		defer sl.mu.Unlock()
		if client := sl.client; client != nil && sl.sampling != client {
			// NewSession can hang before a cancellable SSH channel exists.
			// Reserve this client until the worker actually exits, so refreshes
			// cannot accumulate blocked workers on an unresponsive peer.
			sl.sampling = client
			return &Lease{Client: client, ServerID: serverID, release: func() {
				sl.mu.Lock()
				defer sl.mu.Unlock()
				if sl.sampling == client {
					sl.sampling = nil
				}
			}}, nil
		}
	}
	return nil, errors.New("no idle connection available for sampling")
}

func runInput(ctx context.Context, acquire func(string) (*Lease, error), serverID, cmd, input string, releaseOnCancel bool) (ExecResult, error) {
	if err := ctx.Err(); err != nil {
		return ExecResult{}, err
	}
	type outcome struct {
		res ExecResult
		err error
	}
	done := make(chan outcome, 1)
	go func() {
		res, err := execInput(ctx, acquire, serverID, cmd, input, releaseOnCancel)
		done <- outcome{res, err}
	}()
	select {
	case <-ctx.Done():
		return ExecResult{}, ctx.Err()
	case o := <-done:
		if ctx.Err() != nil {
			return o.res, ctx.Err()
		}
		return o.res, o.err
	}
}

func execInput(ctx context.Context, acquire func(string) (*Lease, error), serverID, cmd, input string, releaseOnCancel bool) (ExecResult, error) {
	l, err := acquire(serverID)
	if err != nil {
		return ExecResult{}, err
	}
	defer l.Release()
	if err := ctx.Err(); err != nil {
		return ExecResult{}, err
	}
	sess, err := l.Client.NewSession()
	if err != nil {
		return ExecResult{}, err
	}
	defer sess.Close()
	stop := context.AfterFunc(ctx, func() {
		// Some servers ignore signals. Also close the channel, and drop
		// our lease even if the peer never acknowledges the close.
		_ = sess.Signal(ssh.SIGTERM)
		_ = sess.Close()
		if releaseOnCancel {
			l.Release()
		}
	})
	defer stop()
	if err := ctx.Err(); err != nil {
		return ExecResult{}, err
	}
	var out, errBuf OutputTail
	sess.Stdout, sess.Stderr = &out, &errBuf
	sess.Stdin = strings.NewReader(input)
	err = sess.Run(cmd)
	res := ExecResult{Stdout: out.String(), Stderr: errBuf.String()}
	var exitErr *ssh.ExitError
	if errors.As(err, &exitErr) {
		res.Code = exitErr.ExitStatus()
		return res, nil
	}
	return res, err
}
