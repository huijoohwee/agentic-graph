# Offline Shift Roster

This is a local-first roster template for the existing Markdown workspace and Calendar data view. Every row and name below is synthetic. Editing this file does not contact a service or notify anyone.

## Open and edit

1. Open this seed from Graph's Source Files and select the existing Calendar view.
2. In Calendar settings, choose `Starts` as the start field, `Ends` as the end field, and `Asia/Singapore` as the display time zone.
3. Edit a shift in the Calendar record detail or the source table. Use `New Record` to add a shift.
4. Filter `Status` to `Open` to review uncovered shifts. Filter `Staff` to see one person's roster.
5. Before confirming a claim or swap, check that the staff member has no overlapping shift. The template does not infer availability or prevent conflicts.
6. Use the existing Workspace `Export` action to save Markdown or CSV. Share the exported file only after reviewing it; cross-device use is an explicit export/import, not background sync.

## Local review steps

- **Availability:** add or update a person's availability as a note on the relevant shift. Ask for an explicit date, time zone, and role before editing.
- **Open shifts:** filter `Status` to `Open` and confirm the visible date range.
- **Claim:** get the staff member's confirmation, then edit `Staff` and set `Status` to `Assigned`.
- **Swap:** record the request in `Notes`; change assignments only after both people and the manager confirm.
- **My rota:** filter `Staff` to the requested name and export a reviewed copy if needed.
- **Publish preview:** export or copy the relevant rows, review names and dates, then post manually through a channel the manager controls. No message is sent by this template.

## Sample shifts

| Shift ID | Role | Staff | Starts | Ends | Status | Notes |
|---|---|---|---|---|---|---|
| SYN-101 | Opening | Sample A | 2026-12-14T08:00:00+08:00 | 2026-12-14T12:00:00+08:00 | Assigned | Synthetic example |
| SYN-102 | Service desk | Sample B | 2026-12-14T12:00:00+08:00 | 2026-12-14T16:00:00+08:00 | Assigned | Synthetic example |
| SYN-103 | Floor close | Sample C | 2026-12-15T16:00:00+08:00 | 2026-12-15T21:00:00+08:00 | Assigned | Synthetic example |
| SYN-104 | Relief | Unassigned | 2026-12-16T10:00:00+08:00 | 2026-12-16T14:00:00+08:00 | Open | Synthetic example |
