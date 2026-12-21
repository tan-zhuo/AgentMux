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
	if err := ctx.Err(); err != nil {
		return ExecResult{}, err
	}
	type outcome struct {
		res ExecResult
		err error
	}
	done := make(chan outcome, 1)
	go func() {
		res, err := p.execInput(ctx, serverID, cmd, input)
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

func (p *Pool) execInput(ctx context.Context, serverID, cmd, input string) (ExecResult, error) {
	l, err := p.Acquire(serverID)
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
		l.Release()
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
