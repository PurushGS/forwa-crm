import { Readable } from "node:stream";
import type { ReadableStream as NodeWebStream } from "node:stream/web";
import Papa from "papaparse";

export type CsvRow = { row: Record<string, string>; error?: string };

const HIGH_WATER = 2000;

/**
 * Stream CSV rows (header row → keys) with constant memory. Papa's NODE_STREAM_INPUT duplex drops parse
 * errors, so an unterminated quote silently swallowed the rest of the file into one cell; `step` keeps
 * them. A row with a quote error carries `error`; column-count mismatches stay tolerated as before.
 */
export async function* parseCsv(body: ReadableStream<Uint8Array>): AsyncGenerator<CsvRow> {
  const input = Readable.fromWeb(body.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>) as NodeWebStream<string>);
  const queue: CsvRow[] = [];
  let parser: Papa.Parser | undefined;
  let paused = false;
  let finished = false;
  let failure: unknown;
  let wake: (() => void) | undefined;
  const notify = () => {
    wake?.();
    wake = undefined;
  };

  Papa.parse<Record<string, string>>(input as unknown as File, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h: string) => h.trim(),
    step(res, p) {
      parser = p;
      const quote = res.errors.find((e) => e.type === "Quotes");
      queue.push({ row: res.data, ...(quote ? { error: `Malformed CSV (${quote.message}); this row and any lines it swallowed were not imported` } : {}) });
      if (queue.length >= HIGH_WATER && !paused) {
        paused = true;
        p.pause();
      }
      notify();
    },
    complete() {
      finished = true;
      notify();
    },
    error(e: Error) {
      failure = e;
      finished = true;
      notify();
    },
  });

  try {
    for (;;) {
      const next = queue.shift();
      if (next) {
        yield next;
        continue;
      }
      if (failure) throw failure;
      if (finished) return;
      await new Promise<void>((resolve) => {
        wake = resolve;
        if (paused) {
          paused = false;
          parser?.resume();
        }
      });
    }
  } finally {
    if (!finished) {
      parser?.abort();
      input.destroy();
    }
  }
}
