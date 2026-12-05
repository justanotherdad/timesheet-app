import type { RejectionSnapshot } from '@/lib/timesheet-rejection-diff'

export type UserRole = 'employee' | 'supervisor' | 'manager' | 'admin' | 'super_admin' | 'client'

export type BulletinAudience = 'employee' | 'client'

export type EmployeeType = 'internal' | 'external'

export interface User {
  id: string
  email: string
  name: string
  role: UserRole
  employee_type?: EmployeeType
  /** Optional payroll/HR employee identifier; emitted in the payroll export. */
  employee_id?: string | null
  active?: boolean
  reports_to_id?: string
  supervisor_id?: string
  manager_id?: string
  final_approver_id?: string
  created_at: string
  updated_at: string
}

// Weekly timesheet (one per week per user)
export interface WeeklyTimesheet {
  id: string
  user_id: string
  week_ending: string // ISO date string (Sunday)
  week_starting: string // ISO date string (Monday)
  /** Incremented each time status becomes approved (confirmations tie to this). */
  approval_confirmation_sequence?: number
  status: 'draft' | 'submitted' | 'approved' | 'rejected'
  submitted_at?: string
  approved_by_id?: string
  approved_at?: string
  rejected_by_id?: string
  rejected_at?: string
  rejection_reason?: string
  /** Sheet contents at the moment of rejection. Cleared with the rejection note. */
  rejection_snapshot?: RejectionSnapshot | null
  employee_signed_at?: string
  /** Free-text notes added by the employee at the bottom of the timesheet. */
  notes?: string | null
  created_at: string
  updated_at: string
}

// Billable time entry (multiple per timesheet)
export interface TimesheetEntry {
  id: string
  timesheet_id: string
  client_project_id?: string // References sites table
  po_id?: string // References purchase_orders table
  task_description: string
  mon_hours: number
  tue_hours: number
  wed_hours: number
  thu_hours: number
  fri_hours: number
  sat_hours: number
  sun_hours: number
  total_hours: number // Calculated field
  created_at: string
  updated_at: string
}

// Unbillable time entry
export interface TimesheetUnbillable {
  id: string
  timesheet_id: string
  description: 'HOLIDAY' | 'INTERNAL' | 'PTO'
  /** Free-text detail next to the type (Holiday / Internal / PTO) */
  notes?: string | null
  mon_hours: number
  tue_hours: number
  wed_hours: number
  thu_hours: number
  fri_hours: number
  sat_hours: number
  sun_hours: number
  total_hours: number // Calculated field
  created_at: string
  updated_at: string
}

export interface Site {
  id: string
  name: string
  code?: string
  created_at: string
  updated_at: string
}

export interface PurchaseOrder {
  id: string
  po_number: string
  description?: string
  manager_id?: string // PO assigned to manager
  created_at: string
  updated_at: string
}

export interface System {
  id: string
  name: string
  code?: string
  created_at: string
  updated_at: string
}

export interface Activity {
  id: string
  name: string
  code?: string
  created_at: string
  updated_at: string
}

export interface Deliverable {
  id: string
  name: string
  code?: string
  created_at: string
  updated_at: string
}

export interface TimesheetSignature {
  id: string
  timesheet_id: string
  signer_id: string
  signer_role: 'client' | 'budget_approver' | 'supervisor' | 'manager' | 'final_approver'
  signer_name?: string // Snapshot of signer name at approval time (doesn't change if profile is updated)
  signed_at: string
  signature_data?: string // For storing signature image/data
}

export type PtoRequestStatus = 'pending' | 'approved' | 'denied' | 'cancelled'

/** Employee leave request (PTO, vacation, bereavement, etc.). */
export interface PtoRequest {
  id: string
  user_id: string
  leave_type: string
  start_date: string
  end_date: string
  hours_per_day: number
  notes?: string | null
  /** Whether the employee marked the client-acknowledged checkbox. */
  client_acknowledged?: boolean
  status: PtoRequestStatus
  submitted_at: string
  reviewed_by_id?: string | null
  reviewed_at?: string | null
  /** Note from the reviewer. Required on deny, optional on approve. Older denials used denial_reason. */
  reviewer_note?: string | null
  denial_reason?: string | null
  /** Set when the employee opens Request PTO after an approval or denial. */
  decision_seen_at?: string | null
  cancelled_at?: string | null
  created_at: string
  updated_at: string
}

/** Dashboard Bulletin Board post (rich HTML body). */
export interface BulletinPost {
  id: string
  title: string
  body_html: string
  author_id?: string | null
  author_name?: string | null
  /** Separate feeds: employee vs client (never shared). */
  audience: BulletinAudience
  is_pinned: boolean
  /** Set when an admin archives the post. Null means it is on its live feed. */
  archived_at?: string | null
  deleted_at?: string | null
  created_at: string
  updated_at: string
}
