package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"os"
	"path/filepath"
	"strings"

	"agentmux/internal/backup"
	"agentmux/internal/profilelock"
	"agentmux/internal/store"
)

const backupUsage = `AgentMux database backup
  agentmux --backup init --key-file NEW_KEY [--interval-hours 24] [--keep 14]
  agentmux --backup now
  agentmux --backup verify --file ARCHIVE --key-file KEY
  agentmux --backup restore --file ARCHIVE --key-file KEY --dest NEW_DIR
  agentmux --backup bootstrap --file ARCHIVE --key-file KEY --dest NEW_DIR

init and now require exclusive access to the profile (AGENTMUX_DATA_DIR).
Use Settings for live backups. Select an existing mounted directory with
AGENTMUX_BACKUP_DIR before initial setup, then keep it set for the service.
init writes a new private recovery key outside the profile. Keep it offline.
verify and restore do not start a core. For these commands --key-file - reads
the private key from stdin. Restore only to a non-existent directory, then
start with AGENTMUX_DATA_DIR pointing at that directory. For an unattended
pre-start hook, bootstrap skips an existing database without opening the key
or archive and refuses an existing empty or incomplete destination.
`

// This runs before opening a core, constructing an HTTP listener or enabling
// any autonomous work. Verify and restore have no access to an active Store.
func backupCommand(ctx context.Context, args []string, out io.Writer) error {
	if len(args) == 0 || args[0] == "--help" || args[0] == "help" {
		_, err := io.WriteString(out, backupUsage)
		return err
	}
	action := args[0]
	flags := flag.NewFlagSet(action, flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	var keyPath, file, dest string
	var interval, keep int
	switch action {
	case "verify", "restore", "bootstrap":
		flags.StringVar(&file, "file", "", "encrypted archive")
		flags.StringVar(&keyPath, "key-file", "", "recovery key")
		if action != "verify" {
			flags.StringVar(&dest, "dest", "", "new profile directory")
		}
	case "init":
		flags.StringVar(&keyPath, "key-file", "", "path for new recovery key")
		flags.IntVar(&interval, "interval-hours", 24, "interval in hours")
		flags.IntVar(&keep, "keep", 14, "number of copies")
	case "now":
	default:
		return errors.New("unknown backup operation, see --backup --help")
	}
	if err := flags.Parse(args[1:]); err != nil || flags.NArg() != 0 {
		if errors.Is(err, flag.ErrHelp) {
			_, err = io.WriteString(out, backupUsage)
			return err
		}
		return errors.New("invalid backup arguments, see --backup --help")
	}
	if action == "verify" || action == "restore" || action == "bootstrap" {
		if file == "" || keyPath == "" || action != "verify" && dest == "" {
			return errors.New("missing backup file, key file or restore destination")
		}
		if action == "bootstrap" {
			fi, err := os.Lstat(filepath.Clean(dest))
			if err == nil {
				// A disconnected mount or a half-initialized profile must not
				// turn into an empty database when the service starts.
				if fi.IsDir() {
					db, err := os.Lstat(filepath.Join(dest, "agentmux.db"))
					if err == nil && db.Mode().IsRegular() && db.Size() >= 512 {
						_, err = io.WriteString(out, "{\"skipped\":true}\n")
						return err
					}
				}
				return errors.New("existing destination has no regular database, check the mount and data directory")
			}
			if !errors.Is(err, os.ErrNotExist) {
				return err
			}
		}
		key, err := readRecoveryKey(keyPath)
		if err != nil {
			return err
		}
		f, err := os.Open(file)
		if err != nil {
			return err
		}
		defer f.Close()
		var info store.BackupInfo
		if action != "verify" {
			info, err = store.RestoreBackup(ctx, f, key, dest)
		} else {
			info, err = store.VerifyBackup(ctx, f, key)
		}
		if err != nil {
			return err
		}
		return json.NewEncoder(out).Encode(info)
	}
	if action == "init" && (keyPath == "" || keyPath == "-" || !backup.ValidSchedule(interval, keep)) {
		return errors.New("specify a new key file, interval 1/6/12/24/168 hours and retention 1–100")
	}
	dir, err := store.AppDir()
	if err != nil {
		return err
	}
	owner, err := profilelock.Acquire(dir)
	if err != nil {
		return err
	}
	defer owner.Close()
	if _, err = os.Stat(filepath.Join(dir, "agentmux.db")); err != nil {
		return errors.New("no existing AgentMux database in this profile, check AGENTMUX_DATA_DIR")
	}
	st, err := store.Open()
	if err != nil {
		return err
	}
	defer st.Close()
	m := backup.New(st, nil)
	defer m.Close()
	if action == "init" {
		if err := outsideProfile(keyPath, dir, m.Status().Directory); err != nil {
			return err
		}
		key, err := m.NewKey()
		if err != nil {
			return err
		}
		if err = writeRecoveryKey(keyPath, key.Identity); err != nil {
			return err
		}
		if _, err = m.Configure(backup.Plan{Recipient: key.Recipient, Enabled: true, IntervalHours: interval, Keep: keep}); err != nil {
			return err
		}
	} else if _, err = m.Run(); err != nil {
		return err
	}
	status := m.Wait()
	if status.Error != "" {
		return errors.New(status.Error)
	}
	if len(status.Files) == 0 {
		return backup.ErrMissing
	}
	return json.NewEncoder(out).Encode(status.Files[0])
}

// A private key should never be placed on the same share as the ciphertext.
func outsideProfile(path string, dirs ...string) error {
	target, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	parent, err := filepath.EvalSymlinks(filepath.Dir(target))
	if err != nil {
		return err
	}
	for _, dir := range dirs {
		root, err := filepath.Abs(dir)
		if err != nil {
			return err
		}
		if real, err := filepath.EvalSymlinks(root); err == nil {
			root = real
		}
		if rel, err := filepath.Rel(root, parent); err == nil && filepath.IsLocal(rel) {
			return errors.New("store the recovery key separately from the data and backup directories")
		}
	}
	return nil
}

func writeRecoveryKey(path, key string) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	if _, err = f.WriteString(key + "\n"); err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	return err
}

func readRecoveryKey(path string) (string, error) {
	f := os.Stdin
	if path != "-" {
		var err error
		f, err = os.Open(path)
		if err != nil {
			return "", err
		}
		defer f.Close()
	}
	raw, err := io.ReadAll(io.LimitReader(f, 4097))
	if err != nil || len(raw) > 4096 {
		return "", errors.New("unreadable recovery key")
	}
	key := strings.TrimSpace(string(raw))
	if _, err := store.RecoveryRecipient(key); err != nil {
		return "", err
	}
	return key, nil
}
