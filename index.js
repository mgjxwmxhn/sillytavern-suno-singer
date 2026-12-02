const MODULE = 'suno-singer';
const LIB_KEY = 'suno-singer-library';
const ORB_KEY = 'suno-singer-orb';
const ctx = SillyTavern.getContext();

const DEFAULT_PROMPT = `你在为一段角色扮演剧情写歌，同时负责把歌交给 Suno 生成。根据下面的剧情，创作一首符合角色口吻和场景氛围的歌。
只输出 JSON，不要任何解释、不要 Markdown 代码块：
{"title":"歌名","style":"Suno 风格串","lyrics":"带分段标签的歌词"}

【style 写法】按这个顺序挑 3~5 个核心元素，逗号分隔，总共 120 字内（整段不超过 950 字符）：
曲风+子风格（city pop / indie folk / synthwave / boom bap / guofeng / post-rock）, 情绪（温柔/哀伤/热血/慵懒/空灵）, 主奏乐器要具体（fingerpicked acoustic guitar / distorted electric guitar / analog synth / Rhodes / 808 / guzheng / saxophone / brushed drums）, 人声（中文女声/中文男声/少年音/童声/合唱/breathy/falsetto/纯音乐）, 节奏用描述（slow / mid-tempo groove / four-on-the-floor / half-time / swung / synced）, 制作质感（tape saturation / vinyl crackle / lo-fi / reverb / dry intimate vocal / radio-ready / live room）
规则：
- 不写 BPM 数字（写 "128 BPM" 模型只当形容词），不写调性，不写真实歌手/乐队名；
- 不堆没有声音信息的词（好听、神曲、爆款、高级感），要具体到乐器和质感；
- 不要互相矛盾（lo-fi 不要配 stadium，intimate 不要配 wall of sound）；
- 有起伏就用箭头：soft verse → explosive chorus；融合风格给比例：70% folk + 20% hip-hop + 10% rock；
- 纯音乐就写 "纯音乐, 无人声"。

【lyrics 写法】
- 只有 [ ] 里的内容会被当成指令，方括号外的一律会被唱出来；
- 结构标签：[Intro] [Verse] [Pre-Chorus] [Chorus] [Bridge] [Outro]，需要时加 [Instrumental Break] [Guitar Solo]；
- 环境音/音效写在星号里：*雨打在窗上*、*远处列车驶过*；
- 每行 5~12 个字，副歌短、重复、好唱；主歌讲故事；4~16 行，随口哼唱 2~4 行；
- 语言跟剧情里角色说的一致，不要中英混排（除非剧情本来就这样）。

【title】12 字以内，有画面感，不要书名号。

剧情：
{{scenario}}`;

const DEFAULTS = {
    apiBase: 'http://127.0.0.1:3000',
    apiKey: '',
    defaultStyle: 'city pop, 中文女声, 温柔',
    negativeTags: '',
    instrumental: false,
    maxWaitSec: 300,
    pollSec: 4,
    autoPlay: true,
    enableTool: true,
    enableTag: true,
    contextMessages: 8,
    promptTemplate: DEFAULT_PROMPT,
    orbVisible: true,
    writeMode: 'main',
    writeApiBase: '',
    writeApiKey: '',
    writeApiModel: '',
    compressScene: false,
};

function cfg() {
    const settings = ctx.extensionSettings;
    if (!settings[MODULE] || typeof settings[MODULE] !== 'object') {
        settings[MODULE] = { ...DEFAULTS };
    }
    for (const key of Object.keys(DEFAULTS)) {
        if (settings[MODULE][key] === undefined) {
            settings[MODULE][key] = DEFAULTS[key];
        }
    }
    const template = String(settings[MODULE].promptTemplate || '');
    if (!template.trim() || (template.includes('曲风标签，逗号分隔，不超过40字') && !template.includes('【style 写法】'))) {
        settings[MODULE].promptTemplate = DEFAULT_PROMPT;
    }
    return settings[MODULE];
}

function saveCfg() {
    ctx.saveSettingsDebounced?.();
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function escapeHtml(text) {
    return String(text ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

function stripHtml(text) {
    return String(text ?? '')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function hashText(text) {
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
        hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
    }
    return hash;
}

async function api(path, options = {}) {
    const settings = cfg();
    const base = String(settings.apiBase || '').replace(/\/+$/, '');
    if (!base) {
        throw new Error('还没填 Suno API 地址');
    }
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (settings.apiKey) {
        headers.Authorization = 'Bearer ' + settings.apiKey;
    }
    let response;
    try {
        response = await fetch(base + path, { ...options, headers, mode: 'cors' });
    } catch (error) {
        throw new Error('连不上 API：' + (error?.message || error) + '（检查地址、跨域、服务是否在跑）');
    }
    const text = await response.text();
    let data = null;
    if (text) {
        try {
            data = JSON.parse(text);
        } catch {
            data = text;
        }
    }
    if (!response.ok) {
        if (response.status === 402) {
            throw new Error('Suno 额度用完了（402），换个号或等额度刷新');
        }
        const detail = typeof data === 'string' ? data : JSON.stringify(data);
        throw new Error(`HTTP ${response.status}: ${String(detail).slice(0, 300)}`);
    }
    return data;
}

async function requestSong({ title = '', style = '', lyrics = '', instrumental, negativeTags = '' }) {
    const settings = cfg();
    const useInstrumental = instrumental ?? settings.instrumental;
    const styleText = String(style || settings.defaultStyle || '').trim();
    const lyricsText = String(lyrics || '').trim();
    const titleText = String(title || '').trim();
    const excludeText = String(negativeTags || settings.negativeTags || '').trim();

    if (!styleText && !lyricsText) {
        throw new Error('没有曲风也没有歌词');
    }

    let data;
    if (lyricsText) {
        const payload = {
            prompt: lyricsText,
            tags: styleText,
            make_instrumental: !!useInstrumental,
            wait_audio: false,
        };
        if (titleText) {
            payload.title = titleText;
        }
        if (excludeText) {
            payload.negative_tags = excludeText;
        }
        try {
            data = await api('/api/custom_generate', { method: 'POST', body: JSON.stringify(payload) });
        } catch (error) {
            console.warn('[suno-singer] custom_generate failed, fallback:', error);
            data = await api('/api/generate', {
                method: 'POST',
                body: JSON.stringify({
                    prompt: `${styleText}\n${lyricsText}`.trim(),
                    make_instrumental: !!useInstrumental,
                    wait_audio: false,
                }),
            });
        }
    } else {
        data = await api('/api/generate', {
            method: 'POST',
            body: JSON.stringify({
                prompt: [styleText, titleText].filter(Boolean).join(' - '),
                make_instrumental: true,
                wait_audio: false,
            }),
        });
    }

    const items = Array.isArray(data) ? data : (Array.isArray(data?.data) ? data.data : []);
    const ids = items.map(item => item?.id || item?.clip_id).filter(Boolean);
    if (!ids.length) {
        throw new Error('接口没返回任务 ID：' + JSON.stringify(data).slice(0, 300));
    }
    return ids;
}

async function waitForSong(ids) {
    const settings = cfg();
    const deadline = Date.now() + Number(settings.maxWaitSec || 300) * 1000;
    let lastState = '';
    while (Date.now() < deadline) {
        const data = await api('/api/get?ids=' + encodeURIComponent(ids.join(',')));
        const list = Array.isArray(data) ? data : (Array.isArray(data?.data) ? data.data : []);
        const ready = list.find(item => item?.audio_url && ['complete', 'streaming', 'succeeded'].includes(String(item.status || '').toLowerCase()));
        if (ready) {
            return ready;
        }
        const state = list.map(item => item?.status).filter(Boolean).join(',');
        if (state && state !== lastState) {
            lastState = state;
            setStatus('生成中：' + state);
        }
        await sleep(Number(settings.pollSec || 4) * 1000);
    }
    throw new Error('等待超时，任务还没完成：' + ids.join(','));
}

function loadLibrary() {
    try {
        const list = JSON.parse(localStorage.getItem(LIB_KEY) || '[]');
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

function saveLibrary(list) {
    localStorage.setItem(LIB_KEY, JSON.stringify(list.slice(0, 120)));
}

function addToLibrary(song, meta = {}) {
    const list = loadLibrary();
    list.unshift({
        id: song.id || String(Date.now()),
        title: song.title || meta.title || '未命名',
        style: meta.style || '',
        lyrics: meta.lyrics || '',
        audioUrl: song.audio_url,
        imageUrl: song.image_url || '',
        createdAt: Date.now(),
        chatId: ctx.chatId || '',
        character: ctx.name2 || '',
    });
    saveLibrary(list);
    renderLibrary();
    updateLibCount();
}

function exportLibrary() {
    download('Suno曲库.json', JSON.stringify(loadLibrary(), null, 2));
}

async function importLibraryFile(file) {
    const text = await file.text();
    const incoming = JSON.parse(text);
    if (!Array.isArray(incoming)) {
        throw new Error('文件不是曲库数组');
    }
    const list = loadLibrary();
    const seen = new Set(list.map(item => String(item.audioUrl || item.id)));
    let added = 0;
    for (const item of incoming) {
        if (!item || !item.audioUrl) {
            continue;
        }
        const key = String(item.audioUrl || item.id);
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        list.push(item);
        added++;
    }
    saveLibrary(list);
    renderLibrary();
    updateLibCount();
    return added;
}

let queue = Promise.resolve();
function enqueue(task) {
    const run = queue.then(task, task);
    queue = run.catch(() => { });
    return run;
}

async function performSong(params = {}, { notify = false } = {}) {
    try {
        setBusy(true);
        setStatus('提交任务…');
        setProgress(true);
        const ids = await requestSong(params);
        setStatus('排队/生成中…');
        const song = await waitForSong(ids);
        const record = {
            title: song.title || params.title || '',
            style: params.style || cfg().defaultStyle,
            lyrics: params.lyrics || '',
        };
        addToLibrary(song, record);
        playSong(song, record.title);
        setStatus('完成：' + (record.title || song.id));
        if (notify) {
            ctx.sendSystemMessage?.('generic', `🎵 已生成《${record.title || '未命名'}》 ${song.audio_url}`);
        }
        return { ok: true, song, title: record.title };
    } catch (error) {
        console.error('[suno-singer]', error);
        setStatus('失败：' + (error?.message || error));
        return { ok: false, error: String(error?.message || error) };
    } finally {
        setBusy(false);
        setProgress(false);
    }
}

function collectSceneContext() {
    const settings = cfg();
    const parts = [];

    try {
        const book = globalThis.STBaiBaiBook;
        const snapshot = book?.getSnapshot?.() || book?.getCurrentSnapshot?.() || book?.snapshot;
        if (snapshot) {
            const situation = snapshot?.vars?.situation || snapshot?.sceneFocus?.situation || snapshot?.situation;
            const sceneDesc = snapshot?.scene?.desc || snapshot?.sceneFocus?.desc;
            if (situation) {
                parts.push('当前画面：' + String(situation));
            }
            if (sceneDesc) {
                parts.push('当前场景：' + String(sceneDesc));
            }
        }
    } catch (error) {
        console.debug('[suno-singer] 柏宝书快照读取失败', error);
    }

    const count = Math.max(2, Math.min(30, Number(settings.contextMessages) || 8));
    const tail = (ctx.chat || []).filter(message => !message.is_system).slice(-count);
    for (const message of tail) {
        const text = stripHtml(message.mes);
        if (!text) {
            continue;
        }
        const who = message.is_user ? (ctx.name1 || '用户') : (message.name || ctx.name2 || '角色');
        parts.push(`${who}：${text}`);
    }

    return parts.join('\n').slice(-6000);
}

function parseSongJson(raw) {
    const text = String(raw || '').replace(/```json/gi, '').replace(/```/g, '').trim();
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end <= start) {
        return null;
    }
    try {
        const data = JSON.parse(text.slice(start, end + 1));
        if (!data || typeof data !== 'object') {
            return null;
        }
        return {
            title: String(data.title || '').trim(),
            style: String(data.style || data.tags || '').trim(),
            lyrics: String(data.lyrics || data.prompt || '').trim(),
        };
    } catch {
        return null;
    }
}

const WRITE_SYSTEM = '你是资深的中文词曲作者，也是 Suno AI 的提示词工程师。你写出的 style 串和歌词结构清晰、具体、可被音乐模型执行，不堆无意义形容词，不使用真实歌手名。';

function chatCompletionsUrl(base) {
    const value = String(base || '').replace(/\/+$/, '');
    if (/\/chat\/completions$/i.test(value)) {
        return value;
    }
    if (/\/v1$/i.test(value)) {
        return value + '/chat/completions';
    }
    return value + '/v1/chat/completions';
}

async function callChatApi(prompt, { maxTokens = 1200, temperature = 0.9 } = {}) {
    const settings = cfg();
    if (!settings.writeApiBase || !settings.writeApiModel) {
        throw new Error('独立写词渠道没填地址或模型');
    }
    const headers = { 'Content-Type': 'application/json' };
    if (settings.writeApiKey) {
        headers.Authorization = 'Bearer ' + settings.writeApiKey;
    }
    let response;
    try {
        response = await fetch(chatCompletionsUrl(settings.writeApiBase), {
            method: 'POST',
            headers,
            body: JSON.stringify({
                model: settings.writeApiModel,
                messages: [
                    { role: 'system', content: WRITE_SYSTEM },
                    { role: 'user', content: prompt },
                ],
                temperature,
                max_tokens: maxTokens,
                stream: false,
            }),
        });
    } catch (error) {
        throw new Error('写词 API 连不上：' + (error?.message || error));
    }
    const text = await response.text();
    let data = null;
    try {
        data = JSON.parse(text);
    } catch {
        data = text;
    }
    if (!response.ok) {
        throw new Error('写词 API HTTP ' + response.status + '：' + String(typeof data === 'string' ? data : JSON.stringify(data)).slice(0, 200));
    }
    const content = data?.choices?.[0]?.message?.content;
    if (!content) {
        throw new Error('写词 API 返回为空：' + String(text).slice(0, 200));
    }
    return String(content);
}

async function callWriteChannel(prompt, options = {}) {
    if (cfg().writeMode === 'api') {
        return await callChatApi(prompt, options);
    }
    return await ctx.generateQuietPrompt({
        quietPrompt: prompt,
        responseLength: options.maxTokens || 900,
        removeReasoning: true,
        skipWIAN: true,
    });
}

async function compressScenario(scenarioText) {
    const prompt = `把下面的剧情压缩成一段 200 字以内的场景摘要，保留：地点、时间、在场人物、正在发生的事、情绪、能写成歌的意象。只输出摘要，不要解释。\n\n${scenarioText}`;
    const text = await callWriteChannel(prompt, { maxTokens: 500, temperature: 0.4 });
    return String(text || '').trim().slice(0, 1200);
}

async function writeFromScene({ autostart = false } = {}) {
    buildPanel();
    let scenario = collectSceneContext();
    if (!scenario) {
        setStatus('当前聊天还是空的，先聊几句');
        return { ok: false, error: '空聊天' };
    }
    setBusy(true);
    setStatus(cfg().compressScene ? '正在压缩剧情…' : '正在读剧情写歌…');
    setProgress(true);
    try {
        if (cfg().compressScene) {
            scenario = await compressScenario(scenario);
            setStatus('正在写歌…');
        }
        const prompt = String(cfg().promptTemplate || DEFAULT_PROMPT).replace('{{scenario}}', scenario);
        const raw = await callWriteChannel(prompt, { maxTokens: 1200, temperature: 0.9 });
        const data = parseSongJson(raw) || { title: '', style: cfg().defaultStyle, lyrics: stripHtml(raw) };
        if (!data.style) {
            data.style = cfg().defaultStyle;
        }
        fillForm(data);
        setStatus('写好了，检查一下再生成');
        if (autostart) {
            return await enqueue(() => performSong(data));
        }
        return { ok: true, data };
    } catch (error) {
        console.error('[suno-singer] writeFromScene', error);
        setStatus('写词失败：' + (error?.message || error));
        return { ok: false, error: String(error?.message || error) };
    } finally {
        setBusy(false);
        setProgress(false);
    }
}

let panel = null;
let orb = null;
let playerEl = null;
let audioEl = null;
let playerTitleEl = null;
let statusEl = null;
let progressEl = null;
let libraryEl = null;
let libCountEl = null;
let quotaEl = null;
let els = {};
let quotaRequested = false;

function setStatus(text) {
    if (statusEl) {
        statusEl.textContent = text;
    }
    els.status = text;
}

function setProgress(active) {
    progressEl?.classList.toggle('ss-active', !!active);
}

function setBusy(busy) {
    for (const element of [els.generate, els.fromScene, els.fromSceneNow]) {
        if (element) {
            element.disabled = !!busy;
        }
    }
}

function ensurePlayer() {
    if (playerEl?.isConnected) {
        return;
    }
    playerEl = document.createElement('div');
    playerEl.id = 'ss-player';
    playerEl.innerHTML = `
        <div class="ss-player-head">
            <span class="ss-player-title">Suno</span>
            <button type="button" class="ss-player-close" title="关闭">×</button>
        </div>
        <audio controls preload="none"></audio>`;
    document.body.append(playerEl);
    audioEl = playerEl.querySelector('audio');
    playerTitleEl = playerEl.querySelector('.ss-player-title');
    playerEl.querySelector('.ss-player-close').addEventListener('click', () => {
        audioEl.pause();
        playerEl.remove();
        playerEl = null;
        audioEl = null;
        playerTitleEl = null;
    });
}

function playSong(song, title = '') {
    ensurePlayer();
    playerTitleEl.textContent = (song.title || title || 'Suno').slice(0, 40);
    audioEl.src = song.audio_url;
    if (cfg().autoPlay) {
        audioEl.play().catch(error => {
            console.warn('[suno-singer] autoplay blocked:', error);
            setStatus('已生成，浏览器拦截了自动播放，点左下角播放器 ▶');
        });
    }
}

function updateLibCount() {
    const count = loadLibrary().length;
    if (libCountEl) {
        libCountEl.textContent = count ? String(count) : '';
    }
}

function renderLibrary() {
    if (!libraryEl) {
        return;
    }
    const keyword = (els.libSearch?.value || '').trim().toLowerCase();
    const list = loadLibrary().filter(item => {
        if (!keyword) {
            return true;
        }
        return [item.title, item.style, item.lyrics].join(' ').toLowerCase().includes(keyword);
    });
    if (!list.length) {
        libraryEl.innerHTML = '<div class="ss-empty">还没有作品。去「创作」生成一首吧。</div>';
        return;
    }
    libraryEl.innerHTML = list.map(item => `
        <div class="ss-card" data-id="${escapeHtml(item.id)}">
            <div class="ss-card-main">
                <div class="ss-card-title">${escapeHtml(item.title || '未命名')}</div>
                <div class="ss-card-meta">${escapeHtml(item.style || '')} · ${new Date(item.createdAt).toLocaleString()}</div>
            </div>
            <div class="ss-card-actions">
                <button type="button" class="ss-icon" data-act="play" title="播放">▶</button>
                <a class="ss-icon" href="${escapeHtml(item.audioUrl)}" download target="_blank" rel="noopener" title="下载">⤓</a>
                <button type="button" class="ss-icon" data-act="copy" title="复制链接">⧉</button>
                <button type="button" class="ss-icon ss-danger" data-act="delete" title="删除">✕</button>
            </div>
        </div>`).join('');
}

function bindLibraryEvents() {
    libraryEl.addEventListener('click', async event => {
        const button = event.target.closest('button[data-act], a.ss-icon');
        if (!button) {
            return;
        }
        const card = button.closest('.ss-card');
        const id = card?.dataset.id;
        const item = loadLibrary().find(entry => String(entry.id) === String(id));
        if (!item) {
            return;
        }
        if (button.tagName === 'A') {
            return;
        }
        const action = button.dataset.act;
        if (action === 'play') {
            playSong({ audio_url: item.audioUrl, title: item.title }, item.title);
        } else if (action === 'copy') {
            try {
                await navigator.clipboard.writeText(item.audioUrl);
                setStatus('链接已复制');
            } catch {
                setStatus('复制失败，手动复制：' + item.audioUrl);
            }
        } else if (action === 'delete') {
            if (!window.confirm(`删除《${item.title || '未命名'}》？`)) {
                return;
            }
            saveLibrary(loadLibrary().filter(entry => String(entry.id) !== String(id)));
            renderLibrary();
            updateLibCount();
        }
    });
}

const STYLE_CHIPS = ['流行', 'city pop', '摇滚', '民谣', '古风', '电子', 'lofi', 'jazz', '说唱', '管弦', '中文女声', '中文男声'];

function buildPanel() {
    if (panel) {
        return;
    }
    panel = document.createElement('div');
    panel.id = 'ss-panel';
    panel.innerHTML = `
        <div class="ss-panel-head">
            <div class="ss-panel-title">🎵 Suno Singer<span class="ss-quota" id="ss-quota"></span></div>
            <button type="button" class="ss-icon ss-close" id="ss-close" title="关闭">×</button>
        </div>
        <div class="ss-tabs">
            <button type="button" class="ss-tab ss-active" data-tab="create">创作</button>
            <button type="button" class="ss-tab" data-tab="library">曲库<span id="ss-lib-count"></span></button>
            <button type="button" class="ss-tab" data-tab="settings">设置</button>
        </div>
        <div class="ss-panel-body">
            <section class="ss-section" data-section="create">
                <label class="ss-label">曲风</label>
                <div class="ss-chips" id="ss-chips"></div>
                <input id="ss-style" class="text_pole ss-input" type="text" placeholder="city pop, 中文女声, 温柔">
                <label class="ss-label">歌名</label>
                <div class="ss-row">
                    <input id="ss-title" class="text_pole ss-input" type="text" placeholder="留空自动命名">
                    <button type="button" class="ss-ghost" id="ss-dice" title="随机歌名">🎲</button>
                </div>
                <div class="ss-label-row">
                    <label class="ss-label">歌词</label>
                    <div class="ss-mini-actions">
                        <button type="button" class="ss-ghost" id="ss-from-scene">按剧情写</button>
                        <button type="button" class="ss-ghost" id="ss-clear">清空</button>
                    </div>
                </div>
                <textarea id="ss-lyrics" class="text_pole ss-textarea" rows="8" placeholder="[Verse]&#10;路灯把影子拉长&#10;[Chorus]&#10;再唱一遍就好"></textarea>
                <label class="ss-check"><input type="checkbox" id="ss-instrumental"> 纯音乐（忽略歌词）</label>
                <label class="ss-label">排除风格（可选，走 negative_tags）</label>
                <input id="ss-negative" class="text_pole ss-input" type="text" placeholder="例如：说唱, 重金属, 童声">
                <div class="ss-primary-row">
                    <button type="button" class="ss-primary" id="ss-generate">生成歌曲</button>
                    <button type="button" class="ss-secondary" id="ss-from-scene-now">按剧情直接生成</button>
                </div>
                <div class="ss-progress" id="ss-progress"><div></div></div>
                <div class="ss-status" id="ss-status">填好曲风和歌词，或点「按剧情写」让 AI 代笔。</div>
                <p class="ss-hint">style 写「曲风+情绪+乐器+人声+节奏描述」，不要写 BPM 数字和歌手名；歌词里只有 [ ] 内是结构指令，环境音写 *...*。</p>
            </section>
            <section class="ss-section" data-section="library" hidden>
                <input id="ss-lib-search" class="text_pole ss-input" type="search" placeholder="搜索歌名 / 曲风 / 歌词">
                <div class="ss-lib-tools">
                    <button type="button" class="ss-ghost" id="ss-lib-export">导出曲库</button>
                    <button type="button" class="ss-ghost" id="ss-lib-import">导入曲库</button>
                    <input id="ss-lib-file" type="file" accept="application/json,.json" hidden>
                </div>
                <div class="ss-library" id="ss-library"></div>
                <p class="ss-hint">音频本体在 Suno 服务器（每条记录的 audio_url），本曲库只存在当前浏览器，存的是链接+歌词+曲风。换浏览器会丢，重要作品点卡片上的 ⤓ 下载。</p>
            </section>
            <section class="ss-section" data-section="settings" hidden>
                <label class="ss-label">API 地址</label>
                <input id="ss-api-base" class="text_pole ss-input" type="text" placeholder="http://127.0.0.1:3000">
                <label class="ss-label">API Key（可留空）</label>
                <input id="ss-api-key" class="text_pole ss-input" type="password" autocomplete="off">
                <label class="ss-label">默认曲风</label>
                <input id="ss-default-style" class="text_pole ss-input" type="text">
                <div class="ss-row">
                    <div class="ss-col">
                        <label class="ss-label">最长等待（秒）</label>
                        <input id="ss-max-wait" class="text_pole ss-input" type="number" min="30" max="900" step="10">
                    </div>
                    <div class="ss-col">
                        <label class="ss-label">读多少楼写歌</label>
                        <input id="ss-context-messages" class="text_pole ss-input" type="number" min="2" max="30" step="1">
                    </div>
                </div>
                <label class="ss-check"><input type="checkbox" id="ss-autoplay"> 生成后自动播放</label>
                <label class="ss-check"><input type="checkbox" id="ss-enable-tool"> 注册函数工具（模型可自己调用）</label>
                <label class="ss-check"><input type="checkbox" id="ss-enable-tag"> 识别 song### / &lt;song&gt; 歌块与标签</label>
                <label class="ss-check"><input type="checkbox" id="ss-orb-visible"> 显示悬浮球</label>
                <label class="ss-label">写词渠道</label>
                <select id="ss-write-mode" class="text_pole ss-input">
                    <option value="main">跟随酒馆主模型（generateQuietPrompt）</option>
                    <option value="api">独立 API（OpenAI 兼容，不占主对话）</option>
                </select>
                <input id="ss-write-base" class="text_pole ss-input" type="text" placeholder="https://api.deepseek.com（会自动补 /v1/chat/completions）">
                <input id="ss-write-key" class="text_pole ss-input" type="password" autocomplete="off" placeholder="API Key">
                <input id="ss-write-model" class="text_pole ss-input" type="text" placeholder="模型名，例如 deepseek-chat / gpt-4o-mini">
                <label class="ss-check"><input type="checkbox" id="ss-compress"> 先压缩剧情再写（省 token，长聊天更稳）</label>
                <label class="ss-label">写歌提示词</label>
                <textarea id="ss-prompt" class="text_pole ss-textarea" rows="8"></textarea>
                <div class="ss-primary-row">
                    <button type="button" class="ss-secondary" id="ss-write-test">测试写词渠道</button>
                    <button type="button" class="ss-secondary" id="ss-test">测试 Suno</button>
                </div>
                <div class="ss-primary-row">
                    <button type="button" class="ss-secondary" id="ss-worldbook">导出主世界书</button>
                    <button type="button" class="ss-secondary" id="ss-genre-export">导出 10 本曲风书</button>
                </div>
                <p class="ss-hint">主世界书 5 条：主协议、常驻短规则、写歌手册、专业词汇表、歌词手册（1 和 4 默认关闭）。曲风已拆成 10 本独立世界书，按需绑到角色/全局即可；本机已在 worlds 目录生成。绑好后模型才会主动唱歌。不支持工具调用时，模型可用 <code>song###…###</code> 块或 <code>&lt;song&gt;</code> 标签，插件会自动移除并生成。</p>
            </section>
        </div>`;
    document.body.append(panel);

    els = {
        style: panel.querySelector('#ss-style'),
        title: panel.querySelector('#ss-title'),
        lyrics: panel.querySelector('#ss-lyrics'),
        instrumental: panel.querySelector('#ss-instrumental'),
        negative: panel.querySelector('#ss-negative'),
        generate: panel.querySelector('#ss-generate'),
        fromScene: panel.querySelector('#ss-from-scene'),
        fromSceneNow: panel.querySelector('#ss-from-scene-now'),
        dice: panel.querySelector('#ss-dice'),
        clear: panel.querySelector('#ss-clear'),
        libSearch: panel.querySelector('#ss-lib-search'),
        libExport: panel.querySelector('#ss-lib-export'),
        libImport: panel.querySelector('#ss-lib-import'),
        libFile: panel.querySelector('#ss-lib-file'),
        apiBase: panel.querySelector('#ss-api-base'),
        apiKey: panel.querySelector('#ss-api-key'),
        defaultStyle: panel.querySelector('#ss-default-style'),
        maxWait: panel.querySelector('#ss-max-wait'),
        contextMessages: panel.querySelector('#ss-context-messages'),
        autoplay: panel.querySelector('#ss-autoplay'),
        enableTool: panel.querySelector('#ss-enable-tool'),
        enableTag: panel.querySelector('#ss-enable-tag'),
        orbVisible: panel.querySelector('#ss-orb-visible'),
        writeMode: panel.querySelector('#ss-write-mode'),
        writeBase: panel.querySelector('#ss-write-base'),
        writeKey: panel.querySelector('#ss-write-key'),
        writeModel: panel.querySelector('#ss-write-model'),
        compress: panel.querySelector('#ss-compress'),
        writeTest: panel.querySelector('#ss-write-test'),
        prompt: panel.querySelector('#ss-prompt'),
        test: panel.querySelector('#ss-test'),
        worldbook: panel.querySelector('#ss-worldbook'),
        genreExport: panel.querySelector('#ss-genre-export'),
    };
    statusEl = panel.querySelector('#ss-status');
    progressEl = panel.querySelector('#ss-progress');
    libraryEl = panel.querySelector('#ss-library');
    libCountEl = panel.querySelector('#ss-lib-count');
    quotaEl = panel.querySelector('#ss-quota');

    panel.querySelector('#ss-close').addEventListener('click', closePanel);
    for (const tab of panel.querySelectorAll('.ss-tab')) {
        tab.addEventListener('click', () => switchTab(tab.dataset.tab));
    }

    const chips = panel.querySelector('#ss-chips');
    chips.innerHTML = STYLE_CHIPS.map(name => `<button type="button" class="ss-chip" data-style="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join('');
    chips.addEventListener('click', event => {
        const chip = event.target.closest('.ss-chip');
        if (!chip) {
            return;
        }
        const value = chip.dataset.style;
        const current = els.style.value.split(/[,，]/).map(part => part.trim()).filter(Boolean);
        if (current.includes(value)) {
            els.style.value = current.filter(part => part !== value).join(', ');
        } else {
            current.push(value);
            els.style.value = current.join(', ');
        }
        syncChips();
    });

    els.dice.addEventListener('click', () => {
        els.title.value = randomTitle();
    });
    els.clear.addEventListener('click', () => {
        els.lyrics.value = '';
    });
    els.generate.addEventListener('click', () => {
        const params = readForm();
        if (!params.style && !params.lyrics) {
            setStatus('至少填曲风或歌词');
            return;
        }
        enqueue(() => performSong(params));
    });
    els.fromScene.addEventListener('click', async () => {
        await writeFromScene({ autostart: false });
    });
    els.fromSceneNow.addEventListener('click', async () => {
        await writeFromScene({ autostart: true });
    });
    els.libSearch.addEventListener('input', renderLibrary);
    bindLibraryEvents();
    bindSettings();
    fillSettings();
    renderLibrary();
    updateLibCount();
}

function randomTitle() {
    const a = ['夜色', '晚风', '雨停', '街灯', '潮汐', '旧梦', '回声', '月光', '人海', '夏日', '余温', '远方'];
    const b = ['与你', '之外', '以后', '未完', '不定', '正好', '很慢', '无声', '很长', '如初'];
    return a[Math.floor(Math.random() * a.length)] + b[Math.floor(Math.random() * b.length)];
}

function readForm() {
    return {
        title: els.title.value.trim(),
        style: els.style.value.trim() || cfg().defaultStyle,
        lyrics: els.lyrics.value.trim(),
        instrumental: els.instrumental.checked,
        negativeTags: els.negative.value.trim(),
    };
}

function fillForm(data) {
    els.title.value = data.title || '';
    els.lyrics.value = data.lyrics || '';
    const style = String(data.style || '').trim();
    if (style) {
        els.style.value = style;
    }
    syncChips();
}

function syncChips() {
    if (!panel) {
        return;
    }
    const current = els.style.value.split(/[,，]/).map(part => part.trim()).filter(Boolean);
    for (const chip of panel.querySelectorAll('.ss-chip')) {
        chip.classList.toggle('ss-chip-on', current.includes(chip.dataset.style));
    }
}

function bindSettings() {
    const bind = (element, key, kind = 'text') => {
        element.addEventListener('input', () => {
            if (kind === 'bool') {
                cfg()[key] = element.checked;
                if (key === 'orbVisible') {
                    syncOrbVisibility();
                }
            } else if (kind === 'number') {
                cfg()[key] = Number(element.value);
            } else {
                cfg()[key] = element.value;
            }
            saveCfg();
        });
    };
    bind(els.apiBase, 'apiBase');
    bind(els.apiKey, 'apiKey');
    bind(els.defaultStyle, 'defaultStyle');
    bind(els.maxWait, 'maxWaitSec', 'number');
    bind(els.contextMessages, 'contextMessages', 'number');
    bind(els.autoplay, 'autoPlay', 'bool');
    bind(els.enableTool, 'enableTool', 'bool');
    bind(els.enableTag, 'enableTag', 'bool');
    bind(els.orbVisible, 'orbVisible', 'bool');
    bind(els.negative, 'negativeTags');
    bind(els.writeBase, 'writeApiBase');
    bind(els.writeKey, 'writeApiKey');
    bind(els.writeModel, 'writeApiModel');
    bind(els.compress, 'compressScene', 'bool');
    bind(els.prompt, 'promptTemplate');
    els.writeMode.addEventListener('change', () => {
        cfg().writeMode = els.writeMode.value;
        saveCfg();
    });

    els.test.addEventListener('click', async () => {
        setStatus('测试 Suno 连接…');
        try {
            const data = await api('/api/get_limit');
            const credits = data?.credits_left ?? data?.monthly_usage ?? JSON.stringify(data).slice(0, 80);
            setStatus('Suno 连接正常，额度：' + credits);
            if (quotaEl) {
                quotaEl.textContent = '额度 ' + credits;
            }
        } catch (error) {
            setStatus('Suno 连接失败：' + (error?.message || error));
        }
    });

    els.writeTest.addEventListener('click', async () => {
        setStatus('测试写词渠道…');
        try {
            const text = await callWriteChannel('只回复两个字：正常', { maxTokens: 20, temperature: 0 });
            setStatus('写词渠道正常：' + String(text).trim().slice(0, 40));
        } catch (error) {
            setStatus('写词渠道失败：' + (error?.message || error));
        }
    });

    els.worldbook.addEventListener('click', () => {
        exportWorldbook();
        setStatus('主世界书已下载，导入酒馆后绑到角色或全局');
    });

    els.genreExport.addEventListener('click', () => {
        exportGenreBooks();
        setStatus('正在下载 10 本曲风世界书，逐个导入即可');
    });

    els.libExport.addEventListener('click', () => {
        exportLibrary();
        setStatus('曲库已导出（JSON）');
    });
    els.libImport.addEventListener('click', () => els.libFile.click());
    els.libFile.addEventListener('change', async () => {
        const file = els.libFile.files?.[0];
        if (!file) {
            return;
        }
        try {
            const count = await importLibraryFile(file);
            setStatus('已合并 ' + count + ' 首歌');
        } catch (error) {
            setStatus('导入失败：' + (error?.message || error));
        } finally {
            els.libFile.value = '';
        }
    });
}

function fillSettings() {
    const settings = cfg();
    els.apiBase.value = settings.apiBase;
    els.apiKey.value = settings.apiKey;
    els.defaultStyle.value = settings.defaultStyle;
    els.maxWait.value = settings.maxWaitSec;
    els.contextMessages.value = settings.contextMessages;
    els.autoplay.checked = !!settings.autoPlay;
    els.enableTool.checked = !!settings.enableTool;
    els.enableTag.checked = !!settings.enableTag;
    els.orbVisible.checked = !!settings.orbVisible;
    els.writeMode.value = settings.writeMode;
    els.writeBase.value = settings.writeApiBase;
    els.writeKey.value = settings.writeApiKey;
    els.writeModel.value = settings.writeApiModel;
    els.compress.checked = !!settings.compressScene;
    els.prompt.value = settings.promptTemplate;
    els.negative.value = settings.negativeTags || '';
}

function switchTab(name) {
    for (const tab of panel.querySelectorAll('.ss-tab')) {
        tab.classList.toggle('ss-active', tab.dataset.tab === name);
    }
    for (const section of panel.querySelectorAll('.ss-section')) {
        section.hidden = section.dataset.section !== name;
    }
    if (name === 'library') {
        renderLibrary();
    }
    if (name === 'settings') {
        fillSettings();
    }
}

function openPanel(tab = 'create') {
    buildPanel();
    panel.classList.add('ss-open');
    switchTab(tab);
    refreshQuota();
}

function closePanel() {
    panel?.classList.remove('ss-open');
}

async function refreshQuota() {
    if (quotaRequested) {
        return;
    }
    quotaRequested = true;
    try {
        const data = await api('/api/get_limit');
        const credits = data?.credits_left;
        if (quotaEl && credits !== undefined) {
            quotaEl.textContent = '额度 ' + credits;
        }
    } catch {
        quotaRequested = false;
    }
}

function getOrbPosition() {
    try {
        return JSON.parse(localStorage.getItem(ORB_KEY) || 'null');
    } catch {
        return null;
    }
}

function buildOrb() {
    if (orb) {
        return;
    }
    orb = document.createElement('div');
    orb.id = 'ss-orb';
    orb.title = 'Suno Singer（拖动可移动）';
    orb.innerHTML = '<span>🎵</span>';
    document.body.append(orb);
    const saved = getOrbPosition();
    if (saved) {
        orb.style.left = saved.left + 'px';
        orb.style.top = saved.top + 'px';
        orb.style.right = 'auto';
        orb.style.bottom = 'auto';
    }
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let originX = 0;
    let originY = 0;

    orb.addEventListener('pointerdown', event => {
        dragging = true;
        moved = false;
        const rect = orb.getBoundingClientRect();
        originX = rect.left;
        originY = rect.top;
        startX = event.clientX;
        startY = event.clientY;
        orb.setPointerCapture(event.pointerId);
        event.preventDefault();
    });
    orb.addEventListener('pointermove', event => {
        if (!dragging) {
            return;
        }
        const dx = event.clientX - startX;
        const dy = event.clientY - startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
            moved = true;
        }
        const left = Math.min(window.innerWidth - 56, Math.max(4, originX + dx));
        const top = Math.min(window.innerHeight - 56, Math.max(4, originY + dy));
        orb.style.left = left + 'px';
        orb.style.top = top + 'px';
        orb.style.right = 'auto';
        orb.style.bottom = 'auto';
    });
    orb.addEventListener('pointerup', event => {
        if (!dragging) {
            return;
        }
        dragging = false;
        orb.releasePointerCapture(event.pointerId);
        if (moved) {
            const rect = orb.getBoundingClientRect();
            localStorage.setItem(ORB_KEY, JSON.stringify({ left: Math.round(rect.left), top: Math.round(rect.top) }));
        } else if (panel?.classList.contains('ss-open')) {
            closePanel();
        } else {
            openPanel();
        }
    });
    syncOrbVisibility();
}

function syncOrbVisibility() {
    if (!orb) {
        return;
    }
    orb.classList.toggle('ss-hidden', !cfg().orbVisible);
}

function mountMenuButton() {
    const attempt = () => {
        const menu = document.getElementById('extensionsMenu');
        if (!menu) {
            return false;
        }
        if (document.getElementById('ss-menu-item')) {
            return true;
        }
        const item = document.createElement('div');
        item.id = 'ss-menu-item';
        item.className = 'list-group-item flex-container flexGap5';
        item.innerHTML = '<div class="fa-solid fa-music extensionsMenuExtensionButton"></div><span>写歌</span>';
        item.addEventListener('click', () => openPanel('create'));
        menu.append(item);
        return true;
    };
    if (!attempt()) {
        const timer = setInterval(() => {
            if (attempt()) {
                clearInterval(timer);
            }
        }, 500);
        setTimeout(() => clearInterval(timer), 30000);
    }
}

function mountInputButton() {
    const attempt = () => {
        const host = document.getElementById('leftSendForm');
        if (!host) {
            return false;
        }
        if (document.getElementById('ss-input-btn')) {
            return true;
        }
        const button = document.createElement('div');
        button.id = 'ss-input-btn';
        button.className = 'mes_button fa-solid fa-music';
        button.title = 'Suno 写歌';
        button.addEventListener('click', () => openPanel('create'));
        host.prepend(button);
        return true;
    };
    if (!attempt()) {
        const timer = setInterval(() => {
            if (attempt()) {
                clearInterval(timer);
            }
        }, 500);
        setTimeout(() => clearInterval(timer), 30000);
    }
}

function registerCommands() {
    const { SlashCommandParser, SlashCommand, SlashCommandNamedArgument, SlashCommandArgument, ARGUMENT_TYPE } = ctx;
    if (!SlashCommandParser || !SlashCommand || !SlashCommandNamedArgument) {
        return;
    }
    const named = (name, description) => SlashCommandNamedArgument.fromProps({
        name,
        description,
        typeList: [ARGUMENT_TYPE.STRING],
        defaultValue: '',
    });

    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'sing',
        aliases: ['suno'],
        helpString: '让 Suno 写歌并播放：<code>/sing style="city pop" title="夜行" lyrics="..."</code>。加 <code>scene=true</code> 按当前剧情自动写词。',
        namedArgumentList: [
            named('style', '曲风/编曲/人声描述'),
            named('title', '歌名'),
            named('lyrics', '歌词'),
            named('instrumental', '纯音乐：true / false'),
            named('scene', '按当前剧情写词：true / false'),
        ],
        unnamedArgumentList: [
            SlashCommandArgument.fromProps({
                description: '歌词文本',
                typeList: [ARGUMENT_TYPE.STRING],
                isRequired: false,
            }),
        ],
        callback: async (args, value) => {
            if (String(args.scene || '').toLowerCase() === 'true') {
                const result = await writeFromScene({ autostart: true });
                return result.ok ? '已按当前剧情生成歌曲。' : ('写歌失败：' + result.error);
            }
            const lyrics = String(args.lyrics || value || '');
            const instrumentalRaw = String(args.instrumental || '').toLowerCase();
            const instrumental = instrumentalRaw === 'true' ? true : instrumentalRaw === 'false' ? false : undefined;
            const result = await enqueue(() => performSong({
                title: args.title || '',
                style: args.style || '',
                lyrics,
                instrumental,
            }));
            return result.ok ? `已生成并播放《${result.title || '未命名'}》。` : ('写歌失败：' + result.error);
        },
        returns: '生成结果',
    }));

    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'sing-panel',
        aliases: ['suno-panel'],
        helpString: '打开 Suno 写歌面板。',
        callback: async () => {
            openPanel('create');
            return '';
        },
        returns: '',
    }));
}

function registerTool() {
    if (typeof ctx.registerFunctionTool !== 'function') {
        return;
    }
    ctx.registerFunctionTool({
        name: 'compose_song',
        displayName: '写歌并演唱',
        description: '当剧情中角色要唱歌、弹唱、哼歌、街头表演、点歌，或用户明确要求写/唱一首歌时调用。你负责原创歌词和曲风，工具会生成音频并在界面播放。',
        parameters: {
            type: 'object',
            properties: {
                title: { type: 'string', description: '歌名，12 字以内' },
                style: { type: 'string', description: 'Suno 风格串：曲风+情绪+乐器+人声+节奏描述，逗号分隔，不要写 BPM 数字或歌手名' },
                lyrics: { type: 'string', description: '完整歌词，[Verse]/[Chorus] 分段；只有方括号内是指令，环境音写 *...*。纯音乐留空。' },
                instrumental: { type: 'boolean', description: '是否纯音乐' },
                exclude_styles: { type: 'string', description: '要排除的风格/元素（negative_tags），可留空' },
            },
            required: ['style'],
        },
        action: async (args) => {
            const params = { ...(args || {}), negativeTags: args?.exclude_styles || '' };
            const result = await enqueue(() => performSong(params));
            if (!result.ok) {
                return '写歌失败：' + result.error;
            }
            return `歌曲已生成并开始播放。标题：${result.title || '未命名'}；音频：${result.song.audio_url}。请以角色身份描写刚刚的演唱，不要复述这段工具输出。`;
        },
        formatMessage: (args) => `🎵 正在写歌：${args?.title || args?.style || ''}`,
        shouldRegister: () => !!cfg().enableTool,
    });
}

const SONG_TAG = /<song\b([^>]*)>([\s\S]*?)<\/song>/i;
const SONG_BLOCK = /(?:^|\n)[ \t]*song###([\s\S]*?)###[ \t]*(?=\n|$)/i;
const handledTags = new Set();

function parseAttributes(source) {
    const result = {};
    const re = /([\w-]+)\s*=\s*"([^"]*)"/g;
    let match;
    while ((match = re.exec(source)) !== null) {
        result[match[1].toLowerCase()] = match[2];
    }
    return result;
}

function parseSongBlock(source) {
    const text = String(source || '').trim();
    const empty = { title: '', style: '', lyrics: '', instrumental: false };

    if (text.startsWith('{')) {
        try {
            const data = JSON.parse(text);
            if (data && typeof data === 'object') {
                return {
                    title: String(data.title || '').trim(),
                    style: String(data.style || data.tags || '').trim(),
                    lyrics: String(data.lyrics || '').trim(),
                    instrumental: data.instrumental === true || String(data.instrumental).toLowerCase() === 'true',
                };
            }
        } catch {
            const grab = key => {
                const match = new RegExp(`"${key}"\\s*:\\s*"([\\s\\S]*?)"\\s*[,}]`).exec(text);
                return match ? match[1].replaceAll('\\n', '\n').replaceAll('\\"', '"') : '';
            };
            const loose = { title: grab('title').trim(), style: grab('style').trim(), lyrics: grab('lyrics').trim(), instrumental: false };
            if (loose.title || loose.style || loose.lyrics) {
                return loose;
            }
        }
    }

    const result = { ...empty };
    const lyricLines = [];
    let mode = null;
    for (const line of text.split(/\r?\n/)) {
        const match = /^\s*(title|style|instrumental|lyrics)\s*[:：]\s*(.*)$/i.exec(line);
        if (match) {
            const key = match[1].toLowerCase();
            const value = match[2];
            if (key === 'lyrics') {
                mode = 'lyrics';
                if (value) {
                    lyricLines.push(value);
                }
            } else {
                mode = null;
                if (key === 'title') {
                    result.title = value.trim();
                } else if (key === 'style') {
                    result.style = value.trim();
                } else {
                    result.instrumental = value.trim().toLowerCase() === 'true';
                }
            }
            continue;
        }
        if (mode === 'lyrics') {
            lyricLines.push(line);
        }
    }
    result.lyrics = lyricLines.join('\n').trim();
    if (!result.title && !result.style && !result.lyrics) {
        result.lyrics = text;
    }
    return result;
}

async function onMessageReceived(mesId, type) {
    if (!cfg().enableTag) {
        return;
    }
    if (type && type !== 'normal') {
        return;
    }
    try {
        const message = ctx.chat?.[mesId];
        if (!message || message.is_user || message.is_system) {
            return;
        }
        const body = String(message.mes || '');
        const tagMatch = SONG_TAG.exec(body);
        const blockMatch = tagMatch ? null : SONG_BLOCK.exec(body);
        if (!tagMatch && !blockMatch) {
            return;
        }
        const key = mesId + ':' + hashText(body);
        if (handledTags.has(key)) {
            return;
        }
        handledTags.add(key);

        let params;
        let cleaned;
        if (tagMatch) {
            const attributes = parseAttributes(tagMatch[1] || '');
            params = {
                title: attributes.title || '',
                style: attributes.style || '',
                lyrics: (tagMatch[2] || '').trim(),
                instrumental: String(attributes.instrumental || '').toLowerCase() === 'true',
            };
            cleaned = body.replace(SONG_TAG, '');
        } else {
            params = parseSongBlock(blockMatch[1]);
            cleaned = body.replace(SONG_BLOCK, '\n');
        }

        if (!params.style && !params.lyrics) {
            return;
        }

        message.mes = cleaned.replace(/\n{3,}/g, '\n\n').trim();
        try {
            ctx.updateMessageBlock?.(mesId, message);
        } catch (error) {
            console.debug('[suno-singer] 消息未渲染，跳过重绘', error);
        }
        ctx.saveChat?.();
        const result = await enqueue(() => performSong(params, { notify: true }));
        if (!result.ok) {
            ctx.sendSystemMessage?.('generic', '🎵 写歌失败：' + result.error);
        }
    } catch (error) {
        console.error('[suno-singer] onMessageReceived', error);
    }
}

function download(filename, text) {
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function worldbookCommon() {
    return {
        keysecondary: [],
        constant: false,
        vectorized: false,
        selective: true,
        selectiveLogic: 0,
        addMemo: true,
        order: 100,
        position: 0,
        disable: false,
        excludeRecursion: true,
        preventRecursion: true,
        delayUntilRecursion: false,
        probability: 100,
        useProbability: true,
        depth: 4,
        group: '',
        groupOverride: false,
        groupWeight: 100,
        scanDepth: null,
        caseSensitive: null,
        matchWholeWords: null,
        useGroupScoring: null,
        automationId: '',
        role: null,
        sticky: 0,
        cooldown: 0,
        delay: 0,
    };
}

function worldbookExtensions() {
    return {
        position: 0,
        exclude_recursion: true,
        prevent_recursion: true,
        delay_until_recursion: false,
        scan_depth: null,
        match_whole_words: null,
        use_group_scoring: null,
        case_sensitive: null,
        automation_id: '',
        role: null,
        vectorized: false,
        sticky: 0,
        cooldown: 0,
        delay: 0,
        display_index: 0,
        probability: 100,
        useProbability: true,
        depth: 4,
        selectiveLogic: 0,
        group: '',
        group_override: false,
        group_weight: 100,
    };
}

function makeWorldbookEntry({ uid, key, comment, content, constant = false, disable = false, order = 100 }) {
    return {
        ...worldbookCommon(),
        uid,
        key,
        comment,
        content,
        constant,
        disable,
        order,
        extensions: { ...worldbookExtensions(), display_index: uid, constant, disable, order },
    };
}

function buildWorldbook() {
    const rule = [
        '【演唱能力】你在剧情里会真的唱歌：插件会把你的指令变成真实音频。',
        '触发：角色开口唱、被点歌/要求唱、演出/舞台/KTV/街头卖唱/弹唱/哼歌。',
        '',
        '【输出协议】严格照做',
        '1) 优先调用 compose_song：title / style / lyrics / instrumental / exclude_styles。',
        '2) 不支持工具时，在回复末尾另起一行输出：',
        'song###',
        'title: 夜行',
        'style: city pop, 80s analog synth, chorus guitar, 中文女声, 温柔, mid-tempo groove, tape saturation',
        'lyrics:',
        '[Verse]',
        '路灯把影子拉长',
        '[Chorus]',
        '再唱一遍就好',
        '###',
        '3) song### 整块独占行，前后不加代码块/解释；插件会自动删除并生成。',
        '4) 正文只写演唱、神态、听众反应；不复述 style/lyrics，不提“生成/链接”。',
        '',
        '【style 速记】',
        '3~5 个核心元素，逗号分隔，120 字内：曲风/子风格 + 情绪 + 主奏乐器 + 人声 + 节奏描述 + 制作质感。',
        '只写有声音信息的具体词；不写真实歌手/乐队名、数字 BPM、调性、“好听/神曲/爆款”；不要互相矛盾（lo-fi 不要配 stadium）。',
        '需要动态变化就用箭头：soft verse → explosive chorus。',
        '',
        '【lyrics 速记】',
        '只有 [ ] 内是指令，方括号外都会被唱。结构：[Intro][Verse][Pre-Chorus][Chorus][Bridge][Outro]，可加 [Instrumental Break][Guitar Solo]。',
        '环境音写 *雨声*。每行 5~12 字，副歌短且重复 2~3 次，4~16 行；随口哼 2~4 行。',
        '',
        '【频率与边界】',
        '同一场景只唱一次；战斗/赶路等无演出语境不硬唱；不照抄现成歌，不模仿真实歌手。',
        '',
        '【示例】',
        '用户：唱首歌吧。',
        '角色：（调弦）这首叫《晚风》。',
        'song###',
        'title: 晚风',
        'style: indie folk, fingerpicked acoustic guitar, 中文男声, intimate, warm room mic, slow',
        'lyrics:',
        '[Verse]',
        '风把街灯吹得摇晃',
        '[Chorus]',
        '你就站在晚风中央',
        '###',
        '（唱完，他抬眼看你。）',
    ].join('\n');
    const lyricGuide = [
        '【歌词写作手册】',
        '',
        '一、结构（8~16 行最稳）',
        '- 短歌：[Verse] → [Chorus] → [Verse] → [Chorus] → [Bridge] → [Chorus]',
        '- 标准：[Intro] → [Verse 1] → [Pre-Chorus] → [Chorus] → [Verse 2] → [Chorus] → [Bridge] → [Chorus] → [Outro]',
        '- 副歌至少出现 2 次；最后一次可以升 key、加合唱/和声或只留人声。',
        '',
        '二、Hook（记忆点）',
        '- 副歌第一句就是 hook：3~10 字，短、好唱、能重复。',
        '- 歌名最好出现在副歌里；一句核心话重复 2~3 次，不要每句都换新词。',
        '',
        '三、主歌（讲故事）',
        '- 写具体动作/场景/感官，不写抽象总结。不要写“我很伤心”，写“我把你的杯子洗了三遍”。',
        '- 每句推进一点信息：时间 → 地点 → 动作 → 转折。',
        '- 一个核心意象贯穿全曲（雨/车站/旧照片/未接来电），不要每段换一堆比喻。',
        '',
        '四、Pre-Chorus / Bridge',
        '- Pre 用短句抬情绪，可用问句、半句、停顿；Bridge 换视角/换时态，8 行内，制造反差。',
        '',
        '五、中文歌词',
        '- 每行 5~12 字；副歌 3~8 字更抓耳。',
        '- 押句尾韵母，AABB 或 ABAB 都行，不必每句押；不要为押韵硬凑词。',
        '- 句尾多用开口音（a/an/ang/ai/ao），唱起来更亮；少用生僻字和书面语。',
        '- 注意声调起伏，连续同声调会平；念一遍，不顺就改。',
        '',
        '六、Suno 执行',
        '- 只有 [ ] 内是指令，方括号外全部会被唱；不要用 ( ) 写动作或解释。',
        '- 环境音写 *雨声*；器乐段用 [Instrumental Break] / [Guitar Solo]。',
        '- 副歌重复 2~3 次；结尾可写 [Outro | fade out]。',
        '',
        '七、常见错误',
        '- 写成一首长诗（超过 20 行）、每句都押韵、堆形容词、口号化、中英乱混、照抄现成歌、副歌没有重复句。',
        '',
        '八、示例（差 → 好）',
        '差：我很想你，我很难过，爱情让我迷失。',
        '好：',
        '[Verse]',
        '我把你的杯子洗了三遍',
        '还是放在原来的位置',
        '[Chorus]',
        '雨停了 我还站在原地',
        '雨停了 还是没等到你',
    ].join('\n');
    const craftGuide = [
        '【Suno 写歌手册】',
        '',
        '一、style 写什么（按顺序挑 3~5 个核心元素，逗号分隔，总共 120 字内）',
        '1. 曲风/子风格：city pop / indie folk / synthwave / boom bap / post-rock / guofeng / orchestral',
        '2. 情绪：温柔 / 哀伤 / 热血 / 慵懒 / 空灵 / 坚定 / 怀旧 / 苦甜 / 迷幻',
        '3. 主奏乐器（要具体）：fingerpicked acoustic guitar、distorted electric guitar、Rhodes、Wurlitzer、analog synth、supersaw、808、upright bass、guzheng、dizi、erhu、saxophone、brushed drums、gated drums',
        '4. 人声：中文女声 / 中文男声 / 少年音 / 合唱 / 童声 / choir / breathy / raspy / falsetto / spoken word / 纯音乐',
        '5. 节奏（用描述，不写数字 BPM）：slow / mid-tempo groove / driving four-on-the-floor / half-time feel / swung / syncopated / laid-back',
        '6. 制作质感：tape saturation / analog warmth / vinyl crackle / lo-fi / reverb / dry intimate vocal / wide stereo / radio-ready / bedroom recording / live room',
        '',
        '二、硬性规则',
        '- 不写真实歌手/乐队名；用“音色+乐器+制作”去描述你想要的听感。',
        '- 不写数字 BPM、不锁调性；不堆“好听/神曲/爆款/高级感”这类空词。',
        '- 不要互相矛盾：lo-fi 不要配 stadium/arena；intimate 不要配 massive wall of sound。',
        '- 整段 style 控制在 950 字符以内；元素越多越糊，3~5 个最稳。',
        '',
        '三、让歌有起伏',
        '- 箭头写法：soft piano intro → gentle drums → explosive chorus → stripped bridge → huge final chorus。',
        '- 分层写法：[Foundation] punchy kick, deep 808；[Rhythm] syncopated hi-hat；[Melody] lush pad, arpeggio；[Vocals] layered harmonies, ad-libs。',
        '- 融合写法给比例：70% country storytelling + 20% hip-hop 808 + 10% rock guitar。',
        '- 分段落写人声处理： Verse 干声贴近；Chorus 混响+叠唱；Bridge 失真/电话音效。',
        '',
        '四、歌词',
        '- 只有 [ ] 内是结构/演奏指令，方括号外的每一行都会被唱出来。常用：[Intro] [Verse] [Pre-Chorus] [Chorus] [Bridge] [Outro] [Instrumental Break] [Guitar Solo] [Outro | fade out]。',
        '- 环境音写星号：*rain on a window*、*distant train*；不要写成乐器。',
        '- 每行 5~12 字（英文 4~8 词），副歌 2~4 行、重复 2~3 次；主歌讲故事；全曲 4~16 行。',
        '- 一首歌只留一个核心 hook；副歌第一句就是 hook。不要写成一首长诗。',
        '- 语言统一，不要无缘无故中英混排；不要照抄现成歌词。',
        '',
        '五、排除与检查',
        '- 不想要的元素写进 exclude_styles / negative_tags：说唱, 重金属, 男声, 童声, 电子鼓。',
        '- 生成前自检：有 3~5 个核心元素吗？有具体乐器吗？有人声类型吗？有节奏/制作描述吗？有互相矛盾吗？',
        '',
        '六、完整示例',
        'style: indie folk, fingerpicked acoustic guitar, 中文女声, 苦甜, slow, warm room mic, light percussion',
        'lyrics:',
        '[Intro]',
        '*雨声*',
        '[Verse]',
        '雨停以后街道很轻',
        '你把伞收进掌心',
        '[Chorus]',
        '我还站在原地听',
        '听你说过的那句约定',
        '[Outro]',
        '*远处列车驶过*',
    ].join('\n');
    const vocabulary = [
        '【Suno 专业词汇表】选 3~5 个核心词组合，不要全堆。',
        '',
        '人声：breathy 气声 / raspy 沙哑 / smoky 烟嗓 / belted 强混 / falsetto 假声 / melismatic 转音 / spoken word 念白 / choir 合唱 / harmonies 和声 / ad-libs 即兴垫音 / pitched-down vocal chops 降调切片 / 少年音 / 御姐音 / 清亮 / 空灵',
        '吉他：fingerpicked acoustic 指弹木吉他 / strummed acoustic 扫弦 / distorted electric 失真电吉他 / fuzz 法兹 / tremolo 颤音 / slide 滑棒 / reverb-drenched 混响吉他 / clean arpeggio 清音琶音',
        '键盘：Rhodes 电钢琴 / Wurlitzer 电钢 / upright piano 立式钢琴 / analog synth 模拟合成器 / supersaw 超级锯齿 / pad 铺底 / arpeggio 琶音 / organ 风琴',
        '节奏组：808 / sub-bass 超低音 / punchy kick 紧实底鼓 / gated drums 门限鼓 / brushed drums 刷鼓 / trap hi-hat 高速踩镲 / syncopated 切分 / four-on-the-floor 四拍 / half-time 半拍 / breakbeat 碎拍',
        '民乐/管弦：guzheng 古筝 / dizi 笛子 / erhu 二胡 / pipa 琵琶 / suona 唢呐 / strings 弦乐 / cello 大提琴 / brass 铜管 / saxophone 萨克斯 / trumpet 小号 / glockenspiel 钟琴 / marimba 马林巴',
        '制作：tape saturation 磁带饱和 / analog warmth 模拟暖感 / vinyl crackle 黑胶噪声 / lo-fi 低保真 / sidechain compression 侧链压缩 / reverb 混响 / delay 延迟 / dry vocal 干声 / wide stereo 宽声场 / radio-ready 电台级 / bedroom recording 卧室录音 / live room 现场感 / mastered 母带处理',
        '情绪：nostalgic 怀旧 / bittersweet 苦甜 / euphoric 狂喜 / melancholic 忧郁 / sultry 性感慵懒 / defiant 叛逆 / hopeful 充满希望 / dreamy 梦幻 / haunting 萦绕 / cinematic 电影感 / intimate 私密 / laid-back 松弛 / urgent 紧迫',
        '节奏描述（替代 BPM）：slow burn 慢热 / mid-tempo groove 中速律动 / driving 推进感 / laid-back 拖拍 / swung 摇摆 / staccato 断奏 / steady pulse 稳定脉冲 / building 渐强',
        '年代/场景：50s rockabilly / 70s soul / 80s synthpop / 90s grunge / Y2K / modern pop / festival stage / jazz club / rainy night / bedroom / road trip',
        '结构与动态：soft verse → explosive chorus / stripped bridge / build-up / drop / tempo drop / key change feel / outro fade / tape stop / instrumental break / guitar solo',
        '',
        '用法：先定曲风，再补 1 个乐器 + 1 个人声 + 1 个制作词 + 1 个情绪/节奏词；不要把所有类别都写满。',
    ].join('\n');
    const keywords = ['唱歌', '唱一首', '唱首歌', '来首歌', '点歌', '清唱', '哼歌', '弹唱', '演出', '演唱会', '舞台', 'KTV', '卖唱', '唱歌给我听', '来点音乐'];
    return {
        entries: {
            '0': makeWorldbookEntry({
                uid: 0,
                key: keywords,
                comment: 'Suno演唱助手 · 关键词触发（主协议）',
                content: rule,
            }),
            '1': makeWorldbookEntry({
                uid: 1,
                key: ['{{char}}唱歌', '{{char}}唱'],
                comment: 'Suno演唱助手 · 常驻短规则（默认关闭，需要时打开）',
                content: '【演唱能力】剧情需要时可以唱歌：优先调用 compose_song（title/style/lyrics），不支持工具时用 song###...### 块。歌词自己原创，style 写曲风+人声+情绪。生成后只描写演唱，不复述标签，不每轮都唱。',
                constant: true,
                disable: true,
                order: 90,
            }),
            '3': makeWorldbookEntry({
                uid: 3,
                key: ['写歌', '填词', '作曲', '歌词', '曲风', '唱歌', '点歌'],
                comment: 'Suno演唱助手 · 写歌手册（默认开启；写歌/唱歌时触发）',
                content: craftGuide,
                order: 96,
            }),
            '4': makeWorldbookEntry({
                uid: 4,
                key: ['专业词汇', '提示词', '风格词', 'instrument', 'production', '写歌', '曲风'],
                comment: 'Suno演唱助手 · 专业词汇表（默认关闭；查词时打开）',
                content: vocabulary,
                disable: true,
                order: 97,
            }),
            '5': makeWorldbookEntry({
                uid: 5,
                key: ['写歌词', '填词', '歌词', '副歌', '押韵', 'hook', '写歌', '唱歌'],
                comment: 'Suno演唱助手 · 歌词写作手册（默认开启；写词/唱歌时触发）',
                content: lyricGuide,
                order: 98,
            }),
        },
    };
}

const GENRES = [
    {
        name: 'Suno曲风-流行CityPop',
        label: '流行 / City Pop',
        keys: ['city pop', 'citypop', '流行', '都市流行'],
        content: [
            '【City Pop / 流行】',
            '主推：city pop, 80s analog synth, chorus guitar, 中文女声, 温柔, mid-tempo groove, tape saturation',
            '变体：city pop, funky bass, Rhodes, saxophone, 女声, 慵懒, night drive, wide stereo',
            '融合：lofi hip hop, dusty drums, chorus guitar, 女声, 怀旧, vinyl crackle',
            '乐器/制作：analog synth, chorus guitar, funky bass, Rhodes, gated drums, sax solo, tape saturation',
            '歌词气质：夜景、车窗、霓虹、便利店、海边公路；温柔克制，苦甜，不要喊。',
            '避免：失真金属吉他、喊麦、真实歌手名；不要写数字 BPM。',
        ].join('\n'),
    },
    {
        name: 'Suno曲风-古风国风',
        label: '古风 / 国风',
        keys: ['古风', '国风', 'gufeng', 'guofeng'],
        content: [
            '【古风 / 国风】',
            '主推：guofeng, guzheng, dizi, pipa, 女声, 哀婉, slow, cinematic strings, reverb',
            '变体：guofeng, erhu, bamboo flute, 男声, 苍凉, war drums, epic',
            '融合：guofeng electronic, guzheng, synth bass, 女声, 空灵, mid-tempo, reverb',
            '乐器/制作：guzheng, dizi, erhu, pipa, suona, taiko, strings；混响和空间感要足。',
            '歌词气质：山水、月、长安、剑、旧信；文言与白话混合要自然，少用生僻字。',
            '避免：过重的现代鼓机（除非国风电子）、英文主歌、真实歌手名。',
        ].join('\n'),
    },
    {
        name: 'Suno曲风-民谣Folk',
        label: '民谣 / Folk',
        keys: ['民谣', 'folk', '木吉他', '吉他弹唱'],
        content: [
            '【民谣 / Folk】',
            '主推：indie folk, fingerpicked acoustic guitar, 中文女声, intimate, warm room mic, light percussion',
            '变体：folk, harmonica, stomp and clap, 男声, 温暖, live room',
            '融合：folk rock, acoustic and electric guitar, 男声, 苦甜, warm',
            '乐器/制作：fingerpicked / strummed acoustic guitar, harmonica, upright bass, brushed drums, room mic。',
            '歌词气质：小镇、车站、旧友、酒馆；第一人称叙事，具体细节多，副歌一句核心话。',
            '避免：过度制作、大混响、电音主奏；不要写成散文。',
        ].join('\n'),
    },
    {
        name: 'Suno曲风-摇滚Rock',
        label: '摇滚 / Rock',
        keys: ['摇滚', 'rock', '乐队', '失真'],
        content: [
            '【摇滚 / Rock】',
            '主推：arena rock, distorted electric guitar, driving drums, 男声, anthemic chorus, wide stereo, live room',
            '变体：punk rock, fast drums, power chords, 男声, 愤怒, raw',
            '变体：grunge, fuzz guitar, quiet-loud structure, 男声, 颓废, analog grit',
            '乐器/制作：distorted / fuzz electric guitar, power chords, double kick, crash cymbals, driving bass。',
            '歌词气质：反抗、青春、城市；副歌用短口号句，主歌讲具体事件。',
            '避免：与 lo-fi 矛盾、与管弦史诗混搭；不要写真实乐队名。',
        ].join('\n'),
    },
    {
        name: 'Suno曲风-电子Synthwave',
        label: '电子 / Synthwave',
        keys: ['电子', 'synthwave', '电音', '合成器'],
        content: [
            '【电子 / Synthwave】',
            '主推：synthwave, analog synth, gated drums, 女声, dreamy, sidechain, 80s',
            '变体：future bass, supersaw, 808, 女声, 梦幻, drop',
            '变体：ambient electronic, pads, no drums, instrumental, spacious, reverb',
            '乐器/制作：analog synth, supersaw, arpeggio, sidechain compression, gated drums, riser, drop。',
            '歌词气质：霓虹、夜驾、太空、记忆；短句重复，副歌可以只有一句。',
            '避免：原声乐器主导、体育场摇滚、真实歌手名。',
        ].join('\n'),
    },
    {
        name: 'Suno曲风-说唱BoomBap',
        label: '说唱 / Boom Bap & Trap',
        keys: ['说唱', 'rap', 'hip hop', 'trap', 'boom bap'],
        content: [
            '【说唱 / Boom Bap & Trap】',
            '主推：boom bap, vinyl crackle, jazzy piano sample, 中文男声, laid-back flow, 90s',
            '变体：trap, 808, rapid hi-hat, 中文男声, dark, confident, ad-libs',
            '变体：melodic rap, guitar loop, 808, 男声, 苦甜, auto-tune',
            '乐器/制作：808 / sub-bass, trap hi-hat, vinyl crackle, sample chop, sidechain, punchy kick。',
            '歌词气质：叙事 + 押韵密度；每句 8~14 字，副歌短、重复；不要为押韵硬凑。',
            '避免：英文脏话堆砌、与民谣/古风矛盾、真实 rapper 名。',
        ].join('\n'),
    },
    {
        name: 'Suno曲风-爵士R&B',
        label: '爵士 / R&B / Soul',
        keys: ['爵士', 'jazz', 'r&b', 'rnb', 'soul', '灵魂乐'],
        content: [
            '【爵士 / R&B / Soul】',
            '主推：smooth jazz, upright bass, brushed drums, saxophone, piano comping, intimate club, mellow',
            '变体：modern R&B, 808, syncopated hi-hat, 中文女声, breathy, sultry, bedroom pop',
            '变体：neo-soul, Rhodes, warm bass, 女声, 慵懒, live drums',
            '乐器/制作：Rhodes, upright bass, brushed drums, saxophone, trumpet, jazz guitar, vinyl warmth。',
            '歌词气质：深夜、暧昧、城市；多用气声、转音，句子可以短而留白。',
            '避免：过重失真、喊麦式说唱、真实歌手名。',
        ].join('\n'),
    },
    {
        name: 'Suno曲风-悲伤钢琴',
        label: '抒情 / 悲伤钢琴',
        keys: ['悲伤', '抒情', '失恋', '钢琴曲', 'piano ballad'],
        content: [
            '【抒情 / 悲伤钢琴】',
            '主推：piano ballad, cello, breathy vocal, slow, minor key feel, reverb, intimate',
            '变体：cinematic sad, felt piano, strings, choir, 女声, 哀伤, slow build',
            '变体：acoustic sad, guitar, 男声, 苦甜, room mic, no drums',
            '乐器/制作：felt piano, cello, strings, soft vocal, reverb, sub-bass 很轻或不用。',
            '歌词气质：失去、告别、未寄出的信；show don’t tell，副歌只留一句核心。',
            '避免：欢快鼓点、重电子、口号式高音。',
        ].join('\n'),
    },
    {
        name: 'Suno曲风-管弦史诗',
        label: '管弦 / 史诗',
        keys: ['管弦', '史诗', 'orchestral', 'epic', '电影感'],
        content: [
            '【管弦 / 史诗】',
            '主推：orchestral, strings, brass, choir, triumphant, cinematic, wide dynamic',
            '变体：epic trailer, taiko, choir, brass, 男声 chant, build-up, drop',
            '变体：fantasy OST, harp, flute, strings, 女声, 空灵, reverb',
            '乐器/制作：strings, brass, choir, timpani, taiko, harp, crescendo, wide stereo。',
            '歌词气质：神话、远征、加冕；短句宏大，副歌可加合唱；语言保持统一。',
            '避免：与 lofi/卧室流行矛盾、真实作曲家名。',
        ].join('\n'),
    },
    {
        name: 'Suno曲风-童谣可爱',
        label: '童谣 / 可爱',
        keys: ['童谣', '儿歌', '可爱', 'lullaby', '童声'],
        content: [
            '【童谣 / 可爱】',
            '主推：children choir, glockenspiel, ukulele, bright, playful, simple melody',
            '变体：lullaby, music box, soft 女声, slow, warm, reverb',
            '变体：bubblegum pop, hand claps, xylophone, 女声, 俏皮, upbeat',
            '乐器/制作：glockenspiel, xylophone, ukulele, music box, hand claps, simple percussion。',
            '歌词气质：动物、星星、糖果、睡前；每行 3~8 字，重复和拟声多。',
            '避免：复杂和声、失真、成人主题。',
        ].join('\n'),
    },
];

function buildGenreBooks() {
    return GENRES.map(genre => ({
        name: genre.name,
        book: {
            entries: {
                '0': makeWorldbookEntry({
                    uid: 0,
                    key: [...genre.keys, '唱歌', '点歌', '写歌'],
                    comment: `Suno曲风 · ${genre.label}（绑定到角色/全局后使用）`,
                    content: genre.content,
                }),
            },
        },
    }));
}

function exportGenreBooks() {
    buildGenreBooks().forEach((item, index) => {
        setTimeout(() => download(item.name + '.json', JSON.stringify(item.book, null, 2)), index * 400);
    });
}

function exportWorldbook() {
    download('Suno演唱助手-世界书.json', JSON.stringify(buildWorldbook(), null, 2));
}

globalThis.STSunoSinger = {
    version: '2.4.0',
    open: openPanel,
    close: closePanel,
    generate: params => enqueue(() => performSong(params || {})),
    writeFromScene,
    parseSongBlock,
    buildWorldbook,
    buildGenreBooks,
    exportWorldbook,
    exportGenreBooks,
    getLibrary: loadLibrary,
};

(function init() {
    cfg();
    buildOrb();
    buildPanel();
    mountMenuButton();
    mountInputButton();
    registerCommands();
    registerTool();
    ctx.eventSource.on(ctx.eventTypes.MESSAGE_RECEIVED, onMessageReceived);
    console.log('[suno-singer] loaded 2.4.0');
})();
