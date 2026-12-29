package backup

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
)

const (
	policyName = "backup-policy.json"
	ReadSize   = 512 << 10
)

var safeName = regexp.MustCompile(`^amx-[a-f0-9]{32}-[0-9]{13}-[a-f0-9]{16}\.age$`)
var safeID = regexp.MustCompile(`^[a-f0-9]{32}$`)

func (m *Manager) load() (policy, error) {
	path := filepath.Join(m.st.Dir, policyName)
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return policy{}, nil
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() > 128<<10 {
		return policy{}, ErrPolicy
	}
	b, err := os.ReadFile(path)
	var p policy
	if err != nil || json.Unmarshal(b, &p) != nil || p.Version != 1 || !safeID.MatchString(p.ID) || !p.valid() || len(p.Files) > 100 || p.Directory != m.directory {
		return policy{}, ErrPolicy
	}
	seen := map[string]bool{}
	for _, f := range p.Files {
		if !safeName.MatchString(f.Name) || !strings.HasPrefix(f.Name, "amx-"+p.ID+"-") || f.Bytes <= 0 || seen[f.Name] {
			return policy{}, ErrPolicy
		}
		seen[f.Name] = true
	}
	return p, nil
}

func syncDir(dir string) error {
	if runtime.GOOS == "windows" {
		return nil
	}
	f, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer f.Close()
	return f.Sync()
}

func (m *Manager) save(p policy) error {
	raw, err := json.Marshal(p)
	if err != nil {
		return ErrPolicy
	}
	tmp, err := os.CreateTemp(m.st.Dir, ".policy-*")
	if err != nil {
		return ErrPolicy
	}
	defer os.Remove(tmp.Name())
	if _, err = tmp.Write(raw); err == nil {
		err = tmp.Sync()
	}
	if closeErr := tmp.Close(); err != nil || closeErr != nil {
		return ErrPolicy
	}
	if os.Rename(tmp.Name(), filepath.Join(m.st.Dir, policyName)) != nil || syncDir(m.st.Dir) != nil {
		return ErrPolicy
	}
	return nil
}

func (m *Manager) root() (*os.Root, error) {
	fi, err := os.Lstat(m.directory)
	if err != nil || !fi.IsDir() {
		return nil, ErrUnavailable
	}
	r, err := os.OpenRoot(m.directory)
	if err != nil {
		return nil, ErrUnavailable
	}
	return r, nil
}

func marker(p policy) string { return ".agentmux-" + p.ID }

// An external path must already exist. A profile-specific marker prevents
// a disconnected mount from quietly redirecting future snapshots onto the
// server's own disk. It contains no credentials.
func (m *Manager) initializeDir(p policy) error {
	if !m.external {
		if err := os.MkdirAll(m.directory, 0700); err != nil {
			return ErrUnavailable
		}
	}
	r, err := m.root()
	if err != nil {
		return err
	}
	defer r.Close()
	if !m.external {
		return nil
	}
	f, err := r.OpenFile(marker(p), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return ErrUnavailable
	}
	if _, err = f.WriteString(p.ID); err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err != nil || closeErr != nil {
		return ErrUnavailable
	}
	return nil
}

func (m *Manager) destination(p policy) (*os.Root, error) {
	r, err := m.root()
	if err != nil {
		return nil, err
	}
	if m.external {
		fi, err := r.Lstat(marker(p))
		if err == nil && fi.Mode().IsRegular() && fi.Size() == int64(len(p.ID)) {
			if b, err := r.ReadFile(marker(p)); err == nil && string(b) == p.ID {
				return r, nil
			}
		}
		r.Close()
		return nil, ErrUnavailable
	}
	return r, nil
}

func (m *Manager) write(ctx context.Context, p policy) (File, error) {
	root, err := m.destination(p)
	if err != nil {
		return File{}, err
	}
	defer root.Close()
	now := m.now()
	name := fmt.Sprintf("amx-%s-%013d-%s.age", p.ID, now.UnixMilli(), randomHex(8))
	temp := "." + name + ".partial"
	f, err := root.OpenFile(temp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return File{}, ErrWrite
	}
	defer root.Remove(temp)
	defer f.Close()
	if err = m.st.WriteBackup(ctx, f, p.Recipient); err != nil {
		return File{}, ErrWrite
	}
	fi, err := f.Stat()
	if err != nil || fi.Size() == 0 || ctx.Err() != nil || f.Sync() != nil || f.Close() != nil {
		return File{}, ErrWrite
	}
	if _, err := root.Lstat(name); !errors.Is(err, os.ErrNotExist) {
		return File{}, ErrUnsafe
	}
	if root.Rename(temp, name) != nil || syncDir(m.directory) != nil {
		return File{}, ErrWrite
	}
	return File{Name: name, CreatedAt: now.Unix(), Bytes: fi.Size()}, nil
}

// An unlisted file (including another installation's snapshots) is never
// returned to a client or considered for deletion by retention.
func (m *Manager) prune(p policy, items []File) error {
	r, err := m.destination(p)
	if err != nil {
		return err
	}
	defer r.Close()
	for _, item := range items {
		fi, err := r.Lstat(item.Name)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil || !fi.Mode().IsRegular() || fi.Size() != item.Bytes {
			return ErrUnsafe
		}
		if r.Remove(item.Name) != nil {
			return ErrWrite
		}
	}
	return nil
}

func (m *Manager) Read(name string, offset int64) (string, error) {
	if !safeName.MatchString(name) || offset < 0 {
		return "", ErrInvalid
	}
	m.mu.Lock()
	p := m.state
	m.mu.Unlock()
	idx := slices.IndexFunc(p.Files, func(f File) bool { return f.Name == name })
	if idx < 0 {
		return "", ErrMissing
	}
	item := p.Files[idx]
	if offset >= item.Bytes {
		return "", ErrInvalid
	}
	root, err := m.destination(p)
	if err != nil {
		return "", err
	}
	defer root.Close()
	fi, err := root.Lstat(name)
	if err != nil {
		return "", ErrMissing
	}
	if !fi.Mode().IsRegular() || fi.Size() != item.Bytes {
		return "", ErrUnsafe
	}
	file, err := root.Open(name)
	if err != nil {
		return "", ErrMissing
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !os.SameFile(fi, opened) {
		return "", ErrUnsafe
	}
	const header = "age-encryption.org/v1\n"
	prefix := make([]byte, len(header))
	if _, err := io.ReadFull(file, prefix); err != nil || string(prefix) != header {
		return "", ErrUnsafe
	}
	data := make([]byte, min(int64(ReadSize), item.Bytes-offset))
	if _, err := file.ReadAt(data, offset); err != nil {
		return "", ErrMissing
	}
	return base64.StdEncoding.EncodeToString(data), nil
}
