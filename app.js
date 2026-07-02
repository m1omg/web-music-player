'use strict';

/* =========================================================================
   Prehrávač hudby — Web Audio API
   - 12-pásmový ekvalizér (BiquadFilterNode, peaking)
   - vizualizátor so 4 režimami (bars / scope / radial / particles)
   - playlist s drag & drop, shuffle, repeat
   ========================================================================= */

/* ----------------------------- Konštanty -------------------------------- */

// 12 stredných frekvencií (Hz), logaritmicky naprieč 30 Hz – 16 kHz
const EQ_FREQUENCIES = [30, 60, 120, 250, 500, 1000, 2000, 4000, 6000, 8000, 12000, 16000];
const EQ_LABELS = ['30', '60', '120', '250', '500', '1k', '2k', '4k', '6k', '8k', '12k', '16k'];
const EQ_MIN_DB = -12;
const EQ_MAX_DB = 12;

// Presety = pole 12 hodnôt zisku (dB), poradie zodpovedá EQ_FREQUENCIES
const EQ_PRESETS = {
  'Flat':         [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Rock':         [5, 4, 3, 1, -1, -1, 1, 3, 4, 4, 4, 4],
  'Pop':          [-1, 0, 1, 3, 4, 4, 2, 0, -1, -1, -1, -1],
  'Jazz':         [4, 3, 1, 2, -1, -1, 0, 1, 2, 3, 3, 3],
  'Klasika':      [4, 3, 2, 1, -1, -2, -1, 1, 2, 3, 3, 4],
  'Bass Boost':   [8, 7, 5, 3, 1, 0, 0, 0, 0, 0, 0, 0],
  'Treble Boost': [0, 0, 0, 0, 0, 0, 1, 2, 4, 5, 6, 7],
  'Vokál':        [-2, -2, -1, 1, 3, 4, 4, 3, 1, 0, -1, -2],
};

const STORAGE_KEY = 'webplayer.settings.v1';

/* ------------------------------- Stav ----------------------------------- */

const state = {
  playlist: [],          // { id, name, url }
  currentId: null,       // id práve načítanej skladby
  shuffle: false,
  repeat: 'off',         // 'off' | 'all' | 'one'
  vizMode: 'bars',
  history: [],           // zásobník id-čiek pre tlačidlo „predošlá“
  eqGains: EQ_PRESETS['Flat'].slice(),
  volume: 1,
  nextId: 1,
};

/* ------------------------- Referencie na DOM ---------------------------- */

const audio = document.getElementById('audio');
const els = {
  playBtn: document.getElementById('playBtn'),
  prevBtn: document.getElementById('prevBtn'),
  nextBtn: document.getElementById('nextBtn'),
  shuffleBtn: document.getElementById('shuffleBtn'),
  repeatBtn: document.getElementById('repeatBtn'),
  seek: document.getElementById('seek'),
  curTime: document.getElementById('curTime'),
  durTime: document.getElementById('durTime'),
  volume: document.getElementById('volume'),
  volIcon: document.getElementById('volIcon'),
  trackTitle: document.getElementById('trackTitle'),
  eqBands: document.getElementById('eqBands'),
  presetSelect: document.getElementById('presetSelect'),
  eqReset: document.getElementById('eqReset'),
  vizCanvas: document.getElementById('viz'),
  vizModes: document.getElementById('vizModes'),
  playlist: document.getElementById('playlist'),
  plCount: document.getElementById('plCount'),
  fileInput: document.getElementById('fileInput'),
  addBtn: document.getElementById('addBtn'),
  clearBtn: document.getElementById('clearBtn'),
  dropzone: document.getElementById('dropzone'),
  statusMsg: document.getElementById('statusMsg'),
};

/* -------------------------- Audio engine -------------------------------- */

const engine = {
  ctx: null,
  source: null,
  filters: [],   // 12× BiquadFilterNode
  masterGain: null,
  analyser: null,
  freqData: null,
  timeData: null,
};

// Graf sa vytvorí lenivo (až pri prvom prehrávaní) — a len raz.
function ensureAudioGraph() {
  if (engine.ctx) return;

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  engine.ctx = new AudioCtx();
  engine.source = engine.ctx.createMediaElementSource(audio);

  // 12 peaking filtrov, sériovo zapojených
  engine.filters = EQ_FREQUENCIES.map((freq, i) => {
    const f = engine.ctx.createBiquadFilter();
    f.type = 'peaking';
    f.frequency.value = freq;
    f.Q.value = 1.4;
    f.gain.value = state.eqGains[i];
    return f;
  });

  engine.masterGain = engine.ctx.createGain();
  engine.masterGain.gain.value = 1; // hlasitosť riešime cez audio.volume

  engine.analyser = engine.ctx.createAnalyser();
  engine.analyser.fftSize = 2048;
  engine.analyser.smoothingTimeConstant = 0.8;
  engine.freqData = new Uint8Array(engine.analyser.frequencyBinCount);
  engine.timeData = new Uint8Array(engine.analyser.fftSize);

  // source → f0 → f1 → … → f11 → masterGain → analyser → destination
  let node = engine.source;
  for (const f of engine.filters) {
    node.connect(f);
    node = f;
  }
  node.connect(engine.masterGain);
  engine.masterGain.connect(engine.analyser);
  engine.analyser.connect(engine.ctx.destination);
}

/* ----------------------------- Ekvalizér -------------------------------- */

function buildEqUI() {
  els.eqBands.innerHTML = '';
  EQ_FREQUENCIES.forEach((freq, i) => {
    const band = document.createElement('div');
    band.className = 'eq-band';

    const gainLabel = document.createElement('span');
    gainLabel.className = 'eq-gain';
    gainLabel.textContent = formatGain(state.eqGains[i]);

    const sliderWrap = document.createElement('div');
    sliderWrap.className = 'eq-slider-wrap';

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'eq-slider';
    slider.min = String(EQ_MIN_DB);
    slider.max = String(EQ_MAX_DB);
    slider.step = '1';
    slider.value = String(state.eqGains[i]);
    slider.setAttribute('aria-label', `${EQ_LABELS[i]} Hz`);
    slider.setAttribute('orient', 'vertical'); // Firefox: zvislá orientácia

    slider.addEventListener('input', () => {
      const val = Number(slider.value);
      state.eqGains[i] = val;
      gainLabel.textContent = formatGain(val);
      if (engine.filters[i]) engine.filters[i].gain.value = val;
      matchPreset();
      saveSettings();
    });
    // Dvojklik na slider = vynuluje dané pásmo (0 dB)
    slider.addEventListener('dblclick', () => {
      slider.value = '0';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });

    sliderWrap.appendChild(slider);

    const freqLabel = document.createElement('span');
    freqLabel.className = 'eq-freq';
    freqLabel.textContent = EQ_LABELS[i];

    band.append(gainLabel, sliderWrap, freqLabel);
    els.eqBands.appendChild(band);
  });
}

function formatGain(v) {
  return (v > 0 ? '+' : '') + v;
}

function buildPresetOptions() {
  const opts = ['— Preset —', ...Object.keys(EQ_PRESETS)];
  els.presetSelect.innerHTML = '';
  opts.forEach((name, idx) => {
    const o = document.createElement('option');
    o.value = idx === 0 ? '' : name;
    o.textContent = name;
    els.presetSelect.appendChild(o);
  });
}

function applyPreset(name) {
  const gains = EQ_PRESETS[name];
  if (!gains) return;
  state.eqGains = gains.slice();
  syncEqToUI();
  saveSettings();
}

// Zosúladí posuvníky + filtre so state.eqGains
function syncEqToUI() {
  const sliders = els.eqBands.querySelectorAll('.eq-slider');
  const labels = els.eqBands.querySelectorAll('.eq-gain');
  state.eqGains.forEach((val, i) => {
    if (sliders[i]) sliders[i].value = String(val);
    if (labels[i]) labels[i].textContent = formatGain(val);
    if (engine.filters[i]) engine.filters[i].gain.value = val;
  });
  matchPreset();
}

// Ak sa aktuálne zisky presne zhodujú s presetom, vyber ho v dropdowne
function matchPreset() {
  let matched = '';
  for (const [name, gains] of Object.entries(EQ_PRESETS)) {
    if (gains.every((g, i) => g === state.eqGains[i])) { matched = name; break; }
  }
  els.presetSelect.value = matched;
}

/* ------------------------------ Playlist -------------------------------- */

const ALLOWED_EXT = /\.(mp3|m4a|wav|ogg|oga|aac|flac|opus)$/i;

function addFiles(fileList) {
  const files = Array.from(fileList).filter(f =>
    f.type.startsWith('audio/') || ALLOWED_EXT.test(f.name));

  if (files.length === 0) {
    showStatus('Žiadne podporované audio súbory.', true);
    return;
  }

  const wasEmpty = state.playlist.length === 0;
  for (const file of files) {
    state.playlist.push({
      id: state.nextId++,
      name: file.name.replace(/\.[^.]+$/, ''),
      url: URL.createObjectURL(file),
    });
  }
  renderPlaylist();
  showStatus('');

  // Ak sme predtým nič nemali, načítaj (ale neprehrávaj) prvú skladbu
  if (wasEmpty) loadTrack(state.playlist[0].id, { autoplay: false });
}

function renderPlaylist() {
  els.playlist.innerHTML = '';
  els.plCount.textContent = `(${state.playlist.length})`;

  state.playlist.forEach((track, index) => {
    const li = document.createElement('li');
    li.className = 'pl-item' + (track.id === state.currentId ? ' is-active' : '');
    li.draggable = true;
    li.dataset.id = String(track.id);

    li.innerHTML = `
      <span class="pl-handle" title="Presuň">⠿</span>
      <span class="pl-index">${index + 1}</span>
      <span class="pl-name"></span>
      <span class="pl-eq">🔊</span>
      <button class="pl-remove" title="Odstrániť">✕</button>`;
    li.querySelector('.pl-name').textContent = track.name;

    li.addEventListener('click', (e) => {
      if (e.target.closest('.pl-remove')) return;
      loadTrack(track.id, { autoplay: true });
    });
    li.querySelector('.pl-remove').addEventListener('click', (e) => {
      e.stopPropagation();
      removeTrack(track.id);
    });

    attachDragHandlers(li);
    els.playlist.appendChild(li);
  });
}

function removeTrack(id) {
  const idx = state.playlist.findIndex(t => t.id === id);
  if (idx === -1) return;

  const [removed] = state.playlist.splice(idx, 1);
  URL.revokeObjectURL(removed.url);
  state.history = state.history.filter(h => h !== id);

  if (id === state.currentId) {
    // Ak sme zmazali práve prehrávanú skladbu, presuň sa na najbližšiu
    const wasPlaying = !audio.paused;
    audio.pause();
    if (state.playlist.length > 0) {
      const nextTrack = state.playlist[Math.min(idx, state.playlist.length - 1)];
      loadTrack(nextTrack.id, { autoplay: wasPlaying, record: false });
    } else {
      state.currentId = null;
      audio.removeAttribute('src');
      audio.load();
      els.trackTitle.textContent = 'Žiadna skladba — pridaj súbory nižšie';
      updatePlayButton();
    }
  }
  renderPlaylist();
}

function clearPlaylist() {
  audio.pause();
  state.playlist.forEach(t => URL.revokeObjectURL(t.url));
  state.playlist = [];
  state.history = [];
  state.currentId = null;
  audio.removeAttribute('src');
  audio.load();
  els.trackTitle.textContent = 'Žiadna skladba — pridaj súbory nižšie';
  els.seek.value = '0';
  els.curTime.textContent = '0:00';
  els.durTime.textContent = '0:00';
  updatePlayButton();
  renderPlaylist();
}

function indexOfId(id) {
  return state.playlist.findIndex(t => t.id === id);
}

function loadTrack(id, { autoplay = true, record = true } = {}) {
  const track = state.playlist.find(t => t.id === id);
  if (!track) return;

  if (record && state.currentId !== null && state.currentId !== id) {
    state.history.push(state.currentId);
    if (state.history.length > 200) state.history.shift();
  }

  state.currentId = id;
  audio.src = track.url;
  els.trackTitle.textContent = track.name;
  renderPlaylist();

  if (autoplay) play();
  else audio.load();
}

/* --------------------------- Ovládanie ---------------------------------- */

function play() {
  if (state.currentId === null) {
    if (state.playlist.length === 0) return;
    loadTrack(state.playlist[0].id, { autoplay: false });
  }
  ensureAudioGraph();
  if (engine.ctx.state === 'suspended') engine.ctx.resume();
  audio.play().catch(err => showStatus('Nedá sa prehrať: ' + err.message, true));
}

function togglePlay() {
  if (audio.paused) play();
  else audio.pause();
}

function pickRandomOtherIndex() {
  const n = state.playlist.length;
  if (n <= 1) return 0;
  const cur = indexOfId(state.currentId);
  let r = cur;
  while (r === cur) r = Math.floor(Math.random() * n);
  return r;
}

// fromEnded=true → rešpektuje repeat 'off' (na konci zoznamu zastaví)
function playNext(fromEnded = false) {
  if (state.playlist.length === 0) return;

  let nextIndex;
  if (state.shuffle) {
    nextIndex = pickRandomOtherIndex();
  } else {
    const cur = indexOfId(state.currentId);
    nextIndex = cur + 1;
    if (nextIndex >= state.playlist.length) {
      if (fromEnded && state.repeat === 'off') {
        updatePlayButton();
        return; // koniec playlistu
      }
      nextIndex = 0; // wrap
    }
  }
  loadTrack(state.playlist[nextIndex].id, { autoplay: true });
}

function playPrev() {
  if (state.playlist.length === 0) return;

  // Do 3 s → skok späť na začiatok aktuálnej skladby
  if (audio.currentTime > 3) {
    audio.currentTime = 0;
    return;
  }
  // Použi históriu (dôležité pri shuffle), inak predošlý index
  if (state.history.length > 0) {
    const prevId = state.history.pop();
    if (indexOfId(prevId) !== -1) {
      loadTrack(prevId, { autoplay: true, record: false });
      return;
    }
  }
  const cur = indexOfId(state.currentId);
  const prevIndex = (cur - 1 + state.playlist.length) % state.playlist.length;
  loadTrack(state.playlist[prevIndex].id, { autoplay: true, record: false });
}

function updatePlayButton() {
  els.playBtn.textContent = audio.paused ? '▶' : '⏸';
}

function setVolume(v) {
  state.volume = v;
  audio.volume = v;
  els.volIcon.textContent = v === 0 ? '🔇' : v < 0.5 ? '🔉' : '🔊';
  saveSettings();
}

function cycleRepeat() {
  state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
  els.repeatBtn.dataset.mode = state.repeat;
  els.repeatBtn.classList.toggle('is-active', state.repeat !== 'off');
  els.repeatBtn.textContent = state.repeat === 'one' ? '🔂' : '🔁';
  els.repeatBtn.title = 'Opakovanie: ' + { off: 'vypnuté', all: 'celý playlist', one: 'jedna skladba' }[state.repeat];
  saveSettings();
}

function toggleShuffle() {
  state.shuffle = !state.shuffle;
  els.shuffleBtn.classList.toggle('is-active', state.shuffle);
  els.shuffleBtn.setAttribute('aria-pressed', String(state.shuffle));
  saveSettings();
}

function formatTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/* --------------------- Drag & drop v playliste -------------------------- */

let dragSrcId = null;

function attachDragHandlers(li) {
  li.addEventListener('dragstart', (e) => {
    dragSrcId = Number(li.dataset.id);
    li.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
  });
  li.addEventListener('dragend', () => {
    dragSrcId = null;
    li.classList.remove('dragging');
    els.playlist.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
  });
  li.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    li.classList.add('drag-over');
  });
  li.addEventListener('dragleave', () => li.classList.remove('drag-over'));
  li.addEventListener('drop', (e) => {
    e.preventDefault();
    li.classList.remove('drag-over');
    const targetId = Number(li.dataset.id);
    reorder(dragSrcId, targetId);
  });
}

function reorder(srcId, targetId) {
  if (srcId == null || srcId === targetId) return;
  const from = indexOfId(srcId);
  const to = indexOfId(targetId);
  if (from === -1 || to === -1) return;
  const [moved] = state.playlist.splice(from, 1);
  state.playlist.splice(to, 0, moved);
  renderPlaylist();
}

/* ----------------------------- Vizualizátor ----------------------------- */

const viz = {
  ctx: null,
  W: 0,
  H: 0,
  dpr: 1,
  particles: [],
};

function setupCanvas() {
  viz.ctx = els.vizCanvas.getContext('2d');
  resizeCanvas();
  const ro = new ResizeObserver(resizeCanvas);
  ro.observe(els.vizCanvas);
}

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const rect = els.vizCanvas.getBoundingClientRect();
  viz.dpr = dpr;
  viz.W = rect.width;
  viz.H = rect.height;
  els.vizCanvas.width = Math.max(1, Math.round(rect.width * dpr));
  els.vizCanvas.height = Math.max(1, Math.round(rect.height * dpr));
  viz.ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // kreslíme v CSS pixeloch
  initParticles();
}

function setVizMode(mode) {
  state.vizMode = mode;
  els.vizModes.querySelectorAll('.viz-mode').forEach(b =>
    b.classList.toggle('is-active', b.dataset.mode === mode));
  saveSettings();
}

function vizLoop() {
  requestAnimationFrame(vizLoop);
  const c = viz.ctx;
  if (!c) return;

  // Pozadie
  c.clearRect(0, 0, viz.W, viz.H);

  const active = engine.analyser && !audio.paused;
  if (engine.analyser) {
    engine.analyser.getByteFrequencyData(engine.freqData);
    engine.analyser.getByteTimeDomainData(engine.timeData);
  }

  switch (state.vizMode) {
    case 'scope':     drawScope(active); break;
    case 'radial':    drawRadial(active); break;
    case 'particles': drawParticles(active); break;
    case 'bars':
    default:          drawBars(active); break;
  }
}

function accentGradient(x0, y0, x1, y1) {
  const g = viz.ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, '#22e0c8');
  g.addColorStop(0.5, '#7c6cff');
  g.addColorStop(1, '#ff5d9e');
  return g;
}

function drawBars(active) {
  const c = viz.ctx;
  const barCount = 64;
  const usable = engine.freqData ? Math.floor(engine.freqData.length * 0.72) : barCount;
  const gap = 2;
  const barW = (viz.W - gap * (barCount - 1)) / barCount;
  c.fillStyle = accentGradient(0, viz.H, 0, 0);

  for (let i = 0; i < barCount; i++) {
    // pseudo-logaritmické mapovanie na frekvenčné biny
    const t = i / barCount;
    const bin = Math.floor(Math.pow(t, 1.6) * usable);
    const v = active && engine.freqData ? engine.freqData[bin] / 255 : 0;
    const h = Math.max(2, v * viz.H * 0.95);
    const x = i * (barW + gap);
    c.fillRect(x, viz.H - h, barW, h);
  }
}

function drawScope(active) {
  const c = viz.ctx;
  c.lineWidth = 2;
  c.strokeStyle = accentGradient(0, 0, viz.W, 0);
  c.beginPath();
  const data = engine.timeData;
  if (active && data) {
    const step = viz.W / data.length;
    for (let i = 0; i < data.length; i++) {
      const y = (data[i] / 255) * viz.H;
      const x = i * step;
      i === 0 ? c.moveTo(x, y) : c.lineTo(x, y);
    }
  } else {
    c.moveTo(0, viz.H / 2);
    c.lineTo(viz.W, viz.H / 2);
  }
  c.stroke();
}

function drawRadial(active) {
  const c = viz.ctx;
  const cx = viz.W / 2;
  const cy = viz.H / 2;
  const baseR = Math.min(viz.W, viz.H) * 0.22;
  const bars = 96;
  const data = engine.freqData;
  const usable = data ? Math.floor(data.length * 0.6) : bars;

  c.save();
  c.translate(cx, cy);
  c.lineWidth = Math.max(2, (2 * Math.PI * baseR) / bars * 0.5);
  c.lineCap = 'round';

  for (let i = 0; i < bars; i++) {
    const bin = Math.floor((i / bars) * usable);
    const v = active && data ? data[bin] / 255 : 0.04;
    const len = v * baseR * 1.5;
    const ang = (i / bars) * Math.PI * 2 - Math.PI / 2;
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const hue = 170 + (i / bars) * 160;
    c.strokeStyle = `hsl(${hue}, 85%, ${45 + v * 25}%)`;
    c.beginPath();
    c.moveTo(cos * baseR, sin * baseR);
    c.lineTo(cos * (baseR + len), sin * (baseR + len));
    c.stroke();
  }

  // stredový prstenec
  c.strokeStyle = 'rgba(124,108,255,0.35)';
  c.lineWidth = 1.5;
  c.beginPath();
  c.arc(0, 0, baseR - 4, 0, Math.PI * 2);
  c.stroke();
  c.restore();
}

function initParticles() {
  const count = Math.round(Math.min(120, Math.max(40, (viz.W * viz.H) / 6000)));
  viz.particles = [];
  for (let i = 0; i < count; i++) {
    viz.particles.push(spawnParticle());
  }
}

function spawnParticle() {
  return {
    x: Math.random() * viz.W,
    y: Math.random() * viz.H,
    vx: (Math.random() - 0.5) * 0.4,
    vy: (Math.random() - 0.5) * 0.4,
    r: 1 + Math.random() * 2,
    hue: 160 + Math.random() * 160,
  };
}

function drawParticles(active) {
  const c = viz.ctx;
  const data = engine.freqData;

  // energia basov a celková hlasitosť
  let bass = 0, total = 0;
  if (active && data) {
    for (let i = 0; i < 12; i++) bass += data[i];
    bass /= 12 * 255;
    for (let i = 0; i < data.length; i++) total += data[i];
    total /= data.length * 255;
  }
  const boost = 0.3 + bass * 4;

  for (const p of viz.particles) {
    p.x += p.vx * boost;
    p.y += p.vy * boost;

    // odraz od okrajov
    if (p.x < 0) p.x += viz.W;
    if (p.x > viz.W) p.x -= viz.W;
    if (p.y < 0) p.y += viz.H;
    if (p.y > viz.H) p.y -= viz.H;

    const size = p.r * (1 + total * 3);
    const alpha = 0.35 + Math.min(0.6, total * 1.5);
    c.beginPath();
    c.fillStyle = `hsla(${p.hue}, 85%, 62%, ${alpha})`;
    c.arc(p.x, p.y, size, 0, Math.PI * 2);
    c.fill();
  }
}

/* ---------------------------- localStorage ------------------------------ */

function saveSettings() {
  try {
    const data = {
      eqGains: state.eqGains,
      volume: state.volume,
      vizMode: state.vizMode,
      shuffle: state.shuffle,
      repeat: state.repeat,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (_) { /* ignoruj (napr. privátny režim) */ }
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (Array.isArray(data.eqGains) && data.eqGains.length === 12) {
      state.eqGains = data.eqGains.map(v => clamp(Number(v) || 0, EQ_MIN_DB, EQ_MAX_DB));
    }
    if (typeof data.volume === 'number') state.volume = clamp(data.volume, 0, 1);
    if (typeof data.vizMode === 'string') state.vizMode = data.vizMode;
    if (typeof data.shuffle === 'boolean') state.shuffle = data.shuffle;
    if (['off', 'all', 'one'].includes(data.repeat)) state.repeat = data.repeat;
  } catch (_) { /* ignoruj */ }
}

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

/* ------------------------------- Utils ---------------------------------- */

let statusTimer = null;
function showStatus(msg, isError = false) {
  els.statusMsg.textContent = msg;
  els.statusMsg.style.color = isError ? 'var(--danger)' : 'var(--muted)';
  clearTimeout(statusTimer);
  if (msg) statusTimer = setTimeout(() => { els.statusMsg.textContent = ''; }, 6000);
}

/* ---------------------------- Event wiring ------------------------------ */

function bindEvents() {
  // Prehrávanie
  els.playBtn.addEventListener('click', togglePlay);
  els.nextBtn.addEventListener('click', () => playNext(false));
  els.prevBtn.addEventListener('click', playPrev);
  els.shuffleBtn.addEventListener('click', toggleShuffle);
  els.repeatBtn.addEventListener('click', cycleRepeat);

  // Audio element
  audio.addEventListener('play', updatePlayButton);
  audio.addEventListener('pause', updatePlayButton);
  audio.addEventListener('ended', () => {
    if (state.repeat === 'one') {
      audio.currentTime = 0;
      play();
    } else {
      playNext(true);
    }
  });
  audio.addEventListener('loadedmetadata', () => {
    els.durTime.textContent = formatTime(audio.duration);
  });
  audio.addEventListener('timeupdate', () => {
    els.curTime.textContent = formatTime(audio.currentTime);
    if (audio.duration) {
      els.seek.value = String(Math.round((audio.currentTime / audio.duration) * 1000));
    }
  });
  audio.addEventListener('error', () => {
    // Ignoruj „error“ vyvolaný vyprázdnením src (clear / odstránenie poslednej skladby)
    if (state.currentId === null || !audio.getAttribute('src')) return;
    const track = state.playlist.find(t => t.id === state.currentId);
    const name = track ? track.name : 'skladbu';
    showStatus(`Nepodarilo sa prehrať „${name}“ — formát možno tento prehliadač nepodporuje.`, true);
  });

  // Seek
  els.seek.addEventListener('input', () => {
    if (audio.duration) {
      audio.currentTime = (Number(els.seek.value) / 1000) * audio.duration;
    }
  });

  // Hlasitosť
  els.volume.addEventListener('input', () => setVolume(Number(els.volume.value)));

  // EQ preset + reset
  els.presetSelect.addEventListener('change', () => {
    if (els.presetSelect.value) applyPreset(els.presetSelect.value);
  });
  els.eqReset.addEventListener('click', () => applyPreset('Flat'));

  // Vizualizátor
  els.vizModes.querySelectorAll('.viz-mode').forEach(btn => {
    btn.addEventListener('click', () => setVizMode(btn.dataset.mode));
  });

  // Súbory
  els.addBtn.addEventListener('click', () => els.fileInput.click());
  els.fileInput.addEventListener('change', () => {
    addFiles(els.fileInput.files);
    els.fileInput.value = '';
  });
  els.clearBtn.addEventListener('click', clearPlaylist);

  // Drag & drop súborov do drop-zóny (a celého dokumentu)
  ['dragenter', 'dragover'].forEach(evt =>
    els.dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.dropzone.classList.add('dragover');
    }));
  ['dragleave', 'drop'].forEach(evt =>
    els.dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.dropzone.classList.remove('dragover');
    }));
  els.dropzone.addEventListener('drop', (e) => {
    if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  });
  // Zabráň, aby prehliadač otvoril súbor pri pustení mimo drop-zóny
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  // Klávesové skratky
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, select, textarea, button')) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (e.code === 'ArrowRight' && e.shiftKey) playNext(false);
    else if (e.code === 'ArrowLeft' && e.shiftKey) playPrev();
  });
}

/* ------------------------------- Init ----------------------------------- */

function applyLoadedSettings() {
  // Hlasitosť
  els.volume.value = String(state.volume);
  setVolume(state.volume);
  // Vizualizátor
  setVizMode(state.vizMode);
  // Shuffle
  els.shuffleBtn.classList.toggle('is-active', state.shuffle);
  els.shuffleBtn.setAttribute('aria-pressed', String(state.shuffle));
  // Repeat (nastav priamo, cycleRepeat by ho posunul)
  els.repeatBtn.dataset.mode = state.repeat;
  els.repeatBtn.classList.toggle('is-active', state.repeat !== 'off');
  els.repeatBtn.textContent = state.repeat === 'one' ? '🔂' : '🔁';
}

function init() {
  loadSettings();
  buildPresetOptions();
  buildEqUI();
  matchPreset();
  setupCanvas();
  applyLoadedSettings();
  bindEvents();
  updatePlayButton();
  requestAnimationFrame(vizLoop);
}

init();
