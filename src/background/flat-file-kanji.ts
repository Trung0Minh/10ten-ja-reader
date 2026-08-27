import type { KanjiResult } from '@birchill/jpdict-idb';
import {
  type BaseComponent,
  parse,
} from '@birchill/kanji-component-string-utils';

type RawKanjiRecord = {
  c: string;
  r: KanjiResult['r'];
  m: Array<string>;
  m_lang?: string;
  rad: { x: number; nelson?: number };
  refs: KanjiResult['refs'];
  misc: KanjiResult['misc'];
  st?: string;
  comp?: string;
  cf?: string;
};

type RadicalRecord = {
  id: string;
  r: number;
  b?: string;
  k?: string;
  s: number;
  na: Array<string>;
  m: Array<string>;
  m_lang?: string;
};

type ComponentInfo = KanjiResult['comp'][number];

export class FlatFileKanjiDatabase {
  private kanjiDict: string;
  private kanjiIndex: string;
  private radicals: Map<string, RadicalRecord>;

  constructor({
    kanjiDict,
    kanjiIndex,
    radicalDict,
  }: {
    kanjiDict: string;
    kanjiIndex: string;
    radicalDict: string;
  }) {
    this.kanjiDict = kanjiDict;
    this.kanjiIndex = kanjiIndex;
    this.radicals = new Map(
      radicalDict
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const record = JSON.parse(line) as RadicalRecord;
          return [record.id, record];
        })
    );
  }

  async getKanji({
    kanji,
    lang,
  }: {
    kanji: Array<string>;
    lang: string;
  }): Promise<Array<KanjiResult>> {
    const records = kanji
      .map((character) => this.getRecord(character))
      .filter((record): record is RawKanjiRecord => !!record);

    return records.map((record) => ({
      ...record,
      m_lang: record.m_lang || lang,
      rad: this.expandRadicals(record, lang),
      comp: this.expandComponents(record, lang),
      cf: this.expandRelatedKanji(record, lang),
    }));
  }

  private getRecord(character: string): RawKanjiRecord | null {
    const indexLine = findLineStartingWith({
      source: this.kanjiIndex,
      text: character + ',',
    });
    if (!indexLine) {
      return null;
    }

    const offset = Number(indexLine.slice(character.length + 1));
    if (!Number.isSafeInteger(offset)) {
      return null;
    }

    const lineEnd = this.kanjiDict.indexOf('\n', offset);
    return JSON.parse(
      this.kanjiDict.substring(
        offset,
        lineEnd === -1 ? this.kanjiDict.length : lineEnd
      )
    ) as RawKanjiRecord;
  }

  private expandRadicals(
    record: RawKanjiRecord,
    lang: string
  ): KanjiResult['rad'] {
    const primary = this.getRadical(record.rad.x, lang);
    const result: KanjiResult['rad'] = {
      x: primary || {
        r: record.rad.x,
        c: '\ufffd',
        na: [''],
        m: [''],
        m_lang: lang,
      },
    };

    if (record.rad.nelson) {
      const nelson = this.getRadical(record.rad.nelson, lang);
      if (nelson) {
        result.nelson = nelson;
      }
    }

    return result;
  }

  private getRadical(
    radicalNumber: number,
    lang: string
  ): KanjiResult['rad']['x'] | null {
    const record = this.radicals.get(formatRadicalId(radicalNumber));
    return record
      ? {
          r: record.r,
          c: record.b || record.k || '\ufffd',
          na: record.na,
          m: record.m,
          m_lang: record.m_lang || lang,
        }
      : null;
  }

  private expandComponents(
    record: RawKanjiRecord,
    lang: string
  ): KanjiResult['comp'] {
    const components = parse(record.comp || '');
    const hasExplicitRadical = components.some(
      (component) =>
        component.is_rad || component.sub?.some((sub) => sub.is_rad)
    );

    return components
      .map((component) => {
        const result = this.getComponentInfo({
          component,
          lang,
          radicalCheck: hasExplicitRadical ? !!component.is_rad : record.rad.x,
        });
        if (result && component.sub?.length) {
          result.sub = component.sub
            .map((sub) =>
              this.getComponentInfo({
                component: sub,
                lang,
                radicalCheck: hasExplicitRadical ? !!sub.is_rad : record.rad.x,
              })
            )
            .filter((item): item is ComponentInfo => !!item);
        }
        return result;
      })
      .filter((item): item is ComponentInfo => !!item);
  }

  private getComponentInfo({
    component,
    lang,
    radicalCheck,
  }: {
    component: BaseComponent;
    lang: string;
    radicalCheck: boolean | number;
  }): ComponentInfo | null {
    const radical = [...this.radicals.values()].find(
      (item) =>
        (item.b === component.c || item.k === component.c) &&
        (!component.var || item.id === component.var)
    );
    if (radical) {
      return {
        c: radical.b || radical.k || component.c,
        ...(radical.k ? { k: radical.k } : undefined),
        na: radical.na,
        m: radical.m,
        m_lang: radical.m_lang || lang,
        ...(typeof radicalCheck === 'boolean'
          ? radicalCheck
            ? { is_rad: true as const }
            : undefined
          : radical.r === radicalCheck
            ? { is_rad: true as const }
            : undefined),
      };
    }

    const kanjiRecord = this.getRecord(component.c);
    if (kanjiRecord) {
      const names = kanjiRecord.r.kun?.length
        ? kanjiRecord.r.kun.map((reading) => reading.replace('.', ''))
        : kanjiRecord.r.on || [];
      return {
        c: component.c,
        na: names,
        m: kanjiRecord.m,
        m_lang: kanjiRecord.m_lang || lang,
      };
    }

    if (/^[\u30a1-\u30fa]$/.test(component.c)) {
      return {
        c: component.c,
        na: [component.c],
        m: [`katakana ${component.c}`],
        m_lang: lang,
      };
    }

    return null;
  }

  private expandRelatedKanji(
    record: RawKanjiRecord,
    lang: string
  ): KanjiResult['cf'] {
    return [...(record.cf || '')]
      .map((character) => {
        const related = this.getRecord(character);
        return related
          ? {
              c: character,
              r: related.r,
              m: related.m,
              m_lang: related.m_lang || lang,
              misc: related.misc,
            }
          : null;
      })
      .filter((item): item is KanjiResult['cf'][number] => !!item);
  }
}

function formatRadicalId(id: number): string {
  return id.toString().padStart(3, '0');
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
