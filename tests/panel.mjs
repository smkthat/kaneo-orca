import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { installOrca } from "./panel-fixture.mjs";

const origin = "https://panel.invalid";
const root = new URL("../plugin/ui/", import.meta.url);
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const expectedHead = "Kaneo APP-1\nhttps://demo.invalid/task/t1";
const instruction = "Предложи план";
const excerpt = "Сверить список";
const expectedMessage = expectedHead + "\n\nФрагмент описания\n> " + excerpt + "\n\n" + instruction;

async function servePanel(route) {
  const url = new URL(route.request().url());
  const asset = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  if (url.origin !== origin || !/^(?:index\.html|assets\/[\w.-]+)$/.test(asset)) {
    return route.abort();
  }
  return route.fulfill({ path: fileURLToPath(new URL(asset, root)) });
}

async function capture(page, name) {
  const dir = process.env.KANEO_SCREENSHOTS;
  if (dir)
    await page.screenshot({ path: join(dir, name + "_" + page.viewportSize().width + ".png") });
}

function button(page, name) {
  return page.getByRole("button", { name, exact: true });
}

async function openTask(page, title) {
  const list = page.getByRole("complementary", { name: "Список задач" });
  await list.getByRole("button", { name: title }).click();
  await page.getByRole("heading", { name: title, exact: true }).waitFor();
}

async function checkTaskToolbar(page) {
  const search = button(page, "Поиск задач");
  const mine = button(page, "Мои задачи");
  const ownTask = page.locator('[data-task-row="t1"]');
  const otherTask = page.locator('[data-task-row="t2"]');
  await ownTask.waitFor();
  await search.focus();
  const left = await search.boundingBox();
  const right = await mine.boundingBox();
  assert.ok(left.x + left.width <= right.x && left.y === right.y, "Search comes before My tasks");
  await page.keyboard.press("Tab");
  await mine.and(page.locator(":focus")).waitFor();

  await search.click();
  const input = page.getByRole("searchbox");
  await input.fill("APP-2");
  assert.deepEqual(await mine.boundingBox(), right, "Opening search keeps My tasks in place");
  await ownTask.waitFor({ state: "hidden" });
  await otherTask.waitFor();
  await input.press("Escape");
  await input.press("Escape");
  await search.and(page.locator(":focus")).waitFor();
  await mine.click();
  assert.equal(await mine.getAttribute("aria-pressed"), "true");
  await otherTask.waitFor({ state: "hidden" });
  await ownTask.waitFor();
  await mine.click();
  assert.equal(await mine.getAttribute("aria-pressed"), "false");
  await otherTask.waitFor();
}

async function checkChat(page) {
  await openTask(page, "Проверить сборку");
  const card = page.getByRole("region", { name: "Карточка задачи" });
  await card.getByText("Готово", { exact: true }).waitFor();
  await card.getByText("Метки недоступны", { exact: true }).waitFor();
  const start = button(page, "Отправить в чат");
  const send = button(page, "Отправить");
  const prompt = page.getByRole("textbox", { name: "Что сделать по задаче?" });
  const preview = page.getByLabel("Предпросмотр сообщения");
  await start.click();
  await prompt.fill(instruction);
  assert.equal(await preview.textContent(), expectedHead + "\n\n" + instruction);
  await button(page, "Выбрать фрагмент").click();
  const source = page.getByRole("textbox", { name: "Выделите часть описания" });
  await source.focus();
  await source.evaluate((field) => field.setSelectionRange(0, 0));
  for (let i = 0; i < excerpt.length; i++) await source.press("Shift+ArrowRight");
  await button(page, "Добавить выделенное").click();
  assert.equal(await preview.textContent(), expectedMessage);
  if (page.viewportSize().width === 1180) {
    await button(page, "Настройки").click();
    await page.getByRole("tab", { name: "Привязки проектов" }).click();
    await button(page, "Изменить привязку Сервис").click();
    await page.getByRole("combobox", { name: "Проект Orca" }).click();
    await page.getByRole("option", { name: "Сервис" }).click();
    await button(page, "Сохранить").click();
    await button(page, "Сохранить").waitFor({ state: "hidden" });
    await button(page, "К задачам").click();
    await start.click();
    assert.equal(await preview.textContent(), expectedMessage);
  }
  await button(page, "К списку задач").click();

  await openTask(page, "Разобрать отзывы");
  await start.click();
  assert.equal(await prompt.inputValue(), "");
  assert.equal(await preview.textContent(), "Kaneo APP-2\nhttps://demo.invalid/task/t2");
  await prompt.fill("Отменённое поручение");
  await button(page, "Отмена").click();
  await start.and(page.locator(":focus")).waitFor();
  await start.click();
  assert.equal(await prompt.inputValue(), "");
  await button(page, "К списку задач").click();

  await openTask(page, "Проверить сборку");
  await start.click();
  assert.equal(await prompt.inputValue(), instruction);
  assert.equal(await preview.textContent(), expectedMessage);
  assert.equal(await send.isDisabled(), true);
  await page.getByRole("combobox", { name: "Чат Orca" }).click();
  await page.getByRole("option", { name: "Ведение проекта" }).click();
  await prompt.fill("а".repeat(4001));
  await page.getByText(/Сократите поручение/).waitFor();
  assert.equal(await send.isDisabled(), true);
  await prompt.fill(instruction);
  await page.getByText(/Сервис \/ Ведение проекта/).waitFor();
  assert.equal(await card.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
  assert.deepEqual(await page.evaluate(() => window.fixture.sent), []);
  await send.scrollIntoViewIfNeeded();
  await capture(page, "03_chat_preview");
  await send.click();
  await start.and(page.locator(":focus")).waitFor();
  assert.deepEqual(await page.evaluate(() => window.fixture.sent), [
    {
      input: {
        connectionId: "a",
        projectId: "p",
        taskId: "t1",
        orcaProjectId: "repo",
        chatId: "chat",
        expectedKey: "APP-1",
        expectedUrl: "https://demo.invalid/task/t1",
        instruction,
        excerpt,
      },
      options: { timeoutMs: 110000 },
    },
  ]);
  await start.click();
  assert.equal(await prompt.inputValue(), "");
  assert.equal(await preview.textContent(), expectedHead);
  await page.evaluate(() => {
    window.fixture.unknown = true;
  });
  await page.getByRole("combobox", { name: "Чат Orca" }).click();
  await page.getByRole("option", { name: "Ведение проекта" }).click();
  await prompt.fill("Проверить приём");
  await send.click();
  await page.getByText("Проверьте чат в Orca.").waitFor();
  assert.equal(await send.isDisabled(), true);
  await button(page, "Я проверил чат").click();
  assert.equal(await send.isEnabled(), true);
  assert.equal(await page.evaluate(() => window.fixture.sent.length), 2);
  await button(page, "Отмена").click();
}

async function checkWorktree(page) {
  const start = button(page, "Создать рабочее дерево");
  const create = button(page, "Создать");
  const project = page
    .getByRole("region", { name: "Карточка задачи" })
    .getByRole("combobox", { name: "Проект", exact: true });
  await start.click();
  await project.click();
  await page.getByRole("option", { name: "Чужой проект" }).waitFor();
  await page.keyboard.press("Escape");
  await project.getByText("Выберите проект").waitFor();
  assert.equal(await create.isDisabled(), true);
  await capture(page, "04_worktree_missing_link");
  await button(page, "Отмена").click();
  await start.and(page.locator(":focus")).waitFor();

  await page.evaluate(() => {
    window.fixture.repoAvailable = true;
  });
  await button(page, "Скопировать имя ветки").click();
  await page.waitForFunction(() => window.fixture.copied);
  const copied = await page.evaluate(() => window.fixture.copied);
  assert.equal(copied, "feature/app-1");
  await start.click();
  await project.getByText("Сервис").waitFor();
  await button(page, "Дополнительно").click();
  assert.equal(await page.getByRole("textbox", { name: "Новая ветка" }).inputValue(), copied);
  assert.deepEqual(await page.evaluate(() => window.fixture.trees), []);
  await page.getByLabel("Агент", { exact: true }).fill("codex");
  await page.getByRole("textbox", { name: "Первое сообщение" }).fill(instruction);
  const preview = page.getByLabel("Предпросмотр сообщения");
  assert.equal(await preview.textContent(), instruction);
  await page.getByText("Передать номер и ссылку на задачу", { exact: true }).click();
  assert.equal(await preview.textContent(), expectedHead + "\n\n" + instruction);
  const delivered = page.viewportSize().width === 1100;
  const navigateDuringCreation = page.viewportSize().width === 390;
  if (navigateDuringCreation) await page.evaluate(() => (window.fixture.delay = true));
  await page.evaluate((value) => {
    window.fixture.delivered = value;
  }, delivered);
  await button(page, "Создать и запустить").click();
  if (navigateDuringCreation) {
    await page.waitForFunction(() => !!window.fixture.finish);
    await button(page, "К списку задач").click();
    await openTask(page, "Разобрать отзывы");
    await button(page, "К списку задач").click();
    await openTask(page, "Проверить сборку");
    assert.equal(await start.isDisabled(), true);
    await page.evaluate(() => window.fixture.finish());
  }
  if (delivered) await start.and(page.locator(":focus")).waitFor();
  else {
    await page.getByText("Дерево создано. Поручение не доставлено.").waitFor();
    assert.equal(await start.count(), 0);
  }
  const trees = await page.evaluate(() => window.fixture.trees);
  assert.equal(trees.length, 1);
  assert.equal(trees[0].connectionId, "a");
  assert.equal(trees[0].branch, copied);
  assert.equal(trees[0].orcaProjectId, "repo");
  assert.equal(trees[0].includeTask, true);
  assert.equal(trees[0].prompt, instruction);
  assert.equal(JSON.stringify(trees[0]).includes("Приватная часть"), false);
  const section = page.getByRole("region", { name: "Рабочие деревья" });
  await section.getByText("actual/app-1").waitFor();
  await button(page, "К списку задач").click();
  await openTask(page, "Разобрать отзывы");
  await button(page, "К списку задач").click();
  await openTask(page, "Проверить сборку");
  await section.getByText(/Эта Orca · .* · Доступно/).waitFor();
  const updatedGroup = page
    .locator(".task-pane section")
    .filter({ has: page.locator("h2", { hasText: "Готово" }) });
  assert.equal(await updatedGroup.locator("[data-task-row]").count(), 2);
  await section.scrollIntoViewIfNeeded();
  await capture(page, "05_linked_tree");
  if (!delivered) {
    await button(page, "Скопировать поручение").click();
    await page.getByText("Поручение скопировано.").waitFor();
    assert.equal(
      await page.evaluate(() => window.fixture.copied),
      expectedHead + "\n\n" + instruction,
    );
    await button(page, "Убрать черновик").click();
    await start.and(page.locator(":focus")).waitFor();
    assert.equal(await page.evaluate(() => window.fixture.trees.length), 1);
  }
}

async function checkProjectSelection(page, partial) {
  await openTask(page, "Проверить сборку");
  const start = button(page, "Создать рабочее дерево");
  const project = page
    .getByRole("region", { name: "Карточка задачи" })
    .getByRole("combobox", { name: "Проект", exact: true });
  await start.click();
  if (partial) {
    await project.click();
    await page.getByRole("option", { name: "Сервис" }).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await button(page, "Создать").isDisabled(), true);
    await project.getByText("Выберите проект").waitFor();
    await button(page, "Отмена").click();
    return;
  }
  await project.getByText("Сервис").waitFor();
  const agent = page.getByLabel("Агент", { exact: true });
  const prompt = page.getByRole("textbox", { name: "Первое сообщение" });
  await agent.fill("codex");
  await prompt.fill(instruction);
  await button(page, "Настройки").click();
  await page.getByRole("tab", { name: "Привязки проектов" }).click();
  await button(page, "Изменить привязку Сервис").click();
  await page.getByRole("combobox", { name: "Проект Orca" }).click();
  await page.getByRole("option", { name: "Чужой проект" }).click();
  await page.getByLabel("Шаблон ветки").fill("fix/{id}");
  await page.evaluate(() => window.fixture.conflict());
  await button(page, "Сохранить").click();
  await page.getByText(/^Привязки изменились\./).waitFor();
  assert.equal(await page.getByLabel("Шаблон ветки").inputValue(), "fix/{id}");
  await button(page, "Сохранить").click();
  await button(page, "Сохранить").waitFor({ state: "hidden" });
  await button(page, "К задачам").click();
  await start.click();
  await project.getByText("Чужой проект").waitFor();
  await button(page, "Дополнительно").click();
  assert.equal(await page.getByRole("textbox", { name: "Новая ветка" }).inputValue(), "fix/app-1");
  await agent.fill("codex");
  assert.equal(await prompt.inputValue(), instruction);
  await button(page, "Отмена").click();
  await button(page, "Скопировать имя ветки").click();
  await page.waitForFunction(() => window.fixture.copied === "fix/app-1");
}

async function checkLabelLayout(browser) {
  const page = await browser.newPage({ viewport: { width: 570, height: 480 } });
  page.setDefaultTimeout(7500);
  const task = {
    title: "Подготовить обновление приложения для всех рабочих пространств",
    labels: ["area:integrations", "area:tooling", "fix"],
  };
  const rows = [
    task,
    { ...task, dueDate: "2099-12-20" },
    { ...task, title: "Обновление" },
    { ...task, labels: ["area:integrations", "ci"], subtaskCounts: { completed: 3, total: 14 } },
    { ...task, labels: [] },
  ];
  await page.route("**/*", servePanel);
  await page.addInitScript(installOrca, { rows });
  await page.goto(origin);
  await page.locator('[data-task-row="t5"]').waitFor();
  await page.evaluate(() => document.fonts.ready);
  const measure = () =>
    page.locator("[data-task-row]").evaluateAll((buttons) =>
      buttons.map((button) => {
        const labels = button.querySelector(".kaneo-task-labels");
        const title = button.querySelector(".kaneo-task-row-title");
        return {
          width: labels?.clientWidth ?? 0,
          clipped: Array.from(labels?.querySelectorAll(".truncate") ?? []).map(
            (text) => text.scrollWidth > text.clientWidth,
          ),
          title: title.clientWidth,
          due: !!button.querySelector("time")?.clientWidth,
          overflow: button.scrollWidth > button.clientWidth,
        };
      }),
    );
  const [plain, dated, short, progress, unlabelled] = await measure();
  await capture(page, "06_row_labels");
  assert.ok(dated.due && !plain.due);
  assert.ok(plain.width > dated.width);
  assert.deepEqual(short.clipped, [false, false]);
  assert.deepEqual(progress.clipped, [false, false]);
  assert.ok(unlabelled.title > plain.title);
  await page.getByText("+1", { exact: true }).first().waitFor();
  for (const width of [320, 390, 544, 640, 740, 1100]) {
    await page.setViewportSize({ width, height: 480 });
    // The desktop detail response moves the first row to the completed group.
    if (width > 740) {
      await page
        .locator(".task-pane section")
        .filter({ has: page.locator("h2", { hasText: "Готово" }) })
        .locator('[data-task-row="t1"]')
        .waitFor();
    }
    const sizes = await measure();
    assert.equal(sizes.length, rows.length);
    assert.ok(
      sizes.every((row) => row.title > 0 && !row.overflow),
      "Row overflow at " + width,
    );
    if (width === 320) assert.equal(sizes[0].width, 0);
    if (width === 740) assert.deepEqual(sizes[0].clipped, [false, false]);
  }
  await page.close();
}

/** Exercise the prompts with a synthetic worker, including a protected form. */
async function checkWorkspace(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", servePanel);
  await page.addInitScript(installOrca, { workspace: true, theme: width === 320 ? "light" : "dark" });
  await page.goto(origin);
  const project = page.locator(".task-pane").getByRole("combobox", { name: "Проект", exact: true });
  const focus = (kind) => page.evaluate((kind) => window.fixture.focus(kind), kind);
  await button(page, "Закрепить проект").waitFor();
  await focus("proposal");
  await button(page, "Связать").click();
  await button(page, "Переключиться").waitFor();
  await capture(page, "workspace_prompt");
  const pane = page.locator(".task-pane");
  assert.ok(await pane.evaluate(node => node.scrollWidth <= node.clientWidth));
  assert.equal(await page.locator("html").getAttribute("data-kaneo-theme"), width === 320 ? "light" : "dark");
  await page.getByText("Запомнить для этого проекта").click();
  await button(page, "Переключиться").click();
  await project.getByText("Планирование").waitFor();
  assert.deepEqual(await page.evaluate(() => window.fixture.preferences.overrides), { q: "follow" });
  assert.deepEqual(await page.evaluate(() => window.fixture.manual), []);
  await project.click();
  await page.getByRole("option", { name: "Сервис" }).click();
  await project.getByText("Сервис").waitFor();
  await button(page, "Закрепить проект").click();
  await button(page, "Открепить проект").waitFor();
  if (width > 740) {
    await page.getByText("Задача другого проекта").click();
    await page.getByText(/Сначала открепите проект/).waitFor();
    assert.deepEqual(await page.evaluate(() => window.fixture.manual), ["p"]);
  }
  await focus("none");
  await focus("confirmed");
  await openTask(page, "Проверить сборку");
  await button(page, "Отправить в чат").click();
  const field = page.getByRole("textbox", { name: "Что сделать по задаче?" });
  await field.fill(instruction);
  if (width > 740) {
    await button(page, "Открепить проект").click();
    await focus("confirmed");
    await button(page, "Закрепить проект").waitFor();
    assert.equal(await field.inputValue(), instruction);
    await project.getByText("Сервис").waitFor();
  }
  await button(page, "Отмена").click();
  if (width <= 740) {
    await button(page, "К списку задач").click();
    await button(page, "Открепить проект").click();
  }
  await project.getByText("Планирование").waitFor();
  assert.deepEqual(await page.evaluate(() => window.fixture.manual), ["p"]);
  assert.deepEqual(await page.evaluate(() => [window.fixture.trees, window.fixture.sent, window.fixture.unexpected]), [[], [], []]);
  assert.deepEqual(errors, []);
  await page.close();
}

/** Reject stale replies while preserving manual decisions, pins and the settings editor. */
async function checkWorkflowSettings(browser, pin) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 900 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", servePanel);
  await page.addInitScript(installOrca, { workspace: true, pin, theme: "light" });
  await page.goto(origin);
  const project = page.locator(".task-pane").getByRole("combobox", { name: "Проект", exact: true });
  const pick = async (name, value) => {
    await page.getByRole("combobox", { name, exact: true }).click();
    await page.getByRole("option", { name: value, exact: true }).click();
    await page.getByRole("listbox").waitFor({ state: "hidden" });
  };
  const focus = (kind) => page.evaluate((kind) => window.fixture.focus(kind), kind);
  await button(page, "Открепить проект").waitFor();
  if (pin === "q") {
    await project.getByText("Планирование").waitFor();
    assert.deepEqual(await page.evaluate(() => window.fixture.loaded), ["q"]);
    assert.deepEqual(await page.evaluate(() => window.fixture.manual), []);
    await page.close();
    return;
  }
  await page.getByText(/^Закреплённый проект недоступен/).waitFor();
  await button(page, "Открепить проект").click();
  await button(page, "Закрепить проект").waitFor();
  await focus("confirmed");
  await button(page, "Остаться").click();
  await button(page, "Остаться").waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => window.fixture.preferences.overrides), {});
  const count = await page.evaluate(() => window.fixture.snapshots);
  await page.evaluate(() => window.fixture.lateEvent());
  await page.waitForFunction(count => window.fixture.snapshots > count, count);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await button(page, "Остаться").count(), 0);
  await focus("proposal");
  await page.getByText("Больше не предлагать").click();
  await button(page, "Не сейчас").click();
  await button(page, "Настройки").click();
  await page.getByRole("tab", { name: "Привязки проектов" }).click();
  await button(page, "Показать снова").click();
  await button(page, "Показать снова").waitFor({ state: "hidden" });
  await page.evaluate(() => { window.fixture.preferences.revision = "8"; });
  await pick("Общий режим", "Оставаться в текущем проекте");
  await page.getByText(/^Настройки изменились\./).waitFor();
  await pick("Общий режим", "Переключать автоматически");
  await pick("Проект для переключения", "Планирование");
  await capture(page, "workspace_settings");
  await pick("Режим проекта", "Оставаться в текущем проекте");
  await page.waitForFunction(() => window.fixture.preferences.overrides.q === "stay");
  await focus("confirmed");
  await pick("Режим проекта", "Наследовать общий режим");
  await page.waitForFunction(() => !window.fixture.preferences.overrides.q);
  assert.deepEqual(await page.evaluate(() => window.fixture.loaded), ["p"]);
  await page.evaluate(() => { window.fixture.pause = true; });
  await button(page, "К задачам").click();
  await page.waitForFunction(() => !!window.fixture.resume);
  await focus("none");
  await page.waitForFunction(() => window.fixture.aborted);
  await page.evaluate(() => {
    window.fixture.resume();
    window.fixture.pause = false;
  });
  await project.getByText("Сервис").waitFor();
  await focus("ambiguous");
  await page.getByText(/^Подходят несколько проектов/).waitFor();
  await focus("confirmed");
  await project.getByText("Планирование").waitFor();
  assert.deepEqual(await page.evaluate(() => window.fixture.manual), []);
  assert.deepEqual(await page.evaluate(() => window.fixture.unexpected), []);
  assert.deepEqual(errors, []);
  await page.close();
}

/** A follow event can only leave the card once the link picker is dismissed. */
async function checkLinkNavigation(browser) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 900 } });
  page.setDefaultTimeout(5000);
  await page.route("**/*", servePanel);
  await page.addInitScript(installOrca, { workspace: true });
  await page.goto(origin);
  await openTask(page, "Проверить сборку");
  await button(page, "Привязать дерево").click();
  const reads = await page.evaluate(() => {
    window.fixture.preferences.mode = "follow";
    const count = window.fixture.snapshots;
    window.fixture.focus("confirmed");
    return count;
  });
  const project = page.locator(".task-pane").getByRole("combobox", { name: "Проект", exact: true });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(() => window.fixture.snapshots), reads);
  await project.getByText("Сервис").waitFor();
  await button(page, "Отмена").click();
  await project.getByText("Планирование").waitFor();
  assert.deepEqual(await page.evaluate(() => window.fixture.treeWrites), []);
  await page.close();
}

/** A hidden draft with an unknown receipt still owns the board until the user checks it. */
async function checkUnconfirmedNavigation(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 860 } });
  page.setDefaultTimeout(5000);
  await page.route("**/*", servePanel);
  await page.addInitScript(installOrca, { workspace: true });
  await page.goto(origin);
  const start = button(page, "Отправить в чат");
  await openTask(page, "Проверить сборку");
  await start.click();
  await page.getByRole("combobox", { name: "Чат Orca" }).click();
  await page.getByRole("option", { name: "Ведение проекта" }).click();
  await page.getByRole("textbox", { name: "Что сделать по задаче?" }).fill(instruction);
  await page.evaluate(() => {
    window.fixture.unknown = true;
    window.fixture.preferences.mode = "follow";
  });
  await button(page, "Отправить").click();
  await button(page, "Я проверил чат").waitFor();
  await button(page, "К списку задач").click();
  await page.evaluate(() => window.fixture.focus("confirmed"));
  await openTask(page, "Проверить сборку");
  await start.click();
  await button(page, "Я проверил чат").click();
  assert.deepEqual(await page.evaluate(() => window.fixture.loaded), ["p"]);
  await button(page, "Отмена").click();
  await page.locator(".task-pane").getByRole("combobox", { name: "Проект", exact: true })
    .getByText("Планирование").waitFor();
  assert.equal(await page.evaluate(() => window.fixture.sent.length), 1);
  assert.deepEqual(await page.evaluate(() => window.fixture.unexpected), []);
  await page.close();
}

/** Clipboard and simulated creation must agree before and after reopening the panel. */
async function checkBranchTemplates(browser) {
  for (const [manual, pattern, expected] of [
    [null, "kaneo/{number}", "kaneo/1"],
    ["", "kaneo/{number}", "kaneo/1"],
    ["", "", "task/app-1"],
    ["custom/{id}", "kaneo/{number}", "custom/app-1"],
  ]) {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    await page.route("**/*", servePanel);
    await page.addInitScript(installOrca, { manual, pattern });
    await page.goto(origin);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await page.reload();
      await openTask(page, "Проверить сборку");
      await page.evaluate(() => { window.fixture.repoAvailable = true; });
      await button(page, "Скопировать имя ветки").click();
      await page.waitForFunction(() => window.fixture.copied);
      assert.equal(await page.evaluate(() => window.fixture.copied), expected);
      await button(page, "Создать рабочее дерево").click();
      if (manual === null) {
        const card = page.getByRole("region", { name: "Карточка задачи" });
        await card.getByRole("combobox", { name: "Проект", exact: true }).click();
        await page.getByRole("option", { name: "Сервис" }).click();
      }
      await button(page, "Создать").click();
      await page.waitForFunction(() => window.fixture.trees.length);
      assert.deepEqual(await page.evaluate(() => window.fixture.trees.map(row => row.branch)), [expected]);
      assert.deepEqual(await page.evaluate(() => window.fixture.unexpected), []);
    }
    await page.close();
  }
}

/** Exercise explicit tree selection, stale revisions and atomic primary replacement. */
async function checkTreeLinks(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.route("**/*", servePanel);
  await page.addInitScript(installOrca, { theme: width === 320 ? "light" : "dark" });
  await page.goto(origin);
  await openTask(page, "Проверить сборку");
  const section = page.getByRole("region", { name: "Рабочие деревья" });
  const add = button(section, "Привязать дерево");
  const items = section.getByRole("listitem");
  const writes = () => page.evaluate(() => window.fixture.treeWrites);
  const pick = async (label, value) => {
    await page.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: value, exact: true }).click();
    await page.getByRole("listbox").waitFor({ state: "hidden" });
  };
  await section.getByText("Нет связанных деревьев.").waitFor();
  const tree = { environment: "local", hostId: "local", projectId: "repo", id: "tree" };
  const candidates = [
    { tree: { ...tree, id: "another" }, label: "Первое дерево", branch: "task/app-1", suggested: true },
    { tree, label: "Второе дерево", branch: "task/app-1", suggested: false },
  ];
  await page.evaluate(choices => {
    window.fixture.choices = choices;
    window.fixture.changeLinks([], "Проверены не все связи.");
  }, candidates);
  await section.getByText("Проверены не все связи.").waitFor();
  assert.equal(await section.getByText("Нет связанных деревьев.").count(), 0);
  await page.evaluate(() => window.fixture.changeLinks([]));
  await section.getByText("Нет связанных деревьев.").waitFor();
  await add.press("Enter");
  const attach = button(section, "Привязать");
  await attach.waitFor();
  assert.equal(await attach.isDisabled(), true);
  await section.getByRole("combobox", { name: "Рабочее дерево" }).click();
  await page.getByRole("option", { name: /Первое дерево.*Номер задачи в ветке/ }).waitFor();
  await page.getByRole("option", { name: /Второе дерево/ }).click();
  const before = await page.evaluate(() => {
    window.fixture.notifyLinks();
    return window.fixture.treeReads;
  });
  await section.getByRole("combobox", { name: "Рабочее дерево" }).getByText(/Второе дерево/).waitFor();
  assert.equal(await attach.isEnabled(), true);
  await button(section, "Отмена").click();
  await page.waitForFunction(previous => window.fixture.treeReads > previous, before);
  assert.deepEqual(await writes(), []);
  await add.click();
  await section.getByRole("combobox", { name: "Рабочее дерево" }).click();
  await page.getByRole("option", { name: /Второе дерево/ }).click();
  await attach.click();
  await items.getByText("task/app-1", { exact: true }).waitFor();
  assert.deepEqual(await writes(), [{
    name: "linkExistingTree", input: { projectId: "p", taskId: "t1", tree, revision: "2" },
  }]);

  const replacements = [
    { projectId: "p", taskId: "t2", label: "APP-2" },
    { projectId: "q", taskId: "t2", label: "PLAN-2" },
  ];
  const edges = Array.from({ length: 11 }, (_, i) => ({
    id: "edge-" + i, environment: "local", tree: { ...tree, id: "tree-" + i },
    branch: "topic/" + i, primary: i !== 1, unresolved: false, status: "available",
    replacements: i === 0 ? replacements : [],
  }));
  edges[5].branch = "main";
  edges[6].branch = "main";
  edges[6].tree.projectId = "other-repo";
  Object.assign(edges[2], {
    tree: null, environment: "SSH", status: "unknown", unresolved: true, primary: false,
  });
  Object.assign(edges[4], {
    branch: edges[1].branch, tree: { ...edges[1].tree, hostId: "remote-host" },
  });
  Object.assign(edges[3], { status: "missing", branch: "gone/" + "x".repeat(90) });
  await page.evaluate(rows => window.fixture.changeLinks(rows), edges);
  const expand = button(section, "Показать все");
  await expand.waitFor();
  assert.equal(await items.count(), 3);
  await items.nth(0).getByText("Основная", { exact: true }).waitFor();
  await items.nth(1).getByText("Дополнительная", { exact: true }).waitFor();
  await items.nth(2).getByText(/Статус неизвестен/).waitFor();
  await items.nth(2).getByText("Роль не определена").waitFor();
  assert.equal(await items.nth(2).getByRole("button", { name: /Назначить основной/ }).count(), 0);
  await expand.click();
  await items.nth(10).getByText("topic/10").waitFor();
  await items.nth(3).getByText(/Нет в списке Orca/).waitFor();
  await items.nth(4).getByText(/remote-host/).waitFor();
  assert.ok(await section.evaluate(node => node.scrollWidth <= node.clientWidth));
  const otherRepo = items.nth(6).getByRole("button", { name: /Отвязать main.*other-repo.*tree-6/ });
  await otherRepo.click();
  await section.getByRole("group", { name: "Отвязка дерева" }).getByText(/other-repo.*tree-6/).waitFor();
  await button(section, "Отмена").click();
  const detach = button(section, "Подтвердить отвязку");
  const remove = (index) => items.nth(index).getByRole("button", { name: /^Отвязать/ }).click();
  await remove(0);
  assert.equal(await detach.isDisabled(), true);
  await pick("Новая основная задача", "PLAN-2");
  await button(section, "Отмена").click();
  assert.equal((await writes()).length, 1);
  assert.equal(await items.count(), 11);
  await remove(0);
  assert.equal(await detach.isDisabled(), true);
  await pick("Новая основная задача", "PLAN-2");
  await detach.click();
  await section.getByText("topic/0", { exact: true }).waitFor({ state: "hidden" });
  const removal = (await writes())[1];
  assert.equal(removal.name, "unlinkTaskTree");
  assert.equal(removal.input.edgeId, "edge-0");
  assert.deepEqual(removal.input.replacement, { projectId: "q", taskId: "t2" });
  const promote = items.first().getByRole("button", { name: /^Назначить основной/ });
  const reads = await page.evaluate(() => {
    window.fixture.treeConflict();
    return window.fixture.treeReads;
  });
  await promote.click();
  await page.waitForFunction(count => window.fixture.treeReads > count, reads);
  await items.first().getByText("Дополнительная", { exact: true }).waitFor();
  assert.equal((await writes()).length, 3);
  await promote.click();
  await items.first().getByText("Основная", { exact: true }).waitFor();
  const [, , stale, fresh] = await writes();
  assert.equal(fresh.name, "setPrimaryTask");
  assert.equal(fresh.input.edgeId, "edge-1");
  assert.notEqual(fresh.input.revision, stale.input.revision);
  await remove(2);
  await detach.click();
  await section.getByText(edges[3].branch).waitFor({ state: "hidden" });
  assert.equal((await writes())[4].input.edgeId, "edge-3");

  if (width <= 740) await button(page, "К списку задач").click();
  await button(page, "Настройки").click();
  await page.getByRole("tab", { name: "Привязки проектов" }).click();
  const layout = page.getByRole("combobox", { name: "Отображение рабочих деревьев" });
  await layout.getByText("Строки").waitFor();
  await page.evaluate(() => window.fixture.changeLayout("chips"));
  await layout.getByText("Чипы").waitFor();
  await pick("Отображение рабочих деревьев", "Строки");
  await page.waitForFunction(() => window.fixture.preferences.treeLayout === "rows");
  await pick("Отображение рабочих деревьев", "Чипы");
  await page.waitForFunction(() => window.fixture.preferences.treeLayout === "chips");
  await button(page, "К задачам").click();
  if (width <= 740) await openTask(page, "Проверить сборку");
  await section.locator('[data-layout="chips"]').waitFor();
  await items.first().getByText("Основная", { exact: true }).waitFor();
  await remove(0);
  await button(section, "Отмена").click();
  assert.ok(await section.evaluate(node => node.scrollWidth <= node.clientWidth));
  assert.equal((await writes()).length, 5);
  if (await expand.isVisible()) await expand.click();
  const otherChip = section.getByRole("button", { name: /Отвязать main.*other-repo.*tree-6/ });
  await otherChip.click();
  await detach.click();
  await otherChip.waitFor({ state: "hidden" });
  assert.equal((await writes())[5].input.edgeId, "edge-6");
  const single = { ...edges[0], branch: "one-successor", replacements: replacements.slice(0, 1) };
  await page.evaluate(row => window.fixture.changeLinks([row]), single);
  await section.getByText("one-successor").waitFor();
  await remove(0);
  await section.getByText("Основной станет задача APP-2.").waitFor();
  assert.equal(await section.getByRole("combobox").count(), 0);
  await detach.press("Escape");
  await detach.waitFor({ state: "hidden" });
  assert.equal((await writes()).length, 6);
  await remove(0);
  await detach.click();
  await section.getByText("Нет связанных деревьев.").waitFor();
  assert.deepEqual((await writes()).slice(6).map(({ name, input }) =>
    [name, input.edgeId, input.replacement]), [["unlinkTaskTree", "edge-0", undefined]]);
  await page.evaluate(() => {
    window.fixture.pendingCheckId = "pending";
    window.fixture.changeLinks([], "Проверьте создание.");
  });
  const checked = button(section, "Я проверил связь");
  await checked.waitFor();
  assert.equal(await section.getByText("Нет связанных деревьев.").count(), 0);
  await checked.click();
  await section.getByText("Нет связанных деревьев.").waitFor();
  assert.deepEqual(await page.evaluate(() => [
    window.fixture.trees, window.fixture.sent, window.fixture.manual, window.fixture.unexpected,
  ]), [[], [], [], []]);
  assert.deepEqual(errors, []);
  await page.close();
}

/** Losing focus must clear the latest queued ad hoc query without changing its other conditions. */
async function checkDeferredTreeReset(browser, changeMine) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  await page.route("**/*", servePanel);
  await page.addInitScript(installOrca, { pin: "p", boardTree: true });
  await page.goto(origin);
  const tree = button(page, "С этим деревом: подтверждённые связи");
  const mine = button(page, "Мои задачи");
  if (changeMine) {
    await tree.click();
    await page.waitForFunction(() => window.fixture.views.p.query.quick === "activeTree");
  }
  await page.evaluate(() => { window.fixture.hold = "query"; });
  await (changeMine ? mine : tree).click();
  await page.waitForFunction(() => !!window.fixture.resumeWrite);
  await page.evaluate(() => window.fixture.focus("ambiguous"));
  await page.waitForFunction(() => document.querySelector('[aria-label^="С этим деревом"]').ariaPressed === "false");
  await page.evaluate(() => window.fixture.resumeWrite());
  await page.waitForFunction(n => window.fixture.boardWrites.filter(kind => kind === "query").length >= n,
    changeMine ? 3 : 2);
  await page.reload();
  await page.waitForFunction(() => window.fixture.reverseReads > 0);
  await page.getByRole("heading", { name: "Проверить сборку" }).waitFor();
  assert.equal(await tree.getAttribute("aria-pressed"), "false");
  assert.equal(await mine.getAttribute("aria-pressed"), String(changeMine));
  await page.close();
}

/** Hold a read, a write and an account refresh independently to exercise cross-panel ordering. */
async function checkViewDelays(browser) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 900 }, timezoneId: "America/Los_Angeles" });
  page.setDefaultTimeout(5000);
  await page.route("**/*", servePanel);
  await page.addInitScript(installOrca, { workspace: true, delayViews: true, rows: [
    { title: "Срок", dueDate: "2026-03-07" }, { title: "Момент", dueDate: "2026-03-07T01:00:00Z" },
  ] });
  await page.goto(origin);
  const mine = button(page, "Мои задачи");
  await page.waitForFunction(() => !!window.fixture.finishRead);
  for (const name of ["Поиск задач", "Мои задачи", "Все"]) assert.ok(await button(page, name).isDisabled());
  await page.evaluate(() => window.fixture.finishRead());
  await page.getByRole("heading", { name: "Срок" }).waitFor();
  const dates = page.locator("time[datetime='2026-03-07']");
  assert.equal(await dates.count(), 2);
  for (const date of await dates.allTextContents()) assert.match(date, /^7\D/);
  assert.match(await page.locator("time[datetime*='T01']").textContent(), /^6\D/);
  await page.evaluate(() => { window.fixture.hold = "create"; });
  await button(page, "Сохранить выборку").click();
  await page.getByRole("textbox", { name: "Название выборки" }).fill("Старая");
  await button(page, "Сохранить").click();
  await page.waitForFunction(() => !!window.fixture.resumeWrite);
  assert.ok(await mine.isDisabled());
  await page.evaluate(() => window.fixture.resumeWrite());
  await button(page, "Старая").waitFor();
  await button(page, "Управление выборками").click();
  await page.evaluate(() => {
    window.fixture.delayViews = true;
    window.fixture.finishRead = null;
    window.fixture.views.p.views[0].name = "Новая";
    window.fixture.changeBoard();
  });
  await page.waitForFunction(() => !!window.fixture.finishRead);
  await button(page, "Удалить Старая").click();
  await button(page, "Удалить").click();
  await page.evaluate(() => window.fixture.finishRead());
  await page.getByText(/Выборки изменились|Выборка изменилась/).first().waitFor();
  assert.equal(await page.evaluate(() => window.fixture.views.p.views[0]?.name), "Новая");
  await button(page, "Отмена").click();
  await page.evaluate(() => {
    window.fixture.hold = "query";
    window.fixture.resumeWrite = null;
  });
  await mine.click();
  await page.waitForFunction(() => !!window.fixture.resumeWrite);
  await openTask(page, "Момент");
  const project = page.locator(".task-pane").getByRole("combobox", { name: "Проект", exact: true });
  await project.click();
  await page.getByRole("option", { name: "Планирование" }).click();
  await project.getByText("Планирование").waitFor();
  await page.evaluate(() => window.fixture.resumeWrite());
  await page.waitForFunction(() => window.fixture.views.p.recent[0] === "t2");
  assert.deepEqual(await page.evaluate(() => window.fixture.views.q.recent), []);
  await page.evaluate(() => window.fixture.reconnect());
  await page.waitForFunction(() => !!window.fixture.finishState);
  await mine.waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => window.fixture.unexpected), []);
  await page.close();
}

/** Delay the external refresh so that both panels act on the same initially empty star. */
async function checkConcurrentViews(browser) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  await page.route("**/*", servePanel);
  await page.addInitScript(installOrca, { pin: "p", boardTree: true });
  await page.goto(origin);
  const tree = button(page, "С этим деревом: подтверждённые связи");
  await tree.click();
  await page.waitForFunction(() => window.fixture.views.p.query.quick === "activeTree");
  await page.reload();
  await page.waitForFunction(() => window.fixture.reverseReads > 0);
  await page.getByRole("heading", { name: "Разобрать отзывы" }).waitFor();
  assert.equal(await tree.getAttribute("aria-pressed"), "true");
  await page.evaluate(() => {
    window.fixture.checkedProject = "p";
    window.fixture.treeWarning = "Не проверен другой проект.";
    window.fixture.notifyLinks();
  });
  await page.waitForFunction(() => window.fixture.reverseReads >= 2);
  await page.getByRole("heading", { name: "Разобрать отзывы" }).waitFor();
  assert.equal(await tree.getAttribute("aria-pressed"), "true");
  assert.equal(await page.evaluate(() => window.fixture.views.p.query.quick), "activeTree");
  // Another panel is creating a worktree. The current focus is still known.
  await page.evaluate(() => {
    window.fixture.checkedProject = undefined;
    window.fixture.treeWarning = "Orca создаёт рабочее дерево…";
    window.fixture.notifyLinks();
  });
  await tree.and(page.locator(":disabled")).waitFor();
  assert.equal(await page.evaluate(() => window.fixture.views.p.query.quick), "activeTree");
  await button(page, "Поиск задач").click();
  const search = page.getByRole("searchbox");
  await search.fill("APP-2");
  const mine = button(page, "Мои задачи");
  await mine.click();
  await page.waitForFunction(() => window.fixture.views.p.query.mine);
  assert.equal(await page.evaluate(() => window.fixture.views.p.query.quick), "activeTree");
  await page.evaluate(() => {
    window.fixture.treeWarning = "";
    window.fixture.notifyLinks();
  });
  await tree.and(page.locator(":enabled")).waitFor();
  assert.equal(await tree.getAttribute("aria-pressed"), "true");
  assert.equal(await mine.getAttribute("aria-pressed"), "true");
  assert.equal(await search.inputValue(), "APP-2");
  await mine.click();
  await search.fill("");
  await page.getByRole("heading", { name: "Разобрать отзывы" }).waitFor();
  assert.equal(await tree.getAttribute("aria-pressed"), "true");
  await page.evaluate(() => {
    window.fixture.delayViews = true;
    window.fixture.changeBoard();
  });
  await page.waitForFunction(() => !!window.fixture.finishRead);
  await button(page, "Добавить в избранное").click();
  await page.evaluate(() => window.fixture.finishRead());
  await button(page, "Убрать из избранного").waitFor();
  assert.deepEqual(await page.evaluate(() => window.fixture.views.p.pinned), ["t2"]);
  await button(page, "Привязать дерево").click();
  await page.evaluate(() => window.fixture.focus("ambiguous"));
  await page.waitForFunction(() => window.fixture.views.p.query.quick === "all");
  await button(page, "Отмена").waitFor();
  assert.equal(await tree.isDisabled(), true);
  await page.close();
}

async function checkViewNavigation(browser) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  await page.route("**/*", servePanel);
  await page.addInitScript(installOrca, { workspace: true, partial: true });
  await page.goto(origin);
  const title = page.getByRole("heading", { name: "Проверить сборку", exact: true });
  await title.waitFor();
  await button(page, "Поиск задач").click();
  await page.getByRole("searchbox").fill("APP-1");
  await page.locator('[data-task-row="t1"]').click();
  await page.waitForFunction(() => window.fixture.views.p.recent[0] === "t1");
  await button(page, "Переключить задачу").click();
  await page.getByRole("menuitem", { name: /APP-2/ }).click();
  await page.getByRole("heading", { name: "Разобрать отзывы" }).waitFor();
  assert.equal(await page.locator('[data-task-row="t2"]').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.fixture.views.p.recent), ["t2", "t1"]);
  await page.getByRole("searchbox").fill("Нет совпадений");
  await page.getByText(/По этому фильтру задач не найдено/).waitFor();
  await page.getByRole("searchbox").fill("");
  await button(page, "Мои задачи").click();
  await button(page, "Сохранить выборку").click();
  const field = page.getByRole("textbox", { name: "Название выборки" });
  await field.fill("Первая");
  await button(page, "Сохранить").click();
  await button(page, "Управление выборками").click();
  await button(page, "Переименовать Первая").click();
  await field.fill("Вторая");
  await button(page, "Сохранить").click();
  await button(page, "По умолчанию Вторая").click();
  await button(page, "Снять по умолчанию Вторая").click();
  await button(page, "По умолчанию Вторая").click();
  await button(page, "Удалить Вторая").click();
  await button(page, "Удалить").click();
  await page.getByText("Нет сохранённых выборок").waitFor();
  assert.equal(await page.evaluate(() => window.fixture.views.p.defaultId), "");
  await page.reload();
  await title.waitFor();
  assert.equal(await button(page, "Мои задачи").getAttribute("aria-pressed"), "true");
  const project = page.locator(".task-pane").getByRole("combobox", { name: "Проект", exact: true });
  await project.click();
  await page.getByRole("option", { name: "Планирование" }).click();
  await project.getByText("Планирование").waitFor();
  await page.getByRole("heading", { name: "Проверить план 1" }).waitFor();
  assert.equal(await button(page, "Мои задачи").getAttribute("aria-pressed"), "false");
  assert.deepEqual(await page.evaluate(() => window.fixture.views.q.recent), []);
  assert.equal(await page.getByRole("region", { name: "Фильтры и выборки" }).count(), 1);
  await button(page, "Недавние: последние открытые карточки").click();
  await page.getByText(/По этому фильтру задач не найдено/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.fixture.unexpected), []);
  await page.close();
}

async function checkReadRecovery(browser) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  await page.route("**/*", servePanel);
  await page.addInitScript(installOrca, { failViews: true, pin: "p" });
  await page.goto(origin);
  const error = page.getByText("Сбой чтения выборок.");
  await error.waitFor();
  await page.evaluate(() => {
    const fixture = window.fixture;
    fixture.failViews = false;
    fixture.changeBoard(true);
  });
  const mine = button(page, "Мои задачи");
  await error.waitFor({ state: "hidden" });
  assert.equal(await mine.getAttribute("aria-pressed"), "true");
  await mine.click();
  await page.waitForFunction(() => window.fixture.boardWrites.includes("query"));
  await page.evaluate(() => {
    window.fixture.failViews = true;
    window.fixture.changeBoard();
  });
  await error.waitFor();
  await page.evaluate(() => {
    window.fixture.failViews = false;
    window.fixture.changeBoard(true);
  });
  await error.waitFor({ state: "hidden" });
  assert.equal(await mine.getAttribute("aria-pressed"), "false");
  await button(page, "Поиск задач").click();
  const search = page.getByRole("searchbox");
  await search.fill("APP-1");
  await page.evaluate(() => {
    window.fixture.failViews = true;
    window.fixture.changeBoard(true);
  });
  await error.waitFor();
  await page.evaluate(() => { window.fixture.failViews = false; });
  await button(page, "Повторить").click();
  await error.waitFor({ state: "hidden" });
  assert.equal(await mine.getAttribute("aria-pressed"), "false");
  assert.equal(await search.inputValue(), "APP-1");
  await button(page, "Настройки").click();
  await page.getByRole("tab", { name: "Привязки проектов" }).click();
  await page.getByRole("combobox", { name: "Общий режим" }).waitFor();
  await page.evaluate(() => {
    window.fixture.failPreferences = true;
    window.fixture.lateEvent();
  });
  const message = page.getByText("Сбой чтения настроек.").first();
  await message.waitFor();
  await page.evaluate(() => {
    window.fixture.failPreferences = false;
    window.fixture.lateEvent();
  });
  await message.waitFor({ state: "hidden" });
  // The visit receipt can bring back the first valid board before any change event.
  await page.evaluate(() => {
    const saved = JSON.parse(sessionStorage.getItem("views"));
    saved.p.query.mine = true;
    saved.p.defaultId = "default";
    saved.p.views = [{ id: "default", name: "Сохранённые условия", query: saved.p.query }];
    sessionStorage.setItem("views", JSON.stringify(saved));
  });
  for (const recovery of ["visit", "retry"]) {
    await page.reload();
    await error.waitFor();
    await page.evaluate(() => { window.fixture.failViews = false; });
    await button(page, "Поиск задач").click();
    await search.fill("APP-1");
    if (recovery === "visit") {
      await openTask(page, "Проверить сборку");
      await page.waitForFunction(() => window.fixture.views.p.recent[0] === "t1");
    } else await button(page, "Повторить").click();
    await error.waitFor({ state: "hidden" });
    assert.equal(await mine.getAttribute("aria-pressed"), "true");
    assert.equal(await search.inputValue(), "APP-1");
    const view = button(page, "Сохранённые условия");
    assert.equal(await view.getAttribute("aria-pressed"), "false");
    await view.click();
    assert.equal(await view.getAttribute("aria-pressed"), "true");
    assert.equal(await mine.getAttribute("aria-pressed"), "true");
  }
  await page.close();
}

async function checkAcceptedWhileInSettings(browser) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  await page.route("**/*", servePanel);
  await page.addInitScript(installOrca, { workspace: true, pin: "p" });
  await page.goto(origin);
  await button(page, "Настройки").waitFor();
  await page.evaluate(() => {
    window.fixture.delayAcceptance = true;
    window.fixture.showNavigation("card");
  });
  await page.waitForFunction(() => !!window.fixture.accept);
  await button(page, "Настройки").click();
  await button(page, "К задачам").waitFor();
  await page.evaluate(() => window.fixture.accept());
  const overlay = page.getByRole("region", { name: "Задачи активного дерева" });
  assert.equal(await overlay.count(), 0);
  await button(page, "К задачам").click();
  await overlay.getByRole("heading", { name: "Согласовать план" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.fixture.navigations), ["1"]);
  await page.close();
}

async function checkBoardViews(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", servePanel);
  const rows = Array.from({ length: 500 }, (_, i) => ({ title: "Тест №" + (i + 1) }));
  rows[499] = { title: "Архив", status: "archived", bucket: "backlog" };
  await page.addInitScript(installOrca, { rows, pin: "p", boardTree: true, workspace: true,
    theme: width === 320 ? "light" : "dark" });
  await page.goto(origin);
  const count = n => page.waitForFunction(n => document.querySelectorAll("[data-task-row]").length === n, n);
  const row = id => page.locator('[data-task-row="' + id + '"]');
  const tree = button(page, "С этим деревом: подтверждённые связи");
  const favorites = button(page, "Избранное: закреплённые вручную");
  const recent = button(page, "Недавние: последние открытые карточки");
  const reset = button(page, "Сбросить быстрые фильтры");
  await count(499);
  assert.deepEqual(await page.evaluate(() => window.fixture.views.p.recent), []);
  await button(page, "Все").click();
  await count(500);
  await row("t500").waitFor();
  await tree.click();
  await count(1);
  await row("t2").waitFor();
  assert.equal(await page.evaluate(() => window.fixture.reverseReads), 1);
  await row("t2").click();
  await button(page, "Добавить в избранное").click();
  await button(page, "Убрать из избранного").waitFor();
  await button(page, "К списку задач").click();
  await favorites.click();
  await count(1);
  assert.deepEqual(await page.evaluate(() => window.fixture.views.p.recent), ["t2"]);
  await button(page, "Поиск задач").click();
  await page.getByRole("searchbox").fill("APP-2");
  await button(page, "Сохранить выборку").click();
  await page.getByRole("textbox", { name: "Название выборки" }).fill("Проверить");
  await button(page, "Сохранить").click();
  const view = button(page, "Проверить");
  await view.waitFor();
  assert.equal(await page.evaluate(() => window.fixture.reverseReads), 1);
  await capture(page, "board_view");
  await button(page, "Управление выборками").click();
  await button(page, "По умолчанию Проверить").click();
  await page.waitForFunction(() => window.fixture.views.p.defaultId !== "");
  await page.reload();
  await view.waitFor();
  await count(1);
  assert.equal(await favorites.getAttribute("aria-pressed"), "true");
  assert.equal(await page.getByRole("searchbox").count(), 0);
  await view.click();
  await count(500);
  await view.click();
  await count(1);
  await reset.click();
  await count(111);
  await tree.click();
  await count(1);
  await page.evaluate(() => window.fixture.focus("confirmed"));
  await count(111);
  assert.equal(await tree.isDisabled(), true);
  await recent.click();
  await count(1);
  await page.evaluate(() => window.fixture.changeBoard());
  await favorites.click();
  await row("t2").waitFor();
  await button(page, "Фильтры").click();
  await capture(page, "board_filters");
  assert.ok(await page.locator(".task-pane").evaluate(el => el.scrollWidth <= el.clientWidth));
  await button(page, "Сбросить всё").click();
  await count(500);
  await page.evaluate(() => { window.fixture.deny = "t3"; });
  await row("t3").click();
  await page.getByText("Карточка недоступна.").waitFor();
  assert.deepEqual(await page.evaluate(() => window.fixture.views.p.recent), ["t2"]);
  await button(page, "К списку задач").click();
  await row("t2").click();
  await button(page, "Убрать из избранного").waitFor();
  await page.evaluate(() => window.fixture.staleBoard());
  await button(page, "Убрать из избранного").click();
  if (width === 320) await button(page, "К списку задач").click();
  await page.getByText(/Выборки изменились/).waitFor();
  assert.equal(await page.evaluate(() => window.fixture.boardWrites.filter(kind => kind === "favorite").length), 1);
  assert.deepEqual(await page.evaluate(() => [window.fixture.trees, window.fixture.sent, window.fixture.unexpected]), [[], [], []]);
  assert.deepEqual(errors, []);
  await page.close();
}

async function checkActiveNavigation(browser, width, theme) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", servePanel);
  await page.addInitScript(installOrca, { workspace: true, pin: "p", theme });
  await page.goto(origin);
  assert.equal(await page.getByTitle("Версия плагина Kaneo для Orca").innerText(), "v" + version);
  const show = mode => page.evaluate(mode => window.fixture.showNavigation(mode), mode);
  const back = button(page, "Вернуться к доске");
  const overlay = page.getByRole("region", { name: "Задачи активного дерева" });
  await button(page, "Мои задачи").click();
  await openTask(page, "Проверить сборку");
  await button(page, "Отправить в чат").click();
  await page.getByRole("combobox", { name: "Чат Orca" }).click();
  await page.getByRole("option", { name: "Ведение проекта" }).click();
  const prompt = page.getByRole("textbox", { name: "Что сделать по задаче?" });
  await prompt.fill("Черновик");
  const pane = page.getByRole("region", { name: "Карточка задачи" });
  const scroll = await pane.evaluate(node => (node.scrollTop = Math.min(87, node.scrollHeight - node.clientHeight)));
  await page.evaluate(() => { window.fixture.hideOnAccept = true; });
  await show("card");
  await page.waitForFunction(() => document.visibilityState === "hidden");
  await page.evaluate(() => {
    delete document.visibilityState;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await overlay.getByRole("heading", { name: "Согласовать план" }).waitFor();
  await button(overlay, "Скопировать ссылку").click();
  assert.equal(await page.evaluate(() => window.fixture.copied), "https://demo.invalid/plan/task/t2");
  await button(overlay, "Добавить в избранное").click();
  await button(overlay, "Убрать из избранного").waitFor();
  assert.deepEqual(await page.evaluate(() => window.fixture.views.q.pinned), ["t2"]);
  await back.click();
  await prompt.and(page.locator(":focus")).waitFor();
  assert.equal(await prompt.inputValue(), "Черновик");
  assert.equal(await pane.evaluate(node => node.scrollTop), scroll);
  await page.evaluate(() => { window.fixture.repoAvailable = true; });
  await page.getByText(/Сервис \/ Ведение проекта/).waitFor();
  await button(page, "Отмена").click();
  await button(page, "Создать рабочее дерево").click();
  await button(page, "Дополнительно").click();
  const branch = page.getByRole("textbox", { name: "Новая ветка" });
  await branch.fill("feature/untouched");
  const host = page.getByRole("combobox", { name: "Запустить на" });
  await host.getByText("Локальный компьютер").waitFor();
  await show("list");
  await button(overlay, "Открыть PLAN-2").waitFor();
  assert.ok(await overlay.evaluate(node => node.scrollWidth <= node.clientWidth));
  await capture(page, "tree_navigation");
  await button(overlay, "Сделать основной APP-1").click();
  await button(overlay, "Сделать основной PLAN-2").waitFor();
  await button(overlay, "Открыть PLAN-2").click();
  await overlay.getByRole("heading", { name: "Согласовать план" }).waitFor();
  await back.click();
  assert.equal(await branch.inputValue(), "feature/untouched");
  await host.getByText("Локальный компьютер").waitFor();
  await button(page, "Отмена").click();
  await button(page, "К списку задач").click();
  await page.evaluate(() => window.fixture.changeLinks([{
    id: "edge-1", environment: "local", tree: { id: "tree", environment: "local", hostId: "local", projectId: "repo" },
    branch: "feat/PLAN-2", primary: false, unresolved: false, status: "available", replacements: [],
  }]));
  await show("list");
  await button(overlay, "Открыть APP-1").click();
  const star = overlay.getByRole("button", { name: /^Назначить основной/ });
  await star.click();
  await star.waitFor({ state: "hidden" });
  await button(overlay, "К списку задач").click();
  await button(overlay, "Сделать основной PLAN-2").waitFor();
  await button(overlay, "Открыть PLAN-2").click();
  await overlay.getByRole("heading", { name: "Согласовать план" }).waitFor();
  await back.click();
  await show("migrate");
  const search = overlay.getByRole("searchbox", { name: "Поиск по ключу или названию" });
  await search.waitFor();
  assert.ok(await overlay.evaluate(node => node.scrollWidth <= node.clientWidth));
  await capture(page, "tree_search");
  await search.fill("PLAN-2");
  await search.press("ArrowDown");
  await button(overlay, "Выбрать PLAN-2").and(page.locator(":focus")).press("Enter");
  await button(overlay, "Подтвердить привязку").press("Escape");
  await button(overlay, "Выбрать PLAN-2").and(page.locator(":focus")).waitFor();
  assert.equal(await page.evaluate(() => window.fixture.actions.length), 1);
  await button(overlay, "Выбрать PLAN-2").click();
  await button(overlay, "Подтвердить привязку").click();
  await overlay.getByRole("heading", { name: "Согласовать план" }).waitFor();
  await back.click();
  assert.deepEqual(await page.evaluate(() => {
    const { projectId, taskId } = window.fixture.actions.at(-1);
    return [projectId, taskId];
  }), ["q", "t2"]);
  assert.equal(await button(page, "Мои задачи").getAttribute("aria-pressed"), "true");
  await page.evaluate(() => window.fixture.showNavigation("card", false));
  await page.waitForFunction(() => window.fixture.navigations.length === 5);
  assert.equal(await overlay.count(), 0);
  assert.deepEqual(await page.evaluate(() => [window.fixture.sent, window.fixture.trees]), [[], []]);

  // One explicit simulated send has an unknown outcome. Navigation must not clear it or retry.
  await openTask(page, "Проверить сборку");
  await button(page, "Отправить в чат").click();
  await page.getByRole("combobox", { name: "Чат Orca" }).click();
  await page.getByRole("option", { name: "Ведение проекта" }).click();
  await prompt.fill("Проверить приём");
  await page.evaluate(() => { window.fixture.unknown = true; });
  const send = button(page, "Отправить");
  await send.click();
  const warning = page.getByText("Проверьте чат в Orca.");
  await warning.waitFor();
  await show("card");
  await overlay.getByRole("heading", { name: "Согласовать план" }).waitFor();
  await back.click();
  await warning.waitFor();
  assert.ok(await send.isDisabled());
  assert.equal(await prompt.inputValue(), "Проверить приём");
  assert.equal(await page.evaluate(() => window.fixture.sent.length), 1);

  // The same task must not expose a second editor capable of clearing the suspended warning.
  await show("list");
  await button(overlay, "Открыть APP-1").click();
  await overlay.getByRole("heading", { name: "Проверить сборку" }).waitFor();
  assert.equal(await button(overlay, "Отправить в чат").count(), 0);
  await button(overlay, "Вернуться к открытой форме").click();
  await warning.waitFor();
  assert.ok(await send.isDisabled());
  assert.equal(await prompt.inputValue(), "Проверить приём");
  await page.getByText(/Сервис \/ Ведение проекта/).waitFor();

  await show("setup");
  await button(page, "Настроить привязку проекта").click();
  await button(page, "Добавить привязку").waitFor();
  assert.deepEqual(await page.evaluate(() => [
    window.fixture.preferences.pin, window.fixture.manual, window.fixture.sent.length, window.fixture.trees,
    window.fixture.actions.map(row => row.kind), window.fixture.unexpected,
  ]), ["p", [], 1, [], ["primary", "link"], []]);
  assert.deepEqual(errors, []);
  await page.close();
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await checkConcurrentViews(browser);
  await checkReadRecovery(browser);
  await checkAcceptedWhileInSettings(browser);
  for (const width of [320, 390, 1100, 1180]) {
    for (const theme of ["light", "dark"]) await checkActiveNavigation(browser, width, theme);
  }
  for (const changeMine of [false, true]) await checkDeferredTreeReset(browser, changeMine);
  await checkViewDelays(browser);
  await checkViewNavigation(browser);
  for (const width of [320, 1180]) await checkBoardViews(browser, width);
  await checkLinkNavigation(browser);
  for (const width of [320, 1180]) await checkTreeLinks(browser, width);
  await checkUnconfirmedNavigation(browser);
  await checkBranchTemplates(browser);
  for (const pin of ["q", "unavailable"]) await checkWorkflowSettings(browser, pin);
  for (const width of [320, 1180]) await checkWorkspace(browser, width);
  await checkLabelLayout(browser);
  for (const width of [320, 390, 1100, 1180]) {
    const page = await browser.newPage({ viewport: { width, height: 860 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(7500);
    await page.route("**/*", servePanel);
    await page.addInitScript(installOrca);
    await page.goto(origin);
    await checkTaskToolbar(page);
    await checkChat(page);
    await checkWorktree(page);
    if (width === 1100) await checkProjectSelection(page, false);
    assert.deepEqual(await page.evaluate(() => window.fixture.unexpected), []);
    assert.deepEqual(errors, []);
    await page.close();
    console.log("Панель Kaneo, ширина " + width + " px — проверки прошли");
  }
  const partial = await browser.newPage({ viewport: { width: 1100, height: 860 } });
  partial.setDefaultTimeout(7500);
  await partial.route("**/*", servePanel);
  await partial.addInitScript(installOrca, { partial: true });
  await partial.goto(origin);
  await checkProjectSelection(partial, true);
  assert.deepEqual(await partial.evaluate(() => window.fixture.unexpected), []);
  await partial.close();
} finally {
  await browser.close();
}
