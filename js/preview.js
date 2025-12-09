/* ======= preview.js ======= */

window.currentNode = null;
window.PREVIEW_BUILD = 'preview-2025-11-14T00:00:00Z';

/* ---------- Inspector DOM ---------- */
const inspWrap   = document.getElementById('inspectorWrap');
const inspPanel  = document.getElementById('inspector');
const inspPrompt = document.getElementById('inspPrompt');
const inspRepliesWrap = document.getElementById('inspReplies');
const inspAddReply    = document.getElementById('inspAddReply');
const inspMulti       = document.getElementById('inspMulti');
const inspTest        = document.getElementById('inspTest');
const inspSave        = document.getElementById('inspSave');
const inspMakeRoot    = document.getElementById('inspMakeRoot');
const inspDuplicate   = document.getElementById('inspDuplicate');
const inspDelete      = document.getElementById('inspDelete');

// card that wraps the "Message" textarea
const inspPromptCard = inspPrompt ? inspPrompt.closest('.insp-card') : null;

function clearInspectorUI(){
  if (inspPrompt) inspPrompt.value = '';
  if (inspTest)   inspTest.value   = '';
  inspRepliesWrap.innerHTML = '';
  if (inspMulti) inspMulti.checked = false;
}

/* Quick reply row in inspector */
function addInspectorReplyRow(value=''){
  const row = document.createElement('div');
  row.className = 'insp-row';
  row.style.marginTop = '6px';
  row.innerHTML = `
    <input class="insp-input reply-input" placeholder="Quick reply…" />
    <button class="btn mini" data-act="remove-reply" title="Remove">✕</button>
  `;
  const input = row.querySelector('.reply-input');
  input.value = value || '';
  row.querySelector('[data-act="remove-reply"]').onclick = () => row.remove();
  inspRepliesWrap.appendChild(row);
}

function collectInspectorReplies(){
  return [...inspRepliesWrap.querySelectorAll('.reply-input')]
    .map(i => i.value.trim())
    .filter(Boolean);
}

/* ---------- Inspector <-> Node sync ---------- */

function loadCaseIntoInspector(node){
  // For CASE nodes: hide the "Message" textarea.
  if (inspPromptCard) inspPromptCard.style.display = 'none';
  if (inspPrompt) inspPrompt.value = '';
  if (inspTest) inspTest.value = '';

  // Build quick replies from the case rows
  inspRepliesWrap.innerHTML = '';
  const rows = [...node.querySelectorAll('.case-rows .row')];
  if (rows.length) {
    rows.forEach(r => {
      const match = r.querySelector('.match')?.value || '';
      const label = match;
      addInspectorReplyRow(label);
    });
  } else {
    addInspectorReplyRow('');
  }
}

function loadAnswerIntoInspector(node){
  // For ANSWER nodes: show the "Message" textarea and bind it to the response text.
  if (inspPromptCard) inspPromptCard.style.display = '';

  const ta = node.querySelector('textarea.resp');
  if (inspPrompt) inspPrompt.value = ta ? ta.value : '';

  const fq = node.querySelector('.follow-q');
  if (inspTest) inspTest.value = fq ? fq.value : '';

  inspRepliesWrap.innerHTML = '';
  const rows = node._getFollowRows
    ? node._getFollowRows()
    : [...node.querySelectorAll('.follow-rows .row')];

  if (rows.length){
    rows.forEach(r=>{
      const match = r.querySelector('.match')?.value || '';
      const resp  = r.querySelector('.resp')?.value || '';
      const label = match || resp;
      addInspectorReplyRow(label);
    });
  } else {
    addInspectorReplyRow('');
  }
}

/* ---------- Save back into node ---------- */

function saveInspectorBackToNode() {
  const node = window.currentNode;
  if (!node) return;

  const replies = collectInspectorReplies();

  if (node.classList.contains('case')) {
    if (typeof node._setReplies === 'function') node._setReplies(replies);
    return;
  }

  if (node.classList.contains('answer')) {
    const ta = node.querySelector('textarea.resp');
    if (ta && inspPrompt) ta.value = inspPrompt.value;

    const fq = node.querySelector('.follow-q');
    if (fq && inspTest) fq.value = inspTest.value;

    if (typeof node._setFollowReplies === 'function') {
      node._setFollowReplies(replies);
    }
  }
}


/* ---------- Preview chat ---------- */

const previewToggle  = document.getElementById('previewToggle');
const previewPanel   = document.getElementById('previewPanel');
const previewReset   = document.getElementById('previewReset');
const previewClose   = document.getElementById('previewClose');

const previewButtons = document.getElementById('previewButtons');
const previewMsgs    = document.getElementById('previewMsgs');

const previewDateInput    = document.getElementById('previewDate');
const previewDateTodayBtn = document.getElementById('previewDateToday');

let previewStartCaseId = null;
let previewDateOverride = null;
let chatbotLoaded = false;

const CHATBOT_EXTRA_DELAY_SECONDS = 0.75;

// Mirror backend SMS split marker (case-insensitive).
// Any [[New Message]] marker will be treated as a hard split.
function previewSplitSmsSegments(text){
  if (!text) return [];
  return String(text)
    .split(/\[\[\s*new message\s*\]\]/ig)
    .map(t => t.trim())
    .filter(Boolean);
}

function previewWordCount(text){
  if (!text) return 0;
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function previewDelaySeconds(prevWords){
  const WPM = 150;
  const seconds = prevWords > 0 ? (prevWords / WPM) * 60 : 0;
  // Clamp so preview delays are noticeable but not huge
  // Min: 0.5s, Max: 8s at 150 WPM
  return Math.max(0.5, Math.min(seconds, 8));
}

// Expose for console debugging if needed
window.previewDelaySeconds = previewDelaySeconds;
window.previewWordCount = previewWordCount;

let typingBubble = null;

function showTyping(){
  if (!previewMsgs) return;
  if (typingBubble && typingBubble.parentNode) return;
  const div = document.createElement('div');
  div.className = 'bubble bot typing';
  div.innerHTML = '<span class="dot"></span><span class="dot"></span><span class="dot"></span>';
  typingBubble = div;
  previewMsgs.appendChild(div);
  previewMsgs.scrollTop = previewMsgs.scrollHeight;
}

function hideTyping(){
  if (typingBubble && typingBubble.parentNode) {
    typingBubble.parentNode.removeChild(typingBubble);
  }
  typingBubble = null;
}

function appendChatbot(){
  if (chatbotLoaded) return;
  chatbotLoaded = true;

  const wrap = document.createElement('div');
  wrap.className = 'bubble bot chatbot-bubble';

  const iframe = document.createElement('iframe');
  iframe.src = 'https://wholistics.chat/?bot=mdp';
  iframe.title = 'Wholistics Chatbot';
  iframe.className = 'chatbot-frame';
  iframe.loading = 'lazy';

  wrap.appendChild(iframe);
  previewMsgs.appendChild(wrap);
  previewMsgs.scrollTop = previewMsgs.scrollHeight;
}

function renderBubble(text, who = 'bot', mediaUrl = '') {
  const div = document.createElement('div');
  div.className = 'bubble ' + (who === 'user' ? 'user' : 'bot');

  // Match either full or short YouTube URLs
  const ytRegex = /(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w\-]+)/i;
  const match = text.match(ytRegex);

  if (match) {
    const videoId = match[1];
    const iframe = document.createElement('iframe');
    iframe.style.width = '100%';
    iframe.style.maxWidth = '100%';
    iframe.style.aspectRatio = '16 / 9';
    iframe.style.borderRadius = '8px';
    iframe.style.display = 'block';
    iframe.style.marginTop = '6px';
    iframe.style.height = 'auto';

    iframe.src = `https://www.youtube.com/embed/${videoId}`;
    iframe.title = 'YouTube video player';
    iframe.style.border = '0';
    iframe.allow =
      'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    iframe.allowFullscreen = true;

    const beforeText = text.replace(ytRegex, '').trim();
    if (beforeText) {
      const caption = document.createElement('div');
      caption.textContent = beforeText;
      caption.style.marginBottom = '6px';
      div.appendChild(caption);
    }

    div.appendChild(iframe);
  } else {
    div.textContent = text;
  }

  // Optional media attachment
  const m = (mediaUrl || '').trim();
  if (m) {
    const lower = m.toLowerCase();
    const isImg = /\.(png|jpe?g|gif|webp|avif|svg)$/.test(lower);
    const isYt  = ytRegex.test(m);
    if (isImg) {
      const img = document.createElement('img');
      img.src = m;
      img.alt = 'Attachment';
      img.style.maxWidth = '100%';
      img.style.borderRadius = '8px';
      img.style.marginTop = '6px';
      div.appendChild(img);
    } else if (isYt) {
      // If media is a YouTube link, reuse the video embed handling
      const id = m.match(ytRegex)?.[1];
      if (id) {
        const iframe = document.createElement('iframe');
        iframe.style.width = '100%';
        iframe.style.aspectRatio = '16 / 9';
        iframe.style.borderRadius = '8px';
        iframe.style.display = 'block';
        iframe.style.marginTop = '6px';
        iframe.style.border = '0';
        iframe.src = `https://www.youtube.com/embed/${id}`;
        iframe.title = 'Media';
        iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
        iframe.referrerPolicy = 'strict-origin-when-cross-origin';
        iframe.allowFullscreen = true;
        div.appendChild(iframe);
      }
    } else {
      const link = document.createElement('a');
      link.href = m;
      link.textContent = m;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.style.display = 'block';
      link.style.marginTop = '6px';
      div.appendChild(link);
    }
  }

  previewMsgs.appendChild(div);
  previewMsgs.scrollTop = previewMsgs.scrollHeight;
}

function appendBubble(text, who = 'bot', mediaUrl = '') {
  renderBubble(text, who, mediaUrl);
}

function resetPreviewConversation(){
  previewButtons.innerHTML = '';
  previewMsgs.innerHTML = '';
  chatbotLoaded = false;
  hideTyping();
}

/* ---------- Preview helpers ---------- */

function getCaseSchedule(node){
  if (!node) return { start:'', end:'', days:[], indefinitely:false };
  if (typeof node._getSchedule === 'function') {
    const s = node._getSchedule() || {};
    return {
      start: s.start || '',
      end: s.end || '',
      days: Array.isArray(s.days) ? s.days.slice() : [],
      indefinitely: !!s.indefinitely
    };
  }
  const start = node.querySelector('.sched-start')?.value || '';
  const end   = node.querySelector('.sched-end')?.value   || '';
  const days  = [...node.querySelectorAll('.sched-day:checked')].map(i => i.value);
  // Indefinite flag is no longer editable in the UI; always false here.
  const indefinitely = false;
  return { start, end, days, indefinitely };
}

function caseHasSchedule(node){
  const s = getCaseSchedule(node);
  const hasRange = !!(s.start || s.end);
  const hasDays  = Array.isArray(s.days) && s.days.length > 0;
  const hasIndef = !!s.indefinitely;
  return hasRange || hasDays || hasIndef;
}

function getPreviewDate(){
  if (previewDateOverride instanceof Date && !Number.isNaN(previewDateOverride.getTime())) {
    return previewDateOverride;
  }
  return new Date();
}

function isCaseActiveForDate(node, dateObj){
  const sched = getCaseSchedule(node);
  const hasRange = !!(sched.start || sched.end);
  const hasDays  = Array.isArray(sched.days) && sched.days.length > 0;
  const hasIndef = !!sched.indefinitely;

  // If this Case has no schedule configured at all,
  // it is only considered when *no* Cases in the flow have schedules.
  // That selection logic lives in refreshPreviewCases().
  if (!hasRange && !hasDays && !hasIndef) return true;

  const yyyy = dateObj.getFullYear();
  const mm = String(dateObj.getMonth() + 1).padStart(2,'0');
  const dd = String(dateObj.getDate()).padStart(2,'0');
  const todayStr = `${yyyy}-${mm}-${dd}`;

  const dayCodes = ['sun','mon','tue','wed','thu','fri','sat'];
  const dow = dayCodes[dateObj.getDay()];

  // Date range
  if (sched.start) {
    if (todayStr < sched.start) return false;
  }
  if (sched.end && !sched.indefinitely) {
    if (todayStr > sched.end) return false;
  }

  // Days of week filter (if any)
  if (hasDays) {
    const set = new Set(sched.days);
    if (!set.has(dow)) return false;
  }

  return true;
}

window.refreshPreviewCases = function refreshPreviewCases(){
  const cases = [...document.querySelectorAll('.node.case')];

  if (!cases.length) {
    previewStartCaseId = null;
    return;
  }

  const today = getPreviewDate();
  const scheduled = cases.filter(caseHasSchedule);

  let active;
  if (scheduled.length) {
    // At least one Case has a schedule → only consider scheduled Cases for matching.
    active = scheduled.filter(node => isCaseActiveForDate(node, today));
  } else {
    // No schedules anywhere → behave like the old logic (first/root Case wins).
    active = cases.slice();
  }

  if (active.length) {
    const rooted = active.find(n => n.getAttribute('data-root') === 'true');
    const startNode = rooted || active[0];
    previewStartCaseId = startNode.id;
  } else {
    previewStartCaseId = null;
  }
};

function rerunPreviewIfOpen(){
  if (!previewPanel || !previewPanel.classList.contains('open')) return;
  if (previewStartCaseId){
    const node = document.getElementById(previewStartCaseId);
    if (node) {
      showCaseInPreview(node, { preserveHistory: false });
    } else {
      showScheduleError();
    }
  } else {
    showScheduleError();
  }
}

function showScheduleError(){
  resetPreviewConversation();
  appendBubble('Error: date not in range', 'bot');
}

function showCaseInPreview(node, { preserveHistory = false } = {}){
  if (!node) return;
  previewStartCaseId = node.id;

  if (preserveHistory) {
    previewButtons.innerHTML = '';
    hideTyping();
  } else {
    resetPreviewConversation();
  }

  const q = node.querySelector('.q')?.value || '(no question)';
  const mediaUrl = (node.querySelector('.media-url')?.value || '').trim();
  const delayVal = parseFloat(node.querySelector('.delay-seconds')?.value || '');
  const isRoot = node.getAttribute('data-root') === 'true';
  const customDelay = isRoot ? 0 : (Number.isFinite(delayVal) && delayVal >= 0 ? delayVal : 0);

  const renderOptions = () => {
    const rows = [...node.querySelectorAll('.case-rows .row')];
    previewButtons.innerHTML = '';

    rows.forEach(row => {
      const match = row.querySelector('input')?.value || '';
      if (!match) return;

      const btn = document.createElement('button');
      btn.className = 'pbtn';
      btn.textContent = match;

      btn.addEventListener('click', () => {
        // user selected this option
        previewButtons.innerHTML = '';
        if (match) appendBubble(match, 'user');

        // follow the connection from this row's rport
        const rport = row.querySelector('.rport');
        const conn = (window.connections || []).find(c => c.from === rport);
        if (!conn) return;

        const targetNode = conn.to?.closest('.node');
        if (!targetNode) return;

        if (targetNode.classList.contains('answer')) {
          showAnswerInPreview(targetNode);
        } else if (targetNode.classList.contains('case')) {
          showCaseInPreview(targetNode, { preserveHistory: true });
        }
      });

      previewButtons.appendChild(btn);
    });
  };

  if (customDelay > 0) {
    showTyping();
    setTimeout(() => {
      hideTyping();
      appendBubble(q, 'bot', mediaUrl);
      renderOptions();
    }, customDelay * 1000);
  } else {
    appendBubble(q, 'bot', mediaUrl);
    renderOptions();
  }
}

function showAnswerInPreview(ansNode){
  if (!ansNode) return;

  const rawTxt = ansNode.querySelector('textarea.resp')?.value || '';
  const rawFollowQ = ansNode.querySelector('.follow-q')?.value || '';
  const mediaUrl = (ansNode.querySelector('.media-url')?.value || '').trim();
  const delayVal = parseFloat(ansNode.querySelector('.delay-seconds')?.value || '');
  const customDelay = Number.isFinite(delayVal) && delayVal >= 0 ? delayVal : null;
  const txt = rawTxt.trim();
  const followQ = rawFollowQ.trim();

  const txtSegments = previewSplitSmsSegments(rawTxt);
  const followSegments = previewSplitSmsSegments(rawFollowQ);

  const answerParts = txt
    ? (txtSegments.length ? txtSegments : [txt])
    : [];
  const followParts = followQ
    ? (followSegments.length ? followSegments : [followQ])
    : [];
  const rows = ansNode._getFollowRows
    ? ansNode._getFollowRows()
    : [...ansNode.querySelectorAll('.follow-rows .row')];

  // Previous bot message text from the preview stream
  const botBubbles = [...previewMsgs.querySelectorAll('.bubble.bot')];
  const lastBot = botBubbles.length ? botBubbles[botBubbles.length - 1] : null;
  const prevText = lastBot ? (lastBot.textContent || '') : '';
  previewButtons.innerHTML = '';

  let totalDelaySeconds = 0;

  const allParts = [...answerParts, ...followParts];
  if (allParts.length) {
    showTyping();

    let lastTextForDelay = prevText;
    let delayFromNow = 0;

    allParts.forEach((seg, idx) => {
      const prevWords = previewWordCount(lastTextForDelay);
      const gap = customDelay !== null ? customDelay : previewDelaySeconds(prevWords);
      delayFromNow += gap;
      totalDelaySeconds = Math.max(totalDelaySeconds, delayFromNow);

      const isLast = idx === allParts.length - 1;
      const attachMedia = idx === 0 ? mediaUrl : '';

      setTimeout(() => {
        hideTyping();
        appendBubble(seg, 'bot', attachMedia);
        if (!isLast) {
          showTyping();
        }
      }, delayFromNow * 1000);

      lastTextForDelay = seg;
    });
  } else if (mediaUrl) {
    // If no text but media exists, still show it
    appendBubble('', 'bot', mediaUrl);
  }

  if (rows.length){
    rows.forEach(row=>{
      const label = row.querySelector('.match')?.value || row.querySelector('.resp')?.value || 'Option';
      const btn = document.createElement('button');
      btn.className = 'pbtn';
      btn.textContent = label;
      btn.addEventListener('click', ()=>{
        previewButtons.innerHTML = '';
        if (label) appendBubble(label, 'user');

        const rport = row.querySelector('.rport');
        const conn = (window.connections || []).find(c => c.from === rport);
        if (!conn) return;

        const targetNode = conn.to?.closest('.node');
        if (!targetNode) return;

        if (targetNode.classList.contains('answer')) {
          showAnswerInPreview(targetNode);
        } else if (targetNode.classList.contains('case')) {
          showCaseInPreview(targetNode, { preserveHistory: true });
        }
      });
      previewButtons.appendChild(btn);
    });
  } else {
    // No follow-up options → hand off to chatbot after delays (if any) plus a small buffer
    const seconds = (totalDelaySeconds || 0) + CHATBOT_EXTRA_DELAY_SECONDS;
    setTimeout(() => appendChatbot(), seconds * 1000);
  }
}

/* ---------- Public inspector API ---------- */

window.openInspector = function(node){
  if (!node) return;

  window.currentNode = node;

  clearInspectorUI();

  if (node.classList.contains('case')) {
    loadCaseIntoInspector(node);
  } else if (node.classList.contains('answer')) {
    loadAnswerIntoInspector(node);
  }

  inspPanel.classList.add('open');
  inspWrap.setAttribute('aria-hidden', 'false');
};

window.closeInspector = function(){
  window.currentNode = null;
  inspPanel.classList.remove('open');
  inspWrap.setAttribute('aria-hidden', 'true');
};

/* ---------- Inspector actions ---------- */

inspAddReply.addEventListener('click', () => addInspectorReplyRow(''));

inspSave.addEventListener('click', () => {
  saveInspectorBackToNode();
});

inspDelete.addEventListener('click', () => {
  if (!window.currentNode) return;
  const n = window.currentNode;
  window.currentNode = null;
  deleteNode(n);
});

inspDuplicate.addEventListener('click', () => {
  const node = window.currentNode;
  if (!node) return;

  const x = (parseFloat(node.dataset.x || '0') || 0) + 80;
  const y = (parseFloat(node.dataset.y || '0') || 0) + 40;

  let clone;
  if (node.classList.contains('case')) {
    clone = buildCaseNode({ x, y });
    const srcQ     = node.querySelector('.q')?.value || '';
    const srcRep   = node._getReplies ? node._getReplies() : [];
    const srcSched = node._getSchedule ? node._getSchedule() : null;

    const cq = clone.querySelector('.q');
    if (cq) cq.value = srcQ;
    if (typeof clone._setReplies === 'function') clone._setReplies(srcRep);
    if (srcSched && typeof clone._setSchedule === 'function') clone._setSchedule(srcSched);
  } else if (node.classList.contains('answer')) {
    const orig = buildAnswerNode({ x, y });
    clone = orig.el;
    clone.querySelector('.resp').value = node.querySelector('.resp')?.value || '';
    clone.querySelector('.follow-q').value = node.querySelector('.follow-q')?.value || '';

    const srcRows = node._getFollowRows
      ? node._getFollowRows()
      : [...node.querySelectorAll('.follow-rows .row')];

    const followWrap = clone.querySelector('.follow-rows');
    followWrap.innerHTML = '';
    srcRows.forEach(r=>{
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = `
        <div><label>When user clicks</label><input class="match" type="text" value="${r.querySelector('.match')?.value || ''}" /></div>
        <div><label>Response</label><input class="resp" type="text" value="${r.querySelector('.resp')?.value || ''}" /></div>
        <div class="rport" title="Row output"></div>
      `;
      followWrap.appendChild(row);
    });
  }

  if (clone){
    selectNode(clone);
    if (typeof refreshPreviewCases === 'function') refreshPreviewCases();
  }
});

inspMakeRoot.addEventListener('click', () => {
  if (!window.currentNode) return;
  document.querySelectorAll('.node.case').forEach(n => n.removeAttribute('data-root'));
  window.currentNode.setAttribute('data-root','true');
  if (typeof window.enforceCaseDelayState === 'function') window.enforceCaseDelayState(window.currentNode);
});

/* ---------- Preview controls ---------- */

if (previewToggle){
  previewToggle.addEventListener('click', () => {
    const open = previewPanel.classList.toggle('open');
    if (open) {
      refreshPreviewCases();
      rerunPreviewIfOpen();
    }
  });
}

if (previewClose){
  previewClose.addEventListener('click', () => {
    previewPanel.classList.remove('open');
  });
}

if (previewReset){
  previewReset.addEventListener('click', () => {
    // Recompute starting node (root/first active) and restart preview
    previewStartCaseId = null;
    if (typeof refreshPreviewCases === 'function') refreshPreviewCases();
    rerunPreviewIfOpen();
  });
}

// Date controls for preview schedule testing
if (previewDateInput){
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  if (!previewDateInput.value){
    previewDateInput.value = `${yyyy}-${mm}-${dd}`;
  }

  const applyDateFromInput = () => {
    const val = (previewDateInput.value || '').trim();
    if (!val){
      previewDateOverride = null;
    } else {
      const parts = val.split('-').map(Number);
      if (parts.length === 3 && parts.every(n => !Number.isNaN(n))) {
        const [y, m, d] = parts;
        previewDateOverride = new Date(y, m - 1, d);
      } else {
        previewDateOverride = null;
      }
    }
    if (typeof refreshPreviewCases === 'function') {
      refreshPreviewCases();
      rerunPreviewIfOpen();
    }
  };

  previewDateInput.addEventListener('change', applyDateFromInput);

  if (previewDateTodayBtn){
    previewDateTodayBtn.addEventListener('click', () => {
      previewDateOverride = null;
      previewDateInput.value = `${yyyy}-${mm}-${dd}`;
      if (typeof refreshPreviewCases === 'function') {
        refreshPreviewCases();
        rerunPreviewIfOpen();
      }
    });
  }
}

/* Initial call */
if (typeof refreshPreviewCases === 'function') {
  refreshPreviewCases();
} else {
  window.addEventListener('load', () => {
    if (typeof refreshPreviewCases === 'function') refreshPreviewCases();
  });
}
