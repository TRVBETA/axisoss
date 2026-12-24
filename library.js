/* ------------------------------------------
   AXIS // library.js (v70 — Readest Pro Edition)
   - Minimalist Readest-style Cover Bookshelf Grid with crisp completion bars
   - Explicit-only Finish toggle (never auto-finishes when scrolling/flipping!)
   - Custom PDF.js HiDPI canvas + selectable Text Layer + persistent Highlights
   - Bundled JSZip + EPUB.js reader with TOC drawer, CFI resume & persistent Highlights
   - Display & Contrast Popover: Void / Obsidian / Sepia / Light + Contrast & Brightness tuning
   - Floating Selection Bar (4 Highlight Colors, + Note with Quote, Copy)
   - Live Notes & Highlights Sidebar with All/Highlights/Notes filter + deep-links + MD export
   - Interactive Readest Completion Rail with plotted highlight/note markers
   ------------------------------------------ */

let idbDatabase = null;
window.axisPendingLibraryMutation = false;

const HL_COLORS = {
  sand: { label: 'Sand', hex: '#c89c64', fill: 'rgba(200, 156, 100, 0.36)', border: '#c89c64' },
  sage: { label: 'Sage', hex: '#95b887', fill: 'rgba(149, 184, 135, 0.34)', border: '#95b887' },
  amber: { label: 'Amber', hex: '#e8b658', fill: 'rgba(232, 182, 88, 0.36)', border: '#e8b658' },
  rose: { label: 'Rose', hex: '#d87a84', fill: 'rgba(216, 122, 132, 0.34)', border: '#d87a84' }
};

const CONTRAST_PRESETS = {
  soft: { label: 'Soft', contrast: 88, brightness: 94 },
  balanced: { label: 'Balanced', contrast: 100, brightness: 100 },
  crisp: { label: 'Crisp', contrast: 124, brightness: 102 },
  boost: { label: 'Ink Boost', contrast: 148, brightness: 104 }
};

function initLibraryIndexedDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('AXIS_LIBRARY_DB', 2);
    req.onupgradeneeded = function (e) {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('books_binary')) {
        db.createObjectStore('books_binary', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('book_covers')) {
        db.createObjectStore('book_covers', { keyPath: 'id' });
      }
    };
    req.onsuccess = function (e) {
      idbDatabase = e.target.result;
      resolve(idbDatabase);
    };
    req.onerror = function (e) {
      console.error('IDB init failed', e);
      reject(e);
    };
  });
}

function saveBookBinaryToIDB(bookId, content) {
  return new Promise((resolve, reject) => {
    if (!idbDatabase) return reject(new Error('IDB not ready'));
    const tx = idbDatabase.transaction(['books_binary'], 'readwrite');
    tx.objectStore('books_binary').put({ id: bookId, content });
    tx.oncomplete = () => resolve(true);
    tx.onerror = (e) => reject(e);
  });
}

function getBookBinaryFromIDB(bookId) {
  return new Promise((resolve, reject) => {
    if (!idbDatabase) return resolve(null);
    const tx = idbDatabase.transaction(['books_binary'], 'readonly');
    const req = tx.objectStore('books_binary').get(bookId);
    req.onsuccess = () => resolve(req.result ? req.result.content : null);
    req.onerror = (e) => reject(e);
  });
}

function deleteBookBinaryFromIDB(bookId) {
  return new Promise((resolve, reject) => {
    if (!idbDatabase) return resolve(true);
    const stores = ['books_binary'];
    if (idbDatabase.objectStoreNames.contains('book_covers')) stores.push('book_covers');
    const tx = idbDatabase.transaction(stores, 'readwrite');
    tx.objectStore('books_binary').delete(bookId);
    if (stores.includes('book_covers')) tx.objectStore('book_covers').delete(bookId);
    tx.oncomplete = () => resolve(true);
    tx.onerror = (e) => reject(e);
  });
}

function saveBookCoverToIDB(bookId, dataUrl) {
  return new Promise((resolve) => {
    if (!idbDatabase || !dataUrl || !idbDatabase.objectStoreNames.contains('book_covers')) return resolve(false);
    try {
      const tx = idbDatabase.transaction(['book_covers'], 'readwrite');
      tx.objectStore('book_covers').put({ id: bookId, cover: dataUrl });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function loadAllCoversFromIDB() {
  return new Promise((resolve) => {
    if (!idbDatabase || !idbDatabase.objectStoreNames.contains('book_covers')) return resolve({});
    try {
      const tx = idbDatabase.transaction(['book_covers'], 'readonly');
      const req = tx.objectStore('book_covers').getAll();
      req.onsuccess = () => {
        const map = {};
        (req.result || []).forEach((row) => {
          if (row?.id && row?.cover) map[row.id] = row.cover;
        });
        resolve(map);
      };
      req.onerror = () => resolve({});
    } catch {
      resolve({});
    }
  });
}

function safeParseLibraryLocal(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

const LIBRARY_PREFS_KEY = 'axis_library_reader_prefs_v3';
const LIBRARY_NOTES_KEY = 'axis_library_notes_v1';
const savedReaderPrefs = safeParseLibraryLocal(LIBRARY_PREFS_KEY, {});

let tacticalLibraryState = {
  books: safeParseLibraryLocal('axis_library_meta', []),
  coverMap: {},
  notesByBook: safeParseLibraryLocal(LIBRARY_NOTES_KEY, {}),
  filter: 'active', // 'active' | 'done' | 'all'
  notesFilter: 'all', // 'all' | 'highlight' | 'note'
  uploadModalOpen: false,
  editingBookId: null,
  activeBookId: null,
  readerType: null,
  // EPUB state
  epubBookInstance: null,
  epubRendition: null,
  epubToc: [],
  epubCurrentCfi: null,
  epubCurrentChapter: '',
  // PDF.js state
  pdfDoc: null,
  pdfPageNum: 1,
  pdfNumPages: 1,
  pdfZoom: Number(savedReaderPrefs.pdfZoom) >= 0.6 && Number(savedReaderPrefs.pdfZoom) <= 2.4 ? Number(savedReaderPrefs.pdfZoom) : 1.0,
  pdfFitWidth: true,
  pdfRendering: false,
  pdfPendingPage: null,
  pdfTextRenderTask: null,
  pdfDataUri: null,
  pdfBlobUrl: '',
  // Display & Contrast prefs
  currentTheme: ['axis_dark', 'axis_oled', 'axis_sepia', 'axis_light'].includes(savedReaderPrefs.theme)
    ? savedReaderPrefs.theme
    : 'axis_dark',
  contrastLevel: Number(savedReaderPrefs.contrast) >= 75 && Number(savedReaderPrefs.contrast) <= 165
    ? Math.round(Number(savedReaderPrefs.contrast))
    : 100,
  brightnessLevel: Number(savedReaderPrefs.brightness) >= 75 && Number(savedReaderPrefs.brightness) <= 120
    ? Math.round(Number(savedReaderPrefs.brightness))
    : 100,
  epubFontSize: Number(savedReaderPrefs.fontSize) >= 80 && Number(savedReaderPrefs.fontSize) <= 180
    ? Number(savedReaderPrefs.fontSize)
    : 105,
  // Reader chrome state
  tocOpen: false,
  notesOpen: false,
  displayMenuOpen: false,
  noteDraft: '',
  pendingQuote: null, // { quote, color, page, pct, locLabel, cfi, cfiRange, rects }
  activeSelection: null, // transient selection for floating toolbar
  // Fast Reader AI (Translate + Ask)
  aiOpen: false,
  aiLoading: false,
  aiMode: 'translate', // 'translate' | 'explain' | 'keypoint' | 'ask'
  aiTargetLang: ['ar', 'arz', 'en', 'fr'].includes(savedReaderPrefs.aiTargetLang) ? savedReaderPrefs.aiTargetLang : 'ar',
  aiSpeed: savedReaderPrefs.aiSpeed === 'groq' ? 'groq' : 'auto',
  aiContext: null, // snapshot of activeSelection
  aiResult: null, // { answer, nuance, provider, model, latencyMs, cached }
  aiError: '',
  aiQuestion: '',
  // Upload draft
  activeExtractedCover: null,
  draftTitle: '',
  draftAuthor: '',
  draftTotalPages: 100,
  draftFileSizeLabel: '',
  readerStatus: 'READY',
  syncMode: 'local',
  lastError: '',
  idbReady: false,
  epubReady: false,
  pdfReady: false,
  isUploading: false,
  uploadStatus: ''
};

let libraryFullscreen = false;
let epubProgressTimer = null;
let axisEpubReadyPromise = null;
let axisPdfReadyPromise = null;
const readerAiCache = new Map();

function persistReaderPrefs() {
  try {
    localStorage.setItem(LIBRARY_PREFS_KEY, JSON.stringify({
      theme: tacticalLibraryState.currentTheme,
      contrast: tacticalLibraryState.contrastLevel,
      brightness: tacticalLibraryState.brightnessLevel,
      fontSize: tacticalLibraryState.epubFontSize,
      pdfZoom: tacticalLibraryState.pdfZoom,
      aiTargetLang: tacticalLibraryState.aiTargetLang,
      aiSpeed: tacticalLibraryState.aiSpeed
    }));
  } catch {}
}

function persistNotesLocal() {
  try {
    localStorage.setItem(LIBRARY_NOTES_KEY, JSON.stringify(tacticalLibraryState.notesByBook));
  } catch {}
}

function loadScriptOnce(src, attrName) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[${attrName}="1"]`);
    if (existing) {
      if (existing.dataset.loaded === '1') return resolve(true);
      existing.addEventListener('load', () => resolve(true), { once: true });
      existing.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    script.setAttribute(attrName, '1');
    script.onload = () => {
      script.dataset.loaded = '1';
      resolve(true);
    };
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(script);
  });
}

function injectEPUBJSDependency() {
  if (typeof window.JSZip !== 'undefined' && typeof window.ePub !== 'undefined') {
    tacticalLibraryState.epubReady = true;
    return Promise.resolve(true);
  }
  if (axisEpubReadyPromise) return axisEpubReadyPromise;
  axisEpubReadyPromise = (async () => {
    if (typeof window.JSZip === 'undefined') {
      await loadScriptOnce('vendor/jszip.min.js', 'data-axis-jszip');
    }
    if (typeof window.JSZip === 'undefined') throw new Error('JSZip missing after load');
    if (typeof window.ePub === 'undefined') {
      await loadScriptOnce('vendor/epub.min.js', 'data-axis-epub');
    }
    tacticalLibraryState.epubReady = typeof window.ePub !== 'undefined';
    if (!tacticalLibraryState.epubReady) throw new Error('EPUB engine missing after load');
    return true;
  })().catch((err) => {
    axisEpubReadyPromise = null;
    throw err;
  });
  return axisEpubReadyPromise;
}

function injectPDFJSDependency() {
  if (typeof window.pdfjsLib !== 'undefined') {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
    tacticalLibraryState.pdfReady = true;
    return Promise.resolve(true);
  }
  if (axisPdfReadyPromise) return axisPdfReadyPromise;
  axisPdfReadyPromise = (async () => {
    await loadScriptOnce('vendor/pdf.min.js', 'data-axis-pdfjs');
    if (typeof window.pdfjsLib === 'undefined') throw new Error('PDF.js missing after load');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
    tacticalLibraryState.pdfReady = true;
    return true;
  })().catch((err) => {
    axisPdfReadyPromise = null;
    throw err;
  });
  return axisPdfReadyPromise;
}

function compressCoverUrlToDataUri(blobUrl) {
  return new Promise((resolve) => {
    if (!blobUrl) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const maxW = 240;
        const maxH = 340;
        const scale = Math.min(maxW / (img.naturalWidth || maxW), maxH / (img.naturalHeight || maxH), 1);
        const w = Math.max(1, Math.round((img.naturalWidth || maxW) * scale));
        const h = Math.max(1, Math.round((img.naturalHeight || maxH) * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL('image/jpeg', 0.8));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = blobUrl;
  });
}

async function renderPdfPage1CoverDataUri(pdfDoc) {
  try {
    const page = await pdfDoc.getPage(1);
    const unscaled = page.getViewport({ scale: 1 });
    const targetW = 240;
    const scale = targetW / Math.max(1, unscaled.width);
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return c.toDataURL('image/jpeg', 0.8);
  } catch {
    return null;
  }
}

async function initLibrary() {
  try {
    await initLibraryIndexedDB();
    tacticalLibraryState.idbReady = true;
    tacticalLibraryState.coverMap = await loadAllCoversFromIDB();
    tacticalLibraryState.books = (tacticalLibraryState.books || []).map((b) => ({
      ...b,
      coverUrl: tacticalLibraryState.coverMap[b.id] || (String(b.coverUrl || '').startsWith('data:image/') ? b.coverUrl : null)
    }));
  } catch (e) {
    tacticalLibraryState.idbReady = false;
    tacticalLibraryState.lastError = 'Local binary storage unavailable.';
  }

  injectEPUBJSDependency().catch(() => {});
  injectPDFJSDependency().catch(() => {});

  renderLibraryView();
  await loadLibraryFromServer({ silent: true });

  document.addEventListener('keydown', handleLibraryKeydown);
  document.addEventListener('mousedown', handleReaderGlobalClick);
  document.addEventListener('mouseup', () => {
    if (tacticalLibraryState.activeBookId && tacticalLibraryState.readerType === 'pdf') {
      setTimeout(handlePdfTextSelectionUp, 20);
    }
  });
  window.addEventListener('resize', handleLibraryWindowResize);
}

function handleReaderGlobalClick(e) {
  if (!tacticalLibraryState.activeBookId) return;
  const pop = document.getElementById('rd-display-popover');
  const btn = document.getElementById('rd-display-toggle-btn');
  if (tacticalLibraryState.displayMenuOpen && pop && !pop.contains(e.target) && !btn?.contains(e.target)) {
    toggleDisplayPopover(false);
  }
  const selBar = document.getElementById('rd-selection-bar');
  if (selBar && !selBar.hidden && !selBar.contains(e.target)) {
    const stage = document.getElementById('rd-pdf-stage');
    if (!stage || !stage.contains(e.target)) {
      hideSelectionToolbar();
    }
  }
  const aiPop = document.getElementById('rd-ai-popover');
  if (tacticalLibraryState.aiOpen && aiPop && !aiPop.contains(e.target) && !selBar?.contains(e.target)) {
    closeReaderAiPopover();
  }
}

function handleLibraryKeydown(e) {
  if (!tacticalLibraryState.activeBookId) return;
  const tag = (e.target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    if (e.key === 'Escape' && tacticalLibraryState.aiOpen) closeReaderAiPopover();
    return;
  }
  if (e.key === 'Escape') {
    if (tacticalLibraryState.aiOpen) closeReaderAiPopover();
    else if (tacticalLibraryState.displayMenuOpen) toggleDisplayPopover(false);
    else if (tacticalLibraryState.tocOpen) toggleEpubToc(false);
    else closeTrueInlineReader();
    return;
  }
  if (e.key === 'ArrowRight' || e.key === 'PageDown') {
    e.preventDefault();
    navigateGenuineReader(1);
  } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
    e.preventDefault();
    navigateGenuineReader(-1);
  }
}

let resizeTimer = null;
function handleLibraryWindowResize() {
  if (!tacticalLibraryState.activeBookId) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (tacticalLibraryState.readerType === 'epub') resizeEpubRenditionSafely();
    if (tacticalLibraryState.readerType === 'pdf' && tacticalLibraryState.pdfDoc) {
      queuePdfRenderPage(tacticalLibraryState.pdfPageNum);
    }
  }, 140);
}

function resizeEpubRenditionSafely() {
  if (!tacticalLibraryState.epubRendition) return;
  const target = document.getElementById('genuine-epub-render-target');
  if (!target) return;
  const rect = target.getBoundingClientRect();
  if (rect.width > 40 && rect.height > 40) {
    try {
      tacticalLibraryState.epubRendition.resize(Math.floor(rect.width), Math.floor(rect.height));
    } catch {}
  }
}

// Explicit-only Finished! Scrolling or flipping to the last page NEVER moves a book to Finished automatically.
function isBookFinished(book) {
  return book?.carryForward === false;
}

function bookProgressPercent(book) {
  const total = Math.max(1, Number(book?.totalPages || 100));
  const curr = Math.max(0, Number(book?.currPage || 0));
  return Math.min(100, Math.round((curr / total) * 100));
}

function getCurrentReadingScoreV4() {
  if (typeof todayTelemetry !== 'undefined' && todayTelemetry) {
    return Number(todayTelemetry.readingScoreV4 || 0);
  }
  return 0;
}

async function setDailyReadingScore(score) {
  const clean = [0, 5, 10].includes(Number(score)) ? Number(score) : 0;
  if (typeof todayTelemetry !== 'undefined' && todayTelemetry) {
    todayTelemetry.readingScoreV4 = clean;
  }
  if (!tacticalLibraryState.activeBookId) {
    renderLibraryView();
  }
  try {
    const resp = await fetch('/api/daily', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reading-score-set', score: clean })
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.ok && data.row && typeof applyDailyServerRow === 'function') {
      applyDailyServerRow(data.row, { silent: true });
    }
  } catch {}
}

function setLibraryFilter(filter) {
  tacticalLibraryState.filter = ['active', 'done', 'all'].includes(filter) ? filter : 'active';
  renderLibraryView();
}

function toggleLibraryUploadModal(force) {
  tacticalLibraryState.uploadModalOpen = typeof force === 'boolean' ? force : !tacticalLibraryState.uploadModalOpen;
  if (!tacticalLibraryState.uploadModalOpen) {
    tacticalLibraryState.draftTitle = '';
    tacticalLibraryState.draftAuthor = '';
    tacticalLibraryState.draftTotalPages = 100;
    tacticalLibraryState.draftFileSizeLabel = '';
    tacticalLibraryState.activeExtractedCover = null;
  }
  renderLibraryView();
}

// =========================================================================
// READEST-INSPIRED BOOKSHELF VIEW
// =========================================================================
function renderLibraryView() {
  const container = document.getElementById('module-library');
  if (!container) return;

  const allBooks = tacticalLibraryState.books || [];
  const activeBooks = allBooks.filter((b) => !isBookFinished(b));
  const doneBooks = allBooks.filter((b) => isBookFinished(b));
  const visibleBooks = tacticalLibraryState.filter === 'active'
    ? activeBooks
    : tacticalLibraryState.filter === 'done'
      ? doneBooks
      : allBooks;

  const readingScore = getCurrentReadingScoreV4();
  const statusLabel = tacticalLibraryState.lastError
    ? `NOTICE // ${escapeLibraryHtml(tacticalLibraryState.lastError)}`
    : `${tacticalLibraryState.syncMode === 'server' ? 'SYNCED' : 'LOCAL'}`;

  container.innerHTML = `
    <div class="cockpit-header">
      <span>LIBRARY</span>
      <div class="row flex-wrap" style="gap: 8px; align-items: center;">
        <div class="row" style="gap: 4px; align-items: center;">
          <span class="font-mono text-muted" style="font-size: 0.7rem;">TODAY READ</span>
          <button type="button" class="tactical-btn tactical-btn-sm ${readingScore === 0 ? 'active' : ''}" onclick="setDailyReadingScore(0)">0</button>
          <button type="button" class="tactical-btn tactical-btn-sm ${readingScore === 5 ? 'active' : ''}" onclick="setDailyReadingScore(5)">5pt</button>
          <button type="button" class="tactical-btn tactical-btn-sm ${readingScore === 10 ? 'active' : ''}" onclick="setDailyReadingScore(10)">10pt</button>
        </div>
        <span class="text-sm font-mono ${tacticalLibraryState.lastError ? 'text-warning' : 'text-muted'}">${statusLabel}</span>
      </div>
    </div>

    <!-- Calm Readest-Style Shelf Toolbar -->
    <div class="rd-shelf-bar">
      <div class="row flex-wrap" style="gap: 6px; align-items: center;">
        <button type="button" class="tactical-btn tactical-btn-sm ${tacticalLibraryState.filter === 'active' ? 'active' : ''}" onclick="setLibraryFilter('active')">Reading (${activeBooks.length})</button>
        <button type="button" class="tactical-btn tactical-btn-sm ${tacticalLibraryState.filter === 'done' ? 'active' : ''}" onclick="setLibraryFilter('done')">Finished (${doneBooks.length})</button>
        <button type="button" class="tactical-btn tactical-btn-sm ${tacticalLibraryState.filter === 'all' ? 'active' : ''}" onclick="setLibraryFilter('all')">All (${allBooks.length})</button>
      </div>
      <div class="row" style="gap: 8px; align-items: center;">
        <button type="button" class="tactical-btn tactical-btn-sm" onclick="manualLibrarySync()">Sync</button>
        <button type="button" class="tactical-btn tactical-btn-sm tactical-btn-primary" onclick="toggleLibraryUploadModal(true)">+ Add Book</button>
      </div>
    </div>

    <!-- Full-Width Cover Bookshelf Grid -->
    ${visibleBooks.length === 0 ? renderEmptyLibraryHTML(allBooks.length) : `
      <div class="rd-bookshelf-grid">
        ${visibleBooks.map(renderShelfBookCardHTML).join('')}
      </div>
    `}
  `;

  renderLibraryPortals();
}

function renderEmptyLibraryHTML(totalCount) {
  const msg = totalCount === 0
    ? 'Drop an EPUB or PDF onto your shelf. Covers, highlights, notes, and exact reading position stay synced.'
    : tacticalLibraryState.filter === 'active'
      ? 'No books currently on your Reading shelf. Add one or open Finished.'
      : 'No books marked Finished yet. Mark a book done from inside the reader when you complete it.';
  return `
    <div class="cockpit-card stack text-center" style="padding: 64px 28px; justify-content: center; align-items: center; min-height: 280px; gap: 16px;">
      <div class="font-mono text-muted" style="font-size: 0.9rem; letter-spacing: 0.16em;">${totalCount === 0 ? 'YOUR SHELF IS QUIET' : 'EMPTY VIEW'}</div>
      <div class="text-sm text-muted" style="max-width: 400px; line-height: 1.65;">${msg}</div>
      <button type="button" class="tactical-btn tactical-btn-primary" onclick="toggleLibraryUploadModal(true)">+ Add First Book</button>
    </div>
  `;
}

function renderShelfBookCardHTML(book) {
  const pct = bookProgressPercent(book);
  const finished = isBookFinished(book);
  const cover = tacticalLibraryState.coverMap[book.id] || (String(book.coverUrl || '').startsWith('data:image/') ? book.coverUrl : null);
  const items = tacticalLibraryState.notesByBook[book.id] || [];
  const notesCount = items.length;
  const isPdfPageMode = book.type === 'pdf' && Number(book.totalPages || 100) !== 100;

  let progressLabel = `${pct}%`;
  if (finished) progressLabel = 'Finished ✓';
  else if (pct === 0) progressLabel = 'New';
  else if (isPdfPageMode) progressLabel = `p.${Math.round(Number(book.currPage || 0))}/${Math.round(Number(book.totalPages || 100))} · ${pct}%`;

  const fillPct = finished ? 100 : pct;

  return `
    <article class="rd-book-tile ${finished ? 'is-done' : ''}">
      <div class="rd-cover-frame" onclick="executeTrueInlineReader('${book.id}')" role="button" tabindex="0" title="Open ${escapeLibraryHtml(book.title)}">
        ${cover ? `
          <img src="${cover}" alt="${escapeLibraryHtml(book.title)}" class="rd-cover-img" loading="lazy" />
        ` : `
          <div class="rd-generated-cover">
            <div class="rd-spine-groove"></div>
            <div class="rd-gen-inner">
              <span class="rd-gen-type">${escapeLibraryHtml(String(book.type || 'BOOK').toUpperCase())}</span>
              <div class="rd-gen-title">${escapeLibraryHtml(book.title || 'Untitled')}</div>
              <div class="rd-gen-author">${escapeLibraryHtml(book.author || 'Unknown')}</div>
            </div>
          </div>
        `}
        <span class="rd-format-pill">${escapeLibraryHtml(String(book.type || '').toUpperCase())}</span>
        ${notesCount > 0 ? `<span class="rd-notes-pill" title="${notesCount} notes & highlights">✎ ${notesCount}</span>` : ''}
        <button type="button" class="rd-more-btn" aria-label="Edit book" onclick="event.stopPropagation(); openEditBookModal('${book.id}')">⋯</button>
      </div>

      <div class="rd-book-meta" onclick="executeTrueInlineReader('${book.id}')">
        <div class="rd-book-title" title="${escapeLibraryHtml(book.title || 'Untitled')}">${escapeLibraryHtml(book.title || 'Untitled')}</div>
        <div class="rd-book-author">${escapeLibraryHtml(book.author || 'Unknown')}</div>
        <div class="rd-card-progress">
          <div class="rd-progress-track">
            <div class="rd-progress-fill ${finished ? 'is-done' : ''}" style="width: ${fillPct}%;"></div>
          </div>
          <div class="rd-card-progress-meta">
            <span class="rd-book-pct">${progressLabel}</span>
            ${!finished && isPdfPageMode && Number(book.currPage || 0) > 0 ? `<span class="rd-book-left">${Math.max(0, Math.round(Number(book.totalPages) - Number(book.currPage)))} left</span>` : ''}
          </div>
        </div>
      </div>
    </article>
  `;
}

// =========================================================================
// PORTALS (Upload Modal, Edit Modal, Full Readest Reader — ALWAYS ABOVE HUD)
// =========================================================================
function renderLibraryPortals() {
  renderReaderModalPortal(false);
  renderLibraryDialogPortal();
}

function renderLibraryDialogPortal() {
  let portal = document.getElementById('axis-library-dialog-portal');
  const showUpload = tacticalLibraryState.uploadModalOpen;
  const editBook = tacticalLibraryState.editingBookId
    ? tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.editingBookId)
    : null;

  if (!showUpload && !editBook) {
    if (portal) portal.remove();
    return;
  }

  if (!portal) {
    portal = document.createElement('div');
    portal.id = 'axis-library-dialog-portal';
    document.body.appendChild(portal);
  }

  if (showUpload) {
    portal.innerHTML = `
      <div class="rd-dialog-backdrop" onclick="if (event.target === this) toggleLibraryUploadModal(false)">
        <div class="cockpit-card rd-dialog-box stack" style="gap: 16px;">
          <div class="row" style="justify-content: space-between; align-items: center;">
            <span class="axis-section-overline" style="color: var(--hud-violet);">Add Book to Shelf</span>
            <button type="button" class="tactical-btn tactical-btn-sm" onclick="toggleLibraryUploadModal(false)">Close</button>
          </div>

          <form onsubmit="handleAutonomousLibraryDeposit(event)" class="stack" style="gap: 14px;">
            <div
              id="lib-dropzone"
              class="lib-dropzone"
              ondragover="handleLibraryDragOver(event)"
              ondragleave="handleLibraryDragLeave(event)"
              ondrop="handleLibraryDrop(event)"
            >
              <input
                type="file"
                class="tactical-input w-full"
                id="lib-auto-file"
                accept=".pdf,.epub,application/pdf,application/epub+zip"
                required
                onchange="executeInstantMetadataExtraction(this)"
              />
              <div class="text-sm text-muted font-mono" id="lib-file-size-label" style="margin-top: 8px;">
                ${escapeLibraryHtml(tacticalLibraryState.draftFileSizeLabel || 'Drop an EPUB or PDF (up to 100 MB). Cover & page count auto-extract.')}
              </div>
            </div>

            <div class="row" style="gap: 14px; align-items: flex-start;">
              <div id="lib-cover-preview-box" class="rd-upload-cover-preview">
                ${tacticalLibraryState.activeExtractedCover
                  ? `<img src="${tacticalLibraryState.activeExtractedCover}" alt="Cover preview" />`
                  : `<span class="font-mono text-muted" style="font-size: 0.68rem;">COVER</span>`}
              </div>
              <div class="stack flex-1" style="gap: 10px; min-width: 0;">
                <div class="stack" style="gap: 4px;">
                  <label class="form-label" for="lib-draft-title">Title</label>
                  <input id="lib-draft-title" type="text" class="tactical-input w-full" placeholder="Auto-detected from file" value="${escapeLibraryHtml(tacticalLibraryState.draftTitle)}" oninput="tacticalLibraryState.draftTitle = this.value" />
                </div>
                <div class="stack" style="gap: 4px;">
                  <label class="form-label" for="lib-draft-author">Author</label>
                  <input id="lib-draft-author" type="text" class="tactical-input w-full" placeholder="Author" value="${escapeLibraryHtml(tacticalLibraryState.draftAuthor)}" oninput="tacticalLibraryState.draftAuthor = this.value" />
                </div>
              </div>
            </div>

            <label class="row text-sm text-muted cursor-pointer" style="gap: 8px; align-items: center;">
              <input type="checkbox" id="lib-auto-carry" checked />
              <span>Keep in Reading shelf until I mark it Finished</span>
            </label>

            <button type="submit" class="tactical-btn tactical-btn-primary w-full" style="justify-content: center; height: 44px;" id="lib-commit-btn" ${tacticalLibraryState.isUploading ? 'disabled' : ''}>
              ${tacticalLibraryState.isUploading ? escapeLibraryHtml(tacticalLibraryState.uploadStatus || 'SAVING…') : 'Save to Shelf'}
            </button>
          </form>
        </div>
      </div>
    `;
    return;
  }

  if (editBook) {
    const finished = isBookFinished(editBook);
    portal.innerHTML = `
      <div class="rd-dialog-backdrop" onclick="if (event.target === this) openEditBookModal(null)">
        <div class="cockpit-card rd-dialog-box stack" style="gap: 14px;">
          <div class="row" style="justify-content: space-between; align-items: center;">
            <span class="axis-section-overline" style="color: var(--hud-violet);">Book Details</span>
            <button type="button" class="tactical-btn tactical-btn-sm" onclick="openEditBookModal(null)">Close</button>
          </div>

          <form onsubmit="handleSaveBookEdit(event, '${editBook.id}')" class="stack" style="gap: 12px;">
            <div class="stack" style="gap: 4px;">
              <label class="form-label">Title</label>
              <input id="edit-title-${editBook.id}" class="tactical-input" value="${escapeLibraryHtml(editBook.title || '')}" required />
            </div>
            <div class="stack" style="gap: 4px;">
              <label class="form-label">Author</label>
              <input id="edit-author-${editBook.id}" class="tactical-input" value="${escapeLibraryHtml(editBook.author || '')}" />
            </div>
            <div class="grid grid-cols-2" style="gap: 10px;">
              <div class="stack" style="gap: 4px;">
                <label class="form-label">${editBook.type === 'pdf' ? 'Current Page' : 'Progress (%)'}</label>
                <input id="edit-curr-${editBook.id}" type="number" min="0" class="tactical-input" value="${Math.round(Number(editBook.currPage || 0))}" />
              </div>
              <div class="stack" style="gap: 4px;">
                <label class="form-label">${editBook.type === 'pdf' ? 'Total Pages' : 'Scale (100)'}</label>
                <input id="edit-total-${editBook.id}" type="number" min="1" class="tactical-input" value="${Math.round(Number(editBook.totalPages || 100))}" />
              </div>
            </div>
            <label class="row text-sm text-muted cursor-pointer" style="gap: 8px; align-items: center;">
              <input id="edit-done-${editBook.id}" type="checkbox" ${finished ? 'checked' : ''} />
              <span>Mark as Finished</span>
            </label>
            <div class="row" style="justify-content: space-between; gap: 10px; padding-top: 6px; border-top: 1px solid var(--line-soft);">
              <button type="button" class="tactical-btn tactical-btn-sm" style="border-color: var(--hud-critical); color: var(--hud-critical);" onclick="purgeTacticalBook('${editBook.id}')">Delete Book</button>
              <button type="submit" class="tactical-btn tactical-btn-sm tactical-btn-primary">Save Changes</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }
}

function openEditBookModal(bookId) {
  tacticalLibraryState.editingBookId = bookId || null;
  renderLibraryDialogPortal();
}

// =========================================================================
// READEST-STYLE READER PORTAL (EPUB + CUSTOM PDF.JS + DISPLAY + HIGHLIGHTS)
// =========================================================================
function renderReaderModalPortal(forceRebuild = false) {
  let portal = document.getElementById('axis-reader-portal');
  if (!tacticalLibraryState.activeBookId) {
    if (portal) portal.remove();
    return;
  }
  if (portal && !forceRebuild && portal.dataset.bookId === String(tacticalLibraryState.activeBookId)) {
    return;
  }
  if (!portal) {
    portal = document.createElement('div');
    portal.id = 'axis-reader-portal';
    document.body.appendChild(portal);
  }
  portal.dataset.bookId = String(tacticalLibraryState.activeBookId);
  portal.innerHTML = renderReaderModalHTML();
  applyContrastVarsToDom();
}

function renderReaderModalHTML() {
  if (!tacticalLibraryState.activeBookId) return '';
  const activeBook = tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.activeBookId);
  if (!activeBook) return '';
  const isEpub = tacticalLibraryState.readerType === 'epub';
  const finished = isBookFinished(activeBook);
  const notes = tacticalLibraryState.notesByBook[activeBook.id] || [];
  const themeClass = `rd-theme-${tacticalLibraryState.currentTheme}`;

  return `
    <div id="axis-reader-modal" onclick="handleReaderBackdropClick(event)" class="rd-reader-backdrop ${libraryFullscreen ? 'is-fullscreen' : ''}">
      <div class="rd-reader-window ${themeClass} ${libraryFullscreen ? 'is-fullscreen' : ''}">
        <!-- Slim Receding Readest Header -->
        <header class="rd-reader-topbar">
          <div class="row" style="gap: 10px; align-items: center; min-width: 0; flex: 1;">
            <button type="button" class="rd-ghost-btn" onclick="closeTrueInlineReader()" title="Back to shelf">← Shelf</button>
            ${isEpub ? `<button type="button" class="rd-ghost-btn ${tacticalLibraryState.tocOpen ? 'is-active' : ''}" onclick="toggleEpubToc()">Chapters</button>` : ''}
            <div class="stack" style="gap: 1px; min-width: 0;">
              <div class="rd-reader-title text-truncate">${escapeLibraryHtml(activeBook.title)}</div>
              <div id="reader-telemetry-status" class="rd-reader-status font-mono text-truncate">${escapeLibraryHtml(tacticalLibraryState.readerStatus)}</div>
            </div>
          </div>

          <div class="row flex-wrap" style="gap: 6px; align-items: center; justify-content: flex-end; position: relative;">
            ${isEpub ? `
              <button type="button" class="rd-ghost-btn" onclick="scaleEPUBFontSize(-1)" title="Smaller text">A-</button>
              <span id="axis-epub-font-label" class="font-mono text-muted" style="font-size: 0.7rem; min-width: 34px; text-align: center;">${tacticalLibraryState.epubFontSize}%</span>
              <button type="button" class="rd-ghost-btn" onclick="scaleEPUBFontSize(1)" title="Larger text">A+</button>
            ` : `
              <button type="button" class="rd-ghost-btn" onclick="adjustPdfZoom(-0.15)" title="Zoom out">−</button>
              <button type="button" class="rd-ghost-btn" onclick="resetPdfFit()" title="Fit width">Fit</button>
              <button type="button" class="rd-ghost-btn" onclick="adjustPdfZoom(0.15)" title="Zoom in">+</button>
              <button type="button" class="rd-ghost-btn" onclick="openPdfInNewTab()" title="Open raw PDF in new tab">↗</button>
            `}

            <!-- Display & Contrast Popover Trigger -->
            <button id="rd-display-toggle-btn" type="button" class="rd-ghost-btn ${tacticalLibraryState.displayMenuOpen ? 'is-active' : ''}" onclick="toggleDisplayPopover()" title="Theme & Contrast options">
              ◐ Display
            </button>

            <button id="rd-notes-toggle-btn" type="button" class="rd-ghost-btn ${tacticalLibraryState.notesOpen ? 'is-active' : ''}" onclick="toggleReaderNotes()">
              Notes${notes.length ? ` (${notes.length})` : ''}
            </button>
            <button id="lib-fullscreen-btn" type="button" class="rd-ghost-btn" onclick="toggleReaderFullscreen()">${libraryFullscreen ? 'Exit Full' : 'Full'}</button>

            <!-- Floating Display & Contrast Popover -->
            <div id="rd-display-popover" class="rd-display-popover ${tacticalLibraryState.displayMenuOpen ? 'is-open' : ''}">
              <div class="rd-pop-section">
                <div class="rd-pop-label">Surface Theme</div>
                <div class="rd-theme-pills">
                  <button data-axis-theme="axis_dark" type="button" class="rd-theme-chip ${tacticalLibraryState.currentTheme === 'axis_dark' ? 'is-active' : ''}" onclick="applyReaderTheme('axis_dark')"><span class="rd-swatch rd-dot-dark"></span>Void</button>
                  <button data-axis-theme="axis_oled" type="button" class="rd-theme-chip ${tacticalLibraryState.currentTheme === 'axis_oled' ? 'is-active' : ''}" onclick="applyReaderTheme('axis_oled')"><span class="rd-swatch rd-dot-oled"></span>Obsidian</button>
                  <button data-axis-theme="axis_sepia" type="button" class="rd-theme-chip ${tacticalLibraryState.currentTheme === 'axis_sepia' ? 'is-active' : ''}" onclick="applyReaderTheme('axis_sepia')"><span class="rd-swatch rd-dot-sepia"></span>Sepia</button>
                  <button data-axis-theme="axis_light" type="button" class="rd-theme-chip ${tacticalLibraryState.currentTheme === 'axis_light' ? 'is-active' : ''}" onclick="applyReaderTheme('axis_light')"><span class="rd-swatch rd-dot-light"></span>Light</button>
                </div>
              </div>

              <div class="rd-pop-section">
                <div class="rd-pop-label">Contrast Presets</div>
                <div class="rd-contrast-presets">
                  ${Object.entries(CONTRAST_PRESETS).map(([key, p]) => `
                    <button
                      type="button"
                      data-contrast-preset="${key}"
                      class="rd-preset-btn ${tacticalLibraryState.contrastLevel === p.contrast && tacticalLibraryState.brightnessLevel === p.brightness ? 'is-active' : ''}"
                      onclick="applyContrastPreset('${key}')"
                    >${p.label}</button>
                  `).join('')}
                </div>
              </div>

              <div class="rd-pop-section">
                <div class="row" style="justify-content: space-between; align-items: center;">
                  <span class="rd-pop-label" style="margin: 0;">Contrast</span>
                  <span id="rd-contrast-val" class="font-mono" style="font-size: 0.7rem; color: var(--rd-accent);">${tacticalLibraryState.contrastLevel}%</span>
                </div>
                <input id="rd-contrast-slider" type="range" min="75" max="165" step="2" value="${tacticalLibraryState.contrastLevel}" class="rd-mini-slider" oninput="setReaderContrast(this.value)" />
              </div>

              <div class="rd-pop-section">
                <div class="row" style="justify-content: space-between; align-items: center;">
                  <span class="rd-pop-label" style="margin: 0;">Brightness</span>
                  <span id="rd-brightness-val" class="font-mono" style="font-size: 0.7rem; color: var(--rd-accent);">${tacticalLibraryState.brightnessLevel}%</span>
                </div>
                <input id="rd-brightness-slider" type="range" min="75" max="120" step="1" value="${tacticalLibraryState.brightnessLevel}" class="rd-mini-slider" oninput="setReaderBrightness(this.value)" />
              </div>

              <div class="row" style="justify-content: space-between; align-items: center; padding-top: 4px; border-top: 1px solid var(--rd-border);">
                <span class="font-mono" style="font-size: 0.64rem; color: var(--rd-muted);">Tip: Ink Boost sharpens faint PDFs</span>
                <button type="button" class="rd-ghost-btn" onclick="resetReaderDisplay()">Reset</button>
              </div>
            </div>
          </div>
        </header>

        <!-- Main Reading Stage: Left TOC Drawer + Center Reading Canvas + Right Notes & Highlights Sidebar -->
        <div class="rd-reader-workspace">
          <!-- Left Chapters Drawer (EPUB) -->
          <aside id="lib-toc-drawer" class="rd-toc-drawer ${tacticalLibraryState.tocOpen ? 'is-open' : ''}">
            <div class="row" style="justify-content: space-between; align-items: center; padding-bottom: 10px; border-bottom: 1px solid var(--rd-border);">
              <span class="axis-section-overline">Chapters</span>
              <button type="button" class="rd-ghost-btn" onclick="toggleEpubToc(false)">×</button>
            </div>
            <div id="lib-toc-list" class="rd-toc-list">${renderEpubTocListHTML()}</div>
          </aside>

          <!-- Center Reading Canvas -->
          <div id="true-reader-viewport-area" class="rd-viewport ${themeClass}">
            <div class="font-mono text-muted" style="padding: 36px;">Opening book…</div>
          </div>

          <!-- Floating Text Selection & Highlight Bar -->
          <div id="rd-selection-bar" class="rd-selection-bar" hidden>
            <div class="row" style="gap: 6px; align-items: center;">
              ${Object.entries(HL_COLORS).map(([key, c]) => `
                <button
                  type="button"
                  class="rd-hl-dot rd-hl-dot-${key}"
                  title="Highlight ${c.label}"
                  onmousedown="event.preventDefault()"
                  onclick="commitActiveSelectionHighlight('${key}')"
                ></button>
              `).join('')}
            </div>
            <span class="rd-sel-divider"></span>
            <button type="button" class="rd-sel-action rd-sel-ai" onmousedown="event.preventDefault()" onclick="openReaderAiFromSelection('translate')">Translate</button>
            <button type="button" class="rd-sel-action" onmousedown="event.preventDefault()" onclick="openReaderAiFromSelection('ask')">Ask</button>
            <span class="rd-sel-divider"></span>
            <button type="button" class="rd-sel-action" onmousedown="event.preventDefault()" onclick="attachActiveSelectionToNote()">+ Note</button>
            <button type="button" class="rd-sel-action" onmousedown="event.preventDefault()" onclick="copyActiveSelectionText()">Copy</button>
          </div>

          <!-- Fast Inline Reader AI Popover (Translate + Ask) -->
          <div id="rd-ai-popover" class="rd-ai-popover" hidden></div>

          <!-- Right Reading Notes & Highlights Sidebar -->
          <aside id="rd-notes-sidebar" class="rd-notes-sidebar ${tacticalLibraryState.notesOpen ? 'is-open' : ''}">
            <div class="rd-notes-head">
              <div class="row" style="gap: 8px; align-items: center;">
                <span class="axis-section-overline" style="color: var(--rd-accent);">Notes & Highlights</span>
                <span id="rd-notes-count" class="font-mono text-muted" style="font-size: 0.7rem;">${notes.length}</span>
              </div>
              <div class="row" style="gap: 6px;">
                <button id="rd-notes-copy-btn" type="button" class="rd-ghost-btn" onclick="copyBookNotesMarkdown()" title="Copy all notes as Markdown" ${notes.length ? '' : 'hidden'}>Copy MD</button>
                <button type="button" class="rd-ghost-btn" onclick="toggleReaderNotes(false)">×</button>
              </div>
            </div>

            <div class="rd-notes-filters">
              <button type="button" data-notes-filter="all" class="rd-filter-pill ${tacticalLibraryState.notesFilter === 'all' ? 'is-active' : ''}" onclick="setNotesSidebarFilter('all')">All</button>
              <button type="button" data-notes-filter="highlight" class="rd-filter-pill ${tacticalLibraryState.notesFilter === 'highlight' ? 'is-active' : ''}" onclick="setNotesSidebarFilter('highlight')">Highlights</button>
              <button type="button" data-notes-filter="note" class="rd-filter-pill ${tacticalLibraryState.notesFilter === 'note' ? 'is-active' : ''}" onclick="setNotesSidebarFilter('note')">Notes</button>
            </div>

            <form onsubmit="handleAddReadingNote(event)" class="rd-note-composer">
              <div class="row" style="justify-content: space-between; align-items: center;">
                <span id="rd-note-loc-preview" class="font-mono" style="font-size: 0.68rem; color: var(--rd-accent);">${escapeLibraryHtml(getCurrentNoteLocationLabel())}</span>
                <span class="font-mono text-muted" style="font-size: 0.64rem;">Ctrl+Enter</span>
              </div>
              <div id="rd-note-quote-box" class="rd-note-quote-preview" hidden></div>
              <textarea
                id="rd-note-input"
                class="rd-note-textarea"
                rows="3"
                placeholder="Write a note, or select text on the page to highlight…"
                oninput="tacticalLibraryState.noteDraft = this.value"
                onkeydown="if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); handleAddReadingNote(event); }"
              >${escapeLibraryHtml(tacticalLibraryState.noteDraft)}</textarea>
              <button type="submit" class="tactical-btn tactical-btn-sm tactical-btn-primary w-full" style="justify-content: center;">Save Note</button>
            </form>

            <div id="rd-notes-list" class="rd-notes-list">${renderReadingNotesListHTML(activeBook.id)}</div>
          </aside>
        </div>

        <!-- Elevated Readest Completion Footer -->
        <footer class="rd-reader-footer">
          <button type="button" class="rd-ghost-btn" onclick="navigateGenuineReader(-1)">← Prev</button>

          <div class="rd-completion-wrap">
            <div class="rd-completion-head">
              <span id="reader-pct-badge" class="rd-completion-primary font-mono"></span>
              <span id="reader-left-badge" class="rd-completion-secondary font-mono"></span>
            </div>
            <div
              id="rd-progress-rail"
              class="rd-progress-rail"
              onpointerdown="startCompletionRailScrub(event)"
              onpointermove="hoverCompletionRail(event)"
              onpointerleave="hideCompletionRailTooltip()"
            >
              <div class="rd-progress-rail-bg">
                <div id="rd-progress-rail-fill" class="rd-progress-rail-fill"></div>
              </div>
              <div id="rd-progress-markers" class="rd-progress-markers"></div>
              <div id="rd-progress-thumb" class="rd-progress-thumb"></div>
              <div id="rd-progress-tooltip" class="rd-progress-tooltip" hidden></div>
            </div>
          </div>

          <div class="row" style="gap: 6px; align-items: center;">
            <button
              id="rd-finish-toggle-btn"
              type="button"
              class="rd-ghost-btn rd-finish-btn ${finished ? 'is-finished' : ''}"
              onclick="toggleActiveBookFinished()"
              title="Explicitly mark this book as Finished or back to Reading"
            >${finished ? '✓ Finished' : 'Mark Done'}</button>
            <button type="button" class="rd-ghost-btn" onclick="navigateGenuineReader(1)">Next →</button>
          </div>
        </footer>
      </div>
    </div>
  `;
}

// =========================================================================
// DISPLAY & CONTRAST ENGINE (LIVE FOR BOTH PDF & EPUB)
// =========================================================================
function toggleDisplayPopover(force) {
  tacticalLibraryState.displayMenuOpen = typeof force === 'boolean' ? force : !tacticalLibraryState.displayMenuOpen;
  const pop = document.getElementById('rd-display-popover');
  const btn = document.getElementById('rd-display-toggle-btn');
  if (pop) pop.classList.toggle('is-open', tacticalLibraryState.displayMenuOpen);
  if (btn) btn.classList.toggle('is-active', tacticalLibraryState.displayMenuOpen);
}

function applyContrastVarsToDom() {
  const win = document.querySelector('.rd-reader-window');
  const vp = document.getElementById('true-reader-viewport-area');
  const cRatio = (tacticalLibraryState.contrastLevel / 100).toFixed(2);
  const bRatio = (tacticalLibraryState.brightnessLevel / 100).toFixed(2);
  if (win) {
    win.style.setProperty('--rd-user-contrast', cRatio);
    win.style.setProperty('--rd-user-brightness', bRatio);
  }
  if (vp) {
    vp.style.setProperty('--rd-user-contrast', cRatio);
    vp.style.setProperty('--rd-user-brightness', bRatio);
  }
  const cVal = document.getElementById('rd-contrast-val');
  const bVal = document.getElementById('rd-brightness-val');
  const cSlider = document.getElementById('rd-contrast-slider');
  const bSlider = document.getElementById('rd-brightness-slider');
  if (cVal) cVal.textContent = `${tacticalLibraryState.contrastLevel}%`;
  if (bVal) bVal.textContent = `${tacticalLibraryState.brightnessLevel}%`;
  if (cSlider) cSlider.value = String(tacticalLibraryState.contrastLevel);
  if (bSlider) bSlider.value = String(tacticalLibraryState.brightnessLevel);

  document.querySelectorAll('[data-contrast-preset]').forEach((el) => {
    const p = CONTRAST_PRESETS[el.getAttribute('data-contrast-preset')];
    const match = p && p.contrast === tacticalLibraryState.contrastLevel && p.brightness === tacticalLibraryState.brightnessLevel;
    el.classList.toggle('is-active', !!match);
  });
}

function applyContrastPreset(presetKey) {
  const p = CONTRAST_PRESETS[presetKey];
  if (!p) return;
  tacticalLibraryState.contrastLevel = p.contrast;
  tacticalLibraryState.brightnessLevel = p.brightness;
  persistReaderPrefs();
  applyContrastVarsToDom();
}

function setReaderContrast(val) {
  tacticalLibraryState.contrastLevel = Math.max(75, Math.min(165, Math.round(Number(val) || 100)));
  persistReaderPrefs();
  applyContrastVarsToDom();
}

function setReaderBrightness(val) {
  tacticalLibraryState.brightnessLevel = Math.max(75, Math.min(120, Math.round(Number(val) || 100)));
  persistReaderPrefs();
  applyContrastVarsToDom();
}

function resetReaderDisplay() {
  tacticalLibraryState.contrastLevel = 100;
  tacticalLibraryState.brightnessLevel = 100;
  persistReaderPrefs();
  applyContrastVarsToDom();
}

function applyReaderTheme(themeName) {
  if (!['axis_dark', 'axis_oled', 'axis_sepia', 'axis_light'].includes(themeName)) return;
  tacticalLibraryState.currentTheme = themeName;
  persistReaderPrefs();
  if (tacticalLibraryState.epubRendition) {
    tacticalLibraryState.epubRendition.themes.select(themeName);
  }
  const win = document.querySelector('.rd-reader-window');
  const vp = document.getElementById('true-reader-viewport-area');
  ['rd-theme-axis_dark', 'rd-theme-axis_oled', 'rd-theme-axis_sepia', 'rd-theme-axis_light'].forEach((cls) => {
    win?.classList.remove(cls);
    vp?.classList.remove(cls);
  });
  win?.classList.add(`rd-theme-${themeName}`);
  vp?.classList.add(`rd-theme-${themeName}`);

  document.querySelectorAll('[data-axis-theme]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-axis-theme') === themeName);
  });
  applyContrastVarsToDom();
}

function applyGenuineEPUBTheme(themeName) {
  applyReaderTheme(themeName);
}

// =========================================================================
// ELEVATED INTERACTIVE COMPLETION RAIL + EXPLICIT FINISH TOGGLE
// =========================================================================
function updateReaderCompletionBarDom() {
  const book = tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.activeBookId);
  if (!book) return;
  const isPdf = tacticalLibraryState.readerType === 'pdf';
  const pct = isPdf
    ? Math.min(100, Math.max(0, Math.round((tacticalLibraryState.pdfPageNum / Math.max(1, tacticalLibraryState.pdfNumPages)) * 100)))
    : bookProgressPercent(book);

  const primaryEl = document.getElementById('reader-pct-badge');
  const secondaryEl = document.getElementById('reader-left-badge');
  const fillEl = document.getElementById('rd-progress-rail-fill');
  const thumbEl = document.getElementById('rd-progress-thumb');
  const finishBtn = document.getElementById('rd-finish-toggle-btn');

  if (primaryEl) {
    primaryEl.textContent = isPdf
      ? `Page ${tacticalLibraryState.pdfPageNum} / ${tacticalLibraryState.pdfNumPages} · ${pct}%`
      : `${pct}%${tacticalLibraryState.epubCurrentChapter ? ` · ${tacticalLibraryState.epubCurrentChapter.slice(0, 26)}` : ''}`;
  }
  if (secondaryEl) {
    if (isPdf) {
      const rem = Math.max(0, tacticalLibraryState.pdfNumPages - tacticalLibraryState.pdfPageNum);
      secondaryEl.textContent = rem === 0 ? 'Last page' : `${rem} ${rem === 1 ? 'page' : 'pages'} left`;
    } else {
      secondaryEl.textContent = pct >= 100 ? 'End of book' : `${Math.max(0, 100 - pct)}% left`;
    }
  }
  if (fillEl) fillEl.style.width = `${pct}%`;
  if (thumbEl) thumbEl.style.left = `${pct}%`;
  if (finishBtn) {
    const done = isBookFinished(book);
    finishBtn.classList.toggle('is-finished', done);
    finishBtn.textContent = done ? '✓ Finished' : 'Mark Done';
  }
  renderCompletionRailMarkers();
}

function renderCompletionRailMarkers() {
  const holder = document.getElementById('rd-progress-markers');
  const bookId = tacticalLibraryState.activeBookId;
  if (!holder || !bookId) return;
  const items = tacticalLibraryState.notesByBook[bookId] || [];
  const isPdf = tacticalLibraryState.readerType === 'pdf';
  const totalPages = Math.max(1, tacticalLibraryState.pdfNumPages);

  holder.innerHTML = items.map((n) => {
    let pos = null;
    if (isPdf && n.page != null) {
      pos = Math.max(1, Math.min(99, Math.round((Number(n.page) / totalPages) * 100)));
    } else if (n.pct != null) {
      pos = Math.max(1, Math.min(99, Math.round(Number(n.pct))));
    }
    if (pos == null) return '';
    const colorKey = HL_COLORS[n.color] ? n.color : 'sand';
    const preview = (n.quote || n.text || '').slice(0, 52);
    return `<button type="button" class="rd-progress-marker rd-marker-${colorKey}" style="left: ${pos}%;" title="${escapeLibraryHtml(`${n.locLabel || 'Note'}: ${preview}`)}" onpointerdown="event.stopPropagation()" onclick="event.stopPropagation(); jumpToReadingNote('${n.id}')"></button>`;
  }).join('');
}

function calcRailRatioFromClientX(rail, clientX) {
  const rect = rail.getBoundingClientRect();
  return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
}

function showCompletionRailTooltip(rail, ratio) {
  const tip = document.getElementById('rd-progress-tooltip');
  if (!tip) return;
  const pct = Math.round(ratio * 100);
  if (tacticalLibraryState.readerType === 'pdf') {
    const targetPage = Math.max(1, Math.min(tacticalLibraryState.pdfNumPages, Math.round(1 + ratio * (tacticalLibraryState.pdfNumPages - 1))));
    tip.textContent = `Page ${targetPage} / ${tacticalLibraryState.pdfNumPages} · ${Math.round((targetPage / tacticalLibraryState.pdfNumPages) * 100)}%`;
  } else {
    tip.textContent = `${pct}%`;
  }
  tip.style.left = `${Math.max(8, Math.min(92, ratio * 100))}%`;
  tip.hidden = false;
}

function hoverCompletionRail(e) {
  const rail = document.getElementById('rd-progress-rail');
  if (!rail) return;
  showCompletionRailTooltip(rail, calcRailRatioFromClientX(rail, e.clientX));
}

function hideCompletionRailTooltip() {
  const tip = document.getElementById('rd-progress-tooltip');
  if (tip) tip.hidden = true;
}

function startCompletionRailScrub(e) {
  const rail = document.getElementById('rd-progress-rail');
  if (!rail) return;
  e.preventDefault();

  const applyFromEvent = (ev, commit) => {
    const ratio = calcRailRatioFromClientX(rail, ev.clientX);
    showCompletionRailTooltip(rail, ratio);
    const fillEl = document.getElementById('rd-progress-rail-fill');
    const thumbEl = document.getElementById('rd-progress-thumb');
    if (fillEl) fillEl.style.width = `${ratio * 100}%`;
    if (thumbEl) thumbEl.style.left = `${ratio * 100}%`;

    if (commit) {
      if (tacticalLibraryState.readerType === 'pdf') {
        const targetPage = Math.max(1, Math.min(tacticalLibraryState.pdfNumPages, Math.round(1 + ratio * (tacticalLibraryState.pdfNumPages - 1))));
        queuePdfRenderPage(targetPage);
      } else {
        scrubReaderPosition(Math.round(ratio * 100));
      }
    }
  };

  applyFromEvent(e, false);

  const onMove = (ev) => applyFromEvent(ev, false);
  const onUp = (ev) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    applyFromEvent(ev, true);
    hideCompletionRailTooltip();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

async function toggleActiveBookFinished() {
  const book = tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.activeBookId);
  if (!book) return;
  const nowFinished = !isBookFinished(book);
  book.carryForward = !nowFinished;
  persistLibraryMeta();
  updateReaderCompletionBarDom();
  updateLibraryReaderStatus(nowFinished ? 'Marked as Finished' : 'Moved back to Reading shelf');
  await syncBookProgressToServer(book);
}

// =========================================================================
// FLOATING TEXT SELECTION & HIGHLIGHTING (PDF + EPUB)
// =========================================================================
function positionSelectionToolbar(clientX, clientY) {
  const bar = document.getElementById('rd-selection-bar');
  const workspace = document.querySelector('.rd-reader-workspace');
  if (!bar || !workspace) return;
  const wsRect = workspace.getBoundingClientRect();
  bar.hidden = false;
  const barW = bar.offsetWidth || 230;
  const barH = bar.offsetHeight || 38;
  let left = clientX - wsRect.left - (barW / 2);
  let top = clientY - wsRect.top - barH - 12;
  if (top < 10) top = clientY - wsRect.top + 18;
  left = Math.max(10, Math.min(wsRect.width - barW - 10, left));
  bar.style.left = `${Math.round(left)}px`;
  bar.style.top = `${Math.round(top)}px`;
}

function hideSelectionToolbar() {
  const bar = document.getElementById('rd-selection-bar');
  if (bar) bar.hidden = true;
  tacticalLibraryState.activeSelection = null;
}

function handlePdfTextSelectionUp() {
  if (tacticalLibraryState.aiOpen) return;
  const sel = window.getSelection();
  const stage = document.getElementById('rd-pdf-stage');
  const textLayer = document.getElementById('axis-pdf-text-layer');
  if (!sel || sel.isCollapsed || !stage || !textLayer) {
    hideSelectionToolbar();
    return;
  }
  const quote = String(sel.toString() || '').replace(/\s+/g, ' ').trim();
  if (!quote || quote.length < 2) {
    hideSelectionToolbar();
    return;
  }
  const range = sel.getRangeAt(0);
  if (!textLayer.contains(range.commonAncestorContainer)) {
    hideSelectionToolbar();
    return;
  }

  const stageRect = stage.getBoundingClientRect();
  if (stageRect.width < 10 || stageRect.height < 10) return;

  const clientRects = Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 1);
  const rects = clientRects.slice(0, 60).map((r) => ({
    x: Math.max(0, Math.min(1, (r.left - stageRect.left) / stageRect.width)),
    y: Math.max(0, Math.min(1, (r.top - stageRect.top) / stageRect.height)),
    w: Math.max(0, Math.min(1, r.width / stageRect.width)),
    h: Math.max(0, Math.min(1, r.height / stageRect.height))
  }));

  const anchorRect = range.getBoundingClientRect();
  const pct = Math.round((tacticalLibraryState.pdfPageNum / Math.max(1, tacticalLibraryState.pdfNumPages)) * 100);

  tacticalLibraryState.activeSelection = {
    type: 'pdf',
    quote,
    page: tacticalLibraryState.pdfPageNum,
    pct,
    locLabel: `Page ${tacticalLibraryState.pdfPageNum} / ${tacticalLibraryState.pdfNumPages}`,
    rects,
    cfi: null,
    cfiRange: null
  };

  positionSelectionToolbar(anchorRect.left + anchorRect.width / 2, anchorRect.top);
}

function commitActiveSelectionHighlight(colorKey = 'sand') {
  const selData = tacticalLibraryState.activeSelection;
  const bookId = tacticalLibraryState.activeBookId;
  if (!selData || !bookId) return;
  const color = HL_COLORS[colorKey] ? colorKey : 'sand';

  const entry = {
    id: `hl-${Date.now().toString(36)}`,
    kind: 'highlight',
    quote: selData.quote.slice(0, 1500),
    text: '',
    color,
    locLabel: selData.locLabel || getCurrentNoteLocationLabel(),
    page: selData.page ?? null,
    pct: selData.pct ?? null,
    cfi: selData.cfiRange || selData.cfi || null,
    cfiRange: selData.cfiRange || null,
    rects: selData.rects || [],
    createdAt: new Date().toISOString()
  };

  if (!Array.isArray(tacticalLibraryState.notesByBook[bookId])) {
    tacticalLibraryState.notesByBook[bookId] = [];
  }
  tacticalLibraryState.notesByBook[bookId].unshift(entry);
  persistNotesLocal();

  if (selData.type === 'pdf') {
    renderPdfHighlightsOverlay(tacticalLibraryState.pdfPageNum);
    try { window.getSelection()?.removeAllRanges(); } catch {}
  } else if (selData.type === 'epub' && selData.cfiRange) {
    applySingleEpubHighlight(entry);
    try { selData.contents?.window?.getSelection()?.removeAllRanges(); } catch {}
  }

  hideSelectionToolbar();
  refreshNotesSidebarDom();
  renderCompletionRailMarkers();
  syncBookNotesToServer(bookId);
  updateLibraryReaderStatus(`Highlighted (${HL_COLORS[color].label})`);
}

function attachActiveSelectionToNote() {
  const selData = tacticalLibraryState.activeSelection;
  if (!selData) return;
  tacticalLibraryState.pendingQuote = {
    quote: selData.quote.slice(0, 1500),
    color: 'sand',
    page: selData.page ?? null,
    pct: selData.pct ?? null,
    locLabel: selData.locLabel || getCurrentNoteLocationLabel(),
    cfi: selData.cfiRange || selData.cfi || null,
    cfiRange: selData.cfiRange || null,
    rects: selData.rects || [],
    type: selData.type
  };
  hideSelectionToolbar();
  if (!tacticalLibraryState.notesOpen) toggleReaderNotes(true);
  renderPendingQuotePreviewDom();
  setTimeout(() => document.getElementById('rd-note-input')?.focus(), 60);
}

async function copyActiveSelectionText() {
  const quote = tacticalLibraryState.activeSelection?.quote;
  if (!quote) return;
  try {
    await navigator.clipboard.writeText(quote);
    updateLibraryReaderStatus('Copied selected text');
  } catch {}
  hideSelectionToolbar();
}

// =========================================================================
// FAST READER AI (INSTANT TRANSLATE + ASK ON SELECTED TEXT)
// =========================================================================
function openReaderAiFromSelection(initialMode = 'translate') {
  const selData = tacticalLibraryState.activeSelection;
  if (!selData?.quote) return;
  tacticalLibraryState.aiContext = {
    type: selData.type,
    quote: selData.quote.slice(0, 2200),
    page: selData.page ?? null,
    pct: selData.pct ?? null,
    locLabel: selData.locLabel || getCurrentNoteLocationLabel(),
    cfi: selData.cfiRange || selData.cfi || null,
    cfiRange: selData.cfiRange || null,
    rects: selData.rects || []
  };
  tacticalLibraryState.aiOpen = true;
  tacticalLibraryState.aiMode = initialMode === 'ask' ? 'ask' : 'translate';
  tacticalLibraryState.aiResult = null;
  tacticalLibraryState.aiError = '';
  tacticalLibraryState.aiQuestion = '';
  hideSelectionToolbar();
  try { window.getSelection()?.removeAllRanges(); } catch {}
  renderReaderAiPopoverDom();

  if (initialMode === 'translate') {
    runInlineReaderAi('translate');
  } else {
    setTimeout(() => document.getElementById('rd-ai-q-input')?.focus(), 40);
  }
}

function closeReaderAiPopover() {
  tacticalLibraryState.aiOpen = false;
  tacticalLibraryState.aiLoading = false;
  const pop = document.getElementById('rd-ai-popover');
  if (pop) {
    pop.hidden = true;
    pop.innerHTML = '';
  }
}

function setReaderAiTargetLang(lang) {
  if (!['ar', 'arz', 'en', 'fr'].includes(lang)) return;
  tacticalLibraryState.aiTargetLang = lang;
  persistReaderPrefs();
  if (tacticalLibraryState.aiContext) {
    runInlineReaderAi(tacticalLibraryState.aiMode === 'ask' ? 'translate' : tacticalLibraryState.aiMode);
  }
}

function toggleReaderAiSpeed() {
  tacticalLibraryState.aiSpeed = tacticalLibraryState.aiSpeed === 'groq' ? 'auto' : 'groq';
  persistReaderPrefs();
  renderReaderAiPopoverDom();
}

async function runInlineReaderAi(mode = 'translate', customQuestion = '') {
  const ctx = tacticalLibraryState.aiContext;
  if (!ctx?.quote) return;
  const activeBook = tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.activeBookId);
  const lang = tacticalLibraryState.aiTargetLang || 'ar';
  const speed = tacticalLibraryState.aiSpeed || 'auto';
  const q = String(customQuestion || tacticalLibraryState.aiQuestion || '').trim();

  tacticalLibraryState.aiMode = mode;
  tacticalLibraryState.aiError = '';

  const cacheKey = `${mode}|${lang}|${speed}|${q}|${ctx.quote}`;
  if (readerAiCache.has(cacheKey)) {
    tacticalLibraryState.aiLoading = false;
    tacticalLibraryState.aiResult = { ...readerAiCache.get(cacheKey), cached: true };
    renderReaderAiPopoverDom();
    return;
  }

  tacticalLibraryState.aiLoading = true;
  tacticalLibraryState.aiResult = null;
  renderReaderAiPopoverDom();

  try {
    const resp = await fetch('/api/library', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ai-assist',
        mode,
        text: ctx.quote,
        targetLang: lang,
        question: q,
        bookTitle: activeBook?.title || '',
        speed
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok || !data.answer) {
      throw new Error(data.error || `AI request failed (HTTP ${resp.status})`);
    }
    const payload = {
      answer: String(data.answer || '').trim(),
      nuance: String(data.nuance || '').trim(),
      provider: data.provider || 'ai',
      model: data.model || '',
      latencyMs: Number(data.latencyMs || 0),
      cached: false
    };
    readerAiCache.set(cacheKey, payload);
    if (readerAiCache.size > 60) {
      const firstKey = readerAiCache.keys().next().value;
      readerAiCache.delete(firstKey);
    }
    tacticalLibraryState.aiResult = payload;
  } catch (err) {
    tacticalLibraryState.aiError = err?.message || 'Could not reach Reader AI';
  } finally {
    tacticalLibraryState.aiLoading = false;
    renderReaderAiPopoverDom();
  }
}

function handleReaderAiQuestionSubmit(e) {
  e.preventDefault();
  const input = document.getElementById('rd-ai-q-input');
  const q = String(input?.value || tacticalLibraryState.aiQuestion || '').trim();
  if (!q) return;
  tacticalLibraryState.aiQuestion = q;
  runInlineReaderAi('ask', q);
}

function saveReaderAiToNotes() {
  const ctx = tacticalLibraryState.aiContext;
  const res = tacticalLibraryState.aiResult;
  const bookId = tacticalLibraryState.activeBookId;
  if (!ctx || !res?.answer || !bookId) return;

  const noteBody = res.nuance ? `${res.answer}\n${res.nuance}` : res.answer;
  const entry = {
    id: `hl-${Date.now().toString(36)}`,
    kind: 'highlight',
    quote: ctx.quote.slice(0, 1500),
    text: noteBody.slice(0, 2000),
    color: 'sand',
    locLabel: ctx.locLabel || getCurrentNoteLocationLabel(),
    page: ctx.page ?? null,
    pct: ctx.pct ?? null,
    cfi: ctx.cfiRange || ctx.cfi || null,
    cfiRange: ctx.cfiRange || null,
    rects: ctx.rects || [],
    createdAt: new Date().toISOString()
  };

  if (!Array.isArray(tacticalLibraryState.notesByBook[bookId])) {
    tacticalLibraryState.notesByBook[bookId] = [];
  }
  tacticalLibraryState.notesByBook[bookId].unshift(entry);
  persistNotesLocal();

  if (ctx.type === 'pdf' && entry.rects.length) {
    renderPdfHighlightsOverlay(tacticalLibraryState.pdfPageNum);
  } else if (ctx.type === 'epub' && entry.cfiRange) {
    applySingleEpubHighlight(entry);
  }

  refreshNotesSidebarDom();
  renderCompletionRailMarkers();
  syncBookNotesToServer(bookId);
  updateLibraryReaderStatus('Saved translation to Notes & Highlights');
  closeReaderAiPopover();
}

async function copyReaderAiAnswer() {
  const res = tacticalLibraryState.aiResult;
  if (!res?.answer) return;
  const out = res.nuance ? `${res.answer}\n${res.nuance}` : res.answer;
  try {
    await navigator.clipboard.writeText(out);
    updateLibraryReaderStatus('Copied AI answer');
  } catch {}
}

function renderReaderAiPopoverDom() {
  const pop = document.getElementById('rd-ai-popover');
  if (!pop) return;
  if (!tacticalLibraryState.aiOpen || !tacticalLibraryState.aiContext) {
    pop.hidden = true;
    pop.innerHTML = '';
    return;
  }

  const ctx = tacticalLibraryState.aiContext;
  const res = tacticalLibraryState.aiResult;
  const lang = tacticalLibraryState.aiTargetLang || 'ar';
  const isRtl = (lang === 'ar' || lang === 'arz') && tacticalLibraryState.aiMode !== 'ask';
  const speedLabel = tacticalLibraryState.aiSpeed === 'groq' ? '⚡ Groq' : '⚡ Flash';
  const providerTag = res
    ? `${res.cached ? 'Cached' : (res.provider === 'groq' ? 'Groq' : 'Flash-Lite')} · ${res.cached ? '0ms' : `${Math.max(1, Math.round(res.latencyMs))}ms`}`
    : '';

  pop.hidden = false;
  pop.innerHTML = `
    <div class="rd-ai-head">
      <div class="row" style="gap: 6px; align-items: center;">
        <span class="rd-ai-title">Reader AI</span>
        <div class="rd-ai-langs">
          <button type="button" class="rd-ai-lang ${lang === 'ar' ? 'is-active' : ''}" onclick="setReaderAiTargetLang('ar')">العربية</button>
          <button type="button" class="rd-ai-lang ${lang === 'arz' ? 'is-active' : ''}" onclick="setReaderAiTargetLang('arz')">مصري</button>
          <button type="button" class="rd-ai-lang ${lang === 'en' ? 'is-active' : ''}" onclick="setReaderAiTargetLang('en')">EN</button>
          <button type="button" class="rd-ai-lang ${lang === 'fr' ? 'is-active' : ''}" onclick="setReaderAiTargetLang('fr')">FR</button>
        </div>
      </div>
      <div class="row" style="gap: 6px; align-items: center;">
        <button type="button" class="rd-ai-speed-btn" onclick="toggleReaderAiSpeed()" title="Toggle Flash-Lite vs Groq Instant">${speedLabel}</button>
        <button type="button" class="rd-note-del" onclick="closeReaderAiPopover()" aria-label="Close">×</button>
      </div>
    </div>

    <div class="rd-ai-source">“${escapeLibraryHtml(ctx.quote.slice(0, 180))}${ctx.quote.length > 180 ? '…' : ''}”</div>

    <div class="rd-ai-chips">
      <button type="button" class="rd-ai-chip ${tacticalLibraryState.aiMode === 'translate' ? 'is-active' : ''}" onclick="runInlineReaderAi('translate')">Translate</button>
      <button type="button" class="rd-ai-chip ${tacticalLibraryState.aiMode === 'explain' ? 'is-active' : ''}" onclick="runInlineReaderAi('explain')">Explain</button>
      <button type="button" class="rd-ai-chip ${tacticalLibraryState.aiMode === 'keypoint' ? 'is-active' : ''}" onclick="runInlineReaderAi('keypoint')">Key Point</button>
    </div>

    <div class="rd-ai-body">
      ${tacticalLibraryState.aiLoading ? `
        <div class="rd-ai-loading font-mono">${tacticalLibraryState.aiMode === 'translate' ? 'Translating…' : 'Thinking…'}</div>
      ` : tacticalLibraryState.aiError ? `
        <div class="rd-ai-error">${escapeLibraryHtml(tacticalLibraryState.aiError)}</div>
      ` : res ? `
        <div class="rd-ai-answer" dir="${isRtl ? 'rtl' : 'auto'}">${escapeLibraryHtml(res.answer)}</div>
        ${res.nuance ? `<div class="rd-ai-nuance" dir="${isRtl ? 'rtl' : 'auto'}">${escapeLibraryHtml(res.nuance)}</div>` : ''}
      ` : `
        <div class="text-sm text-muted">Pick Translate, Explain, Key Point, or ask a quick question below.</div>
      `}
    </div>

    <form onsubmit="handleReaderAiQuestionSubmit(event)" class="rd-ai-ask-form">
      <input
        id="rd-ai-q-input"
        type="text"
        class="rd-ai-ask-input"
        placeholder="Ask about this passage…"
        value="${escapeLibraryHtml(tacticalLibraryState.aiQuestion)}"
        oninput="tacticalLibraryState.aiQuestion = this.value"
      />
      <button type="submit" class="rd-ghost-btn">Ask</button>
    </form>

    <div class="rd-ai-foot">
      <span class="font-mono text-muted" style="font-size: 0.64rem;">${escapeLibraryHtml(providerTag)}</span>
      <div class="row" style="gap: 6px;">
        ${res ? `<button type="button" class="rd-ghost-btn" onclick="copyReaderAiAnswer()">Copy</button>` : ''}
        ${res ? `<button type="button" class="tactical-btn tactical-btn-sm tactical-btn-primary" onclick="saveReaderAiToNotes()">+ Save to Notes</button>` : ''}
      </div>
    </div>
  `;
}

function clearPendingQuote() {
  tacticalLibraryState.pendingQuote = null;
  renderPendingQuotePreviewDom();
}

function setPendingQuoteColor(colorKey) {
  if (!tacticalLibraryState.pendingQuote || !HL_COLORS[colorKey]) return;
  tacticalLibraryState.pendingQuote.color = colorKey;
  renderPendingQuotePreviewDom();
}

function renderPendingQuotePreviewDom() {
  const box = document.getElementById('rd-note-quote-box');
  if (!box) return;
  const pq = tacticalLibraryState.pendingQuote;
  if (!pq) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  box.innerHTML = `
    <div class="row" style="justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 4px;">
      <div class="row" style="gap: 5px; align-items: center;">
        ${Object.keys(HL_COLORS).map((k) => `
          <button type="button" class="rd-hl-dot rd-hl-dot-${k} ${pq.color === k ? 'is-active' : ''}" onclick="setPendingQuoteColor('${k}')"></button>
        `).join('')}
      </div>
      <button type="button" class="rd-note-del" onclick="clearPendingQuote()" title="Remove attached quote">×</button>
    </div>
    <div class="rd-quote-snippet">“${escapeLibraryHtml(pq.quote.slice(0, 180))}${pq.quote.length > 180 ? '…' : ''}”</div>
  `;
}

// =========================================================================
// READING NOTES & HIGHLIGHTS SIDEBAR LOGIC
// =========================================================================
function getCurrentNoteLocationLabel() {
  if (tacticalLibraryState.readerType === 'pdf') {
    return `Page ${tacticalLibraryState.pdfPageNum} / ${tacticalLibraryState.pdfNumPages}`;
  }
  const book = tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.activeBookId);
  const pct = book ? bookProgressPercent(book) : 0;
  return tacticalLibraryState.epubCurrentChapter
    ? `${tacticalLibraryState.epubCurrentChapter.slice(0, 26)} • ${pct}%`
    : `Position ${pct}%`;
}

function updateNoteLocationPreviewDom() {
  const el = document.getElementById('rd-note-loc-preview');
  if (el) el.textContent = getCurrentNoteLocationLabel();
}

function setNotesSidebarFilter(filter) {
  tacticalLibraryState.notesFilter = ['all', 'highlight', 'note'].includes(filter) ? filter : 'all';
  document.querySelectorAll('[data-notes-filter]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-notes-filter') === tacticalLibraryState.notesFilter);
  });
  refreshNotesSidebarDom();
}

function renderReadingNotesListHTML(bookId) {
  const all = tacticalLibraryState.notesByBook[bookId] || [];
  const filtered = tacticalLibraryState.notesFilter === 'all'
    ? all
    : tacticalLibraryState.notesFilter === 'highlight'
      ? all.filter((n) => n.kind === 'highlight' || (n.quote && n.quote.length > 0))
      : all.filter((n) => n.text && n.text.length > 0);

  if (!filtered.length) {
    const emptyMsg = all.length === 0
      ? 'Select text on the page to highlight it, or write a quick note here. Every item links back to its exact spot.'
      : 'No items match this filter yet.';
    return `<div class="text-sm text-muted" style="padding: 16px 4px; line-height: 1.55;">${emptyMsg}</div>`;
  }

  return filtered.map((note) => {
    const colorKey = HL_COLORS[note.color] ? note.color : 'sand';
    const hasQuote = !!(note.quote && note.quote.trim());
    const hasText = !!(note.text && note.text.trim());
    return `
      <div class="rd-note-item ${hasQuote ? `rd-note-hl rd-note-hl-${colorKey}` : ''}">
        <div class="row" style="justify-content: space-between; align-items: center; gap: 6px;">
          <button type="button" class="rd-note-jump" onclick="jumpToReadingNote('${note.id}')" title="Jump to this spot">
            ${escapeLibraryHtml(note.locLabel || 'Note')} ↗
          </button>
          <button type="button" class="rd-note-del" onclick="deleteReadingNote('${note.id}')" aria-label="Delete item">×</button>
        </div>
        ${hasQuote ? `<blockquote class="rd-note-quote">“${escapeLibraryHtml(note.quote)}”</blockquote>` : ''}
        ${hasText ? `<div class="rd-note-body" dir="auto">${escapeLibraryHtml(note.text)}</div>` : ''}
      </div>
    `;
  }).join('');
}

function refreshNotesSidebarDom() {
  const bookId = tacticalLibraryState.activeBookId;
  if (!bookId) return;
  const list = tacticalLibraryState.notesByBook[bookId] || [];
  const listEl = document.getElementById('rd-notes-list');
  const countEl = document.getElementById('rd-notes-count');
  const toggleBtn = document.getElementById('rd-notes-toggle-btn');
  const copyBtn = document.getElementById('rd-notes-copy-btn');
  if (listEl) listEl.innerHTML = renderReadingNotesListHTML(bookId);
  if (countEl) countEl.textContent = String(list.length);
  if (toggleBtn) toggleBtn.textContent = list.length ? `Notes (${list.length})` : 'Notes';
  if (copyBtn) copyBtn.hidden = list.length === 0;
}

function toggleReaderNotes(force) {
  tacticalLibraryState.notesOpen = typeof force === 'boolean' ? force : !tacticalLibraryState.notesOpen;
  const sb = document.getElementById('rd-notes-sidebar');
  const btn = document.getElementById('rd-notes-toggle-btn');
  if (sb) sb.classList.toggle('is-open', tacticalLibraryState.notesOpen);
  if (btn) btn.classList.toggle('is-active', tacticalLibraryState.notesOpen);
  setTimeout(() => {
    if (tacticalLibraryState.readerType === 'epub') resizeEpubRenditionSafely();
    if (tacticalLibraryState.readerType === 'pdf' && tacticalLibraryState.pdfDoc) {
      queuePdfRenderPage(tacticalLibraryState.pdfPageNum);
    }
  }, 80);
}

async function handleAddReadingNote(e) {
  e.preventDefault();
  const bookId = tacticalLibraryState.activeBookId;
  if (!bookId) return;
  const input = document.getElementById('rd-note-input');
  const text = String(input?.value || tacticalLibraryState.noteDraft || '').trim();
  const pq = tacticalLibraryState.pendingQuote;
  if (!text && !pq) return;

  const liveBook = tacticalLibraryState.books.find((b) => b.id === bookId);
  const pct = tacticalLibraryState.readerType === 'pdf'
    ? Math.round((tacticalLibraryState.pdfPageNum / Math.max(1, tacticalLibraryState.pdfNumPages)) * 100)
    : (liveBook ? bookProgressPercent(liveBook) : 0);

  const note = {
    id: `note-${Date.now().toString(36)}`,
    kind: pq ? 'highlight' : 'note',
    quote: pq ? pq.quote : '',
    text,
    color: pq ? pq.color : 'sand',
    locLabel: pq?.locLabel || getCurrentNoteLocationLabel(),
    page: pq?.page ?? (tacticalLibraryState.readerType === 'pdf' ? tacticalLibraryState.pdfPageNum : null),
    pct: pq?.pct ?? pct,
    cfi: pq?.cfi || (tacticalLibraryState.readerType === 'epub' ? (tacticalLibraryState.epubCurrentCfi || null) : null),
    cfiRange: pq?.cfiRange || null,
    rects: pq?.rects || [],
    createdAt: new Date().toISOString()
  };

  if (!Array.isArray(tacticalLibraryState.notesByBook[bookId])) {
    tacticalLibraryState.notesByBook[bookId] = [];
  }
  tacticalLibraryState.notesByBook[bookId].unshift(note);
  tacticalLibraryState.noteDraft = '';
  tacticalLibraryState.pendingQuote = null;
  if (input) input.value = '';
  renderPendingQuotePreviewDom();
  persistNotesLocal();

  if (note.rects?.length && tacticalLibraryState.readerType === 'pdf') {
    renderPdfHighlightsOverlay(tacticalLibraryState.pdfPageNum);
  }
  if (note.cfiRange && tacticalLibraryState.readerType === 'epub') {
    applySingleEpubHighlight(note);
  }

  refreshNotesSidebarDom();
  renderCompletionRailMarkers();
  syncBookNotesToServer(bookId);
}

function deleteReadingNote(noteId) {
  const bookId = tacticalLibraryState.activeBookId;
  if (!bookId) return;
  const target = (tacticalLibraryState.notesByBook[bookId] || []).find((n) => n.id === noteId);
  tacticalLibraryState.notesByBook[bookId] = (tacticalLibraryState.notesByBook[bookId] || []).filter((n) => n.id !== noteId);
  persistNotesLocal();

  if (target?.cfiRange && tacticalLibraryState.epubRendition?.annotations) {
    try { tacticalLibraryState.epubRendition.annotations.remove(target.cfiRange, 'highlight'); } catch {}
  }
  if (tacticalLibraryState.readerType === 'pdf') {
    renderPdfHighlightsOverlay(tacticalLibraryState.pdfPageNum);
  }

  refreshNotesSidebarDom();
  renderCompletionRailMarkers();
  syncBookNotesToServer(bookId);
}

function jumpToReadingNote(noteId) {
  const bookId = tacticalLibraryState.activeBookId;
  if (!bookId) return;
  const note = (tacticalLibraryState.notesByBook[bookId] || []).find((n) => n.id === noteId);
  if (!note) return;
  if (tacticalLibraryState.readerType === 'pdf' && note.page) {
    queuePdfRenderPage(note.page);
  } else if (tacticalLibraryState.readerType === 'epub' && (note.cfiRange || note.cfi) && tacticalLibraryState.epubRendition) {
    try { tacticalLibraryState.epubRendition.display(note.cfiRange || note.cfi); } catch {}
  }
}

async function copyBookNotesMarkdown() {
  const book = tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.activeBookId);
  if (!book) return;
  const notes = tacticalLibraryState.notesByBook[book.id] || [];
  if (!notes.length) return;
  const lines = [`# ${book.title} — ${book.author || 'Unknown'}`, ''];
  notes.forEach((n) => {
    lines.push(`### ${n.locLabel || 'Passage'}`);
    if (n.quote) lines.push(`> ${n.quote}`);
    if (n.text) lines.push(n.text);
    lines.push('');
  });
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    updateLibraryReaderStatus(`Copied ${notes.length} notes & highlights as Markdown`);
  } catch {}
}

async function loadBookNotesFromServer(bookId) {
  if (!shouldUseLibraryServer() || !bookId) return;
  try {
    const resp = await fetch(`/api/library?action=notes&id=${encodeURIComponent(bookId)}`, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store'
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.ok && data.persisted && Array.isArray(data.notes)) {
      tacticalLibraryState.notesByBook[bookId] = data.notes;
      persistNotesLocal();
      refreshNotesSidebarDom();
      renderCompletionRailMarkers();
      if (tacticalLibraryState.readerType === 'pdf') renderPdfHighlightsOverlay(tacticalLibraryState.pdfPageNum);
      if (tacticalLibraryState.readerType === 'epub') applySavedEpubHighlights();
    }
  } catch {}
}

async function syncBookNotesToServer(bookId) {
  if (!shouldUseLibraryServer() || !bookId) return;
  try {
    await fetch('/api/library', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'notes-save',
        id: bookId,
        notes: tacticalLibraryState.notesByBook[bookId] || []
      })
    });
  } catch {}
}

// =========================================================================
// CUSTOM PDF.JS CANVAS + SELECTABLE TEXT LAYER + HIGHLIGHTS OVERLAY
// =========================================================================
function renderPdfHighlightsOverlay(pageNum) {
  const hlLayer = document.getElementById('axis-pdf-hl-layer');
  const bookId = tacticalLibraryState.activeBookId;
  if (!hlLayer || !bookId) return;
  const items = (tacticalLibraryState.notesByBook[bookId] || []).filter(
    (n) => Number(n.page) === Number(pageNum) && Array.isArray(n.rects) && n.rects.length > 0
  );
  hlLayer.innerHTML = items.map((item) => {
    const colorKey = HL_COLORS[item.color] ? item.color : 'sand';
    return item.rects.map((r) => `
      <div
        class="rd-pdf-hl-rect rd-hl-fill-${colorKey}"
        style="left:${(r.x * 100).toFixed(3)}%; top:${(r.y * 100).toFixed(3)}%; width:${(r.w * 100).toFixed(3)}%; height:${(r.h * 100).toFixed(3)}%;"
      ></div>
    `).join('');
  }).join('');
}

async function openPdfReader(content, book) {
  revokeLibraryPdfBlobUrl();
  tacticalLibraryState.pdfDataUri = String(content || '');
  const blob = base64ToPdfBlob(tacticalLibraryState.pdfDataUri);
  tacticalLibraryState.pdfBlobUrl = URL.createObjectURL(blob);

  const viewportArea = document.getElementById('true-reader-viewport-area');
  if (!viewportArea) return;

  updateLibraryReaderStatus('Loading PDF engine…');
  await injectPDFJSDependency();

  const bytes = await blob.arrayBuffer();
  const loadingTask = window.pdfjsLib.getDocument({ data: new Uint8Array(bytes) });
  const pdfDoc = await loadingTask.promise;
  tacticalLibraryState.pdfDoc = pdfDoc;
  tacticalLibraryState.pdfNumPages = Math.max(1, Number(pdfDoc.numPages || 1));

  const liveBook = tacticalLibraryState.books.find((b) => b.id === book.id) || book;
  if (Number(liveBook.totalPages) !== tacticalLibraryState.pdfNumPages) {
    const oldPct = bookProgressPercent(liveBook);
    liveBook.totalPages = tacticalLibraryState.pdfNumPages;
    liveBook.currPage = oldPct > 0
      ? Math.max(1, Math.min(tacticalLibraryState.pdfNumPages, Math.round((oldPct / 100) * tacticalLibraryState.pdfNumPages)))
      : 1;
    persistLibraryMeta();
  }

  tacticalLibraryState.pdfPageNum = Math.max(1, Math.min(tacticalLibraryState.pdfNumPages, Math.round(Number(liveBook.currPage || 1)) || 1));

  if (!tacticalLibraryState.coverMap[liveBook.id]) {
    renderPdfPage1CoverDataUri(pdfDoc).then(async (coverUri) => {
      if (coverUri) {
        tacticalLibraryState.coverMap[liveBook.id] = coverUri;
        liveBook.coverUrl = coverUri;
        await saveBookCoverToIDB(liveBook.id, coverUri);
      }
    });
  }

  viewportArea.innerHTML = `
    <div id="rd-pdf-scroll" class="rd-pdf-scroll">
      <div id="rd-pdf-stage" class="rd-pdf-stage">
        <canvas id="axis-pdf-canvas" class="rd-pdf-canvas"></canvas>
        <div id="axis-pdf-hl-layer" class="rd-pdf-hl-layer"></div>
        <div id="axis-pdf-text-layer" class="textLayer rd-pdf-text-layer"></div>
      </div>
    </div>
  `;

  const stage = document.getElementById('rd-pdf-stage');
  if (stage) {
    stage.addEventListener('mouseup', () => setTimeout(handlePdfTextSelectionUp, 15));
    stage.addEventListener('touchend', () => setTimeout(handlePdfTextSelectionUp, 80), { passive: true });
  }

  const scrollWrap = document.getElementById('rd-pdf-scroll');
  if (scrollWrap) {
    let sx = 0, sy = 0;
    scrollWrap.addEventListener('touchstart', (e) => {
      sx = e.changedTouches?.[0]?.screenX || 0;
      sy = e.changedTouches?.[0]?.screenY || 0;
    }, { passive: true });
    scrollWrap.addEventListener('touchend', (e) => {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return;
      const dx = (e.changedTouches?.[0]?.screenX || 0) - sx;
      const dy = (e.changedTouches?.[0]?.screenY || 0) - sy;
      if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.6) {
        navigateGenuineReader(dx < 0 ? 1 : -1);
      }
    }, { passive: true });
  }

  applyContrastVarsToDom();
  await renderPdfPageNow(tacticalLibraryState.pdfPageNum);
}

function queuePdfRenderPage(num) {
  const clamped = Math.max(1, Math.min(tacticalLibraryState.pdfNumPages, Math.round(Number(num) || 1)));
  hideSelectionToolbar();
  if (tacticalLibraryState.pdfRendering) {
    tacticalLibraryState.pdfPendingPage = clamped;
    return;
  }
  renderPdfPageNow(clamped);
}

async function renderPdfPageNow(pageNum) {
  const pdfDoc = tacticalLibraryState.pdfDoc;
  const stage = document.getElementById('rd-pdf-stage');
  const canvas = document.getElementById('axis-pdf-canvas');
  const textLayer = document.getElementById('axis-pdf-text-layer');
  const scrollWrap = document.getElementById('rd-pdf-scroll');
  if (!pdfDoc || !stage || !canvas || !scrollWrap) return;

  tacticalLibraryState.pdfRendering = true;
  tacticalLibraryState.pdfPageNum = pageNum;

  try {
    if (tacticalLibraryState.pdfTextRenderTask?.cancel) {
      try { tacticalLibraryState.pdfTextRenderTask.cancel(); } catch {}
      tacticalLibraryState.pdfTextRenderTask = null;
    }

    const page = await pdfDoc.getPage(pageNum);
    const baseVp = page.getViewport({ scale: 1 });
    const availW = Math.max(260, scrollWrap.clientWidth - 48);
    const availH = Math.max(300, scrollWrap.clientHeight - 32);
    const fitScale = Math.min(availW / baseVp.width, availH / baseVp.height);
    const cssScale = tacticalLibraryState.pdfFitWidth
      ? Math.min(availW / baseVp.width, 1.65) * tacticalLibraryState.pdfZoom
      : Math.max(0.5, fitScale * tacticalLibraryState.pdfZoom);

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssVp = page.getViewport({ scale: cssScale });
    const renderVp = page.getViewport({ scale: cssScale * dpr });

    const cssW = Math.round(cssVp.width);
    const cssH = Math.round(cssVp.height);

    stage.style.width = `${cssW}px`;
    stage.style.height = `${cssH}px`;
    stage.style.setProperty('--scale-factor', String(cssScale));

    canvas.width = Math.round(renderVp.width);
    canvas.height = Math.round(renderVp.height);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: renderVp }).promise;
    scrollWrap.scrollTop = 0;

    // Render selectable PDF.js text layer on top of canvas
    if (textLayer && typeof window.pdfjsLib?.renderTextLayer === 'function') {
      textLayer.innerHTML = '';
      textLayer.style.setProperty('--scale-factor', String(cssScale));
      try {
        const task = window.pdfjsLib.renderTextLayer({
          textContentSource: page.streamTextContent(),
          container: textLayer,
          viewport: cssVp,
          textDivs: []
        });
        tacticalLibraryState.pdfTextRenderTask = task;
        await task.promise;
      } catch {}
    }

    // Paint persistent highlights for this page
    renderPdfHighlightsOverlay(pageNum);

    // Persist exact PDF page progress WITHOUT ever auto-marking Finished!
    const liveBook = tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.activeBookId);
    if (liveBook) {
      liveBook.currPage = pageNum;
      liveBook.totalPages = tacticalLibraryState.pdfNumPages;
      persistLibraryMeta();

      const pct = bookProgressPercent(liveBook);
      updateReaderCompletionBarDom();
      updateLibraryReaderStatus(`PDF • Page ${pageNum} of ${tacticalLibraryState.pdfNumPages} (${pct}%)`);
      updateNoteLocationPreviewDom();

      if (pageNum > 1 && getCurrentReadingScoreV4() === 0) {
        setDailyReadingScore(5);
      }

      clearTimeout(epubProgressTimer);
      epubProgressTimer = setTimeout(() => syncBookProgressToServer(liveBook), 800);
    }
  } catch (err) {
    updateLibraryReaderStatus(`PDF render error: ${err?.message || 'failed'}`);
  } finally {
    tacticalLibraryState.pdfRendering = false;
    if (tacticalLibraryState.pdfPendingPage != null) {
      const next = tacticalLibraryState.pdfPendingPage;
      tacticalLibraryState.pdfPendingPage = null;
      renderPdfPageNow(next);
    }
  }
}

function adjustPdfZoom(delta) {
  tacticalLibraryState.pdfFitWidth = false;
  tacticalLibraryState.pdfZoom = Math.max(0.6, Math.min(2.4, Number((tacticalLibraryState.pdfZoom + delta).toFixed(2))));
  persistReaderPrefs();
  if (tacticalLibraryState.pdfDoc) queuePdfRenderPage(tacticalLibraryState.pdfPageNum);
}

function resetPdfFit() {
  tacticalLibraryState.pdfFitWidth = true;
  tacticalLibraryState.pdfZoom = 1.0;
  persistReaderPrefs();
  if (tacticalLibraryState.pdfDoc) queuePdfRenderPage(tacticalLibraryState.pdfPageNum);
}

// =========================================================================
// EPUB READER (BUNDLED JSZIP + EPUB.JS + TOC + SWIPE + HIGHLIGHTS + CFI)
// =========================================================================
function renderEpubTocListHTML() {
  const toc = tacticalLibraryState.epubToc || [];
  if (!toc.length) return '<div class="text-sm text-muted" style="padding: 8px 0;">No chapters detected.</div>';
  return toc.map((item, idx) => `
    <button type="button" class="rd-toc-item" onclick="jumpToEpubChapter(${idx})">
      ${escapeLibraryHtml(String(item.label || `Chapter ${idx + 1}`).trim())}
    </button>
  `).join('');
}

function toggleEpubToc(force) {
  tacticalLibraryState.tocOpen = typeof force === 'boolean' ? force : !tacticalLibraryState.tocOpen;
  const drawer = document.getElementById('lib-toc-drawer');
  if (drawer) drawer.classList.toggle('is-open', tacticalLibraryState.tocOpen);
}

function jumpToEpubChapter(idx) {
  const item = (tacticalLibraryState.epubToc || [])[idx];
  if (!item || !tacticalLibraryState.epubRendition) return;
  try {
    tacticalLibraryState.epubRendition.display(item.href);
    toggleEpubToc(false);
  } catch {}
}

function applySingleEpubHighlight(note) {
  const rendition = tacticalLibraryState.epubRendition;
  if (!rendition?.annotations || !note?.cfiRange) return;
  const color = HL_COLORS[note.color] || HL_COLORS.sand;
  try {
    rendition.annotations.highlight(
      note.cfiRange,
      { noteId: note.id },
      () => {
        if (!tacticalLibraryState.notesOpen) toggleReaderNotes(true);
      },
      'rd-epub-hl',
      { fill: color.hex, 'fill-opacity': '0.32', 'mix-blend-mode': 'normal' }
    );
  } catch {}
}

function applySavedEpubHighlights() {
  const bookId = tacticalLibraryState.activeBookId;
  if (!bookId || !tacticalLibraryState.epubRendition) return;
  const list = tacticalLibraryState.notesByBook[bookId] || [];
  list.forEach((n) => {
    if (n.cfiRange) applySingleEpubHighlight(n);
  });
}

async function openEpubReader(content, book) {
  updateLibraryReaderStatus('Starting EPUB engine…');
  await injectEPUBJSDependency();
  if (typeof window.ePub === 'undefined') throw new Error('EPUB engine unavailable');

  const viewportArea = document.getElementById('true-reader-viewport-area');
  if (!viewportArea) return;
  viewportArea.innerHTML = `<div id="genuine-epub-render-target" class="rd-epub-stage"></div>`;

  if (tacticalLibraryState.epubBookInstance) {
    try { tacticalLibraryState.epubBookInstance.destroy(); } catch {}
  }

  const safeBuffer = content instanceof ArrayBuffer ? content.slice(0) : content;
  const epubBook = window.ePub(safeBuffer);
  tacticalLibraryState.epubBookInstance = epubBook;

  const rendition = epubBook.renderTo('genuine-epub-render-target', {
    width: '100%',
    height: '100%',
    flow: 'paginated',
    spread: 'none',
    allowScriptedContent: false
  });
  tacticalLibraryState.epubRendition = rendition;

  rendition.themes.register('axis_dark', {
    body: { background: '#070709 !important', color: '#ede8df !important', 'font-family': 'Inter, system-ui, sans-serif !important', 'line-height': '1.82 !important', padding: '18px 28px !important' },
    'p, li, div': { color: '#ede8df !important' },
    'h1, h2, h3, h4': { color: '#c89c64 !important' },
    a: { color: '#c89c64 !important' },
    '::selection': { background: 'rgba(200, 156, 100, 0.36) !important' }
  });
  rendition.themes.register('axis_oled', {
    body: { background: '#000000 !important', color: '#e6e1d8 !important', 'font-family': 'Inter, system-ui, sans-serif !important', 'line-height': '1.82 !important', padding: '18px 28px !important' },
    'p, li, div': { color: '#e6e1d8 !important' },
    'h1, h2, h3, h4': { color: '#c89c64 !important' },
    a: { color: '#c89c64 !important' },
    '::selection': { background: 'rgba(200, 156, 100, 0.36) !important' }
  });
  rendition.themes.register('axis_sepia', {
    body: { background: '#f2e6cf !important', color: '#2f2214 !important', 'font-family': 'Georgia, serif !important', 'line-height': '1.85 !important', padding: '18px 28px !important' },
    'h1, h2, h3, h4': { color: '#7a4f23 !important' },
    '::selection': { background: 'rgba(200, 156, 100, 0.42) !important' }
  });
  rendition.themes.register('axis_light', {
    body: { background: '#faf8f5 !important', color: '#171717 !important', 'font-family': 'Inter, system-ui, sans-serif !important', 'line-height': '1.82 !important', padding: '18px 28px !important' },
    'h1, h2, h3, h4': { color: '#7c5b2e !important' },
    '::selection': { background: 'rgba(200, 156, 100, 0.38) !important' }
  });

  rendition.themes.select(tacticalLibraryState.currentTheme);
  rendition.themes.fontSize(`${tacticalLibraryState.epubFontSize}%`);
  rendition.on('keydown', (e) => handleLibraryKeydown(e));

  // Real EPUB Text Selection & Highlighting!
  rendition.on('selected', (cfiRange, contents) => {
    try {
      const sel = contents?.window?.getSelection();
      const quote = String(sel?.toString() || '').replace(/\s+/g, ' ').trim();
      if (!quote || quote.length < 2) return;
      const range = sel.getRangeAt(0);
      const innerRect = range.getBoundingClientRect();
      const iframe = document.querySelector('#genuine-epub-render-target iframe');
      const frameRect = iframe ? iframe.getBoundingClientRect() : { left: 200, top: 200 };
      const liveBook = tacticalLibraryState.books.find((b) => b.id === book.id) || book;
      const pct = bookProgressPercent(liveBook);

      tacticalLibraryState.activeSelection = {
        type: 'epub',
        quote,
        page: null,
        pct,
        locLabel: getCurrentNoteLocationLabel(),
        cfi: cfiRange,
        cfiRange,
        rects: [],
        contents
      };

      positionSelectionToolbar(
        frameRect.left + innerRect.left + innerRect.width / 2,
        frameRect.top + innerRect.top
      );
    } catch {}
  });

  let touchStartX = 0, touchStartY = 0;
  rendition.on('touchstart', (e) => {
    touchStartX = e.changedTouches?.[0]?.screenX || 0;
    touchStartY = e.changedTouches?.[0]?.screenY || 0;
  });
  rendition.on('touchend', (e) => {
    const dx = (e.changedTouches?.[0]?.screenX || 0) - touchStartX;
    const dy = (e.changedTouches?.[0]?.screenY || 0) - touchStartY;
    if (Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      navigateGenuineReader(dx < 0 ? 1 : -1);
    }
  });

  epubBook.loaded.navigation.then((nav) => {
    const flat = [];
    const walk = (items = []) => {
      for (const item of items) {
        if (item?.href) flat.push({ label: item.label || 'Section', href: item.href });
        if (Array.isArray(item?.subitems) && item.subitems.length) walk(item.subitems);
      }
    };
    walk(nav?.toc || []);
    tacticalLibraryState.epubToc = flat;
    const tocList = document.getElementById('lib-toc-list');
    if (tocList) tocList.innerHTML = renderEpubTocListHTML();
  }).catch(() => {});

  if (!tacticalLibraryState.coverMap[book.id]) {
    epubBook.coverUrl().then((url) => compressCoverUrlToDataUri(url)).then(async (dataUri) => {
      if (dataUri) {
        tacticalLibraryState.coverMap[book.id] = dataUri;
        const live = tacticalLibraryState.books.find((b) => b.id === book.id);
        if (live) live.coverUrl = dataUri;
        await saveBookCoverToIDB(book.id, dataUri);
      }
    }).catch(() => {});
  }

  await rendition.display(book.locationCfi || undefined);
  applySavedEpubHighlights();
  applyContrastVarsToDom();

  const bookKey = `epub-loc:${book.id}`;
  (async () => {
    try {
      const storedLocations = localStorage.getItem(bookKey);
      if (storedLocations) epubBook.locations.load(storedLocations);
      else {
        await epubBook.locations.generate(1400);
        try { localStorage.setItem(bookKey, epubBook.locations.save()); } catch {}
      }
    } catch {}
  })();

  let pageTurns = 0;
  const bookId = book.id;
  rendition.on('relocated', (location) => {
    try {
      hideSelectionToolbar();
      const cfi = location?.start?.cfi;
      if (!cfi) return;
      tacticalLibraryState.epubCurrentCfi = cfi;
      const href = String(location?.start?.href || '');
      const matchedChap = (tacticalLibraryState.epubToc || []).find((c) => href && c.href.includes(href.split('#')[0]));
      tacticalLibraryState.epubCurrentChapter = matchedChap ? String(matchedChap.label || '').trim() : '';

      // Update reading position WITHOUT ever auto-marking Finished!
      const liveBook = tacticalLibraryState.books.find((b) => b.id === bookId) || book;
      liveBook.locationCfi = cfi;
      if (epubBook.locations?.length()) {
        const pct = Math.min(100, Math.max(0, Math.round(epubBook.locations.percentageFromCfi(cfi) * 100)));
        liveBook.currPage = pct;
        liveBook.totalPages = 100;
      } else if (location?.atEnd) {
        liveBook.currPage = 100;
        liveBook.totalPages = 100;
      }
      persistLibraryMeta();

      const pctNow = bookProgressPercent(liveBook);
      updateReaderCompletionBarDom();
      updateLibraryReaderStatus(tacticalLibraryState.epubCurrentChapter ? `${tacticalLibraryState.epubCurrentChapter} • ${pctNow}%` : `EPUB • ${pctNow}%`);
      updateNoteLocationPreviewDom();

      pageTurns += 1;
      if (pageTurns === 3 && getCurrentReadingScoreV4() === 0) setDailyReadingScore(5);

      clearTimeout(epubProgressTimer);
      epubProgressTimer = setTimeout(() => syncBookProgressToServer(liveBook), 900);
    } catch {}
  });

  updateReaderCompletionBarDom();
  updateLibraryReaderStatus(`EPUB • ${bookProgressPercent(book)}%`);
  updateNoteLocationPreviewDom();
}

// =========================================================================
// UNIFIED READER CONTROLS
// =========================================================================
function scaleEPUBFontSize(dir) {
  tacticalLibraryState.epubFontSize = Math.max(80, Math.min(180, tacticalLibraryState.epubFontSize + (Number(dir || 0) * 10)));
  persistReaderPrefs();
  if (tacticalLibraryState.epubRendition) {
    tacticalLibraryState.epubRendition.themes.fontSize(`${tacticalLibraryState.epubFontSize}%`);
  }
  const label = document.getElementById('axis-epub-font-label');
  if (label) label.textContent = `${tacticalLibraryState.epubFontSize}%`;
}

function navigateGenuineReader(dir) {
  if (!tacticalLibraryState.activeBookId) return;
  hideSelectionToolbar();
  if (tacticalLibraryState.readerType === 'epub' && tacticalLibraryState.epubRendition) {
    if (dir > 0) tacticalLibraryState.epubRendition.next();
    else tacticalLibraryState.epubRendition.prev();
  } else if (tacticalLibraryState.readerType === 'pdf' && tacticalLibraryState.pdfDoc) {
    queuePdfRenderPage(tacticalLibraryState.pdfPageNum + (dir > 0 ? 1 : -1));
  }
}

function scrubReaderPosition(val) {
  if (tacticalLibraryState.readerType === 'pdf') {
    queuePdfRenderPage(Number(val || 1));
    return;
  }
  const pct = Math.max(0, Math.min(100, Number(val || 0))) / 100;
  if (!tacticalLibraryState.epubBookInstance || !tacticalLibraryState.epubRendition) return;
  try {
    if (tacticalLibraryState.epubBookInstance.locations?.length()) {
      const cfi = tacticalLibraryState.epubBookInstance.locations.cfiFromPercentage(pct);
      if (cfi) tacticalLibraryState.epubRendition.display(cfi);
    }
  } catch {}
}

function toggleReaderFullscreen() {
  libraryFullscreen = !libraryFullscreen;
  const modal = document.getElementById('axis-reader-modal');
  const win = modal?.querySelector('.rd-reader-window');
  const fullBtn = document.getElementById('lib-fullscreen-btn');
  if (modal) modal.classList.toggle('is-fullscreen', libraryFullscreen);
  if (win) win.classList.toggle('is-fullscreen', libraryFullscreen);
  if (fullBtn) fullBtn.textContent = libraryFullscreen ? 'Exit Full' : 'Full';
  document.body.style.overflow = 'hidden';
  setTimeout(() => {
    if (tacticalLibraryState.readerType === 'epub') resizeEpubRenditionSafely();
    if (tacticalLibraryState.readerType === 'pdf' && tacticalLibraryState.pdfDoc) {
      queuePdfRenderPage(tacticalLibraryState.pdfPageNum);
    }
  }, 60);
}

function handleReaderBackdropClick(e) {
  if (e.target && e.target.id === 'axis-reader-modal') closeTrueInlineReader();
}

function openPdfInNewTab() {
  const target = tacticalLibraryState.pdfBlobUrl || tacticalLibraryState.pdfDataUri;
  if (target) window.open(target, '_blank', 'noopener,noreferrer');
}

function closeTrueInlineReader() {
  clearTimeout(epubProgressTimer);
  const closingBook = tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.activeBookId);
  if (closingBook) syncBookProgressToServer(closingBook);

  tacticalLibraryState.activeBookId = null;
  tacticalLibraryState.readerType = null;
  tacticalLibraryState.tocOpen = false;
  tacticalLibraryState.displayMenuOpen = false;
  tacticalLibraryState.aiOpen = false;
  tacticalLibraryState.aiContext = null;
  tacticalLibraryState.aiResult = null;
  tacticalLibraryState.pendingQuote = null;
  tacticalLibraryState.activeSelection = null;
  tacticalLibraryState.epubToc = [];
  tacticalLibraryState.epubCurrentCfi = null;
  tacticalLibraryState.epubCurrentChapter = '';
  tacticalLibraryState.pdfDoc = null;
  tacticalLibraryState.readerStatus = 'READY';
  tacticalLibraryState.pdfDataUri = null;
  libraryFullscreen = false;
  revokeLibraryPdfBlobUrl();
  document.body.style.overflow = '';

  if (tacticalLibraryState.epubBookInstance) {
    try { tacticalLibraryState.epubBookInstance.destroy(); } catch {}
  }
  tacticalLibraryState.epubBookInstance = null;
  tacticalLibraryState.epubRendition = null;
  renderLibraryView();
}

function revokeLibraryPdfBlobUrl() {
  if (!tacticalLibraryState.pdfBlobUrl) return;
  try { URL.revokeObjectURL(tacticalLibraryState.pdfBlobUrl); } catch {}
  tacticalLibraryState.pdfBlobUrl = '';
}

function updateLibraryReaderStatus(text) {
  tacticalLibraryState.readerStatus = String(text || 'READY');
  const statusEl = document.getElementById('reader-telemetry-status');
  if (statusEl) statusEl.textContent = tacticalLibraryState.readerStatus;
}

// =========================================================================
// LAUNCH READER + DIRECT DOWNLOAD + UPLOAD + METADATA + EDIT + DELETE
// =========================================================================
async function executeTrueInlineReader(bookId) {
  const book = tacticalLibraryState.books.find((item) => item.id === bookId);
  if (!book) return;

  tacticalLibraryState.activeBookId = bookId;
  tacticalLibraryState.readerType = book.type;
  tacticalLibraryState.tocOpen = false;
  tacticalLibraryState.displayMenuOpen = false;
  tacticalLibraryState.aiOpen = false;
  tacticalLibraryState.aiContext = null;
  tacticalLibraryState.aiResult = null;
  tacticalLibraryState.pendingQuote = null;
  tacticalLibraryState.activeSelection = null;
  tacticalLibraryState.epubToc = [];
  tacticalLibraryState.pdfPageNum = Math.max(1, Math.round(Number(book.currPage || 1)) || 1);
  tacticalLibraryState.pdfNumPages = Math.max(1, Math.round(Number(book.totalPages || 100)) || 100);
  const existingNotes = tacticalLibraryState.notesByBook[bookId] || [];
  tacticalLibraryState.notesOpen = window.innerWidth >= 1024 && existingNotes.length > 0;
  tacticalLibraryState.readerStatus = 'Opening book…';

  renderReaderModalPortal(true);
  updateReaderCompletionBarDom();
  document.body.style.overflow = 'hidden';
  loadBookNotesFromServer(bookId);

  const viewportArea = document.getElementById('true-reader-viewport-area');
  if (viewportArea) {
    viewportArea.innerHTML = `<div class="font-mono text-muted" style="padding: 36px;">Loading ${escapeLibraryHtml(book.title)}…</div>`;
  }

  try {
    let content = await getBookBinaryFromIDB(bookId);
    if (!content && shouldUseLibraryServer()) {
      updateLibraryReaderStatus('Downloading from cloud storage…');
      content = await downloadLibraryBinaryDirectOrFallback(book);
      if (content && tacticalLibraryState.idbReady) {
        try { await saveBookBinaryToIDB(bookId, content); } catch {}
      }
    }

    if (!content) throw new Error('Book file missing locally and on server. Re-upload to restore.');

    if (book.type === 'pdf') {
      await openPdfReader(content, book);
      return;
    }
    await openEpubReader(content, book);
  } catch (err) {
    if (viewportArea) {
      viewportArea.innerHTML = `<div class="font-mono" style="padding: 36px; color: var(--hud-critical); line-height: 1.7;">⚠️ ${escapeLibraryHtml(err?.message || 'Reader failed')}</div>`;
    }
    updateLibraryReaderStatus(err?.message || 'Reader failed');
  }
}

async function downloadLibraryBinaryDirectOrFallback(book) {
  try {
    const urlResp = await fetch(`/api/library?action=fileurl&id=${encodeURIComponent(book.id)}`, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store'
    });
    const urlData = await urlResp.json().catch(() => ({}));
    if (urlResp.ok && urlData.ok && urlData.url) {
      const binResp = await fetch(urlData.url);
      if (binResp.ok) {
        const ab = await binResp.arrayBuffer();
        return book.type === 'pdf'
          ? `data:application/pdf;base64,${arrayBufferToBase64(ab)}`
          : ab;
      }
    }
  } catch {}

  const fileData = await fetchLibraryBinaryFromServer(book.id);
  if (!fileData?.binaryBase64) return null;
  return book.type === 'pdf'
    ? `data:${fileData.contentType || 'application/pdf'};base64,${fileData.binaryBase64}`
    : base64ToArrayBuffer(fileData.binaryBase64);
}

function handleLibraryDragOver(e) {
  e.preventDefault();
  document.getElementById('lib-dropzone')?.classList.add('is-dragover');
}

function handleLibraryDragLeave() {
  document.getElementById('lib-dropzone')?.classList.remove('is-dragover');
}

function handleLibraryDrop(e) {
  e.preventDefault();
  document.getElementById('lib-dropzone')?.classList.remove('is-dragover');
  const file = e.dataTransfer?.files?.[0];
  const input = document.getElementById('lib-auto-file');
  if (!file || !input) return;
  try {
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    executeInstantMetadataExtraction(input);
  } catch {}
}

function formatFileSize(bytes) {
  const mb = Number(bytes || 0) / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(Number(bytes || 0) / 1024))} KB`;
}

function updateCoverPreviewBox(dataUri) {
  const box = document.getElementById('lib-cover-preview-box');
  if (box && dataUri) {
    box.innerHTML = `<img src="${dataUri}" alt="Cover preview" />`;
  }
}

function executeInstantMetadataExtraction(inputEl) {
  const file = inputEl?.files?.[0];
  if (!file) return;

  const isPdf = file.name.toLowerCase().endsWith('.pdf');
  const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[_━-]+/g, ' ').replace(/\s+/g, ' ').trim();

  tacticalLibraryState.draftTitle = cleanName;
  tacticalLibraryState.draftAuthor = isPdf ? 'PDF Document' : '';
  tacticalLibraryState.draftTotalPages = 100;
  tacticalLibraryState.draftFileSizeLabel = `${formatFileSize(file.size)} • ${isPdf ? 'PDF' : 'EPUB'}`;
  tacticalLibraryState.activeExtractedCover = null;

  const titleEl = document.getElementById('lib-draft-title');
  const authorEl = document.getElementById('lib-draft-author');
  const sizeEl = document.getElementById('lib-file-size-label');
  if (titleEl) titleEl.value = cleanName;
  if (authorEl) authorEl.value = tacticalLibraryState.draftAuthor;
  if (sizeEl) sizeEl.textContent = tacticalLibraryState.draftFileSizeLabel;

  if (isPdf) {
    injectPDFJSDependency().then(() => {
      const reader = new FileReader();
      reader.onload = async function (event) {
        try {
          const pdfDoc = await window.pdfjsLib.getDocument({ data: new Uint8Array(event.target.result) }).promise;
          tacticalLibraryState.draftTotalPages = Math.max(1, Number(pdfDoc.numPages || 1));
          const sEl = document.getElementById('lib-file-size-label');
          if (sEl) sEl.textContent = `${formatFileSize(file.size)} • PDF • ${tacticalLibraryState.draftTotalPages} pages`;
          const meta = await pdfDoc.getMetadata().catch(() => null);
          if (meta?.info?.Title) {
            tacticalLibraryState.draftTitle = String(meta.info.Title).trim();
            const tEl = document.getElementById('lib-draft-title');
            if (tEl) tEl.value = tacticalLibraryState.draftTitle;
          }
          if (meta?.info?.Author) {
            tacticalLibraryState.draftAuthor = String(meta.info.Author).trim();
            const aEl = document.getElementById('lib-draft-author');
            if (aEl) aEl.value = tacticalLibraryState.draftAuthor;
          }
          const coverUri = await renderPdfPage1CoverDataUri(pdfDoc);
          if (coverUri) {
            tacticalLibraryState.activeExtractedCover = coverUri;
            updateCoverPreviewBox(coverUri);
          }
          try { await pdfDoc.destroy(); } catch {}
        } catch {}
      };
      reader.readAsArrayBuffer(file);
    }).catch(() => {});
    return;
  }

  injectEPUBJSDependency().then(() => {
    if (typeof window.ePub === 'undefined') return;
    const reader = new FileReader();
    reader.onload = async function (event) {
      let tempBook = null;
      try {
        tempBook = window.ePub(event.target.result.slice(0));
        const [metaRes, coverRes] = await Promise.allSettled([
          tempBook.loaded.metadata,
          tempBook.coverUrl().then((url) => compressCoverUrlToDataUri(url))
        ]);
        const meta = metaRes.status === 'fulfilled' ? metaRes.value : null;
        if (meta?.title) {
          tacticalLibraryState.draftTitle = String(meta.title).trim();
          const tEl = document.getElementById('lib-draft-title');
          if (tEl) tEl.value = tacticalLibraryState.draftTitle;
        }
        if (meta?.creator) {
          tacticalLibraryState.draftAuthor = String(meta.creator).trim();
          const aEl = document.getElementById('lib-draft-author');
          if (aEl) aEl.value = tacticalLibraryState.draftAuthor;
        }
        if (coverRes.status === 'fulfilled' && coverRes.value) {
          tacticalLibraryState.activeExtractedCover = coverRes.value;
          updateCoverPreviewBox(coverRes.value);
        }
        await Promise.allSettled([tempBook.loaded.navigation, tempBook.loaded.spine]);
      } catch {}
      finally {
        if (tempBook) setTimeout(() => { try { tempBook.destroy(); } catch {} }, 150);
      }
    };
    reader.readAsArrayBuffer(file);
  }).catch(() => {});
}

async function handleAutonomousLibraryDeposit(e) {
  e.preventDefault();
  if (tacticalLibraryState.isUploading) return;

  const fileInput = document.getElementById('lib-auto-file');
  const file = fileInput?.files?.[0];
  const carryForward = !!document.getElementById('lib-auto-carry')?.checked;
  if (!file) return;

  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.pdf') && !lower.endsWith('.epub')) {
    tacticalLibraryState.lastError = 'Only PDF and EPUB files are supported.';
    renderLibraryView();
    return;
  }

  const isPdf = lower.endsWith('.pdf');
  const fileType = isPdf ? 'pdf' : 'epub';
  const mimeType = isPdf ? 'application/pdf' : 'application/epub+zip';
  const bookId = `lib-${Date.now()}`;
  const titleText = String(document.getElementById('lib-draft-title')?.value || tacticalLibraryState.draftTitle || file.name.replace(/\.[^/.]+$/, '')).trim();
  const authorText = String(document.getElementById('lib-draft-author')?.value || tacticalLibraryState.draftAuthor || 'Unknown').trim() || 'Unknown';
  const totalPages = isPdf ? Math.max(1, Number(tacticalLibraryState.draftTotalPages || 100)) : 100;

  tacticalLibraryState.isUploading = true;
  tacticalLibraryState.uploadStatus = 'Saving locally…';
  tacticalLibraryState.lastError = '';
  window.axisPendingLibraryMutation = true;
  const btn = document.getElementById('lib-commit-btn');
  if (btn) { btn.disabled = true; btn.textContent = tacticalLibraryState.uploadStatus; }

  try {
    const binaryPayload = await readFileForLibrary(file, fileType);
    if (tacticalLibraryState.idbReady) {
      try { await saveBookBinaryToIDB(bookId, binaryPayload); } catch {}
      if (tacticalLibraryState.activeExtractedCover) {
        await saveBookCoverToIDB(bookId, tacticalLibraryState.activeExtractedCover);
        tacticalLibraryState.coverMap[bookId] = tacticalLibraryState.activeExtractedCover;
      }
    }

    const metaRecord = {
      id: bookId,
      title: titleText,
      author: authorText,
      type: fileType,
      currPage: 0,
      totalPages,
      locationCfi: null,
      carryForward,
      coverUrl: tacticalLibraryState.activeExtractedCover,
      created_at: new Date().toISOString()
    };

    tacticalLibraryState.books.unshift(metaRecord);
    persistLibraryMeta();

    if (shouldUseLibraryServer()) {
      try {
        if (btn) btn.textContent = 'Uploading to cloud…';
        let uploadedViaSigned = false;
        try {
          const signResp = await fetch('/api/library', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'upload-url', id: bookId, bookType: fileType })
          });
          const signData = await signResp.json().catch(() => ({}));
          if (signResp.ok && signData.ok && signData.signedUploadUrl) {
            const putResp = await fetch(signData.signedUploadUrl, {
              method: 'PUT',
              headers: { 'Content-Type': mimeType, 'x-upsert': 'true' },
              body: file
            });
            if (!putResp.ok) throw new Error(`Storage PUT HTTP ${putResp.status}`);

            const regResp = await fetch('/api/library', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'register',
                id: bookId,
                title: titleText,
                author: authorText,
                bookType: fileType,
                storagePath: signData.storagePath,
                currPage: 0,
                totalPages,
                carryForward
              })
            });
            const regData = await regResp.json().catch(() => ({}));
            if (!regResp.ok || !regData.ok) throw new Error(regData.error || `Register HTTP ${regResp.status}`);
            uploadedViaSigned = true;
          }
        } catch (signedErr) {
          if (file.size > 3.1 * 1024 * 1024) {
            throw new Error(`Cloud upload failed for ${formatFileSize(file.size)} file: ${signedErr.message}`);
          }
        }

        if (!uploadedViaSigned) {
          const binaryBase64 = fileType === 'pdf' ? String(binaryPayload) : arrayBufferToBase64(binaryPayload);
          const resp = await fetch('/api/library', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: bookId,
              title: titleText,
              author: authorText,
              bookType: fileType,
              currPage: 0,
              totalPages,
              carryForward,
              binaryBase64,
              mimeType
            })
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        }
        tacticalLibraryState.syncMode = 'server';
        tacticalLibraryState.lastError = '';
      } catch (err) {
        tacticalLibraryState.syncMode = 'local';
        tacticalLibraryState.lastError = err.message || 'Saved locally (cloud sync failed)';
      }
    }

    tacticalLibraryState.uploadModalOpen = false;
    tacticalLibraryState.activeExtractedCover = null;
    tacticalLibraryState.draftTitle = '';
    tacticalLibraryState.draftAuthor = '';
    tacticalLibraryState.draftTotalPages = 100;
    tacticalLibraryState.draftFileSizeLabel = '';
    if (typeof refreshCoreView === 'function') refreshCoreView();
  } catch (err) {
    tacticalLibraryState.lastError = err?.message || 'Library upload failed';
  } finally {
    tacticalLibraryState.isUploading = false;
    tacticalLibraryState.uploadStatus = '';
    window.axisPendingLibraryMutation = false;
    renderLibraryView();
  }
}

async function handleSaveBookEdit(e, bookId) {
  e.preventDefault();
  const book = tacticalLibraryState.books.find((b) => b.id === bookId);
  if (!book) return;

  const title = String(document.getElementById(`edit-title-${bookId}`)?.value || book.title).trim();
  const author = String(document.getElementById(`edit-author-${bookId}`)?.value || 'Unknown').trim() || 'Unknown';
  const totalPages = Math.max(1, parseInt(document.getElementById(`edit-total-${bookId}`)?.value || book.totalPages || 100, 10));
  const markDone = !!document.getElementById(`edit-done-${bookId}`)?.checked;
  let currPage = Math.max(0, parseInt(document.getElementById(`edit-curr-${bookId}`)?.value || 0, 10));
  currPage = Math.min(currPage, totalPages);

  book.title = title;
  book.author = author;
  book.totalPages = totalPages;
  book.currPage = currPage;
  book.carryForward = !markDone;
  tacticalLibraryState.editingBookId = null;
  persistLibraryMeta();
  renderLibraryView();

  if (shouldUseLibraryServer()) {
    window.axisPendingLibraryMutation = true;
    try {
      await fetch('/api/library', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rename', id: bookId, title, author, totalPages, carryForward: book.carryForward })
      });
      await fetch('/api/library', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'progress', id: bookId, currPage, totalPages, carryForward: book.carryForward, locationCfi: book.locationCfi || undefined })
      });
    } catch {}
    finally {
      window.axisPendingLibraryMutation = false;
    }
  }
}

async function purgeTacticalBook(bookId) {
  if (!confirm('Remove this book and delete its file from storage?')) return;

  tacticalLibraryState.books = tacticalLibraryState.books.filter((item) => item.id !== bookId);
  delete tacticalLibraryState.coverMap[bookId];
  delete tacticalLibraryState.notesByBook[bookId];
  tacticalLibraryState.editingBookId = null;
  persistLibraryMeta();
  persistNotesLocal();
  try { await deleteBookBinaryFromIDB(bookId); } catch {}
  try { localStorage.removeItem(`epub-loc:${bookId}`); } catch {}

  if (shouldUseLibraryServer()) {
    window.axisPendingLibraryMutation = true;
    try {
      await fetch('/api/library', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', id: bookId })
      });
    } catch {}
    finally {
      window.axisPendingLibraryMutation = false;
    }
  }

  if (tacticalLibraryState.activeBookId === bookId) closeTrueInlineReader();
  else renderLibraryView();
}

async function syncBookProgressToServer(book) {
  if (!shouldUseLibraryServer() || !book) return;
  window.axisPendingLibraryMutation = true;
  try {
    await fetch('/api/library', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'progress',
        id: book.id,
        currPage: book.currPage,
        totalPages: book.totalPages,
        locationCfi: book.locationCfi || undefined,
        carryForward: book.carryForward
      })
    });
  } catch {}
  finally {
    window.axisPendingLibraryMutation = false;
  }
}

// =========================================================================
// SYNC & BINARY HELPERS
// =========================================================================
function shouldUseLibraryServer() {
  return !!(window.axisAuthState?.authenticated && typeof supabaseClient !== 'undefined' && supabaseClient.mode === 'online');
}

async function loadLibraryFromServer({ silent = false } = {}) {
  if (!shouldUseLibraryServer()) {
    if (!tacticalLibraryState.activeBookId && !tacticalLibraryState.uploadModalOpen) renderLibraryView();
    return false;
  }
  try {
    const resp = await fetch('/api/library', { method: 'GET', credentials: 'same-origin', cache: 'no-store' });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    await applyLibraryServerRows(data.rows || [], { silent });
    return true;
  } catch (e) {
    tacticalLibraryState.syncMode = 'local';
    tacticalLibraryState.lastError = e.message || 'Failed to load library';
    if (!tacticalLibraryState.activeBookId && !tacticalLibraryState.uploadModalOpen) renderLibraryView();
    return false;
  }
}

async function applyLibraryServerRows(rows = [], { silent = false } = {}) {
  if (window.axisPendingLibraryMutation) return false;
  const existingById = new Map((tacticalLibraryState.books || []).map((b) => [b.id, b]));

  tacticalLibraryState.books = (Array.isArray(rows) ? rows : []).map((row) => {
    const prev = existingById.get(row.id);
    const rawTotal = Number(row.total_pages || 0);
    const totalPages = (rawTotal > 0 && rawTotal !== 150 && rawTotal !== 320) ? rawTotal : 100;
    const rawCurr = Number(row.curr_page || 0);
    const currPage = Math.min(totalPages, Math.max(0, Math.round(rawCurr)));
    const isReadingThis = tacticalLibraryState.activeBookId === row.id && prev;
    return {
      id: row.id,
      title: row.title,
      author: row.author,
      type: row.book_type,
      currPage: isReadingThis ? prev.currPage : currPage,
      totalPages: isReadingThis ? prev.totalPages : totalPages,
      locationCfi: (isReadingThis && prev.locationCfi) ? prev.locationCfi : (row.location_cfi || null),
      carryForward: isReadingThis ? prev.carryForward : (row.carry_forward !== false),
      storagePath: row.storage_path || '',
      coverUrl: tacticalLibraryState.coverMap[row.id] || prev?.coverUrl || null,
      created_at: row.created_at
    };
  });

  persistLibraryMeta();
  tacticalLibraryState.syncMode = 'server';
  tacticalLibraryState.lastError = '';

  if (!tacticalLibraryState.activeBookId && !tacticalLibraryState.editingBookId && !tacticalLibraryState.uploadModalOpen && !tacticalLibraryState.isUploading) {
    renderLibraryView();
  }
  return true;
}

async function manualLibrarySync() {
  await loadLibraryFromServer({ silent: false });
}

async function fetchLibraryBinaryFromServer(bookId) {
  const resp = await fetch(`/api/library?action=file&id=${encodeURIComponent(bookId)}`, { method: 'GET', credentials: 'same-origin', cache: 'no-store' });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
  return data;
}

function readFileForLibrary(file, fileType) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.onload = (event) => resolve(event.target.result);
    if (fileType === 'pdf') reader.readAsDataURL(file);
    else reader.readAsArrayBuffer(file);
  });
}

function arrayBufferToBase64(buffer) {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64) {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i += 1) bytes[i] = binaryString.charCodeAt(i);
  return bytes.buffer;
}

function base64ToPdfBlob(dataUrlOrBase64) {
  const match = String(dataUrlOrBase64 || '').match(/^data:([^;]+);base64,(.+)$/);
  const base64 = match ? match[2] : String(dataUrlOrBase64 || '');
  const mime = match ? match[1] : 'application/pdf';
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: mime });
}

function persistLibraryMeta() {
  try {
    const lean = (tacticalLibraryState.books || []).map(({ coverUrl, ...rest }) => rest);
    localStorage.setItem('axis_library_meta', JSON.stringify(lean));
  } catch {}
}

function escapeLibraryHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
