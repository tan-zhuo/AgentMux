package store

// AuthType enumerates how AgentMux authenticates to a server.
type AuthType string

const (
	AuthAgent    AuthType = "agent"
	AuthKey      AuthType = "key"
	AuthPassword AuthType = "password"
)

// Folder is a nestable container in the global project tree.
type Folder struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	ParentID *string `json:"parentId"`
	Sort     int     `json:"sort"`
}

// Project groups workspaces that may live on different servers.
type Project struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Description string  `json:"description"`
	FolderID    *string `json:"folderId"`
	Sort        int     `json:"sort"`
	CreatedAt   int64   `json:"createdAt"`
}

// ServerKind is how AgentMux reaches a host.
type ServerKind string

const (
	// KindSSH is a machine reached over SSH — every host until local ones existed.
	KindSSH ServerKind = "ssh"
	// KindLocal is the computer AgentMux is running on, reached by starting
	// processes directly. It has no address, no credentials and no host key,
	// which is exactly why it is a different kind rather than a loopback SSH row.
	// On Windows this kind works inside WSL, where tmux lives.
	KindLocal ServerKind = "local"
	// KindLocalWin is the same computer on native Windows: PowerShell, Windows
	// paths, Windows toolchains. It exists because some work — MSVC builds, WPF,
	// running the .exe that was just built — cannot happen inside WSL, and its
	// sessions persist through AgentMux's own session daemon instead of tmux.
	KindLocalWin ServerKind = "localwin"
	// KindSSHWin is a remote Windows machine reached over SSH: same address,
	// port and credentials as any SSH host, but PowerShell instead of a POSIX
	// shell, and AgentMux's session daemon — deployed to the host on first use —
	// instead of tmux.
	KindSSHWin ServerKind = "sshwin"
	// KindDesktop is a machine reached for its screen and nothing else: an
	// address, a protocol and a port, with no shell behind it. It exists
	// because wanting to see a machine and wanting to work on it are different
	// wants, and the second one is the only one the other kinds can serve —
	// they all begin by opening an SSH connection.
	KindDesktop ServerKind = "desktop"
)

// DesktopOS is which system a desktop host runs, which is how somebody says
// what a machine speaks without having to know that Windows means RDP and the
// other two usually mean VNC.
type DesktopOS string

const (
	DesktopWindows DesktopOS = "windows"
	DesktopMacOS   DesktopOS = "macos"
	DesktopLinux   DesktopOS = "linux"
)

// DesktopProtocolFor is what a system's own remote desktop speaks: Windows
// serves RDP, and macOS and Linux are reached over VNC — Screen Sharing on one,
// whichever server the desktop ships on the other. Somebody adding a host says
// which system it is; the protocol follows from that rather than from them.
func DesktopProtocolFor(os DesktopOS) string {
	if os == DesktopWindows {
		return "rdp"
	}
	return "vnc"
}

// DesktopPortFor is where that protocol listens by default. It is a starting
// point, not a rule: the port stays editable, because a machine that moved it
// is exactly the machine somebody needs to type it for.
func DesktopPortFor(os DesktopOS) int {
	if os == DesktopWindows {
		return 3389
	}
	return 5900
}

// Server is a host AgentMux can work on: a machine reached over SSH, or the
// computer it is running on. Secrets never leave the backend — the frontend only
// learns whether one is set, via HasPassword / HasPassphrase.
type Server struct {
	ID string `json:"id"`
	// Kind decides the transport: SSH for anything with an address, local for
	// this computer.
	Kind          ServerKind `json:"kind"`
	Name          string     `json:"name"`
	Host          string     `json:"host"`
	Port          int        `json:"port"`
	Username      string     `json:"username"`
	AuthType      AuthType   `json:"authType"`
	KeyPath       string     `json:"keyPath"`
	HasPassword   bool       `json:"hasPassword"`
	HasPassphrase bool       `json:"hasPassphrase"`
	JumpServerID  *string    `json:"jumpServerId"`
	Tags          []string   `json:"tags"`
	Favorite      bool       `json:"favorite"`
	HostKey       string     `json:"hostKey"`
	CreatedAt     int64      `json:"createdAt"`
	LastOKAt      *int64     `json:"lastOkAt"`
	// TrustLevel decides how much the orchestrator may do here without asking.
	TrustLevel TrustLevel `json:"trustLevel"`
	// DesktopOS is set on desktop hosts only, and decides which protocol the
	// viewer speaks and which port it starts from.
	DesktopOS DesktopOS `json:"desktopOs"`
}

// TrustLevel is how far the orchestrator is trusted on one server.
//
// The distinction is per server rather than per tool because that is how people
// actually think about it: sending a message to an agent on a scratch box and
// sending one to an agent in production are different acts, even though they
// are the same tool.
type TrustLevel string

const (
	// TrustTrusted runs recoverable actions without asking. Destructive ones
	// still ask, everywhere.
	TrustTrusted TrustLevel = "trusted"
	// TrustNormal asks before changing anything. The default, including for
	// every server configured before this existed.
	TrustNormal TrustLevel = "normal"
	// TrustProduction asks before anything that is not a plain read.
	TrustProduction TrustLevel = "production"
)

// ServerInput is the frontend-facing write shape. The secret pointers use the
// tri-state convention: nil leaves the stored secret untouched, "" clears it,
// anything else replaces it.
type ServerInput struct {
	ID string `json:"id"`
	// Kind defaults to SSH when empty, so every caller written before local
	// hosts existed still means what it meant.
	Kind         ServerKind `json:"kind"`
	Name         string     `json:"name"`
	Host         string     `json:"host"`
	Port         int        `json:"port"`
	Username     string     `json:"username"`
	AuthType     AuthType   `json:"authType"`
	KeyPath      string     `json:"keyPath"`
	Password     *string    `json:"password"`
	Passphrase   *string    `json:"passphrase"`
	JumpServerID *string    `json:"jumpServerId"`
	Tags         []string   `json:"tags"`
	Favorite     bool       `json:"favorite"`
	TrustLevel   TrustLevel `json:"trustLevel"`
	DesktopOS    DesktopOS  `json:"desktopOs"`
}

// Workspace binds a project to an absolute path on one server.
type Workspace struct {
	ID                  string            `json:"id"`
	ProjectID           string            `json:"projectId"`
	ServerID            string            `json:"serverId"`
	Name                string            `json:"name"`
	RemotePath          string            `json:"remotePath"`
	DefaultTmuxSession  string            `json:"defaultTmuxSession"`
	DefaultAgentCommand string            `json:"defaultAgentCommand"`
	Env                 map[string]string `json:"env"`
	Sort                int               `json:"sort"`
}

// AgentStatus mirrors the states in the spec.
type AgentStatus string

const (
	StatusRunning  AgentStatus = "running"
	StatusIdle     AgentStatus = "idle"
	StatusError    AgentStatus = "error"
	StatusDetached AgentStatus = "detached"
	StatusUnknown  AgentStatus = "unknown"
)

// AgentActivity is what a running agent is doing right now, read off its pane.
// It refines StatusRunning: tmux only says a process occupies the pane, and the
// difference between "working", "waiting for the user to answer something" and
// "sitting at an empty prompt with no task" is exactly what a person scanning
// the tree needs.
type AgentActivity string

const (
	// ActivityWorking: output shows the agent is actively doing something.
	ActivityWorking AgentActivity = "working"
	// ActivityInput: the agent has asked a question and is blocked on a human.
	ActivityInput AgentActivity = "input"
	// ActivityQuiet: the agent process is alive but idle at its prompt.
	ActivityQuiet AgentActivity = "quiet"
	// ActivityNone: no agent process — the pane is a shell, or gone.
	ActivityNone AgentActivity = ""
)

// AgentAttention is a sticky "look at me" mark. Unlike Activity it survives
// until a person acknowledges it, because the whole point is to be noticed by
// someone who was not watching when the moment happened.
type AgentAttention string

const (
	// AttentionInput: the agent is waiting on a human decision.
	AttentionInput AgentAttention = "input"
	// AttentionDone: the agent finished working and has results to review.
	AttentionDone AgentAttention = "done"
	// AttentionNone: nothing pending.
	AttentionNone AgentAttention = ""
)

// Agent is a long-lived AI agent process pinned to a tmux session.
type Agent struct {
	EmployeeNo   int64          `json:"employeeNo"`
	Archived     bool           `json:"archived"`
	ID           string         `json:"id"`
	WorkspaceID  string         `json:"workspaceId"`
	Name         string         `json:"name"`
	Command      string         `json:"command"`
	TmuxSession  string         `json:"tmuxSession"`
	TmuxWindow   string         `json:"tmuxWindow"`
	TmuxPaneID   string         `json:"tmuxPaneId"`
	Status       AgentStatus    `json:"status"`
	Activity     AgentActivity  `json:"activity"`
	Attention    AgentAttention `json:"attention"`
	WaitingSince *int64         `json:"waitingSince"` // Unix seconds at the first poll of the current input prompt.
	LastSeen     *int64         `json:"lastSeen"`
	PID          *int           `json:"pid"`
	ProgressText string         `json:"progressText"`
	CreatedAt    int64          `json:"createdAt"`
}

// TerminalTab persists an open terminal so the layout survives a restart.
type TerminalTab struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	ServerID    string `json:"serverId"`
	WorkspaceID string `json:"workspaceId"`
	AgentID     string `json:"agentId"`
	TmuxSession string `json:"tmuxSession"`
	Kind        string `json:"kind"` // shell | tmux | agent | command
	Command     string `json:"command"`
	Sort        int    `json:"sort"`
}
