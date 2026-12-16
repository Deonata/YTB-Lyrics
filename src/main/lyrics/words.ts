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

/**
 * Marge respiratoire en fin de ligne avant la ligne suivante.
 */
const LINE_TAIL_MARGIN_MAX_SECONDS = 0.4;
const LINE_TAIL_MARGIN_RATIO = 0.08;

/**
 * Cadence naturelle de chant : calibrée entre le débit trop rapide (7 car/s,
 * qui finissait 2 s trop tôt) et l'étirement sur tout l'écart (qui traînait
 * en retard dès qu'il y avait une pause entre deux phrases).
 */
const NATURAL_BASE_SECONDS = 0.45;
const NATURAL_CHARS_PER_SECOND = 5.4;
const EXTRA_HOLD_SHARE = 0.28;
const EXTRA_HOLD_MAX_SECONDS = 0.55;

/**
 * Légère emphase sur le dernier mot (tenue finale), sans écraser le début de
 * ligne.
 */
const LAST_WORD_WEIGHT = 1.3;

/** Pause respiratoire naturelle après une ponctuation en milieu de ligne. */
const SOFT_PUNCT_RE = /[,;:、]$/;
const HARD_PUNCT_RE = /[.!?…—–。！？]$/;
const STRIP_PUNCT_RE = /[\p{P}\p{S}]/gu;
const VOWEL_GROUP_RE = /[aeiouyàâäéèêëîïôöùûüœæ]+/gi;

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

/**
 * Estime le nombre de syllabes chantées d'un mot (français/anglais/CJK) :
 * bien plus fidèle que le nombre brut de lettres (« chantaient » = 2 syllabes,
 * pas 10 lettres chantées).
 */
function syllableCount(text: string): number {
  const clean = text.replace(STRIP_PUNCT_RE, '').toLowerCase();
  if (!clean) return 1;
  if (CJK_RE.test(clean)) return [...clean].length;
  const groups = clean.match(VOWEL_GROUP_RE);
  if (!groups) return 1;
  let count = groups.length;
  // Un « e » muet final en français ou anglais ne se chante généralement pas en
  // syllabe pleine quand le mot en a déjà d'autres.
  if (count > 1 && clean.length > 3 && /[^aeiouy]es?$/.test(clean)) {
    count -= 1;
  }
  return Math.max(1, count);
}

function weightOf(text: string, index: number, total: number): number {
  const chars = spokenLength(text);
  const syl = syllableCount(text);
  let w = syl * 2.4 + chars * 0.4;
  if (total > 1 && index === total - 1) {
    w *= LAST_WORD_WEIGHT;
  }
  if (index < total - 1) {
    if (HARD_PUNCT_RE.test(text)) {
      w += 2.2;
    } else if (SOFT_PUNCT_RE.test(text)) {
      w += 1.2;
    }
  }
  return w;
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

function estimateLine(line: LyricLine, gap: number): LyricLine {
  const words = tokenize(line.text);
  if (words.length === 0) return line;

  const chars = words.reduce((sum, w) => sum + spokenLength(w.text), 0);
  const margin = Math.min(LINE_TAIL_MARGIN_MAX_SECONDS, gap * LINE_TAIL_MARGIN_RATIO);
  const usableGap = Math.max(MIN_GAP_SECONDS, gap - margin);
  const naturalSinging = NATURAL_BASE_SECONDS + chars / NATURAL_CHARS_PER_SECOND;
  // Si l'écart est court (chant continu), on remplit tout `usableGap`.
  // S'il y a une pause après la phrase, on ne l'étire que légèrement au-delà
  // du débit naturel pour ne pas prendre de retard sur la voix.
  const window =
    usableGap <= naturalSinging
      ? usableGap
      : naturalSinging + Math.min(EXTRA_HOLD_MAX_SECONDS, (usableGap - naturalSinging) * EXTRA_HOLD_SHARE);

  const weights = words.map((w, i) => weightOf(w.text, i, words.length));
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
            word.time + (spokenLength(word.text) * LAST_WORD_WEIGHT) / 5 + 0.25,
          );
    }
    // Une fin incohérente (avant le début) rendrait le remplissage instantané.
    return { ...word, end: Math.max(end, word.time + 0.05) };
  });
  return { ...line, words };
}

export function timeWords(lines: LyricLine[], durationSeconds: number): LyricLine[] {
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
    return estimateLine(line, gap);
  });
}
