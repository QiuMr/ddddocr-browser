/* 验证码助手 · service worker
 * 负责：创建/复用 offscreen 推理宿主、转发消息、命令处理。
 */

const DEFAULT_CFG = {
  enabled: true,
  auto: true,
  autoSubmit: false,
  showChip: 55,
  autoScore: 80,
  caseMode: 'asis'
};

let creating = null;

chrome.runtime.onInstalled.addListener(async () => {
  const cur = await chrome.storage.local.get('cfg');
  if (!cur.cfg) await chrome.storage.local.set({ cfg: DEFAULT_CFG });
});

async function ensureOffscreen() {
  if (creating) { await creating; return; }
  creating = (async () => {
    let has = false;
    try { has = await chrome.offscreen.hasDocument(); } catch (_) {}
    if (has) return;
    try {
      await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['DOM_PARSER'],
        justification: '本地 ONNX Runtime 推理验证码图片'
      });
    } catch (_) { /* 已存在或并发创建，忽略 */ }
  })();
  try { await creating; } finally { creating = null; }
}

async function callOffscreen(msg) {
  // offscreen 刚创建时模块可能还没执行完，重试几次
  for (let i = 0; i < 8; i++) {
    try {
      const res = await chrome.runtime.sendMessage(msg);
      if (res !== undefined) return res;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, i < 4 ? 120 : 300));
    try { await ensureOffscreen(); } catch (_) {}
  }
  throw new Error('推理宿主未就绪');
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen') return; // 发给 offscreen 的消息，这里不拦

  // content -> background：识别
  if (msg.type === 'va:solve') {
    (async () => {
      try {
        await ensureOffscreen();
        let payload = msg.payload || {};
        if (payload.capture) {
          const windowId = sender && sender.tab ? sender.tab.windowId : undefined;
          let dataUrl;
          try {
            dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
          } catch (e) {
            sendResponse({ error: '截图失败：' + ((e && e.message) || e) });
            return;
          }
          payload = { dataUrl, capture: payload.capture, dpr: payload.dpr || 1, kind: 'capture' };
        }
        const res = await callOffscreen({ target: 'offscreen', type: 'va:solve', payload });
        sendResponse(res);
      } catch (e) {
        sendResponse({ error: String((e && e.message) || e) });
      }
    })();
    return true;
  }

  // 预热：扩展刚起来就把会话建好，别等到用户点
  if (msg.type === 'va:warmup') {
    (async () => {
      await ensureOffscreen();
      try {
        const r = await callOffscreen({ target: 'offscreen', type: 'va:warmup' });
        sendResponse(r || { ok: true });
      } catch (e) { sendResponse({ error: String(e) }); }
    })();
    return true;
  }

  // offscreen -> background：模型就绪，记下加载信息
  if (msg.type === 'va:model-ready') {
    chrome.storage.local.set({ modelInfo: msg.info || {} }).catch(() => {});
    sendResponse && sendResponse({ ok: true });
    return false;
  }

  // popup -> background：识别当前页
  if (msg.type === 'va:scan-active') {
    (async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab || !tab.id) { sendResponse({ ok: false, error: '没有活动标签页' }); return; }
        await ensureContent(tab.id);
        chrome.tabs.sendMessage(tab.id, { type: 'va:scan' }, (r) => sendResponse(r || { ok: true }));
      } catch (e) {
        sendResponse({ ok: false, error: String((e && e.message) || e) });
      }
    })();
    return true;
  }
});

async function ensureContent(tabId) {
  try {
    const r = await chrome.tabs.sendMessage(tabId, { type: 'va:ping' });
    if (r && r.ok) return;
  } catch (_) {}
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] });
    await chrome.scripting.insertCSS({ target: { tabId, allFrames: true }, files: ['content.css'] });
  } catch (_) {}
}

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'scan-page') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;
  await ensureContent(tab.id);
  chrome.tabs.sendMessage(tab.id, { type: 'va:scan' }, () => {});
});

