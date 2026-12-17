import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canAccessPoBudget } from '@/lib/access'
import { getCurrentUser } from '@/lib/auth'
import {
  OFFICE_SIGNED_URL_SECONDS,
  attachmentContentDisposition,
  attachmentContentType,
  attachmentPreviewKind,
  officeEmbedSrc,
} from '@/lib/attachment-preview'

type Admin = ReturnType<typeof createAdminClient>

export type StoredAttachment = {
  storage_path: string
  file_name: string | null
  file_type: string | null
}

export async function requirePoBudgetAdmin(poId: string): Promise<
  | { ok: true; admin: Admin }
  | { ok: false; response: NextResponse }
> {
  const user = await getCurrentUser()
  if (!user) {
    return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  }

  const supabase = await createClient()
  if (!(await canAccessPoBudget(supabase, user.id, user.profile.role, poId))) {
    return { ok: false, response: NextResponse.json({ error: 'Access denied' }, { status: 403 }) }
  }

  try {
    return { ok: true, admin: createAdminClient() }
  } catch {
    return { ok: false, response: NextResponse.json({ error: 'Server configuration error' }, { status: 500 }) }
  }
}

/** Stream a stored file. `attachment` saves as file_name; `inline` is for PDF and image preview. */
export async function streamStoredAttachment(
  admin: Admin,
  att: StoredAttachment,
  disposition: 'inline' | 'attachment'
) {
  const { data: fileData, error } = await admin.storage.from('site-attachments').download(att.storage_path)
  if (error || !fileData) {
    return NextResponse.json({ error: 'Failed to load file' }, { status: 500 })
  }

  const arrayBuffer = await fileData.arrayBuffer()
  if (arrayBuffer.byteLength === 0) {
    return NextResponse.json({ error: 'File is empty in storage' }, { status: 500 })
  }

  // Next throws if a bare ArrayBuffer is used as the body. A Buffer is required.
  const body = Buffer.from(arrayBuffer)
  const fileName = att.file_name || 'file'
  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': attachmentContentType(fileName, att.file_type),
      'Content-Disposition': attachmentContentDisposition(disposition, fileName),
      'Content-Length': String(body.byteLength),
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
    },
  })
}

/**
 * Default GET returns preview metadata. `?file=inline` or `?file=attachment` streams the bytes.
 * `officeSrc` is included only for Word and Excel.
 */
export async function respondToAttachmentRequest(req: Request, admin: Admin, att: StoredAttachment | null) {
  if (!att?.storage_path) {
    return NextResponse.json({ error: 'Attachment not found' }, { status: 404 })
  }

  const fileMode = new URL(req.url).searchParams.get('file')
  if (fileMode === 'inline' || fileMode === 'attachment') {
    return streamStoredAttachment(admin, att, fileMode)
  }

  const fileName = att.file_name || 'file'
  const kind = attachmentPreviewKind(fileName, att.file_type)
  let officeSrc: string | undefined
  if (kind === 'office') {
    const { data } = await admin.storage
      .from('site-attachments')
      .createSignedUrl(att.storage_path, OFFICE_SIGNED_URL_SECONDS)
    if (data?.signedUrl) officeSrc = officeEmbedSrc(data.signedUrl)
  }

  return NextResponse.json(
    {
      fileName,
      fileType: att.file_type,
      kind,
      ...(officeSrc ? { officeSrc } : {}),
    },
    { headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
  )
}
