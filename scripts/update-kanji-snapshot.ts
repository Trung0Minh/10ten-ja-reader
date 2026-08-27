import * as fs from 'node:fs/promises';
import * as https from 'node:https';
import * as url from 'node:url';
import { createBrotliDecompress } from 'node:zlib';

const BASE_URL = 'https://data.10ten.life/jpdict/reader';

type Version = { major: number; minor: number; patch: number; parts?: number };

type VersionFile = Record<string, Record<string, Version>>;

async function main() {
  const versions = JSON.parse(
    await getHttpsText(`${BASE_URL}/version-en.json`)
  ) as VersionFile;
  const kanjiVersion = versions.kanji?.['5'];
  const radicalVersion = versions.radicals?.['4'];
  if (!kanjiVersion?.parts || !radicalVersion) {
    throw new Error('Kanji or radical version information is unavailable.');
  }

  const kanjiRecords = new Map<string, Record<string, unknown>>();
  for (let part = 1; part <= kanjiVersion.parts; part++) {
    const version = formatVersion(kanjiVersion);
    const contents = await getHttpsText(
      `${BASE_URL}/kanji/en/${version}-${part}.jsonl`
    );
    for (const record of parseRecords(contents)) {
      if (typeof record.c === 'string') {
        kanjiRecords.set(record.c, record);
      }
    }
  }

  const radicalContents = await getHttpsText(
    `${BASE_URL}/radicals/en/${formatVersion(radicalVersion)}.jsonl`
  );
  const radicalRecords = parseRecords(radicalContents).filter(
    (record) => typeof record.id === 'string'
  );

  const kanjiPath = url.fileURLToPath(
    new URL('../data/kanji.ljson', import.meta.url)
  );
  const indexPath = url.fileURLToPath(
    new URL('../data/kanji.idx', import.meta.url)
  );
  const radicalsPath = url.fileURLToPath(
    new URL('../data/radicals.ljson', import.meta.url)
  );

  let kanjiOutput = '';
  let indexOutput = '';
  for (const character of [...kanjiRecords.keys()].sort()) {
    indexOutput += `${character},${kanjiOutput.length}\n`;
    kanjiOutput += `${JSON.stringify(kanjiRecords.get(character))}\n`;
  }

  await Promise.all([
    fs.writeFile(kanjiPath, kanjiOutput),
    fs.writeFile(indexPath, indexOutput),
    fs.writeFile(
      radicalsPath,
      radicalRecords.map((record) => JSON.stringify(record)).join('\n') + '\n'
    ),
  ]);
  console.log(
    `Wrote ${kanjiRecords.size} kanji and ${radicalRecords.length} radicals.`
  );
}

function formatVersion(version: Version): string {
  return `${version.major}.${version.minor}.${version.patch}`;
}

function parseRecords(contents: string): Array<Record<string, unknown>> {
  return contents
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((record) => record.type !== 'header' && !record.deleted);
}

function getHttpsText(requestUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    https
      .get(requestUrl, (response) => {
        if (response.statusCode !== 200) {
          reject(
            new Error(`Got status ${response.statusCode} for ${requestUrl}`)
          );
          return;
        }

        const stream =
          response.headers['content-encoding'] === 'br'
            ? response.pipe(createBrotliDecompress())
            : response;
        const chunks: Array<Buffer> = [];
        stream.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        stream.on('error', reject);
      })
      .on('error', reject);
  });
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
