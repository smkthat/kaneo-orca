import assert from "node:assert/strict";
import { test } from "node:test";
import { knownWorktrees, worktreeArgs } from "../plugin/src/chat.ts";
import { openKaneoPanel, cliCommand, cliFailure, parseCliResponse } from "../plugin/src/orca-cli.ts";
import { chatReceipt, replayOnce, worktreeReceipt } from "../plugin/src/orca-receipts.ts";
import { availability, treeIdentity } from "../plugin/src/tree-links.ts";

const session = "13579246-1234-4567-89ab-cd0123456789";
const requestId = "c0ffee00-cafe-4321-8765-123456789abc";
const operationId = "1800000000000-0123456789abcdef0123456789abcdef";
const secret = "fixture-private-text";
const tree = { id: "repo::/tree", branch: "task/app-7", comment: secret };
const options = { setupId: "target", setup: "skip", name: "APP-7", agent: "", prompt: "" };
const withAgent = { ...options, agent: "codex", prompt: secret, surface: "chat" };

test("выбор CLI учитывает экспорт Orca, платформу и пути с пробелами", () => {
  const command = "/Applications/Orca Dev.app/Contents/Resources/bin/orca";
  assert.equal(cliCommand("darwin", { ORCA_CLI_COMMAND: command }), command);
  assert.equal(
    cliCommand("darwin", {}, () => false),
    "orca",
  );
  assert.equal(
    cliCommand("darwin", {}, () => true),
    "/Applications/Orca.app/Contents/Resources/bin/orca",
  );
  assert.equal(cliCommand("linux", {}), "orca-ide");
  assert.equal(cliCommand("linux", { ORCA_DEV_REPO_ROOT: "/test" }), "orca-dev");
  const dir = "C:\\Program Files\\Orca\\resources\\bin";
  assert.equal(
    cliCommand("win32", { Path: ".;..;" + dir }, () => true),
    dir + "\\orca.exe",
  );
  assert.equal(
    cliCommand("win32", {}, () => true),
    "",
  );
});

test("разбор JSON допускает BOM и CRLF, повреждённый ответ не считается успехом", () => {
  const valid = { ok: true, result: { branch: "задача" } };
  assert.deepEqual(parseCliResponse("\uFEFF" + JSON.stringify(valid) + "\r\n"), valid);
  for (const raw of ["null", "[]", '{"ok":"false"}', "not json " + secret, ""]) {
    assert.deepEqual(parseCliResponse(raw), { ok: false });
  }
});

test("при ошибке запуска текст команды не попадает в ошибку панели", () => {
  for (const code of ["ENOENT", "EACCES", "E2BIG"]) {
    assert.throws(
      () => cliFailure({ code, message: secret, stderr: secret }),
      (error) => /запу|запущ/.test(error.message) && !error.message.includes(secret),
    );
  }
});

test("передаётся только распознаваемый источник, без параметров запроса и фрагмента", () => {
  for (const source of [
    "https://github.com/company/repo/issues/1",
    "https://git.example/group/subgroup/repo/-/merge_requests/8",
    "https://gitlab.com/group/repo/-/work_items/7",
    "https://jira.example/browse/DEV_1-22",
    "https://linear.app/org/issue/DEV-2/feature",
    "https://codeberg.org/owner/repo/pulls/4",
    "https://bitbucket.org/owner/repo/pull-requests/1",
    "https://dev.azure.com/org/proj/_git/repo/pullrequest/17",
    "DEV_1-22",
  ]) {
    const input = source.includes("://") ? source + "?token=" + secret + "#body" : source;
    const args = worktreeArgs({ ...options, source: input });
    assert.deepEqual(args.slice(-2), ["--reference", source]);
  }
  for (const source of [
    "https://kaneo.example/workspace/abc/project/1/task/2",
    "https://git.example/org/repo/issues/3",
    "https://github.com/org/repo/pull/0",
    "https://github.com/org/repo/pulls/1",
    "https://github.com/org/repo",
    "https://user:pass@github.com/org/repo/issues/1",
    "file://github.com/org/repo/issues/1",
    "--activate",
  ]) {
    assert.throws(() => worktreeArgs({ ...options, source }), /источник/);
  }
});

test("подтверждение приёма зависит от чата, статуса, ID запроса и способа доставки", () => {
  const receipt = { requestId, kind: "chat", delivery: "admitted_queued", orcaSessionId: session };
  const accepted = { status: "accepted", receipt };
  assert.deepEqual(chatReceipt({ ok: true, result: accepted }, session), {
    accepted: true,
    requestId,
    queued: true,
  });
  const submitted = { ...receipt, delivery: "admitted_submitted" };
  assert.equal(
    chatReceipt({ ok: true, result: { ...accepted, receipt: submitted } }, session).queued,
    false,
  );
  for (const result of [
    {},
    { receipt },
    { ...accepted, receipt: {} },
    ...[{ orcaSessionId: requestId }, { delivery: "unknown" }, { requestId: secret }].map(
      (change) => ({ ...accepted, receipt: { ...receipt, ...change } }),
    ),
  ]) {
    assert.throws(() => chatReceipt({ ok: true, result }, session), /не подтвердила приём/);
  }
});

test("отказ и потеря ответа различаются даже при ненулевом коде выхода CLI", () => {
  const failed = (code, data) =>
    cliFailure({
      code: 1,
      stderr: secret,
      message: secret,
      stdout: JSON.stringify({ ok: false, error: { code, data, message: secret } }),
    });
  assert.throws(() => chatReceipt(failed("agent_unknown"), session), /отклонила/);
  assert.throws(
    () => chatReceipt(failed("runtime_timeout", { requestSent: false }), session),
    /отклонила/,
  );
  assert.throws(
    () => chatReceipt(cliFailure({ killed: true, stderr: secret }), session),
    /истекло.*Проверьте чат/,
  );
  assert.throws(
    () =>
      chatReceipt(
        failed("runtime_timeout", {
          orchestrationRequestId: requestId,
          originalCommand: secret,
        }),
        session,
      ),
    (error) => error.message.includes(requestId) && !error.message.includes(secret),
  );
  assert.throws(() => worktreeReceipt(failed("invalid_argument"), options), /отклонила создание/);
  for (const [code, data, id] of [
    ["agent_session_operation_unknown", { operationId, launchRequest: secret }, operationId],
    ["invalid_runtime_response", { requestId, recovery: { retryCommand: secret } }, requestId],
  ]) {
    assert.throws(
      () => worktreeReceipt(failed(code, data), options),
      (error) =>
        error.message.includes(id) &&
        error.message.includes("перед повтором") &&
        !error.message.includes(secret),
    );
  }
});

test("показывает фактическую ветку, место запуска и отдельное подтверждение доставки", () => {
  const launch = {
    worktreeId: tree.id,
    outcome: { kind: "terminal", handle: "terminal:test" },
    prompt: { outcome: "handed-to-terminal" },
    receipt: { detail: secret },
  };
  const result = worktreeReceipt({ ok: true, result: { worktree: tree, launch } }, withAgent);
  assert.equal(result.worktreeId, tree.id);
  assert.equal(result.branch, tree.branch);
  assert.match(result.message, /в терминале.*передано терминалу/);
  assert.equal(result.message.includes(secret), false);
  assert.equal(result.chatId, undefined);
  const chat = {
    worktreeId: tree.id,
    outcome: { kind: "structured", handle: "orca_session_id:" + session },
    prompt: { outcome: "journaled", messageId: "sent" },
  };
  const partial = worktreeReceipt({ ok: true, result: { launch: chat } }, withAgent);
  assert.equal(partial.chatId, session);
  assert.equal(partial.promptDelivered, true);
  assert.equal(partial.branch, "");
  assert.match(partial.message, /в чате.*принял поручение/);
});

test("дерево сохраняется при неопределённом результате доставки, повтор не предлагается вслепую", () => {
  const result = { worktree: tree, agentTerminalHandle: "terminal:test" };
  const legacy = worktreeReceipt({ ok: true, result }, withAgent);
  assert.match(legacy.message, /в терминале.*не подтверждена/);
  const launch = { operationId, prompt: { outcome: "unconfirmed" } };
  const unknown = worktreeReceipt({ ok: true, result: { ...result, launch } }, withAgent);
  assert.equal(unknown.worktreeId, tree.id);
  assert.equal(unknown.promptDelivered, false);
  assert.ok(unknown.message.includes(operationId));
  const missed = { prompt: { outcome: "not-delivered" } };
  assert.match(
    worktreeReceipt({ ok: true, result: { ...result, launch: missed } }, withAgent).message,
    /не доставлено/,
  );
  assert.throws(
    () => worktreeReceipt({ ok: true, result: {} }, options),
    /не подтвердила создание/,
  );
});

test("show short local branches in receipts without changing the source reference", () => {
  for (const [branch, expected] of [
    ["refs/heads/feature/demo-1", "feature/demo-1"],
    ["feature/demo-1", "feature/demo-1"],
    ["refs/remotes/origin/main", "refs/remotes/origin/main"],
    ["refs/tags/v1", "refs/tags/v1"],
  ]) {
    const worktree = { ...tree, branch };
    const receipt = worktreeReceipt({ ok: true, result: { worktree } }, options);
    assert.equal(receipt.branch, expected);
    assert.ok(receipt.message.includes(" " + expected + "."));
    assert.equal(worktree.branch, branch);
  }
});

test("display current and saved local branches consistently after reopening a task", async () => {
  const saved = { ...tree, hostId: "local", projectId: "repo", branch: "refs/heads/feature/saved" };
  const ref = treeIdentity("local", saved);
  for (const [trees, status, expected] of [
    [[{ ...saved, branch: "refs/heads/feature/live" }], "available", "feature/live"],
    [[], "missing", "feature/saved"],
    [null, "unknown", "feature/saved"],
  ]) {
    const linked = availability(ref, saved.branch, trees && { trees, truncated: false });
    assert.equal(linked.status, status);
    assert.equal(linked.branch, expected);
    assert.equal(saved.branch, "refs/heads/feature/saved");
  }
});

test("неполный список деревьев не доказывает удаление ранее созданного дерева", () => {
  const result = { worktrees: [tree], truncated: false, totalCount: 1 };
  assert.deepEqual(knownWorktrees({ ok: true, result }), {
    trees: [{ id: tree.id, branch: tree.branch }],
    truncated: false,
  });
  for (const extra of [
    { truncated: true },
    { totalCount: 2 },
    { hostScope: { omittedHostIds: ["ssh:other"] } },
    { worktrees: [{}] },
  ]) {
    assert.equal(knownWorktrees({ ok: true, result: { ...result, ...extra } }).truncated, true);
  }
  assert.throws(() => knownWorktrees({ ok: false, result }), /получить рабочие деревья/);
});

test("после потери ответа разрешено только чтение по исходному ID и типу операции", async () => {
  const target = { chatId: session };
  const receipt = { requestId, orcaSessionId: session, delivery: "admitted_queued" };
  const accepted = (details) => ({ ok: true, result: { status: "accepted", receipt: details } });
  const success = accepted(receipt);
  const created = { ok: true, result: { worktree: tree } };
  const lost = (data, code = "runtime_timeout") => ({ ok: false, error: { code, data } });
  const calls = [];
  const send = lost({ orchestrationRequestId: requestId });
  const create = lost({
    requestId,
    retrySafe: true,
    recovery: { replayOnly: true, retryCommand: secret },
  });
  const launch = lost({ operationId, retrySafe: true }, "agent_session_operation_unknown");
  assert.equal(
    await replayOnce(send, target, async (id) => {
      calls.push(id);
      return success;
    }),
    success,
  );
  assert.equal(
    await replayOnce(create, "create", async (id) => {
      calls.push(id);
      return created;
    }),
    created,
  );
  for (const [kind, response] of [
    [target, lost({ orchestrationRequestId: secret })],
    [target, lost({ orchestrationRequestId: requestId, requestSent: false })],
    ["create", lost({ requestId })],
    ["create", launch],
    ["launch", create],
    ["launch", launch],
    [target, success],
  ]) {
    assert.equal(
      await replayOnce(response, kind, async (id) => {
        calls.push(id);
        return success;
      }),
      response,
    );
  }
  assert.deepEqual(calls, [requestId, requestId]);
  for (const reply of [
    accepted({}),
    accepted({ ...receipt, requestId: session }),
    accepted({ ...receipt, orcaSessionId: requestId }),
  ]) {
    assert.equal(await replayOnce(send, target, async () => reply), send);
  }
  for (const reply of [
    success,
    lost({}, "retry_not_replayable"),
    { ok: true, result: { worktree: tree, requestId: session } },
  ]) {
    assert.equal(await replayOnce(create, "create", async () => reply), create);
  }
  assert.equal(
    await replayOnce(create, "create", async () => {
      throw new Error(secret);
    }),
    create,
  );
});

test("opening the local panel checks the returned plugin key and never retries a failed CLI", async () => {
  const calls = [];
  const run = async args => {
    calls.push(args);
    return { ok: true, result: { pluginKey: "local.kaneo", kind: "panel", panelId: "kaneo" } };
  };
  await openKaneoPanel(new AbortController().signal, run);
  assert.deepEqual(calls, [["plugin", "open", "local.kaneo", "--panel", "kaneo"]]);
  await assert.rejects(openKaneoPanel(new AbortController().signal, async () => ({ ok: true })));
  await assert.rejects(openKaneoPanel(new AbortController().signal, async () => {
    calls.push("missing");
    throw new Error("ENOENT");
  }));
  await assert.rejects(openKaneoPanel(AbortSignal.abort(), run));
  assert.equal(calls.length, 2);
});
