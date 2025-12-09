/* ======= core.js ======= */
window.canvas = document.getElementById('canvas');
window.stage  = document.getElementById('stageWrap');
window.wires  = document.getElementById('wires');
window.CORE_BUILD = 'core-2025-11-14T00:00:00Z';

const pivot = document.getElementById('zoomPivot');
let _pivotTO = null;
function showZoomPivot(sx, sy){
  pivot.style.left = sx + 'px';
  pivot.style.top  = sy + 'px';
  pivot.style.opacity = 1;
  clearTimeout(_pivotTO);
  _pivotTO = setTimeout(()=>{ pivot.style.opacity = 0; }, 700);
}
function logZoomDebug(label, data){
  console.group(`[Zoom] ${label}`); console.table(data); console.groupEnd();
}

/* === Linking (Answer -> Answer/Case) === */
let linking = null; // { fromEl, owner, tempPath }
function startLink(fromEl, ownerNode){
  if (linking?.tempPath) linking.tempPath.remove();
  const temp = makeWire();
  temp.setAttribute('stroke-dasharray', '6 6');
  temp.setAttribute('opacity', '0.6');
  linking = { fromEl, owner: ownerNode, tempPath: temp };
}
function cancelLink(){ if (linking?.tempPath) linking.tempPath.remove(); linking = null; }
window.startLink = startLink; window.cancelLink = cancelLink;

/* === Zoom / Pan === */
function updateStageSize(){
  const baseW = window.innerWidth;
  const baseH = window.innerHeight;
  // Make the workspace larger than the viewport so drag‑to‑pan has room in both axes.
  const scaleBuffer = Math.max(3.5, 1.5 / ZOOM);
  stage.style.width  = baseW * scaleBuffer + "px";
  stage.style.height = baseH * scaleBuffer + "px";
}
function clientToStageCoords(clientX, clientY){
  const r = stage.getBoundingClientRect();
  return { x:(clientX - r.left)/ZOOM, y:(clientY - r.top)/ZOOM };
}
function applyZoom(centerClientX=null, centerClientY=null){
  let cx=null, cy=null;
  if (centerClientX!==null){ const s=clientToStageCoords(centerClientX, centerClientY); cx=s.x; cy=s.y; }
  stage.style.transform = `scale(${ZOOM})`;
  updateStageSize();
  if (cx!==null){
    const dx = cx*ZOOM - (centerClientX - canvas.getBoundingClientRect().left + canvas.scrollLeft);
    const dy = cy*ZOOM - (centerClientY - canvas.getBoundingClientRect().top  + canvas.scrollTop);
    canvas.scrollLeft = dx; canvas.scrollTop = dy;
    showZoomPivot(cx, cy);
    logZoomDebug('applyZoom', { centerClientX, centerClientY, anchor_stage_x:cx, anchor_stage_y:cy, zoom_current: ZOOM });
  }
}
window.flowApplyZoom = applyZoom;
function zoomAt(clientX, clientY, factor){
  const canvasRect = canvas.getBoundingClientRect();
  const stageRect  = stage.getBoundingClientRect();
  if (clientX==null) clientX = canvasRect.left + canvas.clientWidth/2;
  if (clientY==null) clientY = canvasRect.top  + canvas.clientHeight/2;

  // Anchor zoom to the cursor relative to the canvas, not the transformed stage.
  const sx = (clientX - canvasRect.left + canvas.scrollLeft) / ZOOM;
  const sy = (clientY - canvasRect.top  + canvas.scrollTop)  / ZOOM;

  showZoomPivot(sx, sy);
  logZoomDebug('before', { clientX, clientY, anchor_stage_x:sx, anchor_stage_y:sy, zoom_prev:ZOOM, scrollLeft_prev:canvas.scrollLeft, scrollTop_prev:canvas.scrollTop });

  const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, ZOOM * factor));
  if (newZoom === ZOOM) return;
  ZOOM = newZoom;

  stage.style.transformOrigin = "0 0";
  stage.style.transform = `scale(${ZOOM})`;
  updateStageSize();

  const newScrollLeft = sx * ZOOM - (clientX - canvasRect.left);
  const newScrollTop  = sy * ZOOM - (clientY - canvasRect.top);

  const maxScrollLeft = Math.max(0, stage.clientWidth * ZOOM - canvas.clientWidth);
  const maxScrollTop  = Math.max(0, stage.clientHeight* ZOOM - canvas.clientHeight);

  canvas.scrollLeft = Math.min(Math.max(newScrollLeft, 0), maxScrollLeft);
  canvas.scrollTop  = Math.min(Math.max(newScrollTop,  0), maxScrollTop);

  logZoomDebug('after', { clientX, clientY, anchor_stage_x:sx, anchor_stage_y:sy, zoom_new:ZOOM, scrollLeft_new:canvas.scrollLeft, scrollTop_new:canvas.scrollTop });
}

document.getElementById('zoomIn').addEventListener('click', ()=> zoomAt(null,null,1+ZOOM_STEP));
document.getElementById('zoomOut').addEventListener('click',()=> zoomAt(null,null,1-ZOOM_STEP));
document.getElementById('zoomReset').addEventListener('click',()=>{
  const target = 1/ZOOM; zoomAt(null,null,target);
});
const fitBtn = document.getElementById('zoomFit');
if (fitBtn) {
  fitBtn.addEventListener('click', () => {
    if (typeof window.fitAllNodes === 'function') window.fitAllNodes();
  });
}
const spreadBtn = document.getElementById('zoomSpread');
if (spreadBtn) {
  spreadBtn.addEventListener('click', () => {
    if (typeof window.spreadNodes === 'function') window.spreadNodes();
  });
}

document.addEventListener('wheel', (e)=>{
  // Allow normal scrolling inside preview panel and inspector
  if (e.target.closest && e.target.closest('#previewPanel, #inspector')) {
    return;
  }
  if (e.target.tagName === 'TEXTAREA' && e.target.scrollHeight > e.target.clientHeight) {
    return;
  }

  e.preventDefault();
  e.stopPropagation();
  const ZOOM_SPEED = 0.0055;
  const factor = 1 - e.deltaY * ZOOM_SPEED; // scroll down => zoom out
  zoomAt(e.clientX, e.clientY, factor);
}, { passive:false });

// Keep wires aligned if canvas is scrolled by any means (e.g. trackpad, scrollbar)
canvas.addEventListener('scroll', ()=>{
  if (typeof updateConnections === 'function') updateConnections();
});

// Center the canvas view so there is room to drag in all directions.
window.centerCanvas = function centerCanvas(){
  const sw = stage.clientWidth * ZOOM;
  const sh = stage.clientHeight * ZOOM;
  const cw = canvas.clientWidth;
  const ch = canvas.clientHeight;
  if (sw > cw) canvas.scrollLeft = (sw - cw) / 2;
  if (sh > ch) canvas.scrollTop  = (sh - ch) / 2;
  if (typeof updateConnections === 'function') updateConnections();
};

/* === Pan or finalize linking === */
let panning=false, panStartX=0, panStartY=0, startScrollLeft=0, startScrollTop=0;
stage.addEventListener('pointerdown', (e)=>{
  const isBg = (e.target === stage || e.target === document.getElementById('grid') || e.target === wires);
  if (!isBg) return;

  clearSelection();

  panning = true;
  stage.setPointerCapture(e.pointerId);
  panStartX = e.clientX; 
  panStartY = e.clientY; 
  startScrollLeft = canvas.scrollLeft; 
  startScrollTop  = canvas.scrollTop;
  document.body.style.cursor = 'grabbing';
});

stage.addEventListener('pointermove', (e)=>{
  if (linking){
    const a = stagePointFor(linking.fromEl);
    const spt = clientToStageCoords(e.clientX, e.clientY);
    linking.tempPath.setAttribute('d', pathBetween(a, spt));
    return;
  }
  if (!panning) return;
  const dx=e.clientX-panStartX, dy=e.clientY-panStartY;
  canvas.scrollLeft = startScrollLeft - dx; canvas.scrollTop = startScrollTop - dy;
  if (typeof updateConnections === 'function') updateConnections();
});
stage.addEventListener('pointerup', (e)=>{
  if (linking){
    const target=e.target;
    if (target && target.classList && target.classList.contains('inport')){
      connect(linking.fromEl, target, linking.owner);
      updateConnections();
    }
    cancelLink();
    return;
  }
  if (panning){
    panning=false;
    stage.releasePointerCapture(e.pointerId);
    document.body.style.cursor='';
    if (typeof updateConnections === 'function') updateConnections();
  }
});
window.addEventListener('keydown', (e)=>{ if (e.key==='Escape') cancelLink(); });

/* === Wires / Connections === */
window.connections = [];
function makeWire(){
  const p = document.createElementNS('http://www.w3.org/2000/svg','path');
  p.setAttribute('fill','none');
  p.setAttribute('stroke','#111827');
  p.setAttribute('stroke-width','2.2');
  p.setAttribute('stroke-linecap','round');
  p.setAttribute('opacity','0.8');
  p.setAttribute('vector-effect','non-scaling-stroke');
  wires.appendChild(p);
  return p;
}
window.makeWire = makeWire;

// Helper: pick a sensible default out-port for linking
function getDefaultOutPort(node){
  if (!node) return null;
  if (node.classList.contains('answer')){
    return node.querySelector('.oport');
  }
  if (node.classList.contains('case')){
    let rport = node.querySelector('.case-rows .row .rport');
    if (!rport){
      if (typeof node._appendRowBare === 'function') {
        const row = node._appendRowBare('','');
        rport = row ? row.querySelector('.rport') : null;
      }
    }
    return rport;
  }
  return null;
}
window.getDefaultOutPort = getDefaultOutPort;

// ---- History / Undo ----
window.__HIST_STACK__ = [];
const HISTORY_LIMIT = 20;
let _isRestoring = false;

function snapshotGraph(){
  const data = { meta: { ...(window.__LATEST_GRAPH__?.meta||{}) }, nodes: [], connections: [] };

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
      let schedule = { start:'', end:'', days:[], indefinitely:false };
      if (typeof n._getSchedule === 'function') schedule = n._getSchedule() || schedule;
      const isRoot = n.getAttribute('data-root') === 'true';
      const dVal = parseFloat(n.querySelector('.delay-seconds')?.value || '');
      const delaySeconds = Number.isFinite(dVal) && dVal >= 0 ? (isRoot ? 0 : dVal) : (isRoot ? 0 : null);
      const mediaUrl = (n.querySelector('.media-url')?.value || '').trim();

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
    } else if (n.classList.contains('answer')) {
      const followRows = [...n.querySelectorAll('.follow-rows .row')].map(row => ({
        match: row.querySelector('.match')?.value ?? '',
        resp:  row.querySelector('.resp')?.value  ?? ''
      }));
      const dVal = parseFloat(n.querySelector('.delay-seconds')?.value || '');
      const delaySeconds = Number.isFinite(dVal) && dVal >= 0 ? dVal : null;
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

  connections.forEach(c => {
    if (!c?.from || !c?.to) return;
    const fromNode = c.from.closest('.node');
    const toNode   = c.to.closest('.node');
    const out = { node: fromNode?.id || null, port: null, index: null };
    if (c.from.classList.contains('oport')) {
      out.port = 'out';
    } else if (c.from.classList.contains('rport')) {
      const rows = [...fromNode.querySelectorAll('.row .rport')];
      out.port  = 'row';
      out.index = rows.indexOf(c.from);
    }
    const inp = { node: toNode?.id || null, port: 'in' };
    data.connections.push({ from: out, to: inp, owner: c.owner?.id || null });
  });

  return data;
}
window.snapshotGraph = snapshotGraph;

function pushHistory(label=''){
  if (_isRestoring) return;
  const snap = snapshotGraph();
  window.__HIST_STACK__.push(snap);
  if (window.__HIST_STACK__.length > HISTORY_LIMIT) window.__HIST_STACK__.shift();
}
window.pushHistory = pushHistory;

function undoLast(){
  if (!window.__HIST_STACK__.length) return;
  const snap = window.__HIST_STACK__.pop();
  if (!snap) return;
  _isRestoring = true;
  try {
    if (typeof restoreFlow === 'function') restoreFlow(snap);
  } finally {
    _isRestoring = false;
  }
}
window.undoLast = undoLast;

function attachLinkHandle(node){
  if (!node) return;
  // Remove existing handles
  node.querySelectorAll('.link-handle').forEach(h => h.remove());
  const handle = document.createElement('span');
  handle.className = 'link-handle';
  handle.title = 'Drag to connect';
  handle.textContent = '⇢';
  node.appendChild(handle);

  handle.addEventListener('pointerdown',(e)=>{
    e.stopPropagation();
    const out = getDefaultOutPort(node.el || node);
    if (out) startLink(out, node);
  });
}

window.connect = function connect(fromEl, toEl, owner=null){
  const path = makeWire();
  connections.push({ from: fromEl, to: toEl, path, owner });
  updateConnections();
  pushHistory();
  return path;
};

function stagePointFor(el){
  const r = el.getBoundingClientRect();
  const s = stage.getBoundingClientRect();
  return {
    x: (r.left + r.width / 2 - s.left) / ZOOM,
    y: (r.top  + r.height / 2 - s.top ) / ZOOM
  };
}

window.updateConnections = function updateConnections(){
  connections.forEach(c=>{
    if (!document.body.contains(c.from) || !document.body.contains(c.to)){
      if (c.path) c.path.remove();
      return;
    }
    const a=stagePointFor(c.from), b=stagePointFor(c.to);
    c.path.setAttribute('d', pathBetween(a,b));
  });
};

window.logConnectionEndpoints = function logConnectionEndpoints(){
  if (!connections || !connections.length){
    console.log('[logConnectionEndpoints] No connections.');
    return;
  }
  const rows = connections.map(c=>{
    const a = stagePointFor(c.from);
    const b = stagePointFor(c.to);
    const fromNode = c.from && c.from.closest ? c.from.closest('.node') : null;
    const toNode   = c.to   && c.to.closest   ? c.to.closest('.node')   : null;
    return {
      fromNode: fromNode ? fromNode.id : '',
      toNode:   toNode   ? toNode.id   : '',
      fromX: a.x,
      fromY: a.y,
      toX:   b.x,
      toY:   b.y
    };
  });
  console.table(rows);
};

/* === Node selection, dragging, delete === */
window.currentNode = null;
function clearSelection(){
  document.querySelectorAll('.node.selected').forEach(n=>n.classList.remove('selected'));
  window.currentNode = null;
  if (typeof closeInspector === 'function') closeInspector();
}
window.clearSelection = clearSelection;

function selectNode(node){
  clearSelection();
  node.classList.add('selected');
  window.currentNode = node;
  if (typeof openInspector === 'function') openInspector(node);
}
window.selectNode = selectNode;

function _elBelongsToNode(el,node){
  return el===node || (el && node && node.contains && node.contains(el));
}

function deleteNode(node, _visited=new Set()){
  if (!node || _visited.has(node)) return;
  _visited.add(node);

  const ownedChildren = [...new Set(
    connections
      .filter(c => c.owner === node)
      .map(c => c.to && c.to.closest && c.to.closest('.node'))
      .filter(child => child && document.body.contains(child))
  )];
  ownedChildren.forEach(child => deleteNode(child, _visited));

  connections
    .filter(c => c.to && c.to.closest && c.to.closest('.node') === node)
    .forEach(c => {
      if (c.from && c.from.classList && c.from.classList.contains('rport')) {
        const row = c.from.closest('.row');
        if (row && row.parentElement) {
          row.remove();
        }
      }
    });

  const rct = rect(node); 
  poofEffect(rct.x + rct.w/2, rct.y + rct.h/2);

  connections
    .filter(c => _elBelongsToNode(c.from,node) || _elBelongsToNode(c.to,node) || c.owner===node)
    .forEach(c => c.path && c.path.remove());

  for (let i=connections.length-1;i>=0;i--){
    const c=connections[i];
    if (_elBelongsToNode(c.from,node) || _elBelongsToNode(c.to,node) || c.owner===node){
      connections.splice(i,1);
    }
  }

  if (window.currentNode === node) closeInspector?.();
  node.remove();
  updateConnections();
  if (typeof refreshPreviewCases==='function') refreshPreviewCases();
  pushHistory();
};

function poofEffect(x,y){
  const poof=document.createElement('div');
  poof.className='poof';
  poof.style.left = (x*ZOOM - canvas.scrollLeft) + 'px';
  poof.style.top  = (y*ZOOM - canvas.scrollTop)  + 'px';
  document.body.appendChild(poof);
  requestAnimationFrame(()=>{
    poof.classList.add('show');
    setTimeout(()=>poof.remove(), 350);
  });
}

function makeDraggable(node, onMove){
  let drag=false, startX=0, startY=0, baseX=0, baseY=0;

  function pointerDown(e){
    if (e.button!==0) return;
    const isHeader = e.target.closest('.header');
    if (!isHeader) return;
    drag=true;
    node._dragMoved = false;
    node.setPointerCapture(e.pointerId);
    const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(node.style.transform || '');
    baseX = m ? parseFloat(m[1]) : (parseFloat(node.dataset.x)||0);
    baseY = m ? parseFloat(m[2]) : (parseFloat(node.dataset.y)||0);
    startX = e.clientX;
    startY = e.clientY;
  }

  function pointerMove(e){
    if (!drag) return;
    const dx=(e.clientX-startX)/ZOOM, dy=(e.clientY-startY)/ZOOM;
    if (!node._dragMoved && (Math.abs(e.clientX-startX) > 3 || Math.abs(e.clientY-startY) > 3)){
      node._dragMoved = true;
    }
    const nx=baseX+dx, ny=baseY+dy;
    node.dataset.x = nx;
    node.dataset.y = ny;
    node.style.transform = `translate(${nx}px, ${ny}px)`;
    if (onMove) onMove(node);
  }

  function pointerUp(e){
    if (!drag) return;
    drag=false;
    node.releasePointerCapture(e.pointerId);
  }

  node.addEventListener('pointerdown', pointerDown);
  node.addEventListener('pointermove', pointerMove);
  node.addEventListener('pointerup',   pointerUp);
}
window.makeDraggable = makeDraggable;

// Enforce case delay: root => delay 0 and disabled; others enabled
window.enforceCaseDelayState = function enforceCaseDelayState(node){
  if (!node || !node.classList || !node.classList.contains('case')) return;
  const delayInput = node.querySelector('.delay-seconds');
  if (!delayInput) return;
  const isRoot = node.getAttribute('data-root') === 'true';
  if (isRoot){
    delayInput.value = '0';
    delayInput.disabled = true;
  } else {
    delayInput.disabled = false;
    if (delayInput.value === '') delayInput.value = '';
  }
};

/* === Case Node === */
buildCaseNode = function buildCaseNode({x=100,y=100, skipDefault=false} = {}){
  const node=document.createElement('div'); node.className='node case'; node.dataset.x=x; node.dataset.y=y;
  node.style.transform=`translate(${x}px, ${y}px)`; node.id=uid('case');
  node.innerHTML=`
    <div class="trash" title="Delete">🗑️</div>
    <div class="header">
      <span class="pill">CHOICE</span>
      <span style="font-weight:600">Multiple Choice</span>
      <span style="margin-left:auto"></span>
    </div>
    <div class="body">

      <div class="field">
        <label>Message</label>
        <input class="q" type="text" placeholder="Type message/question…" />
      </div>

      <div class="row meta-row" style="grid-template-columns: 1fr 1fr; background: transparent; border: 0; padding: 0; box-shadow: none;">
        <div>
          <label>Send delay (seconds)</label>
          <input class="delay-seconds" type="number" min="0" step="0.25" placeholder="0" />
        </div>
        <div>
          <label>Media URL (image/video)</label>
          <input class="media-url" type="text" placeholder="https://example.com/photo.jpg" />
        </div>
      </div>

      <div class="case-rows"></div>
    <div class="footer no-drag" style="display:flex;align-items:center;gap:6px;">
        <button class="btn mini add">＋ Add Option</button>
        <span style="flex:1"></span>
      </div>

      <div class="schedule case-schedule">
        <div class="case-schedule-row">
          <label>Start</label>
          <input class="sched-start" type="date" />
        </div>
        <div class="case-schedule-row">
          <label>End</label>
          <input class="sched-end" type="date" />
        </div>
        <div class="case-schedule-row case-schedule-days">
          <label>Days</label>
          <div>
            <label><input type="checkbox" class="sched-day" value="mon">Mon</label>
            <label><input type="checkbox" class="sched-day" value="tue">Tue</label>
            <label><input type="checkbox" class="sched-day" value="wed">Wed</label>
            <label><input type="checkbox" class="sched-day" value="thu">Thu</label>
            <label><input type="checkbox" class="sched-day" value="fri">Fri</label>
            <label><input type="checkbox" class="sched-day" value="sat">Sat</label>
            <label><input type="checkbox" class="sched-day" value="sun">Sun</label>
          </div>
        </div>
      </div>
    </div>`;

  stage.appendChild(node);

  const caseIn=document.createElement('div');  caseIn.className='inport'; caseIn.title='In'; node.appendChild(caseIn);
  const rowsWrap=node.querySelector('.case-rows');
  node.querySelector('.trash').addEventListener('click', (e)=>{ e.stopPropagation(); deleteNode(node); });

  const schedEndInput = node.querySelector('.sched-end');

  // ✅ make case block selectable
  node.addEventListener('click',(e)=>{
    if (e.target.closest('.trash')) return;
    if (node._dragMoved) { node._dragMoved = false; return; }
    selectNode(node);
  });

  function createRowBare(matchVal=''){
    const row=document.createElement('div'); row.className='row';
    row.innerHTML=`
      <div>
        <label>When input equals</label>
        <input class="match" type="text" placeholder="e.g. yes" />
      </div>
      <div class="rport" title="Row output"></div>
    `;
    rowsWrap.appendChild(row);
    if (matchVal) row.querySelector('.match').value=matchVal;
    return row;
  }
  // Connect a parent node to a child node using their anchor ports
// - For CASE parents, it uses a specific row's .rport
// - For ANSWER parents, it uses the node-level .oport
function connectParentChild({ parentNode, childNode, rowIndex = 0 }) {
  if (!parentNode || !childNode) return null;

  let fromEl = null;

  if (parentNode.classList.contains('case')) {
    // CASE → child: use a row's .rport as the anchor
    const rowPorts = [...parentNode.querySelectorAll('.case-rows .row .rport')];
    fromEl = rowPorts[rowIndex] || null;
  } else if (parentNode.classList.contains('answer')) {
    // ANSWER → child: use the node's output port
    fromEl =
      parentNode.querySelector('.oport') ||
      parentNode.querySelector('.outport') ||
      null;
  }

  const toEl = childNode.querySelector('.inport');

  if (!fromEl || !toEl) return null;

  // This creates the connection object + SVG path
  return connect(fromEl, toEl, parentNode);
}
window.connectParentChild = connectParentChild;


  function addRow(withText=''){
    const idx=rowsWrap.children.length+1;
    const row=createRowBare(withText);
    const caseRect=node.getBoundingClientRect(); const caseWidth=caseRect.width/ZOOM; const GAP=240;
    const baseX=parseFloat(node.dataset.x||'0'); const baseY=parseFloat(node.dataset.y||'0');
    const ansX=baseX+caseWidth+GAP; const ansY=baseY+40+(idx-1)*120;
    const ans=buildAnswerNode({ title:`Answer ${idx}`, x: ansX, y: ansY });
    // Seed the new Answer's text from the Case row label (for convenience).
    if (withText && ans.el) {
      const ta = ans.el.querySelector('.resp');
      if (ta) ta.value = withText;
    }
    const rport=row.querySelector('.rport'); const inport=ans.el.querySelector('.inport');
    connect(rport, inport, node);
    updateConnections();
  }

  node._appendRowBare = (matchVal='')=>{ createRowBare(matchVal); };

  if (!skipDefault) addRow('Option 1');

  node.querySelector('.add').addEventListener('click',(e)=>{ e.stopPropagation(); addRow('New option'); });

  makeDraggable(node, ()=>updateConnections());
  updateConnections();

  node._getReplies = ()=>[...rowsWrap.querySelectorAll('.row')].map(r=>r.querySelector('.match').value);
  node._setReplies = (arr = []) => {
    const replies = Array.isArray(arr) ? arr : [];
    const rows = [...rowsWrap.querySelectorAll('.row')];

    // 1) If there are fewer replies now, remove extra rows
    //    and delete their children + connections.
    for (let i = replies.length; i < rows.length; i++) {
      const row = rows[i];
      const rport = row.querySelector('.rport');

      if (rport && Array.isArray(window.connections)) {
        // Remove ALL connections that start from this rport
        for (let j = window.connections.length - 1; j >= 0; j--) {
          const c = window.connections[j];
          if (c.from === rport) {
            const childNode = c.to && c.to.closest ? c.to.closest('.node') : null;
            if (childNode) {
              // This will also clean up any wires owned by that child subtree
              deleteNode(childNode);
            }
            if (c.path && c.path.remove) {
              c.path.remove();
            }
            window.connections.splice(j, 1);
          }
        }
      }

      row.remove();
    }

    // 2) Re-read rows after deletions
    let currentRows = [...rowsWrap.querySelectorAll('.row')];

    // 3) Ensure we have exactly one row per reply.
    //    Existing rows keep their connections; we just update their text.
    replies.forEach((txt, idx) => {
      if (currentRows[idx]) {
        const matchInput = currentRows[idx].querySelector('.match');
        if (matchInput) {
          matchInput.value = txt;
        }
      } else {
        // New reply → new row with no child yet
        const newRow = createRowBare(txt, txt); // uses the local helper above
        currentRows.push(newRow);
      }
    });

    updateConnections();
  };


  node._getSchedule = ()=>{
    const start=node.querySelector('.sched-start')?.value||'';
    const end=node.querySelector('.sched-end')?.value||'';
    const days=[...node.querySelectorAll('.sched-day:checked')].map(i=>i.value);
    // Indefinite flag is still part of the schedule shape for compatibility,
    // but is no longer editable via the UI.
    const indefinitely=false;
    return {start,end,days,indefinitely};
  };
  node._setSchedule = (cfg={})=>{
    const startInput=node.querySelector('.sched-start');
    const endInput=node.querySelector('.sched-end');
    const daysInputs=[...node.querySelectorAll('.sched-day')];

    if (startInput && cfg.start) startInput.value=cfg.start;
    if (endInput && cfg.end) endInput.value=cfg.end;
    if (Array.isArray(cfg.days)){
      const set=new Set(cfg.days);
      daysInputs.forEach(i=>{ i.checked=set.has(i.value); });
    }
  };

  const rootToggle = node.querySelector('.root-toggle');
  if (rootToggle) {
    rootToggle.addEventListener('change', ()=>{
      document.querySelectorAll('.node.case[data-root="true"]').forEach(n=>{
        if (n!==node) n.removeAttribute('data-root');
      });
      if (rootToggle.checked){
        node.setAttribute('data-root','true');
      } else {
        node.removeAttribute('data-root');
      }
      if (typeof window.enforceCaseDelayState === 'function') window.enforceCaseDelayState(node);
      if (typeof refreshPreviewCases==='function') refreshPreviewCases();
    });
  }
  attachLinkHandle(node);

  const outHandle = node.querySelector('.link-handle.out');
  if (outHandle) {
    outHandle.addEventListener('pointerdown',(e)=>{
      e.stopPropagation();
      const out = getDefaultOutPort(node);
      if (out) startLink(out, node);
    });
  }

  if (typeof window.enforceCaseDelayState === 'function') window.enforceCaseDelayState(node);

  if (typeof window.enforceCaseDelayState === 'function') window.enforceCaseDelayState(node);

  return node;
};
window.buildCaseNode = buildCaseNode;

/* === Answer / Response Node === */
function buildAnswerNode({ title='Message', responseEl=null, x=480, y=120 }){
  const node=document.createElement('div'); node.className='node answer'; node.dataset.x=x; node.dataset.y=y;
  node.style.transform=`translate(${x}px, ${y}px)`; node.id=uid('ans');
  node.innerHTML=`
    <div class="trash" title="Delete">🗑️</div>
    <div class="header">
      <span class="pill" style="background:#d1fae5;color:#064e3b">MESSAGE</span>
      <span style="font-weight:600">${title}</span>
      <span class="port" style="margin-left:auto"></span>
      <span class="link-handle" title="Drag to connect">⇢</span>
    </div>
    <div class="body">
      <label>Message Text</label>
      <textarea class="resp"></textarea>

      <div class="row meta-row" style="grid-template-columns: 1fr 1fr; background: transparent; border: 0; padding: 0; box-shadow: none;">
        <div>
          <label>Send delay (seconds)</label>
          <input class="delay-seconds" type="number" min="0" step="0.25" placeholder="Auto" />
        </div>
        <div>
          <label>Media URL (image/video)</label>
          <input class="media-url" type="text" placeholder="https://example.com/photo.jpg" />
        </div>
      </div>

      <div class="hr" style="height:1px;background:#eef0f5;margin:8px 0;"></div>
      <label>Follow-up Question (optional)</label>
      <input class="follow-q" type="text" placeholder="Ask a follow-up question…">

      <div class="follow-rows" style="display:grid;gap:8px;"></div>
      <div class="footer no-drag" style="display:flex; gap:8px; align-items:center;">
        <button class="btn mini log">Log to Console</button>
        <button class="btn mini" data-action="add-follow-row">＋ Add Option</button>
        <button class="btn mini" data-action="add-next">＋ Next</button>
        <span style="flex:1"></span>
      </div>
    </div>`;

  const inport = document.createElement('div');  inport.className='inport';  inport.title='In';  node.appendChild(inport);
  const outport= document.createElement('div');  outport.className='oport';   outport.title='Out (click to start linking)'; node.appendChild(outport);
  outport.addEventListener('pointerdown', (e)=>{ e.stopPropagation(); startLink(outport, node); });
  attachLinkHandle(node);

  stage.appendChild(node);

  node.addEventListener('click',(e)=>{
    if (e.target.closest('.trash')){
      deleteNode(node);
      return;
    }
    if (node._dragMoved) { node._dragMoved = false; return; }
    selectNode(node);
  });

  const ta = node.querySelector('textarea.resp');
  if (responseEl){
    ta.value = responseEl.value || '';
    responseEl.addEventListener('input', ()=>{ ta.value=responseEl.value; });
  }

  const followRows = node.querySelector('.follow-rows');
  const addFollowRowBtn = node.querySelector('[data-action="add-follow-row"]');

  function addFollowRow(withText=''){
    const row=document.createElement('div'); row.className='row';
    row.innerHTML=`
      <div><label>When user clicks</label><input class="match" type="text" placeholder="e.g. Yes" /></div>
      <div><label>Response</label><input class="resp" type="text" placeholder="Message to log" /></div>
      <div class="rport" title="Row output"></div>
    `;
    followRows.appendChild(row);
    if (withText){
      row.querySelector('.match').value=withText;
      row.querySelector('.resp').value =withText;
    }
    return row;
  }

  addFollowRowBtn.addEventListener('click',(e)=>{ e.stopPropagation(); addFollowRow('New option'); });

  const nextBtn=node.querySelector('[data-action="add-next"]');
  nextBtn.addEventListener('click',(e)=>{
    e.stopPropagation();
    // Ensure at least one follow-up option
    let row = node.querySelector('.follow-rows .row');
    if (!row) {
      row = addFollowRow('Option 1');
    }

    // Ensure the follow-up question has some starter text
    const fq = node.querySelector('.follow-q');
    if (fq && !fq.value.trim()) fq.value = 'Next question…';

    // If this row is already wired to a child node, just select that child.
    const rport = row.querySelector('.rport');
    if (!rport) return;
    const existing = (window.connections || []).find(c => c.from === rport && c.to);
    if (existing) {
      const childNode = existing.to.closest ? existing.to.closest('.node') : null;
      if (childNode) selectNode(childNode);
      return;
    }

    // Otherwise, create a new Response node "further down the chain" and link to it.
    const baseX = parseFloat(node.dataset.x || '0') || 0;
    const baseY = parseFloat(node.dataset.y || '0') || 0;
    const GAP_X = 420;
    const GAP_Y = 200;
    const childX = baseX + GAP_X;
    const childY = baseY + GAP_Y;

    const next = buildAnswerNode({ x: childX, y: childY });
    const inportNext = next.el.querySelector('.inport');
    if (inportNext) {
      connect(rport, inportNext, node);
      updateConnections();
      selectNode(next.el);
    }
  });

  makeDraggable(node, ()=>updateConnections());
  updateConnections();

  node._getFollowQuestion = ()=> node.querySelector('.follow-q')?.value?.trim() || '';
  node._getFollowRows     = ()=> [...node.querySelectorAll('.follow-rows .row')];
  node._getDelaySeconds   = ()=> {
    const v = parseFloat(node.querySelector('.delay-seconds')?.value || '');
    return Number.isFinite(v) && v >= 0 ? v : null;
  };
  node._getMediaUrl = ()=> (node.querySelector('.media-url')?.value || '').trim();

  node._setFollowReplies  = (arr = []) => {
    const followWrap = node.querySelector('.follow-rows');
    if (!followWrap) return;

    const rows = [...followWrap.querySelectorAll('.row')];
    const targetCount = Array.isArray(arr) ? arr.length : 0;
    const replies = Array.isArray(arr) ? arr : [];

    // Remove extra rows and any wires from their rports
    while (rows.length > targetCount) {
      const row = rows.pop();
      const rport = row.querySelector('.rport');
      if (rport && Array.isArray(window.connections)) {
        for (let i = window.connections.length - 1; i >= 0; i--) {
          const c = window.connections[i];
          if (c.from === rport) {
            c.path?.remove?.();
            window.connections.splice(i, 1);
          }
        }
      }
      row.remove();
    }

    // Add missing rows
    while (rows.length < targetCount) {
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = `
        <div><label>When user clicks</label><input class="match" type="text" placeholder="e.g. Yes" /></div>
        <div><label>Response</label><input class="resp" type="text" placeholder="Message to log" /></div>
        <div class="rport" title="Row output"></div>
      `;
      followWrap.appendChild(row);
      rows.push(row);
    }

    // Sync text values
    rows.forEach((row, idx) => {
      const label = replies[idx] ?? '';
      const matchInput = row.querySelector('.match');
      if (matchInput) matchInput.value = label;
    });

    if (typeof updateConnections === 'function') {
      updateConnections();
    }
  };

  return { el: node, responseEl: ta };
}

/* === Add Case button === */
document.getElementById('addCase').addEventListener('click', ()=>{
  const centerX = stage.clientWidth/2, centerY = stage.clientHeight/2;
  const prefX   = Math.max(20, centerX - 800), prefY = Math.max(20, centerY - 100);
  const GAP=240; const spot=findFreeSpot(prefX, prefY, GAP);
  const node=buildCaseNode({ x: spot.x, y: spot.y }); selectNode(node);
  if (typeof refreshPreviewCases==='function') refreshPreviewCases();
  pushHistory();
});

/* === Add Message button === */
const addAnswerBtn = document.getElementById('addAnswer');
if (addAnswerBtn){
  addAnswerBtn.addEventListener('click', ()=>{
    const centerX = stage.clientWidth/2, centerY = stage.clientHeight/2;
    const prefX   = Math.max(20, centerX - 800), prefY = Math.max(20, centerY - 100);
    const GAP=320; const x = prefX + GAP; const y = prefY;
    const node=buildAnswerNode({ x, y }); selectNode(node);
    if (typeof refreshPreviewCases==='function') refreshPreviewCases();
    pushHistory();
  });
}

/* === Init view === */
updateStageSize();
applyZoom();
(function centerWorkspace(){
  const r=canvas.getBoundingClientRect(), st=stage.getBoundingClientRect();
  canvas.scrollLeft=Math.max(0,(st.width-r.width)/2);
  canvas.scrollTop =Math.max(0,(st.height-r.height)/2);
})();
pushHistory();
