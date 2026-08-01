import { parseServiceArgs, startDesktopLookupService } from './service';

void startDesktopLookupService(parseServiceArgs(process.argv.slice(2))).catch(
  (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Failed to start 10ten desktop lookup: ${message}\n`);
    process.exitCode = 1;
  }
);
