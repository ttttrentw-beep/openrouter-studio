// Frontend client for OpenRouter Studio (Netlify).
// Notice: ZERO API keys and ZERO direct calls to openrouter.ai.
// All AI calls go securely through our Netlify Function at /api/chat.
// Conversations are automatically saved to localStorage.

const STORAGE_KEYS = {
  conversations: 'openrouter_studio_conversations_v1',
  activeId: 'openrouter_studio_active_id_v1',
  effort: 'openrouter_studio_effort_v1',
};

const SYSTEM_PROMPTS = {
  code: [
    'You are an expert full-stack software engineer and UI builder.',
    'When asked to build a web page, app, or component, prefer producing a complete, self-contained single-file HTML document inside a ```html fenced code block (with inline <style> and <script>) so the user can preview it live immediately.',
    'Write clean, accessible, production-quality code and briefly explain how it works.',
  ].join(' '),
  analyze: [
    'You are a senior web engineer, UX auditor, and SEO/accessibility specialist.',
    'When given extracted data from a live website, provide a crisp, structured analysis covering:',
    '1. Overview & detected tech stack',
    '2. Strengths',
    '3. Key issues (UX, accessibility, SEO, performance)',
    '4. Concrete, prioritized code improvements (with fenced code snippets where helpful).',
  ].join(' '),
};

const state = {
  mode: 'code',
  effort: 'medium',
  conversations: [],
  activeId: null,
  busy: false,
  latestHtml: '',
};

const els = {
  bodyLayout: document.getElementById('bodyLayout'),
  toggleSidebarBtn: document.getElementById('toggleSidebarBtn'),
  historySidebar: document.getElementById('historySidebar'),
  conversationList: document.getElementById('conversationList'),
  clearAllChatsBtn: document.getElementById('clearAllChatsBtn'),
  workspace: document.getElementById('workspace'),
  messages: document.getElementById('messages'),
  emptyState: document.getElementById('emptyState'),
  chatForm: document.getElementById('chatForm'),
  promptInput: document.getElementById('promptInput'),
  sendBtn: document.getElementById('sendBtn'),
  statusText: document.getElementById('statusText'),
  clearChatBtn: document.getElementById('clearChatBtn'),
  effortSelect: document.getElementById('effortSelect'),
  modeButtons: document.querySelectorAll('.mode-btn'),
  analyzeBar: document.getElementById('analyzeBar'),
  analyzeForm: document.getElementById('analyzeForm'),
  siteUrlInput: document.getElementById('siteUrlInput'),
  siteFocusInput: document.getElementById('siteFocusInput'),
  analyzeSubmitBtn: document.getElementById('analyzeSubmitBtn'),
  previewPane: document.getElementById('previewPane'),
  previewFrame: document.getElementById('previewFrame'),
  togglePreviewBtn: document.getElementById('togglePreviewBtn'),
  closePreviewBtn: document.getElementById('closePreviewBtn'),
  downloadHtmlBtn: document.getElementById('downloadHtmlBtn'),
};

function generateId() {
  if (crypto?.randomUUID) return crypto.randomUUID();
  return `chat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function effortLabel(effort) {
  return effort === 'xhigh' ? 'XHigh' : effort.charAt(0).toUpperCase() + effort.slice(1);
}

function formatTime(ts) {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function loadStorage() {
  try {
    const savedEffort = localStorage.getItem(STORAGE_KEYS.effort);
    if (savedEffort && els.effortSelect.querySelector(`option[value="${savedEffort}"]`)) {
      state.effort = savedEffort;
      els.effortSelect.value = savedEffort;
    }

    const raw = localStorage.getItem(STORAGE_KEYS.conversations);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      state.conversations = parsed;
    }

    const savedActiveId = localStorage.getItem(STORAGE_KEYS.activeId);
    if (savedActiveId && state.conversations.some((c) => c.id === savedActiveId)) {
      state.activeId = savedActiveId;
    }
  } catch {
    state.conversations = [];
  }
}

function persistStorage() {
  try {
    localStorage.setItem(STORAGE_KEYS.conversations, JSON.stringify(state.conversations.slice(0, 50)));
    if (state.activeId) {
      localStorage.setItem(STORAGE_KEYS.activeId, state.activeId);
    } else {
      localStorage.removeItem(STORAGE_KEYS.activeId);
    }
    localStorage.setItem(STORAGE_KEYS.effort, state.effort);
  } catch {
    // Ignore storage quota errors
  }
}

function getActiveConversation() {
  return state.conversations.find((c) => c.id === state.activeId) || null;
}

function ensureActiveConversation(titleHint) {
  let conv = getActiveConversation();
  if (!conv) {
    conv = {
      id: generateId(),
      title: (titleHint || 'New chat').replace(/\s+/g, ' ').trim().slice(0, 48),
      mode: state.mode,
      updatedAt: Date.now(),
      apiMessages: [],
      uiMessages: [],
    };
    state.conversations.unshift(conv);
    state.activeId = conv.id;
  } else {
    conv.updatedAt = Date.now();
    // Move active conversation to top
    state.conversations = [conv, ...state.conversations.filter((c) => c.id !== conv.id)];
  }
  persistStorage();
  renderConversationList();
  return conv;
}

function renderConversationList() {
  els.conversationList.replaceChildren();

  if (state.conversations.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'conv-empty';
    empty.textContent = 'No saved chats yet.';
    els.conversationList.appendChild(empty);
    return;
  }

  for (const conv of state.conversations) {
    const row = document.createElement('div');
    row.className = `conv-item${conv.id === state.activeId ? ' is-active' : ''}`;

    const selectBtn = document.createElement('button');
    selectBtn.type = 'button';
    selectBtn.className = 'conv-select';
    selectBtn.addEventListener('click', () => loadConversation(conv.id));

    const titleEl = document.createElement('span');
    titleEl.className = 'conv-title';
    titleEl.textContent = conv.title || 'Untitled chat';
    selectBtn.appendChild(titleEl);

    const metaEl = document.createElement('span');
    metaEl.className = 'conv-meta';
    const msgCount = conv.uiMessages?.length || 0;
    metaEl.textContent = `${msgCount} msg${msgCount === 1 ? '' : 's'} · ${formatTime(conv.updatedAt)}`;
    selectBtn.appendChild(metaEl);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'conv-delete';
    delBtn.title = 'Delete chat';
    delBtn.setAttribute('aria-label', `Delete ${conv.title || 'chat'}`);
    delBtn.textContent = '×';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteConversation(conv.id);
    });

    row.appendChild(selectBtn);
    row.appendChild(delBtn);
    els.conversationList.appendChild(row);
  }
}

function loadConversation(id) {
  if (state.busy) return;
  const conv = state.conversations.find((c) => c.id === id);
  if (!conv) return;

  state.activeId = conv.id;
  state.latestHtml = '';
  els.togglePreviewBtn.hidden = true;
  closePreview();

  if (conv.mode === 'code' || conv.mode === 'analyze') {
    setMode(conv.mode, false);
  }

  els.messages.replaceChildren();
  if (!conv.uiMessages || conv.uiMessages.length === 0) {
    els.messages.appendChild(els.emptyState);
    els.emptyState.hidden = false;
  } else {
    els.emptyState.hidden = true;
    for (const item of conv.uiMessages) {
      appendMessageToDom(item.role, item.content, item.options || {});
    }
  }

  persistStorage();
  renderConversationList();
  setBusy(false);
}

function startNewChat() {
  if (state.busy) return;
  state.activeId = null;
  state.latestHtml = '';
  els.togglePreviewBtn.hidden = true;
  closePreview();
  els.messages.replaceChildren(els.emptyState);
  els.emptyState.hidden = false;
  persistStorage();
  renderConversationList();
  setBusy(false);
  els.promptInput.focus();
}

function deleteConversation(id) {
  if (state.busy) return;
  state.conversations = state.conversations.filter((c) => c.id !== id);
  if (state.activeId === id) {
    state.activeId = null;
    startNewChat();
    return;
  }
  persistStorage();
  renderConversationList();
}

function setBusy(isBusy, label) {
  state.busy = isBusy;
  els.sendBtn.disabled = isBusy;
  els.analyzeSubmitBtn.disabled = isBusy;
  els.effortSelect.disabled = isBusy;
  els.statusText.textContent = label || `Ready · Effort: ${effortLabel(state.effort)}`;
}

function setMode(mode, shouldFocus = true) {
  state.mode = mode;
  els.modeButtons.forEach((btn) => {
    const active = btn.dataset.mode === mode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  els.analyzeBar.hidden = mode !== 'analyze';
  if (mode === 'analyze' && shouldFocus) {
    els.siteUrlInput.focus();
  }
}

function openPreview(htmlCode) {
  state.latestHtml = htmlCode;
  els.previewFrame.srcdoc = htmlCode;
  els.previewPane.hidden = false;
  els.workspace.classList.add('has-preview');
  els.togglePreviewBtn.hidden = false;
}

function closePreview() {
  els.previewPane.hidden = true;
  els.workspace.classList.remove('has-preview');
}

// Safely render text + fenced code blocks using pure DOM nodes (no innerHTML XSS risk)
function renderFormattedContent(container, text) {
  const fenceRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match;

  while ((match = fenceRegex.exec(text)) !== null) {
    const before = text.slice(lastIndex, match.index);
    appendProse(container, before);

    const lang = (match[1] || 'code').toLowerCase();
    const code = match[2].replace(/\n$/, '');
    appendCodeBlock(container, lang, code);

    lastIndex = fenceRegex.lastIndex;
  }

  const remaining = text.slice(lastIndex);
  appendProse(container, remaining);
}

function appendProse(container, rawText) {
  const paragraphs = rawText.split(/\n{2,}/);
  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    const p = document.createElement('p');
    const parts = trimmed.split(/(`[^`]+`)/g);
    for (const part of parts) {
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        const codeEl = document.createElement('code');
        codeEl.textContent = part.slice(1, -1);
        p.appendChild(codeEl);
      } else {
        p.appendChild(document.createTextNode(part));
      }
    }
    container.appendChild(p);
  }
}

function appendCodeBlock(container, lang, code) {
  const wrapper = document.createElement('div');
  wrapper.className = 'code-block';

  const header = document.createElement('div');
  header.className = 'code-header';

  const langLabel = document.createElement('span');
  langLabel.textContent = lang;
  header.appendChild(langLabel);

  const actions = document.createElement('div');
  actions.className = 'code-actions';

  const isHtml = lang === 'html' || lang === 'htm' || /<!doctype html>|<html[\s>]/i.test(code);
  if (isHtml) {
    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'code-action-btn';
    previewBtn.textContent = 'Live Preview';
    previewBtn.addEventListener('click', () => openPreview(code));
    actions.appendChild(previewBtn);
  }

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'code-action-btn';
  copyBtn.textContent = 'Copy';
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code);
      copyBtn.textContent = 'Copied!';
      setTimeout(() => {
        copyBtn.textContent = 'Copy';
      }, 1500);
    } catch {
      copyBtn.textContent = 'Copy failed';
    }
  });
  actions.appendChild(copyBtn);

  header.appendChild(actions);
  wrapper.appendChild(header);

  const pre = document.createElement('pre');
  const codeEl = document.createElement('code');
  codeEl.textContent = code;
  pre.appendChild(codeEl);
  wrapper.appendChild(pre);

  container.appendChild(wrapper);

  if (isHtml) {
    state.latestHtml = code;
    els.togglePreviewBtn.hidden = false;
  }
}

function appendMessageToDom(role, content, options = {}) {
  if (els.emptyState) {
    els.emptyState.hidden = true;
  }

  const article = document.createElement('article');
  article.className = `msg ${role}`;

  const roleEl = document.createElement('div');
  roleEl.className = 'msg-role';
  if (role === 'assistant') {
    roleEl.textContent = options.effort ? `AI · Effort: ${effortLabel(options.effort)}` : 'AI';
  } else {
    roleEl.textContent = role === 'user' ? 'You' : 'Error';
  }
  article.appendChild(roleEl);

  if (options.siteMeta) {
    const extraMeta = options.siteMeta;
    const metaCard = document.createElement('div');
    metaCard.className = 'site-meta-card';
    const items = [
      ['Title', extraMeta.title],
      ['Tech', extraMeta.techHints.length ? extraMeta.techHints.join(', ') : 'Custom / undetected'],
      ['Images', `${extraMeta.stats.images} (${extraMeta.stats.imagesMissingAlt} missing alt)`],
      ['Scripts', String(extraMeta.stats.scripts)],
      ['Links', String(extraMeta.stats.links)],
    ];
    for (const [k, v] of items) {
      const span = document.createElement('span');
      const strong = document.createElement('strong');
      strong.textContent = `${k}: `;
      span.appendChild(strong);
      span.appendChild(document.createTextNode(v));
      metaCard.appendChild(span);
    }
    article.appendChild(metaCard);
  }

  if (options.reasoning) {
    const details = document.createElement('details');
    details.className = 'reasoning-details';
    const summary = document.createElement('summary');
    summary.textContent = 'View reasoning';
    details.appendChild(summary);

    const reasoningBody = document.createElement('div');
    reasoningBody.className = 'reasoning-body';
    reasoningBody.textContent = options.reasoning;
    details.appendChild(reasoningBody);
    article.appendChild(details);
  }

  const body = document.createElement('div');
  body.className = 'msg-body';
  renderFormattedContent(body, content);
  article.appendChild(body);

  els.messages.appendChild(article);
  els.messages.scrollTop = els.messages.scrollHeight;
}

async function callChatProxy(conversationMessages) {
  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      effort: state.effort,
      messages: [
        { role: 'system', content: SYSTEM_PROMPTS[state.mode] || SYSTEM_PROMPTS.code },
        ...conversationMessages,
      ],
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed with status ${response.status}`);
  }

  const msg = data?.choices?.[0]?.message;
  const reply = msg?.content;
  if (!reply) {
    throw new Error('The AI returned an empty response.');
  }

  return {
    content: reply,
    reasoning: typeof msg?.reasoning === 'string' && msg.reasoning.trim() ? msg.reasoning.trim() : '',
    effort: data.applied_effort || state.effort,
  };
}

async function sendUserPrompt(promptText) {
  if (state.busy || !promptText.trim()) return;

  const clean = promptText.trim();
  const conv = ensureActiveConversation(clean);

  appendMessageToDom('user', clean);
  conv.uiMessages.push({ role: 'user', content: clean, options: {} });
  conv.apiMessages.push({ role: 'user', content: clean });
  conv.updatedAt = Date.now();
  persistStorage();
  renderConversationList();

  setBusy(true, `Thinking (${effortLabel(state.effort)} effort)…`);
  try {
    const result = await callChatProxy(conv.apiMessages);
    const assistantOpts = { reasoning: result.reasoning, effort: result.effort };
    conv.apiMessages.push({ role: 'assistant', content: result.content });
    conv.uiMessages.push({ role: 'assistant', content: result.content, options: assistantOpts });
    conv.updatedAt = Date.now();
    persistStorage();
    renderConversationList();

    appendMessageToDom('assistant', result.content, assistantOpts);

    const htmlMatch = result.content.match(/```html\n([\s\S]*?)```/i);
    if (htmlMatch && /<!doctype html>|<html[\s>]/i.test(htmlMatch[1])) {
      openPreview(htmlMatch[1].trim());
    }
    setBusy(false);
  } catch (err) {
    appendMessageToDom('error', err.message || 'Something went wrong.');
    setBusy(false, 'Error');
  }
}

async function handleAnalyzeSite(e) {
  e.preventDefault();
  if (state.busy) return;

  const url = els.siteUrlInput.value.trim();
  const focus = els.siteFocusInput.value.trim();
  if (!url) return;

  setBusy(true, `Fetching ${url}…`);
  try {
    const res = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Failed to fetch site (HTTP ${res.status})`);
    }

    const summary = data.summary;
    const displayLabel = focus
      ? `Analyze ${summary.url} (focus: ${focus})`
      : `Analyze ${summary.url}`;

    const conv = ensureActiveConversation(`Audit: ${summary.title || summary.url}`);
    const userOpts = { siteMeta: summary };

    appendMessageToDom('user', displayLabel, userOpts);
    conv.uiMessages.push({ role: 'user', content: displayLabel, options: userOpts });

    const analysisPrompt = [
      `Analyze the following live website data for ${summary.url}:`,
      focus ? `User focus: ${focus}` : '',
      '```json',
      JSON.stringify(summary, null, 2),
      '```',
      'Give a thorough, actionable audit (UX, accessibility, SEO, tech stack, and concrete code improvements).',
    ]
      .filter(Boolean)
      .join('\n');

    conv.apiMessages.push({ role: 'user', content: analysisPrompt });
    conv.updatedAt = Date.now();
    persistStorage();
    renderConversationList();

    setBusy(true, `Analyzing site (${effortLabel(state.effort)} effort)…`);

    const result = await callChatProxy(conv.apiMessages);
    const assistantOpts = { reasoning: result.reasoning, effort: result.effort };
    conv.apiMessages.push({ role: 'assistant', content: result.content });
    conv.uiMessages.push({ role: 'assistant', content: result.content, options: assistantOpts });
    conv.updatedAt = Date.now();
    persistStorage();
    renderConversationList();

    appendMessageToDom('assistant', result.content, assistantOpts);
    setBusy(false);
  } catch (err) {
    appendMessageToDom('error', err.message || 'Could not analyze that website.');
    setBusy(false, 'Error');
  }
}

// Event listeners
els.toggleSidebarBtn.addEventListener('click', () => {
  const hidden = els.bodyLayout.classList.toggle('sidebar-hidden');
  els.toggleSidebarBtn.setAttribute('aria-expanded', String(!hidden));
});

els.clearAllChatsBtn.addEventListener('click', () => {
  if (state.busy || state.conversations.length === 0) return;
  if (!window.confirm('Delete all saved conversations?')) return;
  state.conversations = [];
  state.activeId = null;
  startNewChat();
});

els.effortSelect.addEventListener('change', () => {
  state.effort = els.effortSelect.value;
  persistStorage();
  if (!state.busy) {
    setBusy(false);
  }
});

els.modeButtons.forEach((btn) => {
  btn.addEventListener('click', () => setMode(btn.dataset.mode));
});

els.chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = els.promptInput.value;
  els.promptInput.value = '';
  sendUserPrompt(text);
});

els.promptInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    els.chatForm.requestSubmit();
  }
});

els.analyzeForm.addEventListener('submit', handleAnalyzeSite);
els.clearChatBtn.addEventListener('click', startNewChat);

els.togglePreviewBtn.addEventListener('click', () => {
  if (!state.latestHtml) return;
  if (els.previewPane.hidden) {
    openPreview(state.latestHtml);
  } else {
    closePreview();
  }
});

els.closePreviewBtn.addEventListener('click', closePreview);

els.downloadHtmlBtn.addEventListener('click', () => {
  if (!state.latestHtml) return;
  const blob = new Blob([state.latestHtml], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'generated-app.html';
  a.click();
  URL.revokeObjectURL(url);
});

document.querySelectorAll('.starter-card').forEach((card) => {
  card.addEventListener('click', () => {
    if (card.dataset.action === 'analyze-demo') {
      setMode('analyze');
      els.siteUrlInput.value = 'https://example.com';
      els.siteUrlInput.focus();
      return;
    }
    if (card.dataset.prompt) {
      setMode('code');
      sendUserPrompt(card.dataset.prompt);
    }
  });
});

// Initialize saved conversations on load
loadStorage();
renderConversationList();
if (state.activeId) {
  loadConversation(state.activeId);
} else {
  setBusy(false);
}
