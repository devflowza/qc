# Prototype parity

What the application keeps from the approved R5 HTML prototype ("MSM QC
Inspection System", one HTML file storing its data in the browser) and what
was changed or added, with the reason. Every row was checked against the
prototype's source and the application code.

## How parity is tested

`tests/prototype-parity.test.ts` (part of `npm run check`) compares the
application with values taken from the prototype's own script. The comparison
file is produced by `scripts/make-parity-fixture.mjs`, which loads the
prototype script in isolation and records its results. The tests cover:

- the dispositions, stages, reasons and sampling modes;
- the starting defects and grades;
- the statistics and the Profile Check Report columns;
- the first 51 CSV columns, in the same order;
- the 880 section designations, in the same order, with the same nominal
  dimensions;
- for all 880 sections and both stages: the standard limit set, the
  characteristics shown to the inspector, the ordered-length and straightness
  limits, and the judgement of readings on, inside and outside every limit;
- the mass deviation calculation and the daily time window, including the
  night-shift wrap-around.

## Same as the prototype

| Area | What is the same |
| --- | --- |
| Screens | The seven prototype screens exist under the same names: Hot-saw profile, Final piece inspection, Section master, Defect master, Inspection limits, Rolling plan, Register & reports |
| Section catalogue | The same 880 designations and nominal dimensions |
| Standard limits | EN 10034:1993, EN 10279:2000 and ASTM A6/A6M rules give the same limits for every section; sections without a standard rule need a QC limit set |
| Judgement of readings | Same result for every reading; rate-based straightness limits use the measured cut length |
| Decisions | Prime, Non Prime, Cut Bar, Refinish, Hold, with the same reason lists |
| Hot-saw entry | "Finding or adjustment requested" is mandatory on every sample; the rule that decides when a sample raises a profile alert is identical |
| Limit preselection | The supplied standard is preselected when it covers the section completely; otherwise the only QC limit set |
| Final inspection | Piece-by-piece entry and entry as totals, sampling basis, cross-check of open profile alerts |
| Section master | Fields Section designation, Product family, Drawing / catalogue reference; list of manually added sections; availability list with the columns Hot-saw profile and Final inspection |
| Defect master | Defect name and measurement unit; same starting list |
| Inspection limits | Same form: stage, section, standard, edition, clause, characteristics with nominal, minimum and maximum |
| Rolling plan | Plan number, rolling date, shift, prepared by, lines with section, grade, heat number and planned blooms, planning remarks; duplicate plan numbers refused |
| Register & reports | Same views and the same filters (campaign, stage, section, grade, final inspection basis, traceability search, dates, daily start and end time); same statistics; Profile Check Report; Print / Save as PDF through the browser's print function |
| CSV | Same first 51 columns; same protection against spreadsheet formulas; same encoding and line ends |

## Changed or added, and why

| Area | Prototype | Application | Reason |
| --- | --- | --- | --- |
| Storage | The browser's local storage on one device | A PostgreSQL database on a server, shared by all devices | One record for the whole mill; backups; nothing lost when a browser is cleared |
| Users | None; "Inspector", "Registered by" and "Verified by" typed as free text | Personal accounts with five access levels; names taken from the sign-in | Accountability; the access levels of the proposal |
| Record numbers | A random technical identifier | Running numbers `HS-000001` and `FI-000001` | Readable references on reports and in conversation |
| Shift, location, instruments | Free text | Pick-lists maintained by QC | Consistent values for filters and statistics |
| Inspection limits | Saved and used at once; "Verified by" typed | Draft, submission, QC Manager approval or rejection, versions, retirement; approver recorded automatically; each inspection keeps the limits it was judged against | Approval of tolerance limits is a QC Manager responsibility in the proposal; past results must not change |
| Section master | Add only | Custom sections can be changed, hidden or deleted while unused; catalogue sections can be hidden; filters on the availability list; "QC limit set in preparation" status | Upkeep without touching past records |
| Defect master | Add only | Categories; deactivate and reactivate; delete of unused QC additions | Upkeep |
| Grade master | Fixed list in the script | A screen for grades with reference strengths | Grades change with the product range |
| Rolling plan | Created and listed only | Status (planned, rolling, completed, cancelled), change, delete while unused, link to the register | Planning is a living document; the campaign list on the entry screens stays short |
| Campaign list on entry | All plans | Planned and rolling plans, and plans completed in the last 14 days | Shorter list on the shop floor |
| After saving | Jumps to the reports screen | Stays on the entry screen and keeps the campaign, section and shift | Faster entry of the next sample or piece |
| Start screen | Hot-saw profile | Dashboard | Each access level sees its own work first |
| Alerts | Only the cross-check on the final inspection screen | A screen "Alerts & feedback": Production acknowledges with the action taken, QC closes; an alert count in the menu | The feedback loop to Production in the proposal |
| Review | None | The QC Manager marks entries reviewed | Workflow step of the proposal |
| Correction | Records could not be corrected | The QC Manager corrects a decision with a mandatory reason; the original stays on record | Controlled correction instead of editing |
| Audit log | None | Every sign-in, change, approval, correction and export is recorded and cannot be altered | Traceability of who did what |
| Traceability | A search field in the reports | A separate screen searching pieces, bars, samples, heats, blooms, bundles, plans and records | Faster answers to customer and internal queries |
| Register | All records by default | Last 31 days by default; extra filters Shift, Decision and Follow-up; an upper limit on entries per report | Performance as records accumulate over the years |
| CSV | 51 columns; file name `MSM-QC-Inspection…` | The same 51 columns followed by 8 more (among them the original decision before a correction); lower-case file name `msm-qc-…` | Corrections and review must be visible in exports |
| Time zone | Fixed to Asia/Dubai | A setting, installed as Asia/Muscat | The plant's own zone; same clock time, correct name |
| Tablet use | Standard browser input | Optional on-screen number keypad; an unfinished entry is kept on the device if the page reloads | Gloves and unreliable shop-floor networks |
| Administration | None | Users, settings, password rules, automatic sign-out, database and backup status | Operation by the client's own administrator |

## Deliberately not changed

Two prototype behaviours were kept although a different rule could be argued.
Both are for the QC team to confirm:

- the finding or adjustment text is required on every hot-saw sample, also
  when nothing is wrong;
- an approved QC limit set does not take precedence over a complete supplied
  standard for the same section; the inspector chooses.
