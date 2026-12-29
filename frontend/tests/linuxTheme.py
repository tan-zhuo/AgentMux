"""Smoke-test the actual GTK3/Wails UI under Xvfb with an isolated profile.

Run after the frontend production build. The Go overlay injects the click
driver only into the temporary binary, leaving the shipped app untouched.
"""
import json
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
DRIVER = """
(async () => {
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
  for (let i = 0; i < 100 && !document.querySelector('.mx-me'); i++) await delay(80)
  document.querySelector('.mx-me').click()
  await delay(600)
  const choices = Array.from(document.querySelectorAll('.am-themes button'))
  if (choices.length < 2) throw new Error('Theme picker did not open')
  const seen = new Set()
  for (let round = 0; round < 3; round++) {
    for (const choice of choices) {
      choice.click()
      await delay(round === 0 ? 360 : 65)
      if (choice.getAttribute('aria-pressed') !== 'true') throw new Error('Theme did not apply')
      seen.add(document.documentElement.dataset.theme)
    }
  }
  await delay(600)
  if (seen.size === choices.length) await fetch('/theme-test-complete-' + seen.size)
  document.querySelector('.dr-controls button').click()
})()
"""


def main():
    with tempfile.TemporaryDirectory(prefix="agentmux-theme-") as work:
        temp = Path(work)
        original = ROOT / "desktop.go"
        code = original.read_text()
        # Inject inside the main window, never the remote window.
        marker = 'Name:             "main",'
        if code.count(marker) != 1:
            raise RuntimeError("Cannot identify main window options")
        source = temp / "desktop.go"
        source.write_text(code.replace(marker, marker + "\nJS: " + json.dumps(DRIVER) + ","))
        overlay = temp / "overlay.json"
        overlay.write_text(json.dumps({"Replace": {str(original): str(source)}}))
        app = temp / "agentmux"
        subprocess.run(["go", "build", "-tags", "gtk3", "-overlay", overlay, "-o", app, "."],
                       cwd=ROOT, check=True)
        env = dict(os.environ, HOME=work, XDG_CONFIG_HOME=work, XDG_CACHE_HOME=work,
                   XDG_RUNTIME_DIR=work, XDG_DATA_HOME=work, AGENTMUX_DATA_DIR=str(temp / "data"),
                   WEBKIT_DISABLE_DMABUF_RENDERER="1", GDK_BACKEND="x11")
        result = subprocess.run(["timeout", "35s", "xvfb-run", "-a", "dbus-run-session", "--", app],
                                cwd=work, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                text=True)
        if result.returncode or "/theme-test-complete-" not in result.stdout:
            raise RuntimeError(f"Native test exited with {result.returncode}\n{result.stdout[:3500]}")
        print("PASS GTK3 desktop theme selection, rapid changes and normal exit")


if __name__ == "__main__":
    main()
