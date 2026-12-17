import { expenseAttachmentContentType, expenseAttachmentExtension } from '@/lib/expense-attachments'

/** How the viewer window should render a file. */
export type AttachmentPreviewKind = 'pdf' | 'image' | 'office' | 'other'

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])
const OFFICE_EXT = new Set(['.doc', '.docx', '.xls', '.xlsx'])

/** How long Microsoft Office Online has to fetch a Word or Excel file. */
export const OFFICE_SIGNED_URL_SECONDS = 15 * 60

export function attachmentContentType(fileName: string, fileType?: string | null): string {
  return expenseAttachmentContentType(fileName, fileType || '')
}

export function attachmentPreviewKind(fileName: string, fileType?: string | null): AttachmentPreviewKind {
  const ext = expenseAttachmentExtension(fileName || '')
  const type = (fileType || '').toLowerCase()
  if (ext === '.pdf' || type === 'application/pdf') return 'pdf'
  if (IMAGE_EXT.has(ext) || type.startsWith('image/')) return 'image'
  if (
    OFFICE_EXT.has(ext) ||
    type === 'application/msword' ||
    type === 'application/vnd.ms-excel' ||
    type.includes('wordprocessingml') ||
    type.includes('spreadsheetml')
  ) {
    return 'office'
  }
  return 'other'
}

/** Content-Disposition that keeps the name shown in the attachment list. */
export function attachmentContentDisposition(mode: 'inline' | 'attachment', fileName: string): string {
  const original = (fileName || 'file').replace(/[\r\n"]/g, '_').trim() || 'file'
  const fallback = original.replace(/[^\w.\-() ]+/g, '_') || 'file'
  return `${mode}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(original)}`
}

/** Office Online embed. Microsoft's servers fetch `signedUrl` (no login cookie). */
export function officeEmbedSrc(signedUrl: string): string {
  return `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(signedUrl)}`
}

export function openAttachmentViewer(url: string) {
  window.open(url, '_blank', 'noopener')
}

/** Unsaved expense files stay in this browser. Word and Excel cannot be sent to Office Online until they are uploaded. */
export function openLocalAttachmentViewer(file: File) {
  const src = URL.createObjectURL(file)
  const params = new URLSearchParams({
    name: file.name || 'file',
    type: file.type || '',
    src,
  })
  window.open(`/dashboard/budget/attachments/local?${params.toString()}`, '_blank', 'noopener')
}
