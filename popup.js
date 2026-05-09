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

  let recognition  = null;
  let isListening  = false;
  let cmdHistory   = [];

  // ─── Init ─────────────────────────────────────────────────────────────────

  if (!SR) {
    setStatus('Speech API not supported in this browser.', 'error');
    btnMic.disabled = true;
  }

  loadHistory();

  // Space bar toggles mic
  document.addEventListener('keydown', e => {
    if (e.code === 'Space' && !e.repeat && !btnMic.disabled) {
      e.preventDefault();
      toggleListening();
    }
  });

  btnMic.addEventListener('click', toggleListening);
  btnClear.addEventListener('click', clearHistory);

  // ─── Speech Recognition ───────────────────────────────────────────────────

  function toggleListening() {
    isListening ? stopListening() : startListening();
  }

  function startListening() {
    if (isListening || !SR) return;

    recognition = new SR();
    recognition.continuous     = false;
    recognition.interimResults = true;
    recognition.lang           = 'en-US';
    recognition.maxAlternatives = 3;

    recognition.onstart = () => {
      isListening = true;
      btnMic.classList.add('active');
      setStatus('Listening…', 'listening');
      interimEl.textContent = '';
      interimEl.classList.remove('hidden');
    };

    recognition.onresult = (e) => {
      let interim = '';
      let final   = '';
      for (const result of e.results) {
        const transcript = result[0].transcript;
        if (result.isFinal) final += transcript;
        else interim += transcript;
      }
      interimEl.textContent = final || interim;
      if (final.trim()) {
        stopListening();
        processCommand(final.trim());
      }
    };

    recognition.onerror = (e) => {
      const errMap = {
        'not-allowed': 'Microphone access denied. Allow mic access and retry.',
        'no-speech':   'No speech detected. Try again.',
        'network':     'Network error — speech requires an internet connection.',
        'aborted':     null,
      };
      const msg = errMap[e.error] ?? `Recognition error: ${e.error}`;
      if (msg) setStatus(msg, 'error');
      stopListening();
    };

    recognition.onend = () => {
      isListening = false;
      btnMic.classList.remove('active');
      interimEl.classList.add('hidden');
      if (statusEl.dataset.state === 'listening') setStatus('Click to speak', 'ready');
    };

    try {
      recognition.start();
    } catch (err) {
      setStatus(`Could not start mic: ${err.message}`, 'error');
    }
  }

  function stopListening() {
    if (recognition) { try { recognition.stop(); } catch (_) {} recognition = null; }
    isListening = false;
    btnMic.classList.remove('active');
    interimEl.classList.add('hidden');
  }

  // ─── Command Dispatch ─────────────────────────────────────────────────────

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
      handleResult({ text, ok: false, errorMsg: 'Page not supported (try a normal http/https page).' });
      return;
    }

    handleResult({
      text,
      ok:    response?.ok  ?? false,
      label: response?.label ?? null,
      score: response?.score ?? 0,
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

  // ─── History ──────────────────────────────────────────────────────────────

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
      const matchLine = e.ok && e.label
        ? `<span class="hi-match">→ ${esc(e.label)}</span>`
        : '';
      const errLine = !e.ok && e.errorMsg
        ? `<span class="hi-err">${esc(e.errorMsg)}</span>`
        : '';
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

  // ─── Helpers ──────────────────────────────────────────────────────────────

  function setStatus(msg, state = 'ready') {
    statusEl.textContent  = msg;
    statusEl.dataset.state = state;
    statusEl.className    = `status status-${state}`;
  }

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

})();
