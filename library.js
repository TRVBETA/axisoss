/* ------------------------------------------
   AXIS // library.js (v69 — Readest Edition)
   - Minimalist Readest-style Cover Bookshelf Grid
   - Custom PDF.js HiDPI canvas reader (no Chrome PDF chrome!) + page-1 cover extraction
   - Bundled JSZip + EPUB.js reader with TOC drawer, CFI resume & swipe
   - Distraction-free VOID / SEPIA / LIGHT themes for BOTH EPUB and PDF
   - Live Reading Notes Sidebar with clickable page/CFI deep-links + Markdown export
   - Direct-to-Supabase Storage uploads/downloads (up to 100 MB) + V4 reading score link
   ------------------------------------------ */

let idbDatabase = null;
window.axisPendingLibraryMutation = false;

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

const LIBRARY_PREFS_KEY = 'axis_library_reader_prefs_v2';
const LIBRARY_NOTES_KEY = 'axis_library_notes_v1';
const savedReaderPrefs = safeParseLibraryLocal(LIBRARY_PREFS_KEY, {});

let tacticalLibraryState = {
  books: safeParseLibraryLocal('axis_library_meta', []),
  coverMap: {},
  notesByBook: safeParseLibraryLocal(LIBRARY_NOTES_KEY, {}),
  filter: 'active', // 'active' | 'done' | 'all'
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
  pdfDataUri: null,
  pdfBlobUrl: '',
  // Reader chrome state
  tocOpen: false,
  notesOpen: false,
  noteDraft: '',
  currentTheme: ['axis_dark', 'axis_sepia', 'axis_light'].includes(savedReaderPrefs.theme)
    ? savedReaderPrefs.theme
    : 'axis_dark',
  epubFontSize: Number(savedReaderPrefs.fontSize) >= 80 && Number(savedReaderPrefs.fontSize) <= 180
    ? Number(savedReaderPrefs.fontSize)
    : 105,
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

function persistReaderPrefs() {
  try {
    localStorage.setItem(LIBRARY_PREFS_KEY, JSON.stringify({
      theme: tacticalLibraryState.currentTheme,
      fontSize: tacticalLibraryState.epubFontSize,
      pdfZoom: tacticalLibraryState.pdfZoom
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
  window.addEventListener('resize', handleLibraryWindowResize);
}

function handleLibraryKeydown(e) {
  if (!tacticalLibraryState.activeBookId) return;
  const tag = (e.target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  if (e.key === 'Escape') {
    if (tacticalLibraryState.tocOpen) toggleEpubToc(false);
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

function isBookFinished(book) {
  const total = Math.max(1, Number(book.totalPages || 100));
  const curr = Math.max(0, Number(book.currPage || 0));
  return curr >= total || book.carryForward === false;
}

function bookProgressPercent(book) {
  const total = Math.max(1, Number(book.totalPages || 100));
  const curr = Math.max(0, Number(book.currPage || 0));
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
    ? 'Drop an EPUB or PDF onto your shelf. Covers, reading position, and notes sync across devices.'
    : tacticalLibraryState.filter === 'active'
      ? 'Everything in your active shelf is finished. Add a new book or view Finished.'
      : 'No finished books yet.';
  return `
    <div class="cockpit-card stack text-center" style="padding: 64px 28px; justify-content: center; align-items: center; min-height: 280px; gap: 16px;">
      <div class="font-mono text-muted" style="font-size: 0.9rem; letter-spacing: 0.16em;">${totalCount === 0 ? 'YOUR SHELF IS QUIET' : 'EMPTY VIEW'}</div>
      <div class="text-sm text-muted" style="max-width: 380px; line-height: 1.65;">${msg}</div>
      <button type="button" class="tactical-btn tactical-btn-primary" onclick="toggleLibraryUploadModal(true)">+ Add First Book</button>
    </div>
  `;
}

function renderShelfBookCardHTML(book) {
  const pct = bookProgressPercent(book);
  const finished = isBookFinished(book);
  const cover = tacticalLibraryState.coverMap[book.id] || (String(book.coverUrl || '').startsWith('data:image/') ? book.coverUrl : null);
  const notesCount = (tacticalLibraryState.notesByBook[book.id] || []).length;
  const isPdfPageMode = book.type === 'pdf' && Number(book.totalPages || 100) !== 100;
  const metaLabel = finished
    ? 'Done'
    : isPdfPageMode
      ? `p.${Math.round(Number(book.currPage || 0))}/${Math.round(Number(book.totalPages || 100))}`
      : `${pct}%`;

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
        ${notesCount > 0 ? `<span class="rd-notes-pill" title="${notesCount} notes">✎ ${notesCount}</span>` : ''}
        <button type="button" class="rd-more-btn" aria-label="Edit book" onclick="event.stopPropagation(); openEditBookModal('${book.id}')">⋯</button>
      </div>

      <div class="rd-book-meta" onclick="executeTrueInlineReader('${book.id}')">
        <div class="rd-book-title" title="${escapeLibraryHtml(book.title || 'Untitled')}">${escapeLibraryHtml(book.title || 'Untitled')}</div>
        <div class="rd-book-sub">
          <span class="rd-book-author">${escapeLibraryHtml(book.author || 'Unknown')}</span>
          <span class="rd-book-pct">${metaLabel}</span>
        </div>
        <div class="rd-progress-track">
          <div class="rd-progress-fill ${finished ? 'is-done' : ''}" style="width: ${pct}%;"></div>
        </div>
      </div>
    </article>
  `;
}

// =========================================================================
// PORTALS (Upload Modal, Edit Modal, Full Readest Reader — ALWAYS ABOVE HUD)
// =========================================================================
function renderLibraryPortals() {
  renderReaderModalPortal();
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
              <span>Keep in Reading shelf until finished</span>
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
// READEST-STYLE READER PORTAL (EPUB + CUSTOM PDF.JS + NOTES SIDEBAR)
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
}

function renderReaderModalHTML() {
  if (!tacticalLibraryState.activeBookId) return '';
  const activeBook = tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.activeBookId);
  if (!activeBook) return '';
  const isEpub = tacticalLibraryState.readerType === 'epub';
  const pct = bookProgressPercent(activeBook);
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

          <div class="row flex-wrap" style="gap: 6px; align-items: center; justify-content: flex-end;">
            <!-- Unified Reading Theme Dots (Works on BOTH EPUB & PDF!) -->
            <div class="rd-theme-group" title="Reading surface theme">
              <button data-axis-theme="axis_dark" type="button" class="rd-theme-dot rd-dot-dark ${tacticalLibraryState.currentTheme === 'axis_dark' ? 'is-active' : ''}" onclick="applyReaderTheme('axis_dark')" aria-label="Void dark theme"></button>
              <button data-axis-theme="axis_sepia" type="button" class="rd-theme-dot rd-dot-sepia ${tacticalLibraryState.currentTheme === 'axis_sepia' ? 'is-active' : ''}" onclick="applyReaderTheme('axis_sepia')" aria-label="Sepia paper theme"></button>
              <button data-axis-theme="axis_light" type="button" class="rd-theme-dot rd-dot-light ${tacticalLibraryState.currentTheme === 'axis_light' ? 'is-active' : ''}" onclick="applyReaderTheme('axis_light')" aria-label="Light paper theme"></button>
            </div>

            ${isEpub ? `
              <button type="button" class="rd-ghost-btn" onclick="scaleEPUBFontSize(-1)">A-</button>
              <span id="axis-epub-font-label" class="font-mono text-muted" style="font-size: 0.7rem;">${tacticalLibraryState.epubFontSize}%</span>
              <button type="button" class="rd-ghost-btn" onclick="scaleEPUBFontSize(1)">A+</button>
            ` : `
              <button type="button" class="rd-ghost-btn" onclick="adjustPdfZoom(-0.15)">−</button>
              <button type="button" class="rd-ghost-btn" onclick="resetPdfFit()">Fit</button>
              <button type="button" class="rd-ghost-btn" onclick="adjustPdfZoom(0.15)">+</button>
              <button type="button" class="rd-ghost-btn" onclick="openPdfInNewTab()" title="Open raw PDF in tab">↗</button>
            `}

            <button id="rd-notes-toggle-btn" type="button" class="rd-ghost-btn ${tacticalLibraryState.notesOpen ? 'is-active' : ''}" onclick="toggleReaderNotes()">
              Notes${notes.length ? ` (${notes.length})` : ''}
            </button>
            <button id="lib-fullscreen-btn" type="button" class="rd-ghost-btn" onclick="toggleReaderFullscreen()">${libraryFullscreen ? 'Exit Full' : 'Full'}</button>
          </div>
        </header>

        <!-- Main Reading Stage: Left TOC Drawer + Center Reading Canvas + Right Notes Sidebar -->
        <div class="rd-reader-workspace">
          <!-- Left Chapters Drawer (EPUB) -->
          <aside id="lib-toc-drawer" class="rd-toc-drawer ${tacticalLibraryState.tocOpen ? 'is-open' : ''}">
            <div class="row" style="justify-content: space-between; align-items: center; padding-bottom: 10px; border-bottom: 1px solid var(--line-soft);">
              <span class="axis-section-overline">Chapters</span>
              <button type="button" class="rd-ghost-btn" onclick="toggleEpubToc(false)">×</button>
            </div>
            <div id="lib-toc-list" class="rd-toc-list">${renderEpubTocListHTML()}</div>
          </aside>

          <!-- Center Reading Canvas -->
          <div id="true-reader-viewport-area" class="rd-viewport ${themeClass}">
            <div class="font-mono text-muted" style="padding: 36px;">Opening book…</div>
          </div>

          <!-- Right Reading Notes Sidebar (Readest Style) -->
          <aside id="rd-notes-sidebar" class="rd-notes-sidebar ${tacticalLibraryState.notesOpen ? 'is-open' : ''}">
            <div class="rd-notes-head">
              <div class="row" style="gap: 8px; align-items: center;">
                <span class="axis-section-overline" style="color: var(--hud-violet);">Reading Notes</span>
                <span id="rd-notes-count" class="font-mono text-muted" style="font-size: 0.7rem;">${notes.length}</span>
              </div>
              <div class="row" style="gap: 6px;">
                <button id="rd-notes-copy-btn" type="button" class="rd-ghost-btn" onclick="copyBookNotesMarkdown()" title="Copy all notes as Markdown" ${notes.length ? '' : 'hidden'}>Copy MD</button>
                <button type="button" class="rd-ghost-btn" onclick="toggleReaderNotes(false)">×</button>
              </div>
            </div>

            <form onsubmit="handleAddReadingNote(event)" class="rd-note-composer">
              <div class="row" style="justify-content: space-between; align-items: center;">
                <span id="rd-note-loc-preview" class="font-mono" style="font-size: 0.68rem; color: var(--hud-violet);">${escapeLibraryHtml(getCurrentNoteLocationLabel())}</span>
                <span class="font-mono text-muted" style="font-size: 0.64rem;">Ctrl+Enter</span>
              </div>
              <textarea
                id="rd-note-input"
                class="rd-note-textarea"
                rows="3"
                placeholder="Write a quick note, quote, or insight while reading…"
                oninput="tacticalLibraryState.noteDraft = this.value"
                onkeydown="if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); handleAddReadingNote(event); }"
              >${escapeLibraryHtml(tacticalLibraryState.noteDraft)}</textarea>
              <button type="submit" class="tactical-btn tactical-btn-sm tactical-btn-primary w-full" style="justify-content: center;">Save Note</button>
            </form>

            <div id="rd-notes-list" class="rd-notes-list">${renderReadingNotesListHTML(activeBook.id)}</div>
          </aside>
        </div>

        <!-- Minimal Bottom Progress Footer -->
        <footer class="rd-reader-footer">
          <button type="button" class="rd-ghost-btn" onclick="navigateGenuineReader(-1)">← Prev</button>

          <div class="row flex-1" style="gap: 10px; align-items: center; max-width: 520px;">
            <span id="reader-pct-badge" class="font-mono" style="font-size: 0.74rem; color: var(--hud-violet); min-width: 54px; text-align: right;">
              ${isEpub ? `${pct}%` : `p.${tacticalLibraryState.pdfPageNum}/${tacticalLibraryState.pdfNumPages}`}
            </span>
            <input
              id="reader-progress-scrubber"
              type="range"
              min="${isEpub ? 0 : 1}"
              max="${isEpub ? 100 : Math.max(1, tacticalLibraryState.pdfNumPages)}"
              value="${isEpub ? pct : tacticalLibraryState.pdfPageNum}"
              style="flex: 1; accent-color: var(--hud-violet);"
              onchange="scrubReaderPosition(this.value)"
            />
          </div>

          <button type="button" class="rd-ghost-btn" onclick="navigateGenuineReader(1)">Next →</button>
        </footer>
      </div>
    </div>
  `;
}

// =========================================================================
// READING NOTES SIDEBAR LOGIC (DEEP-LINKS + SERVER SYNC + MARKDOWN EXPORT)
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

function renderReadingNotesListHTML(bookId) {
  const list = tacticalLibraryState.notesByBook[bookId] || [];
  if (!list.length) {
    return `<div class="text-sm text-muted" style="padding: 16px 4px; line-height: 1.55;">No notes for this book yet. Jot down ideas or quotes as you read — each note links back to your exact page.</div>`;
  }
  return list.map((note) => `
    <div class="rd-note-item">
      <div class="row" style="justify-content: space-between; align-items: center; gap: 6px;">
        <button type="button" class="rd-note-jump" onclick="jumpToReadingNote('${note.id}')" title="Jump to this spot">
          ${escapeLibraryHtml(note.locLabel || 'Note')} ↗
        </button>
        <button type="button" class="rd-note-del" onclick="deleteReadingNote('${note.id}')" aria-label="Delete note">×</button>
      </div>
      <div class="rd-note-body">${escapeLibraryHtml(note.text)}</div>
    </div>
  `).join('');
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
  if (!text) return;

  const note = {
    id: `note-${Date.now().toString(36)}`,
    text,
    locLabel: getCurrentNoteLocationLabel(),
    page: tacticalLibraryState.readerType === 'pdf' ? tacticalLibraryState.pdfPageNum : null,
    cfi: tacticalLibraryState.readerType === 'epub' ? (tacticalLibraryState.epubCurrentCfi || null) : null,
    createdAt: new Date().toISOString()
  };

  if (!Array.isArray(tacticalLibraryState.notesByBook[bookId])) {
    tacticalLibraryState.notesByBook[bookId] = [];
  }
  tacticalLibraryState.notesByBook[bookId].unshift(note);
  tacticalLibraryState.noteDraft = '';
  if (input) input.value = '';
  persistNotesLocal();
  refreshNotesSidebarDom();
  syncBookNotesToServer(bookId);
}

function deleteReadingNote(noteId) {
  const bookId = tacticalLibraryState.activeBookId;
  if (!bookId) return;
  tacticalLibraryState.notesByBook[bookId] = (tacticalLibraryState.notesByBook[bookId] || []).filter((n) => n.id !== noteId);
  persistNotesLocal();
  refreshNotesSidebarDom();
  syncBookNotesToServer(bookId);
}

function jumpToReadingNote(noteId) {
  const bookId = tacticalLibraryState.activeBookId;
  if (!bookId) return;
  const note = (tacticalLibraryState.notesByBook[bookId] || []).find((n) => n.id === noteId);
  if (!note) return;
  if (tacticalLibraryState.readerType === 'pdf' && note.page) {
    queuePdfRenderPage(note.page);
  } else if (tacticalLibraryState.readerType === 'epub' && note.cfi && tacticalLibraryState.epubRendition) {
    try { tacticalLibraryState.epubRendition.display(note.cfi); } catch {}
  }
}

async function copyBookNotesMarkdown() {
  const book = tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.activeBookId);
  if (!book) return;
  const notes = tacticalLibraryState.notesByBook[book.id] || [];
  if (!notes.length) return;
  const md = [
    `# ${book.title} — ${book.author || 'Unknown'}`,
    '',
    ...notes.map((n) => `- **${n.locLabel}**: ${n.text}`)
  ].join('\n');
  try {
    await navigator.clipboard.writeText(md);
    updateLibraryReaderStatus(`Copied ${notes.length} notes as Markdown`);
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
// CUSTOM PDF.JS CANVAS READER (ZERO CHROME PDF CHROME!)
// =========================================================================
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

  // Normalize old 0–100 placeholder to real PDF page count!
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

  // Backfill real page-1 cover if missing!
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
      <canvas id="axis-pdf-canvas" class="rd-pdf-canvas"></canvas>
    </div>
  `;

  // Mobile swipe support on PDF canvas container
  const scrollWrap = document.getElementById('rd-pdf-scroll');
  if (scrollWrap) {
    let sx = 0, sy = 0;
    scrollWrap.addEventListener('touchstart', (e) => {
      sx = e.changedTouches?.[0]?.screenX || 0;
      sy = e.changedTouches?.[0]?.screenY || 0;
    }, { passive: true });
    scrollWrap.addEventListener('touchend', (e) => {
      const dx = (e.changedTouches?.[0]?.screenX || 0) - sx;
      const dy = (e.changedTouches?.[0]?.screenY || 0) - sy;
      if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        navigateGenuineReader(dx < 0 ? 1 : -1);
      }
    }, { passive: true });
  }

  const scrubber = document.getElementById('reader-progress-scrubber');
  if (scrubber) {
    scrubber.min = '1';
    scrubber.max = String(tacticalLibraryState.pdfNumPages);
    scrubber.value = String(tacticalLibraryState.pdfPageNum);
  }

  await renderPdfPageNow(tacticalLibraryState.pdfPageNum);
}

function queuePdfRenderPage(num) {
  const clamped = Math.max(1, Math.min(tacticalLibraryState.pdfNumPages, Math.round(Number(num) || 1)));
  if (tacticalLibraryState.pdfRendering) {
    tacticalLibraryState.pdfPendingPage = clamped;
    return;
  }
  renderPdfPageNow(clamped);
}

async function renderPdfPageNow(pageNum) {
  const pdfDoc = tacticalLibraryState.pdfDoc;
  const canvas = document.getElementById('axis-pdf-canvas');
  const scrollWrap = document.getElementById('rd-pdf-scroll');
  if (!pdfDoc || !canvas || !scrollWrap) return;

  tacticalLibraryState.pdfRendering = true;
  tacticalLibraryState.pdfPageNum = pageNum;

  try {
    const page = await pdfDoc.getPage(pageNum);
    const baseVp = page.getViewport({ scale: 1 });
    const availW = Math.max(280, scrollWrap.clientWidth - 36);
    const availH = Math.max(300, scrollWrap.clientHeight - 28);
    const fitScale = Math.min(availW / baseVp.width, availH / baseVp.height);
    const cssScale = tacticalLibraryState.pdfFitWidth
      ? Math.min(availW / baseVp.width, 1.65) * tacticalLibraryState.pdfZoom
      : Math.max(0.5, fitScale * tacticalLibraryState.pdfZoom);

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vp = page.getViewport({ scale: cssScale * dpr });

    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    canvas.style.width = `${Math.round(vp.width / dpr)}px`;
    canvas.style.height = `${Math.round(vp.height / dpr)}px`;

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    scrollWrap.scrollTop = 0;

    // Persist exact PDF page progress
    const liveBook = tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.activeBookId);
    if (liveBook) {
      liveBook.currPage = pageNum;
      liveBook.totalPages = tacticalLibraryState.pdfNumPages;
      if (pageNum >= tacticalLibraryState.pdfNumPages && tacticalLibraryState.pdfNumPages > 1) {
        liveBook.carryForward = false;
      }
      persistLibraryMeta();
      const pct = bookProgressPercent(liveBook);
      const badge = document.getElementById('reader-pct-badge');
      const scrubber = document.getElementById('reader-progress-scrubber');
      if (badge) badge.textContent = `p.${pageNum}/${tacticalLibraryState.pdfNumPages}`;
      if (scrubber) scrubber.value = String(pageNum);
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
// EPUB READER (BUNDLED JSZIP + EPUB.JS + TOC + SWIPE + CFI RESUME)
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

async function openEpubReader(content, book) {
  updateLibraryReaderStatus('Starting EPUB engine…');
  await injectEPUBJSDependency();
  if (typeof window.ePub === 'undefined') throw new Error('EPUB engine unavailable');

  const viewportArea = document.getElementById('true-reader-viewport-area');
  if (!viewportArea) return;
  viewportArea.innerHTML = `<div id="genuine-epub-render-target" style="width: 100%; height: 100%; min-height: 0; flex: 1; overflow: hidden;"></div>`;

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
    a: { color: '#c89c64 !important' }
  });
  rendition.themes.register('axis_sepia', {
    body: { background: '#f2e6cf !important', color: '#2f2214 !important', 'font-family': 'Georgia, serif !important', 'line-height': '1.85 !important', padding: '18px 28px !important' },
    'h1, h2, h3, h4': { color: '#7a4f23 !important' }
  });
  rendition.themes.register('axis_light', {
    body: { background: '#faf8f5 !important', color: '#171717 !important', 'font-family': 'Inter, system-ui, sans-serif !important', 'line-height': '1.82 !important', padding: '18px 28px !important' },
    'h1, h2, h3, h4': { color: '#7c5b2e !important' }
  });

  rendition.themes.select(tacticalLibraryState.currentTheme);
  rendition.themes.fontSize(`${tacticalLibraryState.epubFontSize}%`);
  rendition.on('keydown', (e) => handleLibraryKeydown(e));

  let touchStartX = 0, touchStartY = 0;
  rendition.on('touchstart', (e) => {
    touchStartX = e.changedTouches?.[0]?.screenX || 0;
    touchStartY = e.changedTouches?.[0]?.screenY || 0;
  });
  rendition.on('touchend', (e) => {
    const dx = (e.changedTouches?.[0]?.screenX || 0) - touchStartX;
    const dy = (e.changedTouches?.[0]?.screenY || 0) - touchStartY;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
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
      const cfi = location?.start?.cfi;
      if (!cfi) return;
      tacticalLibraryState.epubCurrentCfi = cfi;
      const href = String(location?.start?.href || '');
      const matchedChap = (tacticalLibraryState.epubToc || []).find((c) => href && c.href.includes(href.split('#')[0]));
      tacticalLibraryState.epubCurrentChapter = matchedChap ? String(matchedChap.label || '').trim() : '';

      const liveBook = tacticalLibraryState.books.find((b) => b.id === bookId) || book;
      liveBook.locationCfi = cfi;
      if (epubBook.locations?.length()) {
        const pct = Math.min(100, Math.max(0, Math.round(epubBook.locations.percentageFromCfi(cfi) * 100)));
        liveBook.currPage = pct;
        liveBook.totalPages = 100;
        if (pct >= 100) liveBook.carryForward = false;
      } else if (location?.atEnd) {
        liveBook.currPage = 100;
        liveBook.totalPages = 100;
        liveBook.carryForward = false;
      }
      persistLibraryMeta();

      const pctNow = bookProgressPercent(liveBook);
      const badge = document.getElementById('reader-pct-badge');
      const scrubber = document.getElementById('reader-progress-scrubber');
      if (badge) badge.textContent = `${pctNow}%`;
      if (scrubber) scrubber.value = String(pctNow);
      updateLibraryReaderStatus(tacticalLibraryState.epubCurrentChapter ? `${tacticalLibraryState.epubCurrentChapter} • ${pctNow}%` : `EPUB • ${pctNow}%`);
      updateNoteLocationPreviewDom();

      pageTurns += 1;
      if (pageTurns === 3 && getCurrentReadingScoreV4() === 0) setDailyReadingScore(5);

      clearTimeout(epubProgressTimer);
      epubProgressTimer = setTimeout(() => syncBookProgressToServer(liveBook), 900);
    } catch {}
  });

  updateLibraryReaderStatus(`EPUB • ${bookProgressPercent(book)}%`);
  updateNoteLocationPreviewDom();
}

// =========================================================================
// UNIFIED READER CONTROLS
// =========================================================================
function applyReaderTheme(themeName) {
  tacticalLibraryState.currentTheme = themeName;
  persistReaderPrefs();
  if (tacticalLibraryState.epubRendition) {
    tacticalLibraryState.epubRendition.themes.select(themeName);
  }
  const win = document.querySelector('.rd-reader-window');
  const vp = document.getElementById('true-reader-viewport-area');
  ['rd-theme-axis_dark', 'rd-theme-axis_sepia', 'rd-theme-axis_light'].forEach((cls) => {
    win?.classList.remove(cls);
    vp?.classList.remove(cls);
  });
  win?.classList.add(`rd-theme-${themeName}`);
  vp?.classList.add(`rd-theme-${themeName}`);

  document.querySelectorAll('[data-axis-theme]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-axis-theme') === themeName);
  });
}

function applyGenuineEPUBTheme(themeName) {
  applyReaderTheme(themeName);
}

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
  tacticalLibraryState.epubToc = [];
  tacticalLibraryState.pdfPageNum = Math.max(1, Math.round(Number(book.currPage || 1)) || 1);
  tacticalLibraryState.pdfNumPages = Math.max(1, Math.round(Number(book.totalPages || 100)) || 100);
  // Open notes sidebar automatically on wide desktops if this book already has notes
  const existingNotes = tacticalLibraryState.notesByBook[bookId] || [];
  tacticalLibraryState.notesOpen = window.innerWidth >= 1024 && existingNotes.length > 0;
  tacticalLibraryState.readerStatus = 'Opening book…';

  renderReaderModalPortal(true);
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
    // Extract REAL page-1 cover thumbnail + real page count via PDF.js!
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
  if (markDone) currPage = totalPages;
  else currPage = Math.min(currPage, totalPages);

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
      carryForward: isReadingThis ? prev.carryForward : !!row.carry_forward,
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
