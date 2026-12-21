/** Keep the cancel button responsive while parsing or expanding large tables. */
export async function runCsvTask<T>(
  task: Generator<void, T>,
  signal: AbortSignal,
): Promise<T> {
  let started = performance.now();
  signal.throwIfAborted();
  let step = task.next();
  while (!step.done) {
    if (performance.now() - started >= 12) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      started = performance.now();
    }
    signal.throwIfAborted();
    step = task.next();
  }
  return step.value;
}
