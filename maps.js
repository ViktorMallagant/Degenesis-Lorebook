(() => {
  let disposeMap;
  let pending = false;
  // One atlas index is shared by normal navigation and fullscreen transitions.
  const locationsReady = fetch('map-locations.json?v=20261231-2')
    .then(response => { if (!response.ok) throw new Error('Location index unavailable'); return response.json(); })
    .catch(() => null);
  async function transition(url, push = true) {
    if(pending)return;
    pending=true;
    const panel=document.querySelector('.map-panel');
    panel.setAttribute('aria-busy','true');
    try {
      const response=await fetch(url);
      if(!response.ok)throw new Error('Map unavailable');
      const page=new DOMParser().parseFromString(await response.text(),'text/html');
      const next=page.querySelector('.map-panel');
      if(!next || !page.querySelector('#map-config'))throw new Error('Invalid map');
      disposeMap();
      // Keep the fullscreen element itself mounted while replacing its contents.
      panel.innerHTML=next.innerHTML;
      document.querySelector('.map-heading').innerHTML=page.querySelector('.map-heading').innerHTML;
      document.querySelector('.section-nav').innerHTML=page.querySelector('.section-nav').innerHTML;
      document.querySelector('.map-footer').innerHTML=page.querySelector('.map-footer').innerHTML;
      document.querySelector('#map-config').textContent=page.querySelector('#map-config').textContent;
      document.body.dataset.map=page.body.dataset.map;
      document.title=page.title;
      const path=new URL(url,location.href).pathname;
      document.querySelectorAll('.maps-chapter nav a').forEach(link=>{
        const active=new URL(link.href).pathname===path;
        link.classList.toggle('active',active);
        if(active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
      });
      if(push)history.pushState({atlas:true},'',url);
      initMap();
      panel.querySelector('#map-viewport').focus({preventScroll:true});
    } catch {
      let error=panel.querySelector('.map-navigation-error');
      if(!error){error=document.createElement('p');error.className='map-navigation-error';error.setAttribute('role','alert');panel.prepend(error);}
      error.textContent='That map could not load. Please try the link again.';
    } finally {panel.removeAttribute('aria-busy');pending=false;}
  }
  document.addEventListener('click',event=>{
    const link=event.target.closest('a[href]');
    if(!link || event.defaultPrevented || event.button!==0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)return;
    const panel=document.querySelector('.map-panel');
    if(document.fullscreenElement!==panel && !panel.classList.contains('map-expanded'))return;
    const url=new URL(link.href,location.href);
    if(url.origin!==location.origin || !/(?:\/maps|\/[^/]+-map)\.html$/.test(url.pathname))return;
    event.preventDefault();
    transition(url.href);
  });
  window.addEventListener('popstate',()=>transition(location.href,false));
  function initMap() {
  const lifetime = new AbortController();
  const viewport = document.querySelector('#map-viewport');
  const layer = document.querySelector('#map-layer');
  const image = document.querySelector('#world-image');
  const panel = document.querySelector('.map-panel');
  const zoomText = document.querySelector('#map-zoom');
  const loading = document.querySelector('#map-loading');
  const zoomIn = document.querySelector('#zoom-in');
  const zoomOut = document.querySelector('#zoom-out');
  const fullscreen = document.querySelector('#map-fullscreen');
  // Region coordinates use original image pixels. Add entries with x, y, width,
  // height, label, and href when detailed regional or city maps are available.
  const regions = JSON.parse(document.querySelector("#map-config")?.textContent || "{}").regions || [];
  const mapWidth = Number(image.getAttribute("width")), mapHeight = Number(image.getAttribute("height"));
  layer.style.width = `${mapWidth}px`; layer.style.height = `${mapHeight}px`;
  const mapId = document.body.dataset.map || "world";
  const stateKey = `degenesis:atlas:${mapId}`;
  let tilePath = viewport.dataset.tilePath || "assets/maps/world";
  let mapView = 'city';
  const factionLayer = document.querySelector('#map-faction-tiles');
  const factionTiles = new Map();
  const divisions = JSON.parse(viewport.dataset.tileDivisions || "[8,4,2,1]");
  let suppressClick = false, dragOrigin = null, pressedRegion = null;
  const pointers = new Map();
  let scale = 1, minimum = 1, x = 0, y = 0, ready = false;
  const maximum = 4;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const tileLayer = document.querySelector('#map-tiles');
  const levels = divisions.map(div => ({width:Math.ceil(mapWidth/div),height:Math.ceil(mapHeight/div)}));
  const activeTiles = new Map();
  const hotspots = [];
  const tooltip = document.createElement('div');
  tooltip.className = 'map-tooltip'; tooltip.id = 'map-location-tooltip';
  tooltip.setAttribute('role', 'tooltip'); tooltip.hidden = true;
  viewport.append(tooltip);
  let tooltipAnchor = null;
  function hideTooltip() {
    tooltip.hidden = true;
    tooltipAnchor?.removeAttribute('aria-describedby');
    tooltipAnchor = null;
  }
  function positionTooltip() {
    if (!tooltipAnchor || tooltip.hidden) return;
    const bounds = viewport.getBoundingClientRect(), anchor = tooltipAnchor.getBoundingClientRect();
    const width = tooltip.offsetWidth, height = tooltip.offsetHeight, pad = 8;
    const center = anchor.left - bounds.left + anchor.width / 2;
    let top = anchor.bottom - bounds.top + 10;
    if (top + height > viewport.clientHeight - pad) top = anchor.top - bounds.top - height - 10;
    tooltip.style.left = `${clamp(center - width / 2, pad, Math.max(pad, viewport.clientWidth - width - pad))}px`;
    tooltip.style.top = `${clamp(top, pad, Math.max(pad, viewport.clientHeight - height - pad))}px`;
  }
  function showTooltip(anchor) {
    if (anchor.hidden || viewport.classList.contains('dragging')) return;
    tooltipAnchor?.removeAttribute('aria-describedby');
    tooltipAnchor = anchor; tooltip.replaceChildren();
    const title = document.createElement('strong'); title.textContent = anchor.dataset.locationTitle;
    const description = document.createElement('p'); description.textContent = anchor.dataset.description;
    tooltip.append(title, description);
    if (anchor.tagName === 'A') {
      const hint = document.createElement('small'); hint.textContent = 'Click to Zoom In · Touch: tap again to open'; tooltip.append(hint);
    }
    tooltip.hidden = false; anchor.setAttribute('aria-describedby', tooltip.id); positionTooltip();
  }
  function makeHotspot(location, description, point = false) {
    const target = document.createElement(point && !location.href ? 'button' : 'a');
    target.className = point ? 'map-hotspot map-location' : 'map-hotspot map-region';
    if (target.tagName === 'BUTTON') target.type = 'button'; else target.href = location.href;
    const title = point ? `${location.code} · ${location.label}` : location.label;
    target.dataset.locationTitle = title; target.dataset.description = description;
    target.setAttribute('aria-label', point ? title : `Open ${location.label} map`);
    const size = 34;
    Object.assign(target.style, {left:`${point ? location.x-size/2 : location.x}px`, top:`${point ? location.y-size/2 : location.y}px`, width:`${point ? size : location.width}px`, height:`${point ? size : location.height}px`});
    target.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch' && !pointers.size) showTooltip(target); });
    target.addEventListener('pointerleave', event => { if (event.pointerType !== 'touch' && document.activeElement !== target && tooltipAnchor === target) hideTooltip(); });
    target.addEventListener('focus', () => {
      const cx = point ? location.x : location.x + location.width/2;
      const cy = point ? location.y : location.y + location.height/2;
      if (cx*scale+x < 20 || cx*scale+x > viewport.clientWidth-20 || cy*scale+y < 20 || cy*scale+y > viewport.clientHeight-20) {
        x=viewport.clientWidth/2-cx*scale; y=viewport.clientHeight/2-cy*scale; paint();
      }
      showTooltip(target);
    });
    target.addEventListener('blur', () => { if (tooltipAnchor === target) hideTooltip(); });
    if (target.tagName === 'BUTTON') target.addEventListener('click', () => showTooltip(target));
    target.dataset.views = (location.views || []).join(' ');
    hotspots.push(target); document.querySelector('#map-regions').append(target);
    return target;
  }
  function updateHotspotViews() {
    hideTooltip();
    hotspots.forEach(target => { target.hidden = !!target.dataset.views && !target.dataset.views.split(' ').includes(mapView); });
  }
  function renderTiles() {
    if (!ready) return;
    const desired = scale * Math.min(window.devicePixelRatio || 1, 2);
    let level = 0;
    while(level < levels.length-1 && levels[level].width/mapWidth < desired) level++;
    const info = levels[level], ratio = mapWidth/info.width, tileSize = 2048;
    const left = Math.max(0, -x/scale), top = Math.max(0, -y/scale);
    const right = Math.min(mapWidth,(viewport.clientWidth-x)/scale);
    const bottom = Math.min(mapHeight,(viewport.clientHeight-y)/scale);
    const needed = new Set();
    for(let row=Math.max(0,Math.floor(top/(mapHeight/info.height)/tileSize));row<=Math.min(Math.ceil(info.height/tileSize)-1,Math.floor(bottom/(mapHeight/info.height)/tileSize));row++) {
      for(let col=Math.max(0,Math.floor(left/ratio/tileSize));col<=Math.min(Math.ceil(info.width/tileSize)-1,Math.floor(right/ratio/tileSize));col++) {
        const key=`${level}-${col}-${row}`;needed.add(key);
        if(activeTiles.has(key))continue;
        const tile=document.createElement('img');tile.alt='';tile.draggable=false;
        tile.src=`${tilePath}/${key}.webp`;
        Object.assign(tile.style,{left:`${col*tileSize*ratio}px`,top:`${row*tileSize*mapHeight/info.height}px`,width:`${Math.min(tileSize,info.width-col*tileSize)*ratio}px`,height:`${Math.min(tileSize,info.height-row*tileSize)*mapHeight/info.height}px`});
        tileLayer.append(tile);activeTiles.set(key,tile);
      }
    }
    activeTiles.forEach((tile,key)=>{if(!needed.has(key)){tile.remove();activeTiles.delete(key);}});
    if(factionLayer) {
      factionLayer.hidden = mapView !== 'factions';
      factionTiles.forEach((tile,key)=>{if(mapView !== 'factions' || !needed.has(key)){tile.remove();factionTiles.delete(key);}});
      if(mapView === 'factions') activeTiles.forEach((base,key)=>{
        if(factionTiles.has(key))return;
        const tile=document.createElement('img');tile.alt='';tile.draggable=false;
        tile.src=`assets/maps/justitian-factions/${key}.webp`;
        tile.style.cssText=base.style.cssText;
        factionLayer.append(tile);factionTiles.set(key,tile);
      });
    }
  }
  function constrain() {
    const w = viewport.clientWidth, h = viewport.clientHeight;
    const iw = mapWidth * scale, ih = mapHeight * scale;
    // Keep part of the map reachable while allowing free drag on both axes.
    const visibleX = Math.min(100, iw / 4, w / 4);
    const visibleY = Math.min(100, ih / 4, h / 4);
    x = clamp(x, visibleX - iw, w - visibleX);
    y = clamp(y, visibleY - ih, h - visibleY);
  }
  function paint() {
    constrain();
    layer.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    renderTiles();
    positionTooltip();
    zoomText.textContent = `${Math.round(scale * 100)}%`;
    zoomIn.disabled = !ready || scale >= maximum;
    zoomOut.disabled = !ready || scale <= minimum;
  }
  function fit() {
    if (!ready) return;
    minimum = Math.min(viewport.clientWidth / mapWidth, viewport.clientHeight / mapHeight, 1);
    scale = minimum;
    x = (viewport.clientWidth - mapWidth * scale) / 2;
    y = (viewport.clientHeight - mapHeight * scale) / 2;
    paint();
  }
  function zoom(next, ax = viewport.clientWidth / 2, ay = viewport.clientHeight / 2) {
    if (!ready) return;
    const old = scale;
    scale = clamp(next, minimum, maximum);
    x = ax - (ax - x) * scale / old;
    y = ay - (ay - y) * scale / old;
    paint();
  }
  function local(event) {
    const r = viewport.getBoundingClientRect();
    return {x:event.clientX-r.left-viewport.clientLeft,y:event.clientY-r.top-viewport.clientTop};
  }
  viewport.addEventListener('wheel', event => {
    event.preventDefault();
    hideTooltip();
    const p = local(event);
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1);
    zoom(scale * Math.exp(-clamp(delta, -200, 200) * .002), p.x, p.y);
  }, {passive:false});
  viewport.addEventListener('dragstart', event => event.preventDefault());
  viewport.addEventListener('pointerdown', event => {
    if (!ready || (event.pointerType === 'mouse' && event.button !== 0)) return;
    // Stop native image dragging and text selection before they cancel panning.
    event.preventDefault();
    viewport.focus({preventScroll:true});
    suppressClick = false; dragOrigin = local(event);
    pressedRegion = event.target.closest('.map-hotspot');
    if (!pressedRegion) hideTooltip();
    // Capture on the region link so a stationary click still activates it.
    (pressedRegion || viewport).setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, local(event));
    if (pointers.size > 1) { suppressClick = true; hideTooltip(); }
    viewport.classList.add('dragging');
  });
  viewport.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    if (dragOrigin && Math.hypot(local(event).x-dragOrigin.x,local(event).y-dragOrigin.y)>6) { suppressClick = true; hideTooltip(); }
    const before = [...pointers.values()];
    const old = pointers.get(event.pointerId), next = local(event);
    pointers.set(event.pointerId, next);
    if (pointers.size === 1) { x += next.x-old.x; y += next.y-old.y; paint(); }
    else if (pointers.size === 2) {
      const after = [...pointers.values()];
      const distance = ps => Math.hypot(ps[1].x-ps[0].x,ps[1].y-ps[0].y);
      const midpoint = ps => ({x:(ps[0].x+ps[1].x)/2,y:(ps[0].y+ps[1].y)/2});
      const a = midpoint(before), b = midpoint(after), d = distance(before);
      if (d > 0) zoom(scale * distance(after)/d,a.x,a.y);
      x += b.x-a.x; y += b.y-a.y; paint();
    }
  });
  function release(event) {
    pointers.delete(event.pointerId);
    if(!pointers.size)viewport.classList.remove('dragging');
    if(event.type === 'pointerup' && pressedRegion && !suppressClick) {
      const link=pressedRegion;pressedRegion=null;
      if (event.pointerType === 'touch' && link.tagName === 'A' && tooltipAnchor !== link) showTooltip(link);
      else link.click();
    } else pressedRegion=null;
  }
  ['pointerup','pointercancel','lostpointercapture'].forEach(type => viewport.addEventListener(type,release));
  // Pointer activation is handled on release; ignore the duplicate native click.
  viewport.addEventListener('click',event=>{if(event.detail!==0){event.preventDefault();event.stopPropagation();}},true);
  viewport.addEventListener('keydown', event => { if (event.key === 'Escape' && tooltipAnchor) { hideTooltip(); event.stopPropagation(); } });
  viewport.addEventListener('keydown', event => {
    if (event.target !== viewport) return;
    const actions = {'+':()=>zoom(scale*1.3),'=':()=>zoom(scale*1.3),'-':()=>zoom(scale/1.3),'0':fit,ArrowLeft:()=>{x+=60;paint();},ArrowRight:()=>{x-=60;paint();},ArrowUp:()=>{y+=60;paint();},ArrowDown:()=>{y-=60;paint();}};
    if (actions[event.key]) {event.preventDefault();actions[event.key]();}
  });
  zoomIn.addEventListener('click',()=>zoom(scale*1.4));
  zoomOut.addEventListener('click',()=>zoom(scale/1.4));
  document.querySelector('#map-reset').addEventListener('click',fit);
  function expanded(open) {
    panel.classList.toggle('map-expanded',open);
    document.body.classList.toggle('map-expanded-open',open);
    fullscreen.textContent=open?'Exit fullscreen':'Fullscreen';
    fullscreen.setAttribute('aria-pressed',String(open));
  }
  fullscreen.addEventListener('click',async()=>{
    if(panel.classList.contains('map-expanded')){expanded(false);return;}
    try {
      if(document.fullscreenElement===panel)await document.exitFullscreen();
      else if(document.fullscreenEnabled)await panel.requestFullscreen();
      else expanded(true);
    } catch {expanded(true);}
  });
  document.addEventListener('fullscreenchange',()=>{
    const open=document.fullscreenElement===panel || panel.classList.contains('map-expanded');
    fullscreen.textContent=open?'Exit fullscreen':'Fullscreen';
    fullscreen.setAttribute('aria-pressed',String(open));
  }, {signal:lifetime.signal});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&panel.classList.contains('map-expanded'))expanded(false);}, {signal:lifetime.signal});
  const resizeObserver = new ResizeObserver(()=>{
    if(!ready)return;
    const wasFit=Math.abs(scale-minimum)<.001;
    minimum=Math.min(viewport.clientWidth/mapWidth,viewport.clientHeight/mapHeight,1);
    if(wasFit)fit();else{scale=Math.max(minimum,scale);paint();}
  });
  resizeObserver.observe(viewport);
  const fullscreenOpen=document.fullscreenElement===panel || panel.classList.contains('map-expanded');
  fullscreen.textContent=fullscreenOpen?'Exit fullscreen':'Fullscreen';
  fullscreen.setAttribute('aria-pressed',String(fullscreenOpen));
  regions.forEach(region => makeHotspot(region, region.description || `Explore the detailed ${region.label} map.`));
  locationsReady.then(index => {
    if (lifetime.signal.aborted) return;
    if (!index) {
      const note = document.createElement('p'); note.className = 'map-navigation-error'; note.setAttribute('role','status');
      note.textContent = 'Location notes could not load. Reload to try again.'; panel.append(note); return;
    }
    regions.forEach((region,i) => { hotspots[i].dataset.description = region.description || index.destinations[region.href] || hotspots[i].dataset.description; });
    (index.maps[mapId] || []).forEach(point => makeHotspot(point, point.description, true));
    updateHotspotViews();
  });
  document.querySelectorAll('[data-map-view]').forEach(button=>button.addEventListener('click',()=>{
    mapView=button.dataset.mapView;
    updateHotspotViews();
    tilePath=`assets/maps/justitian-${mapView === 'underground' ? 'underground' : 'city'}`;
    activeTiles.forEach(tile=>tile.remove());activeTiles.clear();
    image.src=`${tilePath}/preview.webp`;
    image.alt=`Justitian ${mapView} map, 2598 AD`;
    document.querySelectorAll('[data-map-view]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
    document.querySelector('.map-opacity').hidden=mapView!=='factions';
    paint();
  }));
  document.querySelector('#faction-opacity')?.addEventListener('input',event=>{
    factionLayer.style.opacity=Number(event.target.value)/100;
    document.querySelector('#faction-opacity-value').textContent=`${event.target.value}%`;
  });
  function saveView() {
    if(!ready)return;
    try {sessionStorage.setItem(stateKey,JSON.stringify({scale,cx:(viewport.clientWidth/2-x)/scale/mapWidth,cy:(viewport.clientHeight/2-y)/scale/mapHeight}));} catch {}
  }
  function restoreView() {
    if(!ready)return;
    try {
      const saved=JSON.parse(sessionStorage.getItem(stateKey));
      if(!saved || ![saved.scale,saved.cx,saved.cy].every(Number.isFinite))return;
      scale=clamp(saved.scale,minimum,maximum);
      x=viewport.clientWidth/2-saved.cx*mapWidth*scale;
      y=viewport.clientHeight/2-saved.cy*mapHeight*scale;
      paint();
    } catch {}
  }
  window.addEventListener('pagehide',saveView,{signal:lifetime.signal});
  window.addEventListener('pageshow',event=>{if(event.persisted)restoreView();},{signal:lifetime.signal});
  disposeMap=()=>{saveView();hideTooltip();lifetime.abort();resizeObserver.disconnect();};
  function loaded(){if(ready)return;ready=true;loading.hidden=true;fit();restoreView();}
  image.addEventListener('load',loaded);
  image.addEventListener('error',()=>{loading.textContent='The map could not load. Please reload the page.';});
  if(image.complete&&image.naturalWidth)loaded();else{zoomIn.disabled=true;zoomOut.disabled=true;}
  }
  initMap();
})();


