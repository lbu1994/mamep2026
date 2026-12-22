import {
  createMamepError,
  fail,
  ok,
  type RowId,
  type Result,
} from "@mamep2026/domain";
type Guard = () => Result<void>;
interface Pending {
  revoked: boolean;
  finished: Promise<void>;
  write: boolean;
}
const active = new Map<string, Set<Pending>>();
const locked = new Set<string>();
function cancelled() {
  return fail(
    createMamepError({
      code: "CANCELLED",
      category: "cancellation",
      userMessageKey: "errors.cancelled",
      technicalMessage: "Register definition changed",
    }),
  );
}
export async function guardedRowRequest<T>(
  id: string,
  write: boolean,
  run: (guard: Guard) => Promise<Result<T>>,
): Promise<Result<T>> {
  if (locked.has(id)) return cancelled();
  let finish: () => void = () => {};
  const pending = {
    write,
    revoked: false,
    finished: new Promise<void>((resolve) => {
      finish = resolve;
    }),
  };
  const group = active.get(id) ?? new Set<Pending>();
  group.add(pending);
  active.set(id, group);
  try {
    const result = await run(() =>
      pending.revoked ? cancelled() : ok(undefined),
    );
    return pending.revoked && !write ? cancelled() : result;
  } finally {
    group.delete(pending);
    if (!group.size) active.delete(id);
    finish();
  }
}
export function revokeRows(ids: ReadonlySet<string>) {
  const writes: Promise<void>[] = [];
  for (const id of ids)
    for (const p of active.get(id) ?? []) {
      p.revoked = true;
      if (p.write) writes.push(p.finished);
    }
  return writes;
}
export async function withRowsPaused<T>(
  ids: Set<RowId>,
  action: () => Promise<T>,
  notify?: () => Promise<void>,
) {
  for (const id of ids) if (locked.has(id)) throw Error("Update in progress");
  for (const id of ids) locked.add(id);
  try {
    const pending = revokeRows(ids);
    if (ids.size && notify) pending.push(notify());
    const settled = await Promise.allSettled(pending);
    for (const result of settled)
      if (result.status === "rejected") throw result.reason;
    return await action();
  } finally {
    for (const id of ids) locked.delete(id);
  }
}
