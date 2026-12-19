/* ------------------------------------------
   AXIS OS // nutrition.js
   Nutrition + hydration server integration
   ------------------------------------------ */

let nutritionState = {
    rows: [],
    todayRows: [],
    totals: { calories: 0, protein: 0, carbs: 0, fat: 0 },
    targets: { calories: 2650, protein: 140, carbs: 330, fat: 70 },
    syncMode: 'local',
    lastError: '',
    isEditing: false,
    draft: '',
    defaultMode: localStorage.getItem('axis_nutrition_default_mode') || 'cooked',
    latestBatch: null,
    editingBatchLoggedAt: null,
    customFoods: [],
    mealTemplates: [],
    draftTemplateName: '',
    customFoodDraft: {
        name: '',
        aliases: '',
        calories_per_100g: '',
        protein_per_100g: '',
        carbs_per_100g: '',
        fat_per_100g: '',
        grams_per_piece: ''
    }
};

function initNutrition() {
    renderNutritionView();
    loadNutritionFromServer({ silent: true });
    scheduleMfpAutoSync();
}

const MFP_AUTO_SYNC_INTERVAL_MS = 60 * 60 * 1000; // 60 min
const MFP_AUTO_SYNC_ERROR_BACKOFF_MS = 15 * 60 * 1000; // 15 min
let mfpAutoSyncScheduled = false;

function scheduleMfpAutoSync() {
    if (mfpAutoSyncScheduled) return;
    mfpAutoSyncScheduled = true;
    setTimeout(() => maybeAutoSyncMfp(), 3500);
    setInterval(() => maybeAutoSyncMfp(), MFP_AUTO_SYNC_INTERVAL_MS);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) maybeAutoSyncMfp();
    });
}

function maybeAutoSyncMfp() {
    if (mfpSyncInFlight || document.hidden) return;
    if (!shouldUseNutritionServer()) return;
    const now = Date.now();
    const lastOk = Number(localStorage.getItem('axis_mfp_last_auto_ts') || 0);
    const lastErr = Number(localStorage.getItem('axis_mfp_last_auto_err_ts') || 0);
    if (lastOk && now - lastOk < MFP_AUTO_SYNC_INTERVAL_MS) return;
    if (lastErr && now - lastErr < MFP_AUTO_SYNC_ERROR_BACKOFF_MS) return;
    triggerMfpServerSync(null, { silent: true });
}

// Local day key (YYYY-MM-DD) — used to tag MFP-sourced water so the
// hydration card can show exactly where today's number came from.
function axisNutritionDayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function isMfpWaterToday() {
    return localStorage.getItem('axis_mfp_water_day') === axisNutritionDayKey();
}

function renderNutritionView() {
    const container = document.getElementById('module-nutrition');
    if (!container) return;

    const waterLiters = typeof todayTelemetry !== 'undefined' ? todayTelemetry.waterLiters : 0;
    const waterTaps = Math.min(7, Math.floor(waterLiters / 0.6));
    const mfpWater = isMfpWaterToday();
    const todayItemCount = (nutritionState.todayRows || []).length;

    container.innerHTML = `
        <div class="cockpit-header">
            <span>NUTRITION</span>
            <span class="text-sm text-muted">${nutritionState.syncMode === 'server' ? 'SERVER SYNC' : 'LOCAL / STANDBY'}</span>
        </div>

        <div class="stack" style="gap: 24px;">
            <div class="cockpit-card stack" style="padding: 20px;">
                <div class="row flex-wrap" style="justify-content: space-between; gap: 12px;">
                    <div class="font-mono font-bold text-optimal">TODAY SUMMARY</div>
                    <div class="text-sm text-muted">${todayItemCount ? todayItemCount + ' ITEMS TODAY' : 'AWAITING MFP SYNC'}</div>
                </div>
                <div class="nutrition-summary-grid">
                    ${renderNutritionMetricCard('Calories', nutritionState.totals.calories, nutritionState.targets.calories, 'kcal', 'var(--hud-violet)')}
                    ${renderNutritionMetricCard('Protein', nutritionState.totals.protein, nutritionState.targets.protein, 'g', 'var(--hud-optimal)')}
                    ${renderNutritionMetricCard('Carbs', nutritionState.totals.carbs, nutritionState.targets.carbs, 'g', 'var(--hud-cyan)')}
                    ${renderNutritionMetricCard('Fat', nutritionState.totals.fat, nutritionState.targets.fat, 'g', 'var(--hud-warning)')}
                </div>
            </div>

            <div class="grid grid-cols-1 md-grid-cols-2 nutrition-top-grid" style="gap: 24px; align-items: stretch;">
                <div class="cockpit-card stack" style="padding: 20px;">
                    <div class="row flex-wrap" style="justify-content: space-between; gap: 12px;">
                        <div class="font-mono font-bold text-accent">MFP SOURCE</div>
                        <span id="axis-mfp-config-state" class="font-mono" style="font-size: 0.62rem; opacity: 0.75;">checking…</span>
                    </div>
                    <div class="axis-quiet-note">
                        Meals and water sync directly from MyFitnessPal. Log in MFP, then sync here.
                    </div>
                    ${renderMfpServerSyncButton()}
                </div>

                <div class="cockpit-card stack" style="padding: 20px;">
                    <div class="row flex-wrap font-mono font-bold text-cyan" style="justify-content: space-between; gap: 12px;">
                        <span>HYDRATION</span>
                        <span class="text-sm text-muted">600ML • GOAL 4.0L</span>
                    </div>

                    <div class="font-mono font-bold text-main" style="font-size: 1.3rem;">
                        ${waterLiters.toFixed(1)} L / 4.0 L
                    </div>

                    ${mfpWater
                        ? `<div class="badge" style="align-self: flex-start; font-size: 0.58rem; padding: 3px 7px; min-height: 22px; background: rgba(151, 181, 137, 0.12); border: 1px solid rgba(151, 181, 137, 0.22); color: var(--hud-optimal); letter-spacing: 0.08em;">MEASURED // MFP</div>`
                        : `<div class="badge" style="align-self: flex-start; font-size: 0.58rem; padding: 3px 7px; min-height: 22px; background: rgba(184, 190, 200, 0.08); border: 1px solid rgba(184, 190, 200, 0.18); color: var(--hud-cyan); letter-spacing: 0.08em;">FROM YOUR TAPS</div>`}

                    <div class="row flex-wrap" style="gap: 12px; margin-bottom: 8px;">
                        ${typeof renderWaterCartridgesHTML === 'function' ? renderWaterCartridgesHTML(waterTaps) : ''}
                    </div>

                    <div class="row font-mono text-sm text-muted" style="justify-content: space-between;">
                        <span>${mfpWater ? 'MFP SETS THIS — TAPS OVERRIDE UNTIL NEXT SYNC' : 'TAP TO UPDATE WATER'}</span>
                        <button class="tactical-btn" style="padding: 4px 10px; font-size: 0.68rem;" onclick="resetWaterFromNutrition()">RESET</button>
                    </div>
                </div>
            </div>

            <div class="cockpit-card stack" style="padding: 20px;">
                <div class="row flex-wrap" style="justify-content: space-between; gap: 12px;">
                    <div class="font-mono font-bold text-main">RECENT ENTRIES</div>
                    <div class="row flex-wrap" style="gap: 8px;">
                        <button class="tactical-btn" type="button" style="padding: 6px 12px; font-size: 0.68rem;" onclick="undoLastNutritionBatch()">UNDO LAST</button>
                        <button class="tactical-btn" type="button" style="padding: 6px 12px; font-size: 0.68rem; border-color: var(--hud-critical); color: var(--hud-critical);" onclick="resetNutritionLogs()">CLEAR</button>
                    </div>
                </div>
                <div class="stack" style="gap: 10px;">
                    ${renderNutritionRowsHTML()}
                </div>
            </div>
        </div>
    `;

    if (typeof setTimeout === 'function') setTimeout(probeMfpConfig, 0);
}

// Probes GET /api/mfp-sync to show whether MFP creds + nightly cron are
// configured — answers "will the sync work?" before you tap it.
async function probeMfpConfig() {
    const el = document.getElementById('axis-mfp-config-state');
    if (!el) return;
    try {
        const resp = await fetch('/api/mfp-sync', { method: 'GET', credentials: 'same-origin', cache: 'no-store' });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(String(resp.status));
        const creds = data.mfp_configured ? 'CREDS SET' : 'CREDS MISSING';
        const cron = data.cron_enabled ? 'CRON ON' : 'CRON OFF';
        el.textContent = `${creds} · ${cron}`;
        el.style.color = data.mfp_configured ? 'var(--hud-optimal)' : 'var(--hud-critical)';
    } catch {
        el.textContent = 'config probe failed';
        el.style.color = 'var(--hud-warning)';
    }
}

function renderNutritionMetricCard(label, value, target, unit, color) {
    const pct = Math.max(0, Math.min(100, (value / Math.max(target, 1)) * 100));
    return `
        <div class="stack cockpit-card-flat" style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); padding: 14px; gap: 8px; border-radius: 18px;">
            <div class="font-mono text-sm text-muted">${label}</div>
            <div class="font-mono font-bold" style="font-size: 1.2rem; color: ${color};">${Math.round(value)} / ${target} ${unit}</div>
            <div class="progress-bar">
                <div class="progress-fill" style="width: ${pct}%; background: ${color};"></div>
            </div>
        </div>
    `;
}

function nutritionSourceBadge(source) {
    const s = String(source || '').toLowerCase();
    if (!s) return '';
    if (s.includes('apple_health') || s.includes('myfitnesspal') || s.includes('healthkit')) {
        return `<span class="badge" style="font-size: 0.58rem; padding: 3px 7px; min-height: 22px; background: rgba(151, 181, 137, 0.12); border: 1px solid rgba(151, 181, 137, 0.22); color: var(--hud-optimal); letter-spacing: 0.08em;">MFP</span>`;
    }
    if (s.startsWith('usda')) {
        return `<span class="badge" style="font-size: 0.58rem; padding: 3px 7px; min-height: 22px; background: rgba(184, 190, 200, 0.10); border: 1px solid rgba(184, 190, 200, 0.18); color: var(--hud-cyan); letter-spacing: 0.08em;">USDA</span>`;
    }
    if (s.startsWith('custom')) {
        return `<span class="badge" style="font-size: 0.58rem; padding: 3px 7px; min-height: 22px; background: rgba(215, 154, 82, 0.10); border: 1px solid rgba(215, 154, 82, 0.20); color: var(--hud-warning); letter-spacing: 0.08em;">CUSTOM</span>`;
    }
    if (s.startsWith('db')) {
        return `<span class="badge" style="font-size: 0.58rem; padding: 3px 7px; min-height: 22px; background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(255, 255, 255, 0.10); color: var(--text-muted); letter-spacing: 0.08em;">LOCAL</span>`;
    }
    return '';
}

// Inline link to install the iOS Shortcut.
//
// iOS Safari refuses to import unsigned .shortcut files (the
// 'unsigned shortcut file is not supported' error). The shortcut
// we ship is a real Apple binary plist but the structural format
// isn't enough — iOS 15+ requires a cryptographic signature
// from Apple's signing service. There are three ways to get one:
//
// 1) The Cherri Playground at playground.cherrilang.org. The user
//    decompiles the .shortcut on the decompilation page, pastes
//    the Cherri source into the playground, taps Export. The
//    playground routes the file through HubSign (RoutineHub's
//    community signing service) which applies a real Apple
//    signature. The user gets a signed file that imports on
//    iOS. Trade-off: third party sees the shortcut structure.
// 2) Build the shortcut manually on the iPhone. 10 actions, ~3
//    minutes. Most reliable. See SHORTCUTS_NUTRITION_SETUP.md.
// 3) Sign with a Mac. One `shortcuts sign` command.
//
// The link below gives the user all three options inline in
// the Nutrition page so they can pick the path that fits.
//
// THE iOS SHORTCUT IS NOW A FALLBACK. The primary path is the
// server-side MFP scraper (see renderMfpServerSyncButton below).
// The iOS Shortcut stays for users who want a phone-native path
// that doesn't depend on MFP creds in Vercel.

// Server-side MFP sync button. Hits /api/mfp-sync which logs into
// MFP via the mobile-app OAuth flow (MFP_USERNAME/MFP_PASSWORD env
// vars), reads today's diary meal totals, and writes them to
// nutrition_logs (one entry per non-empty meal, day totals exact).
// The button is a quiet text link, not a heavy CTA button (PROTOCOL 14).
function renderMfpServerSyncButton() {
    const lastSync = localStorage.getItem('axis_mfp_last_sync') || '';
    const rawResult = localStorage.getItem('axis_mfp_last_result') || '';
    // MFP/API errors can carry raw markup; strip tags, collapse, cap.
    const lastResult = rawResult.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 280);
    const isError = /^error/i.test(lastResult);
    return `
        <div style="margin-top: 6px; display: flex; flex-direction: column; gap: 8px; align-items: flex-start;">
            <button id="axis-mfp-sync-link" type="button" class="tactical-btn" onclick="triggerMfpServerSync(event)">Sync from MFP now</button>
            ${lastSync ? `<div style="font-size: 0.62rem; line-height: 1.55; padding: 7px 9px; border-radius: 6px; word-break: break-word; white-space: normal; opacity: 0.9; border: 1px solid ${isError ? 'rgba(217, 119, 119, 0.35)' : 'rgba(151, 181, 137, 0.22)'}; background: ${isError ? 'rgba(217, 119, 119, 0.07)' : 'rgba(151, 181, 137, 0.07)'}; color: ${isError ? 'var(--hud-critical)' : 'var(--hud-optimal)'};">last sync: ${escapeNutritionHtml(lastSync)}${lastResult ? '<br>' + escapeNutritionHtml(lastResult) : ''}</div>` : ''}
        </div>
    `;
}

// Background sync: tap once, keep using the app. The chip pulses while
// the server chain (6 network calls) runs; the page never locks. A
// module-level guard prevents parallel syncs. Completion re-renders
// once with fresh data — the result lives in localStorage, so it
// survives tab switches and full reloads.
let mfpSyncInFlight = false;

async function triggerMfpServerSync(event) {
    if (event) event.preventDefault();
    if (mfpSyncInFlight) return;
    mfpSyncInFlight = true;

    const link = document.getElementById('axis-mfp-sync-link');
    const chip = document.getElementById('axis-mfp-config-state');
    if (link) { link.style.opacity = '0.45'; link.style.pointerEvents = 'none'; }
    if (chip) {
        chip.textContent = 'SYNCING MFP…';
        chip.classList.add('axis-pulse');
        chip.style.color = 'var(--hud-cyan)';
    }

    try {
        const resp = await fetch('/api/mfp-sync', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
        });
        const data = await resp.json().catch(() => ({}));
        const now = new Date().toLocaleString();
        localStorage.setItem('axis_mfp_last_sync', now);
        if (data.ok) {
            localStorage.setItem('axis_mfp_last_auto_ts', String(Date.now()));
            localStorage.removeItem('axis_mfp_last_auto_err_ts');
            const written = data.items_written ?? 0;
            const found = data.items_found ?? 0;
            // Hydration: adopt MFP's measured water (only sent when > 0).
            if (typeof data.water_liters === 'number' && data.water_liters > 0 && typeof todayTelemetry !== 'undefined') {
                todayTelemetry.waterLiters = data.water_liters;
                localStorage.setItem('axis_today_water', data.water_liters);
                localStorage.setItem('axis_mfp_water_day', axisNutritionDayKey());
            }
            const waterPart = typeof data.water_liters === 'number' && data.water_liters > 0
                ? ` + water ${data.water_liters}L`
                : (data.water_error
                    ? ` · water failed: ${String(data.water_error).slice(0, 120)}`
                    : (data.water_seen === 0 ? ' · no water logged in MFP today' : ''));
            const result = data.message
                ? `${data.message}${waterPart}`
                : `${written} meal entries written (${found} in MFP)${waterPart}`;
            localStorage.setItem('axis_mfp_last_result', result);
            console.log('MFP sync OK:', data);
            if (typeof loadNutritionFromServer === 'function') {
                await loadNutritionFromServer({ silent: true });
            }
            if (typeof refreshCoreView === 'function') refreshCoreView();
            renderNutritionView();
        } else {
            localStorage.setItem('axis_mfp_last_auto_err_ts', String(Date.now()));
            const err = data.error || data.message || 'sync failed';
            localStorage.setItem('axis_mfp_last_result', 'error: ' + err);
            console.warn('MFP sync error:', err, data.hint || '');
            renderNutritionView();
        }
    } catch (e) {
        localStorage.setItem('axis_mfp_last_auto_err_ts', String(Date.now()));
        const now = new Date().toLocaleString();
        localStorage.setItem('axis_mfp_last_sync', now);
        localStorage.setItem('axis_mfp_last_result', 'error: ' + (e?.message || 'unknown'));
        console.warn('MFP sync failed:', e);
        renderNutritionView();
    } finally {
        mfpSyncInFlight = false;
    }
}
function renderNutritionRowsHTML() {
    if (!nutritionState.rows.length) {
        return `<div class="font-mono text-sm text-muted" style="background: rgba(255,255,255,0.03); padding: 12px; border-radius: 16px;">No nutrition entries yet.</div>`;
    }
    return nutritionState.rows.slice(0, 10).map(row => {
        const badge = nutritionSourceBadge(row.source);
        return `
        <div class="list-item" style="align-items: flex-start; gap: 12px;">
            <div class="flex-1" style="min-width: 0;">
                <div class="row" style="gap: 8px; align-items: center; flex-wrap: wrap;">
                    <div class="text-base font-bold text-main">${escapeNutritionHtml(row.description)}</div>
                    ${badge}
                </div>
                <div class="text-sm text-muted">${row.quantity} ${row.unit} • ${formatNutritionTime(row.logged_at)}</div>
                <div class="text-sm text-muted" style="margin-top: 4px;">P ${Math.round(Number(row.protein || 0))}g • C ${Math.round(Number(row.carbs || 0))}g • F ${Math.round(Number(row.fat || 0))}g</div>
            </div>
            <div class="stack" style="gap: 8px; align-items: flex-end;">
                <div class="text-right text-sm text-optimal font-bold flex-shrink-0">${Math.round(row.calories)} kcal</div>
                <button type="button" class="tactical-btn" style="padding: 4px 8px; font-size: 0.62rem;" onclick="deleteNutritionRowItem('${row.id}')">DEL</button>
            </div>
        </div>
    `;
    }).join('');
}

function renderMealTemplatesHTML() {
    if (!nutritionState.mealTemplates.length) {
        return `<div class="font-mono text-sm text-muted" style="background: rgba(255,255,255,0.03); padding: 12px;">No templates yet.</div>`;
    }
    return nutritionState.mealTemplates.map(template => `
        <div class="list-item" style="align-items: flex-start; gap: 12px;">
            <div class="flex-1" style="min-width: 0;">
                <div class="font-mono text-sm font-bold text-main">${escapeNutritionHtml(template.name)}</div>
                <div class="text-sm text-muted" style="margin-top: 4px; white-space: pre-wrap;">${escapeNutritionHtml(template.body_text || '')}</div>
                <div class="text-sm text-muted" style="margin-top: 4px;">MODE: ${(template.default_mode || 'auto').toUpperCase()}</div>
            </div>
            <div class="stack" style="gap: 6px;">
                <button class="tactical-btn" type="button" style="padding: 4px 8px; font-size: 0.62rem;" onclick="useNutritionMealTemplate('${template.id}')">USE</button>
                <button class="tactical-btn" type="button" style="padding: 4px 8px; font-size: 0.62rem;" onclick="deleteNutritionMealTemplateItem('${template.id}')">DEL</button>
            </div>
        </div>
    `).join('');
}

function renderCustomFoodsHTML() {
    if (!nutritionState.customFoods.length) {
        return `<div class="font-mono text-sm text-muted" style="background: rgba(255,255,255,0.03); padding: 12px;">No custom foods yet.</div>`;
    }
    return nutritionState.customFoods.map(food => `
        <div class="list-item" style="align-items: flex-start; gap: 12px;">
            <div class="flex-1" style="min-width: 0;">
                <div class="font-mono text-sm font-bold text-main">${escapeNutritionHtml(food.name)}</div>
                <div class="text-sm text-muted" style="margin-top: 4px;">${Math.round(Number(food.calories_per_100g || 0))} kcal • ${Number(food.protein_per_100g || 0)}p • ${Number(food.carbs_per_100g || 0)}c • ${Number(food.fat_per_100g || 0)}f / 100g</div>
                <div class="text-sm text-muted" style="margin-top: 4px;">ALIASES: ${escapeNutritionHtml(food.aliases?.join(', ') || '—')}</div>
                <div class="text-sm text-muted" style="margin-top: 4px;">GRAMS / PIECE: ${food.grams_per_piece ?? '—'}</div>
            </div>
            <button class="tactical-btn" type="button" style="padding: 4px 8px; font-size: 0.62rem;" onclick="deleteNutritionCustomFoodItem('${food.id}')">DEL</button>
        </div>
    `).join('');
}

function formatNutritionTime(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '—';
    const day = d.getDate();
    const mon = d.toLocaleString('en-US', { month: 'short' });
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    return `${day} ${mon} · ${h}:${m}`;
}

function shouldUseNutritionServer() {
    return !!(window.axisAuthState?.authenticated && typeof supabaseClient !== 'undefined' && supabaseClient.mode === 'online');
}

async function loadNutritionFromServer({ silent = false } = {}) {
    if (!shouldUseNutritionServer()) return false;
    try {
        const resp = await fetch('/api/nutrition', { method: 'GET', credentials: 'same-origin', cache: 'no-store' });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        await applyNutritionServerData(data, { silent });
        return true;
    } catch (e) {
        nutritionState.syncMode = 'local';
        nutritionState.lastError = e.message || 'FAILED TO LOAD NUTRITION';
        return false;
    }
}

// Applies nutrition data from any transport (direct fetch or delta payload).
// skipDailyRefresh: the delta pass already applies daily telemetry itself.
async function applyNutritionServerData(data = {}, { silent = false, skipDailyRefresh = false } = {}) {
    nutritionState.rows = data.rows || [];
    nutritionState.todayRows = data.todayRows || [];
    nutritionState.totals = data.totals || nutritionState.totals;
    nutritionState.targets = data.targets || nutritionState.targets;
    nutritionState.customFoods = data.customFoods || [];
    nutritionState.mealTemplates = data.mealTemplates || [];
    nutritionState.latestBatch = data.latestBatch || null;
    nutritionState.syncMode = 'server';
    nutritionState.lastError = '';
    if (!(silent && nutritionState.isEditing)) {
        if (!skipDailyRefresh && typeof loadDailyFromServer === 'function') await loadDailyFromServer({ silent: true });
        renderNutritionView();
    }
    return true;
}

async function handleNutritionLog(e) {
    e.preventDefault();
    const input = document.getElementById('nutrition-text-input');
    const text = String(input?.value || '').trim();
    if (!text) return;

    if (!shouldUseNutritionServer()) {
        console.warn('Nutrition logging needs online server sync first.');
        return;
    }

    try {
        const resp = await fetch('/api/nutrition', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action: nutritionState.editingBatchLoggedAt ? 'replace-last' : '',
                text,
                mode: nutritionState.defaultMode || 'auto'
            })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        nutritionState.draft = '';
        nutritionState.isEditing = false;
        nutritionState.editingBatchLoggedAt = null;
        if (input) input.value = '';
        await loadNutritionFromServer({ silent: false });
        if (typeof loadDailyFromServer === 'function') await loadDailyFromServer({ silent: true });
        if (typeof refreshCoreView === 'function') refreshCoreView();
    } catch (err) {
        console.warn('Nutrition log failed:', err.message);
    }
}

async function deleteNutritionRowItem(id) {
    try {
        const resp = await fetch('/api/nutrition', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete-row', id })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        nutritionState.rows = nutritionState.rows.filter(row => row.id !== id);
        nutritionState.todayRows = nutritionState.todayRows.filter(row => row.id !== id);
        nutritionState.totals = nutritionState.todayRows.reduce((acc, row) => {
            acc.calories += Number(row.calories || 0);
            acc.protein += Number(row.protein || 0);
            acc.carbs += Number(row.carbs || 0);
            acc.fat += Number(row.fat || 0);
            return acc;
        }, { calories: 0, protein: 0, carbs: 0, fat: 0 });
        if (typeof loadDailyFromServer === 'function') await loadDailyFromServer({ silent: true });
        renderNutritionView();
    } catch (e) {
        console.warn(`Delete nutrition row failed: ${e.message}`);
    }
}

async function manualNutritionSync() {
    const ok = await loadNutritionFromServer({ silent: false });
    if (!ok) console.warn(`Nutrition sync failed: ${nutritionState.lastError || 'Unknown error'}`);
}

async function resetNutritionLogs() {
    if (!confirm('Clear all nutrition logs?')) return;
    if (!shouldUseNutritionServer()) {
        console.warn('Nutrition reset needs server mode online.');
        return;
    }
    try {
        const resp = await fetch('/api/nutrition', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'reset' })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        nutritionState.rows = [];
        nutritionState.todayRows = [];
        nutritionState.totals = { calories: 0, protein: 0, carbs: 0, fat: 0 };
        nutritionState.latestBatch = null;
        nutritionState.editingBatchLoggedAt = null;
        renderNutritionView();
    } catch (err) {
        console.warn(`Nutrition reset failed: ${err.message}`);
    }
}

async function loadLatestNutritionIntoEditor() {
    if (!nutritionState.latestBatch?.draftText) {
        await loadNutritionFromServer({ silent: false });
    }
    const latest = nutritionState.latestBatch;
    if (!latest?.draftText) {
        console.warn('No latest nutrition batch to load.');
        return;
    }
    nutritionState.draft = latest.draftText;
    nutritionState.editingBatchLoggedAt = latest.loggedAt;
    renderNutritionView();
}

async function undoLastNutritionBatch() {
    if (!shouldUseNutritionServer()) {
        console.warn('Undo last nutrition batch needs server connection online.');
        return;
    }
    try {
        const resp = await fetch('/api/nutrition', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'undo-last' })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        nutritionState.editingBatchLoggedAt = null;
        await loadNutritionFromServer({ silent: false });
        if (typeof loadDailyFromServer === 'function') await loadDailyFromServer({ silent: true });
        if (typeof refreshCoreView === 'function') refreshCoreView();
    } catch (e) {
        console.warn(`Undo last nutrition batch failed: ${e.message}`);
    }
}

function cancelNutritionBatchEdit() {
    nutritionState.editingBatchLoggedAt = null;
    nutritionState.draft = '';
    renderNutritionView();
}

async function saveCurrentNutritionAsTemplate() {
    const bodyText = String(nutritionState.draft || '').trim();
    const name = String(nutritionState.draftTemplateName || '').trim();
    if (!bodyText || !name) return;
    try {
        const resp = await fetch('/api/nutrition', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'save-template', name, bodyText, defaultMode: nutritionState.defaultMode })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        nutritionState.draftTemplateName = '';
        await loadNutritionFromServer({ silent: false });
    } catch (e) {
        console.warn(`Save nutrition template failed: ${e.message}`);
    }
}

function useNutritionMealTemplate(id) {
    const template = (nutritionState.mealTemplates || []).find(item => item.id === id);
    if (!template) return;
    nutritionState.draft = String(template.body_text || '');
    nutritionState.defaultMode = String(template.default_mode || 'auto');
    localStorage.setItem('axis_nutrition_default_mode', nutritionState.defaultMode);
    renderNutritionView();
}

async function deleteNutritionMealTemplateItem(id) {
    try {
        const resp = await fetch('/api/nutrition', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete-template', id })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        await loadNutritionFromServer({ silent: false });
    } catch (e) {
        console.warn(`Delete nutrition template failed: ${e.message}`);
    }
}

async function saveNutritionCustomFood() {
    try {
        const resp = await fetch('/api/nutrition', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'save-custom-food', ...nutritionState.customFoodDraft })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        nutritionState.customFoodDraft = {
            name: '', aliases: '', calories_per_100g: '', protein_per_100g: '', carbs_per_100g: '', fat_per_100g: '', grams_per_piece: ''
        };
        await loadNutritionFromServer({ silent: false });
    } catch (e) {
        console.warn(`Save custom food failed: ${e.message}`);
    }
}

async function deleteNutritionCustomFoodItem(id) {
    try {
        const resp = await fetch('/api/nutrition', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete-custom-food', id })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        await loadNutritionFromServer({ silent: false });
    } catch (e) {
        console.warn(`Delete custom food failed: ${e.message}`);
    }
}

function setNutritionEditing(flag) {
    nutritionState.isEditing = !!flag;
}

function updateNutritionDraft(value) {
    nutritionState.draft = String(value || '');
    nutritionState.isEditing = true;
}

function updateNutritionDefaultMode(value) {
    nutritionState.defaultMode = String(value || 'auto');
    localStorage.setItem('axis_nutrition_default_mode', nutritionState.defaultMode);
    nutritionState.isEditing = true;
}

function updateNutritionTemplateNameDraft(value) {
    nutritionState.draftTemplateName = String(value || '');
    nutritionState.isEditing = true;
}

function updateCustomFoodDraftField(field, value) {
    nutritionState.customFoodDraft[field] = String(value || '');
    nutritionState.isEditing = true;
}

function resetWaterFromNutrition() {
    if (typeof resetWater === 'function') resetWater();
    renderNutritionView();
}

function escapeNutritionHtml(text) {
    return String(text || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
