// Antigravity VORTEX - Background Service Worker

const FUSION_GATE_URL = 'http://127.0.0.1:9800';

chrome.runtime.onInstalled.addListener(() => {
  // Setup logic: Enable side panel on extension icon click
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

  // Setup context menu for VORTEX Code Audit
  chrome.contextMenus.create({
    id: 'vortex-audit-selection',
    title: '⚡ VORTEX(渦): 選択コードを監査',
    contexts: ['selection']
  });
  
  chrome.contextMenus.create({
    id: 'vortex-send-to-chat',
    title: '💬 Gemini Code Assist に送る',
    contexts: ['selection']
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'vortex-audit-selection' && info.selectionText) {
    console.log('[VORTEX] Auditing selection:', info.selectionText);
    
    // We open the side panel to show results
    if (tab?.windowId) {
      chrome.sidePanel.open({ windowId: tab.windowId });
    }
    
    try {
      // Direct call to local Fusion Gate or Action Server
      // (This maps to the vortex.runAuditSelection VS Code command equivalent)
      const res = await fetch(`${FUSION_GATE_URL}/v1/gate/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task: `Audit the following code segment for potential drift, security issues, or architectural flaws. Focus strictly on critical issues.\n\nCode:\n${info.selectionText}`,
          context: `Audit Triggered from Chrome Extension on URL: ${tab?.url}`
        })
      });
      const data = await res.json();
      
      // Store result to display in side panel
      chrome.storage.local.set({ activeAuditResult: data });
    } catch (e) {
      console.error('[VORTEX] Fleet invocation error:', e);
      chrome.storage.local.set({ activeAuditResult: { error: 'Failed to connect to local Fusion Gate fleet (http://127.0.0.1:9800).' } });
    }
  }

  if (info.menuItemId === 'vortex-send-to-chat' && info.selectionText) {
    if (tab?.windowId) {
      chrome.sidePanel.open({ windowId: tab.windowId });
    }
    chrome.storage.local.set({ pendingChatContext: info.selectionText });
  }
});

// Messages from UI
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'checkFleetHealth') {
    checkFleetHealth().then(sendResponse);
    return true; // async response indicator
  }
  if (request.action === 'sendMessage') {
    handleChatSendMessage(request.text).then(sendResponse);
    return true; 
  }
  if (request.action === 'getDebugTargets') {
    handleGetDebugTargets().then(sendResponse);
    return true;
  }
  if (request.action === 'startMlxServer') {
    handleStartMlxServer(request.model, request.port).then(sendResponse);
    return true;
  }
});

async function handleChatSendMessage(promptText) {
  try {
    // Connect directly to the local Antigravity Titan Bridge
    // This perfectly mirrors the 'geminicodeassist.a2a.address' pointing to 127.0.0.1:8765 in VS Code
    const ANTIGRAVITY_ENDPOINT = 'http://127.0.0.1:8765/v1beta/models/gemini-1.5-pro:generateContent';
    
    // Call Local Antigravity API
    const res = await fetch(ANTIGRAVITY_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: promptText }] }]
      })
    });

    if (!res.ok) {
      if (res.status === 404 || res.status === 502 || res.type === 'error') {
        throw new Error('ローカルのAntigravity (127.0.0.1:8765) が起動していません。neural-override-proxy を起動してください。');
      }
    }

    const json = await res.json();
    if (json.error) {
      return { error: json.error.message || 'Local Antigravity Error' };
    }

    const reply = json.candidates?.[0]?.content?.parts?.[0]?.text || '(No response)';
    return { reply: reply };
  } catch (e) {
    console.error('Chat error:', e);
    return { error: e.message + " (ローカルの自動ルーティングに失敗しました)" };
  }
}

async function handleGetDebugTargets() {
  try {
    const res = await fetch('http://127.0.0.1:9333/json');
    const data = await res.json();
    return { targets: data };
  } catch (e) {
    console.error('Failed to proxy CDP targets:', e);
    return { error: e.message };
  }
}

async function handleStartMlxServer(model, port) {
  model = model || 'Qwen3.5-9B-abliterated-MLX-4bit';
  port  = port  || '8891';
  try {
    const res = await fetch('http://127.0.0.1:9800/v1/gate/launch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, port })
    });
    if (!res.ok) {
      return { status: `エラー: Gate(9800) が起動リクエストを拒否しました (${res.status})` };
    }
    const data = await res.json();
    return { status: `✅ 起動完了 — ${data.model} : ${data.port} (PID ${data.pid})` };
  } catch (e) {
    console.error('Failed to start server:', e);
    return { status: '❌ 起動失敗: Fusion Gate(Port 9800)が起動しているか確認してください。' };
  }
}

async function checkFleetHealth() {
  const endpoints = {
    fusionGate: 'http://127.0.0.1:9800',
    utility: 'http://127.0.0.1:8101',
    agent: 'http://127.0.0.1:8102',
    conversation: 'http://127.0.0.1:8103'
  };

  const status = {};
  for (const [name, url] of Object.entries(endpoints)) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      status[name] = res.ok || res.status < 500;
    } catch (e) {
      status[name] = false;
    }
  }
  return status;
}
