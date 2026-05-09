// VoiceNav - Voice-controlled browser navigation extension
// Copyright (c) 2026 Jett. All rights reserved.
// Unauthorized copying, modification, or distribution is prohibited.

// Offscreen document: runs in a hidden chrome-extension:// page that Chrome
// allows to access USER_MEDIA (microphone). Speech recognition happens here
// instead of in the popup, which avoids Chrome's popup mic restrictions.

(function () {
  'use strict';

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;

  chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
    if (msg.target !== 'offscreen') return;

    if (msg.type === 'VN_START') {
      startRecognition();
      respond({ ok: true });
    } else if (msg.type === 'VN_STOP') {
      stopRecognition();
      respond({ ok: true });
    }
    return true;
  });

  function startRecognition() {
    if (!SR) {
      chrome.runtime.sendMessage({ type: 'VN_ERROR', error: 'no-speech-api' });
      return;
    }
    stopRecognition();

    recognition = new SR();
    recognition.continuous     = false;
    recognition.interimResults = true;
    recognition.lang           = 'en-US';
    recognition.maxAlternatives = 3;

    recognition.onresult = (e) => {
      let interim = '', final = '';
      for (const result of e.results) {
        const t = result[0].transcript;
        if (result.isFinal) final += t;
        else interim += t;
      }
      chrome.runtime.sendMessage({ type: 'VN_RESULT', interim, final });
    };

    recognition.onerror = (e) => {
      chrome.runtime.sendMessage({ type: 'VN_ERROR', error: e.error });
    };

    recognition.onend = () => {
      recognition = null;
      chrome.runtime.sendMessage({ type: 'VN_END' });
    };

    recognition.start();
  }

  function stopRecognition() {
    if (recognition) {
      try { recognition.stop(); } catch (_) {}
      recognition = null;
    }
  }

})();
