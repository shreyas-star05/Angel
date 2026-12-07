// Hand-drawn SVG art: Angel the mascot, mood faces, the journal lock.
import { raw } from './util.js';

const INK = '#1C1A3A';

/** mood: happy | wow | worried | sleepy | proud */
export function mascot(mood = 'happy', cls = 'mascot') {
  const eyes = mood === 'sleepy'
    ? `<path d="M41 67 Q47 72 53 67" stroke="${INK}" stroke-width="3.5" fill="none" stroke-linecap="round"/><path d="M67 67 Q73 72 79 67" stroke="${INK}" stroke-width="3.5" fill="none" stroke-linecap="round"/>`
    : mood === 'proud'
      ? `<path d="M41 69 Q47 63 53 69" stroke="${INK}" stroke-width="3.5" fill="none" stroke-linecap="round"/><path d="M67 69 Q73 63 79 69" stroke="${INK}" stroke-width="3.5" fill="none" stroke-linecap="round"/>`
      : `<ellipse cx="47" cy="67" rx="4.6" ry="6.2" fill="${INK}"/><ellipse cx="73" cy="67" rx="4.6" ry="6.2" fill="${INK}"/><circle cx="48.6" cy="64.6" r="1.7" fill="#fff"/><circle cx="74.6" cy="64.6" r="1.7" fill="#fff"/>`;
  const mouth = {
    happy: `<path d="M52 81 Q60 89 68 81" stroke="${INK}" stroke-width="3.5" fill="none" stroke-linecap="round"/>`,
    proud: `<path d="M50 79 Q60 93 70 79 Z" fill="${INK}" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/><path d="M55 85 Q60 89 65 85" stroke="#FF7AB8" stroke-width="3" fill="none" stroke-linecap="round"/>`,
    wow: `<ellipse cx="60" cy="84" rx="5" ry="6" fill="${INK}"/>`,
    worried: `<path d="M51 85 Q55.5 80 60 85 T69 85" stroke="${INK}" stroke-width="3.5" fill="none" stroke-linecap="round"/>`,
    sleepy: `<path d="M55 83 Q60 86 65 83" stroke="${INK}" stroke-width="3.5" fill="none" stroke-linecap="round"/>`,
  }[mood] || '';
  const brows = mood === 'worried' ? `<path d="M40 56 L52 59" stroke="${INK}" stroke-width="3" stroke-linecap="round"/><path d="M80 56 L68 59" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` : '';
  const zz = mood === 'sleepy' ? `<text x="92" y="44" font-family="Fredoka" font-weight="700" font-size="16" fill="${INK}">z</text><text x="102" y="32" font-family="Fredoka" font-weight="700" font-size="12" fill="${INK}">z</text>` : '';
  return raw(`<svg class="${cls}" viewBox="0 0 120 120" aria-hidden="true">
  <ellipse cx="60" cy="112" rx="28" ry="4.5" fill="${INK}" opacity=".14"/>
  <g class="wing-l"><path d="M30 66 C12 56 4 76 16 84 C8 92 20 100 32 90 Z" fill="var(--mascot)" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/></g>
  <g class="wing-r"><path d="M90 66 C108 56 116 76 104 84 C112 92 100 100 88 90 Z" fill="var(--mascot)" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/></g>
  <path d="M60 32 C86 32 97 50 97 72 C97 94 81 106 60 106 C39 106 23 94 23 72 C23 50 34 32 60 32 Z" fill="var(--mascot)" stroke="${INK}" stroke-width="3.5"/>
  <path d="M33 58 C36 45 46 38 58 37" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none" opacity=".9"/>
  <g class="halo"><ellipse cx="60" cy="18" rx="25" ry="7.5" fill="none" stroke="${INK}" stroke-width="9"/><ellipse cx="60" cy="18" rx="25" ry="7.5" fill="none" stroke="#FFD23F" stroke-width="4.5"/></g>
  <ellipse cx="40" cy="79" rx="7" ry="4.5" fill="var(--cheek)"/><ellipse cx="80" cy="79" rx="7" ry="4.5" fill="var(--cheek)"/>
  ${brows}${eyes}${mouth}${zz}
</svg>`);
}

/** Small logo: a halo over a rounded "A" tile. */
export function brandMark() {
  return raw(`<svg viewBox="0 0 40 40" aria-hidden="true">
  <rect x="3" y="9" width="32" height="28" rx="10" fill="#FFD23F" stroke="${INK}" stroke-width="2.5"/>
  <path d="M12.5 31 L19 15 L25.5 31 M14.8 25.5 H23.2" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <ellipse cx="22" cy="6" rx="9" ry="3" fill="none" stroke="${INK}" stroke-width="4.5"/><ellipse cx="22" cy="6" rx="9" ry="3" fill="none" stroke="#FFF" stroke-width="1.8"/>
</svg>`);
}

export const MOODS = [
  { v: 1, label: 'Awful', color: '#FF5E4D' },
  { v: 2, label: 'Meh', color: '#FF9F2E' },
  { v: 3, label: 'Okay', color: '#FFD23F' },
  { v: 4, label: 'Good', color: '#2FCF8B' },
  { v: 5, label: 'Great', color: '#FF7AB8' },
];

export function moodFace(v) {
  const m = MOODS.find((x) => x.v === v) || MOODS[2];
  const eyes = v === 5
    ? `<path d="M13.5 19 Q16.5 15.5 19.5 19" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/><path d="M24.5 19 Q27.5 15.5 30.5 19" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>`
    : `<circle cx="16.5" cy="18.5" r="2.4" fill="${INK}"/><circle cx="27.5" cy="18.5" r="2.4" fill="${INK}"/>`;
  const mouth = {
    1: `<path d="M14.5 31 Q22 24.5 29.5 31" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>`,
    2: `<path d="M15.5 30 Q22 27 28.5 29" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>`,
    3: `<path d="M15.5 28.5 L28.5 28.5" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>`,
    4: `<path d="M14.5 26.5 Q22 33.5 29.5 26.5" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>`,
    5: `<path d="M13.5 25 Q22 37 30.5 25 Z" fill="${INK}" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`,
  }[v] || '';
  const brows = v === 1 ? `<path d="M12.5 13.5 L19 15.5" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/><path d="M31.5 13.5 L25 15.5" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/>` : '';
  return raw(`<svg viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="19.5" fill="${m.color}" stroke="${INK}" stroke-width="2.6"/>${brows}${eyes}${mouth}</svg>`);
}

export function lockArt() {
  return raw(`<svg class="lock-art" viewBox="0 0 120 120" aria-hidden="true">
  <ellipse cx="60" cy="112" rx="30" ry="4.5" fill="${INK}" opacity=".18"/>
  <path d="M40 54 V40 C40 28 49 20 60 20 C71 20 80 28 80 40 V54" fill="none" stroke="${INK}" stroke-width="12" stroke-linecap="round"/>
  <path d="M40 54 V40 C40 28 49 20 60 20 C71 20 80 28 80 40 V54" fill="none" stroke="#E9E4FF" stroke-width="6" stroke-linecap="round"/>
  <rect x="26" y="50" width="68" height="56" rx="16" fill="#FFD23F" stroke="${INK}" stroke-width="3.5"/>
  <circle cx="60" cy="74" r="7" fill="${INK}"/><path d="M60 78 V90" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>
  <path d="M36 62 Q38 56 44 56" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round"/>
  <g class="halo"><ellipse cx="60" cy="8" rx="20" ry="5.5" fill="none" stroke="${INK}" stroke-width="7"/><ellipse cx="60" cy="8" rx="20" ry="5.5" fill="none" stroke="#FFD23F" stroke-width="3"/></g>
</svg>`);
}

export function sparkles(cls = 'spark') {
  return raw(`<svg class="${cls}" viewBox="0 0 80 80" aria-hidden="true">
  <path d="M52 8 L56 22 L70 26 L56 30 L52 44 L48 30 L34 26 L48 22 Z" fill="#fff" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>
  <path d="M26 40 L28.5 47.5 L36 50 L28.5 52.5 L26 60 L23.5 52.5 L16 50 L23.5 47.5 Z" fill="#fff" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>
</svg>`);
}
