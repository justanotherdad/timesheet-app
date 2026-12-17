'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Download } from 'lucide-react'
import { attachmentPreviewKind, type AttachmentPreviewKind } from '@/lib/attachment-preview'

type RemoteProps = {
  mode: 'remote'
  metaUrl: string
  inlineSrc: string
  downloadHref: string
}

type LocalProps = {
  mode: 'local'
  fileName: string
  fileType: string
  blobUrl: string
}

type PreviewState = {
  fileName: string
  kind: AttachmentPreviewKind
  officeSrc?: string
  error?: string
}

function downloadLink(href: string, fileName: string) {
  return (
    <a
      href={href}
      download={fileName}
      className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm font-medium shrink-0"
    >
      <Download className="h-4 w-4" />
      Download
    </a>
  )
}

function PreviewFrame({ title, src }: { title: string; src: string }) {
  return <iframe title={title} src={src} className="w-full h-full border-0 bg-white" />
}

export default function AttachmentViewer(props: RemoteProps | LocalProps) {
  const [remote, setRemote] = useState<PreviewState | null>(props.mode === 'remote' ? null : {
    fileName: props.fileName,
    kind: attachmentPreviewKind(props.fileName, props.fileType),
  })

  const metaUrl = props.mode === 'remote' ? props.metaUrl : ''

  useEffect(() => {
    if (!metaUrl) return
    let cancelled = false
    fetch(metaUrl, { cache: 'no-store', credentials: 'include' })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) {
          const fallback =
            res.status === 401
              ? 'You need to sign in to view this attachment.'
              : res.status === 403
                ? 'You do not have access to this attachment.'
                : res.status === 404
                  ? 'Attachment not found.'
                  : 'Could not open this attachment.'
          throw new Error((body as { error?: string }).error || fallback)
        }
        return body as { fileName?: string; kind?: AttachmentPreviewKind; officeSrc?: string }
      })
      .then((body) => {
        if (cancelled) return
        setRemote({
          fileName: body.fileName || 'Attachment',
          kind: body.kind || 'other',
          officeSrc: body.officeSrc,
        })
      })
      .catch((err: Error) => {
        if (cancelled) return
        setRemote({ fileName: 'Attachment', kind: 'other', error: err.message || 'Could not open this attachment.' })
      })
    return () => {
      cancelled = true
    }
  }, [metaUrl])

  const fileName = props.mode === 'local' ? props.fileName : remote?.fileName || 'Attachment'
  const kind = props.mode === 'local' ? attachmentPreviewKind(props.fileName, props.fileType) : remote?.kind
  const error = props.mode === 'remote' ? remote?.error : undefined

  useEffect(() => {
    document.title = fileName
  }, [fileName])

  const localBlobOk = props.mode === 'local' && props.blobUrl.startsWith('blob:')
  const download =
    props.mode === 'remote' && remote && !error
      ? downloadLink(props.downloadHref, fileName)
      : props.mode === 'local' && localBlobOk
        ? downloadLink(props.blobUrl, fileName)
        : null

  let preview: ReactNode
  if (props.mode === 'remote' && !remote) {
    preview = <p className="p-6 text-sm text-gray-500 dark:text-gray-400">Opening attachment…</p>
  } else if (error) {
    preview = <p className="p-6 text-sm text-red-700 dark:text-red-300">{error}</p>
  } else if (props.mode === 'local' && !localBlobOk) {
    preview = (
      <p className="p-6 text-sm text-gray-600 dark:text-gray-300">
        This preview link is missing the file. Close this window and open the attachment again.
      </p>
    )
  } else if (kind === 'pdf' || kind === 'image') {
    const src = props.mode === 'local' ? props.blobUrl : props.inlineSrc
    preview =
      kind === 'pdf' ? (
        <PreviewFrame title={fileName} src={src} />
      ) : (
        <div className="h-full overflow-auto flex items-center justify-center p-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={fileName} className="max-w-full max-h-full object-contain" />
        </div>
      )
  } else if (kind === 'office' && props.mode === 'remote' && remote?.officeSrc) {
    preview = (
      <div className="h-full flex flex-col">
        <p className="px-4 py-2 text-xs text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700">
          If the preview does not load, use Download. Word and Excel are shown by Microsoft Office Online.
        </p>
        <div className="flex-1 min-h-0">
          <PreviewFrame title={fileName} src={remote.officeSrc} />
        </div>
      </div>
    )
  } else if (kind === 'office') {
    preview = (
      <p className="p-6 text-sm text-gray-600 dark:text-gray-300 max-w-lg">
        {props.mode === 'local'
          ? 'Word and Excel files preview after the expense is saved. Download keeps the original file name.'
          : 'This Word or Excel file could not be previewed. Download keeps the original file name.'}
      </p>
    )
  } else {
    preview = (
      <p className="p-6 text-sm text-gray-600 dark:text-gray-300">
        This file cannot be previewed here. Download keeps the original file name.
      </p>
    )
  }

  return (
    <div className="h-screen flex flex-col bg-gray-100 dark:bg-gray-900 text-gray-900 dark:text-gray-100">
      <header className="flex items-center gap-3 px-4 py-3 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700">
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium" title={fileName}>
          {fileName}
        </h1>
        {download}
      </header>
      <div className="flex-1 min-h-0">{preview}</div>
    </div>
  )
}
