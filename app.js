(() => {
  const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
  const ed = $('#editor'), ctx = ed.getContext('2d');
  const out = document.createElement('canvas'); out.width = out.height = 512;
  const octx = out.getContext('2d');
  const MARGIN = 0.08; // editor frame inset, so you can see what's cropped away
  // Prefs key is versioned so changed defaults aren't masked by older saved settings
  const KEY_IMG = 'avatar-check:img', KEY_PREFS = 'avatar-check:prefs:v2';
  try { localStorage.removeItem('avatar-check:prefs'); } catch(e){}

  const st = { img:null, w:0, h:0, z:1, px:0, py:0, shape:'circle', fill:'none', custom:'#2F5BEA',
               name:'Username', handle:'username', bio:'Your bio goes here ✨', mode:'dark', gray:false, square:false, grid:false, view:'preview', platform:'all' };

  const SIZES = [[16,'Browser tab'],[20,'Mentions'],[24,'Reactions'],[32,'Comments'],
                 [40,'Chat headers'],[48,'Notifications'],[64,'Contact cards'],[96,'Profile header'],[160,'Profile page']];
  $('#ladder').innerHTML = SIZES.map(([s,l]) =>
    `<figure><img data-av class="av" style="--s:${s}px" alt=""><figcaption><b>${s}px</b>${l}</figcaption></figure>`).join('');

  // ---------- drawing ----------
  function clampPos(){
    if (!st.img) return;
    const half = Math.min(st.w, st.h) / (2 * st.z);
    st.px = Math.min(Math.max(st.px, half), st.w - half);
    st.py = Math.min(Math.max(st.py, half), st.h - half);
  }
  function fillColor(){ return st.fill === 'custom' ? st.custom : st.fill; }
  function drawImg(c, S, F){
    const f = fillColor();
    if (f !== 'none'){ c.fillStyle = f; c.fillRect(0,0,S,S); }
    if (!st.img) return;
    const k = F / Math.min(st.w, st.h) * st.z;
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    c.drawImage(st.img, S/2 - st.px*k, S/2 - st.py*k, st.w*k, st.h*k);
  }
  function shapePath(c, x, y, s, shape){
    if (shape === 'circle'){ c.moveTo(x+s, y+s/2); c.arc(x+s/2, y+s/2, s/2, 0, Math.PI*2); }
    else if (shape === 'rounded'){
      const r = s * .22;
      c.moveTo(x+r, y); c.arcTo(x+s, y, x+s, y+s, r); c.arcTo(x+s, y+s, x, y+s, r);
      c.arcTo(x, y+s, x, y, r); c.arcTo(x, y, x+s, y, r); c.closePath();
    } else c.rect(x, y, s, s);
  }
  function drawEditor(){
    const S = ed.width; if (!S) return;
    ctx.clearRect(0,0,S,S);
    const m = S * MARGIN, F = S - 2*m;
    drawImg(ctx, S, F);
    const shape = st.square ? 'square' : st.shape;
    ctx.beginPath(); ctx.rect(0,0,S,S); shapePath(ctx, m, m, F, shape);
    ctx.fillStyle = 'rgba(12,16,28,.58)'; ctx.fill('evenodd');
    if (st.grid) drawGrid(m, F, shape);
    ctx.beginPath(); shapePath(ctx, m, m, F, shape);
    ctx.lineWidth = Math.max(1.5, S/260); ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.stroke();
  }
  // Rule-of-thirds lines plus dashed centre lines, clipped to the crop shape
  function drawGrid(m, F, shape){
    const line = (x1, y1, x2, y2) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
    ctx.save();
    ctx.beginPath(); shapePath(ctx, m, m, F, shape); ctx.clip();
    ctx.lineWidth = Math.max(1, ed.width/400);
    ctx.strokeStyle = 'rgba(255,255,255,.6)';
    for (const t of [1/3, 2/3]){ line(m + F*t, m, m + F*t, m + F); line(m, m + F*t, m + F, m + F*t); }
    ctx.setLineDash([ctx.lineWidth * 4, ctx.lineWidth * 4]);
    ctx.strokeStyle = 'rgba(255,255,255,.4)';
    line(m + F/2, m, m + F/2, m + F); line(m, m + F/2, m + F, m + F/2);
    ctx.restore();
  }

  let curUrl = null, busy = false, dirty = false, raf = 0;
  function renderOut(){
    if (busy){ dirty = true; return; }
    busy = true;
    octx.clearRect(0,0,512,512);
    drawImg(octx, 512, 512);
    out.toBlob(b => {
      busy = false;
      if (b){
        const u = URL.createObjectURL(b);
        $$('img[data-av]').forEach(i => i.src = u);
        if (curUrl) setTimeout((old => () => URL.revokeObjectURL(old))(curUrl), 500);
        curUrl = u;
      }
      if (dirty){ dirty = false; renderOut(); }
    }, 'image/png');
  }
  function update(){
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => { drawEditor(); renderOut(); });
    savePrefs();
  }

  new ResizeObserver(() => {
    const px = Math.round(ed.clientWidth * (window.devicePixelRatio || 1));
    if (px && ed.width !== px){ ed.width = ed.height = px; drawEditor(); }
  }).observe(ed);

  // ---------- persistence (this browser only) ----------
  let saveT = 0;
  function savePrefs(){
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      try {
        localStorage.setItem(KEY_PREFS, JSON.stringify({
          shape:st.shape, fill:st.fill, custom:st.custom, name:st.name, handle:st.handle, bio:st.bio, mode:st.mode, gray:st.gray, square:st.square, grid:st.grid, view:st.view, platform:st.platform }));
      } catch(e){}
    }, 300);
  }

  // Recent images live in IndexedDB because five photos won't fit in localStorage.
  // 'items' holds the light part (thumbnail, edit history), 'blobs' the original files, so saving an edit never rewrites a photo.
  const RECENT_MAX = 5;
  const items = [];             // { id, name, size, added, used, thumb, hist }
  const unsaved = new Map();    // id -> Blob, for images the browser refused to store
  let cur = null;               // the open item, or null for the sample
  const dbReady = new Promise((res, rej) => {
    const r = indexedDB.open('avatar-check', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('items', { keyPath:'id' }); r.result.createObjectStore('blobs'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  async function tx(mode, fn){
    const db = await dbReady;
    return new Promise((res, rej) => {
      const t = db.transaction(['items', 'blobs'], mode);
      const q = fn(t.objectStore('items'), t.objectStore('blobs'));
      t.oncomplete = () => res(q?.result); t.onerror = t.onabort = () => rej(t.error);
    });
  }
  const getBlob = async it => unsaved.get(it.id) || tx('readonly', (i, b) => b.get(it.id));
  function dropItem(it){
    items.splice(items.indexOf(it), 1); unsaved.delete(it.id);
    tx('readwrite', (i, b) => { i.delete(it.id); b.delete(it.id); }).catch(() => {});
  }
  function trimItems(){
    while (items.length > RECENT_MAX)
      dropItem(items.filter(i => i !== cur).reduce((a, b) => a.used < b.used ? a : b));
  }
  function saveCur(){
    if (!cur) return;
    const c = document.createElement('canvas'); c.width = c.height = 128;
    drawImg(c.getContext('2d'), 128, 128);
    cur.thumb = c.toDataURL('image/png');
    renderRecent();
    const it = cur;
    if (!unsaved.has(it.id)) tx('readwrite', i => { i.put(it); }).catch(() => {});
  }
  function renderRecent(){
    $('#recentWrap').hidden = !items.length;
    // Fixed newest-first order, so thumbnails don't jump around as you switch
    const sorted = [...items].sort((a, b) => b.added - a.added);
    const box = $('#recent');
    while (box.children.length > sorted.length) box.lastChild.remove();
    sorted.forEach((it, n) => {
      let b = box.children[n];
      if (!b){ b = document.createElement('button'); b.type = 'button'; b.append(new Image()); b.firstChild.alt = ''; box.append(b); }
      b.dataset.id = it.id; b.title = it.name;
      b.setAttribute('aria-label', `Open recent image ${n + 1}: ${it.name}`);
      if (it === cur) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
      if (b.firstChild.src !== it.thumb) b.firstChild.src = it.thumb;
    });
  }

  // ---------- loading ----------
  function showErr(msg){ const e = $('#err'); e.textContent = msg; e.hidden = !msg; }
  let loadSeq = 0, imgUrl = null; // loadSeq: only the latest request to open an image wins
  function decode(blob){
    return new Promise((res, rej) => {
      const im = new Image(), url = URL.createObjectURL(blob);
      im.onload = () => res({ im, url });
      im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('decode')); };
      im.src = url;
    });
  }
  // Puts a decoded image in the editor: with its saved history if it has one, otherwise with a fresh one
  function show({ im, url }, it, label, pos){
    flushPending(); // finish saving the outgoing image's last edit first
    if (imgUrl) URL.revokeObjectURL(imgUrl);
    imgUrl = url; cur = it;
    st.img = im; st.w = im.naturalWidth; st.h = im.naturalHeight;
    if (it) $('#hint').textContent = 'Drag to reposition. Pinch or scroll to zoom.';
    showErr('');
    if (it?.hist?.list.length){
      hist = it.hist; applySnap(hist.list[hist.i].s); renderHist(); saveCur();
    } else {
      st.z = pos?.z || 1; st.px = (pos?.fx ?? .5) * st.w; st.py = (pos?.fy ?? .5) * st.h;
      clampPos(); syncZoom(); resetHist(label); update();
    }
  }
  async function addItem(blob, name, label, seq, pos){
    let d;
    try { d = await decode(blob); }
    catch(e){ if (seq === loadSeq) showErr("That file couldn't be opened. Try a JPG, PNG or WebP."); return false; }
    if (seq !== loadSeq){ URL.revokeObjectURL(d.url); return false; }
    const now = Date.now();
    const it = { id:`${now}-${Math.random().toString(36).slice(2)}`, name, size:blob.size, added:now, used:now, thumb:'', hist:null };
    items.push(it); unsaved.set(it.id, blob);
    show(d, it, label, pos);
    trimItems(); renderRecent();
    try {
      await tx('readwrite', (i, b) => { i.put(it); b.put(blob, it.id); });
      unsaved.delete(it.id);
      if (it === cur) saveCur(); // catches edits made while the photo was being stored
      return true;
    } catch(e){
      if (it === cur) showErr("Your browser couldn't store this image, so it'll be gone after a reload.");
      return false;
    }
  }
  async function openItem(it, seq = ++loadSeq){
    if (it === cur) return showErr('');
    let d;
    try { d = await decode(await getBlob(it)); }
    catch(e){
      if (seq === loadSeq) showErr("That image couldn't be reopened. Choose it again to keep editing.");
      return;
    }
    if (seq !== loadSeq) return URL.revokeObjectURL(d.url);
    it.used = Date.now();
    show(d, it);
  }
  // Choosing a file that's already in the list goes back to it, edits included
  async function findSame(f){
    const near = items.filter(i => i.size === f.size); if (!near.length) return;
    const a = new Uint8Array(await f.arrayBuffer());
    for (const it of near){
      try {
        const b = new Uint8Array(await (await getBlob(it)).arrayBuffer());
        if (a.every((v, n) => v === b[n])) return it;
      } catch(e){}
    }
  }
  async function useFile(f){
    if (!f) return;
    if (f.type && !f.type.startsWith('image/')) return showErr('That file isn’t an image. Choose a JPG, PNG or WebP.');
    const seq = ++loadSeq;
    await itemsReady;
    const same = await findSame(f).catch(() => null);
    if (seq !== loadSeq) return;
    if (same) return openItem(same, seq);
    addItem(f, f.name || 'Pasted image', 'New Image', seq);
  }
  $('#recent').addEventListener('click', e => {
    const b = e.target.closest('button'), it = b && items.find(i => i.id === b.dataset.id);
    if (it) openItem(it);
  });
  function sample(){
    const c = document.createElement('canvas'); c.width = c.height = 800;
    const g = c.getContext('2d');
    const sky = g.createLinearGradient(0,0,0,800);
    sky.addColorStop(0,'#7FB3FF'); sky.addColorStop(1,'#FFD3A3');
    g.fillStyle = sky; g.fillRect(0,0,800,800);
    g.fillStyle = '#FFF3D1'; g.beginPath(); g.arc(520,300,120,0,Math.PI*2); g.fill();
    g.fillStyle = '#3D5A80'; g.beginPath();
    g.moveTo(0,620); g.lineTo(260,380); g.lineTo(470,600); g.lineTo(640,450); g.lineTo(800,590); g.lineTo(800,800); g.lineTo(0,800); g.fill();
    g.fillStyle = '#22324A'; g.beginPath();
    g.moveTo(0,720); g.quadraticCurveTo(400,600,800,700); g.lineTo(800,800); g.lineTo(0,800); g.fill();
    return c.toDataURL('image/png');
  }

  // ---------- gestures ----------
  const pts = new Map(); let pinch0 = null;
  const dist = () => { const [a,b] = [...pts.values()]; return Math.hypot(a.x-b.x, a.y-b.y) || 1; };
  function setZoom(z){ st.z = Math.min(6, Math.max(1, z)); syncZoom(); clampPos(); update(); }
  function syncZoom(){ $('#zoom').value = st.z; $('#zoomVal').textContent = st.z.toFixed(2) + '×'; }
  const zoomLabel = () => `Zoom ${st.z.toFixed(2)}×`;
  const scale = () => ed.clientWidth * (1 - 2*MARGIN) / Math.min(st.w, st.h) * st.z; // screen px per source px
  let gesture = null;
  ed.addEventListener('pointerdown', e => {
    ed.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, {x:e.clientX, y:e.clientY});
    if (pts.size === 2) pinch0 = { d:dist(), z:st.z };
  });
  ed.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId) || !st.img) return;
    const prev = pts.get(e.pointerId), cur = {x:e.clientX, y:e.clientY};
    pts.set(e.pointerId, cur);
    if (pts.size === 1){
      const k = scale();
      st.px -= (cur.x - prev.x) / k; st.py -= (cur.y - prev.y) / k;
      gesture ||= 'move';
      clampPos(); update();
    } else if (pts.size === 2 && pinch0){
      gesture = 'zoom';
      setZoom(pinch0.z * dist() / pinch0.d);
    }
  });
  const end = e => {
    pts.delete(e.pointerId); if (pts.size < 2) pinch0 = null;
    if (!pts.size && gesture){ record(gesture === 'zoom' ? zoomLabel() : 'Move'); gesture = null; }
  };
  ed.addEventListener('pointerup', end); ed.addEventListener('pointercancel', end);

  // Wheel and key presses come in bursts, so they're saved as one history step once they settle
  let settleT = 0, pending = null;
  const recordSoon = label => { clearTimeout(settleT); pending = label; settleT = setTimeout(flushPending, 400); };
  function flushPending(){
    clearTimeout(settleT);
    const label = pending; pending = null;
    if (label) record(label());
  }
  window.addEventListener('pagehide', flushPending);
  ed.addEventListener('wheel', e => {
    e.preventDefault(); setZoom(st.z * Math.exp(-e.deltaY * 0.002)); recordSoon(zoomLabel);
  }, {passive:false});
  ed.addEventListener('keydown', e => {
    if (!st.img || e.ctrlKey || e.metaKey || e.altKey) return;
    const step = (e.shiftKey ? 10 : 1) / scale();
    const moves = { ArrowLeft:[1,0], ArrowRight:[-1,0], ArrowUp:[0,1], ArrowDown:[0,-1] };
    if (moves[e.key]){
      e.preventDefault();
      st.px += moves[e.key][0] * step; st.py += moves[e.key][1] * step;
      clampPos(); update(); recordSoon(() => 'Nudge');
    } else if (['Equal','NumpadAdd','Minus','NumpadSubtract'].includes(e.code)){
      // Matched by key position: on most layouts "+" already needs Shift, so Shift can't mean "bigger step" here
      e.preventDefault();
      const zin = e.code === 'Equal' || e.code === 'NumpadAdd';
      setZoom(zin ? st.z * 1.01 : st.z / 1.01); recordSoon(zoomLabel);
    }
  });

  const drop = $('#drop');
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('dragging'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('dragging'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('dragging'); useFile(e.dataTransfer.files[0]); });
  window.addEventListener('paste', e => {
    const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
    if (item) useFile(item.getAsFile());
  });

  // ---------- controls ----------
  $('#file').addEventListener('change', e => { useFile(e.target.files[0]); e.target.value = ''; });
  $('#zoom').addEventListener('input', e => setZoom(+e.target.value));
  $('#zoom').addEventListener('change', () => record(zoomLabel()));
  $('#reset').addEventListener('click', () => {
    if (!st.img) return;
    st.z = 1; st.px = st.w/2; st.py = st.h/2; syncZoom(); update(); record('Recenter');
  });

  function syncSeg(id, val){ $$(`#${id} button`).forEach(b => b.setAttribute('aria-pressed', b.dataset.v === val)); }
  $('#shape').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    st.shape = b.dataset.v; syncSeg('shape', st.shape); $('#ladder').dataset.shape = st.shape; update();
    record(`Shape: ${b.textContent}`);
  });
  function syncFill(){
    $$('#fill .sw').forEach(b => b.setAttribute('aria-pressed',
      b.id === 'customWrap' ? st.fill === 'custom' : b.dataset.v === st.fill));
    $('#customWrap').style.background = st.custom;
  }
  $('#fill').addEventListener('click', e => {
    const b = e.target.closest('button.sw'); if (!b) return;
    st.fill = b.dataset.v; syncFill(); update();
    record(`Background: ${b.getAttribute('aria-label')}`);
  });
  $('#custom').addEventListener('input', e => { st.custom = e.target.value; st.fill = 'custom'; syncFill(); update(); });
  $('#custom').addEventListener('change', () => record(`Background: ${st.custom.toUpperCase()}`));

  function syncName(){
    $$('[data-name]').forEach(n => n.textContent = st.name.trim() || 'You');
    // A blank handle falls back to one made from the display name
    const handle = st.handle.replace(/^@+/, '').replace(/\s+/g, '')
      || st.name.toLowerCase().replace(/[^a-z0-9_.]/g, '') || 'you';
    $$('[data-handle]').forEach(n => n.textContent = handle);
  }
  $('#name').addEventListener('input', e => { st.name = e.target.value; syncName(); savePrefs(); });
  $('#handle').addEventListener('input', e => { st.handle = e.target.value; syncName(); savePrefs(); });

  function syncBio(){
    const bio = st.bio.trim();
    $$('[data-bio]').forEach(n => n.textContent = bio);
    $$('[data-bio-wrap]').forEach(w => w.hidden = !bio); // e.g. Discord hides "About Me" when empty
    $('#bioCount').textContent = `${st.bio.length}/150`;
  }
  $('#bio').addEventListener('input', e => { st.bio = e.target.value; syncBio(); savePrefs(); });

  // Sample messages. Each row is one conversation, so replies always fit; data-t="group.n" in the HTML picks the nth text
  const TEXTS = {
    dm: [
      ['love the new profile pic!', 'thank you!!', 'took forever to get the crop right 😅', 'worth it, looks great'],
      ['are we still on for saturday?', 'yes!!', 'I found a new coffee place we should try', 'perfect, send me the address'],
      ['how was the concert??', 'SO good', "I'll send you the videos when I'm home", 'please do, so jealous'],
      ['did you get home ok?', 'yep, just walked in', 'thanks for dinner, that was so fun', 'anytime! same place next month'],
      ['where did you get that jacket', 'thrifted it last week!', 'I can take you there sometime', "I'm free on sunday 👀"],
      ['happy birthday!! 🎂', 'aww thank you', 'come over later, there is way too much cake', 'on my way'],
    ],
    inbox: [
      ['Sent you a reel', 'see you there!', 'Liked a message'],
      ['wait, is this you?? 😂', 'Sent a photo', 'ok sounds good'],
      ['Replied to your story', 'haha no way', 'Sent a voice message'],
      ['are you free tomorrow?', 'thanks again!', 'Sent a post'],
      ['just landed!', 'let me check and get back to you', 'Reacted ❤️ to your message'],
    ],
    discord: [
      ['anyone up for ranked tonight?', "I'm in after 8"],
      ['movie night on friday?', 'only if I get to pick this time'],
      ['who broke the build', "it wasn't me this time, promise"],
      ['new patch notes are out', 'they finally fixed the lag'],
      ['what is everyone listening to?', 'same album on repeat all week'],
    ],
    x: [
      ['shipping the new homepage today 🚀', 'this looks so clean, congrats on the launch'],
      ['finally finished my first marathon', 'huge!! how are your legs feeling'],
      ['what should I read next?', 'anything by Ursula K. Le Guin, trust me'],
      ['made fresh pasta from scratch tonight', 'ok we need the recipe'],
      ['took the long way home for this sunset', 'wow, the colors in this are unreal'],
    ],
  };
  const picked = {};
  function shuffleTexts(){
    for (const [k, sets] of Object.entries(TEXTS)){
      const others = sets.filter(s => s !== picked[k]); // never the same one twice in a row
      picked[k] = others[Math.floor(Math.random() * others.length)];
    }
    $$('[data-t]').forEach(n => { const [k, i] = n.dataset.t.split('.'); n.textContent = picked[k][i]; });
  }
  $('#shuffle').addEventListener('click', shuffleTexts);
  shuffleTexts();

  // Card tabs (e.g. Discord Chat/Profile, Instagram DMs Chat/Inbox): each switches panes inside its own card
  $('#stage').addEventListener('click', e => {
    const tab = e.target.closest('.mtabs button'); if (!tab) return;
    const card = tab.closest('.mock');
    card.querySelectorAll('.mtabs button').forEach(b => b.setAttribute('aria-selected', b === tab));
    card.querySelectorAll('[data-pane]').forEach(p => p.hidden = p.dataset.pane !== tab.dataset.tab);
  });

  // Platform filter: untagged cards (Real Sizes, Phone Notifications) always stay; each phone notification is tagged itself
  function syncPlatform(){
    syncSeg('platform', st.platform);
    $$('#stage [data-platform]').forEach(n => n.hidden = st.platform !== 'all' && n.dataset.platform !== st.platform);
  }
  $('#platform').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    st.platform = b.dataset.v; syncPlatform(); savePrefs();
  });

  $('#mode').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    st.mode = b.dataset.v; syncSeg('mode', st.mode); $('#stage').dataset.mode = st.mode; savePrefs();
  });
  // The canvas redraws at its new size on its own via the ResizeObserver
  function syncView(){ syncSeg('view', st.view); $('.layout').classList.toggle('focus', st.view === 'crop'); }
  $('#view').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.dataset.v === st.view) return;
    st.view = b.dataset.v; syncView(); savePrefs(); window.scrollTo(0, 0);
  });
  $('#gray').addEventListener('change', e => { st.gray = e.target.checked; $('#stage').classList.toggle('gray', st.gray); savePrefs(); });

  // ---------- full-screen viewer ----------
  // Opens from any of your avatars in the previews, keeping the shape it had where you clicked it
  const viewer = $('#viewer'), vImg = viewer.querySelector('img');
  $$('#stage img[data-av]').forEach(i => { i.tabIndex = 0; i.setAttribute('role', 'button'); i.setAttribute('aria-label', 'View profile picture full screen'); });
  function openViewer(from){
    const radius = getComputedStyle(from).borderRadius;
    vImg.style.borderRadius = radius.endsWith('%') ? radius : (parseFloat(radius) / from.offsetWidth * 100) + '%';
    viewer.classList.toggle('gray', st.gray);
    $('#viewerSize').textContent = `Opened from the ${from.offsetWidth}px preview`;
    viewer.showModal();
  }
  $('#stage').addEventListener('click', e => { const i = e.target.closest('img[data-av]'); if (i) openViewer(i); });
  $('#stage').addEventListener('keydown', e => {
    const i = e.target.closest('img[data-av]');
    if (i && (e.key === 'Enter' || e.key === ' ')){ e.preventDefault(); openViewer(i); }
  });
  // Clicking anywhere except the picture and caption closes it, like a photo viewer
  viewer.addEventListener('click', e => { if (e.target === viewer || e.target.id === 'viewerClose') viewer.close(); });

  function syncSquare(){
    $('#stage').classList.toggle('square', st.square);
    $('#ladder').dataset.shape = st.square ? 'square' : st.shape;
    $$('#shape button').forEach(b => b.disabled = st.square);
  }
  $('#square').addEventListener('change', e => {
    st.square = e.target.checked; syncSquare(); update();
    record(st.square ? 'Square Avatars On' : 'Square Avatars Off');
  });
  $('#grid').addEventListener('change', e => { st.grid = e.target.checked; drawEditor(); savePrefs(); });

  // ---------- history ----------
  // Each step snapshots everything that changes the cropped image; each image keeps its own history
  let hist = { list:[], i:-1 };
  const HIST_MAX = 60;
  const snap = () => ({ z:st.z, px:st.px, py:st.py, shape:st.shape, fill:st.fill, custom:st.custom, square:st.square });
  const same = (a, b) => Object.keys(a).every(k => a[k] === b[k]);
  function record(label){
    const s = snap(), last = hist.list[hist.i];
    if (last && same(last.s, s)) return;
    hist.list.splice(hist.i + 1);
    hist.list.push({ label, s });
    if (hist.list.length > HIST_MAX) hist.list.shift();
    hist.i = hist.list.length - 1;
    renderHist(); saveCur();
  }
  function resetHist(label){
    hist = { list:[], i:-1 };
    if (cur) cur.hist = hist;
    record(label);
  }
  function applySnap(s){
    Object.assign(st, s); clampPos();
    syncZoom(); syncSeg('shape', st.shape); $('#custom').value = st.custom; syncFill();
    $('#square').checked = st.square; syncSquare();
    update();
  }
  function goTo(i){
    if (i < 0 || i >= hist.list.length || i === hist.i) return;
    clearTimeout(settleT); pending = null;
    hist.i = i; applySnap(hist.list[i].s);
    renderHist(); saveCur();
  }
  function renderHist(){
    const L = $('#hist');
    // Newest step first; data-i keeps each row tied to its real position in the history
    L.innerHTML = hist.list.map((h, i) =>
      `<li${i > hist.i ? ' class="future"' : ''}><button type="button" data-i="${i}"${i === hist.i ? ' aria-current="step"' : ''}>${i + 1}. ${h.label}</button></li>`).reverse().join('');
    $('#undo').disabled = hist.i <= 0;
    $('#redo').disabled = hist.i >= hist.list.length - 1;
    const now = L.querySelector('[aria-current]');
    if (now) L.scrollTop = now.parentElement.offsetTop - L.clientHeight / 2;
  }
  $('#hist').addEventListener('click', e => { const b = e.target.closest('button'); if (b) goTo(+b.dataset.i); });
  $('#undo').addEventListener('click', () => goTo(hist.i - 1));
  $('#redo').addEventListener('click', () => goTo(hist.i + 1));
  window.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.target.matches('input[type=text], textarea')) return;
    const k = e.key.toLowerCase();
    if (k === 'z'){ e.preventDefault(); goTo(e.shiftKey ? hist.i + 1 : hist.i - 1); }
    else if (k === 'y'){ e.preventDefault(); goTo(hist.i + 1); }
  });

  // Export the crop at the source image's own resolution (capped), not the 512px preview
  $('#save').addEventListener('click', () => {
    if (!st.img) return;
    const size = Math.max(256, Math.min(2048, Math.round(Math.min(st.w, st.h) / st.z)));
    const c = document.createElement('canvas'); c.width = c.height = size;
    drawImg(c.getContext('2d'), size, size);
    c.toBlob(b => {
      if (!b) return showErr("Couldn't save the image. Try again.");
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b); a.download = `avatar-${size}px.png`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, 'image/png');
  });

  // ---------- init ----------
  let prefs = null, savedImg = null;
  try { prefs = JSON.parse(localStorage.getItem(KEY_PREFS) || 'null'); savedImg = localStorage.getItem(KEY_IMG); } catch(e){}
  if (prefs) Object.assign(st, {
    shape: prefs.shape || 'circle', fill: prefs.fill || 'none', custom: prefs.custom || st.custom,
    name: typeof prefs.name === 'string' ? prefs.name : st.name,
    handle: typeof prefs.handle === 'string' ? prefs.handle : st.handle,
    bio: typeof prefs.bio === 'string' ? prefs.bio : st.bio, mode: prefs.mode || 'dark', gray: !!prefs.gray, square: !!prefs.square, grid: !!prefs.grid, view: prefs.view === 'crop' ? 'crop' : 'preview',
    platform: ['instagram','discord','x'].includes(prefs.platform) ? prefs.platform : 'all' });

  $('#name').value = st.name; $('#handle').value = st.handle; syncName();
  $('#bio').value = st.bio; syncBio();
  syncSeg('shape', st.shape); $('#ladder').dataset.shape = st.shape;
  syncSeg('mode', st.mode); $('#stage').dataset.mode = st.mode;
  syncView(); syncPlatform();
  $('#gray').checked = st.gray; $('#stage').classList.toggle('gray', st.gray);
  $('#square').checked = st.square; syncSquare();
  $('#grid').checked = st.grid;
  $('#custom').value = st.custom; syncFill();

  const itemsReady = tx('readonly', i => i.getAll())
    .then(list => { items.push(...list); trimItems(); renderRecent(); }).catch(() => {});
  (async () => {
    const seq = ++loadSeq;
    await itemsReady;
    if (seq !== loadSeq) return;
    if (savedImg){
      // Older versions kept one image in localStorage: move it over, and only then delete the old copy
      const blob = await fetch(savedImg).then(r => r.blob()).catch(() => null);
      if (seq !== loadSeq) return;
      if (blob && await addItem(blob, 'Saved image', 'Start', seq, prefs)) try { localStorage.removeItem(KEY_IMG); } catch(e){}
    } else if (items.length) await openItem(items.reduce((a, b) => a.used > b.used ? a : b), seq);
    if (!st.img && seq === loadSeq){
      const d = await decode(await (await fetch(sample())).blob());
      if (seq === loadSeq) show(d, null, 'Start');
    }
  })();
})();
