// Package profilelock prevents two schedulers from recovering or starting work
// against the same profile. The OS releases the lock even after a crash.
package profilelock

import (
	"fmt"
	"os"
	"path/filepath"
)

// Acquire must precede store.Open, including its key creation and migrations.
// Keep the file in place: unlinking it would allow locking a different inode.
func Acquire(dir string) (*os.File, error) {
	path := filepath.Join(dir, "core.lock")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err = lock(f); err != nil {
		f.Close()
		return nil, fmt.Errorf("cannot lock %s (another AgentMux core may be running; connect to it or use a separate AGENTMUX_DATA_DIR): %w", path, err)
	}
	return f, nil
}
