import { requirePoBudgetAdmin, respondToAttachmentRequest } from '@/lib/attachment-file'

export const dynamic = 'force-dynamic'

/** Preview metadata, inline bytes (`?file=inline`), or a named download (`?file=attachment`). */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ poId: string; id: string }> }
) {
  const { poId, id } = await params
  const access = await requirePoBudgetAdmin(poId)
  if (!access.ok) return access.response

  const { data: att } = await access.admin
    .from('po_attachments')
    .select('storage_path, file_name, file_type')
    .eq('id', id)
    .eq('po_id', poId)
    .maybeSingle()

  return respondToAttachmentRequest(req, access.admin, att)
}
