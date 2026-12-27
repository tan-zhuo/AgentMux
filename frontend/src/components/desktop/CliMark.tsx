import { CodeXml, Terminal } from 'lucide-react'

export function CliMark({ cli }: { cli: string }) {
  const name = cli.toLowerCase()
  const kind = name === 'claude code' ? 'claude' : name
  return (
    <span className="d-mark" data-cli={kind} title={cli} aria-hidden>
      {kind === 'claude' ? (
        <svg viewBox="0 0 24 24" fill="currentColor">
          {Array.from({ length: 12 }, (_, i) =>
            <path key={i} transform={`rotate(${i * 30} 12 12)`} d="M10.3 12 11 1 13.4 1.6 12.9 12Z" />)}
        </svg>
      ) : kind === 'gemini' ? (
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 0C13 7 17 11 24 12C17 13 13 17 12 24C11 17 7 13 0 12C7 11 11 7 12 0" />
        </svg>
      ) : kind === 'codex' ? <CodeXml /> : <Terminal />}
    </span>
  )
}
