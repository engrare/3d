/* Engrare Admin — Gömülü Web Bambu Studio (Selkies WebRTC) modülü.
   Sıfır jQuery; yalnızca Dilimleyici sekmesi açıldığında lazy-load edilir.
   Firebase Admin + 2FA ID token'ı bambu-gate'e (/bambustudio/_auth) göndererek
   HttpOnly oturum çerezi alır ve iframe'i güvenli biçimde yükler. */

const BAMBU_BASE = 'https://edit-api.engrare.com/bambustudio';
const HEARTBEAT_MS = 15000;
const tabId = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
let ctx = null;
let mounted = false;
let loaded = false;
let loading = false;
let lastAuthAt = 0;
let heartbeatTimer = null;
let byeBound = false;

function sendPing() {
    if (!lastAuthAt) return;
    fetch(`${BAMBU_BASE}/_ping`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ tabId })
    }).then(async (res) => {
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        if (data && data.running === false) {
            loaded = false;
            setStatus('', 'Uykuda');
        }
    }).catch(() => {});
}

function startHeartbeat() {
    if (!byeBound) {
        byeBound = true;
        window.addEventListener('pagehide', sendBye);
    }
    if (heartbeatTimer) return;
    sendPing();
    heartbeatTimer = setInterval(sendPing, HEARTBEAT_MS);
}

function stopHeartbeat() {
    if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
    }
}

function sendBye() {
    if (!lastAuthAt) return;
    try {
        fetch(`${BAMBU_BASE}/_bye`, {
            method: 'POST',
            credentials: 'include',
            keepalive: true,
            headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify({ tabId })
        }).catch(() => {});
    } catch {}
}

function injectStyles() {
    if (document.getElementById('bambu-mod-css')) return;
    const s = document.createElement('style');
    s.id = 'bambu-mod-css';
    s.textContent = `
        .bambu-wrap { display: flex; flex-direction: column; gap: 10px; }
        .bambu-bar {
            display: flex; align-items: center; justify-content: space-between;
            flex-wrap: wrap; gap: 10px;
            background: var(--card-bg, #fff); border: 1px solid var(--border-color, #e2e8f0);
            border-radius: 12px; padding: 10px 14px;
        }
        .bambu-bar-left { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .bambu-bar-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .bambu-pill {
            display: inline-flex; align-items: center; gap: 6px;
            font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 999px;
            background: var(--bg-subtle, #f1f5f9); color: var(--text-muted, #64748b);
        }
        .bambu-pill.ok { background: rgba(22, 163, 74, .14); color: #16a34a; }
        .bambu-pill.err { background: rgba(220, 38, 38, .14); color: #dc2626; }
        .bambu-pill .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
        .bambu-hint {
            font-size: 12px; color: var(--text-muted, #64748b);
            background: var(--bg-subtle, #f8fafc); border: 1px solid var(--border-color, #e2e8f0);
            border-radius: 8px; padding: 4px 10px;
        }
        .bambu-hint code { font-family: ui-monospace, monospace; font-size: 11.5px; color: var(--text-color, #0f172a); }
        .bambu-btn {
            display: inline-flex; align-items: center; gap: 6px;
            border: 1px solid var(--border-color, #cbd5e1); background: var(--card-bg, #fff);
            color: var(--text-color, #0f172a); font-size: 12.5px; font-weight: 600;
            padding: 6px 12px; border-radius: 8px; cursor: pointer; text-decoration: none;
            transition: background .15s, border-color .15s;
        }
        .bambu-btn:hover { background: var(--bg-subtle, #f1f5f9); }
        .bambu-btn.primary { background: #16a34a; border-color: #16a34a; color: #fff; }
        .bambu-btn.primary:hover { background: #15803d; }
        .bambu-stage {
            position: relative; width: 100%; height: calc(100vh - 150px); min-height: 620px;
            background: #0b1120; border: 1px solid var(--border-color, #334155);
            border-radius: 14px; overflow: hidden;
        }
        .bambu-stage:fullscreen { height: 100vh; border-radius: 0; border: none; }
        .bambu-stage iframe { width: 100%; height: 100%; border: 0; display: block; background: #0b1120; }
        .bambu-overlay {
            position: absolute; inset: 0; display: flex; flex-direction: column;
            align-items: center; justify-content: center; gap: 12px; padding: 24px;
            background: rgba(11, 17, 32, .92); color: #e2e8f0; text-align: center; z-index: 2;
        }
        .bambu-overlay[hidden] { display: none; }
        .bambu-overlay p { margin: 0; max-width: 440px; font-size: 13.5px; color: #94a3b8; line-height: 1.5; }
        @media (max-width: 768px) {
            .bambu-stage { height: calc(100vh - 210px); min-height: 480px; }
            .bambu-hint { display: none; }
        }
    `;
    document.head.appendChild(s);
}

function setStatus(state, text) {
    const pill = document.getElementById('bambu-status-pill');
    if (!pill) return;
    pill.className = 'bambu-pill' + (state ? ' ' + state : '');
    pill.innerHTML = `<span class="dot"></span><span>${text}</span>`;
}

function setOverlay(show, title, desc, showRetry = false) {
    const ov = document.getElementById('bambu-overlay');
    if (!ov) return;
    ov.hidden = !show;
    if (!show) return;
    ov.innerHTML = `
        <i class="fa-solid ${showRetry ? 'fa-triangle-exclamation' : 'fa-spinner fa-spin'}" style="font-size:28px;color:${showRetry ? '#f59e0b' : '#22c55e'};"></i>
        <div style="font-weight:700;font-size:15px;">${title}</div>
        <p>${desc}</p>
        ${showRetry ? '<button type="button" class="bambu-btn primary" id="bambu-retry-btn"><i class="fa-solid fa-rotate-right"></i> Tekrar Dene</button>' : ''}
    `;
    const retry = document.getElementById('bambu-retry-btn');
    if (retry) retry.addEventListener('click', () => connect(true));
}

function mountShell() {
    const host = document.getElementById('slicer-host');
    if (!host || mounted) return;
    mounted = true;
    injectStyles();
    host.innerHTML = `
        <div class="bambu-wrap">
            <div class="bambu-bar">
                <div class="bambu-bar-left">
                    <span id="bambu-status-pill" class="bambu-pill"><span class="dot"></span><span>Bekliyor</span></span>
                    <span class="bambu-hint"><i class="fa-regular fa-folder-open"></i> Dosyalar: <code>Masaüstü / Musteriler</code> &amp; <code>PortreIsler</code></span>
                </div>
                <div class="bambu-bar-right">
                    <button type="button" class="bambu-btn" id="bambu-reload-btn" title="Oturumu yenile ve yeniden bağlan"><i class="fa-solid fa-rotate-right"></i> Yenile</button>
                    <button type="button" class="bambu-btn" id="bambu-fs-btn" title="Tam ekran aç"><i class="fa-solid fa-expand"></i> Tam Ekran</button>
                    <button type="button" class="bambu-btn primary" id="bambu-newtab-btn" title="Ayrı tarayıcı sekmesinde aç"><i class="fa-solid fa-arrow-up-right-from-square"></i> Yeni Sekme</button>
                </div>
            </div>
            <div class="bambu-stage" id="bambu-stage">
                <div class="bambu-overlay" id="bambu-overlay"></div>
                <iframe id="bambu-iframe" title="Engrare Bambu Studio" allow="clipboard-read; clipboard-write; fullscreen; autoplay"></iframe>
            </div>
        </div>
    `;

    document.getElementById('bambu-reload-btn').addEventListener('click', () => connect(true));
    document.getElementById('bambu-fs-btn').addEventListener('click', () => {
        const st = document.getElementById('bambu-stage');
        if (!st) return;
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else st.requestFullscreen?.().catch(() => {});
    });
    document.getElementById('bambu-newtab-btn').addEventListener('click', async () => {
        const ok = await ensureAuth(false);
        if (ok) window.open(`${BAMBU_BASE}/`, '_blank', 'noopener');
    });
}

async function ensureAuth(force = false) {
    if (!ctx || !ctx.getIdToken) return null;
    if (!force && lastAuthAt && Date.now() - lastAuthAt < 6 * 60 * 60 * 1000) {
        const res = await fetch(`${BAMBU_BASE}/_status`, { credentials: 'include' }).catch(() => null);
        if (res && res.ok) {
            const st = await res.json().catch(() => ({}));
            if (st.ready) return 'running';
        }
    }
    const token = await ctx.getIdToken();
    if (!token) throw new Error('Yönetici oturumu bulunamadı.');
    const res = await fetch(`${BAMBU_BASE}/_auth`, {
        method: 'POST',
        credentials: 'include',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ tabId })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
        throw new Error(data.error || `Yetkilendirme başarısız (${res.status})`);
    }
    lastAuthAt = Date.now();
    return data.state || 'running';
}

async function waitUntilReady(maxWaitMs = 60000) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < maxWaitMs) {
        const res = await fetch(`${BAMBU_BASE}/_status`, { credentials: 'include' }).catch(() => null);
        if (res && res.ok) {
            const st = await res.json().catch(() => ({}));
            if (st.ready) return true;
        }
        await new Promise((r) => setTimeout(r, 1500));
    }
    return false;
}

async function connect(force = false) {
    mountShell();
    if (loading) return;
    if (loaded && !force && Date.now() - lastAuthAt < 6 * 60 * 60 * 1000) return;
    loading = true;
    setStatus('', 'Bağlanıyor…');
    setOverlay(true, 'Bambu Studio oturumu doğrulanıyor…', 'Sunucudaki canlı Bambu Studio bağlantısı açılıyor.');

    try {
        const state = await ensureAuth(force);
        if (!state) return;
        startHeartbeat();
        if (state !== 'running') {
            setStatus('', 'Uyanıyor…');
            setOverlay(true, 'Bambu Studio uykudan uyandırılıyor…', 'İlk açılış yaklaşık 10–15 saniye sürebilir. Admin sekmesi açık kaldıkça hazır bekler.');
            const ready = await waitUntilReady(60000);
            if (!ready) {
                throw new Error('Bambu Studio zamanında yanıt vermedi.');
            }
        }
        const frame = document.getElementById('bambu-iframe');
        if (!frame) return;
        const targetUrl = `${BAMBU_BASE}/` + (force ? `?r=${Date.now()}` : '');
        await new Promise((resolve) => {
            let done = false;
            const finish = () => { if (!done) { done = true; resolve(); } };
            frame.onload = finish;
            setTimeout(finish, 6000);
            frame.src = targetUrl;
        });
        loaded = true;
        setOverlay(false);
        setStatus('ok', 'Canlı');
    } catch (err) {
        loaded = false;
        setStatus('err', 'Bağlantı Hatası');
        setOverlay(
            true,
            'Bambu Studio bağlantısı kurulamadı',
            `${err && err.message ? err.message : 'Sunucuya ulaşılamadı.'} Sunucu tüneli veya bambustudio konteyneri kapalı olabilir.`,
            true
        );
    } finally {
        loading = false;
    }
}

export function init(context) {
    ctx = context;
    mountShell();
}

export function open(force = false) {
    return connect(force);
}

export function reset() {
    sendBye();
    stopHeartbeat();
    loaded = false;
    lastAuthAt = 0;
    const frame = document.getElementById('bambu-iframe');
    if (frame) frame.src = 'about:blank';
    setStatus('', 'Uykuda');
}
