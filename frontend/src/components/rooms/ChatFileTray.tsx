import { FileCode2, FileText, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { codeFile } from '../../lib/chatFiles'
import { Tooltip } from '../Tooltip'
import { signature } from './chatFile'
import { useChatFileText } from './chatFileText'
import './chatFiles.css'

function FileIcon({ file }: { file: File }) {
  const [url, show] = useState('')
  useEffect(() => {
    const format = /\.(png|jpe?g|gif|webp)$/i.exec(file.name)?.[1]?.toLowerCase()
    if (!format) return
    const mime = 'image/' + (format === 'jpg' ? 'jpeg' : format)
    let disposed = false, src = ''
    void file.slice(0,12).arrayBuffer().then(head => {
      if (disposed || !signature(new Uint8Array(head), mime)) return
      src = URL.createObjectURL(file.slice(0, file.size, mime))
      show(src)
    }).catch(() => { /* The user can still remove an unreadable file. */ })
    return () => {
      disposed = true
      if (src) URL.revokeObjectURL(src)
    }
  }, [file])
  return url ? <img src={url} alt="" onError={() => show('')}/> : <FileText size={21}/>
}

export function ChatFileTray({files, disabled, sending, remove, convert}: {
  files: File[]
  disabled: boolean
  sending: boolean
  remove: (index: number) => void
  convert: (index: number) => void
}) {
  const label = useChatFileText()
  return <div className="rw-files">
    <div className="rw-file-list">
      {files.map((file, index) => <div className="rw-file-draft" key={[index, file.name, file.size, file.lastModified].join(':')}>
        <div className="rw-file-icon"><FileIcon file={file}/></div>
        <div className="rw-file-meta">
          <b dir="auto" title={file.name}>{file.name}</b>
          <small>{file.size < 1024 ? file.size + ' B' : file.size < 1048576 ?
            (file.size / 1024).toFixed(1) + ' KiB' : (file.size / 1048576).toFixed(1) + ' MiB'}</small>
        </div>
        {codeFile(file) && <Tooltip label={label('convert')}>
          <button className="rw-icon rw-file-convert" disabled={disabled} aria-label={label('convert') + ' ' + file.name}
            onClick={() => convert(index)}><FileCode2/></button>
        </Tooltip>}
        <button className="rw-icon rw-file-remove" disabled={disabled} aria-label={label('remove') + ' ' + file.name}
          onClick={() => remove(index)}><X/></button>
      </div>)}
    </div>
    <div className="rw-file-note" role="status">
      <span>{label(sending ? 'sending' : 'local')}</span><span>{files.length} / 6</span>
    </div>
  </div>
}
