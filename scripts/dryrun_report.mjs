import { supabaseRequest } from './lib/supabaseServer.js';

async function main() {
    const sessions = await supabaseRequest('fitness_sessions?select=id,split_name,logged_at&order=logged_at.asc');
    const sets = await supabaseRequest('fitness_sets?select=id,session_id,exercise_name,weight,reps,logged_at&order=logged_at.asc');

    console.log('=== FITNESS DATA DRY-RUN REPORT ===');
    console.log('Sessions:', sessions.length, 'Sets:', sets.length);
    console.log('');

    const setsBySession = new Map();
    for (const s of sets) {
        if (!setsBySession.has(s.session_id)) setsBySession.set(s.session_id, []);
        setsBySession.get(s.session_id).push(s);
    }

    // Signature for duplicate detection
    function sig(sessionId) {
        const rows = setsBySession.get(sessionId) || [];
        const ex = rows.map(r => `${r.exercise_name}:${r.weight}x${r.reps}`).sort().join('|');
        return ex;
    }

    // 1. Duplicate sessions (identical signature within 5 min)
    console.log('--- DUPLICATE SESSION CANDIDATES ---');
    let dupCount = 0;
    for (let i = 0; i < sessions.length; i++) {
        for (let j = i + 1; j < sessions.length; j++) {
            const a = sessions[i], b = sessions[j];
            const ta = new Date(a.logged_at).getTime();
            const tb = new Date(b.logged_at).getTime();
            if (Math.abs(ta - tb) > 5 * 60 * 1000) continue;
            if (sig(a.id) && sig(a.id) === sig(b.id)) {
                dupCount++;
                console.log(`DUP: ${a.id.slice(0,8)} (${a.logged_at}) and ${b.id.slice(0,8)} (${b.logged_at})`);
                console.log('     signature:', sig(a.id).slice(0, 120));
            }
        }
    }
    if (dupCount === 0) console.log('None found.');
    console.log('');

    // 2. Flagged anomalies
    console.log('--- FLAGGED ANOMALIES ---');
    // 2026-11-12 Reverse Pec Deck high weight
    const targetDate = '2026-11-12';
    const targetSessions = sessions.filter(s => String(s.logged_at).slice(0,10) === targetDate);
    for (const s of targetSessions) {
        const rows = setsBySession.get(s.id) || [];
        for (const r of rows) {
            const ex = String(r.exercise_name).toLowerCase();
            if (ex.includes('reverse pec') || ex.includes('pec deck') || ex.includes('shoulder extension')) {
                if (Number(r.weight) >= 30) {
                    console.log(`FLAG: ${targetDate} session ${s.id.slice(0,8)} Reverse Pec Deck weight ${r.weight} (other days 20-25). Possible different machine/typo.`);
                }
            }
            if (ex.includes('lateral raise')) {
                if (Number(r.weight) <= 7.5) {
                    console.log(`FLAG: ${targetDate} session ${s.id.slice(0,8)} Lateral Raise weight ${r.weight} (other days higher). Possible typo.`);
                }
            }
        }
    }
    if (targetSessions.length === 0) console.log('No sessions on 2026-11-12 found.');

    // 3. Summary by split
    console.log('');
    console.log('--- SESSIONS BY SPLIT ---');
    const bySplit = {};
    for (const s of sessions) {
        bySplit[s.split_name] = (bySplit[s.split_name] || 0) + 1;
    }
    for (const [k, v] of Object.entries(bySplit)) console.log(`${k}: ${v}`);

    // 4. Unique exercise names
    console.log('');
    console.log('--- UNIQUE EXERCISE NAMES IN DATA ---');
    const names = new Set(sets.map(s => s.exercise_name));
    for (const n of [...names].sort()) console.log(' ', n);
}

main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
