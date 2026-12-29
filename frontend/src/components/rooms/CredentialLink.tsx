import { Browser } from '@wailsio/runtime'
import { ExternalLink } from 'lucide-react'
import { isDesktop } from '../../lib/api'

const links = {
  github:'https://github.com/settings/tokens',
  gitlab:'https://gitlab.com/-/user_settings/personal_access_tokens',
  vercel:'https://vercel.com/account/tokens',
  railway:'https://railway.com/account/tokens',
  neon:'https://console.neon.tech/app/settings/api-keys',
  cloudflare:'https://dash.cloudflare.com/profile/api-tokens',
  openai:'https://platform.openai.com/api-keys',
  anthropic:'https://console.anthropic.com/settings/keys',
  deepseek:'https://platform.deepseek.com/api_keys',
  gemini:'https://aistudio.google.com/apikey',
}
export function CredentialLink({ provider, title }: { provider: keyof typeof links; title: string }) {
  const href = links[provider]
  return <a className="rw-link" href={href} target="_blank" rel="noopener noreferrer"
    onClick={e => { if (isDesktop) { e.preventDefault(); void Browser.OpenURL(href) } }}>{title}<ExternalLink size={13}/></a>
}
