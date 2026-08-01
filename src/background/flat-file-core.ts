import type {
  Gloss,
  GlossType,
  RawKanjiMeta,
  RawReadingMeta,
  RawWordSense,
  WordResult,
} from '@birchill/jpdict-idb';
import { BITS_PER_GLOSS_TYPE, GlossTypes } from '@birchill/jpdict-idb';
import { kanaToHiragana } from '@birchill/normal-jp';
import { LRUMap } from 'lru_map';

import { omit } from '../utils/omit';
import type { Overwrite } from '../utils/type-helpers';

import type { DictionaryWordResult, Sense } from './search-result';
import { sortWordResults } from './word-match-sorting';

export class FlatFileWordDatabase {
  private lookupCache = new LRUMap<string, Array<number>>(500);
  private wordDict: string;
  private wordIndex: string;

  constructor({
    wordDict,
    wordIndex,
  }: {
    wordDict: string;
    wordIndex: string;
  }) {
    this.wordDict = wordDict;
    this.wordIndex = wordIndex;
  }

  async getWords({
    input,
    maxResults,
  }: {
    input: string;
    maxResults: number;
  }): Promise<Array<DictionaryWordResult>> {
    let offsets = this.lookupCache.get(input);
    if (!offsets) {
      const lookupResult = findLineStartingWith({
        source: this.wordIndex,
        text: input + ',',
      });
      if (!lookupResult) {
        this.lookupCache.set(input, []);
        return [];
      }
      offsets = lookupResult.split(',').slice(1).map(Number);
      this.lookupCache.set(input, offsets);
    }

    const result: Array<DictionaryWordResult> = [];

    for (const offset of offsets) {
      const lineEnd = this.wordDict.indexOf('\n', offset);
      const entry = JSON.parse(
        this.wordDict.substring(
          offset,
          lineEnd === -1 ? this.wordDict.length : lineEnd
        )
      ) as RawWordRecord;

      result.push(
        toDictionaryWordResult({ entry, matchingText: input, offset })
      );
    }

    sortWordResults(result);
    result.splice(maxResults);

    return result;
  }
}

function findLineStartingWith({
  source,
  text,
}: {
  source: string;
  text: string;
}): string | null {
  const textLength = text.length;
  let start = 0;
  let end = source.length - 1;

  while (start < end) {
    const midpoint = (start + end) >> 1;
    const lineStart = source.lastIndexOf('\n', midpoint) + 1;
    const candidate = source.substring(lineStart, lineStart + textLength);

    if (text < candidate) {
      end = lineStart - 1;
    } else if (text > candidate) {
      start = source.indexOf('\n', midpoint + 1) + 1;
    } else {
      const lineEnd = source.indexOf('\n', midpoint + 1);
      return source.substring(
        lineStart,
        lineEnd === -1 ? source.length : lineEnd
      );
    }
  }

  return null;
}

interface RawWordRecord {
  k?: Array<string>;
  km?: Array<0 | RawKanjiMeta>;
  r: Array<string>;
  rm?: Array<0 | RawReadingMeta>;
  s: Array<RawWordSense>;
}

function toDictionaryWordResult({
  entry,
  matchingText,
  offset,
}: {
  entry: RawWordRecord;
  matchingText: string;
  offset: number;
}): DictionaryWordResult {
  const kanjiMatch =
    !!entry.k && entry.k.some((k) => kanaToHiragana(k) === matchingText);
  const kanaMatch =
    !kanjiMatch && entry.r.some((r) => kanaToHiragana(r) === matchingText);

  return {
    id: offset,
    k: mergeMeta(entry.k, entry.km, (key, meta) => ({
      ent: key,
      ...meta,
      match:
        (kanjiMatch && kanaToHiragana(key) === matchingText) || !kanjiMatch,
      matchRange:
        kanaToHiragana(key) === matchingText ? [0, key.length] : undefined,
    })),
    r: mergeMeta(entry.r, entry.rm, (key, meta) => ({
      ent: key,
      ...meta,
      match: (kanaMatch && kanaToHiragana(key) === matchingText) || !kanaMatch,
      matchRange:
        kanaToHiragana(key) === matchingText ? [0, key.length] : undefined,
    })),
    s: expandSenses(entry.s),
  };
}

type WithExtraMetadata<T> = Overwrite<
  // bvl / bgl are folded into bv / bg as `slug`, as jpdict-idb does.
  Omit<T, 'bvl' | 'bgl'>,
  {
    wk: WordResult['k'][0]['wk'];
    bv: WordResult['k'][0]['bv'];
    bg: WordResult['k'][0]['bg'];
  }
>;

function mergeMeta<MetaType extends RawKanjiMeta | RawReadingMeta, MergedType>(
  keys: Array<string> | undefined,
  metaArray: Array<0 | MetaType> | undefined,
  merge: (key: string, meta?: WithExtraMetadata<MetaType>) => MergedType
): Array<MergedType> {
  const result: Array<MergedType> = [];

  for (const [index, key] of (keys || []).entries()) {
    const meta: MetaType | undefined =
      metaArray && metaArray.length >= index + 1 && metaArray[index] !== 0
        ? (metaArray[index] as MetaType)
        : undefined;
    let wk: number | undefined;
    let bv: number | undefined;
    let bg: number | undefined;

    const priority = meta?.p?.filter((value) => {
      if (/^wk\d+$/.test(value)) {
        const level = parseInt(value.slice(2), 10);
        wk = typeof wk === 'undefined' ? level : Math.min(wk, level);
        return false;
      }
      if (/^bv\d+$/.test(value)) {
        const level = parseInt(value.slice(2), 10);
        bv = typeof bv === 'undefined' ? level : Math.min(bv, level);
        return false;
      }
      if (/^bg\d+$/.test(value)) {
        const level = parseInt(value.slice(2), 10);
        bg = typeof bg === 'undefined' ? level : Math.min(bg, level);
        return false;
      }
      return true;
    });

    if (priority?.length) {
      meta!.p = priority;
    } else {
      delete meta?.p;
    }

    const extendedMeta = meta as WithExtraMetadata<MetaType> | undefined;
    if (wk) {
      extendedMeta!.wk = wk;
    }
    if (typeof bv === 'number') {
      extendedMeta!.bv = Object.assign(
        { l: bv },
        meta?.bv ? { src: meta.bv } : undefined,
        meta?.bvl ? { slug: meta.bvl } : undefined
      );
    }
    if (typeof bg === 'number') {
      extendedMeta!.bg = Object.assign(
        { l: bg },
        meta?.bg ? { src: meta.bg } : undefined,
        meta?.bgl ? { slug: meta.bgl } : undefined
      );
    }

    // The slugs have been folded in above so drop the raw fields rather than
    // let them through to the result.
    delete meta?.bvl;
    delete meta?.bgl;

    result.push(merge(key, extendedMeta));
  }

  return result;
}

function expandSenses(senses: Array<RawWordSense>): Array<Sense> {
  return senses.map((sense) => ({
    g: expandGlosses(sense),
    ...omit(sense, 'g', 'gt'),
    match: true,
  }));
}

function expandGlosses(sense: RawWordSense): Array<Gloss> {
  const glossTypes = sense.gt || 0;
  const typeMask = (1 << BITS_PER_GLOSS_TYPE) - 1;

  return sense.g.map((gloss, index) => {
    const result: Gloss = { str: gloss };
    const type: GlossType =
      GlossTypes[(glossTypes >> (index * BITS_PER_GLOSS_TYPE)) & typeMask];

    if (type !== 'none') {
      result.type = type;
    }

    return result;
  });
}
