// Command agentmux hosts the agent control plane locally or on a server.
// Hosted sessions may outlive the core. Collaboration, scheduled backups and
// coordination need an active core but no connected client.
package main

import (
	"context"
	"crypto/tls"
	"embed"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"agentmux/internal/app"
	"agentmux/internal/kbparse"
	"agentmux/internal/natmux"
	"agentmux/internal/store"
	"agentmux/internal/webserve"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	if len(os.Args) > 1 && os.Args[1] == "--backup" {
		if err := backupCommand(context.Background(), os.Args[2:], os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "AgentMux backup:", err)
			os.Exit(1)
		}
		return
	}
	// Parse untrusted PDFs in a separate, time-limited process without
	// opening the database, window or local server.
	if len(os.Args) == 2 && os.Args[1] == "--kb-pdf-reader" {
		kbparse.PDFWorker()
		return
	}

	// The same executable is also the native session daemon: the broker that
	// keeps agents alive on hosts that have no tmux — native Windows. It is
	// spawned detached with this flag and must never start a window.
	if len(os.Args) > 1 && os.Args[1] == "--natmuxd" {
		natmux.DaemonMain()
		return
	}

	// Headless server mode: the same core and services, but served over HTTP
	// for browsers — tablets and phones — instead of bound to a native window.
	if len(os.Args) > 1 && os.Args[1] == "--serve" {
		serveMain(os.Args[2:])
		return
	}

	// The desktop build opens the native window here; the headless server
	// build, which links neither GTK nor a webview, serves instead.
	runApp()
}

// fatal records a startup failure somewhere a user can find it.
//
// Release builds are linked as GUI subsystem binaries so that launching the app
// does not open a console window. The cost is that anything written to stderr
// goes nowhere, which would turn a failure to start into the app simply not
// appearing. Writing the reason next to the database makes it diagnosable.
func fatal(context string, err error) {
	msg := fmt.Sprintf("%s\n\n%s: %v\n", time.Now().Format(time.RFC3339), context, err)
	if dir, derr := store.AppDir(); derr == nil {
		path := filepath.Join(dir, "startup-error.log")
		if f, ferr := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600); ferr == nil {
			_, _ = f.WriteString(msg)
			_ = f.Close()
			log.Printf("%s: %v (also written to %s)", context, err, path)
			os.Exit(1)
		}
	}
	log.Fatalf("%s: %v", context, err)
}

// serveMain runs AgentMux as a headless web server: the built frontend, an RPC
// endpoint and an event stream behind a bearer token. This is what a tablet —
// Android or iPad — connects to; the browser is just another window onto the
// same core. The dedicated core stays alive when clients disconnect. Exiting
// a desktop that hosts its own core also stops its scheduler.
//
// The window-bound services are deliberately absent: WindowService and
// DesktopService drive native webview windows that do not exist here, and
// UpdateService replaces the desktop binary.
func serveMain(args []string) {
	flags := flag.NewFlagSet("serve", flag.ExitOnError)
	addr := flags.String("addr", envOr("AGENTMUX_ADDR", ":8642"), "listen address, e.g. :8642 or 0.0.0.0:8642")
	tlsOn := flags.Bool("tls", os.Getenv("AGENTMUX_TLS") == "1",
		"serve HTTPS with a self-signed certificate (minted once, kept in the data directory)")
	tlsCert := flags.String("tls-cert", envOr("AGENTMUX_TLS_CERT", ""), "serve HTTPS with this certificate file (PEM)")
	tlsKey := flags.String("tls-key", envOr("AGENTMUX_TLS_KEY", ""), "private key for --tls-cert (PEM)")
	_ = flags.Parse(args)

	core, err := app.NewCore()
	if err != nil {
		fatal("AgentMux could not start", err)
	}
	agentSvc := app.NewAgentService(core)
	// The desktop service in serve mode offers the half that makes sense here:
	// probing a host and carrying a session to a viewer in the page. Opening
	// one in a viewer installed on this machine is the desktop app's business,
	// and would put a window on a screen nobody is sitting at.
	desktopSvc := app.NewDesktopService(core)
	services := []any{
		app.NewServerService(core),
		app.NewTreeService(core),
		app.NewTerminalService(core),
		app.NewTmuxService(core),
		app.NewToolkitService(core),
		app.NewFileService(core),
		app.NewMetricsService(core),
		app.NewLLMService(core),
		app.NewMemoryService(core),
		app.NewSkillService(core),
		app.NewOrchService(core),
		app.NewCloudService(core, false),
		app.NewConfigService(core),
		app.NewBackupService(core, true),
		app.NewUpdateCheckService(core),
		desktopSvc,
		agentSvc,
	}
	// The headless build can replace its own binary and adds the full update
	// service; the desktop binary running --serve cannot (its updater relaunches
	// a window), so there it adds nothing and updates stay check-only.
	services = append(services, serveUpdateExtras(core)...)
	registry := webserve.NewRegistry(services...)
	hub := webserve.NewHub()
	core.SetEmitter(hub.Emit)
	core.StartPoller(agentSvc, 5*time.Second)

	dataDir, err := store.AppDir()
	if err != nil {
		fatal("AgentMux could not find its data directory", err)
	}
	token, err := webserve.LoadOrCreateToken(dataDir)
	if err != nil {
		fatal("AgentMux could not establish a serve token", err)
	}
	dist, err := fs.Sub(assets, "frontend/dist")
	if err != nil {
		fatal("frontend assets missing from this build", err)
	}

	web := webserve.New(registry, hub, dist, token)
	web.Handle("GET "+app.WSPath, http.HandlerFunc(desktopSvc.ServeWS))
	server := &http.Server{Addr: *addr, Handler: web.Handler()}
	go func() {
		stop := make(chan os.Signal, 1)
		signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
		<-stop
		_ = server.Close()
	}()

	log.Printf("access token: %s", token)
	if *tlsOn || *tlsCert != "" {
		cert, fingerprint, cerr := webserve.LoadOrCreateCert(dataDir, *tlsCert, *tlsKey)
		if cerr != nil {
			fatal("AgentMux could not load its TLS certificate", cerr)
		}
		server.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12, Certificates: []tls.Certificate{cert}}
		log.Printf("AgentMux serving on %s (TLS)", *addr)
		// The fingerprint is the whole trust story for a self-signed
		// certificate: a device shows this value and a person checks it
		// against this line. It has to be as easy to find as the token.
		log.Printf("certificate SHA-256 fingerprint: %s", fingerprint)
		log.Printf("open https://<this-host>%s on your tablet and enter the token (or set AGENTMUX_TOKEN)", portOf(*addr))
		err = server.ListenAndServeTLS("", "")
	} else {
		log.Printf("AgentMux serving on %s", *addr)
		log.Printf("open http://<this-host>%s on your tablet and enter the token (or set AGENTMUX_TOKEN)", portOf(*addr))
		err = server.ListenAndServe()
	}
	core.Shutdown()
	if err != nil && err != http.ErrServerClosed {
		fatal("AgentMux server exited with an error", err)
	}
}

// envOr reads an environment variable with a fallback.
func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// portOf extracts the ":port" part of a listen address for display.
func portOf(addr string) string {
	if i := len(addr) - 1; i >= 0 {
		for j := i; j >= 0; j-- {
			if addr[j] == ':' {
				return addr[j:]
			}
		}
	}
	return addr
}
