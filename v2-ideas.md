# V2 Feature Ideas

Planned next features for **Rec.gov Permit Tracker**:

1. **Edit party size (`min_spots`)**
   - Allow users to update the minimum number of spots for an existing alert instead of hitting a duplicate subscription conflict.
   - Requires an update/upsert flow in Supabase (keyed by device/subscription + permit + division) and an edit control in the PWA.

2. **Multiple alerts & more wilderness areas (potential paid tier)**
   - Allow one device/browser to subscribe to multiple permits or trailheads simultaneously (update DB uniqueness from `endpoint` alone to `(endpoint, permit_id, division_id)`).
   - Add curated presets for popular wilderness areas beyond Aravaipa Canyon (and explore gating multi-alert / extra wilderness areas behind a paid tier).

3. **View configured alerts**
   - Display a list of the user's active alerts in the PWA (synced with Supabase or scoped to the current device's push endpoint) with the ability to edit or delete them.

4. **UI copy polish & confirmation animation**
   - Refine button labels, helper text, and empty/status states with sharper, friendlier outdoor-themed copy.
   - Add a fun confirmation animation (e.g., animated checkmark / trail-badge celebration) when an alert is successfully saved.
