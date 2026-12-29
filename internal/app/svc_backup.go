package app

import (
	"os"
	"runtime"

	"agentmux/internal/backup"
)

// BackupService exposes a narrow, profile-scoped surface. Neither a client
// path nor a restore key can be supplied over RPC. Restore runs offline.
type BackupService struct {
	jobs *backup.Manager
	mode string
}

func NewBackupService(core *Core, server bool) *BackupService {
	mode := "desktop"
	if server {
		mode = "server"
		if runtime.GOOS == "android" || os.Getenv("AGENTMUX_EMBEDDED") == "android" {
			mode = "android"
		}
	}
	return &BackupService{core.backups, mode}
}

func (b *BackupService) ServiceName() string { return "BackupService" }
func (b *BackupService) Status() backup.Status {
	s := b.jobs.Status()
	s.Mode = b.mode
	return s
}
func (b *BackupService) NewKey() (backup.Key, error) { return b.jobs.NewKey() }
func (b *BackupService) Configure(plan backup.Plan) (backup.Status, error) {
	s, err := b.jobs.Configure(plan)
	s.Mode = b.mode
	return s, err
}
func (b *BackupService) Run() (backup.Status, error) {
	s, err := b.jobs.Run()
	s.Mode = b.mode
	return s, err
}
func (b *BackupService) Read(name string, offset int64) (string, error) {
	return b.jobs.Read(name, offset)
}
