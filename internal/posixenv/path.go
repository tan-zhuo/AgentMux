// Package posixenv shares the host-side search path and tmux check between
// SSH, local shells, the toolkit and terminal clients. It never edits profiles
// or the environment of the AgentMux process itself.
package posixenv

// PathPrelude puts the places agent CLIs actually install themselves onto PATH.
//
// An SSH exec channel runs a non-login, non-interactive shell, which reads
// neither ~/.profile nor the part of ~/.bashrc that most distributions guard
// behind an interactivity check. So the PATH we inherit is the bare system one,
// and a perfectly working `claude` in ~/.local/bin is invisible — the tool
// reports "not installed" for something the user runs by hand every day.
//
// Listing the locations explicitly is deliberate. Sourcing the user's profile
// would be more general but runs arbitrary code in a shell it was not written
// for, and one `exit` or a bash-ism in a POSIX sh would take the whole probe
// down with it.
// A GUI-launched AgentMux also cannot assume its /bin/sh -lc reads the
// interactive user's .zprofile. Apply this on the target host after shell
// startup, including on each reattachment, so installs are visible immediately.
const PathPrelude = `
# zsh (common on macOS SSH servers) otherwise aborts for empty nvm/fnm globs.
if [ -n "${ZSH_VERSION-}" ]; then setopt nonomatch; fi
for d in "$HOME/.local/bin" "$HOME/bin" "$HOME/.claude/local" "$HOME/.grok/bin" \
         "$HOME/.opencode/bin" \
         "$HOME/.npm-global/bin" "$HOME/.node_modules/bin" "$HOME/.yarn/bin" \
         "$HOME/.bun/bin" "$HOME/.deno/bin" "$HOME/.cargo/bin" "$HOME/go/bin" \
         "$HOME/.volta/bin" "$HOME/.pyenv/shims" "$HOME/.rye/shims" \
         "/opt/homebrew/bin" "/home/linuxbrew/.linuxbrew/bin" \
         "/usr/local/bin" "/snap/bin" \
         "$HOME/.nvm/versions/node"/*/bin \
         "$HOME/.local/share/fnm/node-versions"/*/installation/bin \
         "$HOME/.asdf/shims"; do
  # Only append one absolute directory at a time, even for unusual HOME values.
  case "$d" in *:*) continue ;; /*) ;; *) continue ;; esac
  [ -d "$d" ] || continue
  case ":${PATH-}:" in
    *:"$d":*) ;;
    *) PATH="${PATH:+$PATH:}$d" ;;
  esac
done
unset d
export PATH
`
