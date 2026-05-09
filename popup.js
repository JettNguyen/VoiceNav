// VoiceNav - Voice-controlled browser navigation extension
// Copyright (c) 2026 Jett. All rights reserved.
// Unauthorized copying, modification, or distribution is prohibited.

(function () {
  'use strict';

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  const btnMic       = document.getElementById('btn-mic');
  const statusEl     = document.getElementById('status-text');
  const interimEl    = document.getElementById('interim-display');
  const historyList  = document.getElementById('history-list');
  const emptyNotice  = document.getElementById('empty-history');
  const btnClear     = document.getElementById('btn-clear');
  const permBanner   = document.getElementById('perm-banner');
  const permMsg      = document.getElementById('perm-msg');
  const btnPerm      = document.getElementById('btn-perm');
  const btnSettings  = document.getElementById('btn-settings');
  const settingsPanel = document.getElementById('settings-panel');
  const apiKeyInput  = document.getElementById('api-key-input');
  const btnToggleKey = document.getElementById('btn-toggle-key');
  const btnSaveKey   = document.getElementById('btn-save-key');
  const aiBadge      = document.getElementById('ai-badge');

  let isListening       = false;
  let directRecognition = null;
  let cmdHistory        = [];

  // ─── Init ──────────────────────────────────────────────────────────────────

  if (!SR) {
    setStatus('Speech API not supported in this browser.', 'error');
    btnMic.disabled = true;
  }

  checkMicPermission();
  loadHistory();
  loadApiKey();

  document.addEventListener('keydown', e => {
    if (e.code === 'Space' && !e.repeat && !btnMic.disabled) {
      e.preventDefault();
      toggleListening();
    }
  });

  btnMic.addEventListener('click', toggleListening);
  btnClear.addEventListener('click', clearHistory);
  btnPerm.addEventListener('click', handlePermButton);

  // ── Settings panel ──────────────────────────────────────────────────────
  btnSettings.addEventListener('click', () => {
    const open = settingsPanel.classList.toggle('hidden');
    btnSettings.classList.toggle('active', !open);
  });

  btnToggleKey.addEventListener('click', () => {
    const isPassword = apiKeyInput.type === 'password';
    apiKeyInput.type = isPassword ? 'text' : 'password';
  });

  btnSaveKey.addEventListener('click', saveApiKey);

  // ─── Microphone Permission ─────────────────────────────────────────────────

  async function checkMicPermission() {
    try {
      const status = await navigator.permissions.query({ name: 'microphone' });
      applyPermState(status.state);
      status.addEventListener('change', () => applyPermState(status.state));
    } catch {
      permBanner.classList.add('hidden'); // Permissions API unavailable — proceed
    }
  }

  function applyPermState(state) {
    if (state === 'granted') {
      permBanner.classList.add('hidden');
      return;
    }
    permBanner.classList.remove('hidden');
    if (state === 'denied') {
      permBanner.dataset.state = 'denied';
      permMsg.textContent = 'Microphone blocked. Click below — on the settings page, find "Microphone" and switch it to Allow.';
      btnPerm.textContent = 'Open Extension Mic Settings →';
    } else {
      permBanner.dataset.state = 'prompt';
      permMsg.textContent = 'Microphone access needed. Click below to allow it.';
      btnPerm.textContent = 'Grant Mic Access';
    }
  }

  async function handlePermButton() {
    if (permBanner.dataset.state === 'denied') {
      // Opens Chrome's per-site settings page scoped to this extension,
      // where the user can find the Microphone row and set it to Allow.
      const extId = chrome.runtime.id;
      chrome.tabs.create({
        url: `chrome://settings/content/siteDetails?site=chrome-extension%3A%2F%2F${extId}`,
      });
      return;
    }
    // state === 'prompt' — trigger native permission dialog via getUserMedia
    btnPerm.textContent = 'Requesting…';
    btnPerm.disabled    = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach(t => t.stop()); // release immediately
      applyPermState('granted');
    } catch (err) {
      applyPermState(err.name === 'NotAllowedError' ? 'denied' : 'prompt');
    } finally {
      btnPerm.disabled = false;
    }
  }

  // ─── Listening — tries offscreen, falls back to direct SR ─────────────────

  function toggleListening() {
    isListening ? stopListening() : startListening();
  }

  async function startListening() {
    if (isListening) return;

    let resp;
    try {
      resp = await chrome.runtime.sendMessage({ type: 'VN_ENSURE_OFFSCREEN' });
    } catch (e) {
      setStatus('Could not reach background worker.', 'error');
      return;
    }

    if (!resp?.ok) {
      setStatus(`Error: ${resp?.error ?? 'unknown'}`, 'error');
      return;
    }

    if (resp.useDirectFallback) {
      // chrome.offscreen not available (Chrome < 116, or extension needs re-add).
      // Fall back to SpeechRecognition directly in the popup.
      // This works once getUserMedia permission has been granted via the banner.
      startDirectRecognition();
    } else {
      startOffscreenRecognition();
    }
  }

  // ── Path A: offscreen document ─────────────────────────────────────────────

  function startOffscreenRecognition() {
    isListening = true;
    btnMic.classList.add('active');
    setStatus('Listening…', 'listening');
    interimEl.textContent = '';
    interimEl.classList.remove('hidden');
    chrome.runtime.sendMessage({ type: 'VN_START', target: 'offscreen' });
  }

  // Messages from offscreen.js
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'VN_RESULT') {
      interimEl.textContent = msg.final || msg.interim;
      if (msg.final && msg.final.trim()) {
        stopListening();
        processCommand(msg.final.trim());
      }
    } else if (msg.type === 'VN_ERROR') {
      const errMap = {
        'not-allowed':   'Microphone blocked — grant access using the banner above.',
        'no-speech':     'No speech detected. Try again.',
        'network':       'Network error — speech requires an internet connection.',
        'aborted':       null,
        'no-speech-api': 'Speech API not supported in this browser.',
      };
      const errMsg = errMap[msg.error] ?? `Recognition error: ${msg.error}`;
      if (errMsg) setStatus(errMsg, 'error');
      if (msg.error === 'not-allowed') checkMicPermission();
      isListening = false;
      btnMic.classList.remove('active');
      interimEl.classList.add('hidden');
    } else if (msg.type === 'VN_END') {
      if (isListening) {
        isListening = false;
        btnMic.classList.remove('active');
        interimEl.classList.add('hidden');
        if (statusEl.dataset.state === 'listening') setStatus('Click to speak', 'ready');
      }
    }
  });

  // ── Path B: direct SpeechRecognition in popup (fallback) ──────────────────

  function startDirectRecognition() {
    if (!SR) { setStatus('Speech API not supported.', 'error'); return; }
    if (directRecognition) return;

    directRecognition = new SR();
    directRecognition.continuous     = false;
    directRecognition.interimResults = true;
    directRecognition.lang           = 'en-US';
    directRecognition.maxAlternatives = 3;

    directRecognition.onstart = () => {
      isListening = true;
      btnMic.classList.add('active');
      setStatus('Listening…', 'listening');
      interimEl.textContent = '';
      interimEl.classList.remove('hidden');
    };

    directRecognition.onresult = (e) => {
      let interim = '', final = '';
      for (const result of e.results) {
        const t = result[0].transcript;
        if (result.isFinal) final += t;
        else interim += t;
      }
      interimEl.textContent = final || interim;
      if (final.trim()) {
        directRecognition = null;
        stopListening();
        processCommand(final.trim());
      }
    };

    directRecognition.onerror = (e) => {
      const errMap = {
        'not-allowed': 'Microphone blocked — click "Grant Mic Access" in the banner first.',
        'no-speech':   'No speech detected. Try again.',
        'network':     'Network error — speech requires an internet connection.',
        'aborted':     null,
      };
      const msg = errMap[e.error] ?? `Recognition error: ${e.error}`;
      if (msg) setStatus(msg, 'error');
      if (e.error === 'not-allowed') checkMicPermission();
      directRecognition = null;
      isListening = false;
      btnMic.classList.remove('active');
      interimEl.classList.add('hidden');
    };

    directRecognition.onend = () => {
      directRecognition = null;
      isListening = false;
      btnMic.classList.remove('active');
      interimEl.classList.add('hidden');
      if (statusEl.dataset.state === 'listening') setStatus('Click to speak', 'ready');
    };

    try {
      directRecognition.start();
    } catch (err) {
      setStatus(`Could not start mic: ${err.message}`, 'error');
      directRecognition = null;
    }
  }

  function stopListening() {
    if (directRecognition) {
      try { directRecognition.stop(); } catch (_) {}
      directRecognition = null;
    } else {
      chrome.runtime.sendMessage({ type: 'VN_STOP', target: 'offscreen' });
    }
    isListening = false;
    btnMic.classList.remove('active');
    interimEl.classList.add('hidden');
    if (statusEl.dataset.state === 'listening') setStatus('Click to speak', 'ready');
  }

  // ─── Command Dispatch ──────────────────────────────────────────────────────

  async function processCommand(text) {
    if (!text) return;
    setStatus('Processing…', 'processing');
    interimEl.textContent = `"${text}"`;
    interimEl.classList.remove('hidden');

    let tab;
    try {
      [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    } catch {
      handleResult({ text, ok: false, errorMsg: 'Could not query tabs.' });
      return;
    }
    if (!tab) {
      handleResult({ text, ok: false, errorMsg: 'No active tab found.' });
      return;
    }

    let response;
    try {
      response = await chrome.tabs.sendMessage(tab.id, { type: 'VOICENAV_COMMAND', text });
    } catch {
      // Content script missing — tab was open before the extension loaded.
      // Inject it now and retry once.
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
        await new Promise(r => setTimeout(r, 120));
        response = await chrome.tabs.sendMessage(tab.id, { type: 'VOICENAV_COMMAND', text });
      } catch {
        handleResult({ text, ok: false, errorMsg: 'Cannot access this page (chrome:// and local file pages are not supported).' });
        return;
      }
    }

    handleResult({
      text,
      ok:       response?.ok  ?? false,
      label:    response?.label ?? null,
      score:    response?.score ?? 0,
      errorMsg: response?.ok ? null : `No element matched "${text}"`,
    });
  }

  function handleResult({ text, ok, label, score, errorMsg }) {
    const entry = { text, ok, label: label ?? null, score: score ?? 0, errorMsg: errorMsg ?? null, ts: Date.now() };
    addToHistory(entry);
    if (ok) {
      setStatus(`Done: ${label || text}`, 'success');
    } else {
      setStatus(errorMsg || 'No match found.', 'error');
    }
    setTimeout(() => {
      if (statusEl.dataset.state !== 'listening') setStatus('Click to speak', 'ready');
      interimEl.classList.add('hidden');
    }, 2600);
  }

  // ─── API Key Management ────────────────────────────────────────────────────

  function loadApiKey() {
    chrome.storage.local.get('openaiKey', ({ openaiKey }) => {
      if (openaiKey) {
        // Show masked key so user knows it's saved
        apiKeyInput.value = openaiKey;
        setAiBadge(true);
      } else {
        setAiBadge(false);
      }
    });
  }

  function saveApiKey() {
    const key = apiKeyInput.value.trim();
    if (key && !key.startsWith('sk-')) {
      btnSaveKey.textContent = 'Invalid key';
      setTimeout(() => { btnSaveKey.textContent = 'Save'; }, 2000);
      return;
    }
    if (key) {
      chrome.storage.local.set({ openaiKey: key }, () => {
        setAiBadge(true);
        btnSaveKey.textContent = 'Saved ✓';
        setTimeout(() => { btnSaveKey.textContent = 'Save'; }, 2000);
      });
    } else {
      chrome.storage.local.remove('openaiKey', () => {
        setAiBadge(false);
        btnSaveKey.textContent = 'Cleared';
        setTimeout(() => { btnSaveKey.textContent = 'Save'; }, 2000);
      });
    }
  }

  function setAiBadge(active) {
    aiBadge.textContent = active ? 'AI: on' : 'AI: off';
    aiBadge.className   = `ai-badge ${active ? 'ai-on' : 'ai-off'}`;
  }

  // ─── History ───────────────────────────────────────────────────────────────

  function addToHistory(entry) {
    cmdHistory.unshift(entry);
    if (cmdHistory.length > 25) cmdHistory.length = 25;
    chrome.storage.local.set({ voiceNavHistory: cmdHistory });
    renderHistory();
  }

  function loadHistory() {
    chrome.storage.local.get('voiceNavHistory', ({ voiceNavHistory }) => {
      cmdHistory = Array.isArray(voiceNavHistory) ? voiceNavHistory : [];
      renderHistory();
    });
  }

  function clearHistory() {
    cmdHistory = [];
    chrome.storage.local.remove('voiceNavHistory');
    renderHistory();
  }

  function renderHistory() {
    if (cmdHistory.length === 0) {
      emptyNotice.classList.remove('hidden');
      historyList.innerHTML = '';
      return;
    }
    emptyNotice.classList.add('hidden');
    historyList.innerHTML = cmdHistory.map(e => {
      const matchLine = e.ok && e.label  ? `<span class="hi-match">→ ${esc(e.label)}</span>` : '';
      const errLine   = !e.ok && e.errorMsg ? `<span class="hi-err">${esc(e.errorMsg)}</span>` : '';
      return `
        <li class="history-item ${e.ok ? 'ok' : 'fail'}">
          <span class="hi-icon">${e.ok ? '✓' : '✕'}</span>
          <span class="hi-body">
            <span class="hi-cmd">"${esc(e.text)}"</span>
            ${matchLine}${errLine}
          </span>
        </li>`;
    }).join('');
  }

  // ─── Helpers ───────────────────────────────────────────────────────────────

  function setStatus(msg, state = 'ready') {
    statusEl.textContent   = msg;
    statusEl.dataset.state = state;
    statusEl.className     = `status status-${state}`;
  }

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

})();
