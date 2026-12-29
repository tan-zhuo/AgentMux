package store

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"

	_ "modernc.org/sqlite"
)

const schema = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS folders (
  id        TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
  sort      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS projects (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  folder_id   TEXT REFERENCES folders(id) ON DELETE SET NULL,
  sort        INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS servers (
  id                TEXT PRIMARY KEY,
  kind              TEXT NOT NULL DEFAULT 'ssh',
  name              TEXT NOT NULL,
  host              TEXT NOT NULL,
  port              INTEGER NOT NULL DEFAULT 22,
  username          TEXT NOT NULL,
  auth_type         TEXT NOT NULL DEFAULT 'agent',
  key_path          TEXT NOT NULL DEFAULT '',
  secret_password   BLOB,
  secret_passphrase BLOB,
  jump_server_id    TEXT REFERENCES servers(id) ON DELETE SET NULL,
  tags              TEXT NOT NULL DEFAULT '[]',
  favorite          INTEGER NOT NULL DEFAULT 0,
  host_key          TEXT NOT NULL DEFAULT '',
  created_at        INTEGER NOT NULL,
  last_ok_at        INTEGER,
  desktop_os        TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS workspaces (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  server_id             TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  name                  TEXT NOT NULL,
  remote_path           TEXT NOT NULL,
  default_tmux_session  TEXT NOT NULL DEFAULT '',
  default_agent_command TEXT NOT NULL DEFAULT '',
  env                   TEXT NOT NULL DEFAULT '{}',
  sort                  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_workspaces_project ON workspaces(project_id);
CREATE INDEX IF NOT EXISTS idx_workspaces_server  ON workspaces(server_id);

CREATE TABLE IF NOT EXISTS agents (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  command       TEXT NOT NULL,
  tmux_session  TEXT NOT NULL,
  tmux_window   TEXT NOT NULL DEFAULT '',
  tmux_pane_id  TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'unknown',
  activity      TEXT NOT NULL DEFAULT '',
  attention     TEXT NOT NULL DEFAULT '',
  waiting_since INTEGER,
  last_seen     INTEGER,
  pid           INTEGER,
  progress_text TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agents_workspace ON agents(workspace_id);

-- Every insertion path, including quick terminal launches and imports, gets
-- a stable number. Never assign a previous employee's number after deletion.
CREATE TABLE IF NOT EXISTS employee_ids (
  employee_no INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT NOT NULL UNIQUE REFERENCES agents(id) ON DELETE CASCADE,
  archived INTEGER NOT NULL DEFAULT 0
);
CREATE TRIGGER IF NOT EXISTS number_employee AFTER INSERT ON agents
BEGIN
  INSERT INTO employee_ids(agent_id) VALUES(NEW.id);
END;
INSERT INTO employee_ids(agent_id)
  SELECT id FROM agents WHERE NOT EXISTS(SELECT 1 FROM employee_ids WHERE agent_id=agents.id)
  ORDER BY created_at, id;

CREATE TABLE IF NOT EXISTS terminal_tabs (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  server_id    TEXT NOT NULL DEFAULT '',
  workspace_id TEXT NOT NULL DEFAULT '',
  agent_id     TEXT NOT NULL DEFAULT '',
  tmux_session TEXT NOT NULL DEFAULT '',
  kind         TEXT NOT NULL DEFAULT 'shell',
  command      TEXT NOT NULL DEFAULT '',
  sort         INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memories (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL,
  scope           TEXT NOT NULL DEFAULT 'global',
  project_id      TEXT REFERENCES projects(id) ON DELETE CASCADE,
  agent_id        TEXT REFERENCES agents(id)   ON DELETE SET NULL,
  server_id       TEXT REFERENCES servers(id)  ON DELETE SET NULL,
  title           TEXT NOT NULL DEFAULT '',
  body            TEXT NOT NULL,
  redacted        INTEGER NOT NULL DEFAULT 0,
  source          TEXT NOT NULL DEFAULT '',
  importance      REAL NOT NULL DEFAULT 0.5,
  -- float32 little-endian, L2-normalised. NULL until the embedder has run,
  -- which is what makes a memory written while Ollama is down still a memory.
  embedding       BLOB,
  embedding_model TEXT NOT NULL DEFAULT '',
  dim             INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  last_used_at    INTEGER,
  use_count       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_memories_scope    ON memories(scope, project_id);
CREATE INDEX IF NOT EXISTS idx_memories_kind     ON memories(kind);
CREATE INDEX IF NOT EXISTS idx_memories_vecspace ON memories(embedding_model, dim);

CREATE TABLE IF NOT EXISTS skills (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  trigger_text    TEXT NOT NULL DEFAULT '',
  scope           TEXT NOT NULL DEFAULT 'global',
  project_ids     TEXT NOT NULL DEFAULT '[]',
  agent_types     TEXT NOT NULL DEFAULT '[]',
  steps           TEXT NOT NULL DEFAULT '[]',
  constraints     TEXT NOT NULL DEFAULT '[]',
  examples        TEXT NOT NULL DEFAULT '{}',
  version         INTEGER NOT NULL DEFAULT 1,
  status          TEXT NOT NULL DEFAULT 'draft',
  created_by      TEXT NOT NULL DEFAULT 'user',
  origin_run_id   TEXT NOT NULL DEFAULT '',
  confidence      REAL,
  -- Only an active skill is ever embedded. A draft that could already be
  -- matched would be shaping plans before anyone approved it, which would make
  -- the review step decorative.
  embedding       BLOB,
  embedding_model TEXT NOT NULL DEFAULT '',
  dim             INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  usage_count     INTEGER NOT NULL DEFAULT 0,
  last_used_at    INTEGER,
  success_count   INTEGER NOT NULL DEFAULT 0,
  failure_count   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_skills_status ON skills(status);

CREATE TABLE IF NOT EXISTS skill_versions (
  id         TEXT PRIMARY KEY,
  skill_id   TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  version    INTEGER NOT NULL,
  snapshot   TEXT NOT NULL,
  note       TEXT NOT NULL DEFAULT '',
  changed_by TEXT NOT NULL DEFAULT 'user',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_skill_versions ON skill_versions(skill_id, version DESC);

CREATE TABLE IF NOT EXISTS orch_runs (
  id          TEXT PRIMARY KEY,
  goal        TEXT NOT NULL,
  trigger     TEXT NOT NULL DEFAULT 'human',
  project_id  TEXT REFERENCES projects(id) ON DELETE SET NULL,
  status      TEXT NOT NULL DEFAULT 'running',
  model       TEXT NOT NULL DEFAULT '',
  skill_ids   TEXT NOT NULL DEFAULT '[]',
  started_at  INTEGER NOT NULL,
  ended_at    INTEGER,
  summary     TEXT NOT NULL DEFAULT '',
  error       TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_orch_runs_started ON orch_runs(started_at DESC);

CREATE TABLE IF NOT EXISTS orch_steps (
  id             TEXT PRIMARY KEY,
  run_id         TEXT NOT NULL REFERENCES orch_runs(id) ON DELETE CASCADE,
  seq            INTEGER NOT NULL,
  phase          TEXT NOT NULL,
  tool           TEXT NOT NULL DEFAULT '',
  args           TEXT NOT NULL DEFAULT '{}',
  result         TEXT NOT NULL DEFAULT '',
  reasoning      TEXT NOT NULL DEFAULT '',
  skill_id       TEXT NOT NULL DEFAULT '',
  memory_ids     TEXT NOT NULL DEFAULT '[]',
  injection_flag INTEGER NOT NULL DEFAULT 0,
  risk           TEXT NOT NULL DEFAULT 'read',
  outcome        TEXT NOT NULL DEFAULT '',
  duration_ms    INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orch_steps_run ON orch_steps(run_id, seq);

CREATE TABLE IF NOT EXISTS approvals (
  id         TEXT PRIMARY KEY,
  run_id     TEXT NOT NULL REFERENCES orch_runs(id) ON DELETE CASCADE,
  tool       TEXT NOT NULL,
  args       TEXT NOT NULL DEFAULT '{}',
  risk       TEXT NOT NULL DEFAULT 'act',
  rationale  TEXT NOT NULL DEFAULT '',
  target     TEXT NOT NULL DEFAULT '',
  skill_id   TEXT NOT NULL DEFAULT '',
  injection_flag INTEGER NOT NULL DEFAULT 0,
  status     TEXT NOT NULL DEFAULT 'pending',
  decided_at INTEGER,
  note       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_approvals_pending ON approvals(status, created_at);

CREATE TABLE IF NOT EXISTS room_directory (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL,
  payload BLOB NOT NULL
);

` + roomPluginsSchema + hostGroupsSchema + `

CREATE TABLE IF NOT EXISTS room_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL,
  body BLOB NOT NULL,
  sticker BLOB,
  reactions BLOB,
  reaction_revision INTEGER NOT NULL DEFAULT 0,
  run_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_room_messages ON room_messages(room_id,id DESC);
CREATE INDEX IF NOT EXISTS idx_room_run ON room_messages(run_id,room_id) WHERE run_id<>'';

CREATE TABLE IF NOT EXISTS team_runs (
  is_chat INTEGER NOT NULL DEFAULT 0,
  project_scope TEXT NOT NULL DEFAULT '',
  room_reply BLOB,
  room_reply_at INTEGER,
  room_id TEXT NOT NULL DEFAULT '',
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  status TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  goal BLOB NOT NULL,
  payload BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_team_recent ON team_runs(updated_at DESC);

CREATE TABLE IF NOT EXISTS room_workflows (
  id INTEGER PRIMARY KEY CHECK(id=1),
  revision INTEGER NOT NULL,
  payload BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS quick_launches (
  request_id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL,
  dir TEXT NOT NULL,
  command TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  name TEXT NOT NULL,
  session TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  created INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT ''
);

` + roomStickerSchema + roomFileSchema + knowledgeSchema

// Store is the encrypted local database. Every method is safe for concurrent
// use; SQLite is opened in WAL mode with a single writer guarded by wmu.
type Store struct {
	db     *sql.DB
	cipher *Cipher
	wmu    sync.Mutex

	// KeyInFile mirrors Cipher.FellBackToFile for the UI.
	KeyInFile bool
	// Dir is the application data directory.
	Dir string
}

// AppDir returns (and creates) the application data directory.
//
// AGENTMUX_DATA_DIR overrides the default location, which gives you a separate
// profile: a scratch instance for demos or testing that cannot touch the
// servers, keys and layout of your real one.
func AppDir() (string, error) {
	if override := strings.TrimSpace(os.Getenv("AGENTMUX_DATA_DIR")); override != "" {
		if err := os.MkdirAll(override, 0o700); err != nil {
			return "", err
		}
		return override, nil
	}
	base, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(base, "AgentMux")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	return dir, nil
}

// databaseURI quotes literal filenames, including '?' and '#' in an imported
// profile path. A path must never supply SQLite connection options.
func databaseURI(path string) string {
	return "file:" + (&url.URL{Path: filepath.ToSlash(path)}).EscapedPath()
}

// Open initialises the database and the secret cipher.
func Open() (*Store, error) {
	dir, err := AppDir()
	if err != nil {
		return nil, err
	}

	dsn := databaseURI(filepath.Join(dir, "agentmux.db")) + "?_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	// modernc's driver serialises writes better with a bounded pool.
	db.SetMaxOpenConns(4)
	c, err := profileCipher(db, dir)
	if err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("master key: %w", err)
	}

	if _, err := db.Exec(schema); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("schema: %w", err)
	}
	migrate(db)

	return &Store{db: db, cipher: c, KeyInFile: c.FellBackToFile, Dir: dir}, nil
}

// migrate applies additive column changes for databases written by older
// builds. Each statement fails harmlessly when the column already exists.
func migrate(db *sql.DB) {
	for _, stmt := range []string{
		`ALTER TABLE room_messages ADD COLUMN sticker BLOB`,
		`ALTER TABLE room_messages ADD COLUMN reactions BLOB`,
		`ALTER TABLE room_messages ADD COLUMN reaction_revision INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE team_runs ADD COLUMN room_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE team_runs ADD COLUMN is_chat INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE team_runs ADD COLUMN room_reply BLOB`,
		`ALTER TABLE team_runs ADD COLUMN room_reply_at INTEGER`,
		addTeamProjectScope,
		`CREATE INDEX IF NOT EXISTS idx_team_project_scope ON team_runs(room_id,project_scope,status,id) WHERE is_chat=0 AND project_scope<>''`,
		`CREATE INDEX IF NOT EXISTS idx_team_listed ON team_runs(updated_at) WHERE is_chat=0 OR status<>'accepted'`,
		`CREATE INDEX IF NOT EXISTS idx_team_room_pending ON team_runs(room_id,updated_at) WHERE status IN ('running','failed','review','draft')`,
		`CREATE INDEX IF NOT EXISTS idx_team_intake ON team_runs(updated_at) WHERE status IN ('queued','scheduled','scheduling','todo')`,
		`CREATE INDEX IF NOT EXISTS idx_team_reply ON team_runs(room_id,room_reply_at DESC) WHERE room_reply_at IS NOT NULL`,
		`CREATE INDEX IF NOT EXISTS idx_team_room_progress ON team_runs(room_id,status,id) WHERE is_chat=0`,
		`ALTER TABLE agents ADD COLUMN tmux_pane_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE terminal_tabs ADD COLUMN command TEXT NOT NULL DEFAULT ''`,
		// How much the orchestrator is allowed to do on a server without
		// asking. Existing servers default to 'normal', which asks: a machine
		// configured before this column existed cannot have consented to
		// anything.
		`ALTER TABLE servers ADD COLUMN trust_level TEXT NOT NULL DEFAULT 'normal'`,
		// How the host is reached. Everything written before local hosts existed
		// was reached over SSH, which is what the default says.
		`ALTER TABLE servers ADD COLUMN kind TEXT NOT NULL DEFAULT 'ssh'`,
		`ALTER TABLE servers ADD COLUMN desktop_os TEXT NOT NULL DEFAULT ''`,
		// What a running agent is doing, and whether it is waiting on a human.
		// Both empty for existing rows: the next poll fills them in.
		`ALTER TABLE agents ADD COLUMN activity TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE agents ADD COLUMN attention TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE agents ADD COLUMN waiting_since INTEGER`,
	} {
		_, _ = db.Exec(stmt)
	}
}

// Close releases the database handle.
func (s *Store) Close() error { return s.db.Close() }

// --- settings ---------------------------------------------------------------

// GetSetting returns the stored value or def when absent.
func (s *Store) GetSetting(key, def string) string {
	var v string
	if err := s.db.QueryRow(`SELECT v FROM settings WHERE k = ?`, key).Scan(&v); err != nil {
		return def
	}
	return v
}

// SetSetting upserts a settings row.
func (s *Store) SetSetting(key, value string) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	_, err := s.db.Exec(`INSERT INTO settings(k, v) VALUES(?, ?)
		ON CONFLICT(k) DO UPDATE SET v = excluded.v`, key, value)
	return err
}

// --- helpers ----------------------------------------------------------------

func jsonEncode(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return "null"
	}
	return string(b)
}

func decodeStrings(raw string) []string {
	out := []string{}
	_ = json.Unmarshal([]byte(raw), &out)
	if out == nil {
		out = []string{}
	}
	return out
}

func decodeMap(raw string) map[string]string {
	out := map[string]string{}
	_ = json.Unmarshal([]byte(raw), &out)
	if out == nil {
		out = map[string]string{}
	}
	return out
}

func nullableString(p *string) any {
	if p == nil || *p == "" {
		return nil
	}
	return *p
}
