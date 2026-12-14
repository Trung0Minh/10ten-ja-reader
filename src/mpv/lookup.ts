import type { KanjiResult } from '@birchill/jpdict-idb';
import { kanaToHiragana } from '@birchill/normal-jp';

import type { FlatFileWordDatabase } from '../background/flat-file-core';
import type { FlatFileKanjiDatabase } from '../background/flat-file-kanji';
import type {
  KanjiSearchResult,
  WordResult,
  WordSearchResult,
} from '../background/search-result';
import { wordSearch } from '../background/word-search';
import { MAX_LOOKUP_LENGTH } from '../common/limits';
import { getHanVietString } from '../content/popup/Kanji/han-viet';
import { japaneseChar } from '../utils/char-range';
import { normalizeInput } from '../utils/normalize';

export type LookupEntry = {
  headword: string;
  reading?: string;
  romaji?: string;
  priority?: boolean;
  partsOfSpeech: Array<string>;
  senses: Array<Array<string>>;
};

type LookupKanjiComponent = Omit<KanjiResult['comp'][number], 'sub'> & {
  hanViet?: string;
  sub?: Array<LookupKanjiComponent>;
};

export type LookupKanjiEntry = Omit<KanjiResult, 'comp'> & {
  hanViet?: string;
  comp: Array<LookupKanjiComponent>;
};

// The raw data the extension popup renders (see `QueryResult`). Only included
// for desktop requests that ask for the "popup" format.
export type LookupPopupData = {
  words: WordSearchResult | null;
  kanji: KanjiSearchResult | null;
};

export type LookupSegment =
  | { type: 'text'; text: string }
  | {
      type: 'word';
      text: string;
      entries: Array<LookupEntry>;
      kanjiEntries?: Array<LookupKanjiEntry>;
      popup?: LookupPopupData;
    };

type SearchWords = (input: string) => Promise<WordSearchResult | null>;
type SearchKanji = (kanji: Array<string>) => Promise<Array<KanjiResult>>;

export async function getLookupText({
  text,
  assText,
  searchWords,
}: {
  text: string;
  assText?: string;
  searchWords: SearchWords;
}): Promise<string> {
  if (!assText) {
    return text;
  }

  const events = assText
    .split(/\r?\n/)
    .map((raw) => ({ raw, text: stripAssFormatting(raw) }));
  const kanjiTexts = events
    .map((event) => event.text)
    .filter((eventText) => /\p{Script=Han}/u.test(eventText));
  const rubyReadings = await collectDisplayedRubyReadings({
    kanjiTexts,
    searchWords,
  });

  const filteredText = events
    .map((event) => {
      const isFurigana =
        /\\(?:pos|move)\s*\(/i.test(event.raw) &&
        isKanaOnly(event.text) &&
        rubyReadings.has(normalizeReading(event.text));
      return isFurigana ? '' : event.text;
    })
    .filter(Boolean)
    .join('\n');

  return filteredText || text;
}

export async function lookupSubtitle({
  text,
  assText,
  database,
  kanjiDatabase,
  includePopupData,
}: {
  text: string;
  assText?: string;
  database: FlatFileWordDatabase;
  kanjiDatabase?: FlatFileKanjiDatabase;
  includePopupData?: boolean;
}): Promise<Array<LookupSegment>> {
  const searchCache = new Map<string, Promise<WordSearchResult | null>>();
  const searchWords: SearchWords = (input) => {
    let result = searchCache.get(input);
    if (!result) {
      result = searchSubtitleWords({ input, database });
      searchCache.set(input, result);
    }
    return result;
  };
  const lookupText = await getLookupText({ text, assText, searchWords });
  return segmentSubtitle({
    text: lookupText,
    searchWords,
    searchKanji: kanjiDatabase
      ? (kanji) => kanjiDatabase.getKanji({ kanji, lang: 'en' })
      : undefined,
    includePopupData,
  });
}

async function searchSubtitleWords({
  input,
  database,
}: {
  input: string;
  database: FlatFileWordDatabase;
}): Promise<WordSearchResult | null> {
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
}

async function collectDisplayedRubyReadings({
  kanjiTexts,
  searchWords,
}: {
  kanjiTexts: Array<string>;
  searchWords: SearchWords;
}): Promise<Set<string>> {
  const rubyReadings = new Set<string>();

  for (const text of kanjiTexts) {
    for (let offset = 0; offset < text.length;) {
      const codePoint = text.codePointAt(offset);
      if (codePoint === undefined) {
        break;
      }
      const char = String.fromCodePoint(codePoint);
      if (/\p{Script=Han}/u.test(char)) {
        const result = await searchWords(text.slice(offset));
        for (const entry of result?.data || []) {
          const surface = text.slice(offset, offset + entry.matchLen);
          if (/\p{Script=Han}/u.test(surface)) {
            addRubyReadings(rubyReadings, entry);
          }
        }
      }
      offset += char.length;
    }
  }

  return rubyReadings;
}

function addRubyReadings(readings: Set<string>, entry: WordResult): void {
  for (const readingEntry of entry.r) {
    const reading = normalizeReading(readingEntry.ent);
    readings.add(reading);

    for (const headword of entry.k) {
      if (!/\p{Script=Han}/u.test(headword.ent)) {
        continue;
      }

      const prefix = headword.ent.match(
        /^[\p{Script=Hiragana}\p{Script=Katakana}ー・]+/u
      )?.[0];
      const suffix = headword.ent.match(
        /[\p{Script=Hiragana}\p{Script=Katakana}ー・]+$/u
      )?.[0];
      let kanjiReading = reading;
      if (prefix) {
        const normalizedPrefix = normalizeReading(prefix);
        if (kanjiReading.startsWith(normalizedPrefix)) {
          kanjiReading = kanjiReading.slice(normalizedPrefix.length);
        }
      }
      if (suffix) {
        const normalizedSuffix = normalizeReading(suffix);
        if (kanjiReading.endsWith(normalizedSuffix)) {
          kanjiReading = kanjiReading.slice(0, -normalizedSuffix.length);
        }
      }
      if (kanjiReading) {
        readings.add(kanjiReading);
      }
    }
  }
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

function normalizeReading(text: string): string {
  return kanaToHiragana(text.replace(/[\s・]/g, ''));
}

export async function segmentSubtitle({
  text,
  searchWords,
  searchKanji,
  includePopupData,
}: {
  text: string;
  searchWords: SearchWords;
  searchKanji?: SearchKanji;
  includePopupData?: boolean;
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
      const character = String.fromCodePoint(text.codePointAt(japaneseOffset)!);
      if (searchKanji && /\p{Script=Han}/u.test(character)) {
        const kanjiResults = await searchKanji([character]);
        const kanjiEntries = kanjiResults.map(toLookupKanjiEntry);
        if (kanjiEntries.length) {
          if (japaneseOffset > textStart) {
            appendText(segments, text.slice(textStart, japaneseOffset));
          }
          segments.push({
            type: 'word',
            text: character,
            entries: [],
            kanjiEntries,
            ...(includePopupData
              ? {
                  popup: {
                    words: null,
                    kanji: toKanjiSearchResult(kanjiResults, character.length),
                  },
                }
              : undefined),
          });
          offset = japaneseOffset + character.length;
          textStart = offset;
          continue;
        }
      }
      offset = japaneseOffset + character.length;
      continue;
    }

    if (japaneseOffset > textStart) {
      appendText(segments, text.slice(textStart, japaneseOffset));
    }

    const wordEnd = japaneseOffset + result.matchLen;
    const surface = text.slice(japaneseOffset, wordEnd);
    const kanjiResults = searchKanji
      ? await searchSurfaceKanji({ surface, searchKanji })
      : undefined;
    const kanjiEntries = kanjiResults?.map(toLookupKanjiEntry);
    segments.push({
      type: 'word',
      text: surface,
      entries: buildLookupEntries(result),
      ...(kanjiEntries ? { kanjiEntries } : undefined),
      ...(includePopupData
        ? {
            popup: {
              words: result,
              kanji: toKanjiSearchResult(kanjiResults ?? [], surface.length),
            },
          }
        : undefined),
    });
    offset = wordEnd;
    textStart = wordEnd;
  }

  if (textStart < text.length) {
    appendText(segments, text.slice(textStart));
  }

  return segments.length ? segments : [{ type: 'text', text }];
}

function buildLookupEntries(result: WordSearchResult): Array<LookupEntry> {
  const longestMatches = result.data.filter(
    (entry) => entry.matchLen === result.matchLen
  );
  return (longestMatches.length ? longestMatches : result.data).map(
    toLookupEntry
  );
}

async function searchSurfaceKanji({
  surface,
  searchKanji,
}: {
  surface: string;
  searchKanji: SearchKanji;
}): Promise<Array<KanjiResult>> {
  const kanjiCharacters = [
    ...new Set(
      Array.from(surface).filter((char) => /\p{Script=Han}/u.test(char))
    ),
  ];
  return searchKanji(kanjiCharacters);
}

function toKanjiSearchResult(
  data: Array<KanjiResult>,
  matchLen: number
): KanjiSearchResult | null {
  return data.length ? { type: 'kanji', data, matchLen } : null;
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
  const senses = entry.s.filter((sense) => sense.match);
  const priority = Boolean(
    matchingHeadwordEntry?.p?.length || matchingReadingEntry?.p?.length
  );

  return {
    headword,
    ...(reading && reading !== headword ? { reading } : undefined),
    ...(romaji ? { romaji } : undefined),
    ...(priority ? { priority } : undefined),
    partsOfSpeech: [...new Set(senses.flatMap((sense) => sense.pos || []))],
    senses: senses.map((sense) => sense.g.map((gloss) => gloss.str)),
  };
}

function toLookupKanjiEntry(entry: KanjiResult): LookupKanjiEntry {
  const addHanViet = (
    component: KanjiResult['comp'][number]
  ): LookupKanjiComponent => {
    const hanViet = getHanVietString(component.c);
    return {
      ...component,
      ...(hanViet ? { hanViet } : undefined),
      ...(component.sub ? { sub: component.sub.map(addHanViet) } : undefined),
    };
  };
  const hanViet = getHanVietString(entry.c);
  return {
    ...entry,
    ...(hanViet ? { hanViet } : undefined),
    comp: entry.comp.map(addHanViet),
  };
}
