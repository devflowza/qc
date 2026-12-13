# Administrator guide

For the Administrator and the QC Manager of the MSM QC Inspection System. Text
in **bold** is what the screen shows. Everyday use of the entry, report and
traceability screens is in the [user guide](user-guide.md); installation,
backups and security are in the [deployment guide](deployment.md),
[backup and restore](backup-restore.md) and [security](security.md).

## 1. Who does what

| Task | Administrator | QC Manager |
| --- | --- | --- |
| Users, access levels, password resets (**Users**) | ✓ | – |
| System settings, database and backup status (**Settings**) | ✓ | – |
| Sections, grades, defects, pick-lists (**Master data**) | ✓ | ✓ |
| Draft inspection limits and submit them | ✓ | ✓ |
| Approve, reject or retire inspection limits | – | ✓ |
| Mark inspection entries reviewed, correct a decision | – | ✓ |
| Record inspections | – | ✓ |
| Rolling plans | ✓ | ✓ |
| **Audit log** | ✓ | ✓ |

The Administrator reads inspection entries and reports but cannot record,
review or correct them, and does not see **Alerts & feedback**. The full table
for all five levels is on screen under **Administration**, **Access matrix**
and in [security](security.md).

## 2. Users and access levels

**Administration**, **Users** (Administrator only). Each person gets their own
account; accounts are never shared.

### Add a user

1. Select **Add user**.
2. Enter the **Username**: 3 to 32 letters, numbers, dots, dashes or
   underscores, starting with a letter or number. It is stored in lower case
   and cannot be changed later.
3. Enter the **Full name** as it should appear on entries and reports, and
   optionally the **Initials** (up to 6 characters; left empty, the
   system takes the first letters of the name). The initials are shown in the
   users list.
4. Choose the **Access level**. The note under the fields states what the
   level is responsible for.
5. Type a **Temporary password** that meets the password rule printed under
   the field, and select **Create user**.
6. Give the username and the temporary password to the person by a safe
   route. At the first sign-in the system makes them choose their own
   password before anything else.

### Everyday actions

| Button | Effect |
| --- | --- |
| **Change** | Change the full name, initials or access level, or untick **Account active**. Changing the level or deactivating signs the user out at once |
| **Reset password** | Set a **New temporary password**. The user must replace it at the next sign-in; the account is also unlocked and the user's other sessions end |
| **Unlock** | Shown while an account is locked after failed sign-ins. Lets the user try again without waiting |
| **Deactivate** / **Activate** | A deactivated user is signed out and can no longer sign in. Past entries and the audit trail stay as they are |

The **Status** column shows **Active**, **Temporary password** (not yet
replaced), **Locked** or **Deactivated**; **Last sign-in** shows **Never** for
an account that was not used yet.

Rules the system enforces:

- Accounts are deactivated, not deleted, so that past entries keep their
  author. A username is never reused.
- You cannot change your own level or deactivate your own account; another
  administrator must do it.
- At least one active Administrator must remain.

### The five access levels

| Level | Responsibilities (as shown on screen) |
| --- | --- |
| **Administrator** | Create and manage users, assign access levels, reset passwords, manage system settings and access all records and audit logs. |
| **QC Manager** | Approve tolerance limits, manage master data, review inspections and reports, and correct inspection decisions with a recorded reason. |
| **QC Inspector** | Record in-process profile checks and final inspections, flag items for follow-up, provide feedback to Production and access inspection records. |
| **Production / Planner** | Create and update production plans and view QC alerts and feedback. Cannot enter or modify inspection results. |
| **Viewer (Management)** | Read-only access to reports, statistics and traceability information. |

## 3. Master data

**Master data** is changed by the QC Manager and the Administrator. QC
Inspectors and Production / Planner can read it. Every change is written to
the audit log.

### Section master

The system starts with 880 section designations: 450 from the **AJSP MSM
catalogue** and 430 **Other EN 10365 sections**.

- **Add a section.** Enter the **Section designation**, **Product family** and
  **Drawing / catalogue reference** and select **Add section**. **Registered
  by** is your name. A section added this way has no built-in limits: add its
  limit sets under **Inspection limits** before it is inspected.
- **Manually added sections** can be changed (**Change**: product family and
  reference only; the designation is fixed once registered), hidden (**Hide**
  / **Show**) or deleted (**Delete**, only while no plan, inspection or limit
  set uses the section).
- **Section availability** lists every designation with filters for **Product
  family**, **Source** and **Find a designation**. **Hide** takes a section out
  of the pick-lists of the plan and inspection screens without touching past
  records; **Show** brings it back. Catalogue sections cannot be deleted.
- The columns **Hot-saw profile** and **Final inspection** state which limits
  exist for each stage:

| Text | Meaning |
| --- | --- |
| A standard, for example **EN 10034** | Limits are computed from the supplied standard |
| **(straightness limit required)** | The standard gives no straightness limit for this section: a QC limit set must supply it |
| **QC limit set available** | An approved QC limit set exists |
| **QC limit set in preparation** | A draft or a version awaiting approval exists |
| **QC limit set required** | No standard rule and no approved set: entries can only be saved with limits pending, and never as Prime |

### Grade master

19 grades are supplied. **Add grade** opens **Grade name**, **Product
standard**, **Minimum yield strength (MPa)**, **Minimum tensile strength
(MPa)**, **Maximum tensile strength (MPa)** and **Notes**. The strength values
are reference information; they are not used to judge inspections. Untick
**Offered in pick-lists** to withdraw a grade without deleting it. A grade
that plans or inspections use cannot be renamed or deleted. A grade typed as
**Other grade…** on a plan or an entry is added here automatically, with a
note saying where it came from: complete or deactivate it as needed.

### Defect master

22 defects are supplied (**Starting list**). To add one enter the **Defect
name**, the **Measurement unit, if applicable** and the **Category** (Shape,
Dimensional, Surface, End, Identification, Other) and select **Add defect**.
**Deactivate** / **Activate** controls whether a defect is offered on the
entry screens. Only defects **Added by QC** can be deleted; defects from the
starting list keep their name. Past inspections keep the defect they recorded.

### Shifts, locations & instruments

Three lists, one entry per line: **Shifts** (supplied: A, B, C), **Inspection
locations** (supplied: Hot saw, Cooling bed, Cold saw, Straightener,
Inspection bed, Bundling / dispatch) and **Measuring instruments** (empty at
first; suggested while typing **Instrument IDs** on the entry screens). Select
**Save pick-lists**. Shifts and locations need at least one entry each; a list
holds at most 60 entries. Past entries keep the value they were saved with.
The entry screens preselect **Hot saw** and **Cold saw** while those two
locations are in the list.

## 4. Inspection limits

**Master data**, **Inspection limits**.

### Two kinds of limits

- **Limits from the supplied standards** are built in and need no approval:
  EN 10034:1993 for I and H sections, EN 10279:2000 for channels and ASTM
  A6/A6M for W shapes. On the entry screens they appear with **Verified by
  Supplied standard**. There is no built-in rule for, among others, angles,
  rounds, flats, rails, HLZ sections and sections added by QC.
- **QC limit sets** are entered here for one section and one stage, from the
  approved standard or drawing. They are version-controlled and are offered
  on the entry screens only after the QC Manager has approved them. The
  approver's name is recorded as **Verified by** on every inspection judged
  against the set.

Each inspection keeps its own copy of the limits it was judged against, so a
later version never changes past results.

### Life of a limit set

| Status | Meaning | What can be done | By whom |
| --- | --- | --- | --- |
| **Draft** | Being prepared | **Change**, **Submit for approval**, **Approve**, **Delete** | Change, submit, delete: Administrator or QC Manager. Approve: QC Manager |
| **Awaiting approval** | Submitted | **Approve**, **Reject** (with a reason) | QC Manager |
| **Rejected** | Returned to its author with the reason | **Change** (it becomes a draft again), **Delete** | Administrator or QC Manager |
| **Approved** | Offered on the entry screens | **Create new version**, **Retire** (with a reason) | New version: Administrator or QC Manager. Retire: QC Manager |
| **Superseded** | Replaced by a newer approved version | Kept for the record | – |
| **Retired** | Withdrawn without replacement | Kept for the record | – |

### Enter a new set

1. In **New limit set** choose the **Stage** and the **Section designation**.
2. Enter the **Standard / drawing**, **Edition / revision** and **Clause /
   table reference**. **Verified by** is filled in at approval.
3. Fill the table: **Characteristic**, **Unit**, **Nominal**, **Minimum**,
   **Maximum**. Every row needs a name, a unit and at least one limit; a
   one-sided limit leaves the other side empty. Names must be unique within
   the set. **Add characteristic** adds a row, **Remove** deletes one. Where
   the supplied standard has limits for the section, **Start from the
   standard limits** fills the table with them as a starting point.
4. Optionally add **Notes for the approver**.
5. **Save draft** keeps it for later. The Administrator selects **Submit for
   approval**; the QC Manager selects **Save verified set**, which saves and
   approves in one step.

Each set gets a code such as `LS-0001` and starts at version 1.

### Approve, reject, revise, retire

- **Approve** (QC Manager) opens **Approve limits** with an optional
  **Approval note**. From that moment the set is offered on the entry screens
  and an earlier approved version of the same set becomes **Superseded**.
- **Reject** (QC Manager) needs a **Reason for rejecting**. The author changes
  the set and submits it again, or deletes it.
- Approved versions are never edited. **Create new version** copies the
  approved version into a new draft with the next version number; its section
  and stage are fixed. The approved version stays in use until the new one is
  approved. A set can have only one version in preparation at a time.
- **Retire** (QC Manager) needs a **Reason for retiring** and withdraws the
  set from the entry screens.
- **Delete** removes a draft or a rejected version, never one that was
  approved. A version awaiting approval must be rejected before it can be
  deleted.

**Show** filters the list under **Saved limit sets**: **In use and in
preparation**, **Awaiting approval**, **Approved**, **Drafts**, **Superseded,
retired and rejected** or **All versions**. The note at the top of the screen
and the dashboard tile **Limit sets awaiting approval** show how many versions
wait for the QC Manager.

### What inspectors see

On an entry screen, **Verified limit set** offers the approved QC limit sets
for the selected section and stage and, where it exists, the supplied
standard. The system preselects the supplied standard when it covers the
section completely; otherwise the QC limit set if exactly one is approved. An
approved QC limit set therefore does not replace the standard by itself where
both exist: the inspector chooses. With no limits selected (**Limits
pending**) readings are stored without a result and no piece can be **Prime**.

## 5. Review and correction by the QC Manager

Open an entry from the **Dashboard**, from **Register & reports** (view
**Detail**, list **Entries**) or from **Traceability**.

**Review.** Select **Mark reviewed**, add a **Review note** if wanted and
select **Mark reviewed** again. The entry then shows **Reviewed by** and your
name. An entry is reviewed once. To find the work waiting, set **Follow-up**
to **Awaiting QC Manager review** in the register; the dashboard tile
**Entries awaiting QC Manager review** counts the same for the chosen period.

**Correct a decision.** Inspection entries cannot be edited or deleted. A
wrong decision is corrected like this:

1. Open the entry and select **Correct decision**.
2. For a piece-by-piece entry choose the **Piece** (when there are several),
   the **Corrected decision** and its **Reason**, and adjust **Remarks on the
   piece** if needed. For an entry made as totals, change the counts and the
   **Reason / remarks** per decision.
3. Enter the **Reason for the correction**, for example a re-inspection
   result, a customer concession reference or an entry error. It is
   mandatory.
4. Select **Save correction**.

What the system does with a correction:

- The inspector's original decision stays on record and is shown beside the
  corrected one. The table **Decision corrections** on the entry lists who
  corrected what, when and why, and the entry carries the label **Decision
  corrected**.
- The correction is written to the audit log with the values before and
  after, and the Detail CSV has a column with the original decision.
- The reason rules of the entry screens apply (a reason for every decision
  other than Prime, remarks for **Other**). **Refinish** can be chosen only
  for a piece that has a recorded defect with its measured value.
- The corrected decision is not checked against the readings. Releasing a
  piece as **Prime** although a reading is outside limits is therefore
  possible; the reason for the correction is the record of why.
- Correcting a hot-saw sample to a decision other than **Prime** raises a
  profile alert if the sample had none.
- A reviewed entry can still be corrected.

## 6. System settings

**Administration**, **Settings** (Administrator only). Select **Save
settings** after a change; the change is written to the audit log.

| Setting | As installed | Allowed | Effect |
| --- | --- | --- | --- |
| **Organisation name** | Al Jazeera Steel Products | Up to 80 characters | Header of every screen and of printed reports |
| **Mill or unit** | Medium Sections Mill | Up to 80 characters, may be empty | Header, beside the organisation name |
| **System title** | QC Inspection System | Up to 60 characters | Title at the top of the menu |
| **Plant time zone** | Asia/Muscat | A valid zone name | "Today", the preset date and time of entries, daily reports and all displayed times follow this zone |
| **Automatic sign-out after (minutes idle)** | 30 | 5 to 240 | A user who does not touch the screen is signed out, with a warning one minute before |
| **Longest session (hours)** | 12 | 1 to 24 | A session ends after this time even when in use. Applies to sign-ins after the change |
| **Minimum password length** | 10 | 8 to 64 | Applies to passwords set after the change |
| **Password needs upper and lower case letters** | On | On / off | As above |
| **Password needs a digit** | On | On / off | As above |
| **Password needs a symbol** | Off | On / off | As above |
| **Failed sign-ins before lockout** | 5 | 3 to 20 | Wrong passwords in a row before the account is locked |
| **Lockout duration (minutes)** | 15 | 1 to 1440 | How long a locked account stays locked unless an administrator unlocks it |
| **Most entries in one report** | 5000 | 500 to 20000 | Upper limit for one register report, CSV file or dashboard period. Larger reports need narrower dates |

The sign-in page, the top of the menu on every screen and printed reports show the
three name fields above.

### Database and backups

The lower panel shows the number of **Users**, **Sections**, **Rolling
plans**, **Inspection entries**, **Pieces and samples**, **Measurements** and
**Audit entries**, the **Database size**, and under **Automatic daily
backups** the last successful backup and the most recent runs with their
result (**Completed**, **Failed**, **Running**).

- Look at this panel regularly. **No successful backup has been recorded yet.
  Check the backup service of the server.** or a **Failed** run needs IT; see
  "When the last backup failed" in [backup and restore](backup-restore.md).
- The system does not send a message when a backup fails. The panel is the
  place to see it.
- Backups are stored on the server until IT sets up a copy to another machine;
  see "Copy the backups off the machine" in the same document. Restoring is
  done by IT from the server console and is described there too.

## 7. Audit log

**Administration**, **Audit log** (Administrator and QC Manager). Entries
cannot be edited or deleted, by anyone, on the screen or through the
application's database account.

Recorded, each with date and time, user and level, the record concerned, a
description and the network address:

| **Action** | When |
| --- | --- |
| **Signed in**, **Signed out**, **Failed sign-in**, **Account locked** | Every sign-in, sign-out and failed attempt |
| **Password changed**, **Password reset** | By the user, by an administrator or from the server console |
| **Created**, **Modified**, **Deleted** | Users, sections, grades, defects, pick-lists, settings, rolling plans, limit sets; every inspection entry saved |
| **Submitted for approval**, **Approved**, **Rejected**, **Retired** | Inspection limits |
| **Acknowledged**, **Closed** | Profile alerts |
| **Reviewed**, **Decision corrected** | QC Manager review and correction |
| **Exported** | Every CSV download, with the view and filters used |

Reading a screen and printing are not recorded.

Filters: **User** (part of a username or name), **Action**, **Record type**
(**Inspection**, **Rolling plan**, **Inspection limits**, **Section**,
**Grade**, **Defect**, **User**, **Sign-in**, **Settings**, **Report
export**), **Search** (a record number or part of the description), **From
date** and **To date**. Select **Show**. The newest entries come first, 50 to
a page; **Older** and **Newer** move between pages. Select a row to see the
values **Before** and **After** the change.

## 8. Access matrix

**Administration**, **Access matrix** is open to every user. It prints the
permission table the system checks on every request (**✓** full access,
**View** read only, **–** no access) and the responsibilities of each level.
The table is part of the software: it is not changed on screen. A change to
it is a software change to agree with the supplier.

## 9. Password reset from the server console

When no Administrator can sign in (password lost, account locked or
deactivated), IT resets a password on the server. The command sets a temporary
password, unlocks the account, ends its sessions, and records the reset in the
audit log under the name **System (server console)**.

With Docker Compose, in the installation folder:

```bash
docker compose run --rm migrate node tools/user-reset-password.cjs USERNAME --generate
```

Without Docker, in the application folder, with `DATABASE_URL` set in the
shell as for the application:

```bash
npm run user:reset-password -- USERNAME --generate
```

`--generate` prints a random temporary password once. Without it, on a
terminal, the command asks for the password twice without showing it. Add
`--activate` to reactivate a deactivated account. The user must choose a new
password at the next sign-in.

## 10. Housekeeping checklist

A suggested routine; adjust the intervals to your own procedures.

Daily (QC Manager):

- [ ] Review the entries waiting under **Follow-up**, **Awaiting QC Manager
      review**.
- [ ] Check that no profile alert stays open without an answer from
      Production (**Alerts & feedback**).
- [ ] Approve or reject limit sets that are **Awaiting approval**.

Weekly (Administrator):

- [ ] **Settings**, **Database and backups**: the last successful backup is
      from last night and no run is **Failed**.
- [ ] **Users**: unlock or reset accounts as requested; no account stays on
      **Temporary password** for long.
- [ ] **Audit log**: look through **Failed sign-in** and **Account locked**
      for anything unexpected.

Monthly (Administrator with the QC Manager):

- [ ] **Users**: deactivate the accounts of people who left or changed duties;
      check that every access level is still right.
- [ ] **Audit log**: review **Decision corrected** and **Exported** entries.
- [ ] Master data: hide sections and deactivate grades and defects that are
      no longer used; complete grades that were added from a plan or an entry.
- [ ] Ask IT to confirm that the backups are being copied to another machine
      and that the server has free disk space.

Every three months (IT, with the Administrator):

- [ ] Restore drill as described in [backup and restore](backup-restore.md).
- [ ] Install updates as described under "Upgrade" in the
      [deployment guide](deployment.md), after a backup.

Yearly (IT):

- [ ] Review the "Lifecycle" table in the deployment guide for versions that
      approach the end of their support, and the hardening checklist in
      [security](security.md).
