import { getCurrentUser, type CurrentUser } from '@/lib/auth'
import { hasActiveOutgoingDelegation } from '@/lib/approval-delegation'
import {
  getRequiredBudgetApproverIds,
  resolveApprovalStage,
  userIsCurrentApprover,
  type ApprovalProfileFields,
} from '@/lib/budget-timesheet-approvers'
import { createAdminClient } from '@/lib/supabase/admin'
import { getCalendarDateStringInAppTimezone } from '@/lib/utils'
import { NextResponse } from 'next/server'

const ALLOWED_RETURN_PREFIXES = ['/dashboard/timesheets', '/dashboard/approvals', '/dashboard']

function safeReturnTo(value: FormDataEntryValue | null): string | null {
  if (typeof value !== 'string' || !value) return null
  const returnPath = value.split('?')[0]
  const allowed =
    ALLOWED_RETURN_PREFIXES.some((prefix) => returnPath === prefix || returnPath.startsWith(prefix + '/')) &&
    !value.includes('//') &&
    !value.includes('\\') &&
    !returnPath.includes('%')
  return allowed ? value : null
}

type TimesheetRow = { id: string; user_id: string; status: string }

/**
 * Same people who see Clear note on the timesheet: the current approver
 * (or their delegate) and admins. The owner cannot clear their own note.
 */
async function viewerCanClear(
  admin: ReturnType<typeof createAdminClient>,
  user: CurrentUser,
  timesheet: TimesheetRow
): Promise<boolean> {
  const role = user.profile.role
  const roleOk =
    ['supervisor', 'manager', 'admin', 'super_admin', 'client'].includes(role) ||
    (role === 'employee' && timesheet.user_id !== user.id)
  if (!roleOk) return false
  if (role === 'admin' || role === 'super_admin') return true
  if (timesheet.user_id === user.id) return false

  const { data: owner } = await admin
    .from('user_profiles')
    .select('reports_to_id, supervisor_id, manager_id, final_approver_id')
    .eq('id', timesheet.user_id)
    .single()
  const { data: signatures } = await admin
    .from('timesheet_signatures')
    .select('signer_id')
    .eq('timesheet_id', timesheet.id)
  const signedIds = new Set((signatures || []).map((row: { signer_id: string }) => row.signer_id))
  const profile = (owner || null) as ApprovalProfileFields | null
  const requiredBudget = await getRequiredBudgetApproverIds(admin, timesheet.id, timesheet.user_id, profile)
  const stage = resolveApprovalStage(requiredBudget, profile, signedIds)
  const today = getCalendarDateStringInAppTimezone()

  if (userIsCurrentApprover(stage, user.id)) {
    return !(await hasActiveOutgoingDelegation(admin, user.id, today))
  }
  const delegatorIds =
    stage.kind === 'budget' ? stage.pendingIds : stage.kind === 'profile' ? [stage.nextId] : []
  for (const delegatorId of delegatorIds) {
    const { data: activeDelegation } = await admin
      .from('approval_delegations')
      .select('id')
      .eq('delegator_id', delegatorId)
      .eq('delegate_id', user.id)
      .lte('start_date', today)
      .gte('end_date', today)
      .limit(1)
      .maybeSingle()
    if (activeDelegation) return true
  }
  return false
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser()
    if (!user) {
      return NextResponse.redirect(new URL('/login', request.url), 303)
    }

    const { id } = await params
    const admin = createAdminClient()
    const { data: timesheet, error: fetchError } = await admin
      .from('weekly_timesheets')
      .select('id, user_id, status, rejection_reason')
      .eq('id', id)
      .single()

    if (fetchError || !timesheet) {
      return NextResponse.json({ error: 'Timesheet not found' }, { status: 404 })
    }
    if (timesheet.status !== 'submitted') {
      return NextResponse.json(
        { error: 'The rejection note can only be cleared on a resubmitted timesheet' },
        { status: 400 }
      )
    }
    if (!(await viewerCanClear(admin, user, timesheet))) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
    }

    const formData = await request.formData()
    const { error: updateError } = await admin
      .from('weekly_timesheets')
      .update({
        rejection_reason: null,
        rejection_snapshot: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 })
    }

    const returnTo = safeReturnTo(formData.get('returnTo'))
    const dest = returnTo
      ? `/dashboard/timesheets/${id}?returnTo=${encodeURIComponent(returnTo)}`
      : `/dashboard/timesheets/${id}`
    return NextResponse.redirect(new URL(dest, request.url), 303)
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'An error occurred'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
