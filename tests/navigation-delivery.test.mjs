import { test } from "node:test";
import assert from "node:assert/strict";
import { createDelivery } from "../plugin/src/navigation-delivery.ts";

const target = { connectionId: "a", focus: "one", revision: "v1", mode: "list" };
function setup(overrides = {}) {
  const state = { target, opens: 0, probes: 0 };
  const delivery = createDelivery({
    open: async () => { state.opens++; },
    resolve: async () => state.target,
    probe: () => { state.probes++; },
    deadline: 100,
    ...overrides,
  });
  const start = async () => {
    const controller = new AbortController();
    const result = delivery.start("links", controller.signal);
    await new Promise(resolve => setImmediate(resolve));
    return { result, controller };
  };
  return { delivery, state, start };
}

test("one visible panel receives a single-use command and must acknowledge its own request", async () => {
  const { delivery, state, start } = setup();
  const { result } = await start();
  assert.equal(await delivery.ready("other", "b"), null);
  const [a, b] = await Promise.all([delivery.ready("one", "a"), delivery.ready("two", "a")]);
  assert.ok(a?.id);
  assert.equal(b, null);
  assert.equal(await delivery.accept("two", "a", a.id), false);
  assert.equal(await delivery.accept("one", "b", a.id), false);
  assert.equal(await delivery.accept("one", "a", a.id), true);
  assert.equal(await delivery.accept("one", "a", a.id), false);
  assert.equal(await result, true);
  assert.deepEqual([state.opens, state.probes], [1, 1]);
});

test("zero receivers, lost acknowledgement, cancellation and missing CLI never resend", async () => {
  for (const reason of ["zero", "late", "abort", "cli"]) {
    const { delivery, start, state } = setup({ deadline: 25,
      ...(reason === "cli" ? { open: async () => { throw new Error("ENOENT"); } } : {}) });
    const { controller, result } = await start();
    const message = reason === "zero" ? null : await delivery.ready("one", "a");
    if (reason === "abort") controller.abort();
    assert.equal(await result, false);
    assert.equal(await delivery.accept("one", "a", message?.id), false);
    assert.equal(await delivery.ready("one", "a"), null);
    assert.ok(state.probes <= 1);
  }
});

test("a changed focus, connection or index blocks delivery before claim and acknowledgement", async () => {
  for (const field of ["focus", "connectionId", "revision"]) {
    for (const after of [false, true]) {
      const { delivery, state, start } = setup();
      const { result } = await start();
      const offered = after && await delivery.ready("one", "a");
      state.target = { ...target, [field]: "changed" };
      if (offered) assert.equal(await delivery.accept("one", "a", offered.id), false);
      else assert.equal(await delivery.ready("one", "a"), null);
      assert.equal(await result, false);
    }
  }
});

test("cancelling the receiving panel request invalidates an in-flight claim or acknowledgement", async () => {
  for (const step of ["ready", "accept"]) {
    const { delivery, start } = setup();
    const { result } = await start();
    const receiver = new AbortController();
    const claimed = step === "accept" ? await delivery.ready("one", "a") : null;
    const pending = claimed ? delivery.accept("one", "a", claimed.id, receiver.signal)
      : delivery.ready("one", "a", receiver.signal);
    receiver.abort();
    assert.equal(await pending, claimed ? false : null);
    assert.equal(await result, false);
    assert.equal(await delivery.ready("two", "a"), null);
  }
});

test("a change of visible projects invalidates an offer even when both sets are partial", async () => {
  const { delivery, state, start } = setup();
  state.target = { ...target, warning: "partial", entries: [{ projectId: "p", taskId: "t" }] };
  const { result } = await start();
  const offer = await delivery.ready("one", "a");
  state.target = { ...target, warning: "partial", entries: [{ projectId: "q", taskId: "t" }] };
  assert.equal(await delivery.accept("one", "a", offer.id), false);
  assert.equal(await result, false);
});
