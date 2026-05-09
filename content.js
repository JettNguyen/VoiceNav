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

    // Full search corpus — everything concatenated, lowercased
    const searchText = [ariaLabel, ariaLBText, textContent, placeholder, title, alt, dataLabel, value, name, id, href]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();

    return { el, tag, inputType, role, actionType, label: label.slice(0, 120), href, searchText };
  }

  // ─── Fuzzy Matching Engine ────────────────────────────────────────────────

  function normalize(s) {
    return s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function scoreMatch(query, searchText) {
    const q = normalize(query);
    const t = normalize(searchText);
    if (!q || !t) return 0;

    if (t === q) return 1.0;
    if (t.includes(q)) return 0.92;
    if (q.includes(t) && t.length > 2) return 0.85;

    const qWords = q.split(' ').filter(w => w.length > 1);
    const tWords = t.split(' ').filter(w => w.length > 0);
    if (qWords.length === 0) return 0;

    // All query words present in target
    const allPresent = qWords.every(qw => tWords.some(tw => tw.includes(qw) || qw.includes(tw)));
    if (allPresent) return 0.80;

    // Weighted word overlap
    const matched = qWords.filter(qw => tWords.some(tw => tw.includes(qw) || qw.includes(tw)));
    const overlapRatio = matched.length / qWords.length;
    if (overlapRatio >= 0.6) return 0.42 + overlapRatio * 0.28;
    if (overlapRatio >= 0.4) return 0.35 + overlapRatio * 0.15;

    // At least one significant word matches
    const anySignificant = qWords.some(qw => qw.length >= 4 && tWords.some(tw => tw.includes(qw) || qw.includes(tw)));
    if (anySignificant) return 0.28;

    return 0;
  }

  const MIN_SCORE = 0.27;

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

  function parseCommand(raw) {
    const text = raw.trim();
    for (const { re, intent } of INTENT_PREFIXES) {
      const m = text.match(re);
      if (m) {
        const target = m[1] ? m[1].trim() : m[0].trim();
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

  chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
    if (msg.type !== 'VOICENAV_COMMAND') return;

    const cmd = parseCommand(msg.text || '');

    // Built-in: directional scroll
    if (cmd.intent === 'scroll-dir') {
      const dir = (cmd.target.match(/up|down|top|bottom/i) || ['down'])[0];
      executeScrollDir(dir);
      showToast(`Scrolled ${dir}`, 'success');
      respond({ ok: true, label: `scroll ${dir}`, action: 'scroll' });
      return;
    }

    // Built-in: browser history
    if (cmd.intent === 'history') {
      const dir = (cmd.target.match(/back|forward/i) || ['back'])[0];
      dir === 'back' ? history.back() : history.forward();
      showToast(`Going ${dir}`, 'success');
      respond({ ok: true, label: `go ${dir}`, action: 'history' });
      return;
    }

    // DOM element matching
    const elements = buildElementMap();
    const result = findBestMatch(cmd.target, elements);

    if (!result) {
      showToast(`No match: "${cmd.target}"`, 'error');
      respond({ ok: false, label: null, score: 0 });
      return;
    }

    executeMatch(result.match);
    const label = result.match.label || result.match.tag;
    showToast(`${actionVerb(result.match.actionType)} "${label}"`, 'success');
    respond({ ok: true, label, score: Math.round(result.score * 100) / 100, action: result.match.actionType });
  });

})();
