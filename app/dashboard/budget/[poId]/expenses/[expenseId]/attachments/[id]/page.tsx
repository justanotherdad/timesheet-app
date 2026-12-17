import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import AttachmentViewer from '@/components/budget/AttachmentViewer'

export const dynamic = 'force-dynamic'

export default async function ExpenseAttachmentViewerPage({
  params,
}: {
  params: Promise<{ poId: string; expenseId: string; id: string }>
}) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const { poId, expenseId, id } = await params
  const base = `/api/budget/${poId}/expenses/${expenseId}/attachments/${id}/download`
  return (
    <AttachmentViewer
      mode="remote"
      metaUrl={base}
      inlineSrc={`${base}?file=inline`}
      downloadHref={`${base}?file=attachment`}
    />
  )
}
