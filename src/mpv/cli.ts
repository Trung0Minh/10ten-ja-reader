import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { FlatFileWordDatabase } from '../background/flat-file-core';

import { lookupSubtitle } from './lookup';
import { handleLookupRequest } from './protocol';

async function main(): Promise<void> {
  const dataDirectory = getDataDirectory(process.argv.slice(2));
  const input = await readStdin();

  const result = await handleLookupRequest(input, async (text, assText) => {
    const [wordDict, wordIndex] = await Promise.all([
      readFile(path.join(dataDirectory, 'words.ljson'), 'utf8'),
      readFile(path.join(dataDirectory, 'words.idx'), 'utf8'),
    ]);
    const database = new FlatFileWordDatabase({ wordDict, wordIndex });
    return lookupSubtitle({ text, assText, database });
  });

  process.stdout.write(`${JSON.stringify(result.response)}\n`);
  process.exitCode = result.exitCode;
}

function getDataDirectory(args: Array<string>): string {
  const dataDirectoryIndex = args.indexOf('--data-dir');
  const dataDirectory = args[dataDirectoryIndex + 1];
  if (dataDirectoryIndex === -1 || !dataDirectory) {
    throw new Error('Missing required --data-dir argument.');
  }
  return path.resolve(dataDirectory);
}

async function readStdin(): Promise<string> {
  const chunks: Array<Buffer> = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

void main().catch(() => {
  process.stdout.write(
    `${JSON.stringify({
      schemaVersion: 1,
      ok: false,
      error: {
        code: 'STARTUP_FAILED',
        message: 'The lookup process could not start.',
      },
    })}\n`
  );
  process.exitCode = 1;
});
