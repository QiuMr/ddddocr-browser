/* 验证码助手 · popup */

const DEFAULT_CFG = { enabled: true, auto: true, autoSubmit: false, showChip: 55, autoScore: 80, caseMode: 'asis' };
const $ = (id) => document.getElementById(id);
const toastEl = $('toast');

let toastTimer = null;
function toast(text, ms = 1800) {
  toastEl.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.textContent = ''; }, ms);
}

function paintSwitch(el, on, disabled) {
  el.classList.toggle('on', !!on);
  el.classList.toggle('disabled', !!disabled);
}

function paintCase(mode) {
  document.querySelectorAll('#seg-case button').forEach((b) => {
    b.classList.toggle('on', b.dataset.case === mode);
  });
}

async function loadCfg() {
  const { cfg } = await chrome.storage.local.get('cfg');
  return { ...DEFAULT_CFG, ...(cfg || {}) };
}

async function init() {
  const cfg = await loadCfg();
  paintSwitch($('sw-enabled'), cfg.enabled, false);
  paintSwitch($('sw-auto'), cfg.auto, !cfg.enabled);
  paintSwitch($('sw-submit'), cfg.autoSubmit, !cfg.enabled);
  paintCase(cfg.caseMode || 'asis');

  document.querySelectorAll('#seg-case button').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const cur = await loadCfg();
      const cfg2 = { ...cur, caseMode: btn.dataset.case };
      await chrome.storage.local.set({ cfg: cfg2 });
      paintCase(cfg2.caseMode);
      toast('已设为' + btn.textContent, 1200);
    });
  });

  document.querySelectorAll('.switch').forEach((el) => {
    el.addEventListener('click', async () => {
      if (el.classList.contains('disabled')) return;
      const key = el.dataset.key;
      const next = !el.classList.contains('on');
      paintSwitch(el, next, false);
      const cur = await loadCfg();
      const cfg2 = { ...cur, [key]: next };
      await chrome.storage.local.set({ cfg: cfg2 });
      const enabled = cfg2.enabled;
      paintSwitch($('sw-auto'), cfg2.auto, !enabled);
      paintSwitch($('sw-submit'), cfg2.autoSubmit, !enabled);
      toast(next ? '已开启' : '已关闭', 1200);
    });
  });

  $('btn-scan').addEventListener('click', async () => {
    const btn = $('btn-scan');
    btn.classList.add('working');
    const old = btn.textContent;
    btn.textContent = '识别中…';
    try {
      const res = await chrome.runtime.sendMessage({ type: 'va:scan-active' });
      if (res && res.ok) {
        btn.textContent = res.found ? `已触发 ${res.solved} 张` : '没找到验证码';
      } else {
        btn.textContent = (res && res.error) ? '失败' : '没找到验证码';
      }
    } catch (e) {
      btn.textContent = '失败';
    }
    setTimeout(() => { btn.textContent = old; btn.classList.remove('working'); }, 1600);
    refresh();
  });

  // 打开 popup 顺便预热，让下一次识别是热的
  chrome.runtime.sendMessage({ type: 'va:warmup' }).catch(() => {});
  refresh();
}

async function refresh() {
  const data = await chrome.storage.local.get(['stats', 'modelInfo', 'recent']);
  const st = data.stats || { count: 0, avgMs: 0 };
  $('st-count').textContent = st.count || 0;
  $('st-avg').textContent = st.avgMs ? Math.round(st.avgMs) + 'ms' : '—';
  const mi = data.modelInfo;
  $('st-load').textContent = mi && mi.loadMs ? Math.round(mi.loadMs) + 'ms' : '—';

  const list = $('recent-list');
  const items = (data.recent || []).slice(0, 6);
  if (!items.length) {
    list.innerHTML = '<div class="empty">还没有记录</div>';
    return;
  }
  list.innerHTML = items
    .map((it) => {
      const time = new Date(it.ts).toLocaleTimeString('zh-CN', { hour12: false });
      const conf = it.conf ? ' · ' + Math.round(it.conf * 100) + '%' : '';
      return `<div class="item"><span class="txt">${escapeHtml(it.text || '空')}</span>
        <span class="meta">${escapeHtml(hostLabel(it.host))}${conf} · ${time}</span></div>`;
    })
    .join('');
}

/** 记录里只显示页面来源，本机/内网地址不暴露端口，避免看起来像有后端服务 */
function hostLabel(h) {
  if (!h) return '本机页面';
  const host = String(h).replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host === '::1' || host === '0.0.0.0' || /^127\./.test(host) ||
      /^192\.168\./.test(host) || /^10\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
    return '本机页面';
  }
  return host;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.stats || changes.recent || changes.modelInfo)) refresh();
});

init();

