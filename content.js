// VoiceNav - Voice-controlled browser navigation extension
// Copyright (c) 2026 Jett. All rights reserved.
// Unauthorized copying, modification, or distribution is prohibited.

(function () {
  'use strict';

  // ─── Element Map Builder ──────────────────────────────────────────────────

  function buildElementMap() {
    const seen = new WeakSet();
    const elements = [];

    const selector = [
      'a[href]',
      'button:not([disabled])',
      'input:not([type="hidden"]):not([disabled])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      '[role="button"]',
      '[role="link"]',
      '[role="menuitem"]',
      '[role="tab"]',
      '[role="checkbox"]',
      '[role="radio"]',
      '[role="combobox"]',
      '[role="option"]',
      '[role="switch"]',
      '[tabindex]:not([tabindex="-1"])',
      'h1,h2,h3,h4,h5,h6',
      'summary',
      'label',
      '[contenteditable="true"]',
    ].join(',');

    document.querySelectorAll(selector).forEach(el => {
      if (seen.has(el) || !isVisible(el)) return;
      seen.add(el);
      const info = extractInfo(el);
      if (info.searchText.length > 0) elements.push(info);
    });

    return elements;
  }

  function isVisible(el) {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    // Allow elements slightly off-screen (e.g. sticky navs, dropdowns)
    return rect.width > 0 && rect.height > 0 && rect.bottom > -200 && rect.top < window.innerHeight + 200;
  }

  function getAriaLabelledByText(el) {
    const ids = el.getAttribute('aria-labelledby');
    if (!ids) return '';
    return ids.split(/\s+/)
      .map(id => document.getElementById(id)?.textContent?.trim() ?? '')
      .filter(Boolean)
      .join(' ');
  }

  function extractInfo(el) {
    const tag = el.tagName.toLowerCase();
    const inputType = (el.getAttribute('type') || '').toLowerCase();
    const role = (el.getAttribute('role') || '').toLowerCase();

    const ariaLabel    = el.getAttribute('aria-label')?.trim() ?? '';
    const ariaLBText   = getAriaLabelledByText(el);
    const textContent  = el.textContent?.trim().replace(/\s+/g, ' ') ?? '';
    const placeholder  = el.getAttribute('placeholder')?.trim() ?? '';
    const title        = el.getAttribute('title')?.trim() ?? '';
    const alt          = el.getAttribute('alt')?.trim() ?? '';
    const name         = el.getAttribute('name')?.trim() ?? '';
    const id           = el.getAttribute('id')?.trim() ?? '';
    const href         = el.getAttribute('href')?.trim() ?? '';
    const dataLabel    = el.getAttribute('data-label')?.trim() ?? '';
    const value        = (tag === 'input' && inputType !== 'password') ? el.getAttribute('value')?.trim() ?? '' : '';

    // Determine the correct action to perform
    let actionType = 'click';
    if (tag === 'input' && !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'range'].includes(inputType)) {
      actionType = 'focus';
    } else if (tag === 'textarea' || tag === 'select' || el.getAttribute('contenteditable') === 'true') {
      actionType = 'focus';
    } else if (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(tag)) {
      actionType = 'scroll';
    }

    // Best human-readable label (first non-empty wins)
    const label = [ariaLabel, ariaLBText, textContent, placeholder, title, alt, dataLabel, value, name]
      .find(s => s.length > 0) ?? '';

    // Full search corpus — everything concatenated, lowercased.
    // href is intentionally excluded: long ad/tracking URLs contain random words
    // that create false-positive matches against voice queries.
    const searchText = [ariaLabel, ariaLBText, textContent, placeholder, title, alt, dataLabel, value, name, id]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();

    return { el, tag, inputType, role, actionType, label: label.slice(0, 120), href, searchText };
  }

  // ─── Fuzzy Matching Engine ────────────────────────────────────────────────

  // Normalize + expand first-person pronouns so "my channel" matches "your channel"
  function normalize(s) {
    return s.toLowerCase()
      .replace(/\bmy\b/g, 'your').replace(/\bme\b/g, 'you').replace(/\bi\b/g, 'you')
      .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function scoreMatch(query, searchText) {
    const q = normalize(query);
    const t = normalize(searchText);
    if (!q || !t) return 0;

    if (t === q) return 1.0;
    if (t.includes(q)) return 0.92;
    if (q.includes(t) && t.length > 2) return 0.85;

    // Require words >= 3 chars so single letters ("a", "i") don't cause
    // substring false-positives (e.g. "channel" contains "a").
    const qWords = q.split(' ').filter(w => w.length >= 3);
    const tWords = t.split(' ').filter(w => w.length >= 3);
    if (qWords.length === 0) return 0;

    // All query words present in target
    const allPresent = qWords.every(qw => tWords.some(tw => tw.includes(qw) || qw.includes(tw)));
    if (allPresent) return 0.80;

    // Weighted word overlap
    const matched = qWords.filter(qw => tWords.some(tw => tw.includes(qw) || qw.includes(tw)));
    const overlapRatio = matched.length / qWords.length;
    if (overlapRatio >= 0.6) return 0.42 + overlapRatio * 0.28;
    if (overlapRatio >= 0.4) return 0.35 + overlapRatio * 0.15;

    // At least one significant word matches (both sides must be meaningful length)
    const anySignificant = qWords.some(qw => qw.length >= 4 && tWords.some(tw => tw.length >= 4 && (tw.includes(qw) || qw.includes(tw))));
    if (anySignificant) return 0.36;

    return 0;
  }

  const MIN_SCORE = 0.35;

  function findBestMatch(target, elements) {
    let best = null;
    let bestScore = 0;
    for (const info of elements) {
      const score = scoreMatch(target, info.searchText);
      if (score > bestScore) { bestScore = score; best = info; }
    }
    return bestScore >= MIN_SCORE ? { match: best, score: bestScore } : null;
  }

  // ─── Command Parser ───────────────────────────────────────────────────────

  const INTENT_PREFIXES = [
    { re: /^(?:click|press|tap|hit|push|activate|select|choose)\s+(.+)/i,  intent: 'click'    },
    { re: /^(?:go to|navigate to|open|visit|show me|jump to|follow)\s+(.+)/i, intent: 'navigate' },
    { re: /^(?:type in|focus|click on|write in|fill|focus on)\s+(.+)/i,    intent: 'focus'    },
    { re: /^(?:scroll to|jump to section|go to section)\s+(.+)/i,          intent: 'scroll'   },
    { re: /^scroll\s+(up|down|top|bottom)$/i,                               intent: 'scroll-dir' },
    { re: /^go\s+(back|forward)$/i,                                         intent: 'history'  },
    { re: /^(?:page\s+)?(down|up|top|bottom)$/i,                            intent: 'scroll-dir' },
  ];

  // Strip trailing "on [site]" so "go to my channel on youtube" → target "my channel"
  function stripLocationQualifier(target) {
    return target
      .replace(/\s+on\s+(youtube|google|twitter|facebook|instagram|reddit|github|this\s+page|the\s+page|here|the\s+site)\s*$/i, '')
      .trim() || target;
  }

  function parseCommand(raw) {
    const text = raw.trim();
    for (const { re, intent } of INTENT_PREFIXES) {
      const m = text.match(re);
      if (m) {
        const target = stripLocationQualifier(m[1] ? m[1].trim() : m[0].trim());
        return { intent, target, raw: text };
      }
    }
    return { intent: 'auto', target: text, raw: text };
  }

  // ─── Action Executor ──────────────────────────────────────────────────────

  function executeMatch(info) {
    info.el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    flashElement(info.el);
    switch (info.actionType) {
      case 'focus':  info.el.focus(); break;
      case 'scroll': info.el.scrollIntoView({ behavior: 'smooth', block: 'start' }); break;
      default:       info.el.click(); break;
    }
  }

  function executeScrollDir(direction) {
    const d = direction.toLowerCase();
    if      (d === 'top')    window.scrollTo({ top: 0, behavior: 'smooth' });
    else if (d === 'bottom') window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    else if (d === 'down')   window.scrollBy({ top: window.innerHeight * 0.72, behavior: 'smooth' });
    else if (d === 'up')     window.scrollBy({ top: -window.innerHeight * 0.72, behavior: 'smooth' });
  }

  function actionVerb(actionType) {
    if (actionType === 'focus')  return 'Focused';
    if (actionType === 'scroll') return 'Scrolled to';
    return 'Clicked';
  }

  function flashElement(el) {
    const prevOutline = el.style.outline;
    const prevBg      = el.style.backgroundColor;
    const prevTrans   = el.style.transition;
    el.style.transition      = 'outline 0.12s, background-color 0.12s';
    el.style.outline         = '3px solid #4f46e5';
    el.style.backgroundColor = 'rgba(79,70,229,0.08)';
    setTimeout(() => {
      el.style.outline         = prevOutline;
      el.style.backgroundColor = prevBg;
      el.style.transition      = prevTrans;
    }, 1600);
  }

  function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

  // ─── Multi-step Navigation ────────────────────────────────────────────────

  const MAX_STEPS = 4;    // max gateway opens in fallback mode
  const STEP_WAIT = 750;  // ms to wait after clicking a gateway/menu
  const HIGH_CONF = 0.70; // above this score, skip AI and execute directly

  // Score how likely an element is to be a "gateway"
  function gatewayScore(info) {
    const el = info.el;
    if (['input', 'textarea', 'select'].includes(info.tag)) return 0;
    if (info.actionType === 'scroll') return 0;
    let score = 0;
    if (el.getAttribute('aria-expanded') === 'false') score += 5;
    if (el.getAttribute('aria-haspopup') && el.getAttribute('aria-haspopup') !== 'false') score += 4;
    if (info.tag === 'summary') score += 4;
    if (/\b(menu|account|profile|avatar|settings|more|option|expand|nav|guide)\b/i.test(info.searchText)) score += 2;
    return score;
  }

  // Build a compact, token-efficient element list to send to the AI.
  // Format per line: INDEX TYPE "LABEL" [FLAGS]
  // Flags: [>] = expandable dropdown/menu,  [i] = text input
  function buildCompactMap(elements) {
    const lines = [];
    for (let i = 0; i < Math.min(elements.length, 60); i++) {
      const info = elements[i];
      if (!info.label) continue;

      let type = 'btn';
      if (info.tag === 'a')         type = 'lnk';
      else if (info.tag === 'select')    type = 'sel';
      else if (info.tag === 'textarea')  type = 'txt';
      else if (/^h[1-6]$/.test(info.tag)) type = 'hdg';
      else if (info.tag === 'input' && info.actionType === 'focus') type = 'inp';

      const el = info.el;
      const isGateway = el.getAttribute('aria-expanded') === 'false'
        || (el.getAttribute('aria-haspopup') && el.getAttribute('aria-haspopup') !== 'false')
        || info.tag === 'summary';
      const flags = [isGateway ? '>' : '', info.actionType === 'focus' ? 'i' : ''].filter(Boolean).join('');
      lines.push(`${i} ${type} "${info.label}"${flags ? ` [${flags}]` : ''}`);
    }
    return lines.join('\n');
  }

  // Type text into an input in a way that works with React/Vue/Angular.
  // Sets the value via the native setter (bypasses framework tracking),
  // fires the events frameworks listen to, then submits with Enter.
  function typeIntoElement(el, text) {
    el.focus();
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (nativeSetter) nativeSetter.call(el, text);
    else el.value = text;
    el.dispatchEvent(new Event('input',  { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keydown',  { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
    el.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
    el.dispatchEvent(new KeyboardEvent('keyup',    { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
  }

  // ─── Deferred Command Queue ────────────────────────────────────────────────
  // Persists commands across page navigations so compound instructions like
  // "search mrbeast then subscribe" continue automatically on each new page.

  function storeDeferredQueue(commands) {
    return new Promise(r => chrome.storage.local.set({
      _vn_deferred:    commands,
      _vn_deferred_ts: Date.now(),
    }, r));
  }

  function checkAndRunDeferred() {
    chrome.storage.local.get(['_vn_deferred', '_vn_deferred_ts'], async ({ _vn_deferred, _vn_deferred_ts }) => {
      if (!Array.isArray(_vn_deferred) || _vn_deferred.length === 0) return;
      // Discard stale queue (older than 45 s) to avoid ghost actions
      if (Date.now() - (_vn_deferred_ts || 0) > 45_000) {
        chrome.storage.local.remove(['_vn_deferred', '_vn_deferred_ts']);
        return;
      }
      const [next, ...rest] = _vn_deferred;
      // Write remaining queue BEFORE executing (so navigation during execution picks up the rest)
      await new Promise(r => chrome.storage.local.set({ _vn_deferred: rest, _vn_deferred_ts: Date.now() }, r));
      await wait(1200); // let the page's dynamic content finish rendering
      showToast(`Continuing: "${next}"`, 'info');
      // Parse so "click mrbeast channel" → target "mrbeast channel" for cleaner fuzzy matching
      const parsed = parseCommand(next);
      await executeWithMultiStep(parsed.target, []);
    });
  }

  // Execute a step plan returned by the AI.
  // Step shapes: {"click":N} | {"click":N,"open":true} | {"find":"LABEL"} |
  //              {"type":N,"text":"T"} | {"defer":"COMMAND"}
  // extras: user-provided follow-up commands appended after any AI-generated deferred steps.
  async function executePlan(steps, elements, originalTarget, extras = []) {
    let elMap = elements;

    for (let i = 0; i < steps.length; i++) {
      const step   = steps[i];
      const isLast = i === steps.length - 1;
      let info;

      // ── defer: collect all remaining AI-deferred steps + user extras ─────────
      if ('defer' in step) {
        const aiDeferred  = steps.slice(i).filter(s => 'defer' in s).map(s => s.defer);
        const queue       = [...aiDeferred, ...extras]; // user extras chain after AI steps
        await storeDeferredQueue(queue);
        showToast('Will continue after navigation…', 'info');
        return { ok: true, label: originalTarget, score: 1.0, action: 'deferred' };
      }

      // ── find: re-scan DOM and fuzzy-match by label ─────────────────────────
      if ('find' in step) {
        elMap = buildElementMap();
        const hit = findBestMatch(step.find, elMap);
        if (!hit) {
          showToast(`Could not find "${step.find}"`, 'error');
          return { ok: false, label: null, score: 0 };
        }
        info = hit.match;

      // ── type or click: resolve element by index ────────────────────────────
      } else {
        const idx = 'type' in step ? step.type : step.click;
        info = elMap[idx];
        if (!info) {
          showToast(`Element ${idx} not found in page`, 'error');
          return { ok: false, label: null, score: 0 };
        }
      }

      // ── type: fill input and submit ────────────────────────────────────────
      if ('type' in step) {
        flashElement(info.el);
        typeIntoElement(info.el, step.text ?? '');
        showToast(`Searching "${step.text}"…`, 'info');
        await wait(STEP_WAIT);
        elMap = buildElementMap();
        continue;
      }

      // ── click: final action or intermediate gateway ────────────────────────
      if (isLast) {
        executeMatch(info);
        const label = info.label || info.tag;
        showToast(`${actionVerb(info.actionType)} "${label}"`, 'success');
        return { ok: true, label, score: 1.0, action: info.actionType };
      }

      flashElement(info.el);
      if (step.open) showToast(`Opening "${info.label || 'menu'}"…`, 'info');
      info.el.click();
      await wait(STEP_WAIT);
      elMap = buildElementMap();
    }

    showToast(`Could not complete: "${originalTarget}"`, 'error');
    return { ok: false, label: null, score: 0 };
  }

  // Fallback: open gateway elements one at a time until target appears.
  // Used when no API key is configured or AI returns no plan.
  async function executeGatewayScan(target, elements, extras = []) {
    const triedGateways = new WeakSet();
    let elMap = elements;

    for (let step = 0; step < MAX_STEPS; step++) {
      if (step > 0) elMap = buildElementMap(); // re-scan after each gateway click
      const result = findBestMatch(target, elMap);
      if (result) {
        // Store extras as deferred before acting, in case the click navigates away
        if (extras.length > 0) await storeDeferredQueue(extras);
        executeMatch(result.match);
        const label = result.match.label || result.match.tag;
        showToast(`${actionVerb(result.match.actionType)} "${label}"`, 'success');
        return { ok: true, label, score: Math.round(result.score * 100) / 100, action: result.match.actionType };
      }
      if (step >= MAX_STEPS - 1) break;

      const gw = elMap
        .map(info => ({ info, gs: gatewayScore(info) }))
        .filter(({ gs, info }) => gs > 0 && !triedGateways.has(info.el))
        .sort((a, b) => b.gs - a.gs)[0];
      if (!gw) break;

      triedGateways.add(gw.info.el);
      showToast(`Opening "${gw.info.label || 'menu'}"…`, 'info');
      flashElement(gw.info.el);
      gw.info.el.click();
      await wait(STEP_WAIT);
    }

    showToast(`No match: "${target}"`, 'error');
    return { ok: false, label: null, score: 0 };
  }

  // Main entry point for all DOM navigation.
  // extras = follow-up raw command strings to chain after this one completes.
  // 1. Direct high-confidence match  →  execute immediately, chain extras
  // 2. AI plan via background        →  execute plan, extras appended to defer queue
  // 3. Heuristic gateway scan        →  fallback when no API key
  async function executeWithMultiStep(target, extras = []) {
    const elements = buildElementMap();

    // Fast path: high-confidence direct match needs no AI
    const direct = findBestMatch(target, elements);
    if (direct && direct.score >= HIGH_CONF) {
      if (extras.length > 0) await storeDeferredQueue(extras);
      executeMatch(direct.match);
      const label = direct.match.label || direct.match.tag;
      showToast(`${actionVerb(direct.match.actionType)} "${label}"`, 'success');
      return { ok: true, label, score: Math.round(direct.score * 100) / 100, action: direct.match.actionType };
    }

    // Ask background to get an AI-generated step plan
    let plan = null;
    try {
      const resp = await chrome.runtime.sendMessage({
        type: 'VN_AI_PLAN',
        command: target,
        elementsText: buildCompactMap(elements),
        pageContext: { url: location.href, title: document.title.slice(0, 100) },
        followups: extras,
      });
      if (resp && !resp.noKey && !resp.error && Array.isArray(resp.steps) && resp.steps.length > 0) {
        plan = resp.steps;
      }
    } catch (_) { /* background unreachable */ }

    if (plan) return executePlan(plan, elements, target, extras);

    // No API key or AI returned nothing — fall back to heuristic gateway scan
    return executeGatewayScan(target, elements, extras);
  }

  // ─── Toast Notification ───────────────────────────────────────────────────

  function injectStyles() {
    if (document.getElementById('_vn_styles')) return;
    const s = document.createElement('style');
    s.id = '_vn_styles';
    s.textContent = `
      #_vn_toast {
        position: fixed !important;
        top: 18px !important;
        right: 18px !important;
        z-index: 2147483647 !important;
        padding: 11px 16px !important;
        border-radius: 11px !important;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
        font-size: 13px !important;
        font-weight: 500 !important;
        line-height: 1.45 !important;
        max-width: 300px !important;
        min-width: 140px !important;
        box-shadow: 0 6px 28px rgba(0,0,0,0.20) !important;
        display: flex !important;
        align-items: flex-start !important;
        gap: 9px !important;
        color: #fff !important;
        pointer-events: none !important;
        opacity: 1 !important;
        transform: translateX(0) !important;
        transition: opacity 0.3s ease, transform 0.3s ease !important;
      }
      #_vn_toast.vn-out {
        opacity: 0 !important;
        transform: translateX(110%) !important;
      }
      #_vn_toast .vn-ico { font-size: 14px !important; flex-shrink: 0 !important; margin-top: 1px !important; }
      #_vn_toast .vn-msg { word-break: break-word !important; }
    `;
    (document.head || document.documentElement).appendChild(s);
  }

  let _toastTimer = null;

  function showToast(message, variant = 'success') {
    injectStyles();
    let toast = document.getElementById('_vn_toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = '_vn_toast';
      toast.innerHTML = '<span class="vn-ico"></span><span class="vn-msg"></span>';
      document.documentElement.appendChild(toast);
    }

    const BG = { success: '#4f46e5', error: '#dc2626', info: '#0284c7' };
    const IC = { success: '✓', error: '✕', info: 'ℹ' };
    toast.style.background = BG[variant] || BG.info;
    toast.querySelector('.vn-ico').textContent = IC[variant] || IC.info;
    toast.querySelector('.vn-msg').textContent = message;
    toast.classList.remove('vn-out');

    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => toast.classList.add('vn-out'), 3200);
  }

  // ─── Message Listener ─────────────────────────────────────────────────────

  // Split "do X and Y" / "do X then Y" into [X, Y].
  // Handles speech-recognition capitalisation ("And", "Then").
  function splitCompound(text) {
    return text
      .replace(/\b(And|Then)\b/g, m => m.toLowerCase())   // normalise caps
      .split(/\s+(?:and|then|after\s+that|afterwards)\s+/i)
      .map(s => s.trim())
      .filter(Boolean);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
    if (msg.type !== 'VOICENAV_COMMAND') return;

    // Split compound commands: "go to X and subscribe" → ["go to X", "subscribe"]
    const parts   = splitCompound(msg.text || '');
    const primary = parts[0] ?? msg.text ?? '';
    const extras  = parts.slice(1); // follow-up commands for after navigation

    const cmd = parseCommand(primary);

    // Built-in: directional scroll (sync — no DOM search, no AI)
    if (cmd.intent === 'scroll-dir') {
      const dir = (cmd.target.match(/up|down|top|bottom/i) || ['down'])[0];
      executeScrollDir(dir);
      showToast(`Scrolled ${dir}`, 'success');
      respond({ ok: true, label: `scroll ${dir}`, action: 'scroll' });
      return;
    }

    // Built-in: browser history (sync)
    if (cmd.intent === 'history') {
      const dir = (cmd.target.match(/back|forward/i) || ['back'])[0];
      dir === 'back' ? history.back() : history.forward();
      showToast(`Going ${dir}`, 'success');
      respond({ ok: true, label: `go ${dir}`, action: 'history' });
      return;
    }

    // Multi-step DOM navigation — pass follow-ups so they chain correctly
    executeWithMultiStep(cmd.target, extras)
      .then(result => respond(result))
      .catch(() => {
        showToast('Unexpected error during navigation.', 'error');
        respond({ ok: false, label: null, score: 0 });
      });

    return true; // keep message channel open for async respond()
  });

  // ─── Deferred command pickup on every page load ───────────────────────────
  // When a multi-step command (e.g. "go to X and subscribe") triggers navigation,
  // the next page's content script runs this to continue the pipeline.
  setTimeout(checkAndRunDeferred, 1200);

})();
