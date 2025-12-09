// js/flowio.js

function downloadJSON(obj, filename = 'flow.json') {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  URL.revokeObjectURL(a.href);
  a.remove();
}

function _rowIndexInNode(nodeEl, rportEl) {
  const rows = [...nodeEl.querySelectorAll('.row .rport')];
  return rows.indexOf(rportEl);
}

const FLOW_FLAG_REG_KEY = 'flow_flags_registry_v1';
function _loadFlagRegistry(){
  try { return JSON.parse(localStorage.getItem(FLOW_FLAG_REG_KEY) || '{}') || {}; }
  catch(_) { return {}; }
}
function _saveFlagRegistry(reg){
  try { localStorage.setItem(FLOW_FLAG_REG_KEY, JSON.stringify(reg)); } catch(_){}
}

async function _pickFlag(existingFlag=''){
  const reg = _loadFlagRegistry();
  let regSet = new Set(Object.keys(reg || {}));

  // Pull flags from users localStorage to offer as choices
  let userFlags = [];
  try {
    const users = JSON.parse(localStorage.getItem('users_table_v1') || '[]') || [];
    if (Array.isArray(users)) {
      const set = new Set();
      users.forEach(u => (u.flags || []).forEach(f => set.add(f)));
      userFlags = [...set].filter(Boolean);
    }
  } catch(_) {}

  const userSet = new Set(userFlags);

  const computeCandidates = () => {
    return Array.from(new Set([existingFlag, ...regSet, ...userSet].filter(Boolean))).sort();
  };

  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:9999;display:flex;align-items:center;justify-content:center;';
    const card = document.createElement('div');
    card.style.cssText = 'width:min(420px,90vw);background:#fff;border:1px solid #e5e7eb;border-radius:12px;box-shadow:0 20px 50px rgba(0,0,0,.18);padding:16px;display:grid;gap:12px;font:14px/1.4 system-ui,-apple-system,Segoe UI,Roboto;';
    card.innerHTML = `
      <div style="font-weight:800;font-size:16px;">Pick a flag for this flow</div>
      <div style="font-size:13px;color:#475569;">This flag links the flow to STOP/START handling. Type a new one or click an existing flag below.</div>
      <input id="flagInput" placeholder="e.g., PROGRAM_A" style="padding:10px;border:1px solid #e5e7eb;border-radius:10px;font:inherit;" />
      <div class="flag-search" style="display:flex;gap:8px;align-items:center;">
        <input id="flagFilter" placeholder="Filter flags…" style="flex:1;padding:8px 10px;border:1px solid #e5e7eb;border-radius:10px;font:inherit;" />
        <span style="font-size:12px;color:#94a3b8;">${regSet.size} saved</span>
      </div>
      <div id="flagChoices" style="display:flex;flex-wrap:wrap;gap:8px;"></div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button id="flagCancel" class="btn" style="border:1px solid #e5e7eb;padding:8px 12px;border-radius:10px;background:#f3f4f6;">Cancel</button>
        <button id="flagOk" class="btn primary" style="padding:8px 12px;border-radius:10px;">Use flag</button>
      </div>
    `;
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    const input = card.querySelector('#flagInput');
    const choicesWrap = card.querySelector('#flagChoices');
    const filterInput = card.querySelector('#flagFilter');
    const savedBadge = card.querySelector('.flag-search span');
    const applyValue = (val) => {
      const v = (val || '').trim();
      if (!v) {
        alert('Flag is required.');
        return;
      }
      cleanup();
      resolve(v);
    };
    const cleanup = () => {
      overlay.remove();
    };
    card.querySelector('#flagCancel').onclick = () => { cleanup(); resolve(null); };
    card.querySelector('#flagOk').onclick = () => applyValue(input.value);
    overlay.addEventListener('click', (e)=>{ if (e.target === overlay){ cleanup(); resolve(null); }});
    if (input) {
      const initialCandidates = computeCandidates();
      input.value = existingFlag || initialCandidates[0] || '';
      input.focus();
    }

    function renderChoices(){
      const term = (filterInput?.value || '').trim().toLowerCase();
      choicesWrap.innerHTML = '';
      const list = computeCandidates().filter(c => !term || c.toLowerCase().includes(term));
      if (!list.length){
        const empty = document.createElement('div');
        empty.textContent = 'No flags match that filter.';
        empty.style.cssText = 'color:#94a3b8;font-size:12px;';
        choicesWrap.appendChild(empty);
        return;
      }
      list.forEach(c=>{
        const wrap = document.createElement('div');
        wrap.style.cssText = 'display:inline-flex;align-items:center;gap:6px;';

        const b = document.createElement('button');
        b.className = 'btn';
        b.style.cssText = 'border:1px solid #e5e7eb;padding:6px 10px;border-radius:999px;background:#eef2ff;font-weight:700;';
        b.textContent = c;
        b.onclick = () => { input.value = c; };
        wrap.appendChild(b);

        if (regSet.has(c)) {
          const del = document.createElement('button');
          del.textContent = '✕';
          del.title = 'Remove from saved flags';
          del.style.cssText = 'border:1px solid #e5e7eb;background:#fff;color:#ef4444;border-radius:8px;padding:4px 6px;font-weight:700;cursor:pointer;';
          del.onclick = (e)=>{
            e.stopPropagation();
            if (confirm(`Remove "${c}" from saved flags?`)) {
              regSet.delete(c);
              delete reg[c];
              _saveFlagRegistry(reg);
              if (savedBadge) savedBadge.textContent = `${regSet.size} saved`;
              renderChoices();
            }
          };
          wrap.appendChild(del);
        }

        choicesWrap.appendChild(wrap);
      });
    }

    if (filterInput) {
      filterInput.addEventListener('input', renderChoices);
    }
    renderChoices();
  });
}

async function exportFlow() {
  // Flags are not in use; set blank.
  const flag = '';
  const data = {
    meta: {
      version: 1,
      exportedAt: new Date().toISOString(),
      flag: flag
    },
    nodes: [],
    connections: []
  };

  document.querySelectorAll('.node').forEach(n => {
    const base = {
      id: n.id,
      x: +n.dataset.x || 0,
      y: +n.dataset.y || 0
    };

    if (n.classList.contains('case')) {
      const rows = [...n.querySelectorAll('.case-rows .row')].map(row => ({
        match: row.querySelector('.match')?.value ?? '',
        resp:  row.querySelector('.resp')?.value  ?? ''
      }));
    
      // schedule
      let schedule = { start:'', end:'', days:[], indefinitely:false };
      if (typeof n._getSchedule === 'function') {
        schedule = n._getSchedule() || schedule;
      }
      const isRoot = n.getAttribute('data-root') === 'true';

      const delayVal = parseFloat(n.querySelector('.delay-seconds')?.value || '');
      const delaySeconds = isRoot ? 0 : (Number.isFinite(delayVal) && delayVal >= 0 ? delayVal : null);
      const mediaUrl = (n.querySelector('.media-url')?.value || '').trim();
    
      // No longer include 'test' since the field is removed
      data.nodes.push({
        ...base,
        type: 'case',
        q: n.querySelector('.q')?.value ?? '',
        rows,
        schedule,
        isRoot,
        delaySeconds,
        mediaUrl
      });
    }
    else if (n.classList.contains('answer')) {
      const followRows = [...n.querySelectorAll('.follow-rows .row')].map(row => ({
        match: row.querySelector('.match')?.value ?? '',
        resp:  row.querySelector('.resp')?.value  ?? ''
      }));

      const delayVal = parseFloat(n.querySelector('.delay-seconds')?.value || '');
      const delaySeconds = Number.isFinite(delayVal) && delayVal >= 0 ? delayVal : null;
      const mediaUrl = (n.querySelector('.media-url')?.value || '').trim();

      data.nodes.push({
        ...base,
        type: 'answer',
        text: n.querySelector('textarea.resp')?.value ?? '',
        followQ: n.querySelector('.follow-q')?.value ?? '',
        followRows,
        delaySeconds,
        mediaUrl
      });
    }
  });
  

  // connections
  connections.forEach(c => {
    if (!c?.from || !c?.to) return;
    const fromNode = c.from.closest('.node');
    const toNode   = c.to.closest('.node');
    const out = { node: fromNode?.id || null, port: null, index: null };
    if (c.from.classList.contains('oport')) {
      out.port = 'out';
    } else if (c.from.classList.contains('rport')) {
      out.port  = 'row';
      out.index = _rowIndexInNode(fromNode, c.from);
    }
    const inp = { node: toNode?.id || null, port: 'in' };
    data.connections.push({ from: out, to: inp, owner: c.owner?.id || null });
  });

  // 🔴 Expose latest graph globally for index.html / SMS integration
  window.__LATEST_GRAPH__ = {
    nodes: data.nodes,
    connections: data.connections,
    meta: { ...(window.__LATEST_GRAPH__?.meta || {}), flag, fileName: (window.__LATEST_GRAPH__?.meta || {}).fileName || '' }
  };

  const suggested = `flow-${flag || 'untitled'}-${new Date().toISOString().slice(0,10)}.json`;
  const fileName = prompt('Name this flow file:', suggested) || suggested;
  if (window.__LATEST_GRAPH__) window.__LATEST_GRAPH__.meta.fileName = fileName;
  downloadJSON(data, fileName);
}

/** Load flow.json from file input and rebuild nodes + connections */
function importFlow(file) {
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const data = JSON.parse(e.target.result);
      data.meta = data.meta || {};
      data.meta.fileName = file.name;
      restoreFlow(data);
      if (typeof pushHistory === 'function') pushHistory();

      // Also push this flow to the backend so /sms uses the same graph.
      try {
        fetch("http://127.0.0.1:5002/api/set-flow", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data)
        }).catch(() => {});
      } catch (_) {
        // Ignore network errors; editor import should still succeed.
      }
    } catch (err) {
      alert('Invalid JSON file.');
      console.error(err);
    }
  };
  reader.readAsText(file);
}

/** Handle the actual reconstruction */
function restoreFlow(data) {
  if (typeof pushHistory === 'function') pushHistory();
  // Offset nodes away from (0,0) to allow panning up/left with padding
  try {
    const nodes = data.nodes || [];
    if (nodes.length) {
      const viewW = (window.canvas?.clientWidth) || window.innerWidth || 1200;
      const viewH = (window.canvas?.clientHeight) || window.innerHeight || 800;
      const PAD_X = Math.max(800, viewW * 0.9); // generous headroom so you can pan left
      const PAD_Y = Math.max(600, viewH * 0.9); // generous headroom so you can pan up

      const minX = Math.min(...nodes.map(n => n.x || 0));
      const minY = Math.min(...nodes.map(n => n.y || 0));
      const dx = minX < PAD_X ? (PAD_X - minX) : 0;
      const dy = minY < PAD_Y ? (PAD_Y - minY) : 0;

      if (dx || dy) {
        nodes.forEach(n => {
          if (typeof n.x === 'number') n.x += dx;
          if (typeof n.y === 'number') n.y += dy;
        });
      }
    }
  } catch(_) {}

  // 1. Clear existing stage
  document.querySelectorAll('.node').forEach(n => n.remove());
  connections.forEach(c => c.path?.remove());
  connections.length = 0;

  // 2. Rebuild nodes
  const nodeMap = new Map();
  (data.nodes || []).forEach(n => {
    let nodeEl;
  
    if (n.type === 'case') {
      nodeEl = buildCaseNode({ x: n.x, y: n.y, skipDefault: true });
      nodeEl.id = n.id;
      nodeEl.querySelector('.q').value = n.q || '';
      if (n.isRoot) {
        nodeEl.setAttribute('data-root','true');
      }
  
      // 🔹 Handle legacy flows gracefully — only set test if the input exists
      const testInput = nodeEl.querySelector('.test');
      if (testInput && typeof n.test === 'string') {
        testInput.value = n.test;
      }
  
      // 🔹 Schedule
      if (n.schedule && typeof nodeEl._setSchedule === 'function') {
        nodeEl._setSchedule(n.schedule);
      }

      // 🔹 Delay & Media (root is forced to 0 via enforceCaseDelayState)
      const delayInput = nodeEl.querySelector('.delay-seconds');
      if (delayInput) {
        const v = typeof n.delaySeconds === 'number' ? n.delaySeconds : null;
        delayInput.value = v !== null ? v : '';
      }
      const mediaInput = nodeEl.querySelector('.media-url');
      if (mediaInput && typeof n.mediaUrl === 'string') mediaInput.value = n.mediaUrl;
      if (typeof window.enforceCaseDelayState === 'function') window.enforceCaseDelayState(nodeEl);

  
      // 🔹 Rows (rebuild without auto-spawning Answers)
      const rows = n.rows || [];
      const rowsWrap = nodeEl.querySelector('.case-rows');
      if (rowsWrap) rowsWrap.innerHTML = '';
      rows.forEach(r => {
        if (typeof nodeEl._appendRowBare === 'function') {
          nodeEl._appendRowBare(r.match || '', r.resp || '');
        } else {
          const row = document.createElement('div');
          row.className = 'row';
          row.innerHTML = `
            <div>
              <label>When input equals</label>
              <input class="match" type="text" />
            </div>
            <div class="rport" title="Row output"></div>
          `;
          rowsWrap.appendChild(row);
          row.querySelector('.match').value = r.match || '';
        }
      });
  
    } else if (n.type === 'answer') {
      const answer = buildAnswerNode({
        x: n.x,
        y: n.y
      });
      nodeEl = answer.el;
      nodeEl.id = n.id;
      nodeEl.querySelector('.resp').value = n.text || '';
      nodeEl.querySelector('.follow-q').value = n.followQ || '';
      if (typeof n.delaySeconds === 'number' && nodeEl.querySelector('.delay-seconds')) {
        nodeEl.querySelector('.delay-seconds').value = n.delaySeconds;
      }
      if (typeof n.mediaUrl === 'string' && nodeEl.querySelector('.media-url')) {
        nodeEl.querySelector('.media-url').value = n.mediaUrl;
      }
  
      const followWrap = nodeEl.querySelector('.follow-rows');
      followWrap.innerHTML = '';
      (n.followRows || []).forEach(r => {
        const row = document.createElement('div');
        row.className = 'row';
        row.innerHTML = `
          <div><label>When user clicks</label><input class="match" type="text" value="${r.match || ''}" /></div>
          <div><label>Response</label><input class="resp" type="text" value="${r.resp || ''}" /></div>
          <div class="rport" title="Row output"></div>`;
        followWrap.appendChild(row);
      });
    }
  
    if (nodeEl) nodeMap.set(n.id, nodeEl);
  });
  
  // 3. Rebuild connections (now that rows & Answer nodes exist)
  (data.connections || []).forEach(c => {
    if (!c || !c.from || !c.to) return;

    const fromNode = nodeMap.get(c.from.node);
    const toNode   = nodeMap.get(c.to.node);
    const owner    = c.owner ? nodeMap.get(c.owner) : null;
    if (!fromNode || !toNode) return;

    // Be a bit more forgiving about port naming / legacy JSON
    const port = c.from.port || c.from.type || c.from.kind;

    let fromEl = null;

    // 1) Node-level output ports (ANSWER → something)
    if (port === 'out' || port === 'oport' || port === 'outport') {
      fromEl =
        fromNode.querySelector('.oport') ||
        fromNode.querySelector('.outport') ||
        null;
    }

    // 2) Row-level ports (CASE row or ANSWER follow row)
    if (!fromEl && (port === 'row' || port === 'rport' || typeof c.from.index === 'number')) {
      let rowPorts = [];

      if (fromNode.classList.contains('case')) {
        // Case node: only use ports under .case-rows
        rowPorts = [...fromNode.querySelectorAll('.case-rows .row .rport')];
      } else if (fromNode.classList.contains('answer')) {
        // Answer node: only use ports under .follow-rows
        rowPorts = [...fromNode.querySelectorAll('.follow-rows .row .rport')];
      } else {
        // Fallback for any other node type
        rowPorts = [...fromNode.querySelectorAll('.row .rport')];
      }

      const idx  = typeof c.from.index === 'number' ? c.from.index : 0;
      fromEl = rowPorts[idx] || null;
    }

    const toEl = toNode.querySelector('.inport');
    if (fromEl && toEl) {
      connect(fromEl, toEl, owner || null);
    }
  });

  updateConnections();
  if (typeof refreshPreviewCases === 'function') refreshPreviewCases();
  if (typeof fitAllNodes === 'function') {
    setTimeout(()=>fitAllNodes(240), 30);
  }


  // 🔴 Update latest graph snapshot from imported data
  window.__LATEST_GRAPH__ = {
    nodes: data.nodes || [],
    connections: data.connections || []
  };

  alert('Flow imported successfully!');
}

/** Create hidden file input to trigger import */
document.getElementById('importBtn').addEventListener('click', () => {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) importFlow(file);
  });
  input.click();
});

// Hook up toolbar button
document.getElementById('exportBtn').addEventListener('click', exportFlow);
const undoBtn = document.getElementById('undoBtn');
if (undoBtn) undoBtn.addEventListener('click', ()=>{ if (typeof undoLast === 'function') undoLast(); });
