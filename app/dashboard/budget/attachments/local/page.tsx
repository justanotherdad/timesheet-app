import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import AttachmentViewer from '@/components/budget/AttachmentViewer'

export const dynamic = 'force-dynamic'

/** Preview for an expense file that has not been uploaded yet. The file stays in this browser. */
export default async function LocalAttachmentViewerPage({
  searchParams,
}: {
  searchParams: Promise<{ name?: string; type?: string; src?: string }>
}) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const { name, type, src } = await searchParams
  return (
    <AttachmentViewer
      mode="local"
      fileName={name || 'Attachment'}
      fileType={type || ''}
      blobUrl={src && src.startsWith('blob:') ? src : ''}
    />
  )
}
