import type { CapacitorConfig } from '@capacitor/cli'

// The bundled connection page starts the local Go service or joins a remote
// one. The service provides the phone UI and keeps SSH sessions alive.
const config: CapacitorConfig = {
  appId: 'com.agentmux.app',
  appName: 'AgentMux',
  webDir: 'www',
  server: {
    // The shell navigates to whatever address the user enters.
    allowNavigation: ['*'],
    // Plain http, so a LAN or VPN address works without a certificate.
    cleartext: true,
    // The connect page must fetch-probe http://127.0.0.1 (the embedded core)
    // and plain-http remote serves. Under the default https://localhost
    // origin those probes are mixed content and the WebView silently blocks
    // them — the core runs, the page never learns.
    androidScheme: 'http',
  },
  android: {
    backgroundColor: '#101319',
  },
}

export default config
