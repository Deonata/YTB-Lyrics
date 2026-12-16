import type { LyricLine, LyricWord } from '../../shared/types';

/**
 * Horodatage mot à mot de toutes les lignes, juste avant l'envoi à la PiP.
 *
 * Les mots fournis par la source (yrc, LRC « enhanced ») sont gardés tels quels
 * et seulement complétés d'une fin. Les autres lignes sont découpées et
 * estimées. Fait ici plutôt que dans le renderer : c'est testable, et une
 * amélioration profite aussi aux paroles déjà en cache.
 *
 * Paramètres mesurés par `npm run calibrer:mots` contre le mot-à-mot réel de
 * NetEase (22 morceaux, 6 244 débuts de mots, surtout en anglais) : erreur
 * moyenne 442 → 345 ms, et le gain tient en validation croisée (chaque moitié
 * du corpus réglée sur l'autre).
 */

/** Durée de chant d'une ligne : `BASE + caractères / DÉBIT`, bornée par l'écart. */
const WINDOW_BASE_SECONDS = 0.35;
const WINDOW_CHARS_PER_SECOND = 7;
const MIN_ADAPTIVE_CPS = 5;
const MAX_ADAPTIVE_CPS = 11.5;

/**
 * Le dernier mot d'une ligne est presque toujours tenu : c'est le facteur le
 * plus rentable de la calibration (à lui seul, ~20 % d'erreur en moins).
 */
const LAST_WORD_WEIGHT = 2;

/** Pause respiratoire naturelle après une ponctuation en milieu de ligne. */
const SOFT_PUNCT_RE = /[,;:、]$/;
const HARD_PUNCT_RE = /[.!?…—–。！？]$/;
const STRIP_PUNCT_RE = /[\p{P}\p{S}]/gu;

/** Sans suivante ni durée connue, la dernière ligne dure au plus ça. */
const FALLBACK_LINE_SECONDS = 4;
const MIN_GAP_SECONDS = 0.4;

/** Écritures sans espaces entre les mots : chaque caractère y est une syllabe chantée. */
const CJK_RE = /[぀-ヿ㐀-鿿豈-﫿]/;

const INSTRUMENTAL_NOTES = 3;

function spokenLength(text: string): number {
  const clean = text.replace(STRIP_PUNCT_RE, '');
  return Math.max(1, [...clean].length);
}

function weightOf(text: string, isLast: boolean): number {
  let w = spokenLength(text);
  if (isLast) {
    w *= LAST_WORD_WEIGHT;
  } else if (HARD_PUNCT_RE.test(text)) {
    w += 3;
  } else if (SOFT_PUNCT_RE.test(text)) {
    w += 1.8;
  }
  return w;
}

/**
 * Estime la cadence propre au morceau (caractères/s) à partir des lignes
 * régulières, puis la lisse avec la valeur de référence : une ballade lente
 * remplit plus posément, un morceau rapide suit le débit.
 */
function estimateTrackCps(lines: LyricLine[]): number {
  const rates: number[] = [];
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i]!;
    const next = lines[i + 1]!;
    if (!line.text) continue;
    const gap = next.time - line.time;
    if (gap < 0.7 || gap > 10) continue;
    const chars = spokenLength(line.text.replace(/\s+/g, ''));
    if (chars < 6) continue;
    rates.push(chars / gap);
  }
  if (rates.length < 4) return WINDOW_CHARS_PER_SECOND;
  rates.sort((a, b) => a - b);
  const med = rates[Math.floor(rates.length / 2)]!;
  // Moyenne pondérée avec le défaut (7 car/s) pour éviter les extrêmes sur un
  // morceau très espacé (silences inclus dans `gap`).
  const blended = WINDOW_CHARS_PER_SECOND * 0.45 + (med * 1.15) * 0.55;
  return Math.max(MIN_ADAPTIVE_CPS, Math.min(MAX_ADAPTIVE_CPS, blended));
}

/** Découpe une ligne en mots ; les blocs japonais ou chinois en caractères. */
function tokenize(text: string): LyricWord[] {
  const words: LyricWord[] = [];
  for (const token of text.split(/\s+/)) {
    if (!token) continue;
    if (CJK_RE.test(token) && [...token].length > 1) {
      // Un seul span pour toute une phrase japonaise se remplirait d'un bloc,
      // et sur plusieurs rangées à la fois quand la ligne passe à la ligne.
      const chars = [...token];
      chars.forEach((char, i) => {
        const word: LyricWord = { time: 0, text: char };
        if (i < chars.length - 1) word.space = false;
        words.push(word);
      });
    } else {
      words.push({ time: 0, text: token });
    }
  }
  return words;
}

/** Répartit `words` sur `[start, start + window]` au prorata de leurs poids. */
function spread(words: LyricWord[], weights: number[], start: number, window: number): void {
  const total = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  words.forEach((word, i) => {
    word.time = start + window * (acc / total);
    acc += weights[i]!;
    word.end = start + window * (acc / total);
  });
}

function estimateLine(line: LyricLine, gap: number, cps: number): LyricLine {
  const words = tokenize(line.text);
  if (words.length === 0) return line;

  const chars = words.reduce((sum, w) => sum + spokenLength(w.text), 0);
  const window = Math.min(gap, WINDOW_BASE_SECONDS + chars / cps);
  const weights = words.map((w, i) => weightOf(w.text, i === words.length - 1));
  spread(words, weights, line.time, window);
  return { ...line, words, estimated: true };
}

/** Passage instrumental : les notes s'étirent sur tout l'écart, signe que le morceau avance. */
function instrumentalLine(line: LyricLine, gap: number): LyricLine {
  const words: LyricWord[] = Array.from({ length: INSTRUMENTAL_NOTES }, () => ({
    time: 0,
    text: '♪',
  }));
  spread(words, words.map(() => 1), line.time, gap);
  return { ...line, words, estimated: true };
}

/** Complète des mots réels : chacun reçoit une fin, sans jamais déborder la ligne suivante. */
function completeLine(line: LyricLine, lineEnd: number): LyricLine {
  const source = line.words!;
  const words = source.map((word, i) => {
    const next = source[i + 1];
    let end = word.end;
    if (end === undefined) {
      end = next
        ? next.time
        : Math.min(
            lineEnd,
            word.time + (spokenLength(word.text) * LAST_WORD_WEIGHT) / WINDOW_CHARS_PER_SECOND + 0.2,
          );
    }
    // Une fin incohérente (avant le début) rendrait le remplissage instantané.
    return { ...word, end: Math.max(end, word.time + 0.05) };
  });
  return { ...line, words };
}

export function timeWords(lines: LyricLine[], durationSeconds: number): LyricLine[] {
  const cps = estimateTrackCps(lines);
  return lines.map((line, i) => {
    const next = lines[i + 1];
    const lineEnd = next
      ? next.time
      : durationSeconds > line.time
        ? durationSeconds
        : line.time + FALLBACK_LINE_SECONDS;
    const gap = Math.max(MIN_GAP_SECONDS, lineEnd - line.time);

    if (!line.text) return instrumentalLine(line, gap);
    if (line.words && line.words.length > 0 && !line.estimated) return completeLine(line, lineEnd);
    return estimateLine(line, gap, cps);
  });
}
