import { kanaToHiragana } from '@birchill/normal-jp';

import type { FlatFileWordDatabase } from '../background/flat-file-core';
import type { WordResult, WordSearchResult } from '../background/search-result';
import { wordSearch } from '../background/word-search';
import { MAX_LOOKUP_LENGTH } from '../common/limits';
import { getHanVietString } from '../content/popup/Kanji/han-viet';
import { japaneseChar } from '../utils/char-range';
import { normalizeInput } from '../utils/normalize';

export type LookupEntry = {
  headword: string;
  reading?: string;
  romaji?: string;
  hanViet?: string;
  priority?: boolean;
  kanji?: string;
  partsOfSpeech: Array<string>;
  senses: Array<Array<string>>;
};

export type LookupSegment =
  | { type: 'text'; text: string }
  | { type: 'word'; text: string; entries: Array<LookupEntry> };

type SearchWords = (input: string) => Promise<WordSearchResult | null>;

export function getLookupText({
  text,
  assText,
}: {
  text: string;
  assText?: string;
}): string {
  if (!assText) {
    return text;
  }

  const events = assText
    .split(/\r?\n/)
    .map((raw) => ({ raw, text: stripAssFormatting(raw) }));
  const hasKanjiEvent = events.some((event) =>
    /\p{Script=Han}/u.test(event.text)
  );

  const filteredText = events
    .filter(
      (event) =>
        !(
          hasKanjiEvent &&
          /\\(?:pos|move)\s*\(/i.test(event.raw) &&
          isKanaOnly(event.text)
        )
    )
    .map((event) => event.text)
    .filter(Boolean)
    .join('\n');

  return filteredText || text;
}

export async function lookupSubtitle({
  text,
  assText,
  database,
}: {
  text: string;
  assText?: string;
  database: FlatFileWordDatabase;
}): Promise<Array<LookupSegment>> {
  const lookupText = getLookupText({ text, assText });
  return segmentSubtitle({
    text: lookupText,
    searchWords: async (input) => {
      let [normalized, inputLengths] = normalizeInput(
        input.slice(0, MAX_LOOKUP_LENGTH)
      );
      normalized = kanaToHiragana(normalized);

      return wordSearch({
        getWords: database.getWords.bind(database),
        input: normalized,
        inputLengths,
        maxResults: 7,
      });
    },
  });
}

function stripAssFormatting(text: string): string {
  return text
    .replace(/\{[^}]*\}/g, '')
    .replace(/\\[Nn]/g, '\n')
    .replace(/\\h/g, ' ')
    .trim();
}

function isKanaOnly(text: string): boolean {
  const compact = text.replace(/\s/g, '');
  return (
    compact.length > 0 &&
    /^[\p{Script=Hiragana}\p{Script=Katakana}ー・]+$/u.test(compact)
  );
}

export async function segmentSubtitle({
  text,
  searchWords,
}: {
  text: string;
  searchWords: SearchWords;
}): Promise<Array<LookupSegment>> {
  const segments: Array<LookupSegment> = [];
  let offset = 0;
  let textStart = 0;

  while (offset < text.length) {
    const japaneseOffset = findNextJapaneseOffset(text, offset);
    if (japaneseOffset === -1) {
      break;
    }

    const result = await searchWords(text.slice(japaneseOffset));
    if (!result?.data.length || result.matchLen < 1) {
      offset = japaneseOffset + 1;
      continue;
    }

    if (japaneseOffset > textStart) {
      appendText(segments, text.slice(textStart, japaneseOffset));
    }

    const wordEnd = japaneseOffset + result.matchLen;
    const surface = text.slice(japaneseOffset, wordEnd);
    segments.push({
      type: 'word',
      text: surface,
      entries: await buildLookupEntries({ surface, result, searchWords }),
    });
    offset = wordEnd;
    textStart = wordEnd;
  }

  if (textStart < text.length) {
    appendText(segments, text.slice(textStart));
  }

  return segments.length ? segments : [{ type: 'text', text }];
}

async function buildLookupEntries({
  surface,
  result,
  searchWords,
}: {
  surface: string;
  result: WordSearchResult;
  searchWords: SearchWords;
}): Promise<Array<LookupEntry>> {
  const longestMatches = result.data.filter(
    (entry) => entry.matchLen === result.matchLen
  );
  const entries = (longestMatches.length ? longestMatches : result.data).map(
    toLookupEntry
  );
  const kanjiCharacters = [
    ...new Set(
      Array.from(surface).filter((char) => /\p{Script=Han}/u.test(char))
    ),
  ];

  if (kanjiCharacters.length < 2) {
    return entries;
  }

  for (const kanji of kanjiCharacters) {
    const kanjiResult = await searchWords(kanji);
    const candidates =
      kanjiResult?.data.filter((entry) => entry.matchLen === kanji.length) ||
      [];
    const entry =
      candidates.find((candidate) =>
        candidate.k.some((headword) => headword.ent === kanji)
      ) || candidates[0];

    if (entry) {
      entries.push({ ...toLookupEntry(entry), kanji });
    } else {
      const hanViet = getHanVietString(kanji);
      entries.push({
        headword: kanji,
        ...(hanViet ? { hanViet } : undefined),
        kanji,
        partsOfSpeech: [],
        senses: [],
      });
    }
  }

  return entries;
}

function appendText(segments: Array<LookupSegment>, text: string): void {
  const previous = segments.at(-1);
  if (previous?.type === 'text') {
    previous.text += text;
  } else if (text) {
    segments.push({ type: 'text', text });
  }
}

function findNextJapaneseOffset(text: string, offset: number): number {
  const relativeOffset = text.slice(offset).search(japaneseChar);
  return relativeOffset === -1 ? -1 : offset + relativeOffset;
}

function toLookupEntry(entry: WordResult): LookupEntry {
  const matchingHeadwordEntry = entry.k.find((item) => item.match);
  const matchingReadingEntry = entry.r.find((item) => item.match);
  const matchingHeadword = matchingHeadwordEntry?.ent;
  const matchingReading = matchingReadingEntry?.ent;
  const headword = matchingHeadword || entry.k[0]?.ent || matchingReading || '';
  const reading = matchingReading || entry.r[0]?.ent;
  const romaji = matchingReadingEntry?.romaji || entry.r[0]?.romaji;
  const hanViet = getHanVietString(headword);
  const senses = entry.s.filter((sense) => sense.match);
  const priority = Boolean(
    matchingHeadwordEntry?.p?.length || matchingReadingEntry?.p?.length
  );

  return {
    headword,
    ...(reading && reading !== headword ? { reading } : undefined),
    ...(romaji ? { romaji } : undefined),
    ...(hanViet ? { hanViet } : undefined),
    ...(priority ? { priority } : undefined),
    partsOfSpeech: [...new Set(senses.flatMap((sense) => sense.pos || []))],
    senses: senses.map((sense) => sense.g.map((gloss) => gloss.str)),
  };
}
