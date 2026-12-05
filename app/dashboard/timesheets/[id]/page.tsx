export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import Link from 'next/link'
import POLinkWithBalanceTooltip from '@/components/timesheet/POLinkWithBalanceTooltip'
import {
  formatWeekEnding,
  getWeekDates,
  formatDateTimeInEastern,
  getCalendarDateStringInAppTimezone,
  formatDateShort,
  formatHoursAmount,
  formatHoursDayCell,
} from '@/lib/utils'
import { format } from 'date-fns'
import { CheckCircle, XCircle, Clock, FileText, ChevronLeft, ChevronRight } from 'lucide-react'
import { withQueryTimeout } from '@/lib/timeout'
import { getPendingApprovalTimesheets, sortPendingApprovals } from '@/lib/approval-queue'
import { hasActiveOutgoingDelegation } from '@/lib/approval-delegation'
import { buildApprovalChain } from '@/lib/timesheet-auto-approve'
import {
  getRequiredBudgetApproverIds,
  getBudgetApproverPoNumbersByTimesheet,
  formatBudgetApproverDisplayName,
  resolveApprovalStage,
  resolveTimesheetApproverViewScope,
  filterBillableEntriesForApproverScope,
  userIsCurrentApprover,
  type ApprovalProfileFields,
} from '@/lib/budget-timesheet-approvers'
import { parseConfirmationAssigneeIds, loadCompanySettingsMap, isPendingConfirmationForUser } from '@/lib/timesheet-confirmation'
import { describeRejectionChanges } from '@/lib/timesheet-rejection-diff'
import Header from '@/components/Header'
import ApproveTimesheetButton from '@/components/approvals/ApproveTimesheetButton'
import ConfirmReceiptButton from '@/components/ConfirmReceiptButton'

export const maxDuration = 10 // Maximum duration for this route in seconds

export default async function TimesheetDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ returnTo?: string }>
}) {
  const { id } = await params
  const { returnTo } = await searchParams
  // Validate returnTo against known safe paths only — prevents open-redirect attacks.
  // Rejects anything with double slashes, backslashes, or encoded characters that
  // could be used to bypass the startsWith('/dashboard') check.
  const ALLOWED_RETURN_PREFIXES = ['/dashboard/timesheets', '/dashboard/approvals', '/dashboard']
  // Validate the path portion (before any query string) against the allow-list,
  // so return targets like "/dashboard/approvals?sort=user&dir=asc" are honored
  // while still blocking open-redirect attempts.
  const returnPath = returnTo ? returnTo.split('?')[0] : ''
  const safeReturnTo =
    returnTo &&
    ALLOWED_RETURN_PREFIXES.some((prefix) => returnPath === prefix || returnPath.startsWith(prefix + '/')) &&
    !returnTo.includes('//') &&
    !returnTo.includes('\\') &&
    !returnPath.includes('%')
      ? returnTo
      : '/dashboard/timesheets'
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const adminSupabase = createAdminClient()

  // Use admin client so RLS does not block managers/supervisors from viewing their reports' timesheets
  const timesheetResult = await withQueryTimeout(() =>
    adminSupabase
    .from('weekly_timesheets')
    .select(`
      *,
      user_profiles!user_id(name, email)
    `)
    .eq('id', id)
    .single()
  )
  
  // Check for query errors (RLS issues, etc.)
  if (timesheetResult.error) {
    console.error('Timesheet query error:', timesheetResult.error)
  }
  
  const timesheet = timesheetResult.data as any

  if (!timesheet) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-4">Timesheet not found</h1>
          {timesheetResult.error && (
            <p className="text-sm text-red-600 dark:text-red-400 mb-4">
              Error: {timesheetResult.error.message || 'Access denied or timesheet does not exist'}
            </p>
          )}
          <Link href="/dashboard/timesheets" className="text-blue-600 hover:text-blue-700">
            ← Back
          </Link>
        </div>
      </div>
    )
  }

  // Query signatures separately (admin client for consistency)
  const signaturesResult = await withQueryTimeout(() =>
    adminSupabase
    .from('timesheet_signatures')
    .select(`
      *,
      user_profiles!signer_id(name)
    `)
    .eq('timesheet_id', id)
  )
  
  const signatures = (signaturesResult.data || []) as any[]
  
  // Attach signatures to timesheet object for compatibility
  if (timesheet) {
    timesheet.timesheet_signatures = signatures
  }

  // Check if user can approve this timesheet (profile chain, budget approver, or admin)
  let canApprove = false
  const ownerResult = await withQueryTimeout(() =>
    adminSupabase
      .from('user_profiles')
      .select('reports_to_id, supervisor_id, manager_id, final_approver_id')
      .eq('id', timesheet.user_id)
      .single()
  )
  const owner = ownerResult.data as ApprovalProfileFields | null
  const signedIdSet = new Set(signatures.map((s: { signer_id: string }) => s.signer_id))
  const requiredBudget = await getRequiredBudgetApproverIds(
    adminSupabase,
    id,
    timesheet.user_id,
    owner
  )
  const approvalStage = resolveApprovalStage(requiredBudget, owner, signedIdSet)
  const budgetPoNumsByUser =
    (
      await getBudgetApproverPoNumbersByTimesheet(adminSupabase, [
        { id, user_id: timesheet.user_id, user_profiles: owner },
      ])
    )[id] || {}

  if (timesheet.user_id !== user.id && !['admin', 'super_admin'].includes(user.profile.role)) {
    const profileChain = buildApprovalChain(owner)
    let isApprover =
      profileChain.includes(user.id) || requiredBudget.includes(user.id)

    if (!isApprover) {
      const today = getCalendarDateStringInAppTimezone()
      const candidateDelegators = [
        ...profileChain,
        ...(approvalStage.kind === 'budget' ? approvalStage.pendingIds : []),
        ...(approvalStage.kind === 'profile' ? [approvalStage.nextId] : []),
      ]
      for (const approverId of [...new Set(candidateDelegators)]) {
        const { data: activeDelegation } = await adminSupabase
          .from('approval_delegations')
          .select('id')
          .eq('delegator_id', approverId)
          .eq('delegate_id', user.id)
          .lte('start_date', today)
          .gte('end_date', today)
          .limit(1)
          .maybeSingle()
        if (activeDelegation) {
          isApprover = true
          break
        }
      }
    }
    if (!isApprover) {
      const settings = await loadCompanySettingsMap(adminSupabase)
      const assignees = parseConfirmationAssigneeIds(settings)
      const allowAsConfirmationAssignee =
        timesheet.status === 'approved' && assignees.includes(user.id)
      if (!allowAsConfirmationAssignee) {
        redirect('/dashboard')
      }
    } else if (timesheet.status === 'submitted') {
      // Only the current actor(s) get Approve; others in the eventual chain can view.
      const today = getCalendarDateStringInAppTimezone()
      if (userIsCurrentApprover(approvalStage, user.id)) {
        canApprove = !(await hasActiveOutgoingDelegation(adminSupabase, user.id, today))
      } else if (approvalStage.kind === 'budget') {
        for (const pendingId of approvalStage.pendingIds) {
          const { data: activeDelegation } = await adminSupabase
            .from('approval_delegations')
            .select('id')
            .eq('delegator_id', pendingId)
            .eq('delegate_id', user.id)
            .lte('start_date', today)
            .gte('end_date', today)
            .limit(1)
            .maybeSingle()
          if (activeDelegation) {
            canApprove = true
            break
          }
        }
      } else if (approvalStage.kind === 'profile') {
        const { data: activeDelegation } = await adminSupabase
          .from('approval_delegations')
          .select('id')
          .eq('delegator_id', approvalStage.nextId)
          .eq('delegate_id', user.id)
          .lte('start_date', today)
          .gte('end_date', today)
          .limit(1)
          .maybeSingle()
        canApprove = !!activeDelegation
      }
    }
  } else if (['admin', 'super_admin'].includes(user.profile.role)) {
    canApprove = true
  }

  const canShowApproverActions =
    canApprove &&
    (['supervisor', 'manager', 'admin', 'super_admin', 'client'].includes(user.profile.role) ||
      (user.profile.role === 'employee' && timesheet.user_id !== user.id))

  const showConfirmReceipt = await isPendingConfirmationForUser(adminSupabase, user.id, {
    id: timesheet.id,
    status: timesheet.status,
    approval_confirmation_sequence: timesheet.approval_confirmation_sequence,
  })

  // ----- Pending Approvals Next/Previous navigation (#6) -----
  // When we arrived here from the Pending Approvals queue, build the same
  // ordered queue so the approver can step through timesheets without going
  // back to the list. Approving advances to the next one automatically.
  const fromApprovals = !!returnTo && returnTo.startsWith('/dashboard/approvals')
  const buildDetailUrl = (tid: string) =>
    `/dashboard/timesheets/${tid}?returnTo=${encodeURIComponent(returnTo || '/dashboard/approvals')}`
  let approvalNav: {
    prevUrl?: string
    nextUrl?: string
    afterApproveReturnTo: string
    position: number
    total: number
  } | null = null
  if (fromApprovals && canShowApproverActions) {
    let sortBy = 'user'
    let sortDir: 'asc' | 'desc' = 'asc'
    const qIndex = returnTo!.indexOf('?')
    if (qIndex >= 0) {
      const sp = new URLSearchParams(returnTo!.slice(qIndex + 1))
      sortBy = sp.get('sort') || 'user'
      sortDir = (sp.get('dir') || 'asc') === 'desc' ? 'desc' : 'asc'
    }
    try {
      const queue = sortPendingApprovals(await getPendingApprovalTimesheets(user), sortBy, sortDir)
      const idx = queue.findIndex((t: { id: string }) => t.id === id)
      const nextInQueue =
        idx >= 0 ? queue[idx + 1] : queue.find((t: { id: string }) => t.id !== id)
      const prevInQueue = idx > 0 ? queue[idx - 1] : undefined
      approvalNav = {
        prevUrl: prevInQueue ? buildDetailUrl(prevInQueue.id) : undefined,
        nextUrl: nextInQueue ? buildDetailUrl(nextInQueue.id) : undefined,
        // After approving this one, jump straight to the next pending; if none,
        // fall back to the approvals list.
        afterApproveReturnTo: nextInQueue ? buildDetailUrl(nextInQueue.id) : (returnTo || '/dashboard/approvals'),
        position: idx >= 0 ? idx + 1 : 0,
        total: queue.length,
      }
    } catch {
      approvalNav = null
    }
  }

  // Budget view (PO hover/link): Admin/Super Admin see all; others need can_view_budget
  const isAdminOrAbove = ['admin', 'super_admin'].includes(user.profile.role)
  let budgetAccessPoIds: string[] = []
  if (isAdminOrAbove) {
    const allPOs = await withQueryTimeout(() => adminSupabase.from('purchase_orders').select('id'))
    const poList = Array.isArray(allPOs.data) ? allPOs.data : []
    budgetAccessPoIds = poList.map((p: { id: string }) => p.id)
  } else {
    const accessRows = await withQueryTimeout(() =>
      adminSupabase
        .from('po_budget_access')
        .select('purchase_order_id, can_view_budget')
        .eq('user_id', user.id)
    )
    const accessList = Array.isArray(accessRows.data) ? accessRows.data : []
    budgetAccessPoIds = accessList
      .filter((r: { can_view_budget?: boolean | null }) => r.can_view_budget !== false)
      .map((r: { purchase_order_id?: string }) => r.purchase_order_id)
      .filter(Boolean) as string[]
  }

  // Get entries (with error handling)
  let entries: any[] = []
  let unbillable: any[] = []
  
  try {
    const entriesResult = await withQueryTimeout(() =>
      adminSupabase
        .from('timesheet_entries')
        .select(`
          *,
          sites(name, code),
          purchase_orders(po_number, description, project_name),
          systems(name),
          deliverables(name),
          activities(name)
        `)
        .eq('timesheet_id', id)
        .order('sort_order', { ascending: true, nullsFirst: true })
        .order('created_at')
    )
    entries = (entriesResult.data || []) as any[]
    
    if (entriesResult.error) {
      console.error('Error loading entries:', entriesResult.error)
    }
  } catch (error) {
    console.error('Error fetching entries:', error)
    entries = []
  }

  // Get unbillable entries (with error handling)
  try {
    const unbillableResult = await withQueryTimeout(() =>
      adminSupabase
        .from('timesheet_unbillable')
        .select('*')
        .eq('timesheet_id', id)
        .order('description')
    )
    unbillable = (unbillableResult.data || []) as any[]
    
    if (unbillableResult.error) {
      console.error('Error loading unbillable entries:', unbillableResult.error)
    }
  } catch (error) {
    console.error('Error fetching unbillable entries:', error)
    unbillable = []
  }

  // Client / budget timesheet approvers: only their granted charged PO rows.
  // Hide other POs, null-PO rows, zero-hour rows, non-billable, and notes.
  const viewScope = await resolveTimesheetApproverViewScope(adminSupabase, {
    viewerId: user.id,
    viewerRole: user.profile.role,
    timesheetUserId: timesheet.user_id,
    profile: owner,
    entries,
  })
  // Keep the full sheet for the rejection diff. The arrays below are replaced
  // when a client or budget approver only sees their POs.
  const entriesForChangeList = entries.slice()
  const unbillableForChangeList = unbillable.slice()
  const isApproverScopedView = viewScope.mode === 'scoped'
  if (isApproverScopedView) {
    entries = filterBillableEntriesForApproverScope(entries, viewScope)
    unbillable = []
  }
  const rejectionChanges =
    timesheet.status === 'submitted' && timesheet.rejection_reason && canShowApproverActions
      ? describeRejectionChanges({
          snapshot: timesheet.rejection_snapshot,
          weekEnding: timesheet.week_ending,
          notes: timesheet.notes,
          billable: entriesForChangeList,
          unbillable: unbillableForChangeList,
          scope: viewScope,
        })
      : null

  const weekDates = getWeekDates(timesheet.week_ending)
  const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

  const calculateTotal = (entry: any): number => {
    return (entry.mon_hours || 0) + (entry.tue_hours || 0) + (entry.wed_hours || 0) + 
           (entry.thu_hours || 0) + (entry.fri_hours || 0) + (entry.sat_hours || 0) + (entry.sun_hours || 0)
  }

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'approved':
        return <CheckCircle className="h-5 w-5 text-green-600" />
      case 'rejected':
        return <XCircle className="h-5 w-5 text-red-600" />
      case 'submitted':
        return <Clock className="h-5 w-5 text-orange-600" />
      default:
        return <FileText className="h-5 w-5 text-gray-600" />
    }
  }

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'approved':
        return 'bg-green-100 text-green-800'
      case 'rejected':
        return 'bg-red-100 text-red-800'
      case 'submitted':
        return 'bg-orange-100 text-orange-800'
      default:
        return 'bg-gray-100 text-gray-800'
    }
  }

  // Calculate totals with error handling
  let billableTotal = 0
  let unbillableTotal = 0
  try {
    billableTotal = entries?.reduce((sum, e) => sum + calculateTotal(e), 0) || 0
    unbillableTotal = unbillable?.reduce((sum, e) => sum + calculateTotal(e), 0) || 0
  } catch (error) {
    console.error('Error calculating totals:', error)
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <Header title="Timesheet Details" showBack backUrl={safeReturnTo} user={user} />
      <div className="container mx-auto px-4 py-6 sm:py-8">
        <div className="max-w-7xl mx-auto">
          {approvalNav && (
            <div className="mb-4 flex items-center justify-between gap-3 bg-white dark:bg-gray-800 rounded-lg shadow px-4 py-3">
              {approvalNav.prevUrl ? (
                <Link
                  href={approvalNav.prevUrl}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 hover:bg-gray-200 dark:hover:bg-gray-600 font-medium"
                >
                  <ChevronLeft className="h-4 w-4" /> Previous
                </Link>
              ) : (
                <span className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-gray-50 dark:bg-gray-800 text-gray-400 cursor-not-allowed font-medium">
                  <ChevronLeft className="h-4 w-4" /> Previous
                </span>
              )}
              <span className="text-sm text-gray-600 dark:text-gray-300">
                {approvalNav.position > 0
                  ? `Pending approval ${approvalNav.position} of ${approvalNav.total}`
                  : `${approvalNav.total} pending approval${approvalNav.total === 1 ? '' : 's'}`}
              </span>
              {approvalNav.nextUrl ? (
                <Link
                  href={approvalNav.nextUrl}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 hover:bg-gray-200 dark:hover:bg-gray-600 font-medium"
                >
                  Next <ChevronRight className="h-4 w-4" />
                </Link>
              ) : (
                <span className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-gray-50 dark:bg-gray-800 text-gray-400 cursor-not-allowed font-medium">
                  Next <ChevronRight className="h-4 w-4" />
                </span>
              )}
            </div>
          )}
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-4 sm:p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-start mb-6">
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100">Weekly Timesheet Details</h1>
                <p className="text-gray-600 dark:text-gray-300 mt-1">
                  Week Ending: {formatWeekEnding(timesheet.week_ending)}
                </p>
                <p className="text-xl text-gray-600 dark:text-gray-300">
                  Employee: {timesheet.user_profiles.name}
                </p>
              </div>
              <span className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium shrink-0 ${getStatusColor(timesheet.status)}`}>
                {getStatusIcon(timesheet.status)}
                {timesheet.status}
              </span>
            </div>

            {/* Billable and non-billable share one scroll and the same column
                widths, so Monday lines up with Monday. Client and Activity are
                fixed and wrap; Task, System, and Deliverable share the rest. */}
            <div className="overflow-x-auto">
            {entries && entries.length > 0 && (
              <div className="mb-6">
                <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">Billable Time</h2>
                  <table className="w-full table-fixed border-collapse border border-gray-300 dark:border-gray-600">
                    <colgroup>
                      <col className="w-24" />
                      <col className="w-40" />
                      <col />
                      <col />
                      <col />
                      <col className="w-28" />
                      {weekDates.days.map((_, idx) => (
                        <col key={idx} className="w-16" />
                      ))}
                      <col className="w-[5.25rem]" />
                    </colgroup>
                    <thead className="bg-gray-100 dark:bg-gray-700">
                      <tr>
                        <th className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-left text-sm font-medium text-gray-900 dark:text-gray-100 whitespace-normal align-top">
                          <div>Client</div>
                          <div>Project</div>
                        </th>
                        <th className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-left text-sm font-medium text-gray-900 dark:text-gray-100 whitespace-normal break-words align-top">PO#</th>
                        <th className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-left text-sm font-medium text-gray-900 dark:text-gray-100 whitespace-normal break-words align-top">Task Description</th>
                        <th className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-left text-sm font-medium text-gray-900 dark:text-gray-100 whitespace-normal break-words align-top">System</th>
                        <th className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-left text-sm font-medium text-gray-900 dark:text-gray-100 whitespace-normal break-words align-top">Deliverable</th>
                        <th className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-left text-sm font-medium text-gray-900 dark:text-gray-100 whitespace-normal break-words align-top">Activity</th>
                        {weekDates.days.map((day, idx) => (
                          <th key={idx} className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-center text-sm font-medium text-gray-900 dark:text-gray-100">
                            <div>{format(day, 'EEE')}</div>
                            <div className="text-xs font-normal">{formatDateShort(weekDates.days[idx])}</div>
                          </th>
                        ))}
                        <th className="border border-gray-300 dark:border-gray-600 px-1.5 py-2 text-center text-sm font-medium text-gray-900 dark:text-gray-100 whitespace-nowrap tabular-nums">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {entries.map((entry, idx) => (
                        <tr key={idx}>
                          <td className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-sm text-gray-900 dark:text-gray-100 whitespace-normal break-words align-top">
                            {entry.sites?.name || 'N/A'}
                          </td>
                          <td className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-sm text-gray-900 dark:text-gray-100 whitespace-normal break-words align-top">
                            {entry.po_id && budgetAccessPoIds.includes(entry.po_id) ? (
                              <POLinkWithBalanceTooltip
                                poId={entry.po_id}
                                poNumber={entry.purchase_orders?.po_number || 'N/A'}
                                projectName={
                                  entry.purchase_orders?.project_name ||
                                  entry.purchase_orders?.description ||
                                  null
                                }
                              />
                            ) : (
                              entry.purchase_orders?.po_number || 'N/A'
                            )}
                          </td>
                          <td className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-sm text-gray-900 dark:text-gray-100 whitespace-normal break-words align-top">
                            {entry.task_description}
                          </td>
                          <td className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-sm text-gray-900 dark:text-gray-100 whitespace-normal break-words align-top">
                            {entry.system_name || entry.systems?.name || '—'}
                          </td>
                          <td className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-sm text-gray-900 dark:text-gray-100 whitespace-normal break-words align-top">
                            {entry.deliverables?.name || '—'}
                          </td>
                          <td className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-sm text-gray-900 dark:text-gray-100 whitespace-normal break-words align-top">
                            {entry.activities?.name || '—'}
                          </td>
                          {days.map((day) => (
                            <td key={day} className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-sm text-right text-gray-900 dark:text-gray-100">
                              {formatHoursDayCell(Number(entry[`${day}_hours`]) || 0)}
                            </td>
                          ))}
                          <td className="border border-gray-300 dark:border-gray-600 px-1.5 py-2 text-sm text-right font-medium tabular-nums whitespace-nowrap text-gray-900 dark:text-gray-100">
                            {formatHoursAmount(calculateTotal(entry))}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-yellow-50 dark:bg-yellow-900/30 font-semibold">
                        <td colSpan={6} className="border border-gray-300 dark:border-gray-600 px-3 py-2 text-sm text-gray-900 dark:text-gray-100">Sub Totals</td>
                        {days.map((day) => (
                          <td key={day} className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-sm text-right text-gray-900 dark:text-gray-100">
                            {formatHoursAmount(entries?.reduce((sum, e) => sum + (e[`${day}_hours`] || 0), 0) || 0)}
                          </td>
                        ))}
                        <td className="border border-gray-300 dark:border-gray-600 px-1.5 py-2 text-sm text-right font-medium tabular-nums whitespace-nowrap text-gray-900 dark:text-gray-100">
                          {formatHoursAmount(billableTotal)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
                  Billable Total: {formatHoursAmount(billableTotal)} hours
                  {!isApproverScopedView && entries.length > 6 && (
                    <a href="#unbillable-section" className="ml-3 text-blue-600 dark:text-blue-400 hover:underline text-sm">
                      ↓ Jump to Non-Billable Time
                    </a>
                  )}
                </p>
              </div>
            )}

            {/* Unbillable — hidden for Client / budget timesheet approvers (scoped view) */}
            {!isApproverScopedView && (() => {
              const unbillableRows = unbillable && unbillable.length > 0
                ? unbillable
                : [
                    { description: 'HOLIDAY', notes: '', mon_hours: 0, tue_hours: 0, wed_hours: 0, thu_hours: 0, fri_hours: 0, sat_hours: 0, sun_hours: 0 },
                    { description: 'INTERNAL', notes: '', mon_hours: 0, tue_hours: 0, wed_hours: 0, thu_hours: 0, fri_hours: 0, sat_hours: 0, sun_hours: 0 },
                    { description: 'PTO', notes: '', mon_hours: 0, tue_hours: 0, wed_hours: 0, thu_hours: 0, fri_hours: 0, sat_hours: 0, sun_hours: 0 },
                  ]
              const displayUnbillableTotal = unbillable && unbillable.length > 0
                ? unbillableTotal
                : unbillableRows.reduce((sum, e) => sum + calculateTotal(e), 0)
              return (
                <div id="unbillable-section" className="mb-6 scroll-mt-4">
                  <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">Non-Billable Time</h2>
                    {/* Same colgroup as billable so Mon–Sun line up. Type/Description
                        span the six left columns. */}
                    <table className="w-full table-fixed border-collapse border border-gray-300 dark:border-gray-600">
                      <colgroup>
                        <col className="w-24" />
                        <col className="w-40" />
                        <col />
                        <col />
                        <col />
                        <col className="w-28" />
                        {weekDates.days.map((_, idx) => (
                          <col key={idx} className="w-16" />
                        ))}
                        <col className="w-[5.25rem]" />
                      </colgroup>
                      <thead>
                        <tr className="bg-gray-100 dark:bg-gray-700">
                          <th
                            colSpan={1}
                            className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-left text-sm text-gray-900 dark:text-gray-100 whitespace-nowrap"
                          >
                            Type
                          </th>
                          <th
                            colSpan={5}
                            className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-left text-sm text-gray-900 dark:text-gray-100 min-w-0"
                          >
                            Description
                          </th>
                          {weekDates.days.map((day, idx) => (
                            <th key={idx} className="border border-gray-300 dark:border-gray-600 px-1 py-2 text-center text-sm text-gray-900 dark:text-gray-100">
                              <div>{format(day, 'EEE')}</div>
                              <div className="text-xs font-normal">{formatDateShort(weekDates.days[idx])}</div>
                            </th>
                          ))}
                          <th className="border border-gray-300 dark:border-gray-600 px-1.5 py-2 text-center text-sm text-gray-900 dark:text-gray-100 whitespace-nowrap">
                            Total
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {unbillableRows.map((entry, idx) => (
                          <tr key={entry.id || `unbillable-${idx}`}>
                            <td className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-sm font-medium text-gray-900 dark:text-gray-100 whitespace-nowrap">
                              {entry.description}
                            </td>
                            <td
                              colSpan={5}
                              className="border border-gray-300 dark:border-gray-600 px-2 py-2 text-sm text-gray-900 dark:text-gray-100 min-w-0 break-words"
                            >
                              {(entry as { notes?: string }).notes || '—'}
                            </td>
                            {days.map((day) => (
                              <td key={day} className="border border-gray-300 dark:border-gray-600 px-1 py-2 text-sm text-right tabular-nums text-gray-900 dark:text-gray-100">
                                {formatHoursDayCell(Number(entry[`${day}_hours`]) || 0)}
                              </td>
                            ))}
                            <td className="border border-gray-300 dark:border-gray-600 px-1.5 py-2 text-sm text-right tabular-nums font-medium text-gray-900 dark:text-gray-100 whitespace-nowrap">
                              {formatHoursAmount(calculateTotal(entry))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">Non-Billable Total: {formatHoursAmount(displayUnbillableTotal)} hours</p>
                </div>
              )
            })()}
            </div>

            {/* Grand Total — scoped viewers: visible billable rows only */}
            <div className="bg-green-100 dark:bg-green-900/30 p-4 rounded-lg mb-6">
              <div className="flex justify-between items-center">
                <span className="text-lg font-bold text-gray-900 dark:text-gray-100">GRAND TOTAL</span>
                <span className="text-lg font-bold text-gray-900 dark:text-gray-100">
                  {formatHoursAmount(billableTotal + (isApproverScopedView ? 0 : unbillableTotal))} hours
                </span>
              </div>
            </div>

            {/* Signatures */}
            {timesheet.timesheet_signatures && timesheet.timesheet_signatures.length > 0 && (
              <div className="border-t pt-6 mt-6">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">Approvals</h3>
                <div className="space-y-3">
                  {timesheet.timesheet_signatures.map((sig: any, index: number) => {
                    const rawName = sig.signer_name || sig.user_profiles?.name || 'Unknown'
                    const isBudgetOrClient =
                      sig.signer_role === 'budget_approver' || sig.signer_role === 'client'
                    const displayName =
                      isBudgetOrClient && !/approving for PO/i.test(String(rawName))
                        ? formatBudgetApproverDisplayName(
                            rawName,
                            budgetPoNumsByUser[sig.signer_id] || []
                          )
                        : rawName
                    const roleLabel =
                      sig.signer_role === 'client'
                        ? 'Client Approval'
                        : sig.signer_role === 'budget_approver'
                          ? 'Budget Approver'
                          : String(sig.signer_role || '').replace(/_/g, ' ')
                    return (
                    <div key={index} className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-700 rounded">
                      <div>
                        <p className="font-medium text-gray-900 dark:text-gray-100 capitalize">
                          {roleLabel}
                        </p>
                        <p className="text-sm text-gray-600 dark:text-gray-300">{displayName}</p>
                      </div>
                      <p className="text-sm text-gray-500 dark:text-gray-400">
                        {formatDateTimeInEastern(sig.signed_at)}
                      </p>
                    </div>
                    )
                  })}
                </div>
              </div>
            )}

            {timesheet.status === 'rejected' && timesheet.rejection_reason && (
              <div className="border-t pt-6 mt-6">
                <div className="p-4 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded">
                  <p className="font-semibold text-red-900 dark:text-red-300 mb-1">Rejection note (required change):</p>
                  <p className="text-red-700 dark:text-red-300">{timesheet.rejection_reason}</p>
                </div>
              </div>
            )}

            {timesheet.status === 'submitted' && timesheet.rejection_reason && canShowApproverActions && (
              <div className="border-t pt-6 mt-6">
                <div className="p-4 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800 rounded flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-amber-900 dark:text-amber-300 mb-1">Rejection note (from previous rejection):</p>
                    <p className="text-amber-800 dark:text-amber-200">{timesheet.rejection_reason}</p>
                    {rejectionChanges && (
                      <div className="mt-3 pt-3 border-t border-amber-200 dark:border-amber-700">
                        <p className="font-semibold text-amber-900 dark:text-amber-300 mb-1">Changes since rejection:</p>
                        {!rejectionChanges.recorded ? (
                          <p className="text-amber-800 dark:text-amber-200">Changes from this rejection were not recorded.</p>
                        ) : rejectionChanges.lines.length === 0 && !rejectionChanges.hiddenOutsideView ? (
                          <p className="text-amber-800 dark:text-amber-200">No changes since rejection.</p>
                        ) : (
                          <>
                            {rejectionChanges.lines.length > 0 && (
                              <ul className="list-disc pl-5 space-y-1 text-amber-800 dark:text-amber-200">
                                {rejectionChanges.lines.map((line, index) => (
                                  <li key={index} className="whitespace-pre-wrap break-words">{line}</li>
                                ))}
                              </ul>
                            )}
                            {rejectionChanges.hiddenOutsideView && (
                              <p className={`text-amber-800 dark:text-amber-200 ${rejectionChanges.lines.length > 0 ? 'mt-2' : ''}`}>
                                {rejectionChanges.lines.length > 0
                                  ? 'Other changes are on rows outside your view.'
                                  : 'Changes exist on rows you cannot see.'}
                              </p>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  <form action={`/dashboard/timesheets/${timesheet.id}/clear-rejection-note`} method="post" className="inline">
                    {returnTo ? <input type="hidden" name="returnTo" value={safeReturnTo} /> : null}
                    <button
                      type="submit"
                      className="bg-amber-600 text-white px-3 py-1.5 rounded text-sm font-semibold hover:bg-amber-700"
                    >
                      Clear note
                    </button>
                  </form>
                </div>
              </div>
            )}

            <div className="border-t pt-6 mt-6 flex flex-wrap gap-2 sm:gap-4">
              <Link
                href={`/dashboard/timesheets/${timesheet.id}/export`}
                className="inline-flex items-center justify-center min-h-[44px] sm:min-h-0 bg-blue-600 text-white px-4 py-2.5 rounded-lg font-semibold hover:bg-blue-700 transition-colors"
              >
                Export Timesheet
              </Link>
              {timesheet.status === 'draft' && timesheet.user_id === user.id && (
                <Link
                  href={`/dashboard/timesheets/${timesheet.id}/edit`}
                  className="inline-flex items-center justify-center min-h-[44px] sm:min-h-0 bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-100 px-4 py-2.5 rounded-lg font-semibold hover:bg-gray-300 dark:hover:bg-gray-600 transition-colors"
                >
                  Edit
                </Link>
              )}
              {timesheet.status === 'rejected' && timesheet.user_id === user.id && (
                <Link
                  href={`/dashboard/timesheets/${timesheet.id}/edit`}
                  className="inline-flex items-center justify-center min-h-[44px] sm:min-h-0 bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-100 px-4 py-2.5 rounded-lg font-semibold hover:bg-gray-300 dark:hover:bg-gray-600 transition-colors"
                >
                  Edit & resubmit
                </Link>
              )}
              {/* Admins can edit any timesheet (incl. approved) — change PO,
                  hours, systems, etc. Shown unless the owner-admin already
                  sees an Edit button above for their own draft/rejected sheet. */}
              {isAdminOrAbove &&
                !(timesheet.user_id === user.id && (timesheet.status === 'draft' || timesheet.status === 'rejected')) && (
                  <Link
                    href={`/dashboard/timesheets/${timesheet.id}/edit`}
                    className="inline-flex items-center justify-center min-h-[44px] sm:min-h-0 bg-amber-500 text-white px-4 py-2.5 rounded-lg font-semibold hover:bg-amber-600 transition-colors"
                  >
                    Edit (Admin)
                  </Link>
                )}
              {timesheet.status === 'submitted' && canShowApproverActions && (
                <>
                  <ApproveTimesheetButton
                    timesheetId={timesheet.id}
                    returnTo={fromApprovals ? (returnTo || '/dashboard/approvals') : '/dashboard/approvals'}
                    advanceToNext={fromApprovals && canShowApproverActions}
                    className="min-h-[44px] sm:min-h-0 bg-green-600 text-white px-4 py-2.5 rounded-lg font-semibold hover:bg-green-700 transition-colors flex items-center justify-center gap-2"
                  >
                    <>
                      <CheckCircle className="h-4 w-4 shrink-0" />
                      Approve
                    </>
                  </ApproveTimesheetButton>
                  <Link
                    href={`/dashboard/approvals/${timesheet.id}/reject-form`}
                    className="inline-flex items-center justify-center min-h-[44px] sm:min-h-0 gap-2 bg-red-600 text-white px-4 py-2.5 rounded-lg font-semibold hover:bg-red-700 transition-colors"
                  >
                    <XCircle className="h-4 w-4 shrink-0" />
                    Reject
                  </Link>
                </>
              )}
              {timesheet.status === 'approved' && canShowApproverActions && (
                <Link
                  href={`/dashboard/approvals/${timesheet.id}/reject-form`}
                  className="inline-flex items-center justify-center min-h-[44px] sm:min-h-0 gap-2 bg-red-600 text-white px-4 py-2.5 rounded-lg font-semibold hover:bg-red-700 transition-colors"
                >
                  <XCircle className="h-4 w-4 shrink-0" />
                  Reject (reopen for edit)
                </Link>
              )}
              {showConfirmReceipt && <ConfirmReceiptButton timesheetId={timesheet.id} />}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
