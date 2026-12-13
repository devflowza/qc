/**
 * Access levels and the permission matrix.
 *
 * This table is the single source of truth: the API checks it on every
 * request, the navigation is built from it, and the "Access levels" screen
 * prints it. It reproduces the matrix in the proposal (section 5); the rows
 * marked `addition` were added during the build and are to be confirmed with
 * the MSM QC team.
 */

export const ROLES = ['admin', 'qc_manager', 'inspector', 'production', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrator',
  qc_manager: 'QC Manager',
  inspector: 'QC Inspector',
  production: 'Production / Planner',
  viewer: 'Viewer (Management)',
};

export const ROLE_SHORT_LABELS: Record<Role, string> = {
  admin: 'Admin',
  qc_manager: 'QC Manager',
  inspector: 'Inspector',
  production: 'Production',
  viewer: 'Viewer',
};

export const ROLE_RESPONSIBILITIES: Record<Role, string> = {
  admin:
    'Create and manage users, assign access levels, reset passwords, manage system settings and access all records and audit logs.',
  qc_manager:
    'Approve tolerance limits, manage master data, review inspections and reports, and correct inspection decisions with a recorded reason.',
  inspector:
    'Record in-process profile checks and final inspections, flag items for follow-up, provide feedback to Production and access inspection records.',
  production:
    'Create and update production plans and view QC alerts and feedback. Cannot enter or modify inspection results.',
  viewer: 'Read-only access to reports, statistics and traceability information.',
};

/** none = no access, view = read only, full = read and write. */
export type Level = 'none' | 'view' | 'full';
const RANK: Record<Level, number> = { none: 0, view: 1, full: 2 };

export type PermissionKey =
  | 'users'
  | 'masterData'
  | 'approveLimits'
  | 'plans'
  | 'hotInspection'
  | 'finalInspection'
  | 'correctDecision'
  | 'reviewInspections'
  | 'feedback'
  | 'acknowledgeAlerts'
  | 'reports'
  | 'traceability'
  | 'audit'
  | 'settings';

type Row = { label: string; addition?: boolean; note?: string } & Record<Role, Level>;

const row = (
  label: string,
  admin: Level,
  qc_manager: Level,
  inspector: Level,
  production: Level,
  viewer: Level,
  extra: { addition?: boolean; note?: string } = {},
): Row => ({ label, admin, qc_manager, inspector, production, viewer, ...extra });

export const PERMISSION_MATRIX: Record<PermissionKey, Row> = {
  users: row('Manage Users & Access Levels', 'full', 'none', 'none', 'none', 'none'),
  masterData: row('Master Data Management', 'full', 'full', 'view', 'view', 'none'),
  approveLimits: row('Approve Tolerance Limits', 'none', 'full', 'none', 'none', 'none'),
  plans: row('Production Plans', 'full', 'full', 'view', 'full', 'view'),
  hotInspection: row('In-Process Inspection', 'view', 'full', 'full', 'view', 'view'),
  finalInspection: row('Final Inspection', 'view', 'full', 'full', 'none', 'view'),
  correctDecision: row('Correct Inspection Decision', 'none', 'full', 'none', 'none', 'none'),
  reviewInspections: row('Review Inspections', 'none', 'full', 'none', 'none', 'none', {
    addition: true,
    note: 'Workflow step 5: the QC Manager marks entries as reviewed.',
  }),
  feedback: row('Feedback to Production', 'none', 'full', 'full', 'view', 'none'),
  acknowledgeAlerts: row('Acknowledge QC Alerts', 'none', 'none', 'none', 'full', 'none', {
    addition: true,
    note: 'Production confirms that an alert was seen and records the action taken. It does not change any inspection result.',
  }),
  reports: row('Reports & Exports', 'full', 'full', 'full', 'full', 'full'),
  traceability: row('Traceability Search', 'full', 'full', 'full', 'full', 'full'),
  audit: row('Audit Log', 'full', 'full', 'none', 'none', 'none'),
  settings: row('System Settings & Backups', 'full', 'none', 'none', 'none', 'none', {
    addition: true,
    note: 'From the Administrator responsibilities in section 5.',
  }),
};

export const PERMISSION_KEYS = Object.keys(PERMISSION_MATRIX) as PermissionKey[];

export const levelOf = (role: Role, key: PermissionKey): Level => PERMISSION_MATRIX[key][role];

/** True when the role holds at least the requested level for a function. */
export const can = (role: Role | null | undefined, key: PermissionKey, level: Exclude<Level, 'none'> = 'view'): boolean =>
  Boolean(role) && RANK[levelOf(role as Role, key)] >= RANK[level];

/** Every level a role holds, sent to the browser to build navigation and buttons. */
export function permissionsFor(role: Role): Record<PermissionKey, Level> {
  return Object.fromEntries(PERMISSION_KEYS.map((key) => [key, levelOf(role, key)])) as Record<PermissionKey, Level>;
}

export const isRole = (value: unknown): value is Role => ROLES.includes(value as Role);
