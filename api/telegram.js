import { isAuthenticatedRequest } from '../lib/axisAuth.js';
/* ------------------------------------------
   AXIS OS // api/telegram.js
   One Telegram bot for workout, nutrition, task capture,
   and optional voice transcription.
   ------------------------------------------ */

import { fetchCoreData, toggleTodo, createTodo } from '../lib/coreDataServer.js';
import { getDailyTelemetry } from '../lib/dailyServer.js';
import { gradeDay } from '../lib/axisScoreV4.js';
import { parseWorkoutText, writeWorkoutSession, inferSplitName, getMovementPatternForExercise, SPLIT_MAP, SPLIT_SPEC, SPLIT_RULES, FIXED_SPLIT_ORDER, getScheduledSplitForDate, getNextScheduledSplitForDate, getSplitDayState, setSplitDayState, undoLatestWorkoutSession } from '../lib/fitnessServer.js';
import { recordSleepHandoffEvent, recordSleepHours } from './sleep.js';
import { fetchRitualsState } from '../lib/ritualsServer.js';
import { groqParseWorkout, hasGroqParser, shouldAttemptGroqFallback } from '../lib/groqWorkoutParser.js';
import { geminiParseWorkout, hasGeminiParser } from '../lib/geminiWorkoutParser.js';
const TELEGRAM_VOICE_MODEL = process.env.GROQ_TRANSCRIBE_MODEL || 'whisper-large-v3-turbo';

/* v63 FAULT LOCK
   Telegram re-delivers every webhook update until it sees HTTP 200.
   Two rules keep one bad update from becoming a reply storm:
   1) Every POST path below MUST end in a 200 (faults included).
   2) update_ids are remembered per instance so a re-delivery that slips
      through is ignored instead of re-processed. */
const TELEGRAM_MAX_FILE_BYTES = 20 * 1024 * 1024; // getFile hard limit
const RECENT_UPDATE_TTL_MS = 24 * 60 * 60 * 1000;
const recentTelegramUpdates = new Map(); // update_id -> first seen timestamp

function hasSeenTelegramUpdate(updateId) {
    const seenAt = recentTelegramUpdates.get(updateId);
    if (!seenAt) return false;
    if (Date.now() - seenAt > RECENT_UPDATE_TTL_MS) {
        recentTelegramUpdates.delete(updateId);
        return false;
    }
    return true;
}

function rememberTelegramUpdate(updateId) {
    if (recentTelegramUpdates.size >= 1000) {
        const oldestKey = recentTelegramUpdates.keys().next().value;
        recentTelegramUpdates.delete(oldestKey);
    }
    recentTelegramUpdates.set(updateId, Date.now());
}

export { telegramTodoLabel, buildDashboardMessage, buildDashboardKeyboard, buildRitualPromptMessage, buildRitualCreatedMessage };

export default async function handler(req, res) {
    // ---- Scheduled 8pm Cairo evening debrief ping (Vercel Cron) ----
    if (req.method === 'GET' && String(req.query?.cron || '') === 'evening-ping') {
        const auth = req.headers.authorization || '';
        const cronOk = !!(process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`);
        if (!cronOk && !isAuthenticatedRequest(req)) {
            return res.status(401).json({ ok: false, error: 'UNAUTHORIZED CRON' });
        }
        const masterChatId = String(process.env.AXIS_MASTER_CHAT_ID || '').trim();
        if (!masterChatId || !process.env.TELEGRAM_BOT_TOKEN) {
            return res.status(200).json({ ok: false, status: 'TELEGRAM_NOT_CONFIGURED' });
        }
        try {
            const ping = await buildEveningPingMessage();
            await safeTelegramReply(masterChatId, ping.text, { replyMarkup: buildDashboardKeyboard(ping.todos) });
            return res.status(200).json({ ok: true, status: 'EVENING_PING_SENT', openTasks: ping.openCount });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err.message || 'EVENING_PING_FAILED' });
        }
    }

    if (req.method !== 'POST') {
        if (!isAuthenticatedRequest(req)) {
            return res.status(200).json({ status: 'AXIS TELEGRAM BRIDGE // STANDBY' });
        }
        const botToken = process.env.TELEGRAM_BOT_TOKEN || '';
        const masterChatId = String(process.env.AXIS_MASTER_CHAT_ID || '').trim();
        if (!botToken) {
            return res.status(200).json({
                ok: false,
                status: 'AXIS TELEGRAM BRIDGE // UNCONFIGURED',
                configured: false,
                masterChatLocked: !!masterChatId,
                voiceEnabled: !!process.env.GROQ_API_KEY
            });
        }
        try {
            const [meResp, webhookResp] = await Promise.all([
                fetch(`https://api.telegram.org/bot${botToken}/getMe`),
                fetch(`https://api.telegram.org/bot${botToken}/getWebhookInfo`)
            ]);
            const meData = await meResp.json().catch(() => ({}));
            const webhookData = await webhookResp.json().catch(() => ({}));
            const telegramOk = !!(meResp.ok && meData?.ok && meData?.result);
            const webhook = webhookData?.result || {};
            return res.status(200).json({
                ok: telegramOk,
                status: telegramOk ? 'AXIS TELEGRAM BRIDGE // ONLINE' : 'AXIS TELEGRAM BRIDGE // DEGRADED',
                configured: true,
                botUsername: meData?.result?.username || '',
                botId: meData?.result?.id || null,
                masterChatLocked: !!masterChatId,
                voiceEnabled: !!process.env.GROQ_API_KEY,
                webhookUrl: webhook.url || '',
                pendingUpdates: Number(webhook.pending_update_count || 0),
                lastErrorDate: webhook.last_error_date || null,
                lastErrorMessage: webhook.last_error_message || '',
                hasCustomCertificate: !!webhook.has_custom_certificate
            });
        } catch (error) {
            return res.status(200).json({
                ok: false,
                status: 'AXIS TELEGRAM BRIDGE // DEGRADED',
                configured: true,
                masterChatLocked: !!masterChatId,
                voiceEnabled: !!process.env.GROQ_API_KEY,
                error: String(error?.message || error || 'Probe failed')
            });
        }
    }

    const update = req.body || {};

    // v63: drop re-delivered updates immediately.
    const updateId = Number(update.update_id || 0);
    if (updateId) {
        if (hasSeenTelegramUpdate(updateId)) {
            return res.status(200).json({ status: 'DUPLICATE_UPDATE_IGNORED' });
        }
        rememberTelegramUpdate(updateId);
    }

    const callback = update.callback_query;
    const incoming = update.message || update.edited_message;

    const chatId = callback?.message?.chat?.id || incoming?.chat?.id || 0;
    if (!chatId) {
        return res.status(200).json({ status: 'NO TELEGRAM CHAT PAYLOAD' });
    }

    const masterChatId = parseInt(process.env.AXIS_MASTER_CHAT_ID || '0', 10);
    if (!masterChatId) {
        // AXIS_MASTER_CHAT_ID not configured. The bot cannot safely
        // identify the owner. Refuse to act — but still answer 200 so
        // Telegram does not re-deliver this update forever.
        return res.status(200).json({
            status: 'AXIS_MASTER_CHAT_ID NOT CONFIGURED',
            error: 'set AXIS_MASTER_CHAT_ID in Vercel env vars and redeploy'
        });
    }
    if (chatId !== masterChatId) {
        if (callback?.id) await safeAnswerCallback(callback.id, 'Access denied');
        await safeTelegramReply(chatId, '🛑 ACCESS DENIED // CIVILIAN IDENTIFIER DETECTED');
        return res.status(200).json({ status: 'UNAUTHORIZED' });
    }

    try {
        if (callback) {
            await handleTelegramCallback(callback);
            return res.status(200).json({ status: 'CALLBACK_HANDLED' });
        }

        if (!incoming) {
            return res.status(200).json({ status: 'NO MESSAGE PAYLOAD' });
        }

        const extraction = await extractIncomingTextOrTranscript(incoming);
        const rawText = String(extraction.text || '').trim();
        if (!rawText) {
            const hint = extraction.source === 'too_big'
                ? '⚠️ File too large for the voice bridge (20MB max). Send text or a shorter voice note.'
                : '⚠️ Send text, or send a voice note if voice transcription is enabled.';
            await safeTelegramReply(chatId, hint, {
                replyMarkup: buildMainMenuInline()
            });
            return res.status(200).json({ status: 'NO_TEXT_CONTENT' });
        }

        const lowered = rawText.toLowerCase();

        if (lowered === '/start' || lowered === '/help' || lowered === '/menu') {
            await safeTelegramReply(chatId, buildHelpMessage(), { replyMarkup: buildMainMenuInline() });
            return res.status(200).json({ status: 'HELP_SENT' });
        }

        if (lowered === '/ping') {
            await safeTelegramReply(chatId, 'THE REVOLUTION // ONLINE & READY', { replyMarkup: buildMainMenuInline() });
            return res.status(200).json({ status: 'PONG' });
        }

        if (lowered === '/cancel') {
            await safeTelegramReply(chatId, 'Cancelled.', { replyMarkup: buildMainMenuInline() });
            return res.status(200).json({ status: 'CANCELLED' });
        }

        if (lowered === '/log' || lowered === '/workout') {
            const splitDay = getScheduledSplitForDate();
            await safeTelegramReply(chatId, buildWorkoutPromptMessage(splitDay), { replyMarkup: splitDay ? buildWorkoutInline() : buildSplitDayPickInline() });
            return res.status(200).json({ status: 'WORKOUT_PROMPT_SENT', splitDay: splitDay || 'REST' });
        }

        if (lowered === '/splitday') {
            await safeTelegramReply(chatId, buildSplitDayAskMessage(false), { replyMarkup: buildSplitDayPickInline() });
            return res.status(200).json({ status: 'SPLIT_DAY_ASKED' });
        }

        if (lowered === '/eat' || lowered === '/food') {
            await safeTelegramReply(chatId, buildNutritionSleepMessage(), { replyMarkup: buildMainMenuInline() });
            return res.status(200).json({ status: 'NUTRITION_SLEEP' });
        }

        if (lowered === '/done' || lowered === '/task') {
            await safeTelegramReply(chatId, buildTaskPromptMessage(), { replyMarkup: buildTaskInline() });
            return res.status(200).json({ status: 'TASK_PROMPT_SENT' });
        }

        if (lowered === '/dashboard') {
            const payload = await buildDashboardMessage();
            await safeTelegramReply(chatId, payload.text, { replyMarkup: buildDashboardKeyboard(payload.todos) });
            return res.status(200).json({ status: 'DASHBOARD_SENT' });
        }

        if (lowered === '/ping' || lowered === '/debrief') {
            const ping = await buildEveningPingMessage();
            await safeTelegramReply(chatId, ping.text, { replyMarkup: buildDashboardKeyboard(ping.todos) });
            return res.status(200).json({ status: 'EVENING_PING_SENT', openTasks: ping.openCount });
        }

        if (lowered === '/sleep' || lowered.startsWith('/sleep ')) {
            const arg = lowered.slice('/sleep'.length).trim();
            const parsedHrs = extractSleepHoursFromText(arg ? `slept ${arg}` : '');
            if (parsedHrs) {
                const logged = await recordSleepHours(parsedHrs);
                await safeTelegramReply(chatId, `☀️ SLEEP LOGGED // ${logged.hours}h synced to today's V4 score.`, { replyMarkup: buildMainMenuInline() });
                return res.status(200).json({ status: 'SLEEP_HOURS_LOGGED', hours: logged.hours });
            }
            await recordSleepHandoffEvent('sleep');
            await safeTelegramReply(chatId, '🌙 SLEEP STARTED\nRest well. Tap ☀️ Wake (or send /wake) when you get up.', {
                replyMarkup: buildInlineKeyboard([[{ text: '☀️ Wake', callback_data: 'sleep:wake' }, { text: '📊 Dashboard', callback_data: 'menu:dashboard' }]])
            });
            return res.status(200).json({ status: 'SLEEP_STARTED' });
        }

        if (lowered === '/wake') {
            const resWake = await recordSleepHandoffEvent('wake');
            const msg = resWake.computedHours
                ? `☀️ WAKE LOGGED // ${resWake.computedHours}h synced to today's V4 score.`
                : '☀️ WAKE LOGGED // (No prior /sleep tap found — send "slept 7.5h" to set hours directly.)';
            await safeTelegramReply(chatId, msg, { replyMarkup: buildMainMenuInline() });
            return res.status(200).json({ status: 'WAKE_LOGGED', hours: resWake.computedHours || null });
        }

        if (lowered.startsWith('/ritual')) {
            const title = stripLeadingCommand(rawText).replace(/^\/ritual\b/i, '').trim();
            if (!title) {
                await safeTelegramReply(chatId, buildRitualPromptMessage(), { replyMarkup: buildMainMenuInline() });
                return res.status(200).json({ status: 'RITUAL_PROMPT_SENT' });
            }
            try {
                const row = await createTodo({ title, isDaily: true, taskKind: 'ritual' });
                await safeTelegramReply(chatId, buildRitualCreatedMessage(row), { replyMarkup: buildMainMenuInline() });
                return res.status(200).json({ status: 'RITUAL_CREATED' });
            } catch (e) {
                await safeTelegramReply(chatId, `⚠️ Ritual failed: ${truncate(String(e.message || 'Unknown failure'), 160)}`, { replyMarkup: buildMainMenuInline() });
                return res.status(200).json({ status: 'RITUAL_FAULT' });
            }
        }

        if (lowered.startsWith('/task')) {
            const parsed = parseTaskCommand(stripLeadingCommand(rawText).replace(/^\/task\b/i, '').trim());
            if (!parsed.title) {
                await safeTelegramReply(chatId, buildTaskPromptMessage(), { replyMarkup: buildMainMenuInline() });
                return res.status(200).json({ status: 'TASK_PROMPT_SENT' });
            }
            try {
                const row = await createTodo({
                    title: parsed.title,
                    isDaily: !!parsed.daily,
                    taskKind: 'task',
                    points: parsed.points == null ? undefined : parsed.points,
                    tag: parsed.tag
                });
                await safeTelegramReply(chatId, buildTaskCreatedMessage(row), { replyMarkup: buildMainMenuInline() });
                return res.status(200).json({ status: 'TASK_CREATED' });
            } catch (e) {
                await safeTelegramReply(chatId, '⚠️ Task failed: ' + truncate(String(e.message || 'Unknown failure'), 160), { replyMarkup: buildMainMenuInline() });
                return res.status(200).json({ status: 'TASK_FAULT' });
            }
        }

        if (lowered.startsWith('/split')) {
            const splitDay = await getSplitDayState();
            await safeTelegramReply(chatId, buildSplitMessage(rawText, splitDay), { replyMarkup: buildSplitInline() });
            return res.status(200).json({ status: 'SPLIT_SENT' });
        }

        if (lowered.startsWith('/undo')) {
            try {
                const undone = await undoLatestWorkoutSession();
                if (!undone) {
                    await safeTelegramReply(chatId, '⚠️ No workout session to undo.', { replyMarkup: buildMainMenuInline() });
                } else {
                    await safeTelegramReply(chatId, `🗑️ UNDONE // ${undone.splitName || 'session'} (${String(undone.loggedAt || '').slice(0, 10)})`, { replyMarkup: buildMainMenuInline() });
                }
            } catch (e) {
                await safeTelegramReply(chatId, '⚠️ Undo failed: ' + truncate(String(e.message || 'Unknown'), 160), { replyMarkup: buildMainMenuInline() });
            }
            return res.status(200).json({ status: 'UNDO_DONE' });
        }

        if (lowered.startsWith('/eat ') || lowered.startsWith('/food ') || lowered.startsWith('ate ')) {
            // NUTRITION_SLEEP (v62): food logging retired — MFP is the source.
            await safeTelegramReply(chatId, buildNutritionSleepMessage(), { replyMarkup: buildMainMenuInline() });
            return res.status(200).json({ status: 'NUTRITION_SLEEP' });
        }

        const backdate = extractWorkoutBackdate(stripLeadingCommand(rawText));
        const payloadText = backdate.text;

        const naturalSleepHours = extractSleepHoursFromText(payloadText);
        if (naturalSleepHours) {
            const logged = await recordSleepHours(naturalSleepHours);
            await safeTelegramReply(chatId, `☀️ SLEEP LOGGED // ${logged.hours}h synced to today's V4 score.`, { replyMarkup: buildMainMenuInline() });
            return res.status(200).json({ status: 'SLEEP_HOURS_LOGGED', hours: logged.hours });
        }

        const localExercises = parseWorkoutText(payloadText);
        let exercises = localExercises;
        let usedGroq = false;
        let usedGemini = false;

        const tryAiParse = async () => {
            if (hasGroqParser()) {
                try {
                    const aiExercises = await groqParseWorkout(payloadText);
                    if (aiExercises.length >= localExercises.length && aiExercises.length > 0) {
                        exercises = aiExercises;
                        usedGroq = true;
                        return true;
                    }
                } catch (groqErr) {
                    console.error('Groq fallback parse failed:', groqErr);
                }
            }
            if (hasGeminiParser()) {
                try {
                    const aiExercises = await geminiParseWorkout(payloadText);
                    if (aiExercises.length >= localExercises.length && aiExercises.length > 0) {
                        exercises = aiExercises;
                        usedGemini = true;
                        return true;
                    }
                } catch (geminiErr) {
                    console.error('Gemini fallback parse failed:', geminiErr);
                }
            }
            return false;
        };

        if (shouldAttemptGroqFallback(payloadText, localExercises) || hasGeminiParser()) {
            await tryAiParse();
        }

        if (exercises.length) {
            const splitName = inferSplitName(exercises);
            const result = await writeWorkoutSession({ splitName, exercises, loggedAt: backdate.loggedAt });
            const mainHits = exercises.filter(ex => getMovementPatternForExercise(ex.exercise)).length;
            // Fixed Sun/Mon/Tue (+ optional Wed) schedule — never shifts on log.
            const nextScheduled = getNextScheduledSplitForDate();
            await safeTelegramReply(chatId, buildWorkoutConfirmationMessage(result, exercises, mainHits, usedGroq, usedGemini, extraction.source, backdate.backdated, backdate.loggedAt, nextScheduled), {
                replyMarkup: buildMainMenuInline()
            });
            return res.status(200).json({ status: 'FITNESS_SYNCED', backdated: backdate.backdated, nextScheduled });
        }

        const taskResult = await matchTodoCandidatesFromText(payloadText, extraction.source);
        if (taskResult.candidates.length) {
            await safeTelegramReply(chatId, buildTaskChoiceMessage(taskResult), {
                replyMarkup: buildTaskChoiceInline(taskResult.candidates, taskResult.confident)
            });
        } else {
            await safeTelegramReply(chatId, buildNoTaskMatchMessage(taskResult), {
                replyMarkup: buildMainMenuInline()
            });
        }
        return res.status(200).json({ status: 'TASK_MATCH_READY' });
    } catch (e) {
        console.error('Telegram Bridge Error:', e);
        await safeTelegramReply(chatId, `⚠️ SYSTEM BRIDGE FAULT\n${truncate(String(e.message || 'Unknown failure'), 320)}`, {
            replyMarkup: buildMainMenuInline()
        });
        // v63: ALWAYS 200. A non-200 tells Telegram to re-deliver this exact
        // update, and every re-delivery used to send this fault again — that
        // is what turned one bad file into hundreds of bridge-fault messages.
        return res.status(200).json({ status: 'BRIDGE_FAULT_HANDLED', error: e.message || 'UNKNOWN_ERROR' });
    }
}

async function handleTelegramCallback(callback) {
    const chatId = callback.message?.chat?.id;
    const messageId = callback.message?.message_id;
    const data = String(callback.data || '');

    if (!chatId || !messageId) {
        if (callback.id) await safeAnswerCallback(callback.id, 'Missing callback context');
        return;
    }

    if (data === 'menu:help') {
        await safeEditTelegramMessage(chatId, messageId, buildHelpMessage(), { replyMarkup: buildMainMenuInline() });
        await safeAnswerCallback(callback.id);
        return;
    }

    if (data === 'menu:dashboard') {
        const payload = await buildDashboardMessage();
        await safeEditTelegramMessage(chatId, messageId, payload.text, { replyMarkup: buildDashboardKeyboard(payload.todos) });
        await safeAnswerCallback(callback.id, 'Dashboard');
        return;
    }

    if (data === 'dashboard:refresh') {
        const payload = await buildDashboardMessage();
        await safeEditTelegramMessage(chatId, messageId, payload.text, { replyMarkup: buildDashboardKeyboard(payload.todos) });
        await safeAnswerCallback(callback.id, 'Refreshed');
        return;
    }

    if (data === 'sleep:start') {
        await recordSleepHandoffEvent('sleep');
        const payload = await buildDashboardMessage();
        await safeEditTelegramMessage(chatId, messageId, `🌙 Sleep started.\n\n${payload.text}`, { replyMarkup: buildDashboardKeyboard(payload.todos) });
        await safeAnswerCallback(callback.id, '🌙 Sleep started');
        return;
    }

    if (data === 'sleep:wake') {
        const resWake = await recordSleepHandoffEvent('wake');
        const payload = await buildDashboardMessage();
        const banner = resWake.computedHours
            ? `☀️ Wake logged (${resWake.computedHours}h).`
            : '☀️ Wake logged (send "slept 7.5h" if no prior sleep tap).';
        await safeEditTelegramMessage(chatId, messageId, `${banner}\n\n${payload.text}`, { replyMarkup: buildDashboardKeyboard(payload.todos) });
        await safeAnswerCallback(callback.id, resWake.computedHours ? `☀️ ${resWake.computedHours}h` : '☀️ Wake logged');
        return;
    }

    if (data === 'menu:workout') {
        const splitDay = getScheduledSplitForDate();
        await safeEditTelegramMessage(chatId, messageId, buildWorkoutPromptMessage(splitDay), { replyMarkup: splitDay ? buildWorkoutInline() : buildSplitDayPickInline() });
        await safeAnswerCallback(callback.id);
        return;
    }

    if (data === 'menu:splitday') {
        await safeEditTelegramMessage(chatId, messageId, buildSplitDayAskMessage(false), { replyMarkup: buildSplitDayPickInline() });
        await safeAnswerCallback(callback.id);
        return;
    }

    if (data.startsWith('splitday:set:')) {
        const day = decodeURIComponent(data.slice('splitday:set:'.length));
        if (!FIXED_SPLIT_ORDER.includes(day)) {
            await safeAnswerCallback(callback.id, 'Unknown split day');
            return;
        }
        await safeEditTelegramMessage(chatId, messageId, buildSplitDayLockedMessage(day), { replyMarkup: buildWorkoutInline() });
        await safeAnswerCallback(callback.id, day);
        return;
    }

    if (data === 'menu:nutrition') {
        await safeEditTelegramMessage(chatId, messageId, buildNutritionSleepMessage(), { replyMarkup: buildMainMenuInline() });
        await safeAnswerCallback(callback.id);
        return;
    }

    if (data === 'menu:task') {
        await safeEditTelegramMessage(chatId, messageId, buildTaskPromptMessage(), { replyMarkup: buildTaskInline() });
        await safeAnswerCallback(callback.id);
        return;
    }

    if (data === 'menu:split') {
        const splitDay = await getSplitDayState();
        await safeEditTelegramMessage(chatId, messageId, buildSplitMessage('/split all', splitDay), { replyMarkup: buildSplitInline() });
        await safeAnswerCallback(callback.id);
        return;
    }

    if (data.startsWith('split:')) {
        const key = data.split(':')[1] || 'all';
        const command = key === 'all' ? '/split all' : `/split ${key}`;
        const splitDay = await getSplitDayState();
        await safeEditTelegramMessage(chatId, messageId, buildSplitMessage(command, splitDay), { replyMarkup: buildSplitInline() });
        await safeAnswerCallback(callback.id);
        return;
    }

    if (data === 'task:cancel') {
        await safeEditTelegramMessage(chatId, messageId, 'Task capture cancelled.', { replyMarkup: buildMainMenuInline() });
        await safeAnswerCallback(callback.id, 'Cancelled');
        return;
    }

    if (data.startsWith('task:done:')) {
        const taskId = data.slice('task:done:'.length);
        const core = await fetchCoreData();
        const task = (core?.todos || []).find(item => item.id === taskId) || null;
        if (!task) {
            await safeEditTelegramMessage(chatId, messageId, 'That task is no longer available.', { replyMarkup: buildMainMenuInline() });
            await safeAnswerCallback(callback.id, 'Task missing');
            return;
        }
        await toggleTodo(taskId, true);
        await safeEditTelegramMessage(chatId, messageId, `✅ TASK DONE\n\n• ${task.title}`, { replyMarkup: buildMainMenuInline() });
        await safeAnswerCallback(callback.id, 'Task completed');
        return;
    }

    await safeAnswerCallback(callback.id, 'Unknown action');
}

const AUDIO_MIME_RE = /^audio\//i;
const AUDIO_EXT_RE = /\.(ogg|oga|opus|mp3|m4a|aac|wav|flac|webm|mp4|mpe?g)$/i;

async function extractIncomingTextOrTranscript(incoming) {
    const rawText = String(incoming.text || incoming.caption || '').trim();
    if (rawText) return { text: rawText, source: 'text' };

    // v63: only genuine audio reaches Groq. A "random file" (zip/pdf/apk/…)
    // used to be piped straight into transcription, faulted, and Telegram's
    // re-delivery loop multiplied that fault into a message storm.
    let fileMeta = incoming.voice || incoming.audio || null;
    if (!fileMeta && incoming.document) {
        const doc = incoming.document;
        if (AUDIO_MIME_RE.test(doc.mime_type || '') || AUDIO_EXT_RE.test(doc.file_name || '')) {
            fileMeta = doc;
        }
    }
    if (!fileMeta?.file_id) return { text: '', source: 'none' };
    const sizeBytes = Number(fileMeta.file_size || 0);
    if (sizeBytes > TELEGRAM_MAX_FILE_BYTES) return { text: '', source: 'too_big' };
    const transcript = await transcribeTelegramFile(fileMeta.file_id);
    return { text: transcript, source: 'voice' };
}

async function transcribeTelegramFile(fileId) {
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    if (!botToken) throw new Error('TELEGRAM_BOT_TOKEN MISSING');
    if (!process.env.GROQ_API_KEY) throw new Error('GROQ_API_KEY REQUIRED FOR VOICE TRANSCRIPTION');

    const fileMetaResp = await fetch(`https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`, {
        signal: AbortSignal.timeout(10000)
    });
    const fileMeta = await fileMetaResp.json().catch(() => ({}));
    const filePath = fileMeta?.result?.file_path;
    if (!fileMetaResp.ok || !filePath) throw new Error('FAILED TO FETCH TELEGRAM FILE PATH');

    const fileResp = await fetch(`https://api.telegram.org/file/bot${botToken}/${filePath}`, {
        signal: AbortSignal.timeout(20000)
    });
    if (!fileResp.ok) throw new Error('FAILED TO DOWNLOAD TELEGRAM AUDIO');
    const buffer = await fileResp.arrayBuffer();
    const form = new FormData();
    form.append('model', TELEGRAM_VOICE_MODEL);
    form.append('file', new Blob([buffer]), filePath.split('/').pop() || 'voice.ogg');

    const groqResp = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
        body: form,
        signal: AbortSignal.timeout(30000)
    });
    const data = await groqResp.json().catch(() => ({}));
    if (!groqResp.ok || !data?.text) throw new Error(data?.error?.message || data?.error || 'VOICE TRANSCRIPTION FAILED');
    return String(data.text || '').trim();
}

async function matchTodoCandidatesFromText(text, source = 'text') {
    const core = await fetchCoreData();
    const todos = (core?.todos || []).filter(todo => !todo.is_done);
    const normalizedText = normalizeCaptureText(text);
    const phrases = normalizedText.split(/[\n,.!?;]+/).map(part => part.trim()).filter(Boolean);

    const scored = todos
        .map(todo => ({ id: todo.id, title: todo.title, score: scoreTodoAgainstText(todo.title, normalizedText, phrases) }))
        .filter(item => item.score >= 0.45)
        .sort((a, b) => b.score - a.score);

    const confident = scored.filter(item => item.score >= 0.72).slice(0, 3);
    const candidates = (confident.length ? confident : scored).slice(0, 3);

    return {
        source,
        transcript: text,
        confident: confident.length > 0,
        candidates
    };
}

function normalizeCaptureText(text) {
    return String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function scoreTodoAgainstText(title, normalizedText, phrases) {
    const normTitle = normalizeCaptureText(title);
    if (!normTitle) return 0;
    if (normalizedText.includes(normTitle)) return 1;

    const todoTokens = new Set(normTitle.split(' ').filter(Boolean));
    let best = 0;
    for (const phrase of phrases) {
        const phraseTokens = new Set(String(phrase).split(' ').filter(Boolean));
        const overlap = [...todoTokens].filter(token => phraseTokens.has(token)).length;
        const score = overlap / Math.max(todoTokens.size, 1);
        if (score > best) best = score;
    }
    return best;
}

function stripLeadingCommand(text) {
    return String(text || '').replace(/^\/(log|session|workout|done|task|eat|food)\b/i, '').trim();
}
// /task <title> [#tag] [+N]
// Mirrors the site's task capture: a title, an optional #tag, and optional
// explicit points. Points are clamped to V4 rules by createTodo, so passing
// +5 on a low-tier task is silently capped rather than gaming the score.
function parseTaskCommand(text) {
  const raw = String(text || '').trim();
  if (!raw) return { title: '', tag: null, points: null, daily: false };
  let title = raw;
  let tag = null;
  let points = null;
  let daily = false;
  const tagMatch = title.match(/\b#([A-Za-z][A-Za-z0-9_-]*)\s*$/);
  if (tagMatch) { tag = tagMatch[1].toLowerCase(); title = title.slice(0, tagMatch.index).trim(); }
  const ptsMatch = title.match(/\+(\d{1,3})\s*$/);
  if (ptsMatch) { points = Math.max(0, parseInt(ptsMatch[1], 10)); title = title.slice(0, ptsMatch.index).trim(); }
  if (/\bdaily\b/i.test(title)) { daily = true; title = title.replace(/\bdaily\b/i, '').trim(); }
  return { title, tag, points, daily };
}

function buildTaskPromptMessage() {
    return [
        'TASK CAPTURE',
        '',
        'Send what you finished:',
        'finish hero export',
        'edited intro reel #body',
        'moodboard done +5',
        'read 10 pages daily'
    ].join('\n');
}

function buildTaskCreatedMessage(row) {
    const pts = Number(row.points || 0) ? ' ' + Number(row.points) + 'pts' : '';
    const tag = row.tag ? ' [' + String(row.tag).toUpperCase() + ']' : '';
    return [
        '✅ TASK ADDED',
        '',
        '• ' + escapeTelegramHtml(row.title || 'Task') + tag + pts,
        '',
        'Tick it off in the Dashboard.'
    ].join('\n');
}


// ---- Dashboard ----
// A read-only surface inside Telegram: today's score, the open tasks, and
// one-tap completion. Everything here is a button or a menu — no typing
// required, so it works as a replacement for the site when you're on the
// move and only need to check / tick things off.

function escapeTelegramHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function telegramTodoLabel(todo) {
  const tag = todo.tag ? ` [${String(todo.tag).toUpperCase()}]` : '';
  const pts = Number(todo.points || 0) ? ` ${Number(todo.points)}pts` : '';
  const mustWin = todo.must_win ? ' ⚡' : '';
  const kind = String(todo.task_kind || 'task') === 'ritual' ? ' ♻' : '';
  return `${escapeTelegramHtml(todo.title)}${kind}${tag}${pts}${mustWin}`;
}

// Cairo-axis day key: shift by -6h so the day flips at 6am local (matches
// coreDataServer.currentAxisDayKey). Keeps "done today" aligned with how
// tasks are stamped server-side regardless of where Vercel runs.
function axisTodayKey() {
  const shifted = new Date(Date.now() - 6 * 60 * 60 * 1000);
  return shifted.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
}

function isDoneToday(todo) {
  return String(todo.completed_day_key || '') === axisTodayKey();
}

async function buildDashboardMessage() {
  let core, telemetry;
  try { core = await fetchCoreData(); } catch { core = { todos: [], rank: {} }; }
  try { telemetry = await getDailyTelemetry(); } catch { telemetry = { day_score_v4: 0, grade_v4: 'ROT', effort_v4: 0, work_points_v4: 0 }; }

  const allTodos = core.todos || [];
  const open = allTodos.filter(t => !t.is_done);
  const doneToday = allTodos.filter(t => t.is_done && isDoneToday(t));
  const doneEarlier = allTodos.filter(t => t.is_done && !isDoneToday(t));
  const openRituals = open.filter(t => String(t.task_kind || 'task') === 'ritual');
  const openTasks = open.filter(t => String(t.task_kind || 'task') !== 'ritual');
  const doneRitualsToday = doneToday.filter(t => String(t.task_kind || 'task') === 'ritual');
  const grade = gradeDay(Number(telemetry.day_score_v4 || 0), Number(telemetry.effort_v4 || 0));

  const lines = [];
  lines.push('📊 DASHBOARD');
  lines.push('');
  lines.push(`TODAY'S SCORE  ${Number(telemetry.day_score_v4 || 0)}/100  ${grade.label}`);
  lines.push(`EFFORT        ${Number(telemetry.effort_v4 || 0)}/90`);
  lines.push(`WORK POINTS   ${Number(telemetry.work_points_v4 || 0)}/40`);
  lines.push(`RANK          ${escapeTelegramHtml(core.rank?.shortLabel || '—')}`);
  lines.push('');

  if (openRituals.length) {
    lines.push(`♻ RITUALS  ${openRituals.length}`);
    openRituals.slice(0, 5).forEach(t => lines.push(`· ${telegramTodoLabel(t)}`));
    if (openRituals.length > 5) lines.push(`… and ${openRituals.length - 5} more`);
    lines.push('');
  }

  if (openTasks.length) {
    lines.push(`☑ TASKS  ${openTasks.length}`);
    openTasks.slice(0, 8).forEach((t, i) => {
      lines.push(`${String.fromCharCode(65 + i)} ${telegramTodoLabel(t)}`);
    });
    if (openTasks.length > 8) lines.push(`… and ${openTasks.length - 8} more`);
    lines.push('');
  } else if (!openRituals.length) {
    lines.push('✅ Nothing left to do today.');
    lines.push('');
  }

  if (doneRitualsToday.length) {
    lines.push(`DONE TODAY  ${doneRitualsToday.length}`);
    doneRitualsToday.slice(0, 3).forEach(t => lines.push(`✓ ${telegramTodoLabel(t)}`));
    lines.push('');
  }

  if (doneEarlier.length) {
    lines.push(`DONE EARLIER  ${doneEarlier.length} (prior days)`);
    doneEarlier.slice(0, 2).forEach(t => lines.push(`✓ ${telegramTodoLabel(t)}`));
    lines.push('');
  }

  lines.push('Pick a task to mark done, or use the menu below.');
  return { text: lines.join('\n'), todos: openTasks };
}

function extractSleepHoursFromText(text) {
  const clean = String(text || '').trim().toLowerCase();
  if (!clean) return null;
  const match = clean.match(/^(?:i\s+)?(?:slept|sleep)\s+(?:for\s+)?(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)?\b/);
  if (!match) return null;
  const hours = parseFloat(match[1]);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24) return null;
  return Math.round(hours * 10) / 10;
}

function buildDashboardKeyboard(todos) {
  const open = (todos || []).filter(t => !t.is_done).slice(0, 8);
  const rows = open.map((t, i) => ([
    { text: `${String.fromCharCode(65 + i)} • ${truncate(t.title, 24)}`, callback_data: `task:done:${t.id}` }
  ]));
  rows.push([
    { text: '🌙 Sleep', callback_data: 'sleep:start' },
    { text: '☀️ Wake', callback_data: 'sleep:wake' }
  ]);
  rows.push([
    { text: '⟲ Refresh', callback_data: 'dashboard:refresh' },
    { text: 'Home', callback_data: 'menu:help' }
  ]);
  return buildInlineKeyboard(rows);
}

async function buildEveningPingMessage() {
  const [daily, core, ritualsRes] = await Promise.all([
    getDailyTelemetry().catch(() => ({})),
    fetchCoreData().catch(() => ({ todos: [] })),
    fetchRitualsState().catch(() => null)
  ]);
  const score = Number(daily?.day_score_v4 || 0);
  const grade = gradeDay(score).label;
  const mustWinDone = !!daily?.must_win_done_v4;
  const todos = (core?.todos || []).filter(t => t.task_kind !== 'ritual');
  const open = todos.filter(t => !t.is_done);

  const pendingRituals = [];
  if (ritualsRes?.state) {
    const tk = ritualsRes.todayKey;
    const bodyDone = (ritualsRes.state.bodyWorkDays?.[tk]?.doneIds || []).length;
    if (bodyDone < 5) pendingRituals.push(`Body Work (${bodyDone}/5)`);
    const neckEntry = ritualsRes.state.neck?.days?.[tk];
    const neckDone = neckEntry?.completed || (neckEntry?.dirs?.length || 0) >= 4;
    if (!neckDone) pendingRituals.push(`Neck Training (L${ritualsRes.state.neck?.level || 1})`);
    const faceEntry = ritualsRes.state.face?.days?.[tk];
    if (!faceEntry?.pm) pendingRituals.push('Face · PM Acretin/Recovery');
  }

  const lines = [
    `🔔 THE REVOLUTION // EVENING CHECK-IN`,
    `Score: ${score} (${grade}) · Must-win: ${mustWinDone ? 'DONE ✓' : 'OPEN ⚠️'}`,
    ''
  ];

  if (open.length) {
    lines.push(`REMAINING TASKS (${open.length}):`);
    open.slice(0, 8).forEach((t, i) => {
      lines.push(`${String.fromCharCode(65 + i)}. ${t.title}${t.must_win ? ' [MUST-WIN]' : ''}`);
    });
  } else {
    lines.push('REMAINING TASKS: All clear ✓');
  }

  if (pendingRituals.length) {
    lines.push('', `PENDING RITUALS: ${pendingRituals.join(' · ')}`);
  }

  const missingSignals = [];
  if (!Number(daily?.sleep_hours || 0)) missingSignals.push('Sleep not logged');
  if (!Number(daily?.protein_grams || 0)) missingSignals.push('MFP nutrition not synced');
  if (missingSignals.length) {
    lines.push('', `STILL MISSING: ${missingSignals.join(' · ')}`);
  }

  lines.push('', 'Tap a task below to finish it, or tap 🌙 Sleep when done for the night.');
  return { text: lines.join('\n'), todos, openCount: open.length };
}

// "yesterday incline 80x8" / "2026-11-05 incline 80x8" / "5/11 incline 80x8" /
// "3 days ago incline 80x8" used to be silently logged as today (or only
// yesterday). Detect a backdating cue or explicit date, strip it, and pin the
// session to midday UTC on that date (midday keeps the date stable no matter
// what hour the message is sent).
function extractWorkoutBackdate(text) {
    const cleaned = String(text || '').trim();
    const now = new Date();

    function toNoon(d) {
        d.setUTCHours(12, 0, 0, 0);
        return d.toISOString();
    }

    // "yesterday" / "last night"
    if (/\b(yesterday|last\s+night)\b/i.test(cleaned)) {
        const d = new Date(Date.now() - 24 * 60 * 60 * 1000);
        return {
            text: cleaned.replace(/\b(yesterday|last\s+night)\b/gi, ' ').replace(/[ \t]+/g, ' ').trim(),
            loggedAt: toNoon(d),
            backdated: true
        };
    }

    // "N days ago"
    const daysAgo = cleaned.match(/\b(\d{1,2})\s+days?\s+ago\b/i);
    if (daysAgo) {
        const n = parseInt(daysAgo[1], 10);
        if (n >= 1 && n <= 60) {
            const d = new Date(Date.now() - n * 24 * 60 * 60 * 1000);
            return {
                text: cleaned.replace(daysAgo[0], ' ').replace(/[ \t]+/g, ' ').trim(),
                loggedAt: toNoon(d),
                backdated: true
            };
        }
    }

    // ISO date "YYYY-MM-DD" (optionally followed by time-like text we ignore)
    const iso = cleaned.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
    if (iso) {
        const d = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 12, 0, 0, 0));
        if (!Number.isNaN(d.getTime())) {
            return {
                text: cleaned.replace(iso[0], ' ').replace(/[ \t]+/g, ' ').trim(),
                loggedAt: d.toISOString(),
                backdated: true
            };
        }
    }

    // "DD/MM" or "DD/MM/YYYY" (day-first, common outside US)
    const dmy = cleaned.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}))?\b/);
    if (dmy) {
        const day = Number(dmy[1]);
        const month = Number(dmy[2]);
        const year = dmy[3] ? Number(dmy[3]) : now.getUTCFullYear();
        const d = new Date(Date.UTC(year, month - 1, day, 12, 0, 0, 0));
        if (!Number.isNaN(d.getTime()) && d.getUTCMonth() === month - 1 && d.getUTCDate() === day) {
            // if date is in the future (e.g. typed 5/11 meaning last year context unlikely), roll back a year
            if (d.getTime() > Date.now() + 24 * 60 * 60 * 1000) d.setUTCFullYear(d.getUTCFullYear() - 1);
            return {
                text: cleaned.replace(dmy[0], ' ').replace(/[ \t]+/g, ' ').trim(),
                loggedAt: d.toISOString(),
                backdated: true
            };
        }
    }

    return { text: cleaned, loggedAt: undefined, backdated: false };
}

function buildHelpMessage() {
    return [
        'THE REVOLUTION',
        '',
        'Tap a button below or send text / voice.',
        '',
        '📊 /dashboard → today\'s score + open tasks, one-tap done',
        '/log → today\'s fixed split (Sun/Mon/Tue + optional Wed)',
        '/undo → delete the most recent workout session',
        '/split → full Sun/Mon/Tue/Wed spec & rules · /splitday → pick any day',
        '/ritual <text> → add a daily ritual',
        '/task <text> [#tag] [+N] → add a task with the same scoring as the site',
        '/sleep · /wake · "slept 7.5h" → 1-tap or quick sleep log',
        '/ping → evening remaining-tasks & rituals check-in',
        '/done → tasks',
        'food → log in MyFitnessPal (syncs automatically)'
    ].join('\n');
}

function formatSplitExerciseLine(ex, idx) {
    const parts = [`${idx + 1}. ${ex.name} | ${ex.sets} | ${ex.start}`];
    if (ex.note) parts.push(`— ${ex.note}`);
    return parts.join(' ');
}

function formatFullSplitDay(dayKey) {
    const spec = SPLIT_SPEC[dayKey];
    if (!spec) return dayKey;
    return [
        spec.title,
        '',
        ...spec.exercises.map(formatSplitExerciseLine)
    ].join('\n');
}

function buildWorkoutPromptMessage(splitDay = null) {
    const header = ['WORKOUT // FIXED SCHEDULE', ''];
    if (splitDay && SPLIT_SPEC[splitDay]) {
        header.push(formatFullSplitDay(splitDay), '');
    } else {
        const next = getNextScheduledSplitForDate();
        header.push(
            `TODAY: REST DAY (Thu–Sat)`,
            `NEXT SCHEDULED: ${next.toUpperCase()}`,
            '',
            'Training off-day? Pick a session below or send sets directly.',
            ''
        );
    }
    return [
        ...header,
        'Send lines like:',
        'Incline Smith Press 20x8 20x7 15x10',
        'Cable Lateral Raise 12.5x12 10x14',
        'Leg Press 60x10 60x10 60x9'
    ].join('\n');
}

function buildSplitDayAskMessage() {
    const today = getScheduledSplitForDate();
    return [
        'FIXED SPLIT // SUN · MON · TUE (+ OPTIONAL WED)',
        '',
        `TODAY: ${today ? today.toUpperCase() : 'REST DAY (Thu–Sat)'}`,
        'Missing a day never shifts the schedule.',
        '',
        'Tap a day to view its full prescription:'
    ].join('\n');
}

function buildSplitDayPickInline() {
    return buildInlineKeyboard([
        [
            { text: 'Sun · Push', callback_data: `splitday:set:${encodeURIComponent('Sun — Upper Push')}` },
            { text: 'Mon · Lower', callback_data: `splitday:set:${encodeURIComponent('Mon — Lower + Hinge')}` }
        ],
        [
            { text: 'Tue · Pull', callback_data: `splitday:set:${encodeURIComponent('Tue — Upper Pull')}` },
            { text: 'Wed · Bonus', callback_data: `splitday:set:${encodeURIComponent('Wed — Bonus (Optional)')}` }
        ],
        [{ text: 'Main menu', callback_data: 'menu:help' }]
    ]);
}

function buildSplitDayLockedMessage(day) {
    return [
        formatFullSplitDay(day),
        '',
        'Send the session as text/voice lines (e.g. "Incline Smith Press 20x8 20x7").',
        'Fixed schedule: logging never shifts Sun/Mon/Tue.'
    ].join('\n');
}

function buildNutritionPromptMessage() {
    return [
        'NUTRITION',
        '',
        'Send lines like:',
        '3 eggs + 2 bread + 20g cheese',
        '400g rice, 200g chicken breast'
    ].join('\n');
}


function buildRitualPromptMessage() {
    return [
        'RITUAL',
        '',
        'Send the ritual you want to repeat daily:',
        'meditate 10 minutes',
        'read 10 pages',
        'journal 3 lines'
    ].join('\n');
}

function buildRitualCreatedMessage(row) {
    return [
        '✅ RITUAL ADDED',
        '',
        `• ${escapeTelegramHtml(row.title || 'Ritual')}`,
        '',
        'Repeats daily. Tick it off in the Dashboard.'
    ].join('\n');
}

function buildSplitStatusHeader(splitDay) {
    const next = getNextScheduledSplitForDate();
    return [
        `FIXED SPLIT // TODAY: ${splitDay ? splitDay.toUpperCase() : 'REST DAY'} · NEXT: ${next.toUpperCase()}`,
        'Sun Push · Mon Lower · Tue Pull · Wed Bonus (optional)',
        ''
    ];
}

function buildSplitMessage(rawText, splitDay = null) {
    const lowered = String(rawText || '').toLowerCase().trim();

    if (lowered.includes('rule') || lowered.includes('effort') || lowered.includes('progression')) {
        return ['EFFORT & PROGRESSION RULES', '', ...SPLIT_RULES].join('\n');
    }
    if (lowered === '/split' || lowered === '/split all') {
        const header = buildSplitStatusHeader(splitDay);
        const body = FIXED_SPLIT_ORDER.map(dayKey => {
            const spec = SPLIT_SPEC[dayKey];
            return [
                spec.title,
                ...spec.exercises.map(ex => `• ${ex.name} (${ex.sets}, ${ex.start})`)
            ].join('\n');
        }).join('\n\n');
        return [...header, body].join('\n');
    }
    if (lowered.includes('sun') || lowered.includes('push') || lowered.includes('upper a') || lowered.includes('1')) {
        return formatFullSplitDay('Sun — Upper Push');
    }
    if (lowered.includes('mon') || lowered.includes('lower') || lowered.includes('leg') || lowered.includes('hinge') || lowered.includes('2')) {
        return formatFullSplitDay('Mon — Lower + Hinge');
    }
    if (lowered.includes('tue') || lowered.includes('pull') || lowered.includes('upper b') || lowered.includes('3')) {
        return formatFullSplitDay('Tue — Upper Pull');
    }
    if (lowered.includes('wed') || lowered.includes('bonus') || lowered.includes('opt') || lowered.includes('4')) {
        return formatFullSplitDay('Wed — Bonus (Optional)');
    }
    return ['/split', '/split sun', '/split mon', '/split tue', '/split wed', '/split rules'].join('\n');
}

function buildWorkoutConfirmationMessage(result, exercises, mainHits, usedGroq = false, usedGemini = false, source = 'text', backdated = false, loggedAt = null, nextScheduled = null) {
    return [
        `⚡ FITNESS // ${source.toUpperCase()}`,
        '',
        `SPLIT: ${result.splitName}`,
        `EXERCISES: ${result.exerciseCount}`,
        `SETS: ${result.setCount}`,
        `PARSER: ${usedGroq ? 'GROQ' : usedGemini ? 'GEMINI' : 'LOCAL'}`,
        ...(backdated ? [`LOGGED: BACKDATED${loggedAt ? ' (' + String(loggedAt).slice(0, 10) + ')' : ''}`] : []),
        '',
        ...exercises.slice(0, 8).map(ex => `• ${ex.exercise}: ${ex.sets.map(s => `${s.reps}x${s.weight}kg`).join(', ')}`),
        ...(nextScheduled ? ['', `NEXT SCHEDULED: ${nextScheduled.toUpperCase()} (fixed schedule)`] : [])
    ].join('\n');
}

function buildNutritionConfirmationMessage(result) {
    return [
        '🍽️ NUTRITION SYNCED',
        '',
        `ITEMS: ${result.summary?.length || 0}`,
        `CAL: ${Math.round(result.totals?.calories || 0)}`,
        `PROTEIN: ${Math.round(result.totals?.protein || 0)}g`
    ].join('\n');
}

function buildTaskChoiceMessage(result) {
    if (result.candidates.length === 1 && result.confident) {
        return [
            `Task from ${result.source.toUpperCase()}`,
            '',
            `Did you finish this?`,
            `• ${result.candidates[0].title}`
        ].join('\n');
    }

    return [
        `Task from ${result.source.toUpperCase()}`,
        '',
        'Pick the task you finished:',
        ...result.candidates.map((item, index) => `${String.fromCharCode(65 + index)}. ${item.title}`)
    ].join('\n');
}

function buildNoTaskMatchMessage(result) {
    return [
        `⚠️ No confident task match from ${result.source.toUpperCase()}.`,
        '',
        `Transcript: ${truncate(result.transcript || '', 180)}`,
        '',
        'Try clearer wording or use /help.'
    ].join('\n');
}

function buildNutritionSleepMessage() {
    return [
        'NUTRITION RETIRED // v62',
        '',
        'Food logging moved to MyFitnessPal as the single source.',
        'Log meals + water in the MFP app — they land in The Revolution via the sync (auto or manual tap).',
        '',
        'Everything else works: /log → workout, /done → tasks, voice → same.'
    ].join('\n');
}

function buildInlineKeyboard(rows) {
    return { inline_keyboard: rows };
}

function buildMainMenuInline() {
    return buildInlineKeyboard([
        [
            { text: '📊 Dashboard', callback_data: 'menu:dashboard' },
            { text: 'Workout', callback_data: 'menu:workout' },
            { text: 'Tasks', callback_data: 'menu:task' }
        ],
        [
            { text: 'Splits', callback_data: 'menu:split' },
            { text: 'Help', callback_data: 'menu:help' }
        ]
    ]);
}

function buildWorkoutInline() {
    return buildInlineKeyboard([
        [{ text: 'Splits', callback_data: 'menu:split' }],
        [{ text: 'Main menu', callback_data: 'menu:help' }]
    ]);
}

function buildNutritionInline() {
    return buildInlineKeyboard([
        [{ text: 'Main menu', callback_data: 'menu:help' }]
    ]);
}

function buildTaskInline() {
    return buildInlineKeyboard([
        [{ text: 'Main menu', callback_data: 'menu:help' }]
    ]);
}

function buildSplitInline() {
    return buildInlineKeyboard([
        [
            { text: 'Sun · Push', callback_data: 'split:sun' },
            { text: 'Mon · Lower', callback_data: 'split:mon' }
        ],
        [
            { text: 'Tue · Pull', callback_data: 'split:tue' },
            { text: 'Wed · Bonus', callback_data: 'split:wed' }
        ],
        [
            { text: 'Rules', callback_data: 'split:rules' },
            { text: 'All', callback_data: 'split:all' }
        ],
        [{ text: 'Main menu', callback_data: 'menu:help' }]
    ]);
}

function buildTaskChoiceInline(candidates, confident = false) {
    if (!candidates.length) return buildMainMenuInline();
    if (candidates.length === 1 && confident) {
        return buildInlineKeyboard([
            [
                { text: 'Confirm', callback_data: `task:done:${candidates[0].id}` },
                { text: 'Cancel', callback_data: 'task:cancel' }
            ]
        ]);
    }
    const rows = candidates.map((item, index) => ([{ text: `${String.fromCharCode(65 + index)} • ${truncate(item.title, 24)}`, callback_data: `task:done:${item.id}` }]));
    rows.push([{ text: 'Cancel', callback_data: 'task:cancel' }]);
    return buildInlineKeyboard(rows);
}

function truncate(text, max = 300) {
    const value = String(text || '');
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

async function safeTelegramReply(chatId, text, options = {}) {
    try {
        await sendTelegramReply(chatId, text, options);
    } catch (e) {
        console.error('Telegram reply failed:', e);
    }
}

async function sendTelegramReply(chatId, text, options = {}) {
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    if (!botToken) return;

    const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            chat_id: chatId,
            text,
            reply_markup: options.replyMarkup || undefined
        })
    });

    if (!resp.ok) {
        const body = await resp.text();
        throw new Error(`TELEGRAM API REJECTED REPLY // ${truncate(body, 220)}`);
    }
}

async function safeEditTelegramMessage(chatId, messageId, text, options = {}) {
    try {
        await editTelegramMessage(chatId, messageId, text, options);
    } catch (e) {
        console.error('Telegram edit failed:', e);
    }
}

async function editTelegramMessage(chatId, messageId, text, options = {}) {
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    if (!botToken) return;
    await fetch(`https://api.telegram.org/bot${botToken}/editMessageText`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            chat_id: chatId,
            message_id: messageId,
            text,
            reply_markup: options.replyMarkup || undefined
        })
    });
}

async function safeAnswerCallback(callbackId, text = '') {
    try {
        await answerCallback(callbackId, text);
    } catch (e) {
        console.error('Telegram callback answer failed:', e);
    }
}

async function answerCallback(callbackId, text = '') {
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    if (!botToken || !callbackId) return;
    await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callback_query_id: callbackId, text: text || undefined })
    });
}
