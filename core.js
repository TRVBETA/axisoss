/* ------------------------------------------
   AXIS OS // core.js
   HUD Chronometer, Daily Score Engine, Core Home,
   and Quick Clipboard Bridge
   ------------------------------------------ */

let todayTelemetry = {
  gymLogged: localStorage.getItem("axis_today_gym") === "true",
  gymSplit: localStorage.getItem("axis_today_gym_split") || "None",
  designHours: parseFloat(localStorage.getItem("axis_today_design")) || 0,
  sleepHours: parseFloat(localStorage.getItem("axis_today_sleep")) || 0,
  waterLiters: parseFloat(localStorage.getItem("axis_today_water")) || 0,
  wentOutside: localStorage.getItem("axis_today_outside") === "true",
  watchedTutorial: localStorage.getItem("axis_today_tutorial") === "true",
  lastLoggedTimestamp:
    parseInt(localStorage.getItem("axis_last_logged_time")) || 0,
  streakCurrent: parseInt(localStorage.getItem("axis_streak_curr")) || 12,
  streakLongest: parseInt(localStorage.getItem("axis_streak_long")) || 24,
  lastBreakDate: localStorage.getItem("axis_streak_break") || "2026-05-01",
  totalHistoricalScore:
    parseInt(localStorage.getItem("axis_total_score")) || 1420,
  fitnessScoreV4: 0,
  nutritionScoreV4: 0,
  sleepScoreV4: 0,
  readingScoreV4: 0,
  destinyTier: 0,
  destinyTitle: "",
  destinyBonusPoints: 0,
  destinyProofUrl: "",
  effortV4: 0,
  dayScoreV4: 0,
  gradeV4: "ROT",
  workPointsV4: 0,
  mustWinDoneV4: false,
  farmingRatioV4: 0,
  ritualsDoneV4: 0,
  ritualsTotalV4: 0,
  ritualsCappedV4: 0,
  gradeMetaV4: {
    label: "ROT",
    color: "#333333",
    desc: "No must-win, no real work",
  },
};

window.axisPendingDailyMutation = false;
window.axisPendingCoreMutation = false;

// one corrupted storage key must never be able to kill a module at boot
function safeParseCoreLocal(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

let clipboardState = {
  items: safeParseCoreLocal("axis_clipboard_items", []),
  syncMode: "local",
  lastError: "",
  isEditing: false,
  draft: "",
  modalOpen: false,
};

let rankState = {
  rank: null,
  ladder: [],
  milestones: [],
};

let coreDataState = {
  balance: safeParseCoreLocal("axis_core_balance", null) || {
    id: "",
    label: "Main Balance",
    amount: 0,
  },
  todos: safeParseCoreLocal("axis_core_todos", []),
  markers: safeParseCoreLocal("axis_core_markers", []),
  momentum: {
    tasks: [],
    rituals: [],
    taskTotals: {
      active: 0,
      currentBest: 0,
      longestBest: 0,
      totalCurrent: 0,
      tier: { key: "none", label: "NONE", rank: 0 },
    },
    ritualTotals: {
      active: 0,
      currentBest: 0,
      longestBest: 0,
      totalCurrent: 0,
      tier: { key: "none", label: "NONE", rank: 0 },
    },
    totalCurrent: 0,
    totalLongest: 0,
    overallTier: { key: "none", label: "NONE", rank: 0 },
  },
  review: null,
  draftBalanceLabel: "",
  draftBalanceAmount: "",
  draftTodo: "",
  draftTodoIsDaily: false,
  draftTodoPoints: 1,
  draftTaskKind: "task",

  draftTaskImpact: 1,
  draftTaskResistance: 1,
  draftTaskDepth: 0,
  draftTaskTag: "",
  taskFilterTag: null,
  draftTaskDoneDefinition: "",
  draftIncomingCritical: false,
  draftMarkerTitle: "",
  draftMarkerDate: "",
  draftMarkerType: "deadline",
  draftMarkerNote: "",
  draftDestinyTier: 0,
  draftDestinyTitle: "",
  draftDestinyProofUrl: "",
  draftDestinyBonus: "",
  taskFilterTag: null,
  taskFilterCounts: {},
  isEditing: false,
  syncMode: "local",
  lastError: "",
};

function initCore() {
  try {
    const saved = localStorage.getItem('axis_task_filter');
    if (saved) coreDataState.taskFilterTag = JSON.parse(saved);
  } catch {}
  init12hClock();
  renderCoreHome();
  computeAndDisplayScore();
  updateHudRankChip();
  loadDailyFromServer({ silent: true });
  loadClipboardFromServer({ silent: true });
  loadCoreDataFromServer({ silent: true });
}

function init12hClock() {
  const timeEl = document.getElementById("hud-live-clock");
  const dateEl = document.getElementById("hud-live-date");
  const hourHand = document.getElementById("rev-hand-hour");
  const minHand = document.getElementById("rev-hand-min");
  const secHand = document.getElementById("rev-hand-sec");

  function update() {
    const now = new Date();
    const rawH = now.getHours();
    const rawM = now.getMinutes();
    const rawS = now.getSeconds();
    let h = rawH;
    const m = String(rawM).padStart(2, "0");
    const s = String(rawS).padStart(2, "0");
    const ampm = h >= 12 ? "PM" : "AM";
    h = h % 12;
    h = h ? h : 12;
    h = String(h).padStart(2, "0");

    if (timeEl) timeEl.textContent = `${h}:${m}:${s} ${ampm}`;
    if (hourHand) hourHand.style.transform = `translate(-50%, -100%) rotate(${((rawH % 12) + rawM / 60) * 30}deg)`;
    if (minHand) minHand.style.transform = `translate(-50%, -100%) rotate(${(rawM + rawS / 60) * 6}deg)`;
    if (secHand) secHand.style.transform = `translate(-50%, -100%) rotate(${rawS * 6}deg)`;

    const days = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
    const months = [
      "JAN",
      "FEB",
      "MAR",
      "APR",
      "MAY",
      "JUN",
      "JUL",
      "AUG",
      "SEP",
      "OCT",
      "NOV",
      "DEC",
    ];
    if (dateEl)
      dateEl.textContent = `${days[now.getDay()]} // ${String(now.getDate()).padStart(2, "0")} ${months[now.getMonth()]} ${now.getFullYear()}`;
    updateHudAgeChip();
  }

  update();
  setInterval(update, 500);
}

function getAxisBirthdayValue() {
  return String(localStorage.getItem("axis_birthday") || "").trim();
}

function calculateAxisAgeParts(birthdayValue) {
  const value = String(birthdayValue || "").trim();
  if (!value) return null;
  const birth = new Date(`${value}T00:00:00`);
  if (Number.isNaN(birth.getTime())) return null;

  const now = new Date();
  let years = now.getFullYear() - birth.getFullYear();
  let months = now.getMonth() - birth.getMonth();
  let days = now.getDate() - birth.getDate();

  if (days < 0) {
    months -= 1;
    const previousMonthDays = new Date(
      now.getFullYear(),
      now.getMonth(),
      0,
    ).getDate();
    days += previousMonthDays;
  }

  if (months < 0) {
    years -= 1;
    months += 12;
  }

  if (years < 0) return null;
  return { years, months, days };
}

function updateHudAgeChip() {
  const chip = document.getElementById("hud-age-chip");
  if (!chip) return;
  const parts = calculateAxisAgeParts(getAxisBirthdayValue());
  if (!parts) {
    chip.textContent = "AGE • SET IN CONFIG";
    return;
  }
  chip.textContent = `AGE • ${parts.years}Y ${parts.months}M ${parts.days}D`;
}

function currentAxisDayKeyClient() {
  const shifted = new Date(Date.now() - 6 * 60 * 60 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getTodayTodoPoints() {
  const key = currentAxisDayKeyClient();
  return (coreDataState.todos || []).reduce((sum, todo) => {
    if (todo.is_done && todo.completed_day_key === key) {
      return sum + Number(todo.points || 1);
    }
    return sum;
  }, 0);
}

function computeDailyScore() {
  return Number(todayTelemetry.dayScoreV4 || 0);
}

function getLastLoggedString() {
  if (!todayTelemetry.lastLoggedTimestamp) return "NOTHING LOGGED TODAY";
  const diffMinutes = Math.floor(
    (Date.now() - todayTelemetry.lastLoggedTimestamp) / (1000 * 60),
  );
  if (diffMinutes < 1) return "LAST LOGGED: JUST NOW";
  if (diffMinutes < 60) return `LAST LOGGED: ${diffMinutes} MINUTES AGO`;
  return `LAST LOGGED: ${Math.floor(diffMinutes / 60)} HOURS AGO`;
}

// v64 task groups — MUST mirror TASK_TAGS in lib/axisScoreV4.js.
const AXIS_TASK_TAGS = ["college", "body", "mind", "music", "design"];

function axisTaskTagLabel(tag) {
  return AXIS_TASK_TAGS.includes(String(tag || "").toLowerCase()) ? String(tag).toUpperCase() : "";
}

function calculateTaskPointsAutoClient(kind, impact, resistance, depth) {
  if (String(kind || "task") === "ritual") return 1;
  const score = Number(impact || 1) + Number(resistance || 1);
  let tier =
    score <= 2 ? 1 : score === 3 ? 2 : score === 4 ? 3 : score === 5 ? 5 : 8;
  if (Number(depth || 0) === 1) {
    tier =
      tier === 1 ? 2 : tier === 2 ? 3 : tier === 3 ? 5 : tier === 5 ? 8 : 13;
  }
  return tier;
}

function taskCanCommitForPointsClient(incomingCritical = false) {
  // The morning commit lock has been removed. Tasks can be added with full
  // points at any time of day. The incoming_critical flag is still accepted
  // for backward compatibility but no longer gates points.
  return true;
}

function getTaskDraftPreview() {
  const kind = coreDataState.draftTaskKind || "task";
  const autoBase = calculateTaskPointsAutoClient(
    kind,
    coreDataState.draftTaskImpact,
    coreDataState.draftTaskResistance,
    coreDataState.draftTaskDepth,
  );
  const auto = kind === "ritual" ? 1 : autoBase;
  // v64: points are always the auto value. The manual "effective points"
  // input reset to 1 after every commit and silently pinned every task to
  // 1pt — removed with the input itself.
  const effective = auto;
  return {
    kind,
    auto,
    effective,
    mustWin: kind === "task" && auto >= 5
  };
}


function formatDeltaStat(value, suffix = "") {
  const num = Number(value || 0);
  if (!Number.isFinite(num) || num === 0) return "Flat";
  const whole = Math.abs(num - Math.round(num)) < 0.05;
  const display = whole ? String(Math.round(num)) : num.toFixed(1);
  return `${num > 0 ? "+" : ""}${display}${suffix}`;
}

function getMomentumTierClass(tierKey = "none") {
  const clean = String(tierKey || "none").toLowerCase();
  return ["ember", "spark", "flare", "blaze", "inferno"].includes(clean)
    ? clean
    : "none";
}

function getTaskMomentumEntry(todo = {}) {
  const source =
    String(todo.task_kind || "task") === "ritual"
      ? coreDataState.momentum?.rituals || []
      : coreDataState.momentum?.tasks || [];
  return (
    source.find(
      (item) => item.task_id === todo.id || item.title === todo.title,
    ) || null
  );
}

function renderMomentumChips() {
  const tasks = (coreDataState.momentum?.tasks || []).filter(
    (item) => Number(item.currentStreak || 0) > 0,
  );
  if (!tasks.length) {
    return `<div class="text-sm text-muted">No active streaks yet — tick a task today.</div>`;
  }
  return `<div class="row flex-wrap" style="gap: 8px;">${tasks
    .slice(0, 6)
    .map((item) => {
      const label = String(item.title || item.tier?.label || "Streak").trim();
      const shortLabel = label.length > 20 ? `${label.slice(0, 19)}…` : label;
      return `<span class="badge badge-muted axis-streak-badge axis-streak-${getMomentumTierClass(item.tier?.key)}" title="${escapeHtml(label)}">${escapeHtml(shortLabel)} • ${item.currentStreak}d</span>`;
    })
    .join("")}</div>`;
}

function renderTaskCaptureFormHTML() {
  const preview = getTaskDraftPreview();
  const isEditing = !!coreDataState.editingTodoId;
  return `
        <form onsubmit="handleTodoAdd(event)" class="stack stack-sm">
            <div class="grid grid-cols-1 md-grid-cols-2" style="gap: 12px;">
                <div class="stack stack-sm">
                    <label class="form-label">Type</label>
                    <select class="tactical-select" onchange="updateTaskDraftMeta('kind', this.value)">
                        <option value="task" ${coreDataState.draftTaskKind === "task" ? "selected" : ""}>Task</option>
                        <option value="ritual" ${coreDataState.draftTaskKind === "ritual" ? "selected" : ""}>Ritual</option>
                    </select>
                </div>
            </div>
            <input id="axis-todo-input" class="tactical-input" placeholder="Title" value="${escapeHtml(coreDataState.draftTodo || "")}" oninput="updateTodoDraft(this.value)">
            <input class="tactical-input" placeholder="Done definition / proof" value="${escapeHtml(coreDataState.draftTaskDoneDefinition || "")}" oninput="updateTaskDraftMeta('doneDefinition', this.value)">
            <div class="grid grid-cols-1 md-grid-cols-3" style="gap: 12px;">
                <div class="stack stack-sm">
                    <label class="form-label">Impact</label>
                    <select class="tactical-select" onchange="updateTaskDraftMeta('impact', this.value)" ${coreDataState.draftTaskKind === "ritual" ? "disabled" : ""}>
                        <option value="1" ${Number(coreDataState.draftTaskImpact) === 1 ? "selected" : ""}>1</option>
                        <option value="2" ${Number(coreDataState.draftTaskImpact) === 2 ? "selected" : ""}>2</option>
                        <option value="3" ${Number(coreDataState.draftTaskImpact) === 3 ? "selected" : ""}>3</option>
                    </select>
                </div>
                <div class="stack stack-sm">
                    <label class="form-label">Resistance</label>
                    <select class="tactical-select" onchange="updateTaskDraftMeta('resistance', this.value)" ${coreDataState.draftTaskKind === "ritual" ? "disabled" : ""}>
                        <option value="1" ${Number(coreDataState.draftTaskResistance) === 1 ? "selected" : ""}>1</option>
                        <option value="2" ${Number(coreDataState.draftTaskResistance) === 2 ? "selected" : ""}>2</option>
                        <option value="3" ${Number(coreDataState.draftTaskResistance) === 3 ? "selected" : ""}>3</option>
                    </select>
                </div>
                <div class="stack stack-sm">
                    <label class="form-label">Group</label>
                    <select class="tactical-select" onchange="updateTaskDraftMeta('tag', this.value)">
                        <option value="" ${!coreDataState.draftTaskTag ? "selected" : ""}>Inbox</option>
                        ${AXIS_TASK_TAGS.map((tag) => `<option value="${tag}" ${coreDataState.draftTaskTag === tag ? "selected" : ""}>${tag.toUpperCase()}</option>`).join("")}
                    </select>
                </div>
            </div>
            <div class="axis-chip-row">
                <label class="badge badge-muted axis-check-pill">
                    <input type="checkbox" ${coreDataState.draftTodoIsDaily ? "checked" : ""} onchange="updateTodoDaily(this.checked)"> Daily
                </label>
                <label class="badge badge-accent">${preview.auto}pt</label>
                <label class="badge ${preview.mustWin ? "badge-warning" : "badge-muted"}">${preview.mustWin ? "Must-win" : "Normal"}</label>
            </div>
            <button type="submit" class="tactical-btn tactical-btn-primary w-full" style="justify-content:center;">${isEditing ? "Save changes" : `Commit ${preview.kind === "ritual" ? "ritual" : "task"}`}</button>
        </form>
    `;
}

/* ------------------------------------------
   AXIS V5 // Deferred Core re-render
   Many handlers call renderCoreHome(). When the
   user is mid-typing in a form, that re-render
   destroys their focus and feels sluggish. This
   wrapper:
   1. If user is editing, queue the render and
      flush it 600ms after their last keystroke.
   2. If not editing, render immediately.
   All 36 existing callsites are unchanged.
   ------------------------------------------ */
const CORE_RENDER_DEBOUNCE_MS = 600;
let coreRenderPending = false;
let coreRenderTimer = null;

function renderCoreHome() {
  if (coreEditingActive()) {
    if (coreRenderPending) return;
    coreRenderPending = true;
    if (coreRenderTimer) clearTimeout(coreRenderTimer);
    coreRenderTimer = setTimeout(() => {
      coreRenderPending = false;
      coreRenderTimer = null;
      if (coreEditingActive()) {
        // Still editing, push the render out further.
        coreRenderPending = true;
        coreRenderTimer = setTimeout(() => {
          coreRenderPending = false;
          coreRenderTimer = null;
          renderCoreHomeNow();
        }, CORE_RENDER_DEBOUNCE_MS);
        return;
      }
      renderCoreHomeNow();
    }, CORE_RENDER_DEBOUNCE_MS);
    return;
  }
  renderCoreHomeNow();
}

let revBannerState = {
  open: localStorage.getItem("rev_banner_open") === "true",
  mode: localStorage.getItem("rev_banner_mode") === "draw" ? "draw" : "text",
  text: localStorage.getItem("rev_banner_text") || "",
  editingText: false,
  tool: "pen", // 'pen' | 'eraser'
  color: "#c89c64",
  isDrawing: false,
  pos: (() => {
    try {
      const p = JSON.parse(localStorage.getItem("rev_banner_pos") || "null");
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return p;
    } catch {}
    return null;
  })(),
  size: (() => {
    try {
      const s = JSON.parse(localStorage.getItem("rev_banner_size") || "null");
      if (s && Number.isFinite(s.w) && Number.isFinite(s.h)) return s;
    } catch {}
    return null;
  })(),
};

function ensureRevBannerMounted() {
  let host = document.getElementById("rev-banner-wrap");
  if (!host) {
    host = document.createElement("div");
    host.id = "rev-banner-wrap";
    document.body.appendChild(host);
  }
  renderRevBannerOnly();
}

function renderRevBannerHTML() {
  if (!revBannerState.open) {
    return `
        <div id="rev-banner-wrap" class="rev-banner-floating is-collapsed">
            <button type="button" class="rev-banner-edge-tab" onclick="toggleRevBannerOpen(true)" title="Open room banner">BANNER</button>
        </div>
    `;
  }

  const isText = revBannerState.mode !== "draw";
  const isPen = revBannerState.tool !== "eraser";
  const color = revBannerState.color || "#c89c64";
  const posStyle = revBannerState.pos
    ? `left: ${Math.max(8, Math.min(window.innerWidth - 120, revBannerState.pos.x))}px; top: ${Math.max(8, Math.min(window.innerHeight - 80, revBannerState.pos.y))}px; right: auto; transform: none;`
    : "";
  const sizeStyle = revBannerState.size
    ? `width: ${Math.max(280, Math.min(window.innerWidth - 24, revBannerState.size.w))}px; height: ${Math.max(150, Math.min(window.innerHeight - 24, revBannerState.size.h))}px;`
    : "";

  const bodyHTML = isText
    ? `
        <div class="rev-banner-text-body">
            ${
              revBannerState.editingText
                ? `<input id="rev-banner-text-input" class="rev-banner-text-input" type="text" maxlength="160" autocomplete="off" placeholder="Write your room banner…" value="${escapeHtml(revBannerState.text)}" oninput="updateRevBannerText(this.value)" onkeydown="handleRevBannerTextKey(event)" onblur="finishRevBannerTextEdit()" />`
                : `<div class="rev-banner-text-display ${!revBannerState.text ? "is-empty" : ""}" role="button" tabindex="0" onclick="startRevBannerTextEdit()" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();startRevBannerTextEdit();}" title="Click to edit banner text">${revBannerState.text ? escapeHtml(revBannerState.text) : "Click to pin your banner…"}</div>`
            }
        </div>
    `
    : `
        <div class="rev-banner-draw-body">
            <div class="rev-banner-draw-tools">
                <div class="rev-banner-swatches">
                    <button type="button" class="rev-banner-swatch ${isPen && color === "#c89c64" ? "is-active" : ""}" data-tool="pen" data-color="#c89c64" style="--swatch-color: #c89c64;" aria-label="Sand" title="Sand" onclick="setRevBannerTool('pen', '#c89c64')"></button>
                    <button type="button" class="rev-banner-swatch ${isPen && color === "#f7f4ee" ? "is-active" : ""}" data-tool="pen" data-color="#f7f4ee" style="--swatch-color: #f7f4ee;" aria-label="Cream" title="Cream" onclick="setRevBannerTool('pen', '#f7f4ee')"></button>
                    <button type="button" class="rev-banner-swatch ${isPen && color === "#c27d68" ? "is-active" : ""}" data-tool="pen" data-color="#c27d68" style="--swatch-color: #c27d68;" aria-label="Rose" title="Rose" onclick="setRevBannerTool('pen', '#c27d68')"></button>
                    <button type="button" class="rev-banner-swatch is-eraser ${!isPen ? "is-active" : ""}" data-tool="eraser" aria-label="Eraser" title="Eraser" onclick="setRevBannerTool('eraser')">Eraser</button>
                </div>
                <button type="button" class="tactical-btn tactical-btn-sm rev-banner-clear-btn" onclick="clearRevBannerCanvas()">Clear</button>
            </div>
            <div class="rev-banner-canvas-wrap">
                <canvas id="rev-banner-canvas" class="rev-banner-canvas" width="900" height="240"></canvas>
            </div>
        </div>
    `;

  return `
        <div id="rev-banner-wrap" class="rev-banner-floating is-open" style="${posStyle} ${sizeStyle}">
            <div class="cockpit-card rev-banner-card">
                <div class="rev-banner-head rev-banner-drag-handle" id="rev-banner-drag-handle" title="Drag to move banner">
                    <div class="rev-banner-brand">
                        <!-- CUSTOM LOGO SLOT -->
                        <span class="rev-banner-brand-name">THE REVOLUTION</span>
                    </div>
                    <div class="rev-banner-head-right">
                        <div class="rev-banner-mode-group" role="tablist" aria-label="Wall banner mode">
                            <button type="button" class="rev-banner-mode-btn ${isText ? "is-active" : ""}" onclick="setRevBannerMode('text')">Banner</button>
                            <button type="button" class="rev-banner-mode-btn ${!isText ? "is-active" : ""}" onclick="setRevBannerMode('draw')">Draw</button>
                        </div>
                        ${isText && !revBannerState.editingText ? `<button type="button" class="rev-banner-edit-btn" onclick="startRevBannerTextEdit()">Edit</button>` : ""}
                        <button type="button" class="rev-banner-hide-btn" onclick="toggleRevBannerOpen(false)" aria-label="Close banner">×</button>
                    </div>
                </div>
                ${bodyHTML}
                <div class="rev-banner-resize-handle" id="rev-banner-resize-handle" title="Drag corner to resize" aria-hidden="true"></div>
            </div>
        </div>
    `;
}

function initRevBannerDrag() {
  const wrap = document.getElementById("rev-banner-wrap");
  const handle = document.getElementById("rev-banner-drag-handle");
  if (!wrap || !handle) return;

  let dragging = false;
  let offsetX = 0;
  let offsetY = 0;

  handle.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button, input, textarea")) return;
    dragging = true;
    const rect = wrap.getBoundingClientRect();
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;
    wrap.style.left = `${rect.left}px`;
    wrap.style.top = `${rect.top}px`;
    wrap.style.right = "auto";
    wrap.style.transform = "none";
    handle.setPointerCapture(e.pointerId);
    e.preventDefault();
  });

  handle.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const x = Math.max(8, Math.min(window.innerWidth - 100, e.clientX - offsetX));
    const y = Math.max(8, Math.min(window.innerHeight - 60, e.clientY - offsetY));
    wrap.style.left = `${x}px`;
    wrap.style.top = `${y}px`;
    revBannerState.pos = { x: Math.round(x), y: Math.round(y) };
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    try {
      if (revBannerState.pos) {
        localStorage.setItem("rev_banner_pos", JSON.stringify(revBannerState.pos));
      }
    } catch {}
  };
  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);

  const resizeHandle = document.getElementById("rev-banner-resize-handle");
  if (!resizeHandle) return;
  let resizing = false;
  let startX = 0;
  let startY = 0;
  let startW = 0;
  let startH = 0;

  resizeHandle.addEventListener("pointerdown", (e) => {
    resizing = true;
    const rect = wrap.getBoundingClientRect();
    startX = e.clientX;
    startY = e.clientY;
    startW = rect.width;
    startH = rect.height;
    wrap.style.left = `${rect.left}px`;
    wrap.style.top = `${rect.top}px`;
    wrap.style.right = "auto";
    wrap.style.transform = "none";
    resizeHandle.setPointerCapture(e.pointerId);
    e.preventDefault();
    e.stopPropagation();
  });

  resizeHandle.addEventListener("pointermove", (e) => {
    if (!resizing) return;
    const w = Math.max(280, Math.min(window.innerWidth - 24, startW + (e.clientX - startX)));
    const h = Math.max(150, Math.min(window.innerHeight - 24, startH + (e.clientY - startY)));
    wrap.style.width = `${w}px`;
    wrap.style.height = `${h}px`;
    revBannerState.size = { w: Math.round(w), h: Math.round(h) };
  });

  const endResize = () => {
    if (!resizing) return;
    resizing = false;
    try {
      if (revBannerState.size) {
        localStorage.setItem("rev_banner_size", JSON.stringify(revBannerState.size));
      }
    } catch {}
  };
  resizeHandle.addEventListener("pointerup", endResize);
  resizeHandle.addEventListener("pointercancel", endResize);
}

function renderRevBannerOnly() {
  const wrap = document.getElementById("rev-banner-wrap");
  if (!wrap) {
    ensureRevBannerMounted();
    return;
  }
  wrap.outerHTML = renderRevBannerHTML();
  if (revBannerState.open) {
    initRevBannerDrag();
    if (revBannerState.mode === "draw") {
      initRevBannerCanvas();
    }
  }
}

function toggleRevBannerOpen(flag) {
  revBannerState.open = !!flag;
  if (!revBannerState.open) {
    revBannerState.editingText = false;
    revBannerState.isDrawing = false;
  }
  try {
    localStorage.setItem("rev_banner_open", revBannerState.open ? "true" : "false");
  } catch {}
  renderRevBannerOnly();
}

function setRevBannerMode(mode) {
  const next = mode === "draw" ? "draw" : "text";
  if (revBannerState.mode === next) return;
  revBannerState.mode = next;
  revBannerState.editingText = false;
  revBannerState.isDrawing = false;
  try {
    localStorage.setItem("rev_banner_mode", next);
  } catch {}
  scheduleRevBannerServerSave();
  renderRevBannerOnly();
}

function startRevBannerTextEdit() {
  revBannerState.editingText = true;
  renderRevBannerOnly();
  const input = document.getElementById("rev-banner-text-input");
  if (input) {
    input.focus();
    const len = input.value.length;
    try {
      input.setSelectionRange(len, len);
    } catch {}
  }
}

function updateRevBannerText(value) {
  revBannerState.text = String(value || "");
  try {
    localStorage.setItem("rev_banner_text", revBannerState.text);
  } catch {}
}

function handleRevBannerTextKey(e) {
  if (e.key === "Enter" || e.key === "Escape") {
    e.preventDefault();
    finishRevBannerTextEdit();
  }
}

function finishRevBannerTextEdit() {
  if (!revBannerState.editingText) return;
  revBannerState.text = String(revBannerState.text || "").trim();
  revBannerState.editingText = false;
  try {
    localStorage.setItem("rev_banner_text", revBannerState.text);
  } catch {}
  scheduleRevBannerServerSave();
  renderRevBannerOnly();
}

function setRevBannerTool(tool, color) {
  revBannerState.tool = tool === "eraser" ? "eraser" : "pen";
  if (color) revBannerState.color = color;
  const swatches = document.querySelectorAll("#rev-banner-wrap .rev-banner-swatch");
  swatches.forEach((btn) => {
    const btnTool = btn.getAttribute("data-tool");
    const btnColor = btn.getAttribute("data-color");
    const active =
      revBannerState.tool === "eraser"
        ? btnTool === "eraser"
        : btnTool === "pen" && btnColor === revBannerState.color;
    btn.classList.toggle("is-active", active);
  });
}

function clearRevBannerCanvas() {
  const canvas = document.getElementById("rev-banner-canvas");
  if (canvas) {
    const ctx = canvas.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  try {
    localStorage.removeItem("rev_banner_drawing");
  } catch {}
  scheduleRevBannerServerSave("");
}

function initRevBannerCanvas() {
  const canvas = document.getElementById("rev-banner-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  canvas.style.touchAction = "none";

  // Restore saved drawing
  try {
    const saved = localStorage.getItem("rev_banner_drawing");
    if (saved) {
      const img = new Image();
      img.onload = () => {
        ctx.save();
        ctx.globalCompositeOperation = "source-over";
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        ctx.restore();
      };
      img.src = saved;
    }
  } catch {}

  if (canvas.dataset.revBound === "1") return;
  canvas.dataset.revBound = "1";

  let activePointerId = null;
  let lastPt = null;
  let midPt = null;

  function getLogicalPoint(e) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width ? canvas.width / rect.width : 1;
    const scaleY = rect.height ? canvas.height / rect.height : 1;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  function applyStrokeStyle() {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (revBannerState.tool === "eraser") {
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "rgba(0,0,0,1)";
      ctx.fillStyle = "rgba(0,0,0,1)";
      ctx.lineWidth = 20;
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = revBannerState.color || "#c89c64";
      ctx.fillStyle = revBannerState.color || "#c89c64";
      ctx.lineWidth = 3.5;
    }
  }

  function saveCanvasDrawing() {
    try {
      const dataUrl = canvas.toDataURL("image/png");
      localStorage.setItem("rev_banner_drawing", dataUrl);
      scheduleRevBannerServerSave(dataUrl);
    } catch {}
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    activePointerId = e.pointerId;
    revBannerState.isDrawing = true;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {}
    const pt = getLogicalPoint(e);
    lastPt = pt;
    midPt = pt;
    applyStrokeStyle();
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!revBannerState.isDrawing || e.pointerId !== activePointerId || !lastPt) return;
    e.preventDefault();
    const pt = getLogicalPoint(e);
    const nextMid = { x: (lastPt.x + pt.x) / 2, y: (lastPt.y + pt.y) / 2 };
    applyStrokeStyle();
    ctx.beginPath();
    ctx.moveTo(midPt.x, midPt.y);
    ctx.quadraticCurveTo(lastPt.x, lastPt.y, nextMid.x, nextMid.y);
    ctx.stroke();
    lastPt = pt;
    midPt = nextMid;
  });

  function endStroke(e) {
    if (!revBannerState.isDrawing || (activePointerId !== null && e.pointerId !== activePointerId)) return;
    revBannerState.isDrawing = false;
    activePointerId = null;
    lastPt = null;
    midPt = null;
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {}
    saveCanvasDrawing();
  }

  canvas.addEventListener("pointerup", endStroke);
  canvas.addEventListener("pointercancel", endStroke);
}

function renderCoreHomeNow() {
  const container = document.getElementById("module-core");
  if (!container) return;

  const dayScore = Number(todayTelemetry.dayScoreV4 || 0);
  const effort = Number(todayTelemetry.effortV4 || 0);
  const latestClipboard =
    clipboardState.items[0]?.content || "No clipboard items yet.";
  const rituals = (coreDataState.todos || []).filter(
    (todo) => todo.task_kind === "ritual",
  );
  const workTasks = (coreDataState.todos || []).filter(
    (todo) => todo.task_kind !== "ritual",
  );
  const filteredTasks = workTasks.filter(t => {
    const tag = String(t.tag || "");
    if (coreDataState.taskFilterTag === null) return true;
    if (coreDataState.taskFilterTag === "") return tag === "";
    return tag === coreDataState.taskFilterTag;
  });
  const destinyActive = Number(todayTelemetry.destinyTier || 0) > 0;

  container.innerHTML = `
        <section class="axis-hero-grid">
            <div class="cockpit-card axis-score-card">
                <div class="axis-panel-head">
                    <div class="stack stack-sm" style="gap: 6px;">
                        <span class="axis-section-overline">Today</span>
                        <div class="axis-score-figure">${dayScore}</div>
                    </div>
                    <span class="badge badge-accent">${todayTelemetry.gradeV4 || "ROT"}</span>
                </div>
                <div class="axis-today-meta-row">
                    <span class="badge badge-muted">Effort ${effort}/90</span>
                    <span class="badge ${todayTelemetry.mustWinDoneV4 ? "badge-optimal" : "badge-warning"}">${todayTelemetry.mustWinDoneV4 ? "Must-win done" : "Must-win gate"}</span>
                    ${destinyActive ? `<span class="badge badge-warning">Destiny T${todayTelemetry.destinyTier}</span>` : ""}
                </div>
                <div class="axis-score-strip">
                    <div class="axis-mini-stat"><span class="axis-mini-stat-label">Nutrition</span><strong class="axis-mini-stat-value">${todayTelemetry.nutritionScoreV4 || 0}</strong></div>
                    <div class="axis-mini-stat"><span class="axis-mini-stat-label">Sleep</span><strong class="axis-mini-stat-value">${todayTelemetry.sleepScoreV4 || 0}</strong></div>
                    <div class="axis-mini-stat"><span class="axis-mini-stat-label">Fitness</span><strong class="axis-mini-stat-value">${todayTelemetry.fitnessScoreV4 || 0}</strong></div>
                    <div class="axis-mini-stat"><span class="axis-mini-stat-label">Reading</span><strong class="axis-mini-stat-value">${todayTelemetry.readingScoreV4 || 0}</strong></div>
                    <div class="axis-mini-stat"><span class="axis-mini-stat-label">Work</span><strong class="axis-mini-stat-value">${todayTelemetry.workPointsV4 || 0}</strong></div>
                    <div class="axis-mini-stat"><span class="axis-mini-stat-label">Bonus</span><strong class="axis-mini-stat-value">${todayTelemetry.destinyBonusPoints || 0}</strong></div>
                </div>
                <div class="axis-quiet-note">${todayTelemetry.gradeMetaV4?.desc || "No real work yet."}</div>
            </div>

            <div class="cockpit-card axis-primary-card">
                <div class="stack stack-sm" style="gap: 8px;">
                    <span class="axis-section-overline">Next up</span>
                </div>
                <div id="axis-next-up-wrap">${renderNextUpQueueHTML()}</div>
                <div class="axis-quiet-note">Top open work tasks, hardest first. Tick one here or in the full list below.</div>
            </div>

            <div class="cockpit-card axis-momentum-card">
                <div class="stack stack-sm" style="gap: 6px;">
                    <span class="axis-section-overline">Momentum</span>
                    <div class="axis-momentum-figure">${coreDataState.momentum?.taskTotals?.currentBest || 0}d</div>
                    <div class="axis-muted-caption">Longest ${coreDataState.momentum?.taskTotals?.longestBest || 0}d • Active ${coreDataState.momentum?.taskTotals?.active || 0}</div>
                </div>
                ${renderMomentumChips()}
                <div class="axis-quiet-note">Task momentum derives from actual completion history.</div>
            </div>
        </section>

        ${renderRankCardHTML()}

        <section id="axis-tasks-section" class="axis-tasks-layout">
            <aside class="cockpit-card stack stack-md axis-task-rail">
                <div class="axis-panel-head axis-task-rail-head">
                    <span class="axis-section-overline" style="color: var(--hud-violet);">Focus</span>
                </div>
                <div id="axis-task-rail-body" class="stack" style="gap: 8px;">${renderTaskRailHTML()}</div>
            </aside>
            <div class="cockpit-card stack stack-md axis-tasks-card">
                <div class="axis-panel-head">
                    <div class="stack stack-sm" style="gap: 4px;">
                        <span id="axis-tasks-heading" class="axis-section-overline" style="color: var(--hud-violet);">${coreDataState.taskFilterTag === null ? 'All' : coreDataState.taskFilterTag === '' ? 'Inbox' : coreDataState.taskFilterTag.toUpperCase()}</span>
                        <div class="axis-card-subtitle">Work tasks only. Daily rituals live in the Rituals tab.</div>
                    </div>
                    <div class="axis-chip-row">
                        <button id="axis-open-task-modal" type="button" class="tactical-btn tactical-btn-primary" onclick="openTaskModal()">Add task</button>
                        <button type="button" class="tactical-btn tactical-btn-sm" onclick="clearDoneTodos()">Clear done</button>
                        <button type="button" class="tactical-btn tactical-btn-sm" onclick="openHistoryModal()">History</button>
                    </div>
                </div>
                <form class="axis-quick-add" onsubmit="handleQuickTodoAdd(event)">
                    <input id="axis-quick-todo-input" class="tactical-input" autocomplete="off" placeholder="Quick capture — hit Enter" value="${escapeHtml(coreDataState.draftQuickTodo || "")}" oninput="updateQuickTodoDraft(this.value)">
                    <label class="badge badge-muted axis-check-pill" style="flex-shrink: 0;">
                        <input type="checkbox" ${coreDataState.draftQuickTodoDaily ? "checked" : ""} onchange="updateQuickTodoDaily(this.checked)"> Daily
                    </label>
                    <button type="submit" class="tactical-btn" style="flex-shrink: 0;">Add</button>
                </form>
                <div id="axis-core-rituals-strip">${renderCoreRitualsStripHTML(rituals)}</div>
                <div class="divider"></div>
                <div class="axis-inline-group" style="gap: 10px;">
                    <div class="axis-inline-group-head">
                        <span class="badge badge-accent">Tasks</span>
                        <span id="axis-work-count" class="axis-muted-caption">${filteredTasks.length} open</span>
                    </div>
                    <div id="axis-work-list" class="axis-task-list" style="gap: 8px;">${renderTodoListHTML(filteredTasks)}</div>
                </div>
            </div>
        </section>

        ${renderTaskGroupsHTML()}

        <section class="grid grid-cols-1 md-grid-cols-2" style="gap: 18px; align-items: start;">
            <div class="cockpit-card stack stack-md">
                <div class="axis-panel-head">
                    <div class="stack stack-sm" style="gap: 4px;">
                        <span class="axis-section-overline">Weekly review</span>
                        <div class="axis-card-subtitle">Enough signal, not more.</div>
                    </div>
                </div>
                ${renderWeeklyReviewHTML()}
            </div>

            <div class="cockpit-card stack stack-md">
                <div class="axis-panel-head">
                    <div class="stack stack-sm" style="gap: 4px;">
                        <span class="axis-section-overline">Clipboard</span>
                        <div class="axis-card-subtitle">Latest captured thought.</div>
                    </div>
                    <span class="badge ${clipboardState.syncMode === "server" ? "badge-accent" : "badge-muted"}">${clipboardState.syncMode === "server" ? "Server" : "Local"}</span>
                </div>
                <div class="axis-clipboard-preview">
                    <div class="axis-clipboard-text">${escapeHtml(latestClipboard)}</div>
                </div>
                <div class="axis-chip-row">
                    <button id="axis-open-clipboard-modal" type="button" class="tactical-btn" onclick="openClipboardModal()">Open</button>
                    <button type="button" class="tactical-btn" onclick="copyLatestClipboardItem()">Copy latest</button>
                </div>
            </div>
        </section>

        <section class="grid grid-cols-1" style="gap: 14px;">
            <div class="cockpit-card-flat stack stack-sm" style="padding: 18px; gap: 12px;">
                <div class="axis-panel-head" style="margin: 0;">
                    <div class="stack stack-sm" style="gap: 4px;">
                        <span class="axis-section-overline">Destiny</span>
                        <div style="font-size: 0.88rem; font-weight: 550; letter-spacing: -0.01em; color: var(--text-muted);">Rare events. Proof still required.</div>
                    </div>
                    <span class="badge ${destinyActive ? "badge-warning" : "badge-muted"}" style="font-size: 0.62rem;">+${todayTelemetry.destinyBonusPoints || 0}</span>
                </div>
                <form onsubmit="handleDestinySave(event)" class="stack stack-sm" style="gap: 8px;">
                    <div class="grid grid-cols-1 md-grid-cols-2" style="gap: 8px;">
                        <select class="tactical-select" style="min-height: 40px; padding: 10px 12px; font-size: 0.86rem;" onchange="updateDestinyDraft('tier', this.value)">
                            <option value="0" ${Number(coreDataState.draftDestinyTier) === 0 ? "selected" : ""}>Tier 0</option>
                            <option value="1" ${Number(coreDataState.draftDestinyTier) === 1 ? "selected" : ""}>Tier 1</option>
                            <option value="2" ${Number(coreDataState.draftDestinyTier) === 2 ? "selected" : ""}>Tier 2</option>
                            <option value="3" ${Number(coreDataState.draftDestinyTier) === 3 ? "selected" : ""}>Tier 3</option>
                            <option value="4" ${Number(coreDataState.draftDestinyTier) === 4 ? "selected" : ""}>Tier 4</option>
                        </select>
                        <input class="tactical-input" style="min-height: 40px; padding: 10px 12px; font-size: 0.86rem;" placeholder="Bonus override (optional)" value="${escapeHtml(coreDataState.draftDestinyBonus || "")}" oninput="updateDestinyDraft('bonus', this.value)">
                    </div>
                    <input class="tactical-input" style="min-height: 40px; padding: 10px 12px; font-size: 0.86rem;" placeholder="Destiny title" value="${escapeHtml(coreDataState.draftDestinyTitle || "")}" oninput="updateDestinyDraft('title', this.value)">
                    <input class="tactical-input" style="min-height: 40px; padding: 10px 12px; font-size: 0.86rem;" placeholder="Proof URL (required for tier 2+)" value="${escapeHtml(coreDataState.draftDestinyProofUrl || "")}" oninput="updateDestinyDraft('proof', this.value)">
                    <div class="axis-chip-row">
                        <button type="submit" class="tactical-btn" style="padding: 7px 12px; font-size: 0.7rem; min-height: 34px;">Save</button>
                        <button type="button" class="tactical-btn" style="padding: 7px 12px; font-size: 0.7rem; min-height: 34px;" onclick="clearDestinyEvent()">Clear</button>
                        ${todayTelemetry.destinyTitle ? `<span class="badge badge-accent" style="font-size: 0.62rem;">${escapeHtml(todayTelemetry.destinyTitle)}</span>` : ""}
                    </div>
                </form>
            </div>
        </section>
    `;

  ensureRevBannerMounted();
}

let revBannerSaveTimer = null;

function scheduleRevBannerServerSave(explicitDrawing = null) {
  clearTimeout(revBannerSaveTimer);
  revBannerSaveTimer = setTimeout(async () => {
    if (
      !window.axisAuthState?.authenticated ||
      typeof supabaseClient === "undefined" ||
      supabaseClient.mode !== "online"
    ) {
      return;
    }
    const drawing =
      explicitDrawing !== null
        ? explicitDrawing
        : localStorage.getItem("rev_banner_drawing") || "";
    try {
      await fetch("/api/coredata", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "banner-save",
          mode: revBannerState.mode || "text",
          text: revBannerState.text || "",
          drawing,
        }),
      });
    } catch {}
  }, 600);
}

function applyRevBannerServerData(payload, { silent = true } = {}) {
  const st = payload?.state;
  if (!st || !payload.persisted) return;
  if (revBannerState.editingText || revBannerState.isDrawing) return;
  let changed = false;
  if (typeof st.text === "string" && st.text !== revBannerState.text) {
    revBannerState.text = st.text;
    try { localStorage.setItem("rev_banner_text", st.text); } catch {}
    changed = true;
  }
  if (st.mode === "draw" || st.mode === "text") {
    if (st.mode !== revBannerState.mode) {
      revBannerState.mode = st.mode;
      try { localStorage.setItem("rev_banner_mode", st.mode); } catch {}
      changed = true;
    }
  }
  if (typeof st.drawing === "string") {
    const cur = localStorage.getItem("rev_banner_drawing") || "";
    if (st.drawing !== cur) {
      try { localStorage.setItem("rev_banner_drawing", st.drawing); } catch {}
      changed = true;
    }
  }
  if (changed && revBannerState.open) {
    renderRevBannerOnly();
  }
}

function toRoman(n) {
  const map = [[10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let num = Number(n) || 0;
  let out = "";
  for (const [v, sym] of map) {
    while (num >= v) { out += sym; num -= v; }
  }
  return out || "?";
}

function hexToRgba(hex, alpha) {
  const h = String(hex || "").replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return `rgba(200,156,100,${alpha})`;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function renderRankCardHTML() {
  const r = rankState.rank;
  if (!r) {
    return `<section class="grid grid-cols-1" style="gap: 18px;">
        <div class="cockpit-card stack stack-sm">
            <span class="axis-section-overline">Rank</span>
            <div class="axis-quiet-note">Rank loads after sync.</div>
        </div>
    </section>`;
  }
  const color = r.color || "var(--hud-violet)";
  const roman = toRoman(r.level);
  const nextRank = (rankState.ladder || []).find((x) => Number(x.level) === Number(r.level) + 1);
  const sub = r.isMax
    ? `<span class="rank-hero-sub">${r.count} milestone${r.count === 1 ? "" : "s"} • the summit</span>`
    : `<span class="rank-hero-sub">${r.count} done • ${r.milestonesToNext} to ${escapeHtml(nextRank?.shortLabel || "NEXT")}</span>`;

  return `<section class="grid grid-cols-1" style="gap: 18px;">
        <button type="button" id="axis-rank-hero" class="cockpit-card rank-hero" style="border-color: ${hexToRgba(color, 0.3)};" onclick="openRankLadderModal()">
            <div class="rank-emblem" style="--rank-color:${color};">
                <span class="rank-emblem-numeral">${roman}</span>
            </div>
            <div class="rank-hero-body">
                <span class="axis-section-overline" style="color:${color};">Current rank</span>
                <div class="rank-hero-name" style="color:${color};">${escapeHtml(r.name || "RANK " + roman)}</div>
                <div class="rank-hero-level">LEVEL ${r.level} / ${rankState.ladder.length || 10}</div>
                <div class="axis-progress-track">
                    <div class="axis-progress-fill" style="width: ${r.progressPct}%; background: ${color};"></div>
                </div>
                ${sub}
            </div>
        </button>
    </section>`;
}

function renderRankLadderModalHTML() {
  return `
        <div id="axis-rank-modal" class="axis-modal-shell" onclick="axisModals.backdropClose(event, 'rank')">
            <div id="axis-rank-panel" class="cockpit-card axis-modal-panel axis-modal-panel-rank">
                <div class="row" style="justify-content: space-between; gap: 12px;">
                    <span class="font-mono text-base font-semibold text-accent">RANKS</span>
                    <button type="button" class="tactical-btn" onclick="closeRankLadderModal()">Close</button>
                </div>
                <div class="axis-modal-body stack stack-md" id="axis-rank-modal-body">
                    ${renderRankLadderBodyHTML()}
                </div>
            </div>
        </div>`;
}

function renderRankLadderBodyHTML() {
  return `
        <div class="stack stack-sm" style="gap: 6px;">${renderLadderRowsHTML()}</div>
        <div class="divider"></div>
        <div class="row" style="justify-content: space-between;">
            <span class="axis-section-overline">Milestones</span>
            <button type="button" class="tactical-btn" style="padding: 5px 10px; font-size: 0.68rem;" onclick="addMilestone()">+ Add</button>
        </div>
        <div class="stack stack-sm" style="gap: 6px;">${renderMilestoneRowsHTML()}</div>`;
}

function renderLadderRowsHTML() {
  const ladder = rankState.ladder || [];
  const current = rankState.rank;
  return ladder.map((r) => {
    const isCurrent = current && Number(r.level) === Number(current.level);
    const isDone = current && Number(r.level) < Number(current.level);
    const isUnknown = r.minCount === null || r.minCount === undefined;
    const isLocked = !isDone && !isCurrent && !isUnknown;
    const state = isUnknown ? "unknown" : isCurrent ? "current" : isDone ? "done" : "locked";
    const numeral = isUnknown ? "?" : toRoman(r.level);
    const name = r.name || (isUnknown ? "???" : "RANK " + toRoman(r.level));
    const threshold = isUnknown ? "" : String(r.minCount);
    return `<div class="rank-ladder-row ${state}">
            <span class="rank-roman" style="--rank-color:${r.color}; color:${r.color}; border-color:${hexToRgba(r.color, 0.35)}; background:${hexToRgba(r.color, 0.12)};">${numeral}</span>
            <span class="rank-ladder-name" onclick="editRankNameInline(event, ${r.level})" title="Click to rename">${escapeHtml(name)}</span>
            ${isUnknown
              ? `<span class="rank-ladder-threshold unknown">—</span>`
              : `<span class="rank-ladder-threshold" onclick="editRankThresholdInline(event, ${r.level})" title="Click to edit threshold">${threshold} ${threshold === "1" ? "milestone" : "milestones"}</span>`}
        </div>`;
  }).join("");
}

function renderMilestoneRowsHTML() {
  const ms = rankState.milestones || [];
  if (!ms.length) {
    return `<div class="axis-quiet-note">No milestones yet. Add one and check it off to climb.</div>`;
  }
  return ms.map((m) => {
    const title = m.title || "Untitled";
    const noteHtml = m.achieved
      ? `<span class="milestone-note" data-id="${m.id}" onclick="editMilestoneNoteInline(event, '${m.id}')" title="Click to edit note">${escapeHtml(m.note || "add note…")}</span>`
      : "";
    return `<div class="list-item milestone-row ${m.achieved ? "done" : ""}">
            <button type="button" class="milestone-check" onclick="${m.achieved ? `uncompleteMilestoneItem('${m.id}')` : `completeMilestoneItem('${m.id}')`}" aria-label="${m.achieved ? "Uncheck" : "Check off"}">${m.achieved ? "✓" : "○"}</button>
            <div class="flex-1" style="min-width:0; display:flex; flex-direction:column; gap:3px;">
                <span class="milestone-title ${m.achieved ? "done" : ""}" data-id="${m.id}" onclick="editMilestoneTitleInline(event, '${m.id}')" title="Click to rename">${escapeHtml(title)}</span>
                ${noteHtml}
            </div>
            <button type="button" class="milestone-del" onclick="deleteMilestoneItem('${m.id}')" title="Delete">×</button>
        </div>`;
  }).join("");
}

function openRankLadderModal() {
  if (window.axisModals) {
    window.axisModals.open({
      modalId: 'rank',
      triggerEl: document.getElementById('axis-rank-hero') || null,
      html: renderRankLadderModalHTML()
    });
  }
}

function closeRankLadderModal() {
  if (window.axisModals) window.axisModals.close({ restoreFocus: true });
}

function rerenderRankModalBody() {
  const body = document.getElementById('axis-rank-modal-body');
  if (body) body.innerHTML = renderRankLadderBodyHTML();
}

function startInlineEdit(el, value, saveFn, { numeric = false } = {}) {
  const input = document.createElement("input");
  input.type = numeric ? "number" : "text";
  input.className = "rank-edit-input";
  input.value = value;
  let done = false;
  const commit = () => {
    if (done) return;
    done = true;
    saveFn(input.value);
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); input.blur(); }
    else if (e.key === "Escape") { done = true; rerenderRankModalBody(); }
  });
  input.addEventListener("blur", commit);
  el.replaceWith(input);
  input.focus();
  input.select();
}

async function refreshRankState() {
  await loadCoreDataFromServer({ silent: true });
  renderCoreHome();
  rerenderRankModalBody();
}

async function postCoreAction(payload) {
  const resp = await fetch("/api/coredata", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
  return data;
}

function editRankNameInline(event, level) {
  if (event) event.stopPropagation();
  const rank = (rankState.ladder || []).find((r) => Number(r.level) === Number(level));
  if (!rank || rank.minCount === null) return; // ??? not editable
  startInlineEdit(event.currentTarget, rank.name || "", async (val) => {
    const name = String(val).trim();
    if (!name) { rerenderRankModalBody(); return; }
    try {
      await postCoreAction({ action: "rank-update", level, name, shortLabel: name });
      await refreshRankState();
    } catch (e) {
      console.warn("Rank rename failed:", e.message);
      rerenderRankModalBody();
    }
  });
}

function editRankThresholdInline(event, level) {
  if (event) event.stopPropagation();
  const rank = (rankState.ladder || []).find((r) => Number(r.level) === Number(level));
  if (!rank || rank.minCount === null) return;
  startInlineEdit(event.currentTarget, String(rank.minCount), async (val) => {
    const n = parseInt(val, 10);
    if (Number.isNaN(n)) { rerenderRankModalBody(); return; }
    try {
      await postCoreAction({ action: "rank-update", level, minCount: n });
      await refreshRankState();
    } catch (e) {
      console.warn("Rank threshold edit failed:", e.message);
      rerenderRankModalBody();
    }
  }, { numeric: true });
}

async function renameMilestoneSave(id, val) {
  try {
    await postCoreAction({ action: "milestone-rename", id, title: String(val).trim() });
  } catch (e) {
    console.warn("Milestone rename failed:", e.message);
  }
  await refreshRankState();
}

function editMilestoneTitleInline(event, id) {
  if (event) event.stopPropagation();
  const m = (rankState.milestones || []).find((x) => x.id === id);
  if (!m) return;
  startInlineEdit(event.currentTarget, m.title || "", async (val) => {
    await renameMilestoneSave(id, val);
  });
}

function editMilestoneNoteInline(event, id) {
  if (event) event.stopPropagation();
  const m = (rankState.milestones || []).find((x) => x.id === id);
  if (!m) return;
  startInlineEdit(event.currentTarget, m.note || "", async (val) => {
    try {
      await postCoreAction({ action: "milestone-note", id, note: String(val).trim() });
    } catch (e) {
      console.warn("Milestone note failed:", e.message);
    }
    await refreshRankState();
  });
}

async function addMilestone() {
  try {
    const data = await postCoreAction({ action: "milestone-create", title: "" });
    await refreshRankState();
    const id = data.row?.id;
    if (id) {
      const el = document.querySelector(`.milestone-title[data-id="${id}"]`);
      if (el) {
        startInlineEdit(el, "", async (val) => { await renameMilestoneSave(id, val); });
      }
    }
  } catch (e) {
    console.warn("Add milestone failed:", e.message);
  }
}

async function completeMilestoneItem(id) {
  try {
    await postCoreAction({ action: "milestone-complete", id });
    await refreshRankState();
  } catch (e) {
    console.warn("Complete milestone failed:", e.message);
  }
}

async function uncompleteMilestoneItem(id) {
  try {
    await postCoreAction({ action: "milestone-uncomplete", id });
    await refreshRankState();
  } catch (e) {
    console.warn("Uncomplete milestone failed:", e.message);
  }
}

async function deleteMilestoneItem(id) {
  try {
    await postCoreAction({ action: "milestone-delete", id });
    await refreshRankState();
  } catch (e) {
    console.warn("Delete milestone failed:", e.message);
  }
}

function updateHudRankChip() {
  const chip = document.getElementById("hud-rank-chip");
  if (!chip) return;
  const r = rankState.rank;
  if (!r) {
    chip.textContent = "RANK • —";
    chip.style.color = "var(--text-muted)";
    chip.style.borderColor = "";
    chip.title = "Rank loads after sync";
    return;
  }
  chip.textContent = r.shortLabel;
  chip.style.color = r.color;
  chip.style.borderColor = r.color;
  chip.title = `${r.name} • ${r.count} milestones`;
}

function renderWeeklyReviewHTML() {
  const review = coreDataState.review;
  const momentum = coreDataState.momentum || {
    totalCurrent: 0,
    totalLongest: 0,
  };
  if (!review?.metrics) {
    return `<div class="axis-quiet-note">Weekly review loads after sync.</div>`;
  }

  return `
        <div class="axis-review-grid">
            <div class="axis-review-card"><span>Tasks</span><strong>${review.metrics.tasksCompleted}</strong><em>${formatDeltaStat(review.metrics.tasksDelta)}</em></div>
            <div class="axis-review-card"><span>Workouts</span><strong>${review.metrics.workouts}</strong><em>${formatDeltaStat(review.metrics.workoutsDelta)}</em></div>
            <div class="axis-review-card"><span>Protein days</span><strong>${review.metrics.proteinHitDays}/7</strong><em>${formatDeltaStat(review.metrics.proteinHitDelta)}</em></div>
            <div class="axis-review-card"><span>Sleep avg</span><strong>${review.metrics.avgSleep}h</strong><em>${formatDeltaStat(review.metrics.avgSleepDelta, "h")}</em></div>
            <div class="axis-review-card"><span>Score avg</span><strong>${review.metrics.avgScore}</strong><em>${formatDeltaStat(review.metrics.avgScoreDelta)}</em></div>
            <div class="axis-review-card"><span>Outside</span><strong>${review.metrics.outsideDays}/7</strong><em>${formatDeltaStat(review.metrics.outsideDelta)}</em></div>
        </div>
        <div class="axis-chip-row">
            <span class="badge badge-muted">Momentum ${momentum.taskTotals?.currentBest || momentum.totalCurrent || 0}d</span>
            <span class="badge badge-muted">Longest ${momentum.taskTotals?.longestBest || momentum.totalLongest || 0}d</span>
            <span class="badge badge-muted">Farming ${(Number(todayTelemetry.farmingRatioV4 || 0) * 100).toFixed(0)}%</span>
            <span class="badge ${todayTelemetry.mustWinDoneV4 ? "badge-optimal" : "badge-warning"}">${todayTelemetry.mustWinDoneV4 ? "Must-win landed" : "Must-win missing"}</span>
        </div>
    `;
}

function renderMarkerCalendarHTML() {
  const slots = coreDataState.review?.markerCalendar || [];
  if (!slots.length) return "";
  return `<div class="axis-mini-calendar">${slots
    .map((slot) => {
      const [y, m, d] = String(slot.dayKey || "").split("-");
      const items = slot.items || [];
      const preview = items[0]?.title
        ? escapeHtml(items[0].title)
        : "No markers";
      const titleText = items.length
        ? escapeHtml(items.map((item) => item.title).join(" • "))
        : "No markers";
      return `<div class="axis-mini-day ${slot.status === "today" ? "today" : ""}" title="${titleText}">
            <div class="axis-mini-day-date">${d}/${m}</div>
            ${items.length ? `<span class="axis-mini-day-count">${items.length} marker${items.length > 1 ? "s" : ""}</span>` : `<span class="axis-mini-day-count" style="opacity:.45;">empty</span>`}
            <div class="axis-mini-day-preview">${preview}</div>
        </div>`;
    })
    .join("")}</div>`;
}

function renderMarkerListHTML() {
  const markers = (coreDataState.markers || []).slice(0, 8);
  if (!markers.length) {
    return `<div class="text-sm text-muted font-mono" style="background: rgba(255,255,255,0.03); padding: 12px; border-radius: 16px;">No markers yet.</div>`;
  }
  return markers
    .map(
      (marker) => `
        <div class="list-item" style="align-items: flex-start; gap: 12px; opacity: ${marker.is_done ? "0.6" : "1"};">
            <button type="button" onclick="toggleMarkerItem('${marker.id}', ${!marker.is_done})" style="width: 22px; height: 22px; border-radius: 999px; border: 1.5px solid ${marker.is_done ? "var(--hud-violet)" : "rgba(255,255,255,0.18)"}; background: ${marker.is_done ? "rgba(215,154,82,0.14)" : "transparent"}; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; cursor: pointer;"><span style="width: 10px; height: 10px; border-radius: 999px; background: ${marker.is_done ? "var(--hud-violet)" : "transparent"}; display: block;"></span></button>
            <div class="flex-1" style="min-width: 0;">
                <div class="font-mono text-sm font-bold text-main">${escapeHtml(marker.title)}</div>
                <div class="text-sm text-muted" style="margin-top: 4px;">${marker.target_date} • ${(marker.marker_type || "deadline").toUpperCase()}</div>
                ${marker.note ? `<div class="text-sm text-muted" style="margin-top: 4px; line-height: 1.5;">${escapeHtml(marker.note)}</div>` : ""}
            </div>
            <button type="button" class="tactical-btn" style="padding: 4px 8px; font-size: 0.62rem;" onclick="deleteMarkerItem('${marker.id}')">Del</button>
        </div>
    `,
    )
    .join("");
}

function renderClipboardModalHTML() {
  if (!clipboardState.modalOpen) return "";
  return `
        <div id="axis-clipboard-modal" class="axis-modal-shell" onclick="axisModals.backdropClose(event, 'clipboard')">
            <div id="axis-clipboard-panel" class="cockpit-card axis-modal-panel axis-modal-panel-clipboard">
                <div class="row" style="justify-content: space-between; gap: 12px; flex-wrap: wrap;">
                    <span class="font-mono text-base font-semibold text-accent">CLIPBOARD</span>
                    <button type="button" class="tactical-btn" onclick="closeClipboardModal()">Close</button>
                </div>
                <form onsubmit="handleClipboardSave(event)" class="stack stack-sm">
                    <textarea id="axis-clipboard-input" class="tactical-input" rows="6" placeholder="Paste notes or TTS text here..." style="resize: vertical; line-height: 1.6; min-height: 160px;" onfocus="setClipboardEditing(true)" onblur="setClipboardEditing(false)" oninput="updateClipboardDraft(this.value)">${escapeHtml(clipboardState.draft || "")}</textarea>
                    <div class="row flex-wrap" style="gap: 8px;">
                        <button type="submit" class="tactical-btn">Save</button>
                        <button type="button" class="tactical-btn" onclick="copyLatestClipboardItem()">Copy latest</button>
                        <button type="button" class="tactical-btn" onclick="resetClipboardItems()">Clear</button>
                    </div>
                </form>
                <div class="divider"></div>
                <div class="stack stack-sm axis-modal-body">${renderClipboardHistoryHTML()}</div>
            </div>
        </div>
    `;
}

function renderTaskCaptureModalHTML() {
  if (!coreDataState.taskModalOpen) return "";
  const isEditing = !!coreDataState.editingTodoId;
  return `
        <div id="axis-task-modal" class="axis-modal-shell" onclick="axisModals.backdropClose(event, 'task')">
            <div id="axis-task-panel" class="cockpit-card axis-modal-panel axis-modal-panel-task">
                <div class="axis-panel-head">
                    <div class="stack stack-sm" style="gap: 4px;">
                        <span class="axis-section-overline">${isEditing ? "Edit" : "Capture"}</span>
                        <div class="axis-card-subtitle">${isEditing ? "Update task details." : "Commit the work clearly."}</div>
                    </div>
                    <button type="button" class="tactical-btn tactical-btn-sm" onclick="closeTaskModal()">Close</button>
                </div>
                <div class="axis-modal-body">
                    ${renderTaskCaptureFormHTML()}
                </div>
            </div>
        </div>
    `;
}

// Hero "Next up" queue: the 3 hardest open work tasks, completable
// straight from the Core hero. Rituals belong to the list below (they
// are habits, not a queue), so only task-kind items appear here.
function renderNextUpQueueHTML() {
  const open = (coreDataState.todos || [])
    .filter((todo) => todo.task_kind !== "ritual" && !todo.is_done)
    .sort((a, b) => {
      const pa = Number(a.points_auto || a.points || 0);
      const pb = Number(b.points_auto || b.points || 0);
      if (pb !== pa) return pb - pa;
      return String(a.title || "").localeCompare(String(b.title || ""));
    })
    .slice(0, 3);

  if (!open.length) {
    return `<div class="font-mono text-sm text-muted" style="background: rgba(255,255,255,0.03); padding: 12px; border-radius: 16px;">Queue clear — commit something below.</div>`;
  }

  return `<div class="stack" style="gap: 10px;">${open.map((todo) => `
    <div class="list-item axis-task-row" style="opacity: ${todo.pending ? "0.72" : "1"}; align-items: center;">
        <button type="button" aria-label="complete task" class="axis-check-btn" onclick="toggleTodoItem('${todo.id}', true)" style="border-color: rgba(255,255,255,0.12); background: transparent;">
            <span class="axis-check-dot" style="background: transparent;"></span>
        </button>
        <div class="flex-1" style="min-width: 0;">
            <div class="axis-task-title" style="color: var(--text-main);">${escapeHtml(todo.title)}</div>
            ${todo.done_definition ? `<div class="axis-task-detail" style="margin-top: 2px;">Done = ${escapeHtml(todo.done_definition)}</div>` : ""}
        </div>
        <div class="axis-chip-row" style="flex-shrink: 0;">
            <span class="badge badge-muted">${Number(todo.points_auto || todo.points || 0)}pt</span>
            ${todo.must_win ? `<span class="badge badge-warning">Must-win</span>` : ""}
        </div>
    </div>`).join("")}</div>`;
}

function renderCoreRitualsStripHTML(ritualsList = null) {
  const rituals = Array.isArray(ritualsList)
    ? ritualsList
    : (coreDataState.todos || []).filter((todo) => todo.task_kind === "ritual");
  const customDone = rituals.filter((r) => r.is_done).length;
  const customTotal = rituals.length;

  const checklist =
    window.axisRituals && typeof window.axisRituals.getDailyChecklist === "function"
      ? window.axisRituals.getDailyChecklist()
      : [
          { key: "body", section: "body", title: "Body Work", done: false, partial: false, status: "0/5 blocks", detail: "" },
          { key: "neck", section: "neck", title: "Neck Training", done: false, partial: false, status: "Level 1 · 0/4", detail: "" },
          { key: "face", section: "face", title: "Face · Acretin", done: false, partial: false, status: "SPF · PM pending", detail: "" },
        ];

  const doneCount = checklist.filter((item) => item.done).length;
  const customMeta = customTotal > 0 ? ` · Custom ${customDone}/${customTotal}` : "";

  const rowsHTML = checklist
    .map((item) => {
      const stateClass = item.done ? "is-done" : item.partial ? "is-partial" : "";
      const badgeClass = item.done ? "badge-optimal" : item.partial ? "badge-accent" : "badge-muted";
      return `
        <div class="axis-ritual-check-row ${stateClass}" role="button" tabindex="0" onclick="window.axisRituals && window.axisRituals.openSection ? window.axisRituals.openSection('${item.section}') : switchModule('rituals')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window.axisRituals && window.axisRituals.openSection ? window.axisRituals.openSection('${item.section}') : switchModule('rituals');}">
          <button type="button" class="axis-ritual-check-btn ${item.done ? "is-checked" : ""}" aria-label="Toggle ${escapeHtml(item.title)}" onclick="event.stopPropagation(); if (window.axisRituals && window.axisRituals.quickToggle) window.axisRituals.quickToggle('${item.key}');">
            <span class="axis-ritual-check-mark">${item.done ? "✓" : ""}</span>
          </button>
          <span class="axis-ritual-check-title">${escapeHtml(item.title)}</span>
          <span class="badge ${badgeClass} axis-ritual-check-status">${escapeHtml(item.status)}</span>
        </div>
      `;
    })
    .join("");

  return `
    <div class="axis-ritual-checklist">
      <div class="axis-ritual-checklist-head">
        <div class="axis-ritual-checklist-title-group">
          <span class="badge badge-cyan">Rituals</span>
          <span class="axis-ritual-checklist-count">${doneCount}/${checklist.length}${customMeta}</span>
        </div>
        <button type="button" class="tactical-btn tactical-btn-sm axis-ritual-open-btn" onclick="switchModule('rituals')">Open →</button>
      </div>
      <div class="axis-ritual-checklist-rows">
        ${rowsHTML}
      </div>
    </div>
  `;
}

function refreshCoreRitualsStrip() {
  const el = document.getElementById("axis-core-rituals-strip");
  if (el) el.innerHTML = renderCoreRitualsStripHTML();
}

function renderTodoListHTML(items = coreDataState.todos) {
  if (!items.length) {
    return `<div class="axis-quiet-note">Nothing here yet.</div>`;
  }
  return items
    .slice(0, 100)
    .map((todo) => {
      const momentumEntry = getTaskMomentumEntry(todo);
      const streakDays = Number(momentumEntry?.currentStreak || 0);
      const streakTier = getMomentumTierClass(
        momentumEntry?.tier?.key || "none",
      );
      const pts = Number(todo.points || todo.points_auto || 0);
      const streakBadge =
        streakDays > 0
          ? `<span class="badge badge-cyan">${streakDays}d</span>`
          : "";
      return `
        <div class="list-item axis-task-row" style="opacity: ${todo.pending ? "0.68" : "1"};">
            <button type="button" aria-label="toggle task" class="axis-check-btn axis-check-streak-${streakTier}" onclick="toggleTodoItem('${todo.id}', ${!todo.is_done})" style="border-color: ${todo.is_done ? "rgba(247,244,238,0.28)" : "rgba(255,255,255,0.16)"}; background: ${todo.is_done ? "rgba(247,244,238,0.14)" : "transparent"};">
                <span class="axis-check-dot" style="background: ${todo.is_done ? "var(--text-main)" : "transparent"};"></span>
            </button>
            <div class="flex-1" style="min-width: 0;">
                <div class="axis-task-topline">
                    <div class="axis-task-title" style="color: ${todo.is_done ? "var(--text-muted)" : "var(--text-main)"}; text-decoration: ${todo.is_done ? "line-through" : "none"};">${escapeHtml(todo.title)}</div>
                    <div class="axis-chip-row">
                        ${todo.tag ? `<span class="badge badge-accent">${axisTaskTagLabel(todo.tag)}</span>` : ""}
                        ${pts > 0 ? `<span class="badge badge-muted">${pts}pt</span>` : ""}
                        ${todo.must_win ? `<span class="badge badge-warning">Must-win</span>` : ""}
                        ${todo.is_daily ? `<span class="badge badge-cyan" title="Resets open every day">Daily ↻</span>` : ""}
                        ${streakBadge}
                        ${todo.pending ? `<span class="badge badge-muted">Syncing</span>` : ""}
                    </div>
                </div>
                ${todo.done_definition ? `<div class="axis-task-detail">Done = ${escapeHtml(todo.done_definition)}</div>` : ""}
            </div>
            <div class="axis-task-actions">
                <button type="button" class="tactical-btn tactical-btn-sm" onclick="openEditTaskModal('${todo.id}')">Edit</button>
                <button type="button" class="tactical-btn tactical-btn-sm" onclick="deleteTodoItem('${todo.id}')">Del</button>
            </div>
        </div>
    `;
    })
    .join("");
}

/* ------------------------------------------
   AXIS V64 // TASK GROUPS (tag archive)
   Every task ever created, bucketed by group —
   open first, then done (dimmed). Read-mostly view;
   ticking here toggles the same way as the main list.
   ------------------------------------------ */
function renderTaskGroupsHTML() {
  const buckets = [...AXIS_TASK_TAGS, ""];
  const all = (coreDataState.todos || []).filter((t) => t.task_kind !== "ritual");
  const blocks = buckets
    .map((tag) => {
      const items = all.filter((t) => String(t.tag || "") === tag);
      if (!items.length) return "";
      const open = items.filter((t) => !t.is_done);
      const done = items.filter((t) => t.is_done);
      const label = tag ? tag.toUpperCase() : "INBOX";
      const rows = [...open, ...done]
        .slice(0, 60)
        .map((todo) => {
          const day = todo.is_done
            ? `done ${todo.completed_day_key || ""}`
            : `since ${todo.last_reset_key || String(todo.created_at || "").slice(0, 10)}`;
          return `<div class="axis-group-row" style="opacity: ${todo.is_done ? "0.55" : "1"};">
              <button type="button" aria-label="toggle task" class="axis-check-btn" onclick="toggleTodoItem('${todo.id}', ${!todo.is_done})" style="border-color: ${todo.is_done ? "rgba(247,244,238,0.22)" : "rgba(255,255,255,0.12)"}; background: ${todo.is_done ? "rgba(247,244,238,0.12)" : "transparent"};">
                  <span class="axis-check-dot" style="background: ${todo.is_done ? "var(--text-main)" : "transparent"};"></span>
              </button>
              <span class="axis-group-row-title" style="text-decoration: ${todo.is_done ? "line-through" : "none"};">${escapeHtml(todo.title)}</span>
              <span class="badge badge-muted">${Number(todo.points || 0)}pt</span>
              <span class="axis-muted-caption">${escapeHtml(day.trim())}</span>
          </div>`;
        })
        .join("");
      return `<details class="axis-details axis-group-block">
          <summary><span class="badge ${tag ? "badge-accent" : "badge-muted"}">${label}</span> <span class="axis-muted-caption">${open.length} open • ${done.length} done</span></summary>
          <div class="stack stack-sm" style="margin-top: 12px;">${rows}</div>
        </details>`;
    })
    .filter(Boolean);
  if (!blocks.length) return "";
  return `<section class="grid grid-cols-1" style="gap: 18px;">
      <div class="cockpit-card stack stack-md" style="padding: 26px 28px; gap: 14px;">
          <div class="stack stack-sm" style="gap: 6px;">
              <span class="axis-section-overline">Task groups</span>
              <div class="axis-quiet-note">Everything you ever captured, bucketed. Tap a group to open it.</div>
          </div>
          ${blocks.join("")}
      </div>
  </section>`;
}

/* ------------------------------------------
   TASK CATEGORY RAIL (left sidebar)
   ------------------------------------------ */
function renderTaskRailHTML() {
  const all = (coreDataState.todos || []).filter((t) => t.task_kind !== "ritual");
  const categories = [
    { tag: null, label: "ALL" },
    { tag: "rituals", label: "RITUALS" },
    ...AXIS_TASK_TAGS.map(t => ({ tag: t, label: t.toUpperCase() })),
    { tag: "", label: "INBOX" }
  ];
  return categories.map(cat => {
    let count = 0;
    if (cat.tag === null) {
      count = all.filter(t => !t.is_done).length;
    } else if (cat.tag === "rituals") {
      const rituals = (coreDataState.todos || []).filter(t => t.task_kind === "ritual");
      count = rituals.filter(t => !t.is_done).length;
    } else {
      count = all.filter(t => !t.is_done && String(t.tag || "") === cat.tag).length;
    }
    const isActive = cat.tag !== "rituals" && coreDataState.taskFilterTag === cat.tag;
    const clickAction = cat.tag === "rituals"
      ? "switchModule('rituals')"
      : `setTaskFilter('${cat.tag === null ? 'null' : cat.tag}')`;
    return `<button type="button" class="axis-rail-btn ${isActive ? 'active' : ''}" onclick="${clickAction}" style="display:flex; align-items:center; justify-content:space-between; padding:9px 11px; border-radius:8px; background:${isActive ? 'var(--hud-violet)' : 'transparent'}; color:${isActive ? 'var(--text-dark)' : 'var(--text-main)'}; border:1px solid ${isActive ? 'var(--hud-violet)' : 'var(--line-soft)'}; font-family:var(--font-mono); font-size:0.76rem; font-weight:600; letter-spacing:0.02em; transition:all 120ms ease;">
        <span>${cat.label}</span>
        <span style="background:${isActive ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.06)'}; color:${isActive ? 'var(--text-dark)' : 'var(--text-muted)'}; padding:2px 7px; border-radius:6px; font-size:0.65rem; font-weight:700;">${count}</span>
    </button>`;
  }).join('');
}

function renderClipboardHistoryHTML() {
  if (!clipboardState.items.length) {
    return `<div class="text-sm text-muted font-mono" style="background: rgba(255,255,255,0.02); padding: 10px; border-radius: 8px;">No items yet.</div>`;
  }
  return clipboardState.items
    .slice(0, 6)
    .map(
      (item) => `
        <div class="list-item" style="border-left: 3px solid var(--hud-violet); gap: 10px; align-items: start;">
            <div class="flex-1" style="min-width: 0;">
                <div style="font-size: 0.82rem; color: var(--text-main); line-height: 1.55; white-space: pre-wrap; word-break: break-word; user-select: text;">${escapeHtml(item.content)}</div>
                <div style="font-size: 0.66rem; color: var(--text-muted); margin-top: 4px;">${item.source || "axis"} • ${formatClipboardTime(item.created_at || item.timestamp)}</div>
            </div>
            <button class="tactical-btn" style="padding: 4px 10px; font-size: 0.64rem; flex-shrink: 0;" onclick="copyClipboardByIndex(${item.__idx})">Copy</button>
            <button class="tactical-btn" style="padding: 4px 8px; font-size: 0.6rem; flex-shrink: 0;" onclick="deleteClipboardItem('${item.id}')">Del</button>
        </div>
    `,
    )
    .join("");
}

function persistCoreDataSnapshot() {
  localStorage.setItem(
    "axis_core_balance",
    JSON.stringify(coreDataState.balance),
  );
  localStorage.setItem("axis_core_todos", JSON.stringify(coreDataState.todos));
  localStorage.setItem(
    "axis_core_markers",
    JSON.stringify(coreDataState.markers || []),
  );
}

function setCoreSyncVisual(state = "quiet", detail = "") {
  if (typeof setAxisSyncState === "function") {
    setAxisSyncState(state, detail);
  }
}

function shouldUseClipboardServer() {
  return !!(
    window.axisAuthState?.authenticated &&
    typeof supabaseClient !== "undefined" &&
    supabaseClient.mode === "online"
  );
}

function shouldUseDailyServer() {
  return !!(
    window.axisAuthState?.authenticated &&
    typeof supabaseClient !== "undefined" &&
    supabaseClient.mode === "online"
  );
}

async function loadDailyFromServer({ silent = false } = {}) {
  if (!shouldUseDailyServer()) return false;
  try {
    const resp = await fetch("/api/daily", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    await applyDailyServerRow(data.row || {}, { silent });
    return true;
  } catch (e) {
    console.warn("Daily telemetry load failed:", e.message || e);
    return false;
  }
}

// Applies a daily telemetry row from any transport (direct fetch or the
// consolidated delta payload). Kept identical to the old inline loader body.
async function applyDailyServerRow(row = {}, { silent = false } = {}) {
    todayTelemetry.gymLogged = !!row.gym_logged;
    todayTelemetry.gymSplit = row.gym_split_name || "None";
    todayTelemetry.designHours = Number(row.design_hours || 0);
    todayTelemetry.sleepHours = Number(row.sleep_hours || 0);
    todayTelemetry.waterLiters = Number(row.water_liters || 0);
    todayTelemetry.wentOutside = !!row.went_outside;
    todayTelemetry.watchedTutorial = !!row.watched_tutorial;
    todayTelemetry.lastLoggedTimestamp = Date.now();
    todayTelemetry.fitnessScoreV4 = Number(row.fitness_score_v4 || 0);
    todayTelemetry.nutritionScoreV4 = Number(row.nutrition_score_v4 || 0);
    todayTelemetry.sleepScoreV4 = Number(row.sleep_score_v4 || 0);
    todayTelemetry.readingScoreV4 = Number(row.reading_score_v4 || 0);
    todayTelemetry.destinyTier = Number(row.destiny_tier || 0);
    todayTelemetry.destinyTitle = String(row.destiny_title || "");
    todayTelemetry.destinyBonusPoints = Number(row.destiny_bonus_points || 0);
    todayTelemetry.destinyProofUrl = String(row.destiny_proof_url || "");
    todayTelemetry.effortV4 = Number(row.effort_v4 || 0);
    todayTelemetry.dayScoreV4 = Number(row.day_score_v4 || 0);
    todayTelemetry.gradeV4 = String(row.grade_v4 || "ROT");
    todayTelemetry.workPointsV4 = Number(row.work_points_v4 || 0);
    todayTelemetry.mustWinDoneV4 = !!row.must_win_done_v4;
    todayTelemetry.farmingRatioV4 = Number(row.farming_ratio_v4 || 0);
    todayTelemetry.ritualsDoneV4 = Number(row.rituals_done_v4 || 0);
    todayTelemetry.ritualsTotalV4 = Number(row.rituals_total_v4 || 0);
    todayTelemetry.ritualsCappedV4 = Number(row.rituals_capped_v4 || 0);
    todayTelemetry.gradeMetaV4 = row.grade_meta_v4 || {
      label: todayTelemetry.gradeV4,
      color: "#333333",
      desc: "",
    };
    localStorage.setItem(
      "axis_today_gym",
      todayTelemetry.gymLogged ? "true" : "false",
    );
    localStorage.setItem("axis_today_gym_split", todayTelemetry.gymSplit);
    localStorage.setItem("axis_today_design", todayTelemetry.designHours);
    localStorage.setItem("axis_today_sleep", todayTelemetry.sleepHours);
    localStorage.setItem("axis_today_water", todayTelemetry.waterLiters);
    localStorage.setItem(
      "axis_today_outside",
      todayTelemetry.wentOutside ? "true" : "false",
    );
    localStorage.setItem(
      "axis_today_tutorial",
      todayTelemetry.watchedTutorial ? "true" : "false",
    );
    if (!(silent && coreEditingActive())) renderCoreHome();
    if (window.axisRituals && typeof window.axisRituals.syncCoreRituals === "function") {
      window.axisRituals.syncCoreRituals();
    }
    return true;
}

function applyLocalDailyAction(action, payload = {}) {
  switch (action) {
    case "gym-quick":
      todayTelemetry.gymLogged = true;
      todayTelemetry.gymSplit = payload.split || "Quick Mark";
      break;
    case "design-add":
      todayTelemetry.designHours =
        Number(todayTelemetry.designHours || 0) + Number(payload.amount || 1);
      break;
    case "water-add":
      todayTelemetry.waterLiters = Number(
        (
          Number(todayTelemetry.waterLiters || 0) +
          Number(payload.amount || 0.6)
        ).toFixed(1),
      );
      break;
    case "outside-toggle":
      todayTelemetry.wentOutside = !todayTelemetry.wentOutside;
      break;
    case "tutorial-toggle":
      todayTelemetry.watchedTutorial = !todayTelemetry.watchedTutorial;
      break;
    case "reset-core":
      todayTelemetry.gymLogged = false;
      todayTelemetry.gymSplit = "None";
      todayTelemetry.designHours = 0;
      todayTelemetry.sleepHours = 0;
      todayTelemetry.waterLiters = 0;
      todayTelemetry.wentOutside = false;
      todayTelemetry.watchedTutorial = false;
      break;
  }
}

async function applyDailyQuickAction(action, payload = {}) {
  if (!shouldUseDailyServer()) {
    console.warn("Daily actions need server connection online.");
    return;
  }
  window.axisPendingDailyMutation = true;
  applyLocalDailyAction(action, payload);
  renderCoreHome();
  if (typeof renderNutritionView === "function") renderNutritionView();
  try {
    const resp = await fetch("/api/daily", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...payload }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    await loadDailyFromServer({ silent: false });
    if (typeof renderNutritionView === "function") renderNutritionView();
    if (typeof renderFitnessView === "function") renderFitnessView();
  } catch (e) {
    await loadDailyFromServer({ silent: false });
    console.warn(`Daily action failed: ${e.message}`);
  } finally {
    window.axisPendingDailyMutation = false;
  }
}

async function loadClipboardFromServer({ silent = false } = {}) {
  if (!shouldUseClipboardServer()) return false;
  try {
    const resp = await fetch("/api/clipboard", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    await applyClipboardServerRows(data.rows || [], { silent });
    return true;
  } catch (e) {
    clipboardState.syncMode = "local";
    clipboardState.lastError = e.message || "FAILED TO LOAD CLIPBOARD";
    return false;
  }
}

// Applies clipboard rows from any transport (direct fetch or delta payload).
async function applyClipboardServerRows(rows = [], { silent = false } = {}) {
  clipboardState.items = (rows || []).map((row, idx) => ({
    ...row,
    __idx: idx,
  }));
  localStorage.setItem(
    "axis_clipboard_items",
    JSON.stringify(clipboardState.items),
  );
  clipboardState.syncMode = "server";
  clipboardState.lastError = "";
  if (!(silent && coreEditingActive())) renderCoreHome();
  if (clipboardState.modalOpen) rerenderClipboardModalBody();
  return true;
}

// The clipboard modal is portaled outside #module-core, so page re-renders
// never touch it. The list area re-renders on its own; the textarea stays
// untouched so typing is never interrupted.
function rerenderClipboardModalBody() {
  const body = document.querySelector(
    "#axis-clipboard-modal .axis-modal-body",
  );
  if (body) body.innerHTML = renderClipboardHistoryHTML();
}

function openClipboardModal() {
  if (coreDataState.taskModalOpen) {
    coreDataState.taskModalOpen = false;
  }
  clipboardState.modalOpen = true;
  if (window.axisModals) {
    window.axisModals.open({
      modalId: 'clipboard',
      triggerEl: document.getElementById('axis-open-clipboard-modal'),
      html: renderClipboardModalHTML(),
      focusSelector: '#axis-clipboard-input'
    });
  } else {
    // Fallback if modals.js failed to load.
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    renderCoreHome();
  }
}

function closeClipboardModal() {
  clipboardState.modalOpen = false;
  clipboardState.isEditing = false;
  if (window.axisModals) {
    window.axisModals.close({ restoreFocus: true });
  } else {
    document.documentElement.style.overflow = coreDataState.taskModalOpen
      ? "hidden"
      : "";
    document.body.style.overflow = coreDataState.taskModalOpen ? "hidden" : "";
    renderCoreHome();
  }
}

function handleClipboardBackdrop(e) {
  if (e?.target?.id === "axis-clipboard-modal") closeClipboardModal();
}

// Escape is now handled inside modals.js to avoid duplicate listeners.

async function handleClipboardSave(e) {
  e.preventDefault();
  const input = document.getElementById("axis-clipboard-input");
  const content = String(input?.value || "").trim();
  if (!content) return;

  const saved = await saveClipboardItem(content, "axis_web");
  if (!saved) {
    console.warn(
      `Clipboard save failed: ${clipboardState.lastError || "Unknown error"}`,
    );
    return;
  }
  clipboardState.draft = "";
  if (input) input.value = "";
  rerenderClipboardModalBody();
  if (typeof refreshCoreView === "function") refreshCoreView();
}

async function saveClipboardItem(content, source = "axis_web") {
  if (shouldUseClipboardServer()) {
    try {
      const resp = await fetch("/api/clipboard", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, source }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok)
        throw new Error(data.error || `HTTP ${resp.status}`);
      await loadClipboardFromServer({ silent: false });
      return true;
    } catch (e) {
      clipboardState.syncMode = "local";
      clipboardState.lastError = e.message || "FAILED TO SAVE CLIPBOARD";
    }
  }

  const item = {
    id: "local-" + Date.now(),
    content,
    source,
    created_at: new Date().toISOString(),
  };
  clipboardState.items.unshift(item);
  clipboardState.items = clipboardState.items
    .slice(0, 20)
    .map((row, idx) => ({ ...row, __idx: idx }));
  localStorage.setItem(
    "axis_clipboard_items",
    JSON.stringify(clipboardState.items),
  );
  renderCoreHome();
  return true;
}

async function manualClipboardSync() {
  const ok = await loadClipboardFromServer({ silent: false });
  if (!ok)
    console.warn(
      `Clipboard sync failed: ${clipboardState.lastError || "Unknown error"}`,
    );
}

async function deleteClipboardItem(id) {
  try {
    const resp = await fetch("/api/clipboard", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", id }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    clipboardState.items = clipboardState.items
      .filter((item) => item.id !== id)
      .map((row, idx) => ({ ...row, __idx: idx }));
    renderCoreHome();
    rerenderClipboardModalBody();
  } catch (e) {
    console.warn(`Clipboard delete failed: ${e.message}`);
  }
}

async function resetClipboardItems() {
  if (!confirm("Clear clipboard memory?")) return;

  if (shouldUseClipboardServer()) {
    try {
      const resp = await fetch("/api/clipboard", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok)
        throw new Error(data.error || `HTTP ${resp.status}`);
    } catch (e) {
      console.warn(`Clipboard clear failed: ${e.message}`);
      return;
    }
  }

  clipboardState.items = [];
  localStorage.setItem("axis_clipboard_items", JSON.stringify([]));
  renderCoreHome();
  rerenderClipboardModalBody();
}

async function loadCoreDataFromServer({ silent = false } = {}) {
  if (
    !window.axisAuthState?.authenticated ||
    typeof supabaseClient === "undefined" ||
    supabaseClient.mode !== "online"
  )
    return false;
  try {
    const shouldIncludeReview =
      !silent ||
      document.getElementById("module-core")?.classList.contains("active") ||
      !coreDataState.review;
    const resp = await fetch(
      `/api/coredata${shouldIncludeReview ? "?review=1" : ""}`,
      { method: "GET", credentials: "same-origin", cache: "no-store" },
    );
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    await applyCoreServerData(data, { silent });
    return true;
  } catch (e) {
    coreDataState.syncMode = "local";
    coreDataState.lastError = e.message || "FAILED TO LOAD CORE DATA";
    return false;
  }
}

// Applies a core payload from any transport (direct fetch or delta payload).
async function applyCoreServerData(data = {}, { silent = false } = {}) {
    coreDataState.balance = data.balance || coreDataState.balance;
    coreDataState.todos = data.todos || [];
    coreDataState.markers = data.markers || [];
    coreDataState.momentum = data.momentum || coreDataState.momentum;
    coreDataState.review = data.review || coreDataState.review;
    if (data.rank) {
      rankState.rank = data.rank || null;
      rankState.ladder = data.ladder || [];
      rankState.milestones = data.milestones || [];
      updateHudRankChip();
    }
    coreDataState.syncMode = "server";
    coreDataState.lastError = "";
    localStorage.setItem(
      "axis_core_balance",
      JSON.stringify(coreDataState.balance),
    );
    localStorage.setItem(
      "axis_core_todos",
      JSON.stringify(coreDataState.todos),
    );
    localStorage.setItem(
      "axis_core_markers",
      JSON.stringify(coreDataState.markers || []),
    );
    if (!(silent && coreEditingActive())) renderCoreHome();
    if (window.axisRituals && typeof window.axisRituals.syncCoreRituals === "function") {
      window.axisRituals.syncCoreRituals();
    }
    return true;
}

async function handleBalanceSave(e) {
  e.preventDefault();
  const label =
    String(coreDataState.balance.label || "Main Balance").trim() ||
    "Main Balance";
  const amount = Number(
    coreDataState.draftBalanceAmount || coreDataState.balance.amount || 0,
  );
  if (
    !window.axisAuthState?.authenticated ||
    typeof supabaseClient === "undefined" ||
    supabaseClient.mode !== "online"
  ) {
    console.warn("Core balance needs server connection online.");
    return;
  }

  const previous = { ...coreDataState.balance };
  coreDataState.balance = { ...coreDataState.balance, label, amount };
  coreDataState.draftBalanceAmount = "";
  persistCoreDataSnapshot();
  setCoreSyncVisual("busy");
  renderCoreHome();

  try {
    const resp = await fetch("/api/coredata", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "balance",
        id: coreDataState.balance.id,
        label,
        amount,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    coreDataState.balance = data.row || coreDataState.balance;
    coreDataState.isEditing = false;
    persistCoreDataSnapshot();
    setCoreSyncVisual("quiet");
    renderCoreHome();
  } catch (e) {
    coreDataState.balance = previous;
    persistCoreDataSnapshot();
    setCoreSyncVisual("warn", "Balance sync failed");
    renderCoreHome();
    console.warn(`Balance save failed: ${e.message}`);
  }
}

async function handleTodoAdd(e) {
  e.preventDefault();
  const title = String(coreDataState.draftTodo || "").trim();
  if (!title) return;
  if (
    !window.axisAuthState?.authenticated ||
    typeof supabaseClient === "undefined" ||
    supabaseClient.mode !== "online"
  ) {
    console.warn("Task save needs server connection online.");
    return;
  }

  const preview = getTaskDraftPreview();
  const editId = coreDataState.editingTodoId || null;

  if (editId) {
    const previousTodos = coreDataState.todos.map((t) => ({ ...t }));
    const updatedFields = {
      title,
      is_daily: !!coreDataState.draftTodoIsDaily,
      task_kind: coreDataState.draftTaskKind,
      impact: Number(coreDataState.draftTaskImpact || 1),
      resistance: Number(coreDataState.draftTaskResistance || 1),
      depth: Number(coreDataState.draftTaskDepth || 0),
      points_auto: preview.auto,
      points: preview.effective,
      must_win: preview.mustWin,
      tag: coreDataState.draftTaskTag || null,
      done_definition: String(coreDataState.draftTaskDoneDefinition || "").trim(),
      pending: true,
    };

    coreDataState.todos = coreDataState.todos.map((t) =>
      t.id === editId ? { ...t, ...updatedFields } : t,
    );
    coreDataState.editingTodoId = null;
    coreDataState.taskModalOpen = false;
    coreDataState.isEditing = false;
    window.axisPendingCoreMutation = true;
    persistCoreDataSnapshot();
    setCoreSyncVisual("busy");
    if (window.axisModals) window.axisModals.close({ restoreFocus: true });
    renderTasksSectionOnly();

    try {
      const resp = await fetch("/api/coredata", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "todo-update",
          id: editId,
          title: updatedFields.title,
          isDaily: updatedFields.is_daily,
          points: updatedFields.points,
          taskKind: updatedFields.task_kind,
          impact: updatedFields.impact,
          resistance: updatedFields.resistance,
          depth: updatedFields.depth,
          doneDefinition: updatedFields.done_definition,
          tag: updatedFields.tag,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok)
        throw new Error(data.error || `HTTP ${resp.status}`);
      coreDataState.todos = coreDataState.todos.map((t) =>
        t.id === editId ? { ...t, ...(data.row || {}), pending: false } : t,
      );
      persistCoreDataSnapshot();
      if (data.daily && typeof applyDailyServerRow === "function") {
        applyDailyServerRow(data.daily, { silent: true });
      } else {
        await loadDailyFromServer({ silent: true });
      }
      setCoreSyncVisual("quiet");
      renderTasksSectionOnly();
    } catch (err) {
      coreDataState.todos = previousTodos;
      persistCoreDataSnapshot();
      setCoreSyncVisual("warn", "Task update failed");
      renderTasksSectionOnly();
      console.warn(`Todo update failed: ${err.message}`);
    } finally {
      window.axisPendingCoreMutation = false;
    }
    return;
  }

  const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const optimisticRow = {
    id: tempId,
    title,
    is_done: false,
    is_daily: !!coreDataState.draftTodoIsDaily,
    task_kind: coreDataState.draftTaskKind,
    impact: Number(coreDataState.draftTaskImpact || 1),
    resistance: Number(coreDataState.draftTaskResistance || 1),
    depth: Number(coreDataState.draftTaskDepth || 0),
    points_auto: preview.auto,
    points: preview.effective,
    must_win: preview.mustWin,
    tag: coreDataState.draftTaskTag || null,
    done_definition: String(coreDataState.draftTaskDoneDefinition || "").trim(),
    status: "committed",
    last_reset_key: currentAxisDayKeyClient(),
    completed_day_key: null,
    pending: true,
  };

  coreDataState.todos.unshift(optimisticRow);
  coreDataState.draftTodo = "";
  coreDataState.draftTodoIsDaily = false;
  coreDataState.draftTodoPoints = 1;
  coreDataState.draftTaskKind = "task";
  coreDataState.draftTaskImpact = 1;
  coreDataState.draftTaskResistance = 1;
  coreDataState.draftTaskDepth = 0;
  coreDataState.draftTaskTag = "";
  coreDataState.draftTaskDoneDefinition = "";
  coreDataState.isEditing = false;
  window.axisPendingCoreMutation = true;
  persistCoreDataSnapshot();
  setCoreSyncVisual("busy");
  renderTasksSectionOnly();

  try {
    const resp = await fetch("/api/coredata", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "todo-add",
        title,
        isDaily: optimisticRow.is_daily,
        points: optimisticRow.points,
        taskKind: optimisticRow.task_kind,
        mode: optimisticRow.mode,
        impact: optimisticRow.impact,
        resistance: optimisticRow.resistance,
        depth: optimisticRow.depth,
        doneDefinition: optimisticRow.done_definition,
        tag: optimisticRow.tag
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    coreDataState.todos = coreDataState.todos.map((todo) =>
      todo.id === tempId ? data.row : todo,
    );
    coreDataState.taskModalOpen = false;
    persistCoreDataSnapshot();
    if (data.daily && typeof applyDailyServerRow === "function") {
      applyDailyServerRow(data.daily, { silent: true });
    } else {
      await loadDailyFromServer({ silent: true });
    }
    setCoreSyncVisual("quiet");
    if (window.axisModals) window.axisModals.close({ restoreFocus: true });
    renderTasksSectionOnly();
  } catch (e) {
    coreDataState.todos = coreDataState.todos.filter(
      (todo) => todo.id !== tempId,
    );
    coreDataState.draftTodo = title;
    persistCoreDataSnapshot();
    setCoreSyncVisual("warn", "Task sync failed");
    renderTasksSectionOnly();
    console.warn(`Todo add failed: ${e.message}`);
  } finally {
    window.axisPendingCoreMutation = false;
  }
}

function updateQuickTodoDraft(value) {
  coreDataState.isEditing = true;
  coreDataState.draftQuickTodo = String(value || "");
}

function updateQuickTodoDaily(value) {
  coreDataState.isEditing = true;
  coreDataState.draftQuickTodoDaily = !!value;
  renderCoreHome();
}

/* Quick capture: one line → a plain work task at the minimum auto tier.
   The full modal stays for scored commits. Mirrors handleTodoAdd's flow. */
async function handleQuickTodoAdd(e) {
  e.preventDefault();
  const title = String(coreDataState.draftQuickTodo || "").trim();
  if (!title) return;
  if (
    !window.axisAuthState?.authenticated ||
    typeof supabaseClient === "undefined" ||
    supabaseClient.mode !== "online"
  ) {
    console.warn("Quick capture needs server connection online.");
    return;
  }

  const kind = "task";
  const mode = "desk";
  const auto = calculateTaskPointsAutoClient(kind, 1, 1, 0);
  const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const optimisticRow = {
    id: tempId,
    title,
    is_done: false,
    is_daily: !!coreDataState.draftQuickTodoDaily,
    task_kind: kind,
    mode,
    impact: 1,
    resistance: 1,
    depth: 0,
    points_auto: auto,
    points: auto,
    must_win: false,
    done_definition: "",
    status: "committed",
    last_reset_key: currentAxisDayKeyClient(),
    completed_day_key: null,
    pending: true,
  };

  coreDataState.todos.unshift(optimisticRow);
  coreDataState.draftQuickTodo = "";
  coreDataState.draftQuickTodoDaily = false;
  coreDataState.isEditing = false;
  window.axisPendingCoreMutation = true;
  persistCoreDataSnapshot();
  setCoreSyncVisual("busy");
  renderTasksSectionOnly();

  try {
    const resp = await fetch("/api/coredata", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "todo-add",
        title,
        isDaily: optimisticRow.is_daily,
        points: optimisticRow.points,
        taskKind: kind,
        mode,
        impact: 1,
        resistance: 1,
        depth: 0,
        doneDefinition: ""
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    coreDataState.todos = coreDataState.todos.map((todo) =>
      todo.id === tempId ? data.row : todo,
    );
    persistCoreDataSnapshot();
    if (data.daily && typeof applyDailyServerRow === "function") {
      applyDailyServerRow(data.daily, { silent: true });
    } else {
      await loadDailyFromServer({ silent: true });
    }
    setCoreSyncVisual("quiet");
    renderCoreHome();
  } catch (err) {
    coreDataState.todos = coreDataState.todos.filter(
      (todo) => todo.id !== tempId,
    );
    coreDataState.draftQuickTodo = title;
    coreDataState.draftQuickTodoDaily = optimisticRow.is_daily;
    persistCoreDataSnapshot();
    setCoreSyncVisual("warn", "Task sync failed");
    renderCoreHome();
    console.warn(`Quick capture failed: ${err.message}`);
  } finally {
    window.axisPendingCoreMutation = false;
  }
}

async function toggleTodoItem(id, isDone) {
  if (
    !window.axisAuthState?.authenticated ||
    typeof supabaseClient === "undefined" ||
    supabaseClient.mode !== "online"
  ) {
    console.warn("Task toggle needs server connection online.");
    return;
  }

  const previousTodos = coreDataState.todos.map((todo) => ({ ...todo }));
  coreDataState.todos = coreDataState.todos.map((todo) =>
    todo.id === id
      ? {
          ...todo,
          is_done: !!isDone,
          completed_day_key: isDone ? currentAxisDayKeyClient() : null,
          last_reset_key: currentAxisDayKeyClient(),
          pending: true,
        }
      : todo,
  );
  window.axisPendingCoreMutation = true;
  persistCoreDataSnapshot();
  setCoreSyncVisual("busy");
  renderTasksSectionOnly();

  try {
    const resp = await fetch("/api/coredata", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "todo-toggle", id, isDone }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    coreDataState.todos = coreDataState.todos.map((todo) =>
      todo.id === id
        ? { ...todo, ...(data.row || {}), is_done: !!isDone, pending: false }
        : todo,
    );
    persistCoreDataSnapshot();
    if (data.daily && typeof applyDailyServerRow === "function") {
      applyDailyServerRow(data.daily, { silent: true });
    } else {
      await loadDailyFromServer({ silent: true });
    }
    setCoreSyncVisual("quiet");
    renderCoreHome();
  } catch (e) {
    coreDataState.todos = previousTodos;
    persistCoreDataSnapshot();
    setCoreSyncVisual("warn", "Task sync failed");
    renderCoreHome();
    console.warn(`Todo update failed: ${e.message}`);
  } finally {
    window.axisPendingCoreMutation = false;
  }
}

async function deleteTodoItem(id) {
  if (
    !window.axisAuthState?.authenticated ||
    typeof supabaseClient === "undefined" ||
    supabaseClient.mode !== "online"
  ) {
    console.warn("Task delete needs server connection online.");
    return;
  }

  const previousTodos = coreDataState.todos.map((todo) => ({ ...todo }));
  coreDataState.todos = coreDataState.todos.filter((todo) => todo.id !== id);
  window.axisPendingCoreMutation = true;
  persistCoreDataSnapshot();
  setCoreSyncVisual("busy");
  renderTasksSectionOnly();

  try {
    const resp = await fetch("/api/coredata", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "todo-delete", id }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    persistCoreDataSnapshot();
    if (data.daily && typeof applyDailyServerRow === "function") {
      applyDailyServerRow(data.daily, { silent: true });
    } else {
      await loadDailyFromServer({ silent: true });
    }
    setCoreSyncVisual("quiet");
    renderCoreHome();
  } catch (e) {
    coreDataState.todos = previousTodos;
    persistCoreDataSnapshot();
    setCoreSyncVisual("warn", "Task delete failed");
    renderCoreHome();
    console.warn(`Todo delete failed: ${e.message}`);
  } finally {
    window.axisPendingCoreMutation = false;
  }
}

async function clearDoneTodos() {
  if (
    !window.axisAuthState?.authenticated ||
    typeof supabaseClient === "undefined" ||
    supabaseClient.mode !== "online"
  ) {
    console.warn("Task clear needs server connection online.");
    return;
  }

  const previousTodos = coreDataState.todos.map((todo) => ({ ...todo }));
  coreDataState.todos = coreDataState.todos.filter((todo) => !todo.is_done);
  window.axisPendingCoreMutation = true;
  persistCoreDataSnapshot();
  setCoreSyncVisual("busy");
  renderTasksSectionOnly();

  try {
    const resp = await fetch("/api/coredata", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "todo-clear-done" }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    persistCoreDataSnapshot();
    if (data.daily && typeof applyDailyServerRow === "function") {
      applyDailyServerRow(data.daily, { silent: true });
    } else {
      await loadDailyFromServer({ silent: true });
    }
    setCoreSyncVisual("quiet");
    renderCoreHome();
  } catch (e) {
    coreDataState.todos = previousTodos;
    persistCoreDataSnapshot();
    setCoreSyncVisual("warn", "Task clear failed");
    renderCoreHome();
    console.warn(`Todo clear failed: ${e.message}`);
  } finally {
    window.axisPendingCoreMutation = false;
  }
}

async function handleMarkerSave(e) {
  e.preventDefault();
  const title = String(coreDataState.draftMarkerTitle || "").trim();
  const targetDate = String(coreDataState.draftMarkerDate || "").trim();
  if (!title || !targetDate) return;
  try {
    const resp = await fetch("/api/coredata", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "marker-save",
        title,
        targetDate,
        markerType: coreDataState.draftMarkerType,
        note: coreDataState.draftMarkerNote,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    coreDataState.markers.push(data.row);
    coreDataState.markers.sort((a, b) =>
      String(a.target_date).localeCompare(String(b.target_date)),
    );
    coreDataState.draftMarkerTitle = "";
    coreDataState.draftMarkerDate = "";
    coreDataState.draftMarkerType = "deadline";
    coreDataState.draftMarkerNote = "";
    persistCoreDataSnapshot();
    await loadCoreDataFromServer({ silent: false });
    renderCoreHome();
  } catch (e) {
    console.warn(`Marker save failed: ${e.message}`);
  }
}

async function toggleMarkerItem(id, isDone) {
  try {
    const resp = await fetch("/api/coredata", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "marker-toggle", id, isDone }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    coreDataState.markers = coreDataState.markers.map((marker) =>
      marker.id === id
        ? { ...marker, ...(data.row || {}), is_done: !!isDone }
        : marker,
    );
    persistCoreDataSnapshot();
    await loadCoreDataFromServer({ silent: false });
    renderCoreHome();
  } catch (e) {
    console.warn(`Marker toggle failed: ${e.message}`);
  }
}

async function deleteMarkerItem(id) {
  try {
    const resp = await fetch("/api/coredata", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "marker-delete", id }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    coreDataState.markers = coreDataState.markers.filter(
      (marker) => marker.id !== id,
    );
    persistCoreDataSnapshot();
    await loadCoreDataFromServer({ silent: false });
    renderCoreHome();
  } catch (e) {
    console.warn(`Marker delete failed: ${e.message}`);
  }
}

function updateMarkerDraft(field, value) {
  coreDataState.isEditing = true;
  if (field === "title") coreDataState.draftMarkerTitle = String(value || "");
  if (field === "date") coreDataState.draftMarkerDate = String(value || "");
  if (field === "type")
    coreDataState.draftMarkerType = String(value || "deadline");
  if (field === "note") coreDataState.draftMarkerNote = String(value || "");
}

function renderTasksSectionOnly() {
  const railEl = document.getElementById("axis-task-rail-body");
  const workEl = document.getElementById("axis-work-list");
  if (!railEl || !workEl) {
    renderCoreHome();
    if (window.axisRituals && typeof window.axisRituals.syncCoreRituals === "function") {
      window.axisRituals.syncCoreRituals();
    }
    return;
  }
  const rituals = (coreDataState.todos || []).filter(
    (todo) => todo.task_kind === "ritual",
  );
  const workTasks = (coreDataState.todos || []).filter(
    (todo) => todo.task_kind !== "ritual",
  );
  const filteredTasks = workTasks.filter((t) => {
    const tag = String(t.tag || "");
    if (coreDataState.taskFilterTag === null) return true;
    if (coreDataState.taskFilterTag === "") return tag === "";
    return tag === coreDataState.taskFilterTag;
  });

  railEl.innerHTML = renderTaskRailHTML();
  const stripEl = document.getElementById("axis-core-rituals-strip");
  if (stripEl) stripEl.innerHTML = renderCoreRitualsStripHTML(rituals);
  workEl.innerHTML = renderTodoListHTML(filteredTasks);

  const headingEl = document.getElementById("axis-tasks-heading");
  if (headingEl) {
    headingEl.textContent =
      coreDataState.taskFilterTag === null
        ? "All"
        : coreDataState.taskFilterTag === ""
          ? "Inbox"
          : coreDataState.taskFilterTag.toUpperCase();
  }
  const workCountEl = document.getElementById("axis-work-count");
  if (workCountEl) {
    workCountEl.textContent = `${filteredTasks.length} open`;
  }
  if (window.axisRituals && typeof window.axisRituals.syncCoreRituals === "function") {
    window.axisRituals.syncCoreRituals();
  }
  const nextUpEl = document.getElementById("axis-next-up-wrap");
  if (nextUpEl) {
    nextUpEl.innerHTML = renderNextUpQueueHTML();
  }
}

function setTaskFilter(tag) {
  if (tag === 'null') tag = null;
  coreDataState.taskFilterTag = tag;
  localStorage.setItem('axis_task_filter', JSON.stringify(tag));
  renderTasksSectionOnly();
}

function openTaskModal() {
  if (clipboardState.modalOpen) {
    clipboardState.modalOpen = false;
    clipboardState.isEditing = false;
  }
  coreDataState.editingTodoId = null;
  coreDataState.taskModalOpen = true;
  coreDataState.isEditing = true;
  if (window.axisModals) {
    window.axisModals.open({
      modalId: 'task',
      triggerEl: document.getElementById('axis-open-task-modal'),
      html: renderTaskCaptureModalHTML(),
      focusSelector: '#axis-todo-input'
    });
  } else {
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    renderCoreHome();
  }
}

function openEditTaskModal(id) {
  const todo = (coreDataState.todos || []).find((t) => String(t.id) === String(id));
  if (!todo) return;
  if (clipboardState.modalOpen) {
    clipboardState.modalOpen = false;
    clipboardState.isEditing = false;
  }
  coreDataState.editingTodoId = todo.id;
  coreDataState.draftTodo = todo.title || "";
  coreDataState.draftTodoIsDaily = !!todo.is_daily;
  coreDataState.draftTaskKind = todo.task_kind === "ritual" ? "ritual" : "task";
  coreDataState.draftTaskImpact = Number(todo.impact || 1);
  coreDataState.draftTaskResistance = Number(todo.resistance || 1);
  coreDataState.draftTaskDepth = Number(todo.depth || 0);
  coreDataState.draftTaskTag = todo.tag || "";
  coreDataState.draftTaskDoneDefinition = todo.done_definition || "";
  coreDataState.taskModalOpen = true;
  coreDataState.isEditing = true;
  if (window.axisModals) {
    window.axisModals.open({
      modalId: 'task',
      triggerEl: document.activeElement,
      html: renderTaskCaptureModalHTML(),
      focusSelector: '#axis-todo-input'
    });
  } else {
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    renderCoreHome();
  }
}

function closeTaskModal() {
  coreDataState.editingTodoId = null;
  coreDataState.taskModalOpen = false;
  coreDataState.isEditing = false;
  if (window.axisModals) {
    window.axisModals.close({ restoreFocus: true });
  } else {
    document.documentElement.style.overflow = clipboardState.modalOpen
      ? "hidden"
      : "";
    document.body.style.overflow = clipboardState.modalOpen ? "hidden" : "";
    renderCoreHome();
  }
}

function handleTaskModalBackdrop(e) {
  if (e?.target?.id === "axis-task-modal") closeTaskModal();
}

async function copyLatestClipboardItem() {
  if (!clipboardState.items.length) return;
  await copyTextToClipboard(clipboardState.items[0].content);
}

async function copyClipboardByIndex(index) {
  const item = clipboardState.items[index];
  if (!item) return;
  await copyTextToClipboard(item.content);
}

async function copyTextToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    document.body.removeChild(area);
  }
}

function formatClipboardTime(value) {
  const d = new Date(value);
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const h = String(d.getHours()).padStart(2, "0");
  const m = String(d.getMinutes()).padStart(2, "0");
  return `${day}/${month} ${h}:${m}`;
}

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function setClipboardEditing(flag) {
  clipboardState.isEditing = !!flag;
}

function updateClipboardDraft(value) {
  clipboardState.draft = String(value || "");
  clipboardState.isEditing = true;
}

function setCoreDataEditing(flag) {
  coreDataState.isEditing = !!flag;
}

function updateBalanceDraft(type, value) {
  coreDataState.isEditing = true;
  if (type === "label") coreDataState.draftBalanceLabel = String(value || "");
  if (type === "amount") coreDataState.draftBalanceAmount = String(value || "");
}

function updateTodoDraft(value) {
  coreDataState.isEditing = true;
  coreDataState.draftTodo = String(value || "");
}

function updateTodoDaily(value) {
  coreDataState.isEditing = true;
  coreDataState.draftTodoIsDaily = !!value;
  renderCoreHome();
}

function updateTodoPoints(value) {
  coreDataState.isEditing = true;
  coreDataState.draftTodoPoints = Math.max(0, parseInt(value || 0, 10) || 0);
}

function updateTaskDraftMeta(field, value) {
  coreDataState.isEditing = true;
  if (field === "kind") coreDataState.draftTaskKind = String(value || "task");
  if (field === "impact")
    coreDataState.draftTaskImpact = parseInt(value || 1, 10) || 1;
  if (field === "resistance")
    coreDataState.draftTaskResistance = parseInt(value || 1, 10) || 1;
  if (field === "depth")
    coreDataState.draftTaskDepth = parseInt(value || 0, 10) || 0;
  if (field === "tag")
    coreDataState.draftTaskTag = AXIS_TASK_TAGS.includes(String(value || "").toLowerCase()) ? String(value).toLowerCase() : "";
  if (field === "doneDefinition")
    coreDataState.draftTaskDoneDefinition = String(value || "");
  if (field === "incomingCritical")
    coreDataState.draftIncomingCritical = !!value;
  if (field !== "doneDefinition") renderCoreHome();
}

function updateDestinyDraft(field, value) {
  coreDataState.isEditing = true;
  if (field === "tier")
    coreDataState.draftDestinyTier = parseInt(value || 0, 10) || 0;
  if (field === "title") coreDataState.draftDestinyTitle = String(value || "");
  if (field === "proof")
    coreDataState.draftDestinyProofUrl = String(value || "");
  if (field === "bonus") coreDataState.draftDestinyBonus = String(value || "");
}

async function handleDestinySave(e) {
  e.preventDefault();
  try {
    const resp = await fetch("/api/daily", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "destiny-set",
        tier: coreDataState.draftDestinyTier,
        title: coreDataState.draftDestinyTitle,
        proofUrl: coreDataState.draftDestinyProofUrl,
        bonusPoints: coreDataState.draftDestinyBonus,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    await loadDailyFromServer({ silent: false });
  } catch (e) {
    console.warn(`Destiny save failed: ${e.message}`);
  }
}

async function clearDestinyEvent() {
  try {
    const resp = await fetch("/api/daily", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "destiny-clear" }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok)
      throw new Error(data.error || `HTTP ${resp.status}`);
    coreDataState.draftDestinyTier = 0;
    coreDataState.draftDestinyTitle = "";
    coreDataState.draftDestinyProofUrl = "";
    coreDataState.draftDestinyBonus = "";
    await loadDailyFromServer({ silent: false });
  } catch (e) {
    console.warn(`Destiny clear failed: ${e.message}`);
  }
}

function computeAndDisplayScore() {
  renderCoreHome();
}

function coreEditingActive() {
  const coreEl = document.getElementById("module-core");
  const activeCore = coreEl?.classList.contains("active");
  if (!activeCore) return false;
  if (clipboardState.modalOpen || coreDataState.taskModalOpen) return true;
  if (clipboardState.isEditing || coreDataState.isEditing) return true;
  if (revBannerState.editingText || revBannerState.isDrawing) return true;
  const el = document.activeElement;
  if (!el) return false;
  return (
    coreEl?.contains(el) && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)
  );
}

function refreshCoreView() {
  if (coreEditingActive()) return;
  renderCoreHome();
}

function injectQuickTelemetry(type) {
  todayTelemetry.lastLoggedTimestamp = Date.now();
  localStorage.setItem(
    "axis_last_logged_time",
    todayTelemetry.lastLoggedTimestamp,
  );

  if (type === "gym") {
    todayTelemetry.gymLogged = true;
    todayTelemetry.gymSplit = "Chest + Back";
    localStorage.setItem("axis_today_gym", "true");
    localStorage.setItem("axis_today_gym_split", "Chest + Back");
  } else if (type === "design") {
    todayTelemetry.designHours = Math.min(10, todayTelemetry.designHours + 2);
    localStorage.setItem("axis_today_design", todayTelemetry.designHours);
  } else if (type === "water") {
    todayTelemetry.waterLiters = parseFloat(
      (todayTelemetry.waterLiters + 0.6).toFixed(1),
    );
    localStorage.setItem("axis_today_water", todayTelemetry.waterLiters);
    if (typeof refreshFitnessWater === "function") refreshFitnessWater();
    if (typeof renderNutritionView === "function") renderNutritionView();
  } else if (type === "outside") {
    todayTelemetry.wentOutside = true;
    localStorage.setItem("axis_today_outside", "true");
  } else if (type === "reset") {
    todayTelemetry.gymLogged = false;
    todayTelemetry.gymSplit = "None";
    todayTelemetry.designHours = 0;
    todayTelemetry.waterLiters = 0;
    todayTelemetry.sleepHours = 0;
    todayTelemetry.wentOutside = false;
    todayTelemetry.watchedTutorial = false;
    todayTelemetry.lastLoggedTimestamp = 0;
    localStorage.clear();
  }

  renderCoreHome();
}

function openHistoryModal() {
  const tags = ["Health","Design","Music","Knowledge","Writing","Social"];
  const allTodos = coreDataState.todos || [];
  let selectedTag = "";
  function buildHTML() {
    const items = selectedTag ? allTodos.filter(t => (t.tags || []).includes(selectedTag)) : allTodos;
    const rows = items.slice(0, 40).map(t => `
      <div class="list-item" style="opacity:${t.is_done ? 0.55 : 1}; align-items:flex-start; gap:10px;">
        <span style="width:8px;height:8px;border-radius:999px;background:${t.is_done ? 'var(--hud-violet)' : 'transparent'};border:1.5px solid rgba(255,255,255,0.2);flex-shrink:0;margin-top:6px;"></span>
        <div style="min-width:0; flex:1;">
          <div class="font-mono text-sm font-bold" style="color:${t.is_done ? 'var(--text-muted)' : 'var(--text-main)'}; text-decoration:${t.is_done ? 'line-through' : 'none'};">${escapeHtml(t.title || 'Untitled')}</div>
          <div class="text-xs text-muted" style="margin-top:4px;">${t.task_kind || 'task'}${t.tags ? ' • ' + t.tags.join(', ') : ''}</div>
        </div>
      </div>
    `).join('') || `<div class="axis-quiet-note">No history yet.</div>`;
    return `<div id="axis-history-panel" class="cockpit-card axis-modal-panel axis-modal-panel-history">
        <div class="axis-panel-head">
          <div class="stack stack-sm" style="gap:4px;">
            <span class="axis-section-overline">Archive</span>
            <div style="font-size:1.05rem; font-weight:650; letter-spacing:-0.01em;">Task history by tag</div>
          </div>
          <button type="button" class="tactical-btn" onclick="if(window.axisModals) window.axisModals.close(); document.getElementById('axis-history-modal')?.remove();">Close</button>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:10px;">
          <button onclick="window.updateHistoryTag('')" class="tactical-btn" style="padding:5px 10px; font-size:0.7rem; ${!selectedTag ? 'background:rgba(200,156,100,0.18); border-color:rgba(200,156,100,0.4);' : ''}">All</button>
          ${tags.map(t => `<button onclick="window.updateHistoryTag('${t}')" class="tactical-btn" style="padding:5px 10px; font-size:0.7rem; ${selectedTag === t ? 'background:rgba(200,156,100,0.18); border-color:rgba(200,156,100,0.4);' : ''}">${t}</button>`).join('')}
        </div>
        <div class="divider"></div>
        <div class="axis-modal-body stack stack-sm" style="gap:8px;">${rows}</div>
      </div>`;
  }
  window.updateHistoryTag = function(tag) { selectedTag = tag; const panel = document.getElementById('axis-history-panel'); if (panel) panel.outerHTML = buildHTML(); };
  if (!window.axisModals) {
    console.warn('History popup requires axisModals framework.');
    return;
  }
  window.axisModals.open({
    modalId: 'history',
    triggerEl: document.getElementById('axis-open-history-btn') || document.querySelector('.tactical-btn'),
    html: `<div id="axis-history-modal" class="axis-modal-shell" onclick="if(event.target===this) { if(window.axisModals) window.axisModals.close(); this.remove(); }">${buildHTML()}</div>`,
    focusSelector: '.tactical-btn'
  });
}
function closeHistoryModal() {
  if (window.axisModals) window.axisModals.close({ restoreFocus: true });
  const el = document.getElementById('axis-history-modal');
  if (el) el.remove();
}
