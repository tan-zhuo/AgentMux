import { syntaxRanges } from './chatSyntax'

self.onmessage = ({ data }: MessageEvent<{ code: string; language: string }>) => {
  self.postMessage(syntaxRanges(data.code, data.language))
}
