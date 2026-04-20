/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

class VSCodeHook {
	constructor(canvasElement, statusElement) {
		this.canvas = canvasElement;
		this.ctx = this.canvas.getContext('2d');
		this.status = statusElement;
		this.ws = null;
		this.msgId = 1;
		this.callbacks = new Map();
		this.targetBox = null;
		this.isStreaming = false;
	}

	log(msg) {
		console.log('[CDP Hook]', msg);
		if (this.status) {this.status.innerHTML = msg;}
	}

	async connect() {
		try {
			this.setStatus('Scanning for Antigravity (VS Code) instances on port 9333...');

			let targets = [];

			// Try extension context first, fallback to direct fetch for standalone mode
			if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
				try {
					const response = await chrome.runtime.sendMessage({ action: "getDebugTargets" });
					if (response.error) {
						throw new Error(response.error);
					}
					targets = response.targets || [];
				} catch (extErr) {
					console.warn('[CDP Hook] Extension API unavailable, trying direct fetch...', extErr);
					targets = await this._fetchTargetsDirect();
				}
			} else {
				// Standalone mode — direct fetch
				this.log('Standalone mode: direct CDP target discovery...');
				targets = await this._fetchTargetsDirect();
			}

			const mainTarget = targets.find(t => t.type === 'page' && (t.title.includes('Visual Studio Code') || t.title.includes('Antigravity') || t.url.includes('workbench.html')));

			if (!mainTarget) {
				this.setStatus('Antigravity が見つかりません。<br><br>以下のコマンドで起動してください:<br><code>/Applications/Antigravity.app/Contents/MacOS/Electron --remote-debugging-port=9333</code>');
				return false;
			}

			this.log(`Connecting to WebSocket: ${mainTarget.webSocketDebuggerUrl}`);
			this.ws = new WebSocket(mainTarget.webSocketDebuggerUrl);

			this.ws.onopen = () => this.onReady();
			this.ws.onmessage = (e) => this.onMessage(JSON.parse(e.data));
			this.ws.onclose = (e) => {
				this.log(`Disconnected from VS Code. Code: ${e.code}, Reason: ${e.reason}`);
				this.isStreaming = false;
				// Auto-reconnect after 3 seconds
				setTimeout(() => this.connect(), 3000);
			};
			this.ws.onerror = (e) => { console.error('WS Error:', e); this.log('WebSocket Error.'); };
		} catch (e) {
			this.log(`Connection failed: ${e.message}`);
			// Retry in 5 seconds
			setTimeout(() => this.connect(), 5000);
		}
	}

	async _fetchTargetsDirect() {
		try {
			const res = await fetch('http://127.0.0.1:9333/json');
			return await res.json();
		} catch (e) {
			this.log('CDP port 9333 unreachable. Is VS Code running with --remote-debugging-port=9333?');
			return [];
		}
	}

	async onReady() {
		this.log('Connected! Identifying Chat Panel Element...');
		await this.send('DOM.enable');
		await this.send('CSS.enable');

		// Continuously stream screenshots
		this.isStreaming = true;
		this.streamLoop();
		this.setupInputHooks();
	}

	send(method, params = {}) {
		return new Promise((resolve, reject) => {
      const id = this.msgId++;
      this.callbacks.set(id, {resolve, reject});
      this.ws.send(JSON.stringify({ id, method, params }));
    });
	}

	onMessage(data) {
		if (data.id && this.callbacks.has(data.id)) {
			const cb = this.callbacks.get(data.id);
			this.callbacks.delete(data.id);
			if (data.error) {cb.reject(data.error);}
			else {cb.resolve(data.result);}
		}
	}

	async locateChatPanel() {
		// Attempt to locate the Chat sidebar bounds to clip the screenshot correctly.
		try {
			const root = await this.send('DOM.getDocument', { depth: -1 });
			// Identify the chat pane via query selector
			const result = await this.send('DOM.querySelector', {
				nodeId: root.root.nodeId,
				selector: '.interactive-session, .chat-view, .part.sidebar'
			});
			if (result.nodeId) {
				const box = await this.send('DOM.getBoxModel', { nodeId: result.nodeId });
				const width = box.model.width;
				const height = box.model.height;
				const x = box.model.content[0];
				const y = box.model.content[1];

				this.targetBox = { x, y, width, height, scale: 1 };
				// Adjust canvas dimensions to match the clip box
				this.canvas.width = width;
				this.canvas.height = height;
				return;
			}
		} catch (e) {
			console.warn("Could not isolate Chat Sidebar bounds:", e);
		}
		// Fallback if we cannot isolate logic
		this.targetBox = null;
	}

	async streamLoop() {
		if (!this.isStreaming) {return;}

		try {
			const params = { format: 'jpeg', quality: 70 };
			if (this.targetBox) {
				params.clip = this.targetBox;
			}

			const res = await this.send('Page.captureScreenshot', params);
			if (res.data) {
				const img = new Image();
				img.onload = () => {
					if (!this.targetBox) {
						// Match canvas to full window size if no clip box
						if (this.canvas.width !== img.width || this.canvas.height !== img.height) {
							this.canvas.width = img.width;
							this.canvas.height = img.height;
						}
					}
					this.ctx.drawImage(img, 0, 0);
				};
				img.src = 'data:image/jpeg;base64,' + res.data;
			}
		} catch (e) {
			console.error('Screenshot error:', e);
		}

		// Run roughly 15-20 fps
		setTimeout(() => this.streamLoop(), 50);
	}

	setupInputHooks() {
		// Map mouse events to CDP Input API
		const handleMouseEvent = (e, type) => {
			e.preventDefault();

			const rect = this.canvas.getBoundingClientRect();
			const scaleX = this.canvas.width / rect.width;
			const scaleY = this.canvas.height / rect.height;

			let x = (e.clientX - rect.left) * scaleX;
			let y = (e.clientY - rect.top) * scaleY;

			if (this.targetBox) {
				x += this.targetBox.x;
				y += this.targetBox.y;
			}

			this.send('Input.dispatchMouseEvent', {
				type: type,
				x: x,
				y: y,
				button: e.button === 0 ? 'left' : (e.button === 2 ? 'right' : 'middle'),
				clickCount: type === 'mousePressed' || type === 'mouseReleased' ? 1 : 0
			});
		};

		this.canvas.addEventListener('mousedown', e => handleMouseEvent(e, 'mousePressed'));
		this.canvas.addEventListener('mouseup',   e => handleMouseEvent(e, 'mouseReleased'));
		this.canvas.addEventListener('mousemove', e => handleMouseEvent(e, 'mouseMoved'));

		this.canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      let x = (e.clientX - rect.left) * (this.canvas.width / rect.width);
      let y = (e.clientY - rect.top) * (this.canvas.height / rect.height);
      if (this.targetBox) { x += this.targetBox.x; y += this.targetBox.y; }

      this.send('Input.dispatchMouseEvent', {
      	type: 'mouseWheel',
      	x: x, y: y,
      	deltaX: e.deltaX,
      	deltaY: e.deltaY
      });
    });

		// Handle Keyboard events
		const handleKeyEvent = (e, type) => {
			// Just passthrough
			this.send('Input.dispatchKeyEvent', {
				type: type,
				text: type === 'char' ? e.key : undefined,
				unmodifiedText: type === 'char' ? e.key : undefined,
				keyIdentifier: e.key,
				code: e.code,
				key: e.key,
				windowsVirtualKeyCode: e.keyCode,
				nativeVirtualKeyCode: e.keyCode
			});
		};

		// Need tabindex to receive keyboard events
		this.canvas.tabIndex = 0;
		this.canvas.addEventListener('keydown', e => handleKeyEvent(e, 'keyDown'));
		this.canvas.addEventListener('keyup', e => handleKeyEvent(e, 'keyUp'));
		this.canvas.addEventListener('keypress', e => handleKeyEvent(e, 'char'));
	}
}

// Export to window
window.VSCodeHook = VSCodeHook;
