# VoiceNav

A hands-free voice navigation Chrome extension. Speak natural language commands to click buttons, follow links, focus inputs, and scroll — on any website.

---

## Features

- **Natural language commands** — say "click login", "go to about", "scroll down", "type in search"
- **Semantic element scanning** — reads `aria-label`, `placeholder`, `title`, link text, heading text, and more
- **Fuzzy matching** — finds the closest interactive element even with imprecise phrasing
- **Visual feedback** — flashes the matched element and shows a toast notification on the page
- **Command history** — popup logs recent commands and whether they succeeded
- **Keyboard shortcut** — press `Space` in the popup to toggle the mic
- **Built-in commands** — scroll up/down/top/bottom, go back, go forward (no DOM matching needed)

---

## How to Load in Chrome (Developer Mode)

1. Open Chrome and go to `chrome://extensions`
2. Enable **Developer mode** (toggle in the top-right corner)
3. Click **Load unpacked**
4. Select the `VoiceNav` folder (the one containing `manifest.json`)
5. The VoiceNav icon appears in your Chrome toolbar

> **Tip:** Pin the extension by clicking the puzzle-piece icon → pin VoiceNav so it's always visible.

---

## How to Use

1. Navigate to any `http://` or `https://` website
2. Click the **VoiceNav toolbar icon** to open the popup
3. Click the **microphone button** (or press `Space`)
4. Chrome may ask for microphone permission — click **Allow**
5. Speak your command clearly
6. VoiceNav will:
   - Find the best matching element
   - Highlight it with an indigo outline
   - Click / focus / scroll to it
   - Show a toast confirmation on the page
   - Log the command in the popup history

### Example Commands

| You say | What happens |
|---|---|
| `"click login"` | Clicks the Login button |
| `"go to about"` | Navigates to the About link |
| `"type in search"` | Focuses the search input |
| `"open menu"` | Clicks the menu button |
| `"submit"` | Clicks the Submit button |
| `"scroll down"` | Scrolls the page down |
| `"scroll to top"` | Jumps to the top of the page |
| `"go back"` | Browser history back |
| `"click the sign up button"` | Clicks Sign Up |

---

## How It Works

```
User speaks → Web Speech API → transcript text
     ↓
popup.js sends { type: 'VOICENAV_COMMAND', text } to content.js
     ↓
content.js scans DOM → builds element map (labels, aria, placeholder, etc.)
     ↓
Fuzzy matcher scores each element against the spoken target
     ↓
Best match ≥ threshold → execute action (click / focus / scroll)
     ↓
Toast notification on page + history entry in popup
```

---

## File Structure

```
VoiceNav/
├── manifest.json       # Extension config (Manifest V3)
├── background.js       # Service worker (minimal lifecycle handler)
├── content.js          # DOM scanner, fuzzy matcher, action executor, toast
├── popup.html          # Extension popup UI
├── popup.css           # Popup styles
├── popup.js            # Speech recognition, command dispatch, history log
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
└── README.md
```

---

## Known Limitations

- **Chrome only** — uses `webkitSpeechRecognition` (Chrome's Web Speech API). Firefox and Safari are not supported.
- **Requires internet** — Chrome's Web Speech API sends audio to Google's servers for transcription. It does not work offline.
- **HTTPS pages only** — content scripts are injected on `http://` and `https://` pages. Chrome internal pages (`chrome://`, `chrome-extension://`) are not supported.
- **Microphone permission** — Chrome will ask once; you must click Allow.
- **Single utterance per click** — the mic stops after one command is recognized. Click again to issue another command.
- **Dynamic pages** — the element map is rebuilt fresh on every command, so it handles SPAs, but rapidly changing UIs may cause occasional mismatches.
- **Fuzzy threshold** — very short or ambiguous labels (e.g., a button with only an icon and no aria-label) may not match.

---

## Future Roadmap

- [ ] Continuous listening mode (hands-free, always on)
- [ ] Keyboard shortcut to open popup and start listening without mouse
- [ ] Voice feedback via `SpeechSynthesis` ("Clicked Login")
- [ ] `type [text] into [field]` — dictate text into focused inputs
- [ ] Offline mode via Whisper.cpp / on-device model
- [ ] Multi-language support (non-English `recognition.lang`)
- [ ] User-defined command aliases (e.g., "home" → always clicks the logo)
- [ ] Command chaining ("click search then type hello")
- [ ] Firefox support via `webkitSpeechRecognition` polyfill

---

## Privacy

Voice audio is processed by the **Google Web Speech API** (Chrome's built-in implementation). Audio is sent to Google's servers for transcription. No data is stored or transmitted by VoiceNav itself — only `chrome.storage.local` is used to persist the command history locally on your device.

---

## License

Copyright © 2026 Jett. All rights reserved.  
Unauthorized copying, modification, or distribution is prohibited.
