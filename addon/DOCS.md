# Installation and setup

1. In Home Assistant, open Settings  Add-ons  Add-on store  menu  Repositories.
2. For this review branch add `https://github.com/NartsAi/Kinetic-Dashboard#feature/ha-addon-ingress-20261023`.
3. Refresh the store, install **Kinetic Dashboard**, start it, and choose **Open Web UI**. The first image build can take several minutes.
4. Open setup as a Home Assistant administrator. The wizard normally reuses the parent frontend session. If that is unavailable, use **Sign in with Home Assistant**.
5. Select areas, generate mappings, review the JSON, then save. The dashboard opens immediately.

Use the dashboard Settings link to revisit setup. Refresh discovery to find added devices, then generate and review the new mappings before saving. Discovery does not silently overwrite your custom configuration.

# Authentication and permissions

## Tablet with Fully Single App Kiosk

You can keep Fully Single App Kiosk locking the tablet to the Home Assistant Android app. A normal HA dashboard can embed the published Kinetic `dash.html`; there is no requirement to replace the kiosk app or make the tablet user an administrator.

1. Update the add-on to **1.8.0** and restart it. The add-on now mounts the HA configuration folder read/write so it can publish its assets. Its publisher only writes to the dedicated `www/kinetic/` folder; it does not edit HA configuration YAML or `.storage` dashboard records.
2. As an administrator, complete/save Kinetic setup, reopen its Settings, and find **Use in the Home Assistant app**. Click **Publish saved dashboard for tablet**. This publishes the last saved configuration, not unsaved editor changes.
3. In HA, open **Settings → Dashboards → Add dashboard** and create a new empty dashboard named **Kinetic Tablet**, with a URL such as `dashboard-kinetic`. Leave **Admin only** off and enable its sidebar entry.
4. Open that new dashboard, select Edit → menu → **Raw configuration editor**, and replace its configuration with the YAML shown by the publisher (also reproduced below).
5. On the tablet, keep the dedicated non-admin user signed in, open its profile, and choose **Kinetic Tablet** as its default dashboard (Appearance / This mobile app, depending on HA version). Keep Fully Single App Kiosk's selected app as **Home Assistant**. Restart the HA app and verify it opens the chosen dashboard.

```yaml
title: Kinetic Tablet
views:
  - title: Kinetic
    path: home
    type: panel
    cards:
      - type: iframe
        url: /local/kinetic/dash.html
        hide_background: true
```

Use the same Home Assistant origin for the parent page and `/local/` iframe, so it can reuse the tablet user's HA session. The relative URL also works when accessing HA remotely. Live states and controls still require HA authentication. No admin token is copied to the tablet or written into the files. Configuration and branding under `/local/kinetic/` are publicly readable, as with the original standalone installation; do not put secrets in them.

Publish again after saving configuration changes or upgrading the add-on, then reload the tablet page. If `www` did not exist before publication, restart HA once to enable `/local/`. If publication finds an existing unmanaged `www/kinetic` folder, back it up and rename it before retrying. Configuration changes are managed through the Kinetic add-on; the exported Settings shortcut opens the HA add-on list. HA's own header/sidebar remains part of the normal dashboard; the Android kiosk lock does not hide those frontend controls.

## Pets · PETKIT Purobot Ultra

Install the [PETKIT integration](https://github.com/Jezza34000/homeassistant_petkit) and add the Purobot Ultra (T6) to Home Assistant. In Kinetic Settings, refresh discovery, open **Pets · PETKIT Purobot Ultra**, select your device, and click **Suggest entity mappings**. The wizard fills blank mappings with exact entity IDs from the selected device. Review the suggested fields and fill any missing IDs from the Home Assistant device page. Click **Apply feature changes to editor**, then save. If you use the Lovelace iframe, republish the saved dashboard and reload its versioned URL.

The panel uses the integration's actual Light and Privacy mode entities. Scoop needs an idle state and a clear occupancy sensor. Continue needs a paused cleaning state and clear occupancy. Home Assistant entity availability also applies. Cleaning delay uses the mapped number entity's range, step and unit.

Recent toileting uses up to ten distinct event timestamps from the last seven days of Home Assistant Recorder history for **Last toileting event**. Enable image downloads in PETKIT and record that image entity to populate the history. **Last visit event** is an optional separate timestamp. **Last identified cat** is the integration's latest identification and is displayed separately from the history entries.

## Upstream comparison

On 2026-11-21, `federico9292/Kinetic-Dashboard` main was exactly commit `b55df5b7436acf4200bc90e2baac286a20bf3b3a` (v1.5.9), the same upstream baseline used here. No newer changes needed merging. Our 1.8.0 version includes add-on and configuration features on top of that baseline.

Starting with add-on 1.7.2, `panel_admin: false` makes the Kinetic sidebar panel available to signed-in non-admin users. Finish setup as an administrator first, enable **Show in sidebar** on the add-on, then reload the tablet's Home Assistant frontend. Configuration and registry discovery still require an administrator.

For Fully Single App Kiosk running the Home Assistant Android app, keep Home Assistant as the selected kiosk application and open **Kinetic** from its sidebar while signed in as the tablet user. Fully Single App Kiosk controls which Android app is open; it does not choose the page within Home Assistant. For Fully Kiosk Browser instead, use the stable sidebar-panel URL copied from a normal browser after clicking Kinetic as the Start URL. Do not bookmark `/api/hassio_ingress/<token>/` session URLs or the administrator's setup page.

The server listens on internal port 8099 with no host port mapping. It accepts only the Supervisor Ingress proxy at `172.30.32.2`; forwarded headers cannot bypass that restriction. Home Assistant authenticates Ingress sessions. The configuration API additionally verifies each bearer token with HA's `auth/current_user` WebSocket command and requires an administrator. Discovery uses that same user's credentials to query area, device and entity registries and current states.

The dashboard connects directly to Home Assistant on the current origin using its existing session/OAuth implementation. All entity controls retain the signed-in user's HA permissions. No Supervisor token, shared administrator token or long-lived token is used. Existing per-person page restrictions remain interface preferences, not entity authorization. Only trusted administrators should edit configuration, which supports existing branding HTML and advanced settings.

# Persistent configuration and migration

Configuration is saved as `/data/dashboard.json` with an opaque revision and a `config` JSON object. Writes use a temporary file and atomic rename, with revision checks to prevent accidental overwrites from two setup sessions. HA add-on backups include `/data`; use backups before upgrading or uninstalling. A corrupt file produces an error rather than resetting setup or replacing it with an empty file.

To migrate, convert the object assigned to `window.DASH_CONFIG` in your old config.js into **JSON**: remove the assignment, comments, expressions and trailing commas, quote property names, and remove `url` and `token`. Paste the object into the wizard editor and save. It is data, not executable JavaScript; the wizard never evaluates an imported config.js. Existing custom fields are retained. Credentials and prototype keys are rejected.

The wrapper provides the current origin and its own Settings URL at runtime. Themes and device preferences remain in the dashboard's existing browser storage. Setup OAuth refresh tokens are held in that browser session only; the add-on receives short-lived access tokens and never stores them.

# Discovery rules and manual mappings

An entity's explicit area takes precedence over its device area. Disabled and hidden entities are excluded. Selected areas generate room tiles, lights, covers, fans, climate, switches, temperature/humidity and presence/door/window sensors. Cameras, climate, media players, calendars, weather and alarm panels are populated from selected areas plus unassigned entities. Devices without states are still counted in the discovery summary but are not rendered as controls.

Refresh discovery after changing registry assignments. Generation replaces discovered mappings, retaining other advanced settings; review before saving. Features with no reliable registry mapping, including energy tariffs, irrigation scripts/timers, camera recording sources, siren scripts, vehicle mappings and custom scenes, need manual configuration using `config.example.js` as the reference. Existing HA scripts/automations in the repository still need installation in HA; the add-on does not modify HA configuration files. Camera WebRTC still depends on your camera integration and network connectivity.

# Troubleshooting and development

- A 403 on a direct port request is expected: open the UI through Home Assistant.
- An administrator is required for setup and registry discovery. Regular users can open the configured dashboard, subject to HA's own Ingress policy and entity permissions.
- A 409 on save means another session changed configuration. Reload setup and reconcile edits before saving.
- If Home Assistant is unavailable, retry after it has restarted. Backend connections use the internal `homeassistant:8123` hostname, without TLS, on the Supervisor network.
- Standalone Home Assistant Container/Core without Supervisor cannot install this add-on. The original `/local/` installation remains supported.

From the repository root: `npm install`, `npx playwright install chromium`, `npm run package:addon`, `npm test`, `npm run test:addon`. Build the container with `docker build -t kinetic-addon addon`. Committed assets in `addon/` allow the Supervisor to build using that directory alone; CI checks they match the generated engine.

Report issues at https://github.com/NartsAi/Kinetic-Dashboard/issues. The preview still requires a real Home Assistant OS install and camera/media check before a stable release. MIT license: ../LICENSE.

# Managing missing features (1.7.0)

## Vehicle styles, paint and grouped entities (1.9.0)

Under **Vehicle configuration**, choose the original estate, editable **Ford Ranger XLT double cab**, or generated **White Ranger XLT artwork**. The colour picker updates editable illustrations and shows a live preview. Photos and fixed white artwork retain their original colours; the picker is disabled for those choices. A custom image URL takes precedence. Ranger images are stylised double-cabs, not exact model-year depictions. Choosing a style does not change your sensor mappings.

**Entities by type** contains collapsed Climate, Lights, Switches, Covers/blinds, Fans, Cameras, Media, Calendar, Weather, Alarm, Sensor, Binary sensor, Scene and Script groups. Open a group to see its enabled count, search box and bounded scrolling list. Toggle individual entities, click **Apply feature changes to editor**, then save. These are Kinetic visibility settings, not Home Assistant entity disable switches or security permissions. Entities disabled in HA are labelled and must be enabled there first.

Disabled entity IDs are retained in `disabledEntities`; their original mappings remain saved, while the engine removes their runtime references and ignores their state updates. Re-enabling restores them. Enabling a new climate entity adds its Climate card; other new controls go into their HA area or an Other devices room. Weather and alarm use a single active entity slot. Camera Home/Security selections are separate from the global visibility toggle. Republish the tablet dashboard after saving.

## Dashboard-wide JavaScript errors

If the header shows **JS ERROR**, tap it to open the complete message, source line, stack and engine version. **Copy error details** produces a report to share for diagnosis. Errors are kept only in browser memory, with URL token query values redacted; reports are not uploaded automatically. The banner persists across page navigation and connection updates. Updating diagnostics does not fix an unknown underlying error: the full report is needed to identify its cause.

## Home camera layout and feed selection (1.8.1)

Home's camera gallery has its own vertical scroll area sized to the dashboard's available viewport. On wide screens the adjacent climate/forecast column stays compact and also scrolls independently if needed. Portrait layouts retain page scrolling for rooms and weather, while the camera list stays bounded. A camera can still open fullscreen from its scroll area.

Setup → **Manage features and missing entities → Cameras shown on Home and Security** lets you choose feeds independently for each page. Discovery includes all available camera entities, including tablet feeds and alternate/recording entities; it cannot assume these are duplicates. Deselect unwanted feeds, click **Apply feature changes to editor**, then save. Regenerating area mappings retains these camera choices. For the tablet's published dashboard, publish again and reload the page after saving or updating the add-on.

Open dashboard Settings as an administrator and look for **Manage features and missing entities**. Diagnostics explain absent vehicle configuration, hidden Vehicle pages and missing/unavailable entity references. Under **Visible dashboard pages**, choose navigation items. Under **Vehicle configuration**, enable Vehicle, enter its name and select exact Home Assistant sensor IDs from the searchable suggestions. A legacy prefix remains supported, but individual mappings take precedence. The original renderer expects percentage fuel, kilometre range/odometer, L/100km consumption, numeric status codes, and binary on/off warnings; adapt other units or encodings using HA template sensors. This does not install a vehicle integration or invent telemetry.

Use **Common missing features** to map weather, alarm and indoor/outdoor temperature sensors. Click **Apply feature changes to editor**, review the resulting JSON, then **Save and open dashboard**. Unrelated advanced configuration is retained. For other feature mappings, the JSON editor remains available. Refresh discovery after changing integrations; this reloads the last saved configuration, so save or copy unsaved work first.


## Storage controls (1.9.1)

Setup → Storage and saved configuration shows the active file, revision and tablet publication timestamp. View/download exports the saved revision/config JSON envelope; unsaved editor changes are excluded. Import loads JSON into the editor for review; normal Save validates it before applying.

Existing installations keep /data/dashboard.json. Choose Accessible add-on configuration and Move saved configuration to migrate to /config/dashboard.json inside Kinetic. Studio Code Server or Samba exposes this as /addon_configs/<addon-id>/dashboard.json when configured to access add-on configuration folders. Restart the upgraded add-on to mount this folder first.

Migration retains the source file and creates source/destination backups under /data/storage-backups/<unique-id>/. The active location pointer remains /data/storage.json. Do not edit that pointer. Both locations remain part of add-on backup storage. Moving back also preserves a backup. Only the selected file is active; no automatic two-way sync occurs. Keep revision/config envelope fields when editing externally, close other setup sessions, and refresh setup afterward. Invalid files report an error instead of resetting configuration.

Tablet files remain www/kinetic/ and require explicit publication. Storage status flags older or untracked published revisions. A matching revision compares configuration only; republish after engine updates as well. Storage controls require an HA administrator through Ingress.
