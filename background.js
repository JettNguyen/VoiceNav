// VoiceNav - Voice-controlled browser navigation extension
// Copyright (c) 2026 Jett. All rights reserved.
// Unauthorized copying, modification, or distribution is prohibited.

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') {
    console.log('[VoiceNav] Installed. Open any webpage and click the extension icon to begin.');
  }
});
