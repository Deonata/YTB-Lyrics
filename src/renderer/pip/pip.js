'use strict';

/**
 * Renderer de la fenêtre PiP.
 *
 * Le Companion Server ne pousse la progression qu'environ une fois par seconde :
 * bien trop grossier pour un surlignage ligne par ligne. On maintient donc une
 * horloge locale (« ancre » + performance.now()) recalée en douceur à chaque
 * mise à jour, et on ne resynchronise brutalement qu'en cas de saut réel.
 */

const api = window.pip;

const el = {
  app: document.getElementById('app'),
  bar: document.getElementById('bar'),
  meta: document.getElementById('meta'),
  title: document.getElementById('title'),
  author: document.getElementById('author'),
  actions: document.getElementById('actions'),
  offsetGroup: document.getElementById('offset-group'),
  transport: document.getElementById('transport'),
  viewport: document.getElementById('viewport'),
  lines: document.getElementById('lines'),
  message: document.getElementById('message'),
  source: document.getElementById('source'),
  grip: document.getElementById('grip'),
  offsetLabel: document.getElementById('offset-label'),
  btnPlay: document.getElementById('btn-play'),
};

let settings = {
  opacity: 0.92,
  fontSize: 26,
  fontFamily: '"Segoe UI Variable Display", "Segoe UI", Inter, system-ui, sans-serif',
  fontWeight: 600,
  textAlign: 'left',
  accentColor: '#ff2e5b',
  textColor: '#ffffff',
  backgroundColor: '#0c0c10',
  dimOpacity: 0.32,
  cornerRadius: 14,
  frameStyle: 'fin',
  textGlow: false,
  snowIntensity: 'normale',
  showControls: true,
  showOffset: true,
  showTitle: true,
  showSource: true,
  clickThrough: false,
  syncKey: 's',
  offsetMs: 0,
  trackOffsetMs: 0,
};

let lyrics = { kind: 'none', lines: [], source: null, message: 'Connexion à YouTube Music…' };
let lineEls = [];
/** Un tableau de spans (un par mot) pour chaque ligne, parallèle à `lineEls`. */
let lineSpans = [];
/** Bornes temporelles des mots de la ligne courante : { starts: number[], ends: number[] }. */
let wordTiming = null;
let activeWordIndex = -2;

/**
 * Ancre d'horloge : le morceau était à `t` secondes à l'instant `at`
 * (performance.now). Pendant `slewFor` secondes l'horloge avance à `rate`, le
 * temps d'absorber un écart, puis reprend la vitesse normale.
 */
let anchor = null;

/** Au-delà, c'est un saut réel (seek, reprise) : on recale sec. */
const HARD_RESYNC_SECONDS = 1.2;
/** En deçà, l'écart est du bruit de mesure : on n'y touche pas. */
const DEADBAND_SECONDS = 0.03;
/** Part de l'écart corrigée à chaque mesure, qui filtre la gigue des sources. */
const CORRECTION_SHARE = 0.5;
/** Vitesse maximale de rattrapage : ±20 %, invisible sur un remplissage. */
const MAX_SLEW = 0.2;
let playing = false;
let duration = 0;
let syncVideoId = null;
let activeIndex = -2;
let status = { state: 'disconnected' };

// --- Économie de ressources ---
// `dirty` force un recalcul après un changement d'état ; sinon la boucle
// s'arrête net dès que l'horloge n'avance plus (pause, rien en lecture).
let rafId = 0;
let dirty = true;
let lastPlayhead = Number.NaN;
/** Dernière valeur écrite dans --p, pour ne pas réécrire un style identique. */
let lastPercent = -1;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------------------
// Horloge
// ---------------------------------------------------------------------------

/** Position brute dans le morceau, telle que rapportée par YTMDesktop. */
function rawTime() {
  if (!anchor) return 0;
  if (!playing) return anchor.t;
  const elapsed = (performance.now() - anchor.at) / 1000;
  const slewing = Math.min(elapsed, anchor.slewFor);
  return anchor.t + slewing * anchor.rate + (elapsed - slewing);
}

/** Position utilisée pour choisir la ligne, décalages utilisateur inclus. */
function playhead() {
  return rawTime() + (settings.offsetMs + settings.trackOffsetMs) / 1000;
}

// ---------------------------------------------------------------------------
// Rendu
// ---------------------------------------------------------------------------

/** Découpe une ligne en spans de mots ; les espaces restent de simples nœuds texte. */
function buildLine(line) {
  const p = document.createElement('p');
  p.className = line.text ? 'line' : 'line instrumental';
  const spans = [];

  const push = (text) => {
    const span = document.createElement('span');
    span.className = 'w';
    span.textContent = text;
    p.appendChild(span);
    spans.push(span);
  };

  if (!line.text && !(line.words && line.words.length > 0)) {
    if (lyrics.kind === 'plain') {
      p.className = 'line spacer';
      p.textContent = '\u00a0';
    } else {
      // Passage instrumental : des symboles traités comme des mots, pour qu'ils
      // se remplissent aussi (un pseudo-élément resterait hors du dégradé).
      for (let i = 0; i < 3; i++) {
        if (i > 0) p.appendChild(document.createTextNode(' '));
        push('♪');
      }
    }
  } else if (line.words && line.words.length > 0) {
    // Syllabes d'un même mot et japonais n'ont pas d'espace entre elles.
    line.words.forEach((word, i) => {
      push(word.text);
      if (i < line.words.length - 1 && word.space !== false) {
        p.appendChild(document.createTextNode(' '));
      }
    });
  } else {
    for (const part of line.text.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) p.appendChild(document.createTextNode(part));
      else push(part);
    }
  }

  if (line.romaji) {
    const sub = document.createElement('span');
    sub.className = 'romaji';
    sub.textContent = line.romaji;
    p.appendChild(sub);
  }

  return { p, spans };
}

function renderLines() {
  el.lines.replaceChildren();
  lineSpans = [];
  lineEls = lyrics.lines.map((line) => {
    const { p, spans } = buildLine(line);
    lineSpans.push(spans);
    el.lines.appendChild(p);
    return p;
  });

  el.lines.classList.toggle('plain', lyrics.kind === 'plain');

  const empty = lineEls.length === 0;
  el.message.textContent = empty ? lyrics.message || statusMessage() : '';
  el.message.classList.toggle('hidden', !empty);
  // Indique si le remplissage suit des timings réels ou une estimation : c'est
  // la différence entre un surlignage exact et un surlignage seulement plausible.
  const motAMot = lyrics.lines.some((line) => line.text && line.words && !line.estimated);
  el.source.textContent = lyrics.source
    ? `${lyrics.source} · ${motAMot ? 'horodaté au mot' : 'mots estimés'}`
    : '';

  activeIndex = -2; // force le recalcul au prochain frame
  activeWordIndex = -2;
  lastPercent = -1;
  wordTiming = null;
  dirty = true;
  el.lines.style.transform = 'translateY(0px)';
}

function statusMessage() {
  switch (status.state) {
    case 'connected':
      return 'En attente de lecture…';
    case 'connecting':
      return 'Connexion au lecteur…';
    case 'unauthorized':
      return status.message || 'Application non appairée. Ouvre les réglages.';
    default:
      return status.message || 'Lecteur introuvable. Ouvre les réglages.';
  }
}

/** Recherche binaire de la dernière ligne dont le timestamp est déjà passé. */
function findActiveIndex(t) {
  const lines = lyrics.lines;
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

function centerOn(index) {
  const vpHeight = el.viewport.clientHeight;
  if (index < 0 || !lineEls[index]) {
    el.lines.style.transform = `translateY(${vpHeight / 2 - 20}px)`;
    return;
  }
  const node = lineEls[index];
  const y = vpHeight / 2 - (node.offsetTop + node.offsetHeight / 2);
  el.lines.style.transform = `translateY(${y}px)`;
}

/** Paroles non synchronisées : défilement proportionnel à l'avancement du morceau. */
function scrollPlain() {
  const vpHeight = el.viewport.clientHeight;
  const overflow = Math.max(0, el.lines.scrollHeight - vpHeight);
  const frac = duration > 0 ? clamp(rawTime() / duration, 0, 1) : 0;
  el.lines.style.transform = `translateY(${-frac * overflow}px)`;
}

/**
 * Bornes de chaque mot de la ligne `index`. Le processus principal les a
 * calculées (timings de la source, ou estimation calibrée) ; à défaut — ancienne
 * version du principal — la ligne se remplit uniformément jusqu'à la suivante.
 */
function computeWordTiming(index) {
  const line = lyrics.lines[index];
  const spans = lineSpans[index];
  if (!line || !spans || spans.length === 0) return null;

  if (line.words && line.words.length === spans.length) {
    const starts = line.words.map((w) => w.time);
    const ends = line.words.map((w, i) =>
      typeof w.end === 'number' ? w.end : (starts[i + 1] ?? w.time + 1),
    );
    return { starts, ends };
  }

  const next = lyrics.lines[index + 1];
  const lineEnd = next ? next.time : duration > line.time ? duration : line.time + 4;
  const window = Math.max(0.4, lineEnd - line.time);
  const weights = spans.map((sp) => Math.max(1, sp.textContent.length));
  const total = weights.reduce((a, b) => a + b, 0);
  const starts = [];
  const ends = [];
  let acc = 0;
  for (const weight of weights) {
    starts.push(line.time + window * (acc / total));
    acc += weight;
    ends.push(line.time + window * (acc / total));
  }
  return { starts, ends };
}

function clearLineFill(index) {
  const node = lineEls[index];
  if (!node) return;
  node.classList.remove('active');
  for (const span of lineSpans[index] ?? []) span.style.removeProperty('--p');
}

function tick() {
  rafId = requestAnimationFrame(tick);
  if (lineEls.length === 0) return;

  const t = playhead();
  // En pause l'horloge est figée : rien ne peut avoir changé, on rend la main
  // immédiatement plutôt que de recalculer un état identique 60 fois par seconde.
  if (!dirty && t === lastPlayhead) return;
  dirty = false;
  lastPlayhead = t;

  if (lyrics.kind === 'plain') {
    scrollPlain();
    return;
  }

  const index = findActiveIndex(t);

  if (index !== activeIndex) {
    clearLineFill(activeIndex);
    if (lineEls[index]) lineEls[index].classList.add('active');
    activeIndex = index;
    activeWordIndex = -2;
    lastPercent = -1;
    wordTiming = computeWordTiming(index);
    centerOn(index);
  }

  if (!wordTiming) return;

  const spans = lineSpans[index];
  const { starts, ends } = wordTiming;

  let current = -1;
  for (let i = 0; i < starts.length; i++) {
    if (t >= starts[i]) current = i;
    else break;
  }

  // Les mots déjà passés / à venir ne changent qu'au franchissement d'une frontière.
  if (current !== activeWordIndex) {
    for (let i = 0; i < spans.length; i++) {
      spans[i].style.setProperty('--p', i < current ? '100%' : '0%');
    }
    activeWordIndex = current;
    lastPercent = -1;
  }

  if (current >= 0) {
    // Plancher à 0,12 s : sur un mot très court le remplissage serait sinon instantané.
    const rawRatio = clamp((t - starts[current]) / Math.max(0.12, ends[current] - starts[current]), 0, 1);
    // Légère courbe d'attaque : le surlignage accroche le début du mot dès la voix
    // au lieu de paraître en retard sur les premières lettres.
    const ratio = Math.pow(rawRatio, 0.88);
    // Arrondi au dixième de pour-cent : sur un mot long, deux frames voisines
    // donnent souvent la même valeur, et réécrire un style identique déclenche
    // quand même un recalcul de style.
    const percent = Math.round(ratio * 1000) / 10;
    if (percent !== lastPercent) {
      spans[current].style.setProperty('--p', `${percent}%`);
      lastPercent = percent;
    }
  }
}

/** « #ff2e5b » → « 255, 46, 91 », pour rester utilisable dans rgba(). */
function hexToTriplet(hex, fallback) {
  const match = /^#?([\da-f]{3}|[\da-f]{6})$/i.exec(String(hex ?? '').trim());
  if (!match) return fallback;
  let digits = match[1];
  if (digits.length === 3) digits = digits.replace(/./g, (c) => c + c);
  const value = Number.parseInt(digits, 16);
  return `${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}`;
}

let currentFrame = null;
let petalsEl = null;
let starsEl = null;
let snowEl = null;
let snowSignature = null;
let winterFrostEl = null;

/** La distance de chute dépend de la hauteur : recalculée au redimensionnement. */
function updateFallDistance() {
  document.documentElement.style.setProperty('--fall', `${el.app.clientHeight + 30}px`);
}

/** Pétales de Sakura multicouches : pétales lointains doux + pétales nets au premier plan. */
function ensurePetals(enabled) {
  if (!enabled) {
    if (petalsEl) {
      petalsEl.remove();
      petalsEl = null;
    }
    return;
  }
  if (petalsEl) return;

  petalsEl = document.createElement('div');
  petalsEl.id = 'petals';
  for (let i = 0; i < 16; i++) {
    const petal = document.createElement('span');
    const isFar = i % 3 === 0;
    if (isFar) petal.className = 'far';
    const left = ((i * 29.7 + 5) % 94) + 2;
    const size = isFar ? 7 + (i % 3) * 1.5 : 10 + (i % 4) * 2;
    const dur = isFar ? 9.5 + (i % 5) * 1.4 : 6.8 + ((i * 3) % 5) * 1.3;
    const dir = i % 2 === 0 ? 1 : -1;
    const drift = isFar ? 14 : 24;

    petal.style.left = `${left.toFixed(1)}%`;
    petal.style.setProperty('--taille', `${size.toFixed(1)}px`);
    petal.style.setProperty('--alpha', isFar ? '0.45' : '0.78');
    petal.style.setProperty('--drift-a', `${(drift * dir).toFixed(1)}px`);
    petal.style.setProperty('--drift-b', `${(-drift * 0.65 * dir).toFixed(1)}px`);
    petal.style.setProperty('--drift-c', `${(drift * 0.8 * dir).toFixed(1)}px`);
    petal.style.animationDuration = `${dur.toFixed(2)}s`;
    petal.style.animationDelay = `${-((i * 1.43) % dur).toFixed(2)}s`;
    petalsEl.appendChild(petal);
  }
  el.app.appendChild(petalsEl);
  updateFallDistance();
}

/** Petites étoiles scintillantes placées sur le pourtour pour ne pas gêner la lecture. */
function ensureStars(enabled) {
  if (!enabled) {
    if (starsEl) {
      starsEl.remove();
      starsEl = null;
    }
    return;
  }
  if (starsEl) return;

  const coords = [
    [6, 12], [18, 8], [34, 6], [52, 9], [74, 7], [89, 13], [94, 28],
    [4, 44], [95, 58], [7, 78], [22, 90], [46, 93], [68, 89], [86, 84], [93, 76],
  ];
  starsEl = document.createElement('div');
  starsEl.id = 'stars';
  coords.forEach(([x, y], i) => {
    const star = document.createElement('span');
    star.style.left = `${x}%`;
    star.style.top = `${y}%`;
    star.style.setProperty('--taille', `${2 + (i % 3)}px`);
    star.style.setProperty('--dur', `${2.6 + (i % 5) * 0.7}s`);
    star.style.animationDelay = `${-(i * 0.65)}s`;
    starsEl.appendChild(star);
  });
  el.app.appendChild(starsEl);
}

const SNOW_PRESETS = {
  douce: { count: 14, speedFactor: 1.25, wind: 14 },
  normale: { count: 24, speedFactor: 1.0, wind: 22 },
  tempete: { count: 42, speedFactor: 0.72, wind: 42 },
};

/**
 * Neige multicouche (flocons fins lointains, flocons moyens, cristaux ❄/❅) :
 * n'anime que transform et opacity sur le compositeur.
 */
function ensureSnow(enabled, intensity) {
  if (!enabled) {
    if (snowEl) {
      snowEl.remove();
      snowEl = null;
      snowSignature = null;
    }
    return;
  }

  const key = SNOW_PRESETS[intensity] ? intensity : 'normale';
  if (snowEl && snowSignature === key) return;

  if (snowEl) {
    snowEl.remove();
    snowEl = null;
  }

  const preset = SNOW_PRESETS[key];
  snowEl = document.createElement('div');
  snowEl.id = 'snow';
  snowSignature = key;

  const glyphs = ['❄', '❅', '✻'];
  for (let i = 0; i < preset.count; i++) {
    const flake = document.createElement('span');
    // Un flocon sur 5 est un cristal dessiné, les autres sont des flocons doux.
    const isCrystal = i % 5 === 0;
    const isFar = !isCrystal && i % 3 === 1;
    flake.className = isCrystal ? 'flake crystal' : 'flake';
    if (isCrystal) flake.textContent = glyphs[i % glyphs.length];

    // Distribution pseudo-aléatoire déterministe (nombre d'or) pour éviter les paquets.
    const left = ((i * 37.3 + 7) % 98) + 1;
    const size = isCrystal ? 9 + (i % 4) * 1.8 : isFar ? 2.5 + (i % 2) : 4 + (i % 3) * 1.5;
    const baseDur = isFar ? 9.5 + (i % 5) * 1.3 : isCrystal ? 6.5 + (i % 4) * 1.1 : 5.5 + (i % 5) * 0.95;
    const dur = baseDur * preset.speedFactor;
    const alpha = isFar ? 0.42 : isCrystal ? 0.85 : 0.72;
    const dir = i % 2 === 0 ? 1 : -1;
    const wind = preset.wind * (0.55 + ((i * 7) % 5) * 0.14);

    flake.style.left = `${left.toFixed(1)}%`;
    flake.style.setProperty('--taille', `${size.toFixed(1)}px`);
    flake.style.setProperty('--alpha', String(alpha));
    flake.style.setProperty('--drift-a', `${(wind * dir).toFixed(1)}px`);
    flake.style.setProperty('--drift-b', `${(-wind * 0.7 * dir).toFixed(1)}px`);
    flake.style.setProperty('--drift-c', `${(wind * 0.85 * dir).toFixed(1)}px`);
    flake.style.animationDuration = `${dur.toFixed(2)}s`;
    flake.style.animationDelay = `${-((i * 1.37) % dur).toFixed(2)}s`;
    snowEl.appendChild(flake);
  }
  el.app.appendChild(snowEl);
  updateFallDistance();
}

function ensureWinterFrost(enabled) {
  if (!enabled) {
    if (winterFrostEl) {
      winterFrostEl.remove();
      winterFrostEl = null;
    }
    return;
  }
  if (winterFrostEl) return;
  winterFrostEl = document.createElement('div');
  winterFrostEl.id = 'winter-frost';
  el.app.appendChild(winterFrostEl);
}

function applyFrame(style) {
  if (style !== currentFrame) {
    if (currentFrame) el.app.classList.remove(`frame-${currentFrame}`);
    el.app.classList.add(`frame-${style}`);
    currentFrame = style;
  }
  ensurePetals(style === 'petales');
  ensureStars(style === 'etoiles');
  const snowActive = style === 'neige';
  ensureSnow(snowActive, settings.snowIntensity ?? 'normale');
  ensureWinterFrost(snowActive);
}

function applySettings() {
  const root = document.documentElement.style;
  root.setProperty('--font-size', `${settings.fontSize}px`);
  root.setProperty('--font-family', settings.fontFamily);
  root.setProperty('--font-weight', String(settings.fontWeight));
  root.setProperty('--text-align', settings.textAlign);
  root.setProperty('--card-opacity', String(settings.opacity));
  root.setProperty('--dim-opacity', String(settings.dimOpacity));
  root.setProperty('--radius', `${settings.cornerRadius}px`);
  root.setProperty('--accent', settings.accentColor);
  root.setProperty('--accent-rgb', hexToTriplet(settings.accentColor, '255, 46, 91'));
  root.setProperty('--fg', hexToTriplet(settings.textColor, '255, 255, 255'));
  root.setProperty('--bg', hexToTriplet(settings.backgroundColor, '12, 12, 16'));

  applyFrame(settings.frameStyle ?? 'fin');
  el.app.classList.toggle('glow', Boolean(settings.textGlow));

  // La barre elle-même n'est jamais masquée : #window-actions (⚙ et ✕) est le
  // seul chemin de retour vers les réglages depuis la fenêtre.
  el.transport.classList.toggle('hidden', !settings.showControls);
  el.offsetGroup.classList.toggle('hidden', !settings.showOffset);
  el.meta.style.visibility = settings.showTitle ? '' : 'hidden';
  el.source.classList.toggle('hidden', !settings.showSource);

  const total = Math.round(settings.offsetMs + settings.trackOffsetMs);
  const perTrack = Math.round(settings.trackOffsetMs) !== 0;
  el.offsetLabel.textContent = `${total > 0 ? '+' : ''}${total} ms`;
  el.offsetLabel.classList.toggle('per-track', perTrack);
  document.getElementById('btn-sync').title =
    `Caler ici (${(settings.syncKey || 's').toUpperCase()}) — appuie quand tu entends la ligne commencer`;
  el.offsetLabel.title = perTrack
    ? `Décalage global ${settings.offsetMs} ms + ${settings.trackOffsetMs} ms pour ce morceau — cliquer pour réinitialiser ce morceau`
    : 'Décalage des paroles — les ajustements portent sur le morceau courant';

  // La taille de police change la hauteur des lignes : le recentrage doit être refait.
  activeIndex = -2;
  dirty = true;
}

// ---------------------------------------------------------------------------
// Événements venant du main
// ---------------------------------------------------------------------------

api.onSettings((next) => {
  settings = next;
  applySettings();
});

api.onStatus((next) => {
  status = next;
  if (lineEls.length === 0) {
    el.message.textContent = lyrics.message || statusMessage();
    el.message.classList.remove('hidden');
  }
});

api.onFade((faded) => {
  el.app.classList.toggle('faded', faded);
});

api.onTrack((payload) => {
  el.title.textContent = payload.title || '—';
  el.author.textContent = payload.author || '';
  lyrics = payload.lyrics;
  renderLines();
});

api.onSync((payload) => {
  duration = payload.durationSeconds || 0;
  const nowPlaying = payload.playing && !payload.adPlaying;

  // Compense une éventuelle latence IPC ou un rejeu de lastSync si horodaté.
  const ipcLag =
    nowPlaying && typeof payload.sentAt === 'number'
      ? clamp((Date.now() - payload.sentAt) / 1000, 0, 1.5)
      : 0;
  const reportedProgress = payload.progress + ipcLag;

  // L'estimation doit être lue avec l'ancien état de lecture, avant de le remplacer.
  const estimate = anchor ? rawTime() : null;
  const trackChanged = payload.videoId !== syncVideoId;
  syncVideoId = payload.videoId;

  const now = performance.now();
  const error = estimate === null ? 0 : reportedProgress - estimate;

  if (
    estimate === null ||
    trackChanged ||
    !nowPlaying ||
    !playing ||
    Math.abs(error) > HARD_RESYNC_SECONDS
  ) {
    // Nouveau morceau, seek, pause ou reprise : la position rapportée fait foi.
    anchor = { t: reportedProgress, at: now, rate: 1, slewFor: 0 };
  } else if (Math.abs(error) < DEADBAND_SECONDS) {
    // Bruit de mesure : on laisse l'horloge filer, rattrapage en cours compris.
  } else {
    // Dérive : plutôt qu'un saut (qui ferait reculer un mot à moitié rempli),
    // on fait varier la vitesse le temps d'absorber une part de l'écart.
    // L'horloge ne recule jamais : rate reste positif.
    const correction = error * CORRECTION_SHARE;
    const slewFor = Math.abs(correction) / MAX_SLEW;
    anchor = { t: estimate, at: now, rate: 1 + Math.sign(correction) * MAX_SLEW, slewFor };
  }

  playing = nowPlaying;
  dirty = true;
  el.btnPlay.textContent = playing ? '⏸' : '▶';
});

// ---------------------------------------------------------------------------
// Interactions
// ---------------------------------------------------------------------------

document.getElementById('btn-prev').addEventListener('click', () => api.command('previous'));
document.getElementById('btn-next').addEventListener('click', () => api.command('next'));
el.btnPlay.addEventListener('click', () => api.command('playPause'));
document.getElementById('btn-settings').addEventListener('click', () => api.openSettings());
document.getElementById('btn-close').addEventListener('click', () => api.hide());
/**
 * Temps de réaction humain entre le moment où la ligne se fait entendre et
 * l'appui sur la touche. Sans cette compensation, chaque calage placerait les
 * paroles systématiquement trop tard.
 */
const REACTION_S = 0.15;

/**
 * Cale les paroles sur ce que l'utilisateur entend, en un seul geste.
 *
 * Il appuie au moment où une ligne commence réellement ; on en déduit le
 * décalage exact au lieu de le faire chercher à coups de ±100 ms.
 *
 * La ligne visée est celle dont l'horodatage est le plus proche de la position
 * affichée : l'erreur qu'on corrige est justement plus petite que l'écart entre
 * deux lignes, donc la plus proche est la bonne.
 */
function calerIci() {
  if (lyrics.kind !== 'synced' || lineEls.length === 0 || !anchor) return;

  const affiche = playhead();
  let cible = null;
  let cibleIndex = -1;
  let meilleure = Infinity;
  for (let i = 0; i < lyrics.lines.length; i++) {
    const line = lyrics.lines[i];
    if (!line.text) continue; // les marqueurs instrumentaux ne se chantent pas
    const distance = Math.abs(line.time - affiche);
    if (distance < meilleure) {
      meilleure = distance;
      cible = line;
      cibleIndex = i;
    }
  }
  if (!cible) return;

  // On veut que cette ligne s'active quand la lecture atteint le moment entendu.
  const total = Math.round((cible.time - rawTime() + REACTION_S) * 1000);
  api.setTotalOffset(total);

  el.offsetLabel.classList.add('flash');
  setTimeout(() => el.offsetLabel.classList.remove('flash'), 450);
  const lineNode = lineEls[cibleIndex];
  if (lineNode) {
    lineNode.classList.add('sync-flash');
    setTimeout(() => lineNode.classList.remove('sync-flash'), 450);
  }
}

function nudgeStep(event) {
  if (event.shiftKey) return 25;
  if (event.ctrlKey) return 500;
  return 100;
}

document.getElementById('btn-sync').addEventListener('click', calerIci);
document
  .getElementById('btn-offset-down')
  .addEventListener('click', (e) => api.nudgeOffset(-nudgeStep(e)));
document
  .getElementById('btn-offset-up')
  .addEventListener('click', (e) => api.nudgeOffset(nudgeStep(e)));
el.offsetLabel.addEventListener('click', () => api.resetOffset());

// Poignée de redimensionnement : on envoie des deltas incrémentaux au main,
// qui applique les bornes minimales sur la fenêtre.
el.grip.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  el.grip.setPointerCapture(event.pointerId);
  let last = { x: event.screenX, y: event.screenY };

  const onMove = (moveEvent) => {
    const dw = moveEvent.screenX - last.x;
    const dh = moveEvent.screenY - last.y;
    if (dw === 0 && dh === 0) return;
    last = { x: moveEvent.screenX, y: moveEvent.screenY };
    api.resizeBy(dw, dh);
  };

  const onUp = () => {
    el.grip.removeEventListener('pointermove', onMove);
    el.grip.removeEventListener('pointerup', onUp);
    el.grip.removeEventListener('pointercancel', onUp);
  };

  el.grip.addEventListener('pointermove', onMove);
  el.grip.addEventListener('pointerup', onUp);
  el.grip.addEventListener('pointercancel', onUp);
});

document.addEventListener('keydown', (event) => {
  if (event.key === ' ') {
    event.preventDefault();
    api.command('playPause');
  } else if (event.key === '[' || event.key === '{') {
    api.nudgeOffset(-nudgeStep(event));
  } else if (event.key === ']' || event.key === '}') {
    api.nudgeOffset(nudgeStep(event));
  } else if (event.key.toLowerCase() === (settings.syncKey || 's').toLowerCase()) {
    calerIci();
  } else if (event.key === 'Escape') {
    api.hide();
  }
});

// Le recentrage dépend de la hauteur du viewport : à recalculer après un redimensionnement.
window.addEventListener('resize', () => {
  activeIndex = -2;
  dirty = true;
  updateFallDistance();
  if (lyrics.kind === 'plain') scrollPlain();
});

// Fenêtre masquée : aucun rendu n'est visible, la boucle est purement gaspillée.
// Chromium bride déjà les fenêtres cachées, mais l'arrêt franc est gratuit.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  } else if (!rafId) {
    dirty = true;
    rafId = requestAnimationFrame(tick);
  }
});

applySettings();
renderLines();
updateFallDistance();
rafId = requestAnimationFrame(tick);
api.ready();
