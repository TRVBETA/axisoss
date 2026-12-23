/* ------------------------------------------
   AXIS // library.js (v68)
   Local-first PDF + EPUB library with direct storage sync,
   bundled JSZip + EPUB.js, TOC drawer, swipe/keyboard nav,
   PDF page tracking, and AXIS V4 reading score link.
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

const LIBRARY_PREFS_KEY = 'axis_library_reader_prefs_v1';
const savedReaderPrefs = safeParseLibraryLocal(LIBRARY_PREFS_KEY, {});

let tacticalLibraryState = {
  books: safeParseLibraryLocal('axis_library_meta', []),
  coverMap: {},
  filter: 'active', // 'active' | 'done' | 'all'
  editingBookId: null,
  activeBookId: null,
  readerType: null,
  epubBookInstance: null,
  epubRendition: null,
  epubToc: [],
  epubCurrentHref: '',
  tocOpen: false,
  currentTheme: ['axis_dark', 'axis_sepia', 'axis_light'].includes(savedReaderPrefs.theme)
    ? savedReaderPrefs.theme
    : 'axis_dark',
  epubFontSize: Number(savedReaderPrefs.fontSize) >= 80 && Number(savedReaderPrefs.fontSize) <= 180
    ? Number(savedReaderPrefs.fontSize)
    : 105,
  activeExtractedCover: null,
  draftTitle: '',
  draftAuthor: '',
  draftFileSizeLabel: '',
  readerStatus: 'READY',
  pdfDataUri: null,
  pdfBlobUrl: '',
  syncMode: 'local',
  lastError: '',
  idbReady: false,
  epubReady: false,
  isUploading: false,
  uploadStatus: ''
};

let libraryFullscreen = false;
let bookFitMode = false;
let epubProgressTimer = null;
let axisEpubReadyPromise = null;

function persistReaderPrefs() {
  try {
    localStorage.setItem(LIBRARY_PREFS_KEY, JSON.stringify({
      theme: tacticalLibraryState.currentTheme,
      fontSize: tacticalLibraryState.epubFontSize
    }));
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

// epub.min.js expects window.JSZip to exist AT LOAD TIME (`t.ePub = e(t.JSZip)`).
// Always load vendor/jszip.min.js strictly BEFORE vendor/epub.min.js.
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
    if (typeof window.JSZip === 'undefined') {
      throw new Error('JSZip missing after load');
    }
    if (typeof window.ePub === 'undefined') {
      await loadScriptOnce('vendor/epub.min.js', 'data-axis-epub');
    }
    tacticalLibraryState.epubReady = typeof window.ePub !== 'undefined';
    if (!tacticalLibraryState.epubReady) {
      throw new Error('EPUB engine missing after load');
    }
    return true;
  })().catch((err) => {
    axisEpubReadyPromise = null;
    throw err;
  });
  return axisEpubReadyPromise;
}

// Convert temporary blob: cover URL into a tiny compressed JPEG data URL (~8 KB)
// so covers survive reloads & server syncs cleanly.
function compressCoverUrlToDataUri(blobUrl) {
  return new Promise((resolve) => {
    if (!blobUrl) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const maxW = 160;
        const maxH = 224;
        const scale = Math.min(maxW / (img.naturalWidth || maxW), maxH / (img.naturalHeight || maxH), 1);
        const w = Math.max(1, Math.round((img.naturalWidth || maxW) * scale));
        const h = Math.max(1, Math.round((img.naturalHeight || maxH) * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL('image/jpeg', 0.78));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = blobUrl;
  });
}

async function initLibrary() {
  try {
    await initLibraryIndexedDB();
    tacticalLibraryState.idbReady = true;
    tacticalLibraryState.coverMap = await loadAllCoversFromIDB();
    // Clean up any stale blob: cover URLs from older builds
    tacticalLibraryState.books = (tacticalLibraryState.books || []).map((b) => ({
      ...b,
      coverUrl: tacticalLibraryState.coverMap[b.id] || (String(b.coverUrl || '').startsWith('data:image/') ? b.coverUrl : null)
    }));
  } catch (e) {
    tacticalLibraryState.idbReady = false;
    tacticalLibraryState.lastError = 'Local binary storage unavailable.';
  }

  injectEPUBJSDependency().catch((e) => {
    console.warn('EPUB engine preload failed:', e?.message || e);
  });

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
    if (tacticalLibraryState.tocOpen) {
      toggleEpubToc(false);
    } else {
      closeTrueInlineReader();
    }
    return;
  }
  if (tacticalLibraryState.readerType === 'epub') {
    if (e.key === 'ArrowRight' || e.key === 'PageDown') {
      e.preventDefault();
      navigateGenuineReader(1);
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      navigateGenuineReader(-1);
    }
  }
}

let resizeTimer = null;
function handleLibraryWindowResize() {
  if (!tacticalLibraryState.activeBookId || tacticalLibraryState.readerType !== 'epub' || !tacticalLibraryState.epubRendition) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    resizeEpubRenditionSafely();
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
  renderLibraryView();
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
    ? `SYNC NOTICE // ${escapeLibraryHtml(tacticalLibraryState.lastError)}`
    : `${tacticalLibraryState.syncMode === 'server' ? 'SERVER SYNC' : 'LOCAL'}${tacticalLibraryState.idbReady ? ' • OFFLINE CACHE' : ''}`;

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

    <div class="grid grid-cols-1 md-grid-cols-2 library-top-grid" style="gap: 22px; align-items: start;">
      <!-- LEFT: READING QUEUE -->
      <div class="stack" style="gap: 16px; min-width: 0;">
        <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid var(--line-soft);">
          <div class="row flex-wrap" style="gap: 6px; align-items: center;">
            <button type="button" class="tactical-btn tactical-btn-sm ${tacticalLibraryState.filter === 'active' ? 'active' : ''}" onclick="setLibraryFilter('active')">Active (${activeBooks.length})</button>
            <button type="button" class="tactical-btn tactical-btn-sm ${tacticalLibraryState.filter === 'done' ? 'active' : ''}" onclick="setLibraryFilter('done')">Finished (${doneBooks.length})</button>
            <button type="button" class="tactical-btn tactical-btn-sm ${tacticalLibraryState.filter === 'all' ? 'active' : ''}" onclick="setLibraryFilter('all')">All (${allBooks.length})</button>
          </div>
          <button type="button" class="tactical-btn tactical-btn-sm" onclick="manualLibrarySync()">Sync</button>
        </div>

        <div class="stack" style="gap: 14px; min-width: 0;">
          ${visibleBooks.length === 0 ? renderEmptyLibraryHTML(allBooks.length) : visibleBooks.map(renderBookCardHTML).join('')}
        </div>
      </div>

      <!-- RIGHT: UPLOAD & READER NOTES -->
      <div class="stack" style="gap: 18px;">
        <div class="cockpit-card stack" style="padding: 22px; gap: 16px;">
          <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 10px;">
            <span class="axis-section-overline" style="color: var(--hud-violet);">Add Book</span>
            <span class="text-sm text-muted font-mono">EPUB or PDF • up to 100 MB</span>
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
                ${escapeLibraryHtml(tacticalLibraryState.draftFileSizeLabel || 'Drop a PDF/EPUB or pick a file — stored locally & synced directly to cloud storage.')}
              </div>
            </div>

            <div class="stack" style="gap: 10px;">
              <div class="stack" style="gap: 5px;">
                <label class="form-label" for="lib-draft-title">Title</label>
                <input
                  id="lib-draft-title"
                  type="text"
                  class="tactical-input w-full"
                  placeholder="Auto-detected from file"
                  value="${escapeLibraryHtml(tacticalLibraryState.draftTitle)}"
                  oninput="tacticalLibraryState.draftTitle = this.value"
                />
              </div>
              <div class="stack" style="gap: 5px;">
                <label class="form-label" for="lib-draft-author">Author</label>
                <input
                  id="lib-draft-author"
                  type="text"
                  class="tactical-input w-full"
                  placeholder="Auto-detected or optional"
                  value="${escapeLibraryHtml(tacticalLibraryState.draftAuthor)}"
                  oninput="tacticalLibraryState.draftAuthor = this.value"
                />
              </div>
            </div>

            <label class="row text-sm text-muted cursor-pointer" style="gap: 8px; align-items: center;">
              <input type="checkbox" id="lib-auto-carry" checked />
              <span>Keep in Active queue until finished</span>
            </label>

            <button
              type="submit"
              class="tactical-btn tactical-btn-primary w-full"
              style="justify-content: center; height: 46px;"
              id="lib-commit-btn"
              ${tacticalLibraryState.isUploading ? 'disabled' : ''}
            >
              ${tacticalLibraryState.isUploading ? escapeLibraryHtml(tacticalLibraryState.uploadStatus || 'SAVING...') : 'SAVE TO LIBRARY'}
            </button>
          </form>
        </div>

        <div class="cockpit-card-flat stack" style="padding: 18px; gap: 8px;">
          <span class="axis-section-overline">Reader Controls</span>
          <div class="axis-quiet-note" style="line-height: 1.65;">
            <strong>EPUB:</strong> Bundled JSZip + EPUB engine, Chapters drawer, VOID / SEPIA / LIGHT themes, font scaling, auto CFI resume across devices, ← / → keys &amp; mobile swipe.<br />
            <strong>PDF:</strong> Full-bleed viewer + direct new-tab view for iPhone, with synced page/percent tracker.
          </div>
        </div>
      </div>
    </div>
  `;
  renderReaderModalPortal();
}

function renderReaderModalPortal() {
  let portal = document.getElementById('axis-reader-portal');
  if (!tacticalLibraryState.activeBookId) {
    if (portal) portal.remove();
    return;
  }
  if (!portal) {
    portal = document.createElement('div');
    portal.id = 'axis-reader-portal';
    document.body.appendChild(portal);
  }
  portal.innerHTML = renderReaderModalHTML();
}

function renderEmptyLibraryHTML(totalCount) {
  const msg = totalCount === 0
    ? 'Upload an EPUB or PDF to start your reading shelf. Progress, chapters, and files sync across phone and PC.'
    : tacticalLibraryState.filter === 'active'
      ? 'Every book in your shelf is finished. Upload a new one or switch to Finished.'
      : 'No finished books yet — keep reading.';
  return `
    <div class="cockpit-card stack text-center" style="padding: 48px 28px; justify-content: center; align-items: center; min-height: 220px;">
      <div class="font-mono text-muted" style="font-size: 0.92rem; letter-spacing: 0.14em;">${totalCount === 0 ? 'LIBRARY EMPTY' : 'NOTHING IN THIS VIEW'}</div>
      <div class="text-sm text-muted" style="max-width: 400px; margin-top: 10px; line-height: 1.6;">${msg}</div>
    </div>
  `;
}

function renderBookCardHTML(book) {
  const pct = bookProgressPercent(book);
  const finished = isBookFinished(book);
  const isEditing = tacticalLibraryState.editingBookId === book.id;
  const cover = tacticalLibraryState.coverMap[book.id] || (String(book.coverUrl || '').startsWith('data:image/') ? book.coverUrl : null);
  const isPdfPageMode = book.type === 'pdf' && Number(book.totalPages || 100) !== 100;
  const progressText = isPdfPageMode
    ? `Page ${Math.round(Number(book.currPage || 0))} / ${Math.round(Number(book.totalPages || 100))} (${pct}%)`
    : `${pct}% read`;

  return `
    <div class="cockpit-card stack" style="padding: 16px 18px; gap: 14px; border-color: ${finished ? 'var(--line-soft)' : 'rgba(200, 156, 100, 0.24)'};">
      <div class="row" style="gap: 14px; align-items: center; flex-wrap: nowrap;">
        <div class="lib-cover-box" onclick="executeTrueInlineReader('${book.id}')" title="Open book">
          ${cover
            ? `<img src="${cover}" alt="Cover" />`
            : `<span class="font-mono text-sm text-muted" style="font-weight: 700;">${escapeLibraryHtml(String(book.type || '').toUpperCase())}</span>`}
        </div>

        <div class="stack flex-1" style="min-width: 0; gap: 6px;">
          <div class="row flex-wrap" style="gap: 6px; align-items: center;">
            <span class="badge ${book.type === 'epub' ? 'badge-accent' : 'badge-cyan'}">${escapeLibraryHtml(String(book.type || '').toUpperCase())}</span>
            <span class="badge badge-muted">${escapeLibraryHtml(book.author || 'Unknown')}</span>
            <span class="badge ${finished ? 'badge-muted' : 'badge-optimal'}">${finished ? 'DONE' : 'READING'}</span>
          </div>

          <div class="text-main text-truncate" style="font-weight: 700; font-size: 1.02rem; cursor: pointer;" onclick="executeTrueInlineReader('${book.id}')" title="${escapeLibraryHtml(book.title || 'Untitled')}">
            ${escapeLibraryHtml(book.title || 'Untitled')}
          </div>

          <div class="row" style="justify-content: space-between; gap: 8px; align-items: center;">
            <span class="font-mono text-sm text-muted">${progressText}</span>
            <div class="row" style="gap: 6px;">
              <button type="button" class="tactical-btn tactical-btn-sm tactical-btn-primary" onclick="executeTrueInlineReader('${book.id}')">${pct > 0 && !finished ? 'RESUME' : 'READ'}</button>
              <button type="button" class="tactical-btn tactical-btn-sm" onclick="toggleEditBookCard('${book.id}')">${isEditing ? 'CLOSE' : 'EDIT'}</button>
              <button type="button" class="tactical-btn tactical-btn-sm" style="border-color: var(--hud-critical); color: var(--hud-critical);" onclick="purgeTacticalBook('${book.id}')">DEL</button>
            </div>
          </div>

          <div class="progress-bar w-full" style="margin-top: 2px;">
            <div class="progress-fill progress-fill-optimal" style="width: ${pct}%;"></div>
          </div>
        </div>
      </div>

      ${isEditing ? `
        <form onsubmit="handleSaveBookEdit(event, '${book.id}')" class="stack" style="gap: 10px; padding-top: 12px; border-top: 1px solid var(--line-soft);">
          <div class="grid grid-cols-1 md-grid-cols-2" style="gap: 10px;">
            <div class="stack" style="gap: 4px;">
              <label class="form-label">Title</label>
              <input id="edit-title-${book.id}" class="tactical-input" value="${escapeLibraryHtml(book.title || '')}" required />
            </div>
            <div class="stack" style="gap: 4px;">
              <label class="form-label">Author</label>
              <input id="edit-author-${book.id}" class="tactical-input" value="${escapeLibraryHtml(book.author || '')}" />
            </div>
          </div>
          <div class="grid grid-cols-2" style="gap: 10px;">
            <div class="stack" style="gap: 4px;">
              <label class="form-label">${book.type === 'pdf' ? 'Current Page / %' : 'Progress (%)'}</label>
              <input id="edit-curr-${book.id}" type="number" min="0" class="tactical-input" value="${Math.round(Number(book.currPage || 0))}" />
            </div>
            <div class="stack" style="gap: 4px;">
              <label class="form-label">${book.type === 'pdf' ? 'Total Pages (100 for %)' : 'Scale (100)'}</label>
              <input id="edit-total-${book.id}" type="number" min="1" class="tactical-input" value="${Math.round(Number(book.totalPages || 100))}" />
            </div>
          </div>
          <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 8px;">
            <label class="row text-sm text-muted cursor-pointer" style="gap: 8px; align-items: center;">
              <input id="edit-done-${book.id}" type="checkbox" ${finished ? 'checked' : ''} />
              <span>Mark as Finished</span>
            </label>
            <button type="submit" class="tactical-btn tactical-btn-sm tactical-btn-primary">Save Changes</button>
          </div>
        </form>
      ` : ''}
    </div>
  `;
}

function toggleEditBookCard(bookId) {
  tacticalLibraryState.editingBookId = tacticalLibraryState.editingBookId === bookId ? null : bookId;
  renderLibraryView();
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

function renderReaderModalHTML() {
  if (!tacticalLibraryState.activeBookId) return '';
  const activeBook = tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.activeBookId);
  if (!activeBook) return '';
  const isEpub = tacticalLibraryState.readerType === 'epub';
  const pct = bookProgressPercent(activeBook);

  return `
    <div id="axis-reader-modal" onclick="handleReaderBackdropClick(event)" class="lib-reader-backdrop ${libraryFullscreen ? 'is-fullscreen' : ''}">
      <div class="cockpit-card lib-reader-shell ${libraryFullscreen ? 'is-fullscreen' : ''}">
        <!-- Top Reader Chrome -->
        <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid var(--line-soft);">
          <div class="stack flex-1" style="gap: 2px; min-width: 140px;">
            <span class="text-main text-truncate" style="font-weight: 700; font-size: 0.96rem;">${escapeLibraryHtml(activeBook.title)}</span>
            <span id="reader-telemetry-status" class="font-mono text-sm text-muted text-truncate">${escapeLibraryHtml(tacticalLibraryState.readerStatus)}</span>
          </div>

          <div class="row flex-wrap" style="gap: 6px; align-items: center;">
            ${isEpub ? `
              <button type="button" class="tactical-btn tactical-btn-sm ${tacticalLibraryState.tocOpen ? 'active' : ''}" onclick="toggleEpubToc()">Chapters</button>
              <button data-axis-theme="axis_dark" type="button" onclick="applyGenuineEPUBTheme('axis_dark')" class="tactical-btn tactical-btn-sm ${tacticalLibraryState.currentTheme === 'axis_dark' ? 'active' : ''}">VOID</button>
              <button data-axis-theme="axis_sepia" type="button" onclick="applyGenuineEPUBTheme('axis_sepia')" class="tactical-btn tactical-btn-sm ${tacticalLibraryState.currentTheme === 'axis_sepia' ? 'active' : ''}">SEPIA</button>
              <button data-axis-theme="axis_light" type="button" onclick="applyGenuineEPUBTheme('axis_light')" class="tactical-btn tactical-btn-sm ${tacticalLibraryState.currentTheme === 'axis_light' ? 'active' : ''}">LIGHT</button>
              <button type="button" class="tactical-btn tactical-btn-sm" onclick="scaleEPUBFontSize(-1)">A-</button>
              <span id="axis-epub-font-label" class="font-mono text-sm text-muted">${tacticalLibraryState.epubFontSize}%</span>
              <button type="button" class="tactical-btn tactical-btn-sm" onclick="scaleEPUBFontSize(1)">A+</button>
            ` : `
              <button type="button" onclick="openPdfInNewTab()" class="tactical-btn tactical-btn-sm">New Tab ↗</button>
            `}
            <button id="lib-fullscreen-btn" type="button" onclick="toggleReaderFullscreen()" class="tactical-btn tactical-btn-sm">${libraryFullscreen ? 'EXIT FULL' : 'FULL'}</button>
            <button type="button" class="tactical-btn tactical-btn-sm" style="border-color: var(--hud-critical); color: var(--hud-critical);" onclick="closeTrueInlineReader()">CLOSE</button>
          </div>
        </div>

        <!-- Viewport + Optional EPUB Chapters Drawer -->
        <div class="lib-reader-body">
          <div id="lib-toc-drawer" class="lib-toc-drawer ${tacticalLibraryState.tocOpen ? 'is-open' : ''}">
            <div class="row" style="justify-content: space-between; align-items: center; padding-bottom: 8px; border-bottom: 1px solid var(--line-soft);">
              <span class="axis-section-overline">Chapters</span>
              <button type="button" class="tactical-btn tactical-btn-sm" onclick="toggleEpubToc(false)">×</button>
            </div>
            <div id="lib-toc-list" class="lib-toc-list">${renderEpubTocListHTML()}</div>
          </div>

          <div id="true-reader-viewport-area" class="lib-viewport">
            <div class="font-mono text-muted" style="padding: 36px;">Loading reader…</div>
          </div>
        </div>

        <!-- Bottom Reader Controls -->
        <div class="row flex-wrap" style="justify-content: space-between; align-items: center; gap: 10px; padding-top: 8px; border-top: 1px solid var(--line-soft);">
          ${isEpub ? `
            <div class="row flex-1" style="gap: 10px; align-items: center; min-width: 180px;">
              <span id="reader-pct-badge" class="font-mono text-sm" style="color: var(--hud-violet); min-width: 40px;">${pct}%</span>
              <input id="epub-progress-scrubber" type="range" min="0" max="100" value="${pct}" style="flex: 1; accent-color: var(--hud-violet);" onchange="scrubEpubPercent(this.value)" />
            </div>
            <div class="row" style="gap: 8px;">
              <button type="button" class="tactical-btn tactical-btn-sm" onclick="navigateGenuineReader(-1)">← PREV</button>
              <button type="button" class="tactical-btn tactical-btn-sm tactical-btn-primary" onclick="navigateGenuineReader(1)">NEXT →</button>
            </div>
          ` : `
            <div class="row flex-wrap" style="gap: 8px; align-items: center;">
              <span class="font-mono text-sm text-muted">Progress</span>
              <button type="button" class="tactical-btn tactical-btn-sm" onclick="nudgePdfProgress(-1)">-1</button>
              <input id="pdf-curr-input" type="number" min="0" class="tactical-input font-mono" style="width: 72px; padding: 5px 8px; text-align: center;" value="${Math.round(Number(activeBook.currPage || 0))}" onchange="savePdfProgressFromReader()" />
              <span class="font-mono text-sm text-muted">/</span>
              <input id="pdf-total-input" type="number" min="1" class="tactical-input font-mono" style="width: 72px; padding: 5px 8px; text-align: center;" value="${Math.round(Number(activeBook.totalPages || 100))}" onchange="savePdfProgressFromReader()" />
              <button type="button" class="tactical-btn tactical-btn-sm" onclick="nudgePdfProgress(1)">+1</button>
              <button type="button" class="tactical-btn tactical-btn-sm" onclick="nudgePdfProgress(5)">+5</button>
            </div>
            <div class="row" style="gap: 8px;">
              <button type="button" class="tactical-btn tactical-btn-sm" onclick="markActiveBookDone()">Mark Done</button>
            </div>
          `}
        </div>
      </div>
    </div>
  `;
}

function renderEpubTocListHTML() {
  const toc = tacticalLibraryState.epubToc || [];
  if (!toc.length) return '<div class="text-sm text-muted" style="padding: 8px 0;">No chapters detected.</div>';
  return toc.map((item, idx) => `
    <button type="button" class="lib-toc-item" onclick="jumpToEpubChapter(${idx})">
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

function scrubEpubPercent(val) {
  const pct = Math.max(0, Math.min(100, Number(val || 0))) / 100;
  if (!tacticalLibraryState.epubBookInstance || !tacticalLibraryState.epubRendition) return;
  try {
    if (tacticalLibraryState.epubBookInstance.locations?.length()) {
      const cfi = tacticalLibraryState.epubBookInstance.locations.cfiFromPercentage(pct);
      if (cfi) tacticalLibraryState.epubRendition.display(cfi);
    }
  } catch {}
}

function nudgePdfProgress(delta) {
  const currEl = document.getElementById('pdf-curr-input');
  const totalEl = document.getElementById('pdf-total-input');
  if (!currEl || !totalEl) return;
  const total = Math.max(1, parseInt(totalEl.value || 100, 10));
  const next = Math.max(0, Math.min(total, parseInt(currEl.value || 0, 10) + Number(delta || 0)));
  currEl.value = String(next);
  savePdfProgressFromReader();
}

async function savePdfProgressFromReader() {
  const book = tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.activeBookId);
  if (!book) return;
  const currEl = document.getElementById('pdf-curr-input');
  const totalEl = document.getElementById('pdf-total-input');
  const total = Math.max(1, parseInt(totalEl?.value || book.totalPages || 100, 10));
  const curr = Math.max(0, Math.min(total, parseInt(currEl?.value || 0, 10)));
  book.currPage = curr;
  book.totalPages = total;
  book.carryForward = curr < total;
  persistLibraryMeta();
  updateLibraryReaderStatus(`PDF // ${curr} / ${total} (${bookProgressPercent(book)}%)`);
  if (curr > 0 && getCurrentReadingScoreV4() === 0) {
    setDailyReadingScore(5);
  }
  await syncBookProgressToServer(book);
}

async function markActiveBookDone() {
  const book = tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.activeBookId);
  if (!book) return;
  book.currPage = Number(book.totalPages || 100);
  book.carryForward = false;
  persistLibraryMeta();
  const currEl = document.getElementById('pdf-curr-input');
  if (currEl) currEl.value = String(book.currPage);
  updateLibraryReaderStatus(`Marked finished // ${book.title}`);
  await syncBookProgressToServer(book);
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

// ---- Drag & Drop + Metadata Extraction ----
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
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(Number(bytes || 0) / 1024))} KB`;
}

function executeInstantMetadataExtraction(inputEl) {
  const file = inputEl?.files?.[0];
  if (!file) return;

  const isPdf = file.name.toLowerCase().endsWith('.pdf');
  const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[_━-]+/g, ' ').replace(/\s+/g, ' ').trim();

  tacticalLibraryState.draftTitle = cleanName;
  tacticalLibraryState.draftAuthor = isPdf ? 'PDF Document' : '';
  tacticalLibraryState.draftFileSizeLabel = `${formatFileSize(file.size)} • ${isPdf ? 'PDF' : 'EPUB'}`;
  tacticalLibraryState.activeExtractedCover = null;

  const titleEl = document.getElementById('lib-draft-title');
  const authorEl = document.getElementById('lib-draft-author');
  const sizeEl = document.getElementById('lib-file-size-label');
  if (titleEl) titleEl.value = cleanName;
  if (authorEl) authorEl.value = tacticalLibraryState.draftAuthor;
  if (sizeEl) sizeEl.textContent = tacticalLibraryState.draftFileSizeLabel;

  if (!isPdf) {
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
          }
          await Promise.allSettled([tempBook.loaded.navigation, tempBook.loaded.spine]);
        } catch {}
        finally {
          if (tempBook) {
            setTimeout(() => { try { tempBook.destroy(); } catch {} }, 150);
          }
        }
      };
      reader.readAsArrayBuffer(file);
    }).catch(() => {});
  }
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

  tacticalLibraryState.isUploading = true;
  tacticalLibraryState.uploadStatus = 'SAVING LOCALLY…';
  tacticalLibraryState.lastError = '';
  window.axisPendingLibraryMutation = true;
  renderLibraryView();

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
      totalPages: 100,
      locationCfi: null,
      carryForward,
      coverUrl: tacticalLibraryState.activeExtractedCover,
      created_at: new Date().toISOString()
    };

    tacticalLibraryState.books.unshift(metaRecord);
    persistLibraryMeta();

    if (shouldUseLibraryServer()) {
      try {
        // 1) Direct-to-Storage upload (bypasses Vercel 4.5 MB limit for large books!)
        tacticalLibraryState.uploadStatus = 'UPLOADING TO CLOUD…';
        const btn = document.getElementById('lib-commit-btn');
        if (btn) btn.textContent = tacticalLibraryState.uploadStatus;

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
                totalPages: 100,
                carryForward
              })
            });
            const regData = await regResp.json().catch(() => ({}));
            if (!regResp.ok || !regData.ok) throw new Error(regData.error || `Register HTTP ${regResp.status}`);
            uploadedViaSigned = true;
          }
        } catch (signedErr) {
          // Fallback to legacy base64 upload ONLY if file fits under Vercel 4.5 MB cap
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
              totalPages: 100,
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

    tacticalLibraryState.activeExtractedCover = null;
    tacticalLibraryState.draftTitle = '';
    tacticalLibraryState.draftAuthor = '';
    tacticalLibraryState.draftFileSizeLabel = '';
    if (fileInput) fileInput.value = '';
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

async function purgeTacticalBook(bookId) {
  if (!confirm('Remove this book and delete its file from storage?')) return;

  tacticalLibraryState.books = tacticalLibraryState.books.filter((item) => item.id !== bookId);
  delete tacticalLibraryState.coverMap[bookId];
  persistLibraryMeta();
  try { await deleteBookBinaryFromIDB(bookId); } catch {}
  try { localStorage.removeItem(`epub-loc:${bookId}`); } catch {}

  if (shouldUseLibraryServer()) {
    window.axisPendingLibraryMutation = true;
    try {
      const resp = await fetch('/api/library', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', id: bookId })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      tacticalLibraryState.syncMode = 'server';
      tacticalLibraryState.lastError = '';
    } catch (err) {
      tacticalLibraryState.syncMode = 'local';
      tacticalLibraryState.lastError = err.message || 'Delete sync failed';
    } finally {
      window.axisPendingLibraryMutation = false;
    }
  }

  if (tacticalLibraryState.activeBookId === bookId) closeTrueInlineReader();
  else renderLibraryView();
}

// ---- Reader Engine ----
async function executeTrueInlineReader(bookId) {
  const book = tacticalLibraryState.books.find((item) => item.id === bookId);
  if (!book) return;

  tacticalLibraryState.activeBookId = bookId;
  tacticalLibraryState.readerType = book.type;
  tacticalLibraryState.tocOpen = false;
  tacticalLibraryState.epubToc = [];
  tacticalLibraryState.readerStatus = 'Loading file…';
  renderLibraryView();
  document.body.style.overflow = 'hidden';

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

    if (!content) {
      throw new Error('File binary not cached locally or on server. Re-upload this book.');
    }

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
  // 1) Direct public URL download (no Vercel 4.5 MB cap!)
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
        if (book.type === 'pdf') {
          return `data:application/pdf;base64,${arrayBufferToBase64(ab)}`;
        }
        return ab;
      }
    }
  } catch {}

  // 2) Fallback through API endpoint (for smaller files)
  const fileData = await fetchLibraryBinaryFromServer(book.id);
  if (!fileData?.binaryBase64) return null;
  return book.type === 'pdf'
    ? `data:${fileData.contentType || 'application/pdf'};base64,${fileData.binaryBase64}`
    : base64ToArrayBuffer(fileData.binaryBase64);
}

async function openPdfReader(content, book) {
  revokeLibraryPdfBlobUrl();
  tacticalLibraryState.pdfDataUri = String(content || '');
  const blob = base64ToPdfBlob(tacticalLibraryState.pdfDataUri);
  tacticalLibraryState.pdfBlobUrl = URL.createObjectURL(blob);

  const viewportArea = document.getElementById('true-reader-viewport-area');
  if (!viewportArea) return;

  viewportArea.innerHTML = `
    <iframe
      src="${tacticalLibraryState.pdfBlobUrl}#pagemode=none&zoom=page-fit"
      style="width: 100%; height: 100%; border: none; background: #03050a; flex: 1;"
      allow="fullscreen"
      title="${escapeLibraryHtml(book.title || 'PDF')}"
    ></iframe>
  `;
  updateLibraryReaderStatus(`PDF // ${Math.round(Number(book.currPage || 0))} / ${Math.round(Number(book.totalPages || 100))} (${bookProgressPercent(book)}%)`);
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

  // Clone ArrayBuffer so IndexedDB/JSZip never sees a detached buffer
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
    body: { background: '#070709 !important', color: '#ede8df !important', 'font-family': 'Inter, system-ui, sans-serif !important', 'line-height': '1.78 !important', padding: '16px 22px !important' },
    'p, li, div': { color: '#ede8df !important' },
    'h1, h2, h3, h4': { color: '#c89c64 !important' },
    a: { color: '#c89c64 !important' }
  });
  rendition.themes.register('axis_sepia', {
    body: { background: '#f2e6cf !important', color: '#2f2214 !important', 'font-family': 'Georgia, serif !important', 'line-height': '1.82 !important', padding: '16px 22px !important' },
    'h1, h2, h3, h4': { color: '#7a4f23 !important' }
  });
  rendition.themes.register('axis_light', {
    body: { background: '#faf8f5 !important', color: '#171717 !important', 'font-family': 'Inter, system-ui, sans-serif !important', 'line-height': '1.78 !important', padding: '16px 22px !important' },
    'h1, h2, h3, h4': { color: '#7c5b2e !important' }
  });

  rendition.themes.select(tacticalLibraryState.currentTheme);
  rendition.themes.fontSize(`${tacticalLibraryState.epubFontSize}%`);

  // Keyboard navigation EVEN when focus is inside the EPUB iframe
  rendition.on('keydown', (e) => handleLibraryKeydown(e));

  // Mobile swipe support inside EPUB iframe
  let touchStartX = 0;
  let touchStartY = 0;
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

  // Load TOC in background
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

  // Also grab compressed cover if missing
  if (!tacticalLibraryState.coverMap[book.id]) {
    epubBook.coverUrl().then((url) => compressCoverUrlToDataUri(url)).then(async (dataUri) => {
      if (dataUri) {
        tacticalLibraryState.coverMap[book.id] = dataUri;
        book.coverUrl = dataUri;
        await saveBookCoverToIDB(book.id, dataUri);
        persistLibraryMeta();
      }
    }).catch(() => {});
  }

  // Display immediately at saved CFI (don't block first paint waiting for locations!)
  const savedCfi = book.locationCfi || undefined;
  await rendition.display(savedCfi);

  // Generate/restore locations cleanly in background
  const bookKey = `epub-loc:${book.id}`;
  (async () => {
    try {
      const storedLocations = localStorage.getItem(bookKey);
      if (storedLocations) {
        epubBook.locations.load(storedLocations);
      } else {
        await epubBook.locations.generate(1400);
        try { localStorage.setItem(bookKey, epubBook.locations.save()); } catch {}
      }
    } catch {}
  })();

  let pageTurnsThisOpen = 0;
  const bookId = book.id;
  rendition.on('relocated', (location) => {
    try {
      const cfi = location?.start?.cfi;
      if (!cfi) return;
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
      const scrubber = document.getElementById('epub-progress-scrubber');
      if (badge) badge.textContent = `${pctNow}%`;
      if (scrubber) scrubber.value = String(pctNow);
      updateLibraryReaderStatus(`EPUB • ${pctNow}%`);

      pageTurnsThisOpen += 1;
      if (pageTurnsThisOpen === 3 && getCurrentReadingScoreV4() === 0) {
        setDailyReadingScore(5);
      }

      clearTimeout(epubProgressTimer);
      epubProgressTimer = setTimeout(() => syncBookProgressToServer(liveBook), 900);
    } catch {}
  });

  refreshReaderControlStates();
  updateLibraryReaderStatus(`EPUB • ${bookProgressPercent(book)}%`);
}

function handleReaderBackdropClick(e) {
  if (e.target && e.target.id === 'axis-reader-modal') closeTrueInlineReader();
}

function openPdfInNewTab() {
  const target = tacticalLibraryState.pdfBlobUrl || tacticalLibraryState.pdfDataUri;
  if (!target) return;
  window.open(target, '_blank', 'noopener,noreferrer');
}

function applyGenuineEPUBTheme(themeName) {
  tacticalLibraryState.currentTheme = themeName;
  persistReaderPrefs();
  if (tacticalLibraryState.epubRendition) {
    tacticalLibraryState.epubRendition.themes.select(themeName);
  }
  refreshReaderControlStates();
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
  if (!tacticalLibraryState.activeBookId || tacticalLibraryState.readerType !== 'epub' || !tacticalLibraryState.epubRendition) return;
  if (dir > 0) tacticalLibraryState.epubRendition.next();
  else tacticalLibraryState.epubRendition.prev();
}

function closeTrueInlineReader() {
  clearTimeout(epubProgressTimer);
  const closingBook = tacticalLibraryState.books.find((b) => b.id === tacticalLibraryState.activeBookId);
  if (closingBook) syncBookProgressToServer(closingBook);

  tacticalLibraryState.activeBookId = null;
  tacticalLibraryState.readerType = null;
  tacticalLibraryState.tocOpen = false;
  tacticalLibraryState.epubToc = [];
  tacticalLibraryState.readerStatus = 'READY';
  tacticalLibraryState.pdfDataUri = null;
  libraryFullscreen = false;
  bookFitMode = false;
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

function refreshReaderControlStates() {
  document.querySelectorAll('[data-axis-theme]').forEach((btn) => {
    const active = btn.getAttribute('data-axis-theme') === tacticalLibraryState.currentTheme;
    btn.classList.toggle('active', !!active);
  });
  const label = document.getElementById('axis-epub-font-label');
  if (label) label.textContent = `${tacticalLibraryState.epubFontSize}%`;
}

function updateLibraryReaderStatus(text) {
  tacticalLibraryState.readerStatus = String(text || 'READY');
  const statusEl = document.getElementById('reader-telemetry-status');
  if (statusEl) statusEl.textContent = tacticalLibraryState.readerStatus;
}

function toggleReaderFullscreen() {
  libraryFullscreen = !libraryFullscreen;
  const modal = document.getElementById('axis-reader-modal');
  const shell = modal?.querySelector('.lib-reader-shell');
  const fullBtn = document.getElementById('lib-fullscreen-btn');
  if (modal) modal.classList.toggle('is-fullscreen', libraryFullscreen);
  if (shell) shell.classList.toggle('is-fullscreen', libraryFullscreen);
  if (fullBtn) fullBtn.textContent = libraryFullscreen ? 'EXIT FULL' : 'FULL';
  // Keep body scroll locked while modal is open
  document.body.style.overflow = 'hidden';
  setTimeout(resizeEpubRenditionSafely, 60);
}

function toggleBookFit() {
  toggleReaderFullscreen();
}

// ---- Sync ----
function shouldUseLibraryServer() {
  return !!(window.axisAuthState?.authenticated && typeof supabaseClient !== 'undefined' && supabaseClient.mode === 'online');
}

async function loadLibraryFromServer({ silent = false } = {}) {
  if (!shouldUseLibraryServer()) {
    if (!tacticalLibraryState.activeBookId) renderLibraryView();
    return false;
  }

  try {
    const resp = await fetch('/api/library', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store'
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    await applyLibraryServerRows(data.rows || [], { silent });
    return true;
  } catch (e) {
    tacticalLibraryState.syncMode = 'local';
    tacticalLibraryState.lastError = e.message || 'Failed to load library';
    if (!tacticalLibraryState.activeBookId) renderLibraryView();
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
    return {
      id: row.id,
      title: row.title,
      author: row.author,
      type: row.book_type,
      currPage: (tacticalLibraryState.activeBookId === row.id && prev) ? prev.currPage : currPage,
      totalPages: (tacticalLibraryState.activeBookId === row.id && prev) ? prev.totalPages : totalPages,
      locationCfi: (tacticalLibraryState.activeBookId === row.id && prev?.locationCfi) ? prev.locationCfi : (row.location_cfi || null),
      carryForward: (tacticalLibraryState.activeBookId === row.id && prev) ? prev.carryForward : !!row.carry_forward,
      storagePath: row.storage_path || '',
      coverUrl: tacticalLibraryState.coverMap[row.id] || prev?.coverUrl || null,
      created_at: row.created_at
    };
  });

  persistLibraryMeta();
  tacticalLibraryState.syncMode = 'server';
  tacticalLibraryState.lastError = '';

  // CRITICAL: Never wipe the DOM while the user is actively reading or editing a book!
  if (!tacticalLibraryState.activeBookId && !tacticalLibraryState.editingBookId && !tacticalLibraryState.isUploading) {
    renderLibraryView();
  }
  return true;
}

async function manualLibrarySync() {
  await loadLibraryFromServer({ silent: false });
}

async function fetchLibraryBinaryFromServer(bookId) {
  const resp = await fetch(`/api/library?action=file&id=${encodeURIComponent(bookId)}`, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store'
  });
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
    // Strip large cover data URIs from localStorage (covers live in IndexedDB)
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
