/* 验证码助手 · content script
 * 负责：找图（hunter）/ 取图 / 回填（filler）/ 页面内交互
 * 推理在 offscreen 文档里做，这里只传字节。
 */
(() => {
  if (window.__VA_CONTENT__) return;
  window.__VA_CONTENT__ = true;

  const KEYWORDS = new RegExp(
    [
      'captcha', 'verify', 'verification', 'vcode', 'yzm', 'checkcode', 'authcode',
      'validcode', 'seccode', 'codeimg', 'imgcode', 'randcode', 'kaptcha', 'piccode',
      'identify', 'security', '验证码', '校验码', '图形码', '安全码'
    ].join('|'),
    'i'
  );

  const DEFAULT_CFG = {
    enabled: true,
    auto: true,          // 自动识别高分候选
    autoSubmit: false,   // 填完是否自动提交
    showChip: 55,        // 显示悬浮按钮的最低分
    autoScore: 80,       // 自动识别的分数阈值
    caseMode: 'asis'     // asis / lower / upper：输出大小写
  };

  let cfg = { ...DEFAULT_CFG };
  const records = new Map();   // Element -> { chip, state, input, score, result }
  const solvedByUrl = new Map(); // src -> {text, conf, ts}
  let started = false;

  init();

  async function init() {
    try {
      const stored = await chrome.storage.local.get('cfg');
      cfg = { ...DEFAULT_CFG, ...(stored && stored.cfg ? stored.cfg : {}) };
    } catch (_) {}
    if (!cfg.enabled) return;
    start();
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.cfg) return;
      cfg = { ...DEFAULT_CFG, ...(changes.cfg.newValue || {}) };
      if (!cfg.enabled) teardown();
      else if (!started) start();
    });
  }

  function start() {
    if (started) return;
    started = true;
    scan();
    const mo = new MutationObserver(() => scheduleScan());
    mo.observe(document.documentElement, { childList: true, subtree: true });
    // 图片常常晚于首次扫描才加载完，load 事件与轮询都要补扫
    document.addEventListener('load', scheduleScan, true);
    setInterval(scheduleScan, 2500);
    window.addEventListener('scroll', onViewportChange, { passive: true, capture: true });
    window.addEventListener('resize', onViewportChange, { passive: true });
    setInterval(onViewportChange, 1200);
    document.addEventListener('click', onChipClick, true);
    repositionAll();
  }

  function teardown() {
    started = false;
    for (const [, rec] of records) rec.chip && rec.chip.remove();
    records.clear();
  }

  let scanTimer = null;
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan();
    }, 350);
  }

  /* ---------------- hunter ---------------- */

  function scan() {
    if (!cfg.enabled) return;
    for (const img of Array.from(document.images)) {
      if (records.has(img)) continue;
      const score = scoreImage(img);
      if (score >= cfg.showChip) bind(img, score);
    }
    for (const cv of Array.from(document.querySelectorAll('canvas'))) {
      if (records.has(cv)) continue;
      const score = scoreCanvas(cv);
      if (score >= cfg.showChip) bind(cv, score);
    }
    repositionAll();
  }

  function looksLikeCaptchaText(el) {
    const hay = [el.id, el.getAttribute && el.getAttribute('class'), el.getAttribute && el.getAttribute('name'),
      el.getAttribute && el.getAttribute('alt'), el.getAttribute && el.getAttribute('title'),
      el.getAttribute && el.getAttribute('src')].filter(Boolean).join(' ');
    return KEYWORDS.test(hay);
  }

  function scoreImage(img) {
    if (img.__vaSkip) return 0;
    const w = img.naturalWidth || 0;
    const h = img.naturalHeight || 0;
    if (!w || !h) return 0; // 没加载完或是坏图，不参与
    if (w < 40 || h < 14) return 0;
    if (w > 640 || h > 320) return 0;
    if (w / h < 1.15) return 0;

    let score = 0;
    if (looksLikeCaptchaText(img)) score += 45;
    if (img.closest('form')) score += 8;
    if (nearestInput(img)) score += 35;
    if (w >= 70 && h >= 20) score += 12;
    if (w / h >= 1.8) score += 8;
    return Math.min(score, 100);
  }

  function scoreCanvas(cv) {
    const w = cv.width || 0, h = cv.height || 0;
    if (!w || !h || w < 40 || h < 14 || w > 640 || h > 320) return 0;
    if (w / h < 1.15) return 0;
    let score = 0;
    if (looksLikeCaptchaText(cv)) score += 45;
    if (cv.closest('form')) score += 8;
    if (nearestInput(cv)) score += 35;
    if (w >= 70 && h >= 20) score += 12;
    if (w / h >= 1.8) score += 8;
    return Math.min(score, 100);
  }

  function isTextInput(el) {
    if (!el || el.disabled || el.readOnly) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName !== 'INPUT') return false;
    const t = (el.getAttribute('type') || 'text').toLowerCase();
    if (['hidden', 'checkbox', 'radio', 'file', 'submit', 'button', 'password', 'image', 'range', 'color'].includes(t)) return false;
    return true;
  }

  function nearestInput(el) {
    const root = el.closest('form') || el.closest('div') || document;
    const scope = root.querySelectorAll ? root : document;
    const cands = Array.from(scope.querySelectorAll('input, textarea')).filter(isTextInput);
    if (!cands.length) return null;
    const ir = el.getBoundingClientRect();
    let best = null, bestD = Infinity;
    for (const c of cands) {
      const r = c.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const dx = Math.max(0, r.left - ir.right, ir.left - r.right);
      const dy = Math.max(0, r.top - ir.bottom, ir.top - r.bottom);
      const d = Math.hypot(dx, dy);
      if (d < bestD) { bestD = d; best = c; }
    }
    return bestD <= 240 ? best : null;
  }

  /* ---------------- 悬浮按钮 ---------------- */

  function bind(el, score) {
    const chip = document.createElement('div');
    chip.className = 'va-chip va-state-idle';
    chip.textContent = '识';
    chip.title = '点击识别这张验证码';
    chip.dataset.va = '1';
    chip.__vaTarget = el;
    document.documentElement.appendChild(chip);
    records.set(el, { chip, el, state: 'idle', score, input: nearestInput(el), result: null });
    positionChip(el, chip);
    warmupOnce();

    const cached = el.tagName === 'IMG' ? solvedByUrl.get(el.currentSrc || el.src) : null;
    if (cached && Date.now() - cached.ts < 3 * 60 * 1000) {
      // 同一张图短时间内已识别过，直接回填，不重复推理
      chip.textContent = cached.text || '空';
      chip.className = 'va-chip va-state-done';
      records.get(el).state = 'done';
      fill(el, cached.text);
    } else if (cfg.auto && score >= cfg.autoScore) {
      solve(el);
    }
  }

  function onChipClick(e) {
    const chip = e.target && e.target.closest ? e.target.closest('.va-chip') : null;
    if (!chip) return;
    e.preventDefault();
    e.stopPropagation();
    const el = chip.__vaTarget;
    if (!el) return;
    const rec = records.get(el);
    if (!rec) return;
    if (rec.state === 'done' && rec.result) {
      // 已识别：点击复制
      copyText(rec.result.text);
      setChip(rec, '已复制', 'va-state-done');
      setTimeout(() => {
        if (rec.state !== 'done') return;
        setChip(rec, '✓', 'va-state-done va-collapsed', `点击复制 ${rec.result.text || ''}`);
      }, 900);
      return;
    }
    solve(el, true);
  }

  function positionChip(el, chip) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) {
      chip.style.display = 'none';
      return;
    }
    chip.style.display = 'flex';
    // 贴在图片右下角的内侧，只压住一个小角，不与页面其它文字重叠
    const w = chip.offsetWidth || 24;
    const h = chip.offsetHeight || 22;
    const left = Math.min(innerWidth - w - 2, Math.max(2, r.right - w - 3));
    const top = Math.max(2, r.bottom - h - 3);
    chip.style.top = top + 'px';
    chip.style.left = left + 'px';
    chip.style.transformOrigin = 'bottom right';
  }

  let rafPending = false;
  function onViewportChange() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => { rafPending = false; repositionAll(); });
  }

  function repositionAll() {
    for (const [el, rec] of records) {
      if (!el.isConnected) { rec.chip && rec.chip.remove(); records.delete(el); continue; }
      positionChip(el, rec.chip);
    }
  }

  /* ---------------- 取图 ---------------- */

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error || new Error('读取图片失败'));
      fr.readAsDataURL(blob);
    });
  }

  async function grab(el) {
    if (el.tagName === 'CANVAS') {
      return { dataUrl: el.toDataURL('image/png'), kind: 'canvas' };
    }
    const src = el.currentSrc || el.src;
    if (!src) throw new Error('没有图片地址');
    if (src.startsWith('data:')) return { dataUrl: src, kind: 'dataurl' };

    // 1) 自己取字节（带上页面 cookie），再转成 dataURL —— 这样不受跨域 canvas 污染限制
    try {
      const r = await fetch(src, { credentials: 'include' });
      if (r.ok) {
        const blob = await r.blob();
        if (/^image\//.test(blob.type) && blob.size > 0) {
          return { dataUrl: await blobToDataUrl(blob), kind: 'fetch' };
        }
      }
    } catch (_) {}

    // 2) 直接画到 canvas（同源图可用）
    try {
      const c = document.createElement('canvas');
      c.width = el.naturalWidth; c.height = el.naturalHeight;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(el, 0, 0);
      const url = c.toDataURL('image/png');
      if (url && url.length > 100) return { dataUrl: url, kind: 'pixels' };
    } catch (_) {}

    // 3) 兜底：让 background 截可见区域，offscreen 裁剪
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) throw new Error('图片不可见，无法截取');
    return {
      capture: { x: r.left, y: r.top, w: r.width, h: r.height },
      dpr: window.devicePixelRatio || 1,
      kind: 'capture'
    };
  }
  /* ---------------- 推理 ---------------- */

  async function solve(el, manual) {
    const rec = records.get(el);
    if (!rec || rec.state === 'solving') return;
    if (!manual && !cfg.enabled) return;
    rec.state = 'solving';
    setChip(rec, '识别中', 'va-state-solving', '正在本地识别…');

    const t0 = performance.now();
    try {
      const payload = await grab(el);
      const res = await chrome.runtime.sendMessage({ type: 'va:solve', payload });
      if (!res) throw new Error('扩展未响应，试试刷新页面');
      if (res.error) throw new Error(res.error);

      const text = applyCase(res.text || '');
      rec.result = { text, conf: res.conf };
      rec.state = 'done';
      setChip(rec, text || '空', 'va-state-done',
        `${text || '空'} · ${Math.round((res.conf || 0) * 100)}% · ${Math.round(res.ms || 0)}ms`);
      if (el.tagName === 'IMG' && (el.currentSrc || el.src)) {
        solvedByUrl.set(el.currentSrc || el.src, { text, conf: res.conf, ts: Date.now() });
      }
      fill(el, text);
      scheduleCollapse(rec);
      saveStat(res.ms);
      saveRecent({ text, conf: res.conf, host: location.hostname || location.host, ts: Date.now() });
      if (cfg.autoSubmit) submitNear(el);
    } catch (e) {
      rec.state = 'error';
      setChip(rec, '!', 'va-state-error', (e && e.message) || '识别失败');
    } finally {
      if (rec.state !== 'done' && rec.state !== 'error') rec.state = 'idle';
    }
  }

  /** 按设置统一输出的大小写：有些站点只认小写字母 */
  function applyCase(t) {
    if (!t) return t;
    if (cfg.caseMode === 'lower') return t.toLowerCase();
    if (cfg.caseMode === 'upper') return t.toUpperCase();
    return t;
  }

  function setChip(rec, text, cls, title) {
    if (!rec.chip) return;
    rec.chip.textContent = text;
    rec.chip.className = 'va-chip ' + (cls || 'va-state-idle');
    if (title) rec.chip.title = title;
    if (rec.el) requestAnimationFrame(() => positionChip(rec.el, rec.chip));
  }

  /** 识别结果展示 2 秒后收成对勾小点，把验证码图还给用户看 */
  function scheduleCollapse(rec) {
    clearTimeout(rec.collapseTimer);
    rec.collapseTimer = setTimeout(() => {
      if (!rec.chip || rec.state !== 'done') return;
      rec.chip.textContent = '✓';
      rec.chip.className = 'va-chip va-state-done va-collapsed';
      rec.chip.title = `点击复制 ${rec.result && rec.result.text ? rec.result.text : ''}`;
      if (rec.el) requestAnimationFrame(() => positionChip(rec.el, rec.chip));
    }, 2000);
  }

  /* ---------------- 回填 ---------------- */

  function fill(el, text) {
    const input = (records.get(el) && records.get(el).input) || nearestInput(el);
    if (!input) return;
    input.focus({ preventScroll: true });
    const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter' }));
    input.blur();
  }

  function submitNear(el) {
    const form = el.closest('form');
    setTimeout(() => {
      const btn = findSubmitButton(form) || findSubmitButton((records.get(el) || {}).input && records.get(el).input.form);
      if (btn) btn.click();
    }, 450);
  }

  const SUBMIT_TEXT = /提交|确定|确认|登录|登 录|查询|搜索|下一步|继续|submit|login|sign\s?in|search|continue|next/i;

  function findSubmitButton(form) {
    if (!form) return null;
    const cands = Array.from(form.querySelectorAll('button, input[type=submit], input[type=button]'));
    const visible = cands.filter((b) => !b.disabled && b.getBoundingClientRect().width > 0);
    return visible.find((b) => SUBMIT_TEXT.test(b.textContent || b.value || '')) || null;
  }

  function copyText(t) {
    try { navigator.clipboard.writeText(t); } catch (_) {}
  }

  async function saveStat(ms) {
    try {
      const s = await chrome.storage.local.get(['stats']);
      const st = s.stats || { count: 0, lastMs: 0, totalMs: 0, avgMs: 0 };
      st.count += 1;
      st.lastMs = ms || 0;
      st.totalMs = (st.totalMs || 0) + (ms || 0);
      st.avgMs = st.totalMs / st.count;
      await chrome.storage.local.set({ stats: st });
    } catch (_) {}
  }

  async function saveRecent(rec) {
    try {
      const s = await chrome.storage.local.get(['recent']);
      const list = (s.recent || []).slice(0, 19);
      list.unshift(rec);
      await chrome.storage.local.set({ recent: list.slice(0, 20) });
    } catch (_) {}
  }

  let warmed = false;
  function warmupOnce() {
    // 页面上一出现验证码候选，就悄悄把模型加载好，用户点下去几乎不用等
    if (warmed) return;
    warmed = true;
    try { chrome.runtime.sendMessage({ type: 'va:warmup' }).catch(() => {}); } catch (_) {}
  }

  /* ---------------- 与扩展通信 ---------------- */

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'va:ping') {
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === 'va:scan') {
      scan();
      const list = Array.from(records.entries()).sort((a, b) => b[1].score - a[1].score);
      const take = list.slice(0, 3);
      take.forEach(([el]) => solve(el, true));
      sendResponse({ ok: true, found: list.length, solved: take.length });
      return true;
    }
    if (msg.type === 'va:stats') {
      sendResponse({ found: records.size });
      return true;
    }
  });
})();



