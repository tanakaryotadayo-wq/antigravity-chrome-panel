/*---------------------------------------------------------------------------------------------
 *  Antigravity Chrome Panel — sidepanel.js (rewritten)
 *--------------------------------------------------------------------------------------------*/

// ── Tab switching ──────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(tab => {
	tab.addEventListener('click', () => {
		const target = tab.dataset.tab;
		document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
		document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
		tab.classList.add('active');
		document.getElementById(`tab-${target}`).classList.add('active');
	});
});

// ── CDP Hook wiring ───────────────────────────────────────────
const cdpCanvas    = document.getElementById('cdp-canvas');
const cdpStatusMsg = document.getElementById('cdp-status-msg');
const cdpDebugInfo = document.getElementById('cdp-debug-info');

window.VSCodeHook.prototype.log = function(msg) {
	const plain = msg.replace(/<[^>]+>/g, ' ').trim().substring(0, 80);
	if (cdpDebugInfo) cdpDebugInfo.textContent = plain;
	if (this.status) {
		this.status.innerHTML = msg;
		const connected = msg.includes('Connected!') || msg.includes('接続完了');
		this.status.style.display = connected ? 'none' : 'flex';
		if (connected && cdpCanvas) cdpCanvas.style.display = 'block';
	}
	console.log('[CDP]', plain);
};

const hook = new window.VSCodeHook(cdpCanvas, cdpStatusMsg);

document.getElementById('btn-rehook').addEventListener('click', () => {
	if (hook.ws) hook.ws.close();
	hook.isStreaming = false;
	hook.connect();
});

// Connect when user opens CDP tab
document.querySelectorAll('.tab').forEach(tab => {
	tab.addEventListener('click', () => {
		if (tab.dataset.tab === 'cdp' && !hook.ws) hook.connect();
	});
});

// ── Fusion Gate status check ──────────────────────────────────
const gateDot    = document.getElementById('gate-dot');
const statusLabel = document.getElementById('status-label');

async function checkGate() {
	try {
		const r = await fetch('http://127.0.0.1:9800/v1/gate/health', { signal: AbortSignal.timeout(2000) });
		const ok = r.ok;
		gateDot.className   = 'status-dot' + (ok ? ' online' : '');
		statusLabel.textContent = ok ? 'gate online' : 'gate offline';
	} catch {
		gateDot.className   = 'status-dot';
		statusLabel.textContent = 'gate offline';
	}
}
checkGate();
setInterval(checkGate, 10000);

// ── Server health indicators ──────────────────────────────────
const PORTS = [8891, 8892, 8102, 8893, 8894, 8895, 8093, 8094];
async function checkServers() {
	for (const port of PORTS) {
		const el = document.getElementById(`ind-${port}`);
		if (!el) continue;
		try {
			const r = await fetch(`http://127.0.0.1:${port}/v1/models`, { signal: AbortSignal.timeout(1500) });
			el.className = 'server-indicator' + (r.ok ? ' running' : '');
		} catch {
			el.className = 'server-indicator';
		}
	}
}
checkServers();
setInterval(checkServers, 15000);

// ── Launch buttons ────────────────────────────────────────────
document.querySelectorAll('.btn-launch').forEach(btn => {
	btn.addEventListener('click', async () => {
		const model   = btn.dataset.model;
		const port    = btn.dataset.port;
		const backend = btn.dataset.backend; // embedding servers
		btn.disabled = true;
		btn.textContent = '⏳';

		const launch = async () => {
			// Embedding server via embedding_server.py
			if (backend) {
				const params = new URLSearchParams({ backend, port });
				try {
					const r = await fetch('http://127.0.0.1:9800/v1/gate/launch-embedding', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ backend, port })
					});
					if (!r.ok) throw new Error(r.status);
					return await r.json();
				} catch {}
			}
			// vllm-mlx server
			if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
				return new Promise(resolve =>
					chrome.runtime.sendMessage({ action: 'startMlxServer', model, port }, resolve)
				);
			}
			const r = await fetch('http://127.0.0.1:9800/v1/gate/launch', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ model, port })
			});
			if (!r.ok) throw new Error(`Gate ${r.status}`);
			return r.json();
		};

		try {
			const data = await launch();
			btn.textContent = '✅';
			setTimeout(() => { btn.textContent = '▶ 起動'; btn.disabled = false; checkServers(); }, 2000);
		} catch (e) {
			btn.textContent = '❌';
			setTimeout(() => { btn.textContent = '▶ 起動'; btn.disabled = false; }, 2000);
		}
	});
});

// ── Chat ──────────────────────────────────────────────────────
const messages  = document.getElementById('messages');
const chatInput = document.getElementById('chat-input');
const sendBtn   = document.getElementById('send-btn');

function addMsg(role, text) {
	const div = document.createElement('div');
	div.className = `msg ${role}`;
	const avatar = document.createElement('div');
	avatar.className = 'msg-avatar';
	avatar.textContent = role === 'ai' ? 'A' : 'R';
	const bubble = document.createElement('div');
	bubble.className = 'msg-bubble';
	bubble.innerHTML = text
		.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
		.replace(/`([^`]+)`/g, '<code>$1</code>')
		.replace(/\n/g, '<br>');
	div.appendChild(avatar);
	div.appendChild(bubble);
	messages.appendChild(div);
	messages.scrollTop = messages.scrollHeight;
	return bubble;
}

// Auto-resize textarea
chatInput.addEventListener('input', function() {
	this.style.height = 'auto';
	this.style.height = Math.min(this.scrollHeight, 120) + 'px';
});

async function handleSend() {
	const text = chatInput.value.trim();
	if (!text) return;
	chatInput.value = '';
	chatInput.style.height = 'auto';
	addMsg('user', text);

	// Find an online model to talk to
	const bubble = addMsg('ai', '…');

	try {
		// Try first running model port in order
		let reply = null;
		for (const port of [8891, 8892, 8101, 8102, 8893]) {
			try {
				const r = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						model: 'local',
						messages: [{ role: 'user', content: text }],
						stream: false,
						max_tokens: 1024
					}),
					signal: AbortSignal.timeout(30000)
				});
				if (r.ok) {
					const d = await r.json();
					reply = d.choices?.[0]?.message?.content || '(応答なし)';
					break;
				}
			} catch {}
		}

		// Fallback to Fusion Gate
		if (!reply) {
			const r = await fetch('http://127.0.0.1:9800/v1/gate/invoke', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ task: text, provider: 'local' })
			});
			const d = await r.json();
			reply = d.response || d.result || JSON.stringify(d);
		}

		bubble.innerHTML = reply
			.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
			.replace(/`([^`]+)`/g, '<code>$1</code>')
			.replace(/\n/g, '<br>');

	} catch (e) {
		bubble.innerHTML = `<span style="color:#f77">ローカルAIに接続できません。Serversタブでモデルを起動してください。</span>`;
	}
	messages.scrollTop = messages.scrollHeight;
}

sendBtn.addEventListener('click', handleSend);
chatInput.addEventListener('keydown', e => {
	if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); }
});
