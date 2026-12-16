/**
 * Conversion japonais (kanji + hiragana + katakana) → rōmaji (Hepburn).
 *
 * Utilise `kuromoji` (analyseur morphologique local, 100 % hors-ligne).
 * Le dictionnaire n'est chargé qu'au premier morceau contenant des kana :
 * aucun coût au démarrage ni en mémoire pour les morceaux non japonais.
 */
import path from 'node:path';
import type { LyricLine, LyricWord, RomajiMode } from '../../shared/types';

interface KuromojiToken {
  surface_form: string;
  pos: string;
  pos_detail_1: string;
  reading?: string;
}

interface KuromojiTokenizer {
  tokenize(text: string): KuromojiToken[];
}

interface KuromojiModule {
  builder(options: { dicPath: string }): {
    build(callback: (err: Error | null, tokenizer: KuromojiTokenizer) => void): void;
  };
}

/** Hiragana ou katakana : distingue un morceau japonais d'un morceau chinois. */
const KANA_RE = /[\u3040-\u309f\u30a0-\u30ff]/;
/** Tout caractère japonais (kana ou kanji). */
const JP_CHAR_RE = /[\u3040-\u309f\u30a0-\u30ff\u3400-\u9fff\uf900-\ufaff]/;

const DIGRAPHS: Record<string, string> = {
  キャ: 'kya', キュ: 'kyu', キョ: 'kyo',
  シャ: 'sha', シュ: 'shu', ショ: 'sho',
  チャ: 'cha', チュ: 'chu', チョ: 'cho',
  ニャ: 'nya', ニュ: 'nyu', ニョ: 'nyo',
  ヒャ: 'hya', ヒュ: 'hyu', ヒョ: 'hyo',
  ミャ: 'mya', ミュ: 'myu', ミョ: 'myo',
  リャ: 'rya', リュ: 'ryu', リョ: 'ryo',
  ギャ: 'gya', ギュ: 'gyu', ギョ: 'gyo',
  ジャ: 'ja',  ジュ: 'ju',  ジョ: 'jo',
  ヂャ: 'ja',  ヂュ: 'ju',  ヂョ: 'jo',
  ビャ: 'bya', ビュ: 'byu', ビョ: 'byo',
  ピャ: 'pya', ピュ: 'pyu', ピョ: 'pyo',
  ティ: 'ti',  ディ: 'di',  トゥ: 'tu',  ドゥ: 'du',
  ファ: 'fa',  フィ: 'fi',  フェ: 'fe',  フォ: 'fo',
  ウィ: 'wi',  ウェ: 'we',  ウォ: 'wo',
  ヴァ: 'va',  ヴィ: 'vi',  ヴェ: 've',  ヴォ: 'vo',
  シェ: 'she', ジェ: 'je',  チェ: 'che',
  ツァ: 'tsa', ツィ: 'tsi', ツェ: 'tse', ツォ: 'tso',
};

const MONOGRAPHS: Record<string, string> = {
  ア: 'a',  イ: 'i',  ウ: 'u',  エ: 'e',  オ: 'o',
  カ: 'ka', キ: 'ki', ク: 'ku', ケ: 'ke', コ: 'ko',
  サ: 'sa', シ: 'shi', ス: 'su', セ: 'se', ソ: 'so',
  タ: 'ta', チ: 'chi', ツ: 'tsu', テ: 'te', ト: 'to',
  ナ: 'na', ニ: 'ni', ヌ: 'nu', ネ: 'ne', ノ: 'no',
  ハ: 'ha', ヒ: 'hi', フ: 'fu', ヘ: 'he', ホ: 'ho',
  マ: 'ma', ミ: 'mi', ム: 'mu', メ: 'me', モ: 'mo',
  ヤ: 'ya', ユ: 'yu', ヨ: 'yo',
  ラ: 'ra', リ: 'ri', ル: 'ru', レ: 're', ロ: 'ro',
  ワ: 'wa', ヰ: 'i',  ヱ: 'e',  ヲ: 'o',  ン: 'n',
  ガ: 'ga', ギ: 'gi', グ: 'gu', ゲ: 'ge', ゴ: 'go',
  ザ: 'za', ジ: 'ji', ズ: 'zu', ゼ: 'ze', ゾ: 'zo',
  ダ: 'da', ヂ: 'ji', ヅ: 'zu', デ: 'de', ド: 'do',
  バ: 'ba', ビ: 'bi', ブ: 'bu', ベ: 'be', ボ: 'bo',
  パ: 'pa', ピ: 'pi', プ: 'pu', ペ: 'pe', ポ: 'po',
  ヴ: 'vu',
  ァ: 'a',  ィ: 'i',  ゥ: 'u',  ェ: 'e',  ォ: 'o',
  ャ: 'ya', ュ: 'yu', ョ: 'yo',
  ヵ: 'ka', ヶ: 'ke',
};

/** Hiragana → Katakana pour passer par une seule table Hepburn. */
function toKatakana(text: string): string {
  return text.replace(/[\u3041-\u3096]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) + 0x60),
  );
}

/** Convertit une chaîne katakana/hiragana en rōmaji Hepburn. */
export function kanaToRomaji(input: string): string {
  const kata = toKatakana(input);
  let out = '';
  let i = 0;

  while (i < kata.length) {
    const ch = kata[i]!;

    // Sokuon (ッ) : double la consonne suivante (ch → tch).
    if (ch === 'ッ') {
      const nextTwo = kata.slice(i + 1, i + 3);
      const nextOne = kata[i + 1] ?? '';
      const nextRom = DIGRAPHS[nextTwo] ?? MONOGRAPHS[nextOne] ?? '';
      if (nextRom.startsWith('ch')) out += 't';
      else if (/^[a-z]/.test(nextRom) && !/^[aeiou]/.test(nextRom)) out += nextRom[0];
      i += 1;
      continue;
    }

    // Allongement (ー) : répète la voyelle précédente.
    if (ch === 'ー') {
      const last = out[out.length - 1];
      if (last && 'aeiou'.includes(last)) out += last;
      i += 1;
      continue;
    }

    const pair = kata.slice(i, i + 2);
    if (DIGRAPHS[pair]) {
      out += DIGRAPHS[pair];
      i += 2;
      continue;
    }

    if (MONOGRAPHS[ch]) {
      // « n » devant voyelle ou « y » : apostrophe de séparation (ex. ren'ai).
      if (ch === 'ン') {
        const nextTwo = kata.slice(i + 1, i + 3);
        const nextOne = kata[i + 1] ?? '';
        const nextRom = DIGRAPHS[nextTwo] ?? MONOGRAPHS[nextOne] ?? '';
        out += /^[aeiouy]/.test(nextRom) ? "n'" : 'n';
      } else {
        out += MONOGRAPHS[ch];
      }
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

let tokenizerPromise: Promise<KuromojiTokenizer | null> | null = null;

function resolveDictPath(): string {
  const pkgPath = require.resolve('kuromoji/package.json');
  const dictDir = path.join(path.dirname(pkgPath), 'dict');
  // Dans un exécutable Electron packagé avec asarUnpack, kuromoji lit plus
  // sûrement depuis app.asar.unpacked.
  return dictDir.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
}

function getTokenizer(): Promise<KuromojiTokenizer | null> {
  if (tokenizerPromise) return tokenizerPromise;
  tokenizerPromise = new Promise((resolve) => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const kuromoji = require('kuromoji') as KuromojiModule;
      kuromoji.builder({ dicPath: resolveDictPath() }).build((err, tokenizer) => {
        if (err) {
          console.warn('[romaji] chargement du dictionnaire kuromoji impossible :', err.message);
          resolve(null);
          return;
        }
        resolve(tokenizer);
      });
    } catch (err) {
      console.warn('[romaji] kuromoji indisponible :', (err as Error).message);
      resolve(null);
    }
  });
  return tokenizerPromise;
}

/** Morphèmes qu'on colle au mot précédent pour un découpage naturel. */
const ATTACH_PREV_POS = new Set(['助動詞', '記号']);

function tokenToRomaji(token: KuromojiToken): string {
  const surface = token.surface_form;
  if (!JP_CHAR_RE.test(surface)) {
    return surface;
  }
  // Particules grammaticales dont la prononciation diffère du kana isolé.
  if (token.pos === '助詞') {
    if (surface === 'は') return 'wa';
    if (surface === 'へ') return 'e';
    if (surface === 'を') return 'o';
  }
  const reading = token.reading && token.reading !== '*' ? token.reading : surface;
  return kanaToRomaji(reading);
}

/** Convertit une ligne japonaise en rōmaji lisible, espacé par mots. */
function convertLine(tokenizer: KuromojiTokenizer, text: string): string {
  if (!text || !JP_CHAR_RE.test(text)) return text;
  const tokens = tokenizer.tokenize(text);
  const parts: string[] = [];

  for (const token of tokens) {
    const surface = token.surface_form;
    if (/^\s+$/.test(surface)) continue;

    const rom = tokenToRomaji(token);
    if (!rom) continue;

    const isPunct = token.pos === '記号' || /^[,.;:!?…、。！？「」『』()（）]+$/.test(surface);
    const attach =
      parts.length > 0 &&
      (isPunct ||
        ATTACH_PREV_POS.has(token.pos) ||
        token.pos_detail_1 === '接尾' ||
        token.pos_detail_1 === '接続助詞');

    if (attach) {
      // Ne pas coller une ponctuation ouvrante au mot précédent.
      if (/^[「『(（]$/.test(surface)) {
        parts.push(rom);
      } else {
        parts[parts.length - 1] = `${parts[parts.length - 1]}${rom}`;
      }
    } else {
      parts.push(rom);
    }
  }

  return parts
    .join(' ')
    .replace(/\s+([,.;:!?…、。！？」』)）])/g, '$1')
    .replace(/([「『(（])\s+/g, '$1')
    .replace(/[、]/g, ',')
    .replace(/[。]/g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function isJapaneseLyrics(lines: LyricLine[]): boolean {
  return lines.some((line) => KANA_RE.test(line.text));
}

/** Redistribue un rōmaji sur la fenêtre temporelle exacte d'une ligne yrc. */
function remapRealWords(romaji: string, originalWords: LyricWord[]): LyricWord[] {
  const tokens = romaji.split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || originalWords.length === 0) return [];
  const start = originalWords[0]!.time;
  const last = originalWords[originalWords.length - 1]!;
  const end = typeof last.end === 'number' && last.end > start ? last.end : start + 1;
  const span = Math.max(0.2, end - start);
  const weights = tokens.map((t) => Math.max(1, t.length));
  const total = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  return tokens.map((text, i) => {
    const t0 = start + span * (acc / total);
    acc += weights[i]!;
    const t1 = start + span * (acc / total);
    return { time: t0, end: t1, text };
  });
}

/**
 * Applique le mode rōmaji choisi aux lignes de paroles.
 * - `off` : inchangé.
 * - `both` : conserve le japonais et ajoute `line.romaji` en sous-titre.
 * - `replace` : remplace le texte par le rōmaji (avec timings conservés).
 */
export async function applyRomaji(lines: LyricLine[], mode: RomajiMode): Promise<LyricLine[]> {
  if (mode === 'off' || lines.length === 0 || !isJapaneseLyrics(lines)) {
    return lines;
  }

  const tokenizer = await getTokenizer();
  if (!tokenizer) return lines;

  return lines.map((line) => {
    if (!line.text || !JP_CHAR_RE.test(line.text)) return line;
    const romaji = convertLine(tokenizer, line.text);
    if (!romaji || romaji === line.text) return line;

    if (mode === 'both') {
      return { ...line, romaji };
    }

    // Mode `replace` : on remplace la ligne par le rōmaji.
    if (line.words && line.words.length > 0 && !line.estimated) {
      return {
        ...line,
        text: romaji,
        words: remapRealWords(romaji, line.words),
      };
    }
    return {
      ...line,
      text: romaji,
      words: undefined,
      estimated: undefined,
    };
  });
}
