/* ======= util.js ======= */
window.NODE_ID = 1;
window.MIN_ZOOM = 0.4;
window.MAX_ZOOM = 3.0;
window.ZOOM_STEP = 0.2;
window.ZOOM = 0.75; // start slightly more zoomed out

window.uid = function uid(prefix='n'){ return `${prefix}_${NODE_ID++}`; };

window.rect = function rect(el){
  const s = stage.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return {
    x: (r.left - s.left) / ZOOM,
    y: (r.top  - s.top ) / ZOOM,
    w: r.width / ZOOM,
    h: r.height/ ZOOM
  };
};

window.pathBetween = function pathBetween(a,b){
  const dx = Math.max(50, Math.abs(b.x - a.x) * 0.35);
  return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
};

window.inflateRect = (r,m)=>({x:r.x-m,y:r.y-m,w:r.w+2*m,h:r.h+2*m});
window.rectsOverlap = (a,b)=>!(a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y);

window.snapshotExistingRects = ()=>Array.from(document.querySelectorAll('.node')).map(el=>inflateRect(rect(el),24));

window.findFreeSpot = function findFreeSpot(preferredX, preferredY, gap=200){
  const CASE_W_EST=340, CASE_H_EST=170, ANS_W_EST=240, ANS_H_EST=150, PLACE_STEP_X=36, PLACE_STEP_Y=200, PLACE_MARGIN=20;
  const existing = snapshotExistingRects();
  const maxX = Math.max(stage.clientWidth - (CASE_W_EST + gap + ANS_W_EST + 40), 120);
  let x = Math.max(120, preferredX), y = Math.max(120, preferredY);
  for (let tries=0; tries<2000; tries++){
    const caseRect = {x,y,w:CASE_W_EST,h:CASE_H_EST};
    const ansRect  = {x:x+CASE_W_EST+gap,y:y+40,w:ANS_W_EST,h:ANS_H_EST};
    const caseInfl = inflateRect(caseRect, PLACE_MARGIN);
    const ansInfl  = inflateRect(ansRect,  PLACE_MARGIN);
    const hit = existing.some(r => rectsOverlap(r, caseInfl) || rectsOverlap(r, ansInfl));
    if (!hit) return {x,y};
    x += PLACE_STEP_X; if (x>maxX){ x=20; y+=PLACE_STEP_Y; }
  }
  return {x:preferredX,y:preferredY};
};

window.ensureStageBoundsForRect = function ensureStageBoundsForRect(x,y,w,h,padding=600){
  const needW = x + w + padding;
  const needH = y + h + padding;

  const curW = parseFloat(stage.style.width)  || stage.clientWidth;
  const curH = parseFloat(stage.style.height) || stage.clientHeight;

  let changed = false;
  if (needW > curW){ stage.style.width  = needW + 'px'; changed = true; }
  if (needH > curH){ stage.style.height = needH + 'px'; changed = true; }

  if (changed && typeof updateConnections === 'function') updateConnections();
};

// Fit all nodes into view with padding
window.fitAllNodes = function fitAllNodes(padding=140){
  const nodes = [...document.querySelectorAll('.node')];
  if (!nodes.length) return;
  const rects = nodes.map(rect);
  const minX = Math.min(...rects.map(r=>r.x));
  const minY = Math.min(...rects.map(r=>r.y));
  const maxX = Math.max(...rects.map(r=>r.x + r.w));
  const maxY = Math.max(...rects.map(r=>r.y + r.h));
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);

  ensureStageBoundsForRect(minX, minY, width, height, padding*2);

  const targetZoom = Math.min(
    MAX_ZOOM,
    Math.max(MIN_ZOOM,
      Math.min(
        (canvas.clientWidth  - padding*2) / width,
        (canvas.clientHeight - padding*2) / height
      )
    )
  );
  ZOOM = targetZoom;
  if (typeof flowApplyZoom === 'function') flowApplyZoom();

  const centerX = minX + width/2;
  const centerY = minY + height/2;
  canvas.scrollLeft = centerX * ZOOM - canvas.clientWidth/2;
  canvas.scrollTop  = centerY * ZOOM - canvas.clientHeight/2;
  canvas.scrollLeft = Math.max(0, Math.min(canvas.scrollLeft, stage.clientWidth*ZOOM - canvas.clientWidth));
  canvas.scrollTop  = Math.max(0, Math.min(canvas.scrollTop,  stage.clientHeight*ZOOM - canvas.clientHeight));
  if (typeof updateConnections === 'function') updateConnections();
};

// Spread nodes in a left-to-right hierarchy: roots on the left, children on the right.
window.spreadNodes = function spreadNodes(){
  const nodes = [...document.querySelectorAll('.node')];
  if (!nodes.length) return;

  const byId = new Map(nodes.map(n => [n.id, n]));
  const incoming = new Map(nodes.map(n => [n.id, 0]));
  const adj = new Map(nodes.map(n => [n.id, []]));

  (window.connections || []).forEach(c=>{
    const fromNode = c.from?.closest?.('.node');
    const toNode   = c.to?.closest?.('.node');
    if (!fromNode || !toNode) return;
    if (!byId.has(fromNode.id) || !byId.has(toNode.id)) return;
    adj.get(fromNode.id).push(toNode.id);
    incoming.set(toNode.id, (incoming.get(toNode.id) || 0) + 1);
  });

  // Roots: no incoming edges (or fallback to the first node)
  let roots = nodes.filter(n => (incoming.get(n.id) || 0) === 0);
  if (!roots.length) roots = [nodes[0]];

  const level = new Map();
  const queue = [];
  roots.forEach(r => { level.set(r.id, 0); queue.push(r.id); });

  while (queue.length){
    const cur = queue.shift();
    const curLevel = level.get(cur) ?? 0;
    (adj.get(cur) || []).forEach(childId=>{
      if (!level.has(childId)){
        level.set(childId, curLevel + 1);
        queue.push(childId);
      }
    });
  }

  // Any disconnected nodes go after the last level
  const maxLevelFound = Math.max(...[...level.values(), 0]);
  nodes.forEach(n=>{
    if (!level.has(n.id)) level.set(n.id, maxLevelFound + 1);
  });

  // Build ordered groups per level, preserving parent order so children line up.
  const groups = new Map();
  nodes.forEach(n=>{
    const l = level.get(n.id) || 0;
    if (!groups.has(l)) groups.set(l, []);
    groups.get(l).push(n);
  });

  const levels = [...groups.keys()].sort((a,b)=>a-b);

  const viewW = window.canvas ? window.canvas.clientWidth : window.innerWidth || 1400;
  const viewH = window.canvas ? window.canvas.clientHeight : window.innerHeight || 900;
  const cols = levels.length || 1;
  const START_X = 140;
  const MIN_STEP_X = 420;
  const STEP_X = Math.max(MIN_STEP_X, (viewW - START_X - 200) / Math.max(1, cols - 1));
  const MIN_STEP_Y = 240;
  let STEP_Y = MIN_STEP_Y; // will be recomputed below

  const orderedByLevel = new Map();
  // Level 0 order: by existing y (stable)
  const rootsSorted = (groups.get(0) || []).slice().sort((a,b)=> (parseFloat(a.dataset.y)||0) - (parseFloat(b.dataset.y)||0));
  orderedByLevel.set(0, rootsSorted);

  for (let li=1; li<levels.length; li++){
    const l = levels[li];
    const parents = orderedByLevel.get(l-1) || [];
    const placed = new Set();
    const ordered = [];

    parents.forEach(p=>{
      const children = (adj.get(p.id) || [])
        .filter(cid => (level.get(cid) || 0) === l)
        .map(cid => byId.get(cid))
        .filter(Boolean)
        .sort((a,b)=> (parseFloat(a.dataset.y)||0) - (parseFloat(b.dataset.y)||0));
      children.forEach(c=>{
        if (placed.has(c.id)) return;
        placed.add(c.id);
        ordered.push(c);
      });
    });

    // Any remaining nodes in this level (disconnected) appended by current y
    (groups.get(l) || []).forEach(n=>{
      if (!placed.has(n.id)) ordered.push(n);
    });

    orderedByLevel.set(l, ordered);
  }

  // Height-aware centering with a shared baseline and adaptive gaps
  const topMargin = 140;
  const MIN_GAP = 60;
  const MAX_GAP = 160;

  const levelHeights = new Map();
  levels.forEach(l=>{
    const list = orderedByLevel.get(l) || [];
    const heights = list.map(n => n.getBoundingClientRect().height / ZOOM);
    levelHeights.set(l, heights);
  });

  // Choose a single gap that lets the tallest column fit, clamped to MIN/MAX.
  let gap = MIN_GAP;
  const allowed = [];
  levels.forEach(l=>{
    const hs = levelHeights.get(l) || [];
    if (hs.length > 1) {
      const sumH = hs.reduce((a,b)=>a+b,0);
      const fitGap = (viewH - 2*topMargin - sumH) / (hs.length - 1);
      allowed.push(fitGap);
    }
  });
  if (allowed.length){
    const minAllowed = Math.min(...allowed);
    gap = Math.max(MIN_GAP, Math.min(MAX_GAP, minAllowed));
  }
  gap = Math.max(MIN_GAP, Math.min(MAX_GAP, gap));

  const colHeights = new Map();
  levels.forEach(l=>{
    const hs = levelHeights.get(l) || [];
    const h = hs.reduce((a,b)=>a+b, 0) + gap * Math.max(0, hs.length - 1);
    colHeights.set(l, h);
  });

  const maxColHeight = Math.max(...colHeights.values(), 0);
  const baseStartY = topMargin + Math.max(0, (viewH - 2*topMargin - maxColHeight) / 2);

  levels.forEach(l=>{
    const list = orderedByLevel.get(l) || [];
    const heights = levelHeights.get(l) || [];
    const colHeight = colHeights.get(l) || 0;
    const startY = baseStartY + Math.max(0, (maxColHeight - colHeight) / 2);

    let yCursor = startY;
    list.forEach((node, idx)=>{
      const x = START_X + l * STEP_X;
      let yFinal = yCursor;
      const h = heights[idx] || node.getBoundingClientRect().height / ZOOM;

      // If there's a single root, align it to the middle child (odd) or midpoint (even) of level 1.
      const childLevel = orderedByLevel.get(1);
      if (l === 0 && list.length === 1 && childLevel?.length) {
        const childHeights = levelHeights.get(1) || childLevel.map(n=>n.getBoundingClientRect().height/ZOOM);
        const childColHeight = colHeights.get(1) || 0;
        const childStart = baseStartY + Math.max(0, (maxColHeight - childColHeight)/2);
        if (childLevel.length % 2 === 1) {
          const midIdx = Math.floor(childLevel.length / 2);
          const midY = childStart + childHeights.slice(0, midIdx).reduce((a,b)=>a+b,0) + gap*midIdx + childHeights[midIdx]/2;
          yFinal = midY - h/2;
        } else {
          const midTop = childStart + childHeights.slice(0, childLevel.length/2).reduce((a,b)=>a+b,0) + gap*(childLevel.length/2 - 1);
          const midBottom = midTop + gap;
          const midY = (midTop + midBottom) / 2;
          yFinal = midY - h/2;
        }
      }

      node.dataset.x = x;
      node.dataset.y = yFinal;
      node.style.transform = `translate(${x}px, ${yFinal}px)`;

      yCursor += h + gap;
    });
  });

  const totalW = START_X + levels.length * STEP_X + STEP_X;
  const totalH = Math.max(viewH, (maxRows - 1) * STEP_Y + 400);
  if (typeof ensureStageBoundsForRect === 'function') {
    ensureStageBoundsForRect(0, 0, totalW, totalH, 800);
  }
  if (typeof updateConnections === 'function') updateConnections();
  if (typeof fitAllNodes === 'function') setTimeout(()=>fitAllNodes(220), 10);
};
