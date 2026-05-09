// VoiceNav - Voice-controlled browser navigation extension
// Copyright (c) 2026 Jett. All rights reserved.
// Unauthorized copying, modification, or distribution is prohibited.

const OFFSCREEN_URL = chrome.runtime.getURL('offscreen.html');
const OPENAI_URL    = 'https://api.openai.com/v1/chat/completions';

// ─── Offscreen document (mic access) ─────────────────────────────────────────

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.create({
    url: OFFSCREEN_URL,
    reasons: ['USER_MEDIA'],
    justification: 'VoiceNav uses an offscreen document for Web Speech API microphone access',
  });
}

// ─── OpenAI GPT-4o mini planning ─────────────────────────────────────────────

// ELEMENT FORMAT:  INDEX TYPE "LABEL" [FLAGS]
//   TYPE: btn=button  lnk=link  inp=input  sel=select  hdg=heading
//   FLAGS: [>]=expandable menu/dropdown  [i]=text input
//
// STEP TYPES RETURNED:
//   {"click":N}               — click visible element N
//   {"click":N,"open":true}   — click to open menu (DOM updates after)
//   {"find":"LABEL"}          — fuzzy-find by label after a menu opens
//   {"type":N,"text":"TEXT"}  — focus input N, type TEXT, press Enter
//   {"defer":"COMMAND"}       — queue COMMAND to run after next page load
const SYSTEM_PROMPT = `You are a browser navigation agent. Convert voice commands into minimal JSON execution plans.

ELEMENT FORMAT: INDEX TYPE "LABEL" [FLAGS]
FLAGS: [>]=expandable menu/dropdown  [i]=text input field

OUTPUT: {"steps":[...]} — ONLY valid JSON, no prose

STEP TYPES:
{"click":N}               click element N (currently visible in the DOM)
{"click":N,"open":true}   click to expand a menu/dropdown; DOM updates after
{"find":"LABEL"}          fuzzy-find element by label after a menu opens
{"type":N,"text":"TEXT"}  focus input N, clear it, type TEXT, press Enter
{"defer":"COMMAND"}       store COMMAND to auto-run after the NEXT page loads

SEARCH TEXT RULES (critical):
- Strip ALL navigation words from search text: "go to", "navigate to", "find", "open", "visit"
- Strip site/content descriptors: "channel", "page", "website", "profile", "video", "account"
- Search text = entity name only. Examples:
    "go to mrbeast channel"  → search text = "mrbeast"
    "find react docs page"   → search text = "react docs"
    "open youtube homepage"  → search text = "youtube"

AFTER-NAVIGATION ACTIONS:
If the user message includes "After navigation: ..." lines, those are follow-up commands to run
on subsequent pages. Add each as {"defer":"COMMAND"} at the END of your steps, in order.

SAME-PAGE COMPOUND ACTIONS:
If both actions are on the current page (no navigation needed), list all steps in sequence — no defer.

RULES:
- Minimum steps to achieve the goal
- For elements hidden in menus: "open":true then "find"
- For cross-page workflows: current-page steps first, then defer remaining
- {"steps":[]} only if truly impossible with the current elements

EXAMPLES:
Command: "click submit"
→ {"steps":[{"click":4}]}

Command: "search for cats"
→ {"steps":[{"type":1,"text":"cats"}]}

Command: "open account menu"  After navigation: "go to your channel"
→ {"steps":[{"click":2,"open":true},{"find":"Your channel"}]}

Command: "go to mrbeast"  After navigation: "click mrbeast channel"  After navigation: "subscribe"
→ {"steps":[{"type":1,"text":"mrbeast"},{"defer":"click mrbeast channel"},{"defer":"subscribe"}]}

Command: "click subscribe and turn on notifications"  (both on same page)
→ {"steps":[{"click":8},{"click":9}]}`;

async function callOpenAI(command, elementsText, pageContext, apiKey, followups = []) {
  // Build a structured user message. Follow-ups are listed separately so the
  // model understands they happen on future pages, not the current DOM.
  let userMessage = `Page: ${pageContext.title} | ${pageContext.url}\nCommand: "${command}"\n`;
  for (const fu of followups) userMessage += `After navigation: "${fu}"\n`;
  userMessage += `\nElements:\n${elementsText}`;

  const response = await fetch(OPENAI_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user',   content: userMessage   },
      ],
      temperature: 0,        // deterministic — navigation has one right answer
      max_tokens: 300,       // compound plans with deferred steps need more room
      response_format: { type: 'json_object' },
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error?.message ?? `OpenAI HTTP ${response.status}`);
  }

  const data   = await response.json();
  const parsed = JSON.parse(data.choices[0].message.content);
  return Array.isArray(parsed.steps) ? parsed.steps : [];
}

// ─── Message router ───────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, _sender, respond) => {

  // ── Offscreen creation ───────────────────────────────────────────────────
  if (msg.type === 'VN_ENSURE_OFFSCREEN') {
    if (!chrome.offscreen || typeof chrome.offscreen.create !== 'function') {
      respond({ ok: true, useDirectFallback: true });
      return;
    }
    ensureOffscreen()
      .then(() => respond({ ok: true,  useDirectFallback: false }))
      .catch(e  => respond({ ok: false, error: e.message }));
    return true;
  }

  // ── AI navigation planning ───────────────────────────────────────────────
  if (msg.type === 'VN_AI_PLAN') {
    chrome.storage.local.get('openaiKey', async ({ openaiKey }) => {
      if (!openaiKey) {
        respond({ noKey: true });
        return;
      }
      try {
        const steps = await callOpenAI(
          msg.command,
          msg.elementsText,
          msg.pageContext,
          openaiKey,
          msg.followups ?? [],
        );
        respond({ steps });
      } catch (e) {
        respond({ error: e.message });
      }
    });
    return true; // keep channel open for async respond()
  }
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') console.log('[VoiceNav] Installed.');
});
