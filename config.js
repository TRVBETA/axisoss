/* ------------------------------------------
   AXIS OS // config.js
   profile, appearance, nav, update safety, backup, telegram
   ------------------------------------------ */

const AXIS_APP_VERSION = '2026.10.10.arnold-split-task-groups';
const AXIS_SCHEMA_VERSION = '2026.09.22-a';
const AXIS_BUILD_NAME = 'AXIS_v64_arnold_split_task_groups';

// one corrupted storage key must never be able to kill a module at boot
function safeParseConfigLocal(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw == null ? fallback : JSON.parse(raw);
    } catch {
        return fallback;
    }
}

let hudConfigState = {
    commanderName: localStorage.getItem('axis_commander_name') || 'AXIS',
    birthday: localStorage.getItem('axis_birthday') || '',
    theme: localStorage.getItem('axis_theme') || 'mono',
    fontPreset: localStorage.getItem('axis_font_preset') || 'modern',
    hiddenModules: safeParseConfigLocal('axis_hidden_modules', [])
};

let configHistoryState = {
    taskEvents: [],
    loaded: false,
    lastError: ''
};

let configOpsState = {
    lastBackupAt: localStorage.getItem('axis_last_backup_at') || '',
    importStatus: '',
    telegramStatus: 'UNKNOWN'
};

let configRemindersState = {
    items: [],
    loaded: false,
    loading: false,
    error: '',
    draftTitle: '',
    draftBody: '',
    draftWhen: '',
    draftRepeat: '',
    draftChannels: 'both'
};

function initConfig() {
    renderConfigView();
    applyStoredTheme(hudConfigState.theme);
    applyStoredFont(hudConfigState.fontPreset);
    updateNavTabsVisibility();
    if (typeof updateHudAgeChip === 'function') updateHudAgeChip();
    loadConfigTaskHistory({ silent: true });
    probeTelegramCaptureBridge();
}

function renderConfigView() {
    const container = document.getElementById('module-config');
    if (!container) return;
    // Self-kick the reminders load once. After a failure we stop auto-retrying
    // (REFRESH button re-arms it) so a broken endpoint can't loop renders.
    if (!configRemindersState.loaded && !configRemindersState.loading && !configRemindersState.error) {
        loadConfigReminders();
    }

    container.innerHTML = `
        <input id="axis-import-file" type="file" accept="application/json" style="display:none;" onchange="handleAxisImportFile(event)">

        <div class="cockpit-header">
            <span>Config</span>
            <span class="text-sm text-muted">Profile • appearance • reminders • telegram • trust</span>
        </div>

        <div class="stack" style="gap: 24px;">
            <div class="cockpit-card stack" style="padding: 24px;">
                <div class="font-mono font-bold text-main">PROFILE</div>
                <form onsubmit="handleSaveNameConfig(event)" class="stack stack-sm" style="max-width: 620px;">
                    <label class="form-label">Name</label>
                    <div class="row flex-wrap" style="gap: 12px; align-items: stretch;">
                        <input type="text" class="tactical-input flex-1" id="config-input-name" placeholder="Your name" value="${escapeConfigHtml(hudConfigState.commanderName)}" maxlength="40" required>
                        <button type="submit" class="tactical-btn">Save</button>
                    </div>
                </form>
                <form onsubmit="handleSaveBirthdayConfig(event)" class="stack stack-sm" style="max-width: 620px;">
                    <label class="form-label">Birthday</label>
                    <div class="row flex-wrap" style="gap: 12px; align-items: stretch;">
                        <input type="date" class="tactical-input flex-1" id="config-input-birthday" value="${escapeConfigHtml(hudConfigState.birthday)}" max="${new Date().toISOString().slice(0, 10)}">
                        <button type="submit" class="tactical-btn">Set age</button>
                    </div>
                    <div class="text-sm text-muted" style="line-height: 1.6;">Used for the top-left age chip: years / months / days.</div>
                </form>
            </div>

            <div class="grid grid-cols-1 md-grid-cols-2" style="gap: 24px; align-items: stretch;">
            <div class="cockpit-card stack" style="padding: 24px;">
                    <div class="font-mono font-bold text-accent">APPEARANCE + NAV</div>
                    <div class="axis-section-overline">Theme</div>
                    <div class="grid grid-cols-1 md-grid-cols-2" style="gap: 10px;">
                        <button onclick="handleSelectTheme('mono')" class="tactical-btn axis-settings-choice ${hudConfigState.theme === 'mono' ? 'active' : ''}" style="justify-content: center; min-height: 42px; border-color: #e5e5e5;">MONO</button>
                        <button onclick="handleSelectTheme('warning')" class="tactical-btn axis-settings-choice ${hudConfigState.theme === 'warning' ? 'active' : ''}" style="justify-content: center; min-height: 42px; border-color: #d79a52;">DUNE</button>
                        <button onclick="handleSelectTheme('cyan')" class="tactical-btn axis-settings-choice ${hudConfigState.theme === 'cyan' ? 'active' : ''}" style="justify-content: center; min-height: 42px; border-color: #9eb8cf;">ICE</button>
                        <button onclick="handleSelectTheme('optimal')" class="tactical-btn axis-settings-choice ${hudConfigState.theme === 'optimal' ? 'active' : ''}" style="justify-content: center; min-height: 42px; border-color: #97b589;">MOSS</button>
                        <button onclick="handleSelectTheme('violet')" class="tactical-btn axis-settings-choice ${hudConfigState.theme === 'violet' ? 'active' : ''}" style="justify-content: center; min-height: 42px; border-color: #c78749;">AMBER</button>
                    </div>
                    <div class="axis-section-overline">Density</div>
                    <div class="grid grid-cols-1 md-grid-cols-2" style="gap: 10px;">
                        <button onclick="handleSelectFontPreset('modern')" class="tactical-btn axis-settings-choice ${hudConfigState.fontPreset === 'modern' ? 'active' : ''}" style="justify-content: center; min-height: 42px;">MODERN</button>
                        <button onclick="handleSelectFontPreset('default')" class="tactical-btn axis-settings-choice ${hudConfigState.fontPreset === 'default' ? 'active' : ''}" style="justify-content: center; min-height: 42px;">SYSTEM</button>
                        <button onclick="handleSelectFontPreset('compact')" class="tactical-btn axis-settings-choice ${hudConfigState.fontPreset === 'compact' ? 'active' : ''}" style="justify-content: center; min-height: 42px;">COMPACT</button>
                        <button onclick="handleSelectFontPreset('classic')" class="tactical-btn axis-settings-choice ${hudConfigState.fontPreset === 'classic' ? 'active' : ''}" style="justify-content: center; min-height: 42px;">CLASSIC</button>
                    </div>
                    <div class="axis-section-overline">Visible tabs</div>
                    <div class="grid font-mono text-base" style="grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px;">
                        ${['fitness', 'music', 'library', 'journal', 'design', 'nutrition', 'sleep'].map(mod => {
                            const isHidden = hudConfigState.hiddenModules.includes(mod);
                            return `
                                <label class="row cursor-pointer" style="background: rgba(255,255,255,0.03); padding: 10px 12px; border: 1px solid ${isHidden ? 'rgba(255,255,255,0.08)' : 'rgba(151,181,137,0.24)'}; gap: 10px; border-radius: 10px;">
                                    <input type="checkbox" ${!isHidden ? 'checked' : ''} onchange="toggleModuleNavTab('${mod}')"> ${mod.toUpperCase()}
                                </label>
                            `;
                        }).join('')}
                    </div>
                </div>

            <div class="cockpit-card stack" style="padding: 24px;">
                    <div class="row flex-wrap" style="justify-content: space-between; gap: 12px;">
                        <div class="font-mono font-bold text-cyan">TELEGRAM CAPTURE</div>
                        <span class="badge ${configOpsState.telegramStatus === 'ONLINE' ? 'badge-accent' : 'badge-muted'}">${configOpsState.telegramStatus}</span>
                    </div>
                    <div class="font-mono text-sm text-muted config-info-wrap">
                        /dashboard → today's score + open tasks, one-tap done<br>
                        /ritual <text> → add a daily ritual<br>
                        /log → today's fixed split (Sun/Mon/Tue + optional Wed)<br>
                        /split → full split spec & rules · /splitday → pick any day<br>
                        Voice note → transcribed, then routed the same way
                    </div>
                    <button type="button" onclick="probeTelegramCaptureBridge()" class="tactical-btn w-full text-center">CHECK TELEGRAM BRIDGE</button>
                </div>
            </div>

            <div class="cockpit-card stack" style="padding: 24px;">
                <div class="row flex-wrap" style="justify-content: space-between; gap: 12px;">
                    <div class="font-mono font-bold text-warning">REMINDERS</div>
                    <button type="button" class="tactical-btn" style="padding: 5px 10px; font-size: 0.68rem;" onclick="reloadConfigReminders()">${configRemindersState.loading ? 'SYNCING' : 'REFRESH'}</button>
                </div>
                <form onsubmit="handleReminderDraftSave(event)" class="stack stack-sm" style="max-width: 680px;">
                    <input type="text" class="tactical-input" placeholder="Reminder title" value="${escapeConfigHtml(configRemindersState.draftTitle)}" oninput="updateReminderDraft('title', this.value)" maxlength="120" required>
                    <input type="text" class="tactical-input" placeholder="Body (optional)" value="${escapeConfigHtml(configRemindersState.draftBody)}" oninput="updateReminderDraft('body', this.value)" maxlength="500">
                    <div class="row flex-wrap" style="gap: 12px; align-items: stretch;">
                        <input type="datetime-local" class="tactical-input flex-1" value="${escapeConfigHtml(configRemindersState.draftWhen)}" oninput="updateReminderDraft('when', this.value)" required>
                        <button type="submit" class="tactical-btn">Set reminder</button>
                    </div>
                    <div class="text-sm text-muted" style="line-height: 1.6;">Fires as a Windows toast through the tray app, and rides Telegram. List shows pending only.</div>
                    <div class="grid grid-cols-1 md-grid-cols-2" style="gap: 12px; margin-top: 4px;">
                        <div>
                            <div class="font-mono text-xs text-muted" style="margin-bottom: 4px;">REPEAT</div>
                            <select class="tactical-input w-full" onchange="updateReminderDraft('repeat', this.value)">
                                <option value="" ${configRemindersState.draftRepeat === '' ? 'selected' : ''}>One-shot</option>
                                <option value="daily" ${configRemindersState.draftRepeat === 'daily' ? 'selected' : ''}>Daily</option>
                                <option value="hourly" ${configRemindersState.draftRepeat === 'hourly' ? 'selected' : ''}>Hourly</option>
                                <option value="weekly" ${configRemindersState.draftRepeat === 'weekly' ? 'selected' : ''}>Weekly</option>
                            </select>
                        </div>
                        <div>
                            <div class="font-mono text-xs text-muted" style="margin-bottom: 4px;">CHANNELS</div>
                            <select class="tactical-input w-full" onchange="updateReminderDraft('channels', this.value)">
                                <option value="both" ${configRemindersState.draftChannels === 'both' ? 'selected' : ''}>Toast + Telegram</option>
                                <option value="toast" ${configRemindersState.draftChannels === 'toast' ? 'selected' : ''}>Toast only</option>
                                <option value="telegram" ${configRemindersState.draftChannels === 'telegram' ? 'selected' : ''}>Telegram only</option>
                            </select>
                        </div>
                    </div>
                </form>
                ${renderConfigRemindersListHTML()}
            </div>

            <div class="cockpit-card stack" style="padding: 24px;">
                <div class="font-mono font-bold text-optimal">TRUST CENTER</div>
                <div class="grid grid-cols-1 md-grid-cols-2" style="gap: 12px;">
                    <div class="cockpit-card-flat stack stack-sm" style="padding: 14px;">
                        <div class="text-sm text-muted font-mono">App version</div>
                        <div class="font-mono font-bold text-main config-info-wrap">${AXIS_APP_VERSION}</div>
                    </div>
                    <div class="cockpit-card-flat stack stack-sm" style="padding: 14px;">
                        <div class="text-sm text-muted font-mono">Schema version</div>
                        <div class="font-mono font-bold text-main config-info-wrap">${AXIS_SCHEMA_VERSION}</div>
                    </div>
                    <div class="cockpit-card-flat stack stack-sm" style="padding: 14px;">
                        <div class="text-sm text-muted font-mono">Build</div>
                        <div class="font-mono font-bold text-main config-info-wrap">${escapeConfigHtml(AXIS_BUILD_NAME)}</div>
                    </div>
                    <div class="cockpit-card-flat stack stack-sm" style="padding: 14px;">
                        <div class="text-sm text-muted font-mono">Last backup</div>
                        <div class="font-mono font-bold text-main config-info-wrap">${configOpsState.lastBackupAt ? escapeConfigHtml(configOpsState.lastBackupAt) : 'NONE'}</div>
                    </div>
                </div>
                <div class="row flex-wrap" style="gap: 8px;">
                    <button type="button" class="tactical-btn" onclick="exportAxisFullSnapshot()">EXPORT FULL SNAPSHOT</button>
                    <button type="button" class="tactical-btn" onclick="exportAxisSettingsSnapshot()">EXPORT SETTINGS ONLY</button>
                    <button type="button" class="tactical-btn" onclick="openAxisImportPicker()">IMPORT SNAPSHOT</button>
                </div>
                <div class="font-mono text-sm" style="color: var(--text-main); min-height: 18px;">${escapeConfigHtml(configOpsState.importStatus || '')}</div>
            </div>

            <div class="grid grid-cols-1 md-grid-cols-2" style="gap: 24px; align-items: start;">
                <div class="cockpit-card stack" style="padding: 24px; border-color: rgba(151,181,137,0.22);">
                    <div class="font-mono font-bold text-optimal">SERVER</div>
                    <div class="stack font-mono text-base" style="gap: 12px;">
                        <div class="row" style="justify-content: space-between; gap: 16px;">
                            <span class="text-muted">SERVER ACCESS</span>
                            <span class="text-optimal font-bold">NO KEYS IN BROWSER</span>
                        </div>
                        <div class="row" style="justify-content: space-between; gap: 16px;">
                            <span class="text-muted">CURRENT STATE</span>
                            <span id="config-db-mirror" class="text-main font-bold">${getDbMirrorStatus()}</span>
                        </div>
                    </div>
                    <button type="button" onclick="runServerConnectionTest()" class="tactical-btn w-full text-center" style="border-color: var(--hud-optimal);">TEST SERVER CONNECTION</button>
                    <div id="config-db-test-result" class="font-mono text-sm text-muted config-info-wrap">Supabase credentials should live in Vercel environment variables.</div>
                </div>

                <div class="cockpit-card stack" style="padding: 24px; border-color: rgba(173,181,191,0.22);">
                    <div class="font-mono font-bold text-cyan">SESSION</div>
                    <div class="font-mono text-muted config-info-wrap">Identifier + PIN are checked by your server. Session lives in a secure cookie.</div>
                    <div class="row font-mono" style="justify-content: space-between; gap: 16px;">
                        <span class="text-muted">CURRENT STATE</span>
                        <span class="font-bold" style="color: ${window.axisAuthState?.authenticated ? 'var(--hud-optimal)' : 'var(--hud-warning)'};">${window.axisAuthState?.authenticated ? 'AUTHENTICATED' : 'LOCKED'}</span>
                    </div>
                    <button onclick="logoutAxis()" class="tactical-btn cyan w-full text-center">Log out</button>
                </div>
            </div>

            <details class="axis-details">
                <summary>ADVANCED // TASK HISTORY + RESET</summary>
                <div class="axis-details-body">
                    <div class="cockpit-card stack" style="padding: 24px;">
                        <div class="row flex-wrap" style="justify-content: space-between; gap: 12px;">
                            <div class="font-mono font-bold text-main">TASK HISTORY</div>
                            <button type="button" onclick="loadConfigTaskHistory({ silent: false })" class="tactical-btn" style="padding: 6px 10px; font-size: 0.68rem;">Refresh</button>
                        </div>
                        <div id="config-task-history-list" class="stack stack-sm">${renderConfigTaskHistoryHTML()}</div>
                    </div>
        
                    <div class="cockpit-card stack" style="padding: 24px; border-color: rgba(191,122,104,0.22); background: linear-gradient(180deg, rgba(191,122,104,0.06), transparent);">
                        <div class="font-mono font-bold text-critical">RESET</div>
                        <div class="font-mono text-muted config-info-wrap">This clears local AXIS cache from this device only. Server data is not deleted here.</div>
                        <button onclick="handleFactoryReset()" class="tactical-btn w-full text-center" style="border-color: var(--hud-critical); color: var(--hud-critical); min-height: 46px;">Clear local cache</button>
                    </div>
                </div>
            </details>
        </div>
    `;
}

function renderConfigTaskHistoryHTML() {
    if (!configHistoryState.taskEvents.length) {
        return `<div class="font-mono text-sm text-muted" style="background: rgba(255,255,255,0.03); padding: 12px; border-radius: 16px;">No task history yet.</div>`;
    }
    return configHistoryState.taskEvents.slice(0, 12).map(item => `
        <div class="list-item" style="border-left: 3px solid var(--hud-cyan); align-items: flex-start;">
            <div class="flex-1">
                <div class="font-mono text-sm font-bold text-main">${escapeConfigHtml(item.title_snapshot || 'Task')}</div>
                <div class="font-mono text-sm text-muted" style="margin-top: 4px;">${String(item.event_type || '').toUpperCase()} • ${Number(item.points_snapshot || 1)} PTS ${item.is_daily_snapshot ? '• DAILY' : ''}</div>
                <div class="font-mono text-sm text-muted" style="margin-top: 4px;">${formatConfigHistoryTime(item.created_at)}</div>
            </div>
        </div>
    `).join('');
}

function formatConfigHistoryTime(value) {
    const d = new Date(value);
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    return `${day}/${month} ${h}:${m}`;
}

async function loadConfigTaskHistory({ silent = false } = {}) {
    if (!window.axisAuthState?.authenticated || typeof supabaseClient === 'undefined' || supabaseClient.mode !== 'online') return false;
    try {
        const resp = await fetch('/api/coredata', { method: 'GET', credentials: 'same-origin', cache: 'no-store' });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        configHistoryState.taskEvents = data.history || [];
        configHistoryState.loaded = true;
        configHistoryState.lastError = '';
        if (!silent) renderConfigView();
        return true;
    } catch (e) {
        configHistoryState.lastError = e.message || 'FAILED TO LOAD TASK HISTORY';
        return false;
    }
}

function getDbMirrorStatus() {
    const dbHud = document.getElementById('hud-db-status');
    return dbHud ? dbHud.textContent : 'UNINITIALIZED';
}

async function runServerConnectionTest() {
    const resultEl = document.getElementById('config-db-test-result');
    const mirrorEl = document.getElementById('config-db-mirror');

    if (resultEl) {
        resultEl.textContent = 'CONTACTING /api/auth?probe=1 ...';
        resultEl.style.color = 'var(--hud-cyan)';
    }

    try {
        const resp = await fetch('/api/auth?probe=1', {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store'
        });
        const data = await resp.json().catch(() => ({}));

        if (!resp.ok || !data.ok) {
            throw new Error(data.error || `HTTP ${resp.status}`);
        }

        if (typeof verifyDatabaseConnection === 'function') await verifyDatabaseConnection();
        if (mirrorEl) mirrorEl.textContent = getDbMirrorStatus();

        if (resultEl) {
            resultEl.textContent = `SERVER BRIDGE VERIFIED // ${data.checkedAt || 'READY'}`;
            resultEl.style.color = 'var(--hud-optimal)';
        }
    } catch (e) {
        if (mirrorEl) mirrorEl.textContent = getDbMirrorStatus();
        if (resultEl) {
            resultEl.textContent = `DB TEST FAILED // ${e.message}`;
            resultEl.style.color = 'var(--hud-critical)';
        }
    }
}

async function probeTelegramCaptureBridge() {
    try {
        const resp = await fetch('/api/telegram', { method: 'GET', credentials: 'same-origin', cache: 'no-store' });
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data.ok) configOpsState.telegramStatus = 'ONLINE';
        else if (resp.ok && data.configured) configOpsState.telegramStatus = 'DEGRADED';
        else if (resp.ok && data.status) configOpsState.telegramStatus = 'STANDBY';
        else configOpsState.telegramStatus = 'OFFLINE';
    } catch {
        configOpsState.telegramStatus = 'OFFLINE';
    }
    const active = document.getElementById('module-config')?.classList.contains('active');
    if (active) renderConfigView();
}

async function gatherAxisSnapshot() {
    const endpointList = [
        ['/api/daily', 'daily'],
        ['/api/coredata', 'core'],
        ['/api/fitness', 'fitness'],
        ['/api/nutrition', 'nutrition'],
        ['/api/journal', 'journal'],
        ['/api/sleep', 'sleep']
    ];

    const results = await Promise.allSettled(endpointList.map(async ([url, key]) => {
        const resp = await fetch(url, { method: 'GET', credentials: 'same-origin', cache: 'no-store' });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        return [key, data];
    }));

    const server = {};
    results.forEach(item => {
        if (item.status === 'fulfilled') {
            const [key, value] = item.value;
            server[key] = value;
        }
    });

    return {
        exportedAt: new Date().toISOString(),
        appVersion: AXIS_APP_VERSION,
        schemaVersion: AXIS_SCHEMA_VERSION,
        buildName: AXIS_BUILD_NAME,
        local: {
            commanderName: localStorage.getItem('axis_commander_name') || '',
            birthday: localStorage.getItem('axis_birthday') || '',
            theme: localStorage.getItem('axis_theme') || 'mono',
            fontPreset: localStorage.getItem('axis_font_preset') || '',
            hiddenModules: safeParseConfigLocal('axis_hidden_modules', [])
        },
        server
    };
}

function downloadAxisJsonFile(fileName, payload) {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

async function exportAxisFullSnapshot() {
    try {
        const snapshot = await gatherAxisSnapshot();
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        downloadAxisJsonFile(`axis_full_snapshot_${stamp}.json`, snapshot);
        configOpsState.lastBackupAt = new Date().toLocaleString();
        localStorage.setItem('axis_last_backup_at', configOpsState.lastBackupAt);
        configOpsState.importStatus = 'Full snapshot exported.';
        renderConfigView();
    } catch (e) {
        configOpsState.importStatus = `Export failed: ${e.message}`;
        renderConfigView();
    }
}

function exportAxisSettingsSnapshot() {
    const payload = {
        exportedAt: new Date().toISOString(),
        appVersion: AXIS_APP_VERSION,
        schemaVersion: AXIS_SCHEMA_VERSION,
        local: {
            commanderName: localStorage.getItem('axis_commander_name') || '',
            birthday: localStorage.getItem('axis_birthday') || '',
            theme: localStorage.getItem('axis_theme') || 'mono',
            fontPreset: localStorage.getItem('axis_font_preset') || '',
            hiddenModules: safeParseConfigLocal('axis_hidden_modules', [])
        }
    };
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    downloadAxisJsonFile(`axis_settings_snapshot_${stamp}.json`, payload);
    configOpsState.lastBackupAt = new Date().toLocaleString();
    localStorage.setItem('axis_last_backup_at', configOpsState.lastBackupAt);
    configOpsState.importStatus = 'Settings snapshot exported.';
    renderConfigView();
}

function openAxisImportPicker() {
    document.getElementById('axis-import-file')?.click();
}

async function handleAxisImportFile(event) {
    const file = event?.target?.files?.[0];
    if (!file) return;
    try {
        const raw = await file.text();
        const data = JSON.parse(raw);
        await importAxisSnapshot(data);
        configOpsState.importStatus = 'Snapshot import applied.';
        renderConfigView();
    } catch (e) {
        configOpsState.importStatus = `Import failed: ${e.message}`;
        renderConfigView();
    } finally {
        if (event?.target) event.target.value = '';
    }
}

async function importAxisSnapshot(snapshot = {}) {
    const local = snapshot.local || {};
    if (local.commanderName) localStorage.setItem('axis_commander_name', local.commanderName);
    if (local.birthday) localStorage.setItem('axis_birthday', local.birthday);
    if (local.theme) localStorage.setItem('axis_theme', local.theme);
    if (local.fontPreset) localStorage.setItem('axis_font_preset', local.fontPreset);
    if (Array.isArray(local.hiddenModules)) localStorage.setItem('axis_hidden_modules', JSON.stringify(local.hiddenModules));

    hudConfigState.commanderName = local.commanderName || hudConfigState.commanderName;
    hudConfigState.birthday = local.birthday || hudConfigState.birthday;
    hudConfigState.theme = local.theme || hudConfigState.theme;
    hudConfigState.fontPreset = local.fontPreset || hudConfigState.fontPreset;
    hudConfigState.hiddenModules = Array.isArray(local.hiddenModules) ? local.hiddenModules : hudConfigState.hiddenModules;
    applyStoredTheme(hudConfigState.theme);
    applyStoredFont(hudConfigState.fontPreset);
    updateNavTabsVisibility();
    if (typeof updateHudAgeChip === 'function') updateHudAgeChip();
    if (typeof refreshCoreView === 'function') refreshCoreView();

    const nutrition = snapshot.server?.nutrition || {};
    for (const row of nutrition.customFoods || []) {
        await fetch('/api/nutrition', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'save-custom-food', ...row })
        });
    }
    for (const row of nutrition.mealTemplates || []) {
        await fetch('/api/nutrition', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'save-template', ...row })
        });
    }

    const core = snapshot.server?.core || {};
    if (core.balance?.amount != null) {
        await fetch('/api/coredata', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'balance', label: core.balance.label || 'Main Balance', amount: core.balance.amount })
        });
    }
    for (const marker of core.markers || []) {
        await fetch('/api/coredata', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'marker-save', title: marker.title, targetDate: marker.target_date, markerType: marker.marker_type, note: marker.note, isDone: marker.is_done })
        });
    }

    await loadConfigTaskHistory({ silent: true });
}

function handleSaveNameConfig(e) {
    e.preventDefault();
    const name = document.getElementById('config-input-name').value.trim() || 'AXIS';
    hudConfigState.commanderName = name;
    localStorage.setItem('axis_commander_name', name);

    if (typeof refreshCoreView === 'function') refreshCoreView();
    if (typeof prepareAxisGreeting === 'function') prepareAxisGreeting();
    renderConfigView();
}

function handleSaveBirthdayConfig(e) {
    e.preventDefault();
    const birthday = String(document.getElementById('config-input-birthday')?.value || '').trim();
    hudConfigState.birthday = birthday;
    if (birthday) {
        localStorage.setItem('axis_birthday', birthday);
    } else {
        localStorage.removeItem('axis_birthday');
    }
    if (typeof updateHudAgeChip === 'function') updateHudAgeChip();
    renderConfigView();
}

function handleSelectTheme(newTheme) {
    hudConfigState.theme = newTheme;
    localStorage.setItem('axis_theme', newTheme);
    applyStoredTheme(newTheme);
    renderConfigView();
}

function handleSelectFontPreset(preset) {
    hudConfigState.fontPreset = preset;
    localStorage.setItem('axis_font_preset', preset);
    applyStoredFont(preset);
    renderConfigView();
}

function applyStoredTheme(themeName) {
    const root = document.documentElement;
    root.classList.remove('theme-mono');
    if (themeName === 'mono') {
        root.classList.add('theme-mono');
        // Palette tokens are handled by .theme-mono in styles.css.
        // Force accent to pure white for full monochrome.
        root.style.setProperty('--hud-violet', '#f5f5f5');
        root.style.setProperty('--hud-violet-glow', 'rgba(245, 245, 245, 0.18)');
        root.style.setProperty('--hud-violet-subtle', 'rgba(245, 245, 245, 0.08)');
        return;
    }
    if (themeName === 'cyan') {
        root.style.setProperty('--hud-violet', '#a8bfd5');
        root.style.setProperty('--hud-violet-glow', 'rgba(168, 191, 213, 0.25)');
        root.style.setProperty('--hud-violet-subtle', 'rgba(168, 191, 213, 0.12)');
    } else if (themeName === 'optimal') {
        root.style.setProperty('--hud-violet', '#97b589');
        root.style.setProperty('--hud-violet-glow', 'rgba(151, 181, 137, 0.25)');
        root.style.setProperty('--hud-violet-subtle', 'rgba(151, 181, 137, 0.12)');
    } else if (themeName === 'violet') {
        root.style.setProperty('--hud-violet', '#c78749');
        root.style.setProperty('--hud-violet-glow', 'rgba(199, 135, 73, 0.24)');
        root.style.setProperty('--hud-violet-subtle', 'rgba(199, 135, 73, 0.11)');
    } else {
        // warning / dune (default warm accent)
        root.style.setProperty('--hud-violet', '#d79a52');
        root.style.setProperty('--hud-violet-glow', 'rgba(215, 154, 82, 0.22)');
        root.style.setProperty('--hud-violet-subtle', 'rgba(215, 154, 82, 0.10)');
    }
}

function applyStoredFont(preset) {
    if (preset === 'modern') {
        document.documentElement.style.setProperty('--font-body', 'Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif');
        document.documentElement.style.setProperty('--font-mono', 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace');
    } else if (preset === 'compact') {
        document.documentElement.style.setProperty('--font-body', 'Arial, Helvetica, sans-serif');
        document.documentElement.style.setProperty('--font-mono', 'Consolas, "Lucida Console", monospace');
    } else if (preset === 'classic') {
        document.documentElement.style.setProperty('--font-body', 'Georgia, "Times New Roman", serif');
        document.documentElement.style.setProperty('--font-mono', 'Courier New, Courier, monospace');
    } else {
        document.documentElement.style.setProperty('--font-body', 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif');
        document.documentElement.style.setProperty('--font-mono', 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace');
    }
}

function toggleModuleNavTab(targetMod) {
    const idx = hudConfigState.hiddenModules.indexOf(targetMod);
    if (idx === -1) {
        hudConfigState.hiddenModules.push(targetMod);
    } else {
        hudConfigState.hiddenModules.splice(idx, 1);
    }
    localStorage.setItem('axis_hidden_modules', JSON.stringify(hudConfigState.hiddenModules));
    updateNavTabsVisibility();
    renderConfigView();
}

// ------------------------------------------
// REMINDERS (server: /api/daily?ns=reminders)
// ------------------------------------------

function updateReminderDraft(field, value) {
    if (field === 'title') configRemindersState.draftTitle = String(value || '');
    if (field === 'body') configRemindersState.draftBody = String(value || '');
    if (field === 'when') configRemindersState.draftWhen = String(value || '');
    if (field === 'repeat') configRemindersState.draftRepeat = String(value || '');
    if (field === 'channels') configRemindersState.draftChannels = String(value || '');
}

function formatConfigReminderWhen(iso) {
    const time = new Date(iso).getTime();
    if (Number.isNaN(time)) return '';
    const diff = time - Date.now();
    const absMs = Math.abs(diff);
    const min = Math.round(absMs / 60000);
    const hr = Math.round(absMs / 3600000);
    const day = Math.round(absMs / 86400000);
    let rel;
    if (min < 60) rel = min === 0 ? 'now' : `${min} min`;
    else if (hr < 24) rel = `${hr} hr`;
    else rel = `${day} d`;
    rel = diff >= 0 ? `in ${rel}` : `${rel} ago`;
    const date = new Date(iso);
    const pad = (n) => String(n).padStart(2, '0');
    const local = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    return `${rel} • ${local}`;
}

function renderConfigRemindersListHTML() {
    if (configRemindersState.error) {
        return `<div class="text-sm font-mono" style="color: var(--hud-critical);">${escapeConfigHtml(configRemindersState.error)}</div>`;
    }
    if (!configRemindersState.loaded) {
        return `<div class="text-sm text-muted font-mono">Loading reminders…</div>`;
    }
    if (!configRemindersState.items.length) {
        return `<div class="text-sm text-muted font-mono" style="background: rgba(255,255,255,0.03); padding: 12px; border-radius: 16px;">No pending reminders.</div>`;
    }
    return `<div class="stack stack-sm">${configRemindersState.items.map(item => `
        <div class="list-item" style="align-items: flex-start; gap: 12px;">
            <div class="flex-1" style="min-width: 0;">
                <div style="font-size: 0.9rem; color: var(--text-main); line-height: 1.5;">${escapeConfigHtml(item.title)}</div>
                ${item.body ? `<div class="text-sm text-muted" style="margin-top: 2px;">${escapeConfigHtml(item.body)}</div>` : ''}
                <div class="text-sm text-muted font-mono" style="margin-top: 4px;">${formatConfigReminderWhen(item.fire_at)}</div>
            </div>
            <button type="button" class="tactical-btn" style="padding: 4px 8px; font-size: 0.62rem; border-color: var(--hud-critical); color: var(--hud-critical); flex-shrink: 0;" onclick="handleReminderCancel(${Number(item.id)})">CANCEL</button>
        </div>`).join('')}</div>`;
}

async function loadConfigReminders() {
    if (!window.axisAuthState?.authenticated) {
        configRemindersState.error = 'LOCKED';
        return false;
    }
    configRemindersState.loading = true;
    try {
        const resp = await fetch('/api/daily?ns=reminders&action=pending', { method: 'GET', credentials: 'same-origin', cache: 'no-store' });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        configRemindersState.items = Array.isArray(data.reminders) ? data.reminders : [];
        configRemindersState.loaded = true;
        configRemindersState.error = '';
    } catch (e) {
        configRemindersState.error = `Reminders load failed: ${e.message || e}`;
    } finally {
        configRemindersState.loading = false;
    }
    if (document.getElementById('module-config')?.classList.contains('active')) renderConfigView();
    return !configRemindersState.error;
}

function reloadConfigReminders() {
    configRemindersState.loaded = false;
    configRemindersState.error = '';
    loadConfigReminders();
    renderConfigView();
}

async function handleReminderDraftSave(e) {
    e.preventDefault();
    const title = String(configRemindersState.draftTitle || '').trim();
    const when = String(configRemindersState.draftWhen || '').trim();
    if (!title || !when) return;
    const fireAt = new Date(when);
    if (Number.isNaN(fireAt.getTime())) return;
    const repeat = String(configRemindersState.draftRepeat || '').trim().toLowerCase();
    const allowedRepeat = ['daily', 'hourly', 'weekly', ''];
    const channels = String(configRemindersState.draftChannels || 'both').trim().toLowerCase();
    const allowedChannels = ['toast', 'telegram', 'both'];
    try {
        const resp = await fetch('/api/daily?ns=reminders', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ns: 'reminders',
                action: 'create',
                title,
                body: String(configRemindersState.draftBody || '').trim(),
                fire_at: fireAt.toISOString(),
                repeat_interval: allowedRepeat.includes(repeat) ? repeat : '',
                channels: allowedChannels.includes(channels) ? channels : 'both'
            })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        configRemindersState.draftTitle = '';
        configRemindersState.draftBody = '';
        configRemindersState.draftWhen = '';
        configRemindersState.draftRepeat = '';
        configRemindersState.draftChannels = 'both';
        await loadConfigReminders();
        renderConfigView();
    } catch (err) {
        configRemindersState.error = `Reminder save failed: ${err.message || err}`;
        renderConfigView();
    }
}

async function handleReminderCancel(id) {
    if (!confirm('Cancel this reminder?')) return;
    try {
        const resp = await fetch('/api/daily?ns=reminders', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ns: 'reminders', action: 'ack', reminder_id: Number(id) })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        configRemindersState.items = configRemindersState.items.filter(item => Number(item.id) !== Number(id));
        renderConfigView();
    } catch (e) {
        configRemindersState.error = `Cancel failed: ${e.message || e}`;
        renderConfigView();
    }
}

function updateNavTabsVisibility() {
    ['fitness', 'music', 'library', 'journal', 'design', 'nutrition'].forEach(mod => {
        const btn = document.getElementById(`tab-${mod}`);
        if (btn) {
            const isHidden = hudConfigState.hiddenModules.includes(mod);
            btn.style.display = isHidden ? 'none' : 'inline-flex';
        }
    });
}

function handleFactoryReset() {
    if (confirm('Clear local AXIS cache from this device?')) {
        const preservedTheme = localStorage.getItem('axis_theme');
        localStorage.clear();
        if (preservedTheme) localStorage.setItem('axis_theme', preservedTheme);
        window.location.reload();
    }
}

function escapeConfigHtml(text) {
    return String(text || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
