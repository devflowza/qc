# User guide

For QC Inspectors, the QC Manager, Production / Planner and Viewers of the MSM
QC Inspection System. Text in **bold** is what the screen shows: screen names,
field labels, buttons and messages. The tasks of the Administrator and the QC
Manager (users, master data, inspection limits, review and correction) are in
the [administrator guide](admin-guide.md).

## 1. Signing in and your password

1. Open the address of the system that your IT department gave you (for
   example `https://qc.example.com`) in the browser of your computer or tablet.
2. On the **Sign in** page enter your **Username** and **Password** and select
   **Sign in**. Capital letters do not matter in the username; they do in the
   password.
3. The first time, and after an administrator has reset your password, you
   arrive on **My account** with the message **You signed in with a temporary
   password. Choose your own password to continue.** Enter the **Temporary
   password**, a **New password** and the same again in **New password again**,
   then select **Change password**. The password rule is printed under the
   **New password** field. The menus appear once the password is changed.

Use only your own account: every entry and change is recorded under your name.

| Message on the sign-in page | What it means |
| --- | --- |
| **Incorrect username or password.** | One of the two is wrong. The system does not say which. |
| **This account is locked after too many failed attempts. Try again after 15 minutes or ask the administrator to unlock it.** | Too many wrong passwords in a row (5 as installed). Wait the time shown (15 minutes as installed) or ask the administrator. |
| **This account has been deactivated. Contact the system administrator.** | The administrator has switched the account off. |
| **Too many failed sign-in attempts from this device. Wait a few minutes and try again.** | Many failed sign-ins came from this device, whichever accounts were tried. |
| **You were signed out because the screen was not used for a while.** | Automatic sign-out. Sign in again. |
| **Your session has ended. Sign in again to continue.** | The session ended on the server: the longest session time was reached, or an administrator reset your password or changed your account. |

**Forgotten password or locked account?** Ask the system administrator to reset
it. The system sends no e-mail and has no self-service reset.

*Changing your password.* Select **My account** at the top right. Under
**Change password** enter the **Current password**, the **New password** and
**New password again**, then **Change password**. The new password must differ
from the current one. Afterwards you see **Password changed. Other devices
signed in with this account were signed out.**

*Automatic sign-out.* If the screen is not touched for the time set by the
administrator (30 minutes as installed) you are signed out. One minute before,
a warning counts down from **You will be signed out in 60 s because the screen
has not been used. Touch the screen or press a key to stay signed in.** A
session also ends after its longest allowed time (12 hours as installed).
Select **Sign out** at the top right when you leave a shared computer or
tablet.

## 2. The screens

The menu down the left side shows the organisation and every screen your user
level may open, in four groups. The bar across the top shows where you are,
your name and user level, **My account** and **Sign out**. On a tablet or a
narrow window the menu is closed: select **Menu** in the top bar to open it. A screen
outside your level answers **Not available for your user level**.

| Menu | What it is for | Who uses it |
| --- | --- | --- |
| **Dashboard** | Figures and open items for a chosen period | Everyone |
| **Hot-saw profile** | Record a profile sample taken at the hot saw | Records: QC Inspector, QC Manager. View only: Administrator, Production / Planner, Viewer |
| **Final piece inspection** | Record the pieces inspected and their disposition | Records: QC Inspector, QC Manager. View only: Administrator, Viewer |
| **Alerts & feedback** | Profile alerts and the feedback given to Production | QC Manager, QC Inspector, Production / Planner |
| **Rolling plan** | Planned sections, grades and bloom quantities | Changes: Production / Planner, QC Manager, Administrator. View only: QC Inspector, Viewer |
| **Register & reports** | Every entry, the reports, printing and CSV download | Everyone |
| **Traceability** | Follow a piece, bar, heat, bloom, bundle or plan | Everyone |
| **Master data** | **Section master**, **Grade master**, **Defect master**, **Inspection limits**, **Shifts, locations & instruments** | Changes: QC Manager, Administrator. View only: QC Inspector, Production / Planner |
| **Administration** | **Users**, **Audit log**, **Settings**, **Access matrix** | **Access matrix**: everyone. **Audit log**: Administrator, QC Manager. **Users** and **Settings**: Administrator |

The number beside **Alerts & feedback** is the count of profile alerts that
Production has not yet acknowledged. It refreshes every 30 seconds.

### Dashboard

Choose the **Period** (**Today**, **Last 7 days**, **Last 30 days**, **Last 90
days**) and select **Refresh** for the latest figures. The tiles show **Hot-saw
profile checks**, **Final inspection entries**, **Pieces physically inspected**,
**Prime rate (pieces)**, **Profile alerts open** and **Entries awaiting QC
Manager review**; users who can see master data also see **Limit sets awaiting
approval**. Below are **Pieces dispositioned per day**, **Disposition of
inspected material**, **Readings outside limits**, **Defects recorded**,
**Profile alerts waiting**, **Campaigns planned or rolling** and **Latest
entries**. Select an alert or an entry to read it in full. The buttons at the
top (**New hot-saw profile check**, **New final inspection**, **Rolling plans**)
depend on your user level.

## 3. Hot-saw profile: recording a sample

Open **Hot-saw profile**. One entry records one sample.

1. **Rolling campaign.** Choose the **Campaign / rolling plan** and then the
   **Planned section / grade**. The section, grade and the planned heat number
   are taken from the plan line. The list offers plans that are planned or
   rolling, and completed plans with a rolling date in the last 14 days.
   Without a campaign, choose the **Section designation** (the **Product
   family** list shortens the choice) and the **Grade** yourself; **Other
   grade…** lets you type a grade that is not in the list. A sample with a
   finding always needs a campaign (see "When a profile alert is raised").
2. **Traceability.** **Inspection date** and **Inspection time** start at the
   present plant time; change them if you enter the sample later. Choose the
   **Shift** and the **Inspection location** (**Hot saw** is preselected when
   it is in the list). **Inspector** is your name and cannot be changed. Enter
   the **Heat number**, the **Bloom ID** and the **Hot-saw sample ID**.
   **Profile report no.** is optional: samples with the same report number,
   date, shift, section, grade, location, measurement basis and limits print
   together on one Profile Check Report. **Instrument IDs** is optional.
3. **Measurement basis**: **Cooled sample**, **Corrected to ambient by approved
   method** or **As measured hot**. With **As measured hot** and the standard
   limits the screen warns **Readings taken hot are recorded but not judged
   against cold limits: the sample cannot be Prime on this basis.**
4. **Verified limit set.** The system preselects the limits of the supplied
   standard where the standard covers the section completely, otherwise the
   approved QC limit set if there is exactly one. Check the selection and
   change it if the order calls for other limits. The line under the fields
   names the limits in use: **Verified by** … **·** standard **·** revision
   **·** clause. **Limits pending** means no approved limits are selected: the
   readings are stored but not judged, and the sample cannot be **Prime**. A
   sketch of the section with its nominal dimensions is shown beside the
   fields.
5. **Hot-saw sample measurements.** Type each reading in the **Actual** column.
   The **Result** column answers at once (see the table below) and the heading
   shows how many readings are outside limits. Readings marked **(optional)**
   may stay empty. A decimal comma is turned into a point. Then choose the
   **Surface condition** (**Acceptable**, **Defect found**, **Pending**) and
   the **Inspector decision**, with a **Reason**, **Defect** and **Defect
   value** where section 5 requires them, and add **Remarks / other
   observations** if needed.
6. **Feedback to Production.** **Finding or adjustment requested** is required
   on every hot-saw entry; Production reads it on the **Alerts & feedback**
   screen. **Communicated to** and **Time communicated** are optional.
7. Select **Save inspection**. A green line confirms **Inspection saved ·**
   record number **·** section **·** grade. Hot-saw record numbers start with
   `HS-`. The campaign and traceability fields stay filled for the next sample;
   the sample ID, bloom ID, readings, decision and feedback are cleared and
   the inspection time is set to the present time. **Clear form** empties
   everything.

| Result | Meaning |
| --- | --- |
| **Within limits** / **Outside limits** | The reading was judged against the minimum and maximum shown |
| **Pending** | A required reading is still empty |
| **Recorded** | An informational reading: stored, not judged |
| **Not entered** | An optional reading left empty |
| **Limit unavailable** | A number was entered but there is no limit to judge it against |
| **Hot reading** | Taken hot against the standard limits: stored, not judged |

*When a profile alert is raised.* The entry raises an alert when you choose
**Flag this bloom** under **Flag for final cross-check**, or automatically when
a defect is selected, the surface condition is **Defect found**, the decision
is not **Prime**, or a reading is **Outside limits**. The confirmation then
ends with **profile alert raised for final cross-check and sent to
Production**. Such an entry needs a campaign; otherwise the system answers
**Select the rolling campaign so final inspectors can see this bloom alert.**

## 4. Final piece inspection

Open **Final piece inspection**. A final entry always belongs to a campaign.

1. **Rolling campaign.** Choose the **Campaign / rolling plan** and the
   **Planned section / grade**. If no plan exists the screen says **Create a
   rolling plan before entering final inspection.**
2. **Profile alerts for final cross-check.** The screen lists the hot-saw
   alerts of this campaign, section and grade that are not yet closed. Once
   you enter the heat number the list narrows to the alerts of that heat, plus
   any alert for the bloom ID you enter. When alerts are listed, **Cross-check
   outcome / remarks** is required: write what you checked on the finished
   material and what you found. **Refresh alerts** reloads the list; if the
   list changes, the text you typed is cleared so that it always refers to the
   alerts shown. Your outcome is stored with the entry and shown on the
   hot-saw alert. It does not close the alert; that is done on **Alerts &
   feedback**.
3. **Traceability.** Date, time, **Shift**, **Inspection location** (**Cold
   saw** is preselected when it is in the list) and **Heat number** work as on
   the hot-saw screen. Choose the **Inspection basis**: **Random sampling** or
   **Continuous check after issue**. **Bundle number(s), if applicable** and
   **Bloom ID, if traceable** are optional.
4. **Final inspection entry** sets how you record:
   - **Piece-by-piece measurements**: readings and a decision for every piece
     (steps 5 and 6).
   - **Bundle totals by decision**, **Piece totals by decision** or **Bundle
     and piece totals by decision**: counts only (step 7).
5. Piece by piece: enter the **Ordered cut length (mm)** and choose the
   **Length tolerance basis** offered for the limits in use, for example
   **±50 mm (ordered length)** or **0 / +100 mm (minimum length requested)**
   for beams. With the standard limits, the cut length limits follow these two
   fields, and the straightness limits (camber and sweep on ASTM W shapes) are
   calculated from the cut length you measure on the piece, so enter **Cut
   length** first. With a QC limit set the basis reads **Per selected QC limit
   set** and the limits are those of the set.
6. **Cold-saw piece count.** Enter **Total cut pieces** (1 to 500) and select
   **Set piece rows from total**. Each **Cut piece** block needs a **Cut piece
   ID** and a **Parent rolled-bar ID**; piece IDs must be unique within the
   entry. Enter the readings, **Surface condition**, **Inspector decision**
   and, where required, **Reason**, **Defect**, **Defect value** and
   **Inspector remarks**. To reduce the number of rows, first clear the rows
   that would be removed.
7. Totals: enter **Pieces physically inspected**, then in **Totals by
   decision** the number of **Bundles** and/or **Pieces** for each decision.
   Every decision other than **Prime** needs a text under **Reason / remarks**;
   **Refinish** also needs a defect and its measured value. If the bundles and
   pieces are the same material, enter both on the same row; **Bundle and
   piece totals by decision** needs at least one bundle and one piece. The
   line under the table adds up the bundles and pieces. No readings are
   recorded in these modes.
8. Select **Save inspection**. Final record numbers start with `FI-`.

## 5. Decisions and what each one requires

The decisions are **Prime**, **Non Prime**, **Cut Bar**, **Refinish** and
**Hold**. The same rules apply to a hot-saw sample and to each cut piece. The
system checks them when you save and names the first thing that is missing.

| Decision | The system requires |
| --- | --- |
| **Prime** | A verified limit set (not **Limits pending**), surface condition **Acceptable**, and every reading **Within limits** (informational readings and empty optional readings are accepted) |
| **Non Prime** | A **Reason** from the list |
| **Cut Bar** | A **Reason** from the list |
| **Refinish** | A **Reason** from the list, a **Defect** and its **Defect value** |
| **Hold** | A **Reason** from the list. **Hold** is the only decision accepted while a required reading is still **Pending** or the surface condition is **Pending** |

The reasons offered depend on the decision. With the reason **Other** you must
write remarks. A defect can be recorded with any decision.

## 6. After saving

Under each entry form, **Entries since yesterday** lists the latest entries of
that stage. Select a row to read the entry in full: decisions, readings with
their limits and results, the limits used and who verified them, feedback,
alert follow-up, QC Manager review and any decision corrections.

A saved entry cannot be edited or deleted. Only the QC Manager can correct a
decision, with a reason; the inspector's original decision stays on record. If
something else in an entry is wrong, tell the QC Manager.

## 7. Alerts & feedback

A profile alert goes through three states, shown as a coloured label on the
entry: **Alert open**, **Alert acknowledged**, **Alert closed**.

- *Production acknowledges.* Open **Alerts & feedback**, select the row, then
  **Acknowledge alert**. Under **Production response** write the **Action taken
  or planned** and select **Acknowledge alert**. This records your name and
  the time. It does not change any inspection result.
- *QC closes.* When the profile is back within limits, a QC Inspector or the
  QC Manager opens the entry, selects **Close alert**, writes **How the issue
  was resolved** and selects **Close alert**. An alert can be closed whether or
  not Production has acknowledged it. Until it is closed, the alert is shown
  to final inspectors of the same campaign, section and grade.

**Show** selects what is listed: **Waiting: open or acknowledged**, **Open**,
**Acknowledged by Production**, **Closed**, **Entries with feedback text** or
**All hot-saw entries**. **Period** sets how far back the list goes; alerts
still waiting are always listed. The table shows the record, date and shift,
campaign, section and grade, heat and bloom, the **Finding**, the **Feedback
to Production** and the **Follow-up** with the names and times of the
acknowledgement and the closure.

## 8. Rolling plan

Production / Planner, the QC Manager and the Administrator prepare plans;
other levels can read them.

**New rolling plan.** Enter the **Plan number** (each number can be used once),
**Rolling date**, **Shift** and **Prepared by**. For each line choose the
**Section** and **Grade** and enter the **Planned blooms**; the **Heat number
(if known)** is optional. **Add section / grade** adds a line, **Remove** takes
one out. Add **Planning remarks** if needed and select **Save rolling plan**.

Each saved plan is a card with its status and buttons. A new plan is
**Planned**; the first inspection saved against it moves it to **Rolling**
without anyone pressing a button.

| Button | Effect |
| --- | --- |
| **Entries in register** | Opens **Register & reports** filtered to this campaign |
| **Change** | Loads the plan into the form. Once inspections exist, the plan number is fixed and a line with inspections keeps its section and grade; add new lines at the end |
| **Start rolling** / **Mark completed** | Moves the status **Planned** → **Rolling** → **Completed** |
| **Cancel plan** | The plan no longer appears in the campaign lists of the inspection screens. A cancelled plan cannot be changed until it is reopened |
| **Reopen** | Completed → **Rolling**; cancelled → **Planned** |
| **Delete** | Only while no inspection is recorded against the plan |

**Status** filters the list. The search box finds plans by plan number; select
**Search** to apply it.

## 9. Register & reports

**Register & reports** holds every entry. It opens on the last 31 days; change
or clear the dates for another period. Opened with **Entries in register**
from a rolling plan, it shows that campaign without a date limit.

**View** chooses the report:

- **Detail**: a summary table, the list **Entries**, then each entry in full.
  Hot-saw samples are laid out as a **Profile Check Report**; samples that
  share a report number appear on one report. The first 40 entries are shown
  in full; **Show 200 more** or **Show all** extends this.
- **Summary**: one row per campaign, section and grade with the number of
  profile checks, profile alerts and final entries, the pieces physically
  inspected, and pieces and bundles by decision.
- **Statistics**: for each measured characteristic the **Count**, **Mean**,
  **Sample SD**, **Minimum**, **Maximum**, **Within limits**, **Outside
  limits** and **Measured compliance (%)**. Choose the rows under
  **Measurement parameters** and the columns under **Statistics to show**; with
  no parameter selected, all are included. Filter by section and grade to
  compare like with like.

*Filters*: **Rolling campaign**, **Stage**, **Section**, **Grade**, **Final
inspection basis**, **Shift**, **Decision**, **Follow-up** (**Hot-saw entries
with a profile issue**, **Awaiting QC Manager review**, **Decision
corrected**), **Traceability search** (part of a heat, bundle, bloom, bar or
piece number), **From date**, **To date**, **Daily start time** and **Daily
end time**. For a daily report set the same start and end date. The time
filters use the inspection time entered on the form; a start time later than
the end time covers a night shift across midnight. **Clear filters** removes
all filters, including the dates.

**Print / Save as PDF** opens the browser's print window with the report as
shown, in landscape and without the menus and filters; choose a printer, or
"Save as PDF" as the destination. The printout carries the organisation, the
print date and your name. Printing includes only the entries shown in full.

**Download CSV** saves the current view and filters as a file named
`msm-qc-detail-`, `msm-qc-summary-` or `msm-qc-statistics-` followed by the
date, which opens in a spreadsheet program. The Detail file holds one row per
reading and one per total by decision. Every download is recorded in the audit
log.

If more entries match than one report may hold (5000 as installed), the report
holds the most recent ones and says so; narrow the dates or filters.

## 10. Traceability

Open **Traceability**, type at least 2 characters of a cut piece ID, rolled-bar
ID, heat, bloom, bundle or plan number and select **Trace**. Any part of a
number matches; capital letters do not matter. For every campaign found, the
screen shows the chain:

1. **Rolling plan**: the planned lines.
2. **In-process profile checks**: the hot-saw samples, their result and the
   feedback given.
3. **Source bars**: the parent rolled bars with their cut pieces and decisions.
4. **Finished pieces**: each cut piece with readings outside limits, defect
   and decision.
5. **Final decision**: totals by decision and the final entries, with the
   cross-check of profile alerts and the QC Manager review.

Rows that matched your search are highlighted. When the chain is narrowed to
the matching material, **Show the whole campaign** widens it. Entries without
a campaign appear under **Entries not linked to a rolling plan**. Select a
profile check, a piece or a final entry to open the entry.

## 11. Working on a tablet

- **On-screen number keypad.** Tick **On-screen number keypad** on an entry
  screen. Touch a reading and a keypad opens at the bottom of the screen
  instead of the tablet keyboard. **Next reading** jumps to the next reading;
  **✕** hides the keypad. The choice is remembered on that tablet.
- *Unsaved entries are kept.* While you type, the entry is stored on the
  device for your account. If the page reloads, the tablet is closed or you are
  signed out, the entry comes back when you open the same screen on the same
  device: **An entry you had not saved was restored on this device.** Select
  **Discard and start again** if you do not want it. It is not stored on the
  server until you select **Save inspection**.
- *Changing the campaign or planned line* after readings were entered asks
  **Change the planned line?** because the readings and decisions are cleared.
- Wide tables scroll sideways. A second touch on **Save inspection** while the
  entry is being saved does not create a second entry.

## 12. What each user level can do

| | Administrator | QC Manager | QC Inspector | Production / Planner | Viewer |
| --- | --- | --- | --- | --- | --- |
| Record hot-saw and final inspections | – | ✓ | ✓ | – | – |
| Read inspection entries, reports, traceability | ✓ | ✓ | ✓ | ✓ | ✓ |
| Print and download reports | ✓ | ✓ | ✓ | ✓ | ✓ |
| Prepare and change rolling plans | ✓ | ✓ | – | ✓ | – |
| See **Alerts & feedback** | – | ✓ | ✓ | ✓ | – |
| Acknowledge a profile alert | – | – | – | ✓ | – |
| Close a profile alert | – | ✓ | ✓ | – | – |
| Mark entries reviewed, correct a decision | – | ✓ | – | – | – |
| Change master data, draft inspection limits | ✓ | ✓ | – | – | – |
| Approve, reject or retire inspection limits | – | ✓ | – | – | – |
| Users, settings | ✓ | – | – | – | – |
| Audit log | ✓ | ✓ | – | – | – |

The complete table is on screen under **Administration**, **Access matrix**.
Administrators and Viewers see the hot-saw and final screens without the entry
form; Production / Planner sees the hot-saw screen only.

## 13. Other messages

| Message | What to do |
| --- | --- |
| **Someone else changed this record while you were working on it. Reload it and apply your change again.** | Another user saved the same plan or master record first. Reload the screen and repeat your change |
| **The server cannot be reached. Check the network connection and try again.** | The device is offline or the server is down. What you typed on an entry form stays on the device |
| **The server is starting or its database is not available. Try again shortly.** | Wait a minute and try again; tell IT if it continues |
| **Your user level does not allow this action.** | The action is outside your user level. Ask the administrator if you need it |
| **The selected rolling plan no longer exists. Reload and select the campaign again.** | The plan was deleted while the form was open |
| **This rolling plan is cancelled. Select another campaign.** | Choose another campaign or ask the planner to reopen the plan |
