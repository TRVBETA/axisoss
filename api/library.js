import { isAuthenticatedRequest } from '../lib/axisAuth.js';
import { supabaseHeaders, supabaseRequest } from '../lib/supabaseServer.js';
import { runReaderAiAssist } from '../lib/readerAiServer.js';

const BUCKET = 'axis_files';
const MAX_BOOK_BYTES = 100 * 1024 * 1024; // 100 MB hard cap on upload

function decodeIncomingBinary(binaryBase64, mimeType = 'application/octet-stream') {
  if (!binaryBase64) return null;
  let payload = binaryBase64;
  let detectedMime = mimeType;

  const dataUrlMatch = String(binaryBase64).match(/^data:([^;]+);base64,(.+)$/);
  if (dataUrlMatch) {
    detectedMime = dataUrlMatch[1] || mimeType;
    payload = dataUrlMatch[2];
  }

  return {
    mimeType: detectedMime,
    buffer: Buffer.from(payload, 'base64')
  };
}

async function createSignedUploadUrl(storagePath) {
  const headers = supabaseHeaders({ 'Content-Type': 'application/json' });
  const url = `${process.env.SUPABASE_URL}/storage/v1/object/upload/sign/${BUCKET}/${storagePath}`;
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({})
  });
  const text = await response.text();
  let parsed = {};
  try { parsed = JSON.parse(text); } catch {}
  if (!response.ok || !parsed?.url) {
    throw new Error(parsed?.message || parsed?.error || text.slice(0, 200) || 'SIGNED UPLOAD URL FAILED');
  }
  const rel = String(parsed.url || '');
  const fullUrl = rel.startsWith('http')
    ? rel
    : `${process.env.SUPABASE_URL}/storage/v1${rel.startsWith('/') ? '' : '/'}${rel}`;
  return {
    signedUploadUrl: fullUrl,
    token: parsed.token || '',
    storagePath,
    publicUrl: `${process.env.SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${storagePath}`
  };
}

async function uploadToStorage(storagePath, binaryBase64, mimeType) {
  const decoded = decodeIncomingBinary(binaryBase64, mimeType);
  if (!decoded) throw new Error('BINARY PAYLOAD REQUIRED');
  if (decoded.buffer.length > MAX_BOOK_BYTES) {
    throw new Error(`BOOK TOO LARGE (max ${MAX_BOOK_BYTES / 1024 / 1024} MB)`);
  }

  const { buffer, mimeType: finalMime } = decoded;
  const headers = supabaseHeaders({
    'Content-Type': finalMime,
    'x-upsert': 'true'
  });

  const bucketUrl = `${process.env.SUPABASE_URL}/storage/v1/object/${BUCKET}/${storagePath}`;
  const response = await fetch(bucketUrl, {
    method: 'POST',
    headers,
    body: buffer
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(text.slice(0, 220) || 'STORAGE UPLOAD FAILED');
  }

  try {
    return JSON.parse(text);
  } catch {
    return { ok: true };
  }
}

async function downloadFromStorage(storagePath) {
  const headers = supabaseHeaders();
  const url = `${process.env.SUPABASE_URL}/storage/v1/object/${BUCKET}/${storagePath}`;
  const response = await fetch(url, {
    method: 'GET',
    headers
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(text.slice(0, 220) || 'STORAGE DOWNLOAD FAILED');
  }

  const contentType = response.headers.get('content-type') || 'application/octet-stream';
  const arrayBuffer = await response.arrayBuffer();
  const base64 = Buffer.from(arrayBuffer).toString('base64');
  return { base64, contentType };
}

export default async function handler(req, res) {
  if (!isAuthenticatedRequest(req)) {
    return res.status(401).json({ ok: false, error: 'UNAUTHORIZED' });
  }

  if (req.method === 'GET') {
    try {
      const action = String(req.query?.action || '').trim().toLowerCase();
      if (action === 'file') {
        const id = String(req.query?.id || '').trim();
        if (!id) return res.status(400).json({ ok: false, error: 'BOOK ID REQUIRED' });

        const rows = await supabaseRequest(`library_books?id=eq.${encodeURIComponent(id)}&select=id,storage_path,book_type,title,author`);
        const book = Array.isArray(rows) ? rows[0] : rows;
        if (!book?.storage_path) {
          return res.status(404).json({ ok: false, error: 'BOOK FILE NOT FOUND' });
        }

        const file = await downloadFromStorage(book.storage_path);
        return res.status(200).json({
          ok: true,
          id: book.id,
          bookType: book.book_type,
          title: book.title,
          author: book.author,
          contentType: file.contentType,
          binaryBase64: file.base64
        });
      }

      if (action === 'notes') {
        const id = String(req.query?.id || '').trim();
        if (!id) return res.status(400).json({ ok: false, error: 'BOOK ID REQUIRED' });
        try {
          const rows = await supabaseRequest(`library_notes?book_id=eq.${encodeURIComponent(id)}&select=book_id,notes,updated_at&limit=1`);
          const row = Array.isArray(rows) ? rows[0] : rows;
          return res.status(200).json({ ok: true, notes: Array.isArray(row?.notes) ? row.notes : [], persisted: !!row });
        } catch (err) {
          if (/library_notes|42P01|does not exist|relation/i.test(String(err?.message || ''))) {
            return res.status(200).json({ ok: true, notes: [], persisted: false, needsMigration: true });
          }
          throw err;
        }
      }

      if (action === 'fileurl') {
        const id = String(req.query?.id || '').trim();
        if (!id) return res.status(400).json({ ok: false, error: 'BOOK ID REQUIRED' });
        const rows = await supabaseRequest(`library_books?id=eq.${encodeURIComponent(id)}&select=id,storage_path`);
        const book = Array.isArray(rows) ? rows[0] : rows;
        if (!book?.storage_path) return res.status(404).json({ ok: false, error: 'BOOK FILE NOT FOUND' });
        const publicUrl = `${process.env.SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${book.storage_path}`;
        return res.status(200).json({ ok: true, url: publicUrl });
      }

      const rows = await supabaseRequest('library_books?select=id,title,author,book_type,curr_page,total_pages,carry_forward,storage_path,location_cfi,created_at&order=created_at.desc&limit=100')
        .catch((err) => {
          // Older DBs without location_cfi: fall back to prior select.
          if (/location_cfi|column/i.test(String(err?.message || ''))) {
            return supabaseRequest('library_books?select=id,title,author,book_type,curr_page,total_pages,carry_forward,storage_path,created_at&order=created_at.desc&limit=100');
          }
          throw err;
        });
      return res.status(200).json({ ok: true, rows: rows || [] });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message || 'FAILED TO LOAD LIBRARY' });
    }
  }

  if (req.method === 'POST') {
    try {
      const action = String(req.body?.action || '').trim().toLowerCase();

      if (action === 'upload-url') {
        const rawBookId = String(req.body?.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
        const bookId = rawBookId || `lib-${Date.now()}`;
        const bookType = String(req.body?.bookType || '').trim().toLowerCase();
        if (!['pdf', 'epub'].includes(bookType)) {
          return res.status(400).json({ ok: false, error: 'BOOK TYPE MUST BE PDF OR EPUB' });
        }
        const storagePath = `library/${bookId}.${bookType === 'pdf' ? 'pdf' : 'epub'}`;
        const signed = await createSignedUploadUrl(storagePath);
        return res.status(200).json({ ok: true, id: bookId, ...signed });
      }

      if (action === 'register') {
        const bookId = String(req.body?.id || '').trim();
        const title = String(req.body?.title || '').trim();
        const author = String(req.body?.author || 'Unknown').trim();
        const bookType = String(req.body?.bookType || '').trim().toLowerCase();
        const storagePath = String(req.body?.storagePath || '').trim();
        const currPage = Number(req.body?.currPage || 0);
        const totalPages = Number(req.body?.totalPages || 0) || 100;
        const carryForward = req.body?.carryForward !== false;
        if (!bookId || !title || !['pdf', 'epub'].includes(bookType) || !storagePath) {
          return res.status(400).json({ ok: false, error: 'MISSING REGISTER FIELDS' });
        }
        const rows = await supabaseRequest('library_books?on_conflict=id', {
          method: 'POST',
          headers: supabaseHeaders({ Prefer: 'resolution=merge-duplicates,return=representation' }),
          body: {
            id: bookId,
            title,
            author,
            book_type: bookType,
            curr_page: currPage,
            total_pages: totalPages,
            carry_forward: carryForward,
            storage_path: storagePath
          }
        });
        return res.status(200).json({ ok: true, row: Array.isArray(rows) ? rows[0] : rows });
      }

      if (action === 'rename') {
        const id = String(req.body?.id || '').trim();
        if (!id) return res.status(400).json({ ok: false, error: 'BOOK ID REQUIRED' });
        const patch = {};
        if (typeof req.body?.title === 'string' && req.body.title.trim()) patch.title = req.body.title.trim().slice(0, 160);
        if (typeof req.body?.author === 'string') patch.author = req.body.author.trim().slice(0, 120) || 'Unknown';
        if (req.body?.totalPages != null && Number(req.body.totalPages) > 0) patch.total_pages = Math.round(Number(req.body.totalPages));
        if (typeof req.body?.carryForward === 'boolean') patch.carry_forward = req.body.carryForward;
        const rows = await supabaseRequest(`library_books?id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: patch
        });
        return res.status(200).json({ ok: true, row: Array.isArray(rows) ? rows[0] : rows });
      }

      if (action === 'notes-save') {
        const id = String(req.body?.id || '').trim();
        if (!id) return res.status(400).json({ ok: false, error: 'BOOK ID REQUIRED' });
        const rawNotes = Array.isArray(req.body?.notes) ? req.body.notes : [];
        const allowedColors = new Set(['sand', 'sage', 'amber', 'rose']);
        const cleanNotes = rawNotes.slice(0, 300).map((n) => {
          const rects = Array.isArray(n?.rects)
            ? n.rects.slice(0, 60).map((r) => ({
              x: Math.max(0, Math.min(1, Number(r?.x || 0))),
              y: Math.max(0, Math.min(1, Number(r?.y || 0))),
              w: Math.max(0, Math.min(1, Number(r?.w || 0))),
              h: Math.max(0, Math.min(1, Number(r?.h || 0)))
            })).filter((r) => r.w > 0 && r.h > 0)
            : [];
          return {
            id: String(n?.id || `note-${Date.now()}`).slice(0, 64),
            kind: n?.kind === 'highlight' ? 'highlight' : 'note',
            quote: String(n?.quote || '').trim().slice(0, 1500),
            text: String(n?.text || '').trim().slice(0, 2000),
            color: allowedColors.has(String(n?.color || '')) ? String(n.color) : 'sand',
            locLabel: String(n?.locLabel || '').trim().slice(0, 80),
            page: n?.page != null ? Number(n.page) : null,
            pct: n?.pct != null ? Math.max(0, Math.min(100, Number(n.pct))) : null,
            cfi: typeof n?.cfi === 'string' ? n.cfi.slice(0, 2048) : null,
            cfiRange: typeof n?.cfiRange === 'string' ? n.cfiRange.slice(0, 2048) : null,
            rects,
            createdAt: n?.createdAt || new Date().toISOString()
          };
        }).filter((n) => n.text.length > 0 || n.quote.length > 0);
        try {
          const rows = await supabaseRequest('library_notes?on_conflict=book_id', {
            method: 'POST',
            headers: supabaseHeaders({ Prefer: 'resolution=merge-duplicates,return=representation' }),
            body: { book_id: id, notes: cleanNotes, updated_at: new Date().toISOString() }
          });
          const saved = Array.isArray(rows) ? rows[0] : rows;
          return res.status(200).json({ ok: true, notes: saved?.notes || cleanNotes, persisted: true });
        } catch (err) {
          if (/library_notes|42P01|does not exist|relation/i.test(String(err?.message || ''))) {
            return res.status(200).json({ ok: true, notes: cleanNotes, persisted: false, needsMigration: true });
          }
          throw err;
        }
      }

      if (action === 'ai-assist') {
        const mode = ['translate', 'explain', 'keypoint', 'ask'].includes(String(req.body?.mode || ''))
          ? String(req.body.mode)
          : 'translate';
        const text = String(req.body?.text || '').trim();
        const targetLang = String(req.body?.targetLang || 'ar').trim().toLowerCase();
        const question = String(req.body?.question || '').trim();
        const bookTitle = String(req.body?.bookTitle || '').trim();
        const speed = req.body?.speed === 'groq' ? 'groq' : 'auto';
        if (!text) return res.status(400).json({ ok: false, error: 'SELECTED TEXT REQUIRED' });
        const result = await runReaderAiAssist({ mode, text, targetLang, question, bookTitle, speed });
        return res.status(200).json({ ok: true, ...result });
      }

      if (action === 'delete') {
        const id = String(req.body?.id || '').trim();
        if (!id) return res.status(400).json({ ok: false, error: 'BOOK ID REQUIRED' });

        const rows = await supabaseRequest(`library_books?id=eq.${encodeURIComponent(id)}&select=id,storage_path`);
        const book = Array.isArray(rows) ? rows[0] : rows;
        if (book?.storage_path) {
          const headers = supabaseHeaders();
          await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/${BUCKET}/${book.storage_path}`, { method: 'DELETE', headers });
        }
        await supabaseRequest(`library_books?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
        return res.status(200).json({ ok: true, message: 'BOOK DELETED' });
      }

      if (action === 'progress') {
        const id = String(req.body?.id || '').trim();
        if (!id) return res.status(400).json({ ok: false, error: 'BOOK ID REQUIRED' });
        const payload = {
          curr_page: Number(req.body?.currPage || 0),
          total_pages: Number(req.body?.totalPages || 100),
          carry_forward: !!req.body?.carryForward
        };
        // location_cfi is an epub.js CFI string for resume; tolerate missing column.
        const cfi = req.body?.locationCfi;
        if (typeof cfi === 'string' && cfi.length > 0 && cfi.length < 2048) {
          payload.location_cfi = cfi;
        }
        const rows = await supabaseRequest(`library_books?id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: payload
        }).catch((err) => {
          // If location_cfi column doesn't exist yet, retry without it.
          if (typeof cfi === 'string' && /location_cfi|column/i.test(String(err?.message || ''))) {
            const { location_cfi, ...rest } = payload;
            return supabaseRequest(`library_books?id=eq.${encodeURIComponent(id)}`, {
              method: 'PATCH',
              body: rest
            });
          }
          throw err;
        });
        return res.status(200).json({ ok: true, row: Array.isArray(rows) ? rows[0] : rows });
      }

      const bookId = String(req.body?.id || `lib-${Date.now()}`).trim();
      const title = String(req.body?.title || '').trim();
      const author = String(req.body?.author || 'AXIS ACTUAL').trim();
      const bookType = String(req.body?.bookType || '').trim().toLowerCase();
      const currPage = Number(req.body?.currPage || 0);
      const totalPages = Number(req.body?.totalPages || 0) || 100;
      const carryForward = !!req.body?.carryForward;
      const binaryBase64 = req.body?.binaryBase64 || '';
      const mimeType = String(req.body?.mimeType || '').trim() || (bookType === 'pdf' ? 'application/pdf' : 'application/epub+zip');

      if (!title || !bookType) {
        return res.status(400).json({ ok: false, error: 'TITLE AND BOOK TYPE REQUIRED' });
      }
      if (!['pdf', 'epub'].includes(bookType)) {
        return res.status(400).json({ ok: false, error: 'BOOK TYPE MUST BE PDF OR EPUB' });
      }
      if (!binaryBase64) {
        return res.status(400).json({ ok: false, error: 'BOOK BINARY REQUIRED' });
      }

      const storagePath = `library/${bookId}.${bookType === 'pdf' ? 'pdf' : 'epub'}`;
      await uploadToStorage(storagePath, binaryBase64, mimeType);

      const rows = await supabaseRequest('library_books?on_conflict=id', {
        method: 'POST',
        headers: supabaseHeaders({ Prefer: 'resolution=merge-duplicates,return=representation' }),
        body: {
          id: bookId,
          title,
          author,
          book_type: bookType,
          curr_page: currPage,
          total_pages: totalPages,
          carry_forward: carryForward,
          storage_path: storagePath
        }
      });

      return res.status(200).json({ ok: true, row: Array.isArray(rows) ? rows[0] : rows });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message || 'FAILED TO SAVE LIBRARY BOOK' });
    }
  }

  return res.status(405).json({ ok: false, error: 'METHOD NOT ALLOWED' });
}