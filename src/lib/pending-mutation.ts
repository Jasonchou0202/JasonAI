/** 写操作先把原请求记在本机。结果没确认时，只能原样重试（同一 requestId，不会记重），或放弃后再用新内容保存。 */

export const UNCONFIRMED_MUTATION = "上一次操作的结果尚未确认，请先重试该操作";

export interface PendingMutation {
  action: string;
  payload: Record<string, unknown>;
  requestId: string;
}

export function mutationStorageKey(mode: string, scope: string) {
  return `zhangyuge-customer-mutation-${mode}-${scope}`;
}

export function readPendingMutation(raw: unknown): PendingMutation | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const v = raw as Record<string, unknown>;
  if (typeof v.action !== "string" || !v.action) return undefined;
  if (typeof v.requestId !== "string" || !v.requestId) return undefined;
  if (!v.payload || typeof v.payload !== "object" || Array.isArray(v.payload)) return undefined;
  return { action: v.action, payload: v.payload as Record<string, unknown>, requestId: v.requestId };
}

export function isRejectedMutation(error: unknown) {
  const text = error instanceof Error ? error.message : "";
  return /已在另一处修改|请先恢复日程|客户不存在|日程不存在|形成循环|编号无效|标题、反馈或下一步无效|提醒选项无效|时间须为有效|目标客户|来源客户|回收站|合并数量|版本无效|不支持的操作|客户画像|客户信息|职业标签|客户需求|需求记录|付款方式/.test(
    text,
  );
}

export interface MutationIO {
  read(): unknown;
  write(value: PendingMutation): void;
  remove(): void;
}

function samePayload(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 没有未确认请求时用新的 requestId；有且内容相同则原样重放；内容不同则拒绝，不另发请求。 */
export function prepareMutation(opts: {
  pending: PendingMutation | undefined;
  action: string;
  payload: Record<string, unknown>;
  requestId: string;
}): { request: PendingMutation } | { error: string } {
  const { pending, action, payload, requestId } = opts;
  if (pending && (pending.action !== action || !samePayload(pending.payload, payload)))
    return { error: UNCONFIRMED_MUTATION };
  return { request: pending ?? { action, payload, requestId } };
}

function errorText(error: unknown) {
  const text = error instanceof Error ? error.message : "";
  return text || "操作未完成，请稍后重试";
}

/**
 * 先把请求写入 io，再调用。成功或服务端明确拒绝后清除；网络等不确定失败保留原请求。
 * retry 忽略本次内容，只重放已保存的请求。abandon 先清除，再用本次内容和新的 requestId 保存。
 */
export async function commitMutation(
  io: MutationIO,
  opts: {
    action: string;
    payload: Record<string, unknown>;
    requestId: string;
    retry?: boolean;
    abandon?: boolean;
    call: (action: string, body: Record<string, unknown>) => Promise<unknown>;
  },
): Promise<{ ok: true; request: PendingMutation } | { ok: false; error: string }> {
  if (opts.abandon) {
    try {
      io.remove();
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  }
  const pending = opts.abandon ? undefined : readPendingMutation(io.read());
  let request: PendingMutation;
  if (opts.retry && !opts.abandon) {
    if (!pending) return { ok: false, error: "没有可重试的保存" };
    request = pending;
  } else {
    const prepared = prepareMutation({
      pending,
      action: opts.action,
      payload: opts.payload,
      requestId: opts.requestId,
    });
    if ("error" in prepared) return { ok: false, error: prepared.error };
    request = prepared.request;
  }
  try {
    io.write(request);
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
  try {
    await opts.call(request.action, { ...request.payload, requestId: request.requestId });
  } catch (error) {
    if (isRejectedMutation(error)) {
      try {
        io.remove();
      } catch {
        /* 明确被拒绝的请求不再重试 */
      }
    }
    return { ok: false, error: errorText(error) };
  }
  try {
    io.remove();
  } catch {
    /* 请求已经成功，清不掉本机记录也不改结果 */
  }
  return { ok: true, request };
}
