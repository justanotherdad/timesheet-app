import { requirePoBudgetAdmin, respondToAttachmentRequest } from '@/lib/attachment-file'

export const dynamic = 'force-dynamic'

/** Preview metadata, inline bytes (`?file=inline`), or a named download (`?file=attachment`). */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ poId: string; expenseId: string; attachmentId: string }> }
) {
  const { poId, expenseId, attachmentId } = await params
  const access = await requirePoBudgetAdmin(poId)
  if (!access.ok) return access.response

  const { data: att } = await access.admin
    .from('po_expense_attachments')
    .select('storage_path, file_name, file_type')
    .eq('id', attachmentId)
    .eq('expense_id', expenseId)
    .eq('po_id', poId)
    .maybeSingle()

  return respondToAttachmentRequest(req, access.admin, att)
}
