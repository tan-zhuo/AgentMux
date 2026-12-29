package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"sync"
)

// prepareSnapshot operates on a private scratch file, never on the open
// database. During export rewrap protected cells under a new key. During
// verify and restore check every cell with the key inside the archive.
func prepareSnapshot(ctx context.Context, path string, key []byte, source *Cipher, restore bool) (BackupInfo, error) {
	var info BackupInfo
	c, err := NewCipher(key)
	if err != nil {
		return info, err
	}
	db, err := sql.Open("sqlite", databaseURI(path)+"?mode=rw&_pragma=trusted_schema(OFF)&_pragma=foreign_keys(ON)")
	if err != nil {
		return info, err
	}
	defer db.Close()
	db.SetMaxOpenConns(2)
	if err = checkSnapshot(ctx, db, source == nil); err != nil {
		return info, err
	}
	if source != nil {
		if err = rekeySnapshot(ctx, db, source, c); err != nil {
			return info, fmt.Errorf("re-key failed: %w", err)
		}
	}
	if !validProfileKey(db, c) {
		return info, errors.New("invalid recovery profile key")
	}
	if err = checkProtectedRows(ctx, db, c, nil, nil); err != nil {
		return info, fmt.Errorf("verify failed: %w", err)
	}
	if err = db.QueryRowContext(ctx, `SELECT (SELECT COUNT(*) FROM room_messages),
      (SELECT COUNT(*) FROM team_runs), (SELECT COUNT(*) FROM knowledge_files)`).Scan(&info.Messages, &info.Teams, &info.Files); err != nil {
		return info, err
	}
	if restore {
		// A restored profile is not consent to expose the service, resume
		// an autonomous patrol or reconnect old terminal tabs on a new host.
		// Keep running team records intact for NewCore's recovery logic.
		if _, err = db.ExecContext(ctx, `DELETE FROM settings WHERE k IN ('orch.enabled','orch.patrolMinutes','serve.enabled','connect.mode','connect.proxyPort');
			DELETE FROM terminal_tabs;`); err != nil {
			return info, err
		}
	}
	return info, db.Close()
}

func checkSnapshot(ctx context.Context, db *sql.DB, allowLegacy bool) error {
	var result string
	if err := db.QueryRowContext(ctx, "PRAGMA integrity_check(1)").Scan(&result); err != nil || result != "ok" {
		return errors.New("backup database failed SQLite integrity check")
	}
	var invalid bool
	if err := db.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_check)").Scan(&invalid); err != nil || invalid {
		return errors.New("backup database failed foreign key check")
	}
	// Validate before the first UPDATE or DELETE. The public recipient is
	// sufficient to encrypt a file, so do not execute foreign triggers or
	// silently turn a partial database into an apparently successful restore.
	expected, err := expectedLayout()
	if err != nil {
		return err
	}
	count := 0
	hasPlugins, hasProjectScope, hasHostGroups, hasRoomFiles := false, false, false, false
	hostGroupTable := func(name string) bool {
		return name == "host_groups" || name == "host_group_members" || name == "host_group_state"
	}
	err = visitLayout(ctx, db, func(item layoutItem) error {
		if !expected[item] {
			return errors.New("unsupported database object in backup")
		}
		if item.name == "room_plugins" {
			hasPlugins = true
		}
		if item.name == "room_file_chunks" {
			hasRoomFiles = true
		}
		if hostGroupTable(item.name) {
			hasHostGroups = true
		}
		if item.name == "team_runs" && item.member == "project_scope" {
			hasProjectScope = true
		}
		count++
		return nil
	})
	if err != nil {
		return err
	}
	if count == len(expected) {
		return nil
	}
	// Upgrade only a temporary verify/restore copy missing known additions.
	// Never repair other partial tables or silently omit data on new exports.
	if !allowLegacy {
		return errors.New("backup database schema is incomplete")
	}
	// Only archives predating the entire host grouping feature can add it.
	// Missing individual tables or columns indicate a damaged backup.
	if !hasPlugins || !hasHostGroups || !hasRoomFiles {
		for item := range expected {
			if item.kind == "table" && (!hasPlugins && item.name == "room_plugins" ||
				!hasHostGroups && hostGroupTable(item.name) || !hasRoomFiles && item.name == "room_file_chunks") {
				count++
			}
		}
	}
	if !hasProjectScope {
		count++
	}
	if count != len(expected) {
		return errors.New("backup database schema is incomplete")
	}
	if !hasPlugins {
		if _, err = db.ExecContext(ctx, roomPluginsSchema); err != nil {
			return err
		}
	}
	if !hasHostGroups {
		if _, err = db.ExecContext(ctx, hostGroupsSchema); err != nil {
			return err
		}
	}
	if !hasRoomFiles {
		if _, err = db.ExecContext(ctx, roomFileSchema); err != nil {
			return err
		}
	}
	if !hasProjectScope {
		_, err = db.ExecContext(ctx, addTeamProjectScope)
	}
	return err
}

// Compare column names independently of migration order and require the
// exact trigger definitions installed by this version. Only restored copies
// have a key-check table, validated separately against the recovered key.
type layoutItem struct{ kind, name, member string }

func visitLayout(ctx context.Context, db *sql.DB, visit func(layoutItem) error) error {
	rows, err := db.QueryContext(ctx, `SELECT t.type, t.name, c.name
		FROM pragma_table_list t JOIN pragma_table_xinfo(t.name,'main') c
		WHERE t.schema='main' AND t.name NOT GLOB 'sqlite_*'
		AND NOT (t.type='table' AND t.name='recovery_profile')
		UNION ALL SELECT type,name,sql FROM sqlite_schema WHERE type IN ('trigger','view')`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var item layoutItem
		if err := rows.Scan(&item.kind, &item.name, &item.member); err != nil {
			return err
		}
		if err := visit(item); err != nil {
			return err
		}
	}
	return rows.Err()
}

var expectedLayout = sync.OnceValues(func() (map[layoutItem]bool, error) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		return nil, err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err = db.Exec(schema); err != nil {
		return nil, err
	}
	migrate(db)
	expected := make(map[layoutItem]bool)
	err = visitLayout(context.Background(), db, func(item layoutItem) error {
		expected[item] = true
		return nil
	})
	return expected, err
})

// All writes go to a single transaction in this temporary snapshot. The
// separate read connection scans an unchanged version of each table.
func rekeySnapshot(ctx context.Context, db *sql.DB, source, next *Cipher) error {
	var mode string
	if err := db.QueryRowContext(ctx, "PRAGMA journal_mode=WAL").Scan(&mode); err != nil || mode != "wal" {
		return errors.New("cannot re-key backup database")
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = checkProtectedRows(ctx, db, source, tx, next); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS recovery_profile (id INTEGER PRIMARY KEY CHECK(id=1), key_check BLOB NOT NULL)`); err != nil {
		return err
	}
	seal, err := next.Seal(recoveryKeyCheck)
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, "INSERT OR REPLACE INTO recovery_profile VALUES (1,?)", seal); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	// Retire both connections before the final checkpoint. Reusing the
	// old reader here can leave it holding pre-rekey SQLite pages.
	db.SetMaxIdleConns(0)
	db.SetMaxIdleConns(1)
	db.SetMaxOpenConns(1)
	if err := db.QueryRowContext(ctx, "PRAGMA journal_mode=DELETE").Scan(&mode); err != nil || mode != "delete" {
		return errors.New("cannot finalize backup database")
	}
	return nil
}

func checkProtectedRows(ctx context.Context, db *sql.DB, source *Cipher, tx *sql.Tx, next *Cipher) error {
	for _, target := range protectedColumns {
		for _, col := range strings.Fields(target.columns) {
			if err := checkColumn(ctx, db, source, tx, next, target.table, col, target.secondKey); err != nil {
				return fmt.Errorf("backup check %s.%s: %w", target.table, col, err)
			}
		}
	}
	return nil
}

func checkColumn(ctx context.Context, db *sql.DB, source *Cipher, tx *sql.Tx, next *Cipher, table, col, secondKey string) error {
	keys, where := "rowid,0", "rowid=?"
	if secondKey != "" {
		keys, where = "file_id,"+secondKey, "file_id=? AND "+secondKey+"=?"
	}
	rows, err := db.QueryContext(ctx, "SELECT "+keys+","+col+" FROM "+table+" WHERE "+col+" IS NOT NULL")
	if err != nil {
		return err
	}
	defer rows.Close()
	var update *sql.Stmt
	if tx != nil {
		update, err = tx.PrepareContext(ctx, "UPDATE "+table+" SET "+col+"=? WHERE "+where)
		if err != nil {
			return err
		}
		defer update.Close()
	}
	for rows.Next() {
		var id any
		var number int
		var blob []byte
		if err := rows.Scan(&id, &number, &blob); err != nil {
			return err
		}
		plain, err := source.Open(blob)
		if err != nil {
			return errors.New("cannot decrypt stored data, check the original master key")
		}
		if update == nil {
			continue
		}
		sealed, err := next.Seal(plain)
		if err != nil {
			return err
		}
		args := []any{sealed, id}
		if secondKey != "" {
			args = append(args, number)
		}
		result, err := update.ExecContext(ctx, args...)
		if err != nil {
			return err
		}
		if n, err := result.RowsAffected(); err != nil || n != 1 {
			return fmt.Errorf("updated %v rows %v", n, err)
		}
	}
	return rows.Err()
}
