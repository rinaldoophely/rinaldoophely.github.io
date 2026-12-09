/* =========================================================
   Portfolio · Ophély Rinaldo
   - Scène de particules three.js (double croche → étoiles → paysage → nom)
   - Carrousels 3D pilotés au scroll (GSAP ScrollTrigger + Lenis)
   - Pilule de navigation
   ========================================================= */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/* ---------------------------------------------------------
   Contenu de la scène
   --------------------------------------------------------- */
const HERO = {
  name: 'Ophély Rinaldo',              // nom dessiné en particules dans la section finale
  ring: 'Content · Community · Branding · ',  // texte qui tourne autour de la note
};

// Ambiances successives : 0 = espace (landing + ShadGhost), 1 = paysage (Magic Garden), 2 = signature (fin)
const THEMES = [
  { id: 'space',     background: '#07070a', primary: '#9fb4ff', secondary: '#ffffff' },
  { id: 'plumb',     background: '#04120f', primary: '#5cc0af', secondary: '#e2b95e' },
  { id: 'signature', background: '#08080b', primary: '#e9dcc4', secondary: '#ffffff' },
];
const MAX_THEME = THEMES.length - 1;
const DEFAULT_ENTRY = 0.26;

/* ---------------------------------------------------------
   Utilitaires
   --------------------------------------------------------- */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const clamp01 = v => clamp(v, 0, 1);
const smooth = v => v * v * (3 - 2 * v);
const smoothstep = (a, b, v) => smooth(clamp01((v - a) / (b - a)));

// Position d'une carte du carrousel selon l'index actif (continu)
function cardPose(i, t) {
  const d = i - t, r = Math.abs(d), z = v => (Math.abs(v) < 1e-9 ? 0 : v);
  return {
    x: z(Math.sign(d) * Math.min(r, 2.5) * 38),
    z: z(-(260 * r)),
    rotateY: z(-Math.sign(d) * Math.min(r, 1) * 28),
    scale: 1 - 0.12 * Math.min(r, 2.5),
    opacity: r >= 2.2 ? 0 : Math.min(1, 1 - 0.55 * Math.max(0, r - 0.15)),
    zIndex: 100 - Math.round(10 * r),
  };
}

// Découpage d'un chapitre : arrivée (gather), défilement des cartes (t), sortie (exit)
function chapterPhases(progress, count, entry = DEFAULT_ENTRY) {
  const r = clamp01((progress - entry) / (1 - entry));
  return {
    gather: smooth(clamp01(progress / entry)),
    t: (count - 1) * smooth(clamp01((r - 0.05) / 0.67)),
    exit: smooth(clamp01((r - 0.84) / 0.14)),
  };
}

const hexToRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mixHex = (a, b, k) => {
  const A = hexToRgb(a), B = hexToRgb(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * k).toString(16).padStart(2, '0')).join('');
};
function themeAt(v) {
  const x = clamp(v, 0, MAX_THEME), i = Math.min(MAX_THEME - 1, Math.floor(x)), k = x - i;
  if (k === 0) return THEMES[i];
  if (k === 1) return THEMES[i + 1];
  const a = THEMES[i], b = THEMES[i + 1];
  return {
    background: mixHex(a.background, b.background, k),
    primary: mixHex(a.primary, b.primary, k),
    secondary: mixHex(a.secondary, b.secondary, k),
  };
}

const isDesktop = () => matchMedia('(min-width: 768px)').matches;

/* ---------------------------------------------------------
   Mode d'animation
   --------------------------------------------------------- */
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const isSmall = matchMedia('(max-width: 767px)').matches || matchMedia('(pointer: coarse)').matches;
let MODE = reduceMotion ? 'static' : isSmall ? 'lite' : 'full';

/* ---------------------------------------------------------
   État partagé (équivalent du store de la référence)
   --------------------------------------------------------- */
const stage = { scene: 'home', progress: 0, homeProgress: 0, entry: DEFAULT_ENTRY, theme: 0 };
const subscribers = new Set();
const setState = patch => { Object.assign(stage, patch); subscribers.forEach(fn => fn(stage)); };
const setProgressFor = (scene, p) => {
  p = clamp01(p);
  if (scene === 'home') setState({ homeProgress: p });
  if (stage.scene === scene) setState({ progress: p });
};
const setTheme = t => setState({ theme: clamp(t, 0, MAX_THEME) });

/* ---------------------------------------------------------
   Chapitres / carrousels
   --------------------------------------------------------- */
const chapters = [...document.querySelectorAll('[data-chapter]')].map((section, idx) => {
  const cards = [...section.querySelectorAll('.card')];
  return {
    idx,
    section,
    slug: section.dataset.chapter,
    scene: 'chapter-' + section.dataset.chapter,
    theme: Number(section.dataset.theme || 0),
    num: section.dataset.num,
    name: section.dataset.name,
    text: section.querySelector('.chapter-text'),
    tilt: section.querySelector('.carousel-tilt'),
    anchor: section.querySelector('.carousel-anchor'),
    caption: section.querySelector('.carousel-caption'),
    current: -1,
    lastT: null,
    lastVis: null,
    items: cards.map(el => ({
      el,
      ar: Number(el.dataset.ar) || 0.5,
      title: el.dataset.title || '',
      text: el.dataset.text || '',
      isVideo: el.tagName === 'VIDEO',
      w: 0,
      h: 0,
    })),
  };
});

// Taille de chaque carte : portrait = hauteur du carrousel, paysage = plus large et moins haut,
// carré = même gabarit que le paysage (sinon il serait aussi large que haut, soit deux fois une carte portrait)
function layoutCards(ch) {
  const H = ch.anchor.clientHeight, W = ch.anchor.clientWidth;
  if (!H || !W) return;
  const col = ch.anchor.closest('.carousel');
  const maxLand = isDesktop() ? Math.min(innerWidth * 0.5, (col ? col.clientWidth : innerWidth) * 0.9) : innerWidth * 0.88;
  ch.items.forEach(it => {
    let w, h;
    if (it.ar >= 1) {
      w = Math.min(H * 0.72 * it.ar, maxLand);
      h = w / it.ar;
      it.el.classList.add('is-land');
      it.el.style.borderRadius = '';
    } else {
      h = H;
      w = H * it.ar;
      it.el.classList.remove('is-land');
      it.el.style.borderRadius = `13% / ${13 * it.ar}%`;
    }
    it.w = w;
    it.h = h;
    Object.assign(it.el.style, { width: `${w}px`, height: `${h}px`, left: `${(W - w) / 2}px`, top: `${(H - h) / 2}px` });
  });
}

/* ---------------------------------------------------------
   Son des vidéos
   Les navigateurs n'autorisent le son qu'après un premier clic, une touche ou
   un tap sur la page : avant ça, les vidéos tournent sans le son et la légende
   propose « Activer le son ». Seule la vidéo au premier plan est audible, avec
   un fondu quand on passe d'une carte à l'autre ou qu'on quitte le chapitre.
   --------------------------------------------------------- */
const hasActivated = () => (navigator.userActivation ? navigator.userActivation.hasBeenActive : false);
const sound = { unlocked: hasActivated(), on: true };
const soundAudible = () => sound.unlocked && sound.on;

const ICON_SOUND_ON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M4 9v6h4l5 4V5L8 9H4z"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>';
const ICON_SOUND_OFF = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M4 9v6h4l5 4V5L8 9H4z"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M16 9.5l5 5M21 9.5l-5 5"/></svg>';

function updateSoundButtons() {
  document.querySelectorAll('[data-sound]').forEach(btn => {
    const on = soundAudible();
    btn.dataset.state = on ? 'on' : 'off';
    btn.setAttribute('aria-pressed', String(on));
    btn.innerHTML = `${on ? ICON_SOUND_ON : ICON_SOUND_OFF}<span>${on ? 'Couper le son' : 'Activer le son'}</span>`;
  });
}

function refreshAudio() {
  chapters.forEach(ch => { ch.lastT = null; });
  driveCarousels(stage);
  updateSoundButtons();
}

function setVideoAudio(el, volume) {
  const audible = soundAudible() && volume > 0.01;
  try { el.volume = audible ? clamp01(volume) : 0; } catch (err) { /* iOS : volume en lecture seule */ }
  if (el.muted === audible) el.muted = !audible;
}

function playVideo(el) {
  const p = el.play();
  if (p && p.catch) {
    p.catch(() => {
      // Son refusé par le navigateur : on relance sans le son et on propose le bouton
      if (!el.muted) {
        el.muted = true;
        sound.unlocked = false;
        updateSoundButtons();
        el.play().catch(() => {});
      }
    });
  }
}

// Premier geste sur la page = son autorisé
const unlockSound = e => {
  if (sound.unlocked || !hasActivated()) return;
  sound.unlocked = true;
  // Le bouton du son gère lui-même son clic
  if (e.target && e.target.closest && e.target.closest('[data-sound]')) return;
  refreshAudio();
};
['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'].forEach(type => {
  addEventListener(type, unlockSound, { capture: true, passive: true });
});

document.addEventListener('click', e => {
  const btn = e.target.closest && e.target.closest('[data-sound]');
  if (!btn) return;
  sound.unlocked = true;
  sound.on = btn.dataset.state !== 'on';
  refreshAudio();
});

// Contenu d'une légende : compteur, titre, bouton son (vidéos) et texte
function buildCaption(ch, i) {
  const it = ch.items[clamp(i, 0, ch.items.length - 1)];
  const pad = n => String(n).padStart(2, '0');
  const inner = document.createElement('div');
  inner.className = 'caption-inner';
  inner.innerHTML = `
    <p class="caption-meta"><span data-testid="carousel-counter">${pad(i + 1)} / ${pad(ch.items.length)}</span><span class="caption-sep">·</span><span class="caption-title" data-testid="carousel-caption"></span>${it.isVideo ? '<button type="button" class="sound-toggle" data-sound></button>' : ''}</p>
    <p class="caption-text"></p>`;
  inner.querySelector('.caption-title').textContent = it.title;
  inner.querySelector('.caption-text').textContent = it.text;
  return inner;
}

// Mobile : la légende est limitée à 2 lignes en CSS ; si le texte est coupé, bouton « Lire la suite »
// qui la déplie par-dessus le bas du carrousel
function addMoreToggle(inner) {
  const t = inner.querySelector('.caption-text');
  if (t.scrollHeight <= t.clientHeight + 1) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'caption-more';
  btn.textContent = 'Lire la suite';
  btn.setAttribute('aria-expanded', 'false');
  btn.addEventListener('click', () => {
    const open = inner.classList.toggle('is-open');
    btn.textContent = open ? 'Réduire' : 'Lire la suite';
    btn.setAttribute('aria-expanded', String(open));
  });
  inner.appendChild(btn);
}

function renderCaption(ch, i) {
  ch.caption.innerHTML = '';
  const inner = buildCaption(ch, i);
  ch.caption.appendChild(inner);
  addMoreToggle(inner);
  if (ch.items[clamp(i, 0, ch.items.length - 1)].isVideo) updateSoundButtons();
}

// Hauteur de la légende : celle prévue en CSS, ou plus si une légende du chapitre est plus longue
// (sinon la fin du texte passerait sous la pilule de navigation). Le carrousel se réduit d'autant.
function sizeCaption(ch) {
  const cap = ch.caption, col = cap.parentElement;
  cap.style.height = '';
  const base = cap.clientHeight;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;left:0;right:0;top:0;visibility:hidden;pointer-events:none';
  col.appendChild(probe);
  let tallest = 0;
  ch.items.forEach((it, i) => {
    const inner = buildCaption(ch, i);
    inner.style.animation = 'none';
    const btn = inner.querySelector('[data-sound]');
    if (btn) { btn.removeAttribute('data-sound'); btn.innerHTML = `${ICON_SOUND_OFF}<span>Activer le son</span>`; }
    probe.replaceChildren(inner);
    addMoreToggle(inner);
    tallest = Math.max(tallest, probe.offsetHeight);
  });
  probe.remove();
  const h = Math.max(base, Math.ceil(tallest));
  cap.style.height = `${h}px`;
  ch.section.style.setProperty('--caption-h', `${h}px`);
}

function applyCards(ch, t, vis) {
  if (ch.lastT === t && ch.lastVis === vis) return;
  ch.lastT = t;
  ch.lastVis = vis;
  ch.items.forEach((it, i) => {
    const p = cardPose(i, t);
    const xf = it.ar > 1 ? 0.55 : it.ar === 1 ? 0.75 : 1;
    it.el.style.transform = `translate3d(${p.x * xf}%, 0px, ${p.z}px) rotateY(${p.rotateY}deg) scale(${p.scale})`;
    const o = p.opacity * vis;
    it.el.style.opacity = String(o);
    it.el.style.zIndex = String(p.zIndex);
    it.el.dataset.active = String(Math.round(t) === i);
    if (it.isVideo) {
      if (o > 0.01) {
        // Volume : plein pour la carte au premier plan, fondu vers les voisines
        setVideoAudio(it.el, clamp01(1 - 2 * Math.abs(i - t)) * vis);
        if (it.el.paused) playVideo(it.el);
      } else {
        if (!it.el.paused) it.el.pause();
        if (!it.el.muted) it.el.muted = true;
      }
    }
  });
  ch.caption.style.opacity = String(vis);
  const idx = Math.round(t);
  if (idx !== ch.current) { ch.current = idx; renderCaption(ch, idx); }
}

function driveCarousels(s) {
  chapters.forEach(ch => {
    if (s.scene !== ch.scene) return applyCards(ch, 0, 0);
    const ph = chapterPhases(s.progress, ch.items.length, s.entry);
    applyCards(ch, ph.t, smoothstep(0.75, 1, ph.gather) * (1 - smoothstep(0, 0.35, ph.exit)));
  });
}

/* ---------------------------------------------------------
   Pilule de navigation
   --------------------------------------------------------- */
let lenis = null;

function scrollToTarget(id) {
  const el = id === 'accueil' ? 0 : document.getElementById(id);
  if (lenis) lenis.scrollTo(el, { duration: 1.6 });
  else if (el === 0) scrollTo({ top: 0, behavior: 'smooth' });
  else el.scrollIntoView({ behavior: 'smooth' });
}

function initNav() {
  const nav = document.querySelector('.pill-nav');
  const btn = nav.querySelector('.pill-button');
  const menu = nav.querySelector('.pill-menu');
  const label = nav.querySelector('.pill-label');
  const icon = nav.querySelector('.pill-icon');
  let open = false;
  let current = HERO.name;

  const syncAria = () => btn.setAttribute('aria-label', `${current} · ${open ? 'Fermer' : 'Menu'}`);
  const setOpen = v => {
    open = v;
    menu.hidden = !v;
    btn.setAttribute('aria-expanded', String(v));
    icon.textContent = v ? '×' : '≡';
    syncAria();
  };
  btn.addEventListener('click', () => setOpen(!open));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && open) setOpen(false); });
  document.addEventListener('pointerdown', e => { if (open && !nav.contains(e.target)) setOpen(false); });
  menu.querySelectorAll('[data-goto]').forEach(a => a.addEventListener('click', e => {
    e.preventDefault();
    setOpen(false);
    scrollToTarget(a.dataset.goto);
  }));

  // Libellé : le chapitre au milieu de l'écran, sinon le nom
  const visible = new Set();
  const io = new IntersectionObserver(entries => {
    entries.forEach(en => (en.isIntersecting ? visible.add(en.target) : visible.delete(en.target)));
    const ch = chapters.find(c => visible.has(c.section));
    current = ch ? `${ch.num} · ${ch.name}` : HERO.name;
    label.textContent = current;
    syncAria();
  }, { rootMargin: '-45% 0px -45% 0px' });
  chapters.forEach(ch => io.observe(ch.section));
}

/* ---------------------------------------------------------
   Scroll : Lenis + ScrollTrigger
   --------------------------------------------------------- */
function initScroll() {
  const { gsap, ScrollTrigger, Lenis } = window;
  gsap.registerPlugin(ScrollTrigger);

  lenis = new Lenis();
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add(time => lenis.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);

  setState({ scene: 'home', theme: 0, progress: 0 });

  // Landing
  const hero = document.querySelector('.hero');
  ScrollTrigger.create({
    trigger: hero,
    start: 'top top',
    end: 'bottom top',
    onUpdate: st => setProgressFor('home', st.progress),
    onRefresh: st => setProgressFor('home', st.progress),
  });

  // Chapitres
  chapters.forEach((ch, i) => {
    const entryOf = st => (st.trigger.getBoundingClientRect().top + scrollY - st.start) / (st.end - st.start);
    const activate = st => {
      setState({ scene: ch.scene, entry: clamp(entryOf(st), 0.01, 0.9) });
      setProgressFor(ch.scene, st.progress);
    };
    ScrollTrigger.create({
      trigger: ch.section,
      start: 'top 85%',
      end: 'bottom bottom',
      onToggle: st => {
        if (st.isActive) activate(st);
        else if (st.direction < 0 && stage.scene === ch.scene) {
          setState({ scene: i === 0 ? 'home' : chapters[i - 1].scene });
        }
      },
      onRefresh: st => { if (st.isActive) activate(st); },
      onUpdate: st => {
        setProgressFor(ch.scene, st.progress);
        const ex = chapterPhases(st.progress, ch.items.length, entryOf(st)).exit;
        if (isDesktop()) {
          ch.text.style.opacity = String(1 - ex);
          ch.text.style.transform = `translateY(${-(40 * ex)}px)`;
        } else {
          ch.text.style.opacity = '';
          ch.text.style.transform = '';
        }
      },
    });
    if (ch.theme > 0) {
      ScrollTrigger.create({
        trigger: ch.section,
        start: 'top 140%',
        end: 'top 20%',
        onUpdate: st => setTheme(ch.theme - 1 + st.progress),
        onRefresh: st => { if (st.progress > 0) setTheme(ch.theme - 1 + st.progress); },
        onLeaveBack: () => setTheme(ch.theme - 1),
      });
    }
  });

  // Section finale : les particules dessinent le nom
  const outro = document.querySelector('[data-theme-trigger]');
  const c = Number(outro.dataset.themeTrigger);
  ScrollTrigger.create({
    trigger: outro,
    start: 'top bottom',
    end: 'top 30%',
    onUpdate: st => setTheme(c - 1 + st.progress),
    onRefresh: st => { if (st.progress > 0) setTheme(c - 1 + st.progress); },
    onLeaveBack: () => setTheme(c - 1),
  });

  // Inclinaison des carrousels au mouvement de la souris
  addEventListener('pointermove', e => {
    const x = e.clientX / innerWidth - 0.5, y = e.clientY / innerHeight - 0.5;
    chapters.forEach(ch => { ch.tilt.style.transform = `rotateY(${8 * x}deg) rotateX(${-(6 * y)}deg)`; });
  });

  addEventListener('load', () => ScrollTrigger.refresh());
}

/* ---------------------------------------------------------
   Scène WebGL
   --------------------------------------------------------- */
const MAIN_VERTEX = /* glsl */`
uniform float uTime;
uniform float uGather;
uniform float uBurst;
uniform float uSize;
uniform float uPixelRatio;
uniform float uTheme;
uniform float uSpin;
uniform vec4 uMouse;     // xy : souris (NDC) ; z : intensité ; w : largeur / hauteur
uniform vec2 uMouseLag;  // position retardée de la souris
uniform vec2 uMouseVel;  // vitesse lissée de la souris (NDC / s)
attribute vec3 aTarget;
attribute vec3 aMoney;
attribute vec3 aCoin;
attribute vec3 aName;
attribute float aSeed;
varying float vAlpha;
varying float vSeed;
varying float vMix;

float stage(float t, float from, float seed) {
  return smoothstep(0.0, 1.0, clamp((t - from) * 2.0 - seed * 0.5, 0.0, 1.0));
}

void main() {
  // Espace : la double croche se forme, puis éclate en champ d'étoiles au scroll.
  float g = smoothstep(0.0, 1.0, clamp(uGather * 1.25 - aSeed * 0.25, 0.0, 1.0));
  vec3 p = mix(position, aTarget, g);
  vec3 dir = normalize(aTarget + vec3(0.0001));
  p += dir * uBurst * (2.0 + aSeed * 7.0);
  float c = cos(uSpin), s = sin(uSpin);
  p = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
  p.x += sin(uTime * 0.35 + aSeed * 40.0) * 0.025;
  p.y += cos(uTime * 0.45 + aSeed * 30.0) * 0.025;

  // Paysage : rangées de courbes qui avancent vers la caméra.
  float zr = mod(aMoney.z + 40.0 + uTime * 0.9, 44.0) - 40.0;
  float hz = 0.4142 * (8.0 - zr);
  float nx = aMoney.x;
  float rw = aMoney.y;
  float rise = (nx + 1.0) * 0.85;
  float bumps = 0.32 * sin(nx * 4.2 + rw * 1.7) + 0.16 * sin(nx * 9.5 + rw * 0.63 + uTime * 0.25);
  vec3 au = vec3(nx * hz * 3.2, -3.4 + rise * 2.2 + bumps * 1.4 + zr * -0.06, zr);
  au.y += (aCoin.x - 0.5) * 0.03;
  float fadeC = smoothstep(-40.0, -30.0, zr) * (1.0 - smoothstep(0.0, 3.5, zr));

  // Signature : le nom vivant.
  vec3 na = aName;
  float flow = uTime * 0.7;
  na.x += sin(flow + aName.y * 3.0 + aSeed * 6.2832) * 0.035;
  na.y += cos(flow * 1.3 + aName.x * 2.0 + aSeed * 12.0) * 0.035;
  na.z += sin(uTime * 0.9 + aName.x * 0.8) * 0.18;
  float cyc = fract(uTime * 0.09 + aSeed * 7.31);
  float blown = step(0.75, fract(aSeed * 13.7)) * smoothstep(0.0, 0.4, cyc) * (1.0 - smoothstep(0.5, 1.0, cyc));
  na += vec3(0.9 + aSeed * 1.2, 0.5 + aSeed * 0.9, 0.6) * blown * 1.3;
  na.xy += vec2(sin(uTime * 1.7 + aSeed * 20.0), cos(uTime * 1.4 + aSeed * 9.0)) * blown * 0.25;
  float sweep = 0.5 + 0.5 * sin(aName.x * 0.9 - uTime * 1.8);
  float shimmer = 0.55 + 1.1 * pow(sweep, 4.0);

  float k1 = stage(uTheme, 0.0, aSeed);
  float k2 = stage(uTheme, 1.0, aSeed);
  p = mix(p, au, k1);
  p = mix(p, na, k2);

  vec4 mv = modelViewMatrix * vec4(p, 1.0);

  // Banc de poissons : près de la souris, les points s'écartent, glissent le long
  // de sa trajectoire et tourbillonnent, chacun avec son propre temps de réaction,
  // puis se reforment quand elle s'arrête. Calcul à l'écran, quelle que soit la profondeur.
  vec4 cp = projectionMatrix * mv;
  vec2 sp = cp.xy / max(cp.w, 0.0001);
  vec2 ms = mix(uMouse.xy, uMouseLag, aSeed * 0.85);
  vec2 dm = (sp - ms) * vec2(uMouse.w, 1.0);
  float dist = length(dm);
  float infl = uMouse.z * exp(-(dist * dist) / 0.1) * step(0.0, cp.w);
  vec2 away = dm / max(dist, 0.0001);
  vec2 side = vec2(-away.y, away.x);
  float along = dot(side, uMouseVel * vec2(uMouse.w, 1.0));
  vec2 push = away * (0.07 + 0.11 * aSeed)
            - side * along * (0.045 + 0.06 * aSeed)
            + side * 0.03 * sin(uTime * 2.2 + aSeed * 40.0);
  mv.xy += push * infl * (-mv.z) * 0.41421356;

  gl_Position = projectionMatrix * mv;
  float shaped = max(k1, k2);
  gl_PointSize = uSize * uPixelRatio * (0.5 + aSeed * aSeed * 1.6) * (6.0 / max(0.5, -mv.z)) * mix(1.0, 0.85, shaped);
  float aSpace = (0.12 + 0.45 * aSeed) * (1.0 - uBurst * 0.6);
  vAlpha = mix(aSpace, 0.2 + 0.55 * aSeed, shaped) * mix(1.0, 0.55 * shimmer * (1.0 - 0.45 * blown), k2);
  vAlpha *= mix(1.0, fadeC, k1 * (1.0 - k2));
  vSeed = aSeed;
  vMix = aSeed * aSeed;
}`;

const MAIN_FRAGMENT = /* glsl */`
uniform vec3 uColor;
uniform vec3 uColor2;
varying float vAlpha;
varying float vSeed;
varying float vMix;

void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float a = vAlpha * pow(1.0 - d * 2.0, 1.6);
  gl_FragColor = vec4(mix(uColor, uColor2, vMix), a);
  #include <colorspace_fragment>
}`;

const CLOUD_VERTEX = /* glsl */`
uniform float uGather;
uniform float uTime;
uniform float uSize;
uniform float uPixelRatio;
uniform vec3 uTint;
uniform float uFromSphere;
uniform vec3 uOrigin;
uniform float uScale;
uniform float uFit;
attribute vec3 aSphere;
attribute vec3 aTarget;
attribute vec3 aColor;
attribute float aSeed;
varying vec3 vColor;
varying float vAlpha;

void main() {
  // La capture « s'imprime » en vagues.
  float g = clamp(uGather * 1.3 - aSeed * 0.3, 0.0, 1.0);
  g = g * g * (3.0 - 2.0 * g);
  vec3 from = mix(position, (aSphere * uFit - uOrigin) / uScale, uFromSphere);
  vec3 p = mix(from, aTarget, g);
  float swirl = (1.0 - g) * 1.6;
  p.x += sin(uTime * 0.7 + aSeed * 30.0) * 0.12 * swirl;
  p.y += cos(uTime * 0.6 + aSeed * 21.0) * 0.12 * swirl;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize * uPixelRatio * mix(1.6, 1.0, g) * (8.0 / -mv.z);
  vColor = mix(uTint, aColor, smoothstep(0.35, 0.9, g));
  vAlpha = mix(0.35, 0.95, g);
}`;

const CLOUD_FRAGMENT = /* glsl */`
uniform float uFade;
varying vec3 vColor;
varying float vAlpha;

void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  gl_FragColor = vec4(vColor, vAlpha * uFade * (1.0 - d * 1.6));
  #include <colorspace_fragment>
}`;

// Vignette + grain (équivalent des effets de la référence)
const FinishShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uOffset: { value: 0.3 },
    uDarkness: { value: 0.7 },
    uNoise: { value: 0.05 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uOffset;
    uniform float uDarkness;
    uniform float uNoise;
    varying vec2 vUv;
    float rand(vec2 co) { return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float d = distance(vUv, vec2(0.5));
      c.rgb *= smoothstep(0.8, uOffset * 0.799, d * (uDarkness + uOffset));
      float n = rand(vUv * 731.0 + fract(uTime * 7.13) * 97.0);
      vec3 dodge = min(c.rgb / max(vec3(1.0 - n), vec3(0.001)), vec3(1.0));
      c.rgb = mix(c.rgb, dodge, uNoise);
      gl_FragColor = c;
    }`,
};

function sampleName(text, width, yOffset, fontFamily) {
  const W = 1200, H = 300;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let fs = 230;
  ctx.font = `600 ${fs}px ${fontFamily}`;
  const mw = ctx.measureText(text).width;
  if (mw > W * 0.95) { fs = Math.floor(fs * (W * 0.95) / mw); ctx.font = `600 ${fs}px ${fontFamily}`; }
  ctx.fillText(text, W / 2, H / 2);
  const data = ctx.getImageData(0, 0, W, H).data;
  const out = [];
  for (let y = 0; y < H; y += 2) {
    for (let x = 0; x < W; x += 2) {
      if (data[(W * y + x) * 4 + 3] > 128) out.push([(x / W - 0.5) * width, (0.5 - y / H) * width * 0.25 + yOffset]);
    }
  }
  return out;
}

/* Forme de la landing : une double croche (deux notes reliées par une barre).
   La forme est dessinée sur un canvas, puis échantillonnée : chaque point garde
   sa distance au bord, ce qui donne du volume (têtes bombées, hampes fines). */
const NOTE_HEIGHT = 4.0; // hauteur de la note dans la scène (la sphère faisait 3,8)
let noteCache = null;

function sampleNoteShape() {
  if (noteCache) return noteCache;
  const S = 600, STEP = 2, G = S / STEP;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  if (!ctx) return (noteCache = { edge: [], fill: [] });
  ctx.fillStyle = '#fff';
  // Têtes de note (ellipses inclinées)
  [[190, 430], [410, 390]].forEach(([x, y]) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.36);
    ctx.beginPath();
    ctx.ellipse(0, 0, 64, 45, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });
  // Hampes
  ctx.fillRect(238, 150, 17, 274);
  ctx.fillRect(458, 108, 17, 278);
  // Barre de ligature
  ctx.beginPath();
  ctx.moveTo(238, 150);
  ctx.lineTo(475, 108);
  ctx.lineTo(475, 158);
  ctx.lineTo(238, 200);
  ctx.closePath();
  ctx.fill();

  const data = ctx.getImageData(0, 0, S, S).data;
  const inside = new Uint8Array(G * G);
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    inside[y * G + x] = data[((y * STEP) * S + x * STEP) * 4 + 3] > 128 ? 1 : 0;
  }
  // Distance au bord (chanfrein 3-4, en pas de grille)
  const INF = 1e9, dist = new Float32Array(G * G);
  for (let i = 0; i < G * G; i++) dist[i] = inside[i] ? INF : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= G || y >= G ? 0 : dist[y * G + x]);
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    const i = y * G + x;
    if (!dist[i]) continue;
    dist[i] = Math.min(dist[i], at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4);
  }
  for (let y = G - 1; y >= 0; y--) for (let x = G - 1; x >= 0; x--) {
    const i = y * G + x;
    if (!dist[i]) continue;
    dist[i] = Math.min(dist[i], at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4);
  }

  // Centrage et mise à l'échelle
  // Centrage horizontal optique : à mi-chemin entre la boîte englobante et le
  // centre de masse (hampes + barre pèsent à droite, les têtes débordent à gauche).
  let minX = G, maxX = 0, minY = G, maxY = 0, sumX = 0, area = 0;
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) if (inside[y * G + x]) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    sumX += x; area++;
  }
  const cx = area ? ((minX + maxX) / 2 + sumX / area) / 2 : G / 2, cy = (minY + maxY) / 2;
  const scale = NOTE_HEIGHT / Math.max(1, maxY - minY);
  const edge = [], fill = [];
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    const i = y * G + x;
    if (!inside[i]) continue;
    const dPx = (dist[i] / 3) * STEP;                               // distance au bord en pixels canvas
    const half = 0.32 * Math.sqrt(clamp(dPx / 40, 0.06, 1));        // demi-épaisseur en profondeur
    const p = [(x - cx) * scale, -(y - cy) * scale, half];
    (dist[i] <= 4 ? edge : fill).push(p);
  }
  return (noteCache = { edge, fill, cell: scale });
}

const loadImage = src => new Promise((resolve, reject) => {
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => resolve(img);
  img.onerror = reject;
  img.src = src;
});

function buildMainGeometry(count, h, fontFamily) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(3 * count);
  const target = new Float32Array(3 * count);
  const money = new Float32Array(3 * count);
  const coin = new Float32Array(3 * count);
  const name = new Float32Array(3 * count);
  const seed = new Float32Array(count);
  const fit = Math.min(1, h / 0.85);
  const nameWidth = Math.min(10, 0.9 * (2 * Math.tan(THREE.MathUtils.degToRad(22.5)) * 8 * h)) / fit;
  const samples = sampleName(HERO.name, nameWidth, 2.3 / fit, fontFamily);
  const rnd = (a, b) => a + Math.random() * (b - a);
  const note = sampleNoteShape();
  const v = new THREE.Vector3();

  for (let e = 0; e < count; e++) {
    const row = e % 48;
    money.set([rnd(-1, 1), row, -40 + (44 / 48) * row], 3 * e);
    coin.set([Math.random(), 0, 0], 3 * e);
    const m = samples.length ? samples[(Math.random() * samples.length) | 0] : [rnd(-8, 8), rnd(-1, 3)];
    name.set([m[0] + rnd(-0.01, 0.01), m[1] + rnd(-0.01, 0.01), rnd(-0.4, 0.4)], 3 * e);
    v.randomDirection().multiplyScalar(5 + 10 * Math.random());
    pos.set([v.x, v.y, v.z], 3 * e);
    const k = Math.random();
    // 15 % : poussière d'étoiles autour de la note
    if (k < 0.15 || !note.fill.length) { target.set([v.x, v.y, v.z], 3 * e); seed[e] = 0.6 * Math.random(); continue; }
    // 35 % : contour de la note (net), 50 % : volume intérieur
    const list = k < 0.5 && note.edge.length ? note.edge : note.fill;
    const q = list[(Math.random() * list.length) | 0];
    const j = note.cell * 0.5;
    target.set([q[0] + rnd(-j, j), q[1] + rnd(-j, j), rnd(-1, 1) * q[2]], 3 * e);
    seed[e] = Math.random();
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aTarget', new THREE.BufferAttribute(target, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  geo.setAttribute('aMoney', new THREE.BufferAttribute(money, 3));
  geo.setAttribute('aCoin', new THREE.BufferAttribute(coin, 3));
  geo.setAttribute('aName', new THREE.BufferAttribute(name, 3));
  return geo;
}

// Anneau de lettres autour de la note
function buildRing(text, fontFamily) {
  const group = new THREE.Group();
  group.rotation.set(0.18, 0, 0.06);
  const chars = text.repeat(2).split('');
  const cache = new Map();
  const FONT_PX = 96, CH = Math.round(FONT_PX * 1.25), FONT_SIZE = 0.26;
  const glyph = ch => {
    if (cache.has(ch)) return cache.get(ch);
    const cv = document.createElement('canvas');
    const ctx = cv.getContext('2d');
    ctx.font = `400 ${FONT_PX}px ${fontFamily}`;
    const w = Math.max(8, Math.ceil(ctx.measureText(ch).width) + 8);
    cv.width = w; cv.height = CH;
    ctx.font = `400 ${FONT_PX}px ${fontFamily}`;
    ctx.fillStyle = '#f4f4f5';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ch, w / 2, CH / 2);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const g = { tex, w: (FONT_SIZE * CH / FONT_PX) * (w / CH), h: FONT_SIZE * CH / FONT_PX };
    cache.set(ch, g);
    return g;
  };
  chars.forEach((ch, i) => {
    if (ch === ' ') return;
    const n = (i / chars.length) * Math.PI * 2;
    const g = glyph(ch);
    const mat = new THREE.MeshBasicMaterial({ map: g.tex, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(g.w, g.h), mat);
    mesh.position.set(3 * Math.sin(n), 0, 3 * Math.cos(n));
    mesh.rotation.set(0, n, 0);
    group.add(mesh);
  });
  return group;
}

// Nuage de points qui reproduit une capture (arrivée / sortie d'un chapitre)
function createCloud({ source, ar, tint, fromSphere, lite }) {
  const cols = Math.round((lite ? 34 : 60) * (ar >= 1 ? 1.6 : 1));
  const ratio = 1 / ar;
  const rows = Math.round(cols * ratio);
  const n = cols * rows;
  const pos = new Float32Array(3 * n), sphere = new Float32Array(3 * n), target = new Float32Array(3 * n);
  const color = new Float32Array(3 * n), seed = new Float32Array(n);
  const v = new THREE.Vector3();
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      target.set([x / (cols - 1) - 0.5, (0.5 - y / (rows - 1)) * ratio, 0], 3 * i);
      v.randomDirection().multiplyScalar(1.5 + 3.5 * Math.random());
      pos.set([v.x, v.y, v.z], 3 * i);
      v.randomDirection().multiplyScalar(2.6 + 3.6 * Math.random());
      sphere.set([v.x, v.y, v.z], 3 * i);
      seed[i] = Math.random();
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSphere', new THREE.BufferAttribute(sphere, 3));
  geo.setAttribute('aTarget', new THREE.BufferAttribute(target, 3));
  const colorAttr = new THREE.BufferAttribute(color, 3);
  geo.setAttribute('aColor', colorAttr);
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));

  const sampler = document.createElement('canvas');
  sampler.width = cols; sampler.height = rows;
  const sctx = sampler.getContext('2d', { willReadFrequently: true });
  const sample = src => {
    try {
      // Recadrage « cover » identique à l'affichage de la carte
      const sw = src.videoWidth || src.naturalWidth, sh = src.videoHeight || src.naturalHeight;
      if (!sw || !sh) return false;
      const srcAr = sw / sh;
      let cw = sw, chh = sh, cx = 0, cy = 0;
      if (srcAr > ar) { cw = sh * ar; cx = (sw - cw) / 2; } else { chh = sw / ar; cy = (sh - chh) / 2; }
      sctx.drawImage(src, cx, cy, cw, chh, 0, 0, cols, rows);
      const d = sctx.getImageData(0, 0, cols, rows).data;
      for (let i = 0; i < n; i++) color.set([d[4 * i] / 255 * 0.9, d[4 * i + 1] / 255 * 0.9, d[4 * i + 2] / 255 * 0.9], 3 * i);
      colorAttr.needsUpdate = true;
      return true;
    } catch (err) { return false; }
  };
  loadImage(source).then(sample).catch(() => {});

  const uniforms = {
    uGather: { value: 0 }, uTime: { value: 0 }, uSize: { value: 2 }, uPixelRatio: { value: 1 },
    uFade: { value: 0 }, uTint: { value: new THREE.Color(tint) }, uFromSphere: { value: fromSphere ? 1 : 0 },
    uOrigin: { value: new THREE.Vector3() }, uScale: { value: 1 }, uFit: { value: 1 },
  };
  const points = new THREE.Points(geo, new THREE.ShaderMaterial({
    vertexShader: CLOUD_VERTEX, fragmentShader: CLOUD_FRAGMENT, uniforms,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  points.frustumCulled = false;
  const group = new THREE.Group();
  group.add(points);
  return { group, uniforms, sample };
}

async function initStage() {
  const container = document.getElementById('stage');
  const lite = MODE === 'lite';
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  } catch (err) {
    return false;
  }
  const dpr = lite ? 1 : Math.min(devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const bg = new THREE.Color(THEMES[0].background);
  scene.background = bg;
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
  camera.position.set(0, 0, 8);

  let composer = null, finish = null, bloom = null;
  if (!lite) {
    composer = new EffectComposer(renderer);
    composer.setPixelRatio(dpr);
    composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.7, 0.4, 0.92);
    composer.addPass(bloom);
    finish = new ShaderPass(FinishShader);
    composer.addPass(finish);
    composer.addPass(new OutputPass());
  }

  // Police chargée avant de dessiner le nom et l'anneau
  try { await Promise.all([document.fonts.load('600 230px Geist'), document.fonts.load('400 96px Geist')]); } catch (e) { /* police de secours */ }
  const fontFamily = getComputedStyle(document.body).fontFamily || 'sans-serif';

  const size = { w: 1, h: 1 };
  const mainGroup = new THREE.Group();
  scene.add(mainGroup);
  const uniforms = {
    uTime: { value: 0 }, uGather: { value: 0 }, uBurst: { value: 0 }, uSize: { value: 2 },
    uPixelRatio: { value: dpr }, uTheme: { value: 0 }, uSpin: { value: 0 },
    uMouse: { value: new THREE.Vector4(0, 0, 0, 1) }, uMouseLag: { value: new THREE.Vector2() }, uMouseVel: { value: new THREE.Vector2() },
    uColor: { value: new THREE.Color(THEMES[0].primary) }, uColor2: { value: new THREE.Color(THEMES[0].secondary) },
  };
  const material = new THREE.ShaderMaterial({
    vertexShader: MAIN_VERTEX, fragmentShader: MAIN_FRAGMENT, uniforms,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const count = lite ? 15000 : 60000;
  let geoKey = null;
  const points = new THREE.Points(undefined, material);
  points.frustumCulled = false;
  mainGroup.add(points);
  const ring = buildRing(HERO.ring, fontFamily);
  mainGroup.add(ring);

  const rebuild = () => {
    const h = Math.round(20 * (size.w / size.h)) / 20;
    if (h === geoKey) return;
    geoKey = h;
    const old = points.geometry;
    points.geometry = buildMainGeometry(count, h, fontFamily);
    if (old) old.dispose();
  };

  // Nuages d'images par chapitre (première et dernière carte)
  chapters.forEach(ch => {
    const first = ch.items[0], last = ch.items[ch.items.length - 1];
    const srcOf = it => (it.isVideo ? it.el.poster : it.el.currentSrc || it.el.src);
    ch.clouds = {
      a: createCloud({ source: srcOf(first), ar: first.ar, tint: THEMES[Math.min(MAX_THEME, ch.theme)].primary, fromSphere: ch.idx === 0, lite }),
      b: createCloud({ source: srcOf(last), ar: last.ar, tint: THEMES[Math.min(MAX_THEME, ch.theme + 1)].primary, fromSphere: false, lite }),
    };
    ch.clouds.prevExit = 0;
    scene.add(ch.clouds.a.group, ch.clouds.b.group);
  });

  let resizeTimer = 0;
  const resize = () => {
    size.w = container.clientWidth || innerWidth;
    size.h = container.clientHeight || innerHeight;
    renderer.setSize(size.w, size.h, false);
    if (composer) composer.setSize(size.w, size.h);
    camera.aspect = size.w / size.h;
    camera.updateProjectionMatrix();
    mainGroup.scale.setScalar(Math.min(1, (size.w / size.h) / 0.85));
  };
  resize();
  rebuild();
  let lastW = size.w;
  addEventListener('resize', () => {
    resize();
    // Comme la référence : on ne reconstruit que si la largeur change (barre d'adresse mobile)
    if (size.w !== lastW) {
      lastW = size.w;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(rebuild, 200);
    }
  });

  // Place un nuage sur la carte HTML correspondante
  const placeCloud = (cloud, ch, item) => {
    const rect = ch.anchor.getBoundingClientRect();
    const scaleK = ch.anchor.clientWidth ? rect.width / ch.anchor.clientWidth : 1;
    const cardW = (item.w || ch.anchor.clientWidth) * scaleK;
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    const l = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z;
    const u = l * (size.w / size.h);
    const nx = (cx / size.w) * 2 - 1, ny = 1 - (cy / size.h) * 2;
    cloud.group.position.set(nx * u, ny * l, 0);
    cloud.group.scale.setScalar(Math.max(0.0001, (cardW / size.w) * 2 * u));
    cloud.uniforms.uOrigin.value.copy(cloud.group.position);
    cloud.uniforms.uScale.value = cloud.group.scale.x;
    cloud.uniforms.uFit.value = Math.min(1, (size.w / size.h) / 0.85);
  };

  // Souris (écrans avec pointeur précis uniquement) : cible, position lissée,
  // position retardée, vitesse et « énergie » du banc
  const mouse = { tx: 0, ty: 0, x: 0, y: 0, lx: 0, ly: 0, vx: 0, vy: 0, energy: 0, active: false, seen: false };
  if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
    addEventListener('pointermove', e => {
      if (e.pointerType === 'touch') return;
      mouse.tx = (e.clientX / size.w) * 2 - 1;
      mouse.ty = 1 - (e.clientY / size.h) * 2;
      if (!mouse.seen) { mouse.x = mouse.lx = mouse.tx; mouse.y = mouse.ly = mouse.ty; mouse.seen = true; }
      mouse.active = true;
    }, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => { mouse.active = false; });
    addEventListener('blur', () => { mouse.active = false; });
  }
  const updateMouse = delta => {
    const px = mouse.x, py = mouse.y;
    mouse.x += (mouse.tx - mouse.x) * Math.min(1, delta * 10);
    mouse.y += (mouse.ty - mouse.y) * Math.min(1, delta * 10);
    mouse.lx += (mouse.x - mouse.lx) * Math.min(1, delta * 2.2);
    mouse.ly += (mouse.y - mouse.ly) * Math.min(1, delta * 2.2);
    if (delta > 0) {
      mouse.vx += ((mouse.x - px) / delta - mouse.vx) * Math.min(1, delta * 6);
      mouse.vy += ((mouse.y - py) / delta - mouse.vy) * Math.min(1, delta * 6);
    }
    const speed = Math.hypot(mouse.vx, mouse.vy);
    // Au repos le banc se reforme presque entièrement ; il s'agite quand la souris file
    const target = mouse.active ? 0.3 + Math.min(0.7, speed * 0.6) : 0;
    mouse.energy += (target - mouse.energy) * Math.min(1, delta * (target > mouse.energy ? 6 : 1.4));
    const k = Math.min(1, 1.5 / Math.max(speed, 1e-6));
    uniforms.uMouse.value.set(mouse.x, mouse.y, mouse.energy, size.w / size.h);
    uniforms.uMouseLag.value.set(mouse.lx, mouse.ly);
    uniforms.uMouseVel.value.set(mouse.vx * k, mouse.vy * k);
  };

  const clock = new THREE.Clock();
  let start = null, spin = 0;
  const bgTarget = new THREE.Color();

  renderer.setAnimationLoop(() => {
    const delta = Math.min(clock.getDelta(), 0.1);
    const t = clock.elapsedTime;
    if (start === null) start = t;
    const s = stage;

    // Note / étoiles / paysage / nom
    const progress = s.scene === 'home' ? s.progress : s.scene.startsWith('chapter-') ? s.homeProgress : 1;
    uniforms.uTime.value = t;
    uniforms.uGather.value = Math.min(1, (t - start) / 2.8);
    uniforms.uBurst.value += (progress - uniforms.uBurst.value) * 0.1;
    uniforms.uTheme.value += (s.theme - uniforms.uTheme.value) * 0.08;
    // La note se balance doucement (toujours lisible de face) ; une fois éclatée,
    // le champ d'étoiles reprend la lente rotation continue de la référence.
    spin += 0.05 * delta * (1 - Math.min(1, s.theme));
    const sway = 0.38 * Math.sin(t * 0.28);
    const b = clamp01(uniforms.uBurst.value);
    uniforms.uSpin.value = sway * (1 - b) + spin * b;
    const th = themeAt(uniforms.uTheme.value);
    uniforms.uColor.value.set(th.primary);
    uniforms.uColor2.value.set(th.secondary);
    updateMouse(delta);

    // Anneau de texte
    const ringIn = clamp01((t - start - 1.6) / 1.2);
    const ringOut = Math.max(0, 1 - progress / 0.55);
    ring.rotation.y = -(0.22 * t);
    ring.scale.setScalar(1 + 1.8 * progress);
    ring.visible = ringOut > 0;
    ring.children.forEach(m => { m.material.opacity = ringIn * ringOut; });

    // Fond
    bgTarget.set(themeAt(s.theme).background);
    bg.lerp(bgTarget, 0.08);

    // Nuages d'images
    chapters.forEach(ch => {
      const { a, b } = ch.clouds;
      const active = s.scene === ch.scene;
      a.group.visible = active;
      b.group.visible = active;
      if (!active) { ch.clouds.prevExit = 0; return; }
      const ph = chapterPhases(s.progress, ch.items.length, s.entry);
      const gather = ph.gather, exit = ph.exit;
      const amountA = a.uniforms.uFromSphere.value ? smoothstep(0, 0.35, gather) : 0.3 + 0.7 * smoothstep(0, 0.25, gather);
      a.uniforms.uGather.value = gather;
      a.uniforms.uFade.value = exit > 0 ? 0 : amountA * (1 - smoothstep(0.85, 1, gather));
      b.uniforms.uGather.value = 1 - exit;
      b.uniforms.uFade.value = exit > 0 ? smoothstep(0, 0.15, exit) * (1 - 0.7 * exit * exit) : 0;
      // Dernière carte vidéo : on capture l'image affichée au moment où elle se dissout
      const last = ch.items[ch.items.length - 1];
      if (exit > 0 && ch.clouds.prevExit === 0 && last.isVideo && last.el.readyState >= 2) b.sample(last.el);
      ch.clouds.prevExit = exit;
      [a, b].forEach(c => { c.uniforms.uTime.value = t; c.uniforms.uPixelRatio.value = dpr; });
      if (a.uniforms.uFade.value > 0) placeCloud(a, ch, ch.items[0]);
      if (b.uniforms.uFade.value > 0) placeCloud(b, ch, last);
    });

    if (composer) {
      finish.uniforms.uTime.value = t;
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  });

  renderer.domElement.addEventListener('webglcontextlost', () => {
    renderer.setAnimationLoop(null);
    document.documentElement.classList.add('is-static');
  }, { once: true });

  return true;
}

/* ---------------------------------------------------------
   Version statique (mouvement réduit)
   --------------------------------------------------------- */
function initStatic() {
  document.documentElement.classList.add('is-static');
  chapters.forEach(ch => {
    layoutCards(ch);
    ch.items.forEach((it, i) => {
      if (i > 2) { it.el.style.display = 'none'; return; }
      it.el.style.transform = `translateX(${(i - 1) * 42}%) rotate(${(i - 1) * 5}deg) scale(${i === 1 ? 1 : 0.88})`;
      it.el.style.zIndex = i === 1 ? '2' : '1';
      if (it.isVideo) { it.el.controls = true; it.el.play().catch(() => {}); }
    });
  });
}

/* ---------------------------------------------------------
   Démarrage
   --------------------------------------------------------- */
function boot() {
  initNav();

  if (MODE === 'static' || !window.gsap || !window.ScrollTrigger || !window.Lenis) {
    initStatic();
    return;
  }

  const relayout = () => { chapters.forEach(ch => { sizeCaption(ch); layoutCards(ch); ch.lastT = null; }); driveCarousels(stage); };
  chapters.forEach(ch => { sizeCaption(ch); layoutCards(ch); });
  subscribers.add(driveCarousels);
  driveCarousels(stage);
  addEventListener('resize', relayout);
  if (document.fonts) document.fonts.ready.then(relayout);

  initScroll();
  initStage().then(ok => {
    if (!ok) document.documentElement.classList.add('is-static');
    window.ScrollTrigger.refresh();
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
