//go:build !linux && !darwin

package store

import "os"

// os.Rename rejects an existing destination directory.
func publishRestoredProfile(from, to string) error {
	return os.Rename(from, to)
}
