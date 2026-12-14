import { chmod, readFile, unlink } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

import { FlatFileWordDatabase } from '../background/flat-file-core';
import { FlatFileKanjiDatabase } from '../background/flat-file-kanji';
import { lookupSubtitle } from '../mpv/lookup';
import { handleLookupRequest } from '../mpv/protocol';

const MAX_REQUEST_BYTES = 32 * 1024;

export type ServiceOptions = { dataDirectory: string; socketPath: string };

export function parseServiceArgs(args: Array<string>): ServiceOptions {
  const dataDirectory = getRequiredArgument(args, '--data-dir');
  const socketPath = getRequiredArgument(args, '--socket');
  return {
    dataDirectory: path.resolve(dataDirectory),
    socketPath: path.resolve(socketPath),
  };
}

export function takeRequestLine(buffer: string): string | null {
  const newline = buffer.indexOf('\n');
  return newline === -1 ? null : buffer.slice(0, newline).trim();
}

export function createLookup({
  database,
  kanjiDatabase,
}: {
  database: FlatFileWordDatabase;
  kanjiDatabase: FlatFileKanjiDatabase;
}) {
  return (text: string, assText?: string, format?: 'popup') =>
    lookupSubtitle({
      text,
      assText,
      database,
      kanjiDatabase,
      includePopupData: format === 'popup',
    });
}

export async function startDesktopLookupService(
  options: ServiceOptions
): Promise<void> {
  const [wordDict, wordIndex, kanjiDict, kanjiIndex, radicalDict] =
    await Promise.all([
      readFile(path.join(options.dataDirectory, 'words.ljson'), 'utf8'),
      readFile(path.join(options.dataDirectory, 'words.idx'), 'utf8'),
      readFile(path.join(options.dataDirectory, 'kanji.ljson'), 'utf8'),
      readFile(path.join(options.dataDirectory, 'kanji.idx'), 'utf8'),
      readFile(path.join(options.dataDirectory, 'radicals.ljson'), 'utf8'),
    ]);
  const database = new FlatFileWordDatabase({ wordDict, wordIndex });
  const kanjiDatabase = new FlatFileKanjiDatabase({
    kanjiDict,
    kanjiIndex,
    radicalDict,
  });

  await removeStaleSocket(options.socketPath);

  const server = net.createServer((socket) => {
    socket.setEncoding('utf8');
    let buffer = '';
    let handled = false;

    socket.on('data', (chunk: string) => {
      if (handled) {
        return;
      }

      buffer += chunk;
      if (Buffer.byteLength(buffer, 'utf8') > MAX_REQUEST_BYTES) {
        handled = true;
        socket.end(
          `${JSON.stringify({
            schemaVersion: 1,
            ok: false,
            error: {
              code: 'INVALID_REQUEST',
              message: 'Request is too large.',
            },
          })}\n`
        );
        return;
      }

      const request = takeRequestLine(buffer);
      if (request === null) {
        return;
      }

      handled = true;
      void handleLookupRequest(
        request,
        createLookup({ database, kanjiDatabase })
      ).then(({ response }) => socket.end(`${JSON.stringify(response)}\n`));
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.socketPath, resolve);
  });
  await chmod(options.socketPath, 0o600);

  const shutdown = () => {
    server.close(() => {
      void unlink(options.socketPath).catch(() => undefined);
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  process.stdout.write(
    `10ten desktop lookup listening on ${options.socketPath}\n`
  );
}

function getRequiredArgument(args: Array<string>, name: string): string {
  const index = args.indexOf(name);
  const value = index === -1 ? undefined : args[index + 1];
  if (!value) {
    throw new Error(`Missing required ${name} argument.`);
  }
  return value;
}

async function removeStaleSocket(socketPath: string): Promise<void> {
  try {
    await unlink(socketPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
}
