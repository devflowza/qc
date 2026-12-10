/** Initial schema of the MSM QC Inspection System (PostgreSQL 15 or later, no extensions). */
export const id = '0001_initial';

export const sql = /* sql */ `
-- ---------------------------------------------------------------- users and sessions

create table app_user (
  seq bigint generated always as identity,
  id text primary key,
  username text not null,
  full_name text not null,
  initials text not null default '',
  role text not null check (role in ('admin', 'qc_manager', 'inspector', 'production', 'viewer')),
  active boolean not null default true,
  must_change_password boolean not null default false,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  password_changed_at timestamptz not null,
  password_hash text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  version integer not null default 1
);
create unique index app_user_username_key on app_user (lower(btrim(username)));
comment on table app_user is 'Individual user accounts. password_hash holds a salted scrypt hash, never the password.';

create table session (
  id text primary key,
  token_hash text not null unique,
  user_id text not null references app_user (id) on delete cascade,
  created_at timestamptz not null,
  last_seen_at timestamptz not null,
  expires_at timestamptz not null,
  ip text not null default '',
  user_agent text not null default '',
  revoked_at timestamptz
);
create index session_user_idx on session (user_id);
create index session_expires_idx on session (expires_at);
comment on table session is 'Sign-in sessions. Only the SHA-256 of the session token is stored.';

create table login_attempt (
  seq bigint generated always as identity primary key,
  attempted_at timestamptz not null,
  username text not null,
  ip text not null,
  success boolean not null
);
create index login_attempt_ip_idx on login_attempt (ip, attempted_at);
create index login_attempt_at_idx on login_attempt (attempted_at);

-- ---------------------------------------------------------------- configuration

create table setting (
  id boolean primary key default true check (id),
  doc jsonb not null,
  updated_at timestamptz not null default now()
);
comment on table setting is 'System settings as one JSON document (single row).';

create table counter (
  name text primary key,
  value bigint not null
);
comment on table counter is 'Running numbers: inspection record numbers and limit set codes.';

-- ---------------------------------------------------------------- master data

create table section (
  seq bigint generated always as identity,
  id text primary key,
  designation text not null,
  family text not null default '',
  catalogue text not null check (catalogue in ('msm', 'en10365', 'custom')),
  table_code integer,
  dims double precision[] not null default '{}',
  reference text not null default '',
  active boolean not null default true,
  created_by_name text not null default '',
  created_at timestamptz not null,
  updated_at timestamptz not null,
  version integer not null default 1
);
create unique index section_designation_key on section (lower(btrim(designation)));

create table grade (
  seq bigint generated always as identity,
  id text primary key,
  name text not null,
  standard text not null default '',
  yield_min double precision,
  tensile_min double precision,
  tensile_max double precision,
  notes text not null default '',
  active boolean not null default true,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  version integer not null default 1
);
create unique index grade_name_key on grade (lower(btrim(name)));

create table defect (
  seq bigint generated always as identity,
  id text primary key,
  name text not null,
  unit text not null default '',
  category text not null default 'Other',
  builtin boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  version integer not null default 1
);
create unique index defect_name_key on defect (lower(btrim(name)));

-- ---------------------------------------------------------------- inspection limits (versioned)

create table limit_set (
  seq bigint generated always as identity,
  id text primary key,
  code text not null,
  version_no integer not null,
  stage text not null check (stage in ('hot', 'final')),
  section text not null,
  standard text not null default '',
  revision text not null default '',
  clause text not null default '',
  status text not null check (status in ('draft', 'pending', 'approved', 'rejected', 'superseded', 'retired')),
  notes text not null default '',
  created_by text not null default '',
  created_by_name text not null default '',
  created_at timestamptz not null,
  submitted_by_name text not null default '',
  submitted_at timestamptz,
  decided_by text,
  decided_by_name text not null default '',
  decided_at timestamptz,
  decision_note text not null default '',
  supersedes_id text,
  updated_at timestamptz not null,
  version integer not null default 1
);
create unique index limit_set_code_version_key on limit_set (lower(btrim(code)), version_no);
create index limit_set_lookup_idx on limit_set (section, stage, status);
comment on table limit_set is 'One row per version of a QC-defined limit set. Approved versions are never edited.';

create table limit_check (
  limit_set_id text not null references limit_set (id) on delete cascade,
  pos integer not null,
  name text not null,
  unit text not null default '',
  nominal double precision,
  min_value double precision,
  max_value double precision,
  extra jsonb not null default '{}',
  primary key (limit_set_id, pos)
);

-- ---------------------------------------------------------------- production plans

create table plan (
  seq bigint generated always as identity,
  id text primary key,
  plan_no text not null,
  plan_date date not null,
  shift text not null default '',
  prepared_by text not null default '',
  remarks text not null default '',
  status text not null check (status in ('planned', 'rolling', 'completed', 'cancelled')),
  created_by text not null default '',
  created_at timestamptz not null,
  updated_at timestamptz not null,
  version integer not null default 1
);
create unique index plan_no_key on plan (lower(btrim(plan_no)));
create index plan_date_idx on plan (plan_date);

create table plan_line (
  plan_id text not null references plan (id) on delete cascade,
  id text not null,
  pos integer not null,
  line_no integer not null,
  section text not null,
  grade text not null,
  heat text not null default '',
  blooms integer not null default 0,
  primary key (plan_id, id),
  constraint plan_line_pos_key unique (plan_id, pos)
);
create index plan_line_section_idx on plan_line (section);
create index plan_line_grade_idx on plan_line (grade);

-- ---------------------------------------------------------------- inspections

create table inspection (
  seq bigint generated always as identity,
  id text primary key,
  record_no text not null,
  client_ref text not null default '',
  stage text not null check (stage in ('hot', 'final')),
  plan_id text references plan (id),
  plan_no text not null default '',
  plan_line text not null default '',
  plan_line_id text,
  inspection_date date not null,
  shift text not null default '',
  inspection_time text not null default '',
  location text not null default '',
  inspector text not null default '',
  inspector_id text not null default '',
  heat text not null default '',
  section text not null default '',
  grade text not null default '',
  instruments text not null default '',
  report_no text not null default '',
  bloom text not null default '',
  sample text not null default '',
  raise_alert boolean not null default false,
  basis text not null default '',
  feedback text not null default '',
  recipient text not null default '',
  feedback_time text not null default '',
  entry_mode text not null default '',
  bundle text not null default '',
  sampling text not null default '',
  inspected_pieces integer,
  ordered text not null default '',
  length_mode text not null default '',
  alert_review text not null default '',
  total integer,
  limits jsonb,
  limit_set_id text references limit_set (id),
  has_counts boolean not null default false,
  has_issue boolean not null default false,
  issue_text text not null default '',
  alert_status text not null default 'none' check (alert_status in ('none', 'open', 'acknowledged', 'closed')),
  ack_by_name text not null default '',
  ack_at timestamptz,
  ack_note text not null default '',
  closed_by_name text not null default '',
  closed_at timestamptz,
  close_note text not null default '',
  review_status text not null default 'submitted' check (review_status in ('submitted', 'reviewed')),
  reviewed_by_name text not null default '',
  reviewed_at timestamptz,
  review_note text not null default '',
  correction_count integer not null default 0,
  submitted_by text not null default '',
  saved_at timestamptz not null,
  constraint inspection_record_no_key unique (record_no),
  constraint inspection_plan_line_fk foreign key (plan_id, plan_line_id)
    references plan_line (plan_id, id) on delete set null (plan_line_id)
);
create unique index inspection_client_ref_key on inspection (client_ref) where client_ref <> '';
create index inspection_saved_idx on inspection (saved_at desc, record_no collate "C" desc);
create index inspection_date_idx on inspection (inspection_date, stage);
create index inspection_plan_idx on inspection (lower(btrim(plan_no)));
create index inspection_section_idx on inspection (section, grade);
create index inspection_heat_idx on inspection (lower(heat));
create index inspection_bloom_idx on inspection (lower(bloom));
create index inspection_alert_idx on inspection (alert_status) where has_issue;
create index inspection_limit_set_idx on inspection (limit_set_id) where limit_set_id is not null;
comment on table inspection is 'Hot-saw profile checks (HS-) and final piece inspections (FI-). limits is the limit set as it stood when the entry was saved.';
comment on column inspection.limit_set_id is 'The QC limit set version the entry was judged against; null for supplied-standard limits.';

create table inspection_piece (
  inspection_id text not null references inspection (id) on delete cascade,
  pk text not null,
  pos integer not null,
  piece_id text not null default '',
  bar text not null default '',
  surface text not null default '',
  decision text not null default '',
  reason text not null default '',
  remarks text not null default '',
  defect_id text,
  defect_name text not null default '',
  defect_unit text not null default '',
  defect_value double precision,
  original_decision text,
  primary key (inspection_id, pk),
  constraint inspection_piece_pos_key unique (inspection_id, pos)
);
create index inspection_piece_id_idx on inspection_piece (lower(piece_id));
create index inspection_piece_bar_idx on inspection_piece (lower(bar));
comment on table inspection_piece is 'One row per cut piece (final) or hot-saw sample (hot). piece_id is the cut piece or sample ID, bar the parent rolled bar.';

create table measurement (
  inspection_id text not null,
  piece_pk text not null,
  pos integer not null,
  name text not null,
  unit text not null default '',
  nominal double precision,
  min_value double precision,
  max_value double precision,
  actual text not null default '',
  actual_value double precision,
  status text not null default '',
  extra jsonb not null default '{}',
  primary key (inspection_id, piece_pk, pos),
  constraint measurement_piece_fk foreign key (inspection_id, piece_pk)
    references inspection_piece (inspection_id, pk) on delete cascade
);
comment on table measurement is 'One row per reading, with the limits it was judged against. actual is the reading as entered; actual_value the same as a number.';

create table disposition_count (
  inspection_id text not null references inspection (id) on delete cascade,
  pk text not null,
  pos integer not null,
  decision text not null,
  bundles integer not null default 0,
  pieces integer not null default 0,
  remarks text not null default '',
  defect_id text,
  defect_name text not null default '',
  defect_unit text not null default '',
  defect_value double precision,
  original_decision text,
  primary key (inspection_id, pk)
);
comment on table disposition_count is 'Totals by decision for final inspections entered as bundle or piece counts.';

create table inspection_alert_link (
  final_id text not null references inspection (id) on delete cascade,
  pos integer not null,
  hot_id text not null references inspection (id),
  primary key (final_id, pos)
);
create index inspection_alert_link_hot_idx on inspection_alert_link (hot_id);
comment on table inspection_alert_link is 'Hot-saw alerts that a final inspection entry cross-checked.';

create table decision_correction (
  seq bigint generated always as identity,
  id text primary key,
  inspection_id text not null references inspection (id) on delete cascade,
  piece_pk text,
  count_pk text,
  target text not null default '',
  old_decision text not null default '',
  new_decision text not null default '',
  old_reason text not null default '',
  new_reason text not null default '',
  old_remarks text not null default '',
  new_remarks text not null default '',
  correction_reason text not null default '',
  corrected_by text not null default '',
  corrected_by_name text not null default '',
  corrected_at timestamptz not null,
  constraint decision_correction_piece_fk foreign key (inspection_id, piece_pk)
    references inspection_piece (inspection_id, pk)
);
create index decision_correction_inspection_idx on decision_correction (inspection_id, seq);

-- ---------------------------------------------------------------- audit log (append-only)

create table audit_log (
  seq bigint generated always as identity,
  id text primary key,
  occurred_at timestamptz not null,
  user_id text,
  username text not null default '',
  user_name text not null default '',
  role text not null default '',
  action text not null,
  entity_type text not null default '',
  entity_id text not null default '',
  entity_label text not null default '',
  summary text not null default '',
  before_value jsonb,
  after_value jsonb,
  ip text not null default ''
);
create unique index audit_log_seq_key on audit_log (seq);
create index audit_log_at_idx on audit_log (occurred_at);
create index audit_log_entity_idx on audit_log (entity_type, entity_id);
create index audit_log_action_idx on audit_log (action);
comment on table audit_log is 'Who did what and when, with previous and updated values. Rows can be added but never changed or removed.';

create function audit_log_append_only() returns trigger language plpgsql as $fn$
begin
  raise exception 'audit_log is append-only: % is not allowed', tg_op;
end;
$fn$;

create trigger audit_log_no_change before update or delete on audit_log
  for each row execute function audit_log_append_only();
create trigger audit_log_no_truncate before truncate on audit_log
  for each statement execute function audit_log_append_only();

-- ---------------------------------------------------------------- backups

create table backup_run (
  seq bigint generated always as identity,
  id text primary key,
  started_at timestamptz not null,
  finished_at timestamptz,
  file_name text not null default '',
  size_bytes bigint,
  status text not null check (status in ('ok', 'failed', 'running')),
  message text not null default ''
);
create index backup_run_started_idx on backup_run (started_at);
comment on table backup_run is 'One row per database backup, written by the backup job (deploy/backup/backup.sh).';
`;
