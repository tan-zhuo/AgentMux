import { Terminal } from 'lucide-react'
import { cliName } from '../../lib/overview'
import { brandId } from '../../lib/brands'
import { BrandIcon } from '../BrandIcon'

export function CliMark({ cli }: { cli: string }) {
  const label = brandId(cli) ? cli : cliName(cli)
  const name = label.toLowerCase()
  return (
    <span className="d-mark" data-cli={name === 'claude code' ? 'claude' : name} title={label} aria-hidden>
      <BrandIcon brand={label} size={18} fallback={Terminal} />
    </span>
  )
}
