# On-Call & Shift Center (`oncall`)

An all-in-one on-call scheduling and shift rotation plugin for DooTask teams — ideal for SRE/DevOps on-call rotations, customer support shifts, and operations duty rosters.

## Highlights

- **On-Call Now & Calendar Grid**: Highlighted live on-call cards show the active primary and backup responders for every schedule group with one-click `openUserCard` contact. Switch seamlessly between Week and Month views on desktop, or responsive daily cards on mobile, and export schedules to true dual-sheet Excel (`.xlsx`) or CSV.
- **Multi-Group Schedules & Auto-Rotation**: Configure multiple schedule groups with custom shift templates (e.g., 7x24 `00:00-24:00`, Day `09:00-18:00`, Evening `18:00-24:00`), pick DooTask members via `selectUsers`, adjust rotation order, toggle backup responders and weekend skipping, and preview/generate rotations in one click.
- **Self-Service Swaps & Handover Logs**: Request shift swaps or covers with real-time badge alerts (`setAppBadge`) and bot card notifications; approving atomically updates the schedule. Record shift handover status, summary, and follow-up items — and turn any open follow-up item into a DooTask task with one click via `addTask`.
- **Scheduled Bot Reminders & Ecosystem API**: Automated periodic bot reminders notify primary and backup responders via bot message cards before shifts begin. Exposes `GET /apps/oncall/api/current-oncall?schedule=<slug_or_id>` in OpenAPI for DooTask AI and cross-plugin integrations (such as `webhook-hub` and `helpdesk`).
