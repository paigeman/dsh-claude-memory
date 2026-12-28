import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readFileSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  DEV_PACKAGE,
  STABLE_PACKAGE,
  assertIdle,
  disposeTestSession,
  ensureDevelopmentOff,
  outsideReload,
  switchReader,
  verifyCase,
  withDevelopmentReader,
  withTestProjects,
} from "../scripts/desktop-control.mjs";
import { controlPatch, runDesktopAcceptance } from "../scripts/desktop.mjs";
import { cleanup, git, makeGitTemp, makeTemp, writeFile } from "./helpers.js";

function context() {
  const rows = [
    { entryId: "stable", moduleName: STABLE_PACKAGE, enabled: true },
    { entryId: "dev", moduleName: DEV_PACKAGE, enabled: false },
  ];
  const bundles = [
    { name: STABLE_PACKAGE, enabled: true, installed: true },
    { name: DEV_PACKAGE, enabled: false, installed: true },
  ];
  const entry = {
    id: "dev",
    options: { name: DEV_PACKAGE, config: { maxBatchChars: 48000, memoryDir: "/original" } },
  };
  const persistedConfig = structuredClone(entry.options.config);
  const changes = [];
  return {
    rows,
    bundles,
    entry,
    changes,
    agents: { list: () => [] },
    loader: {
      entries: () => [entry],
    },
    pluginManager: {
      async listBundles() {
        return structuredClone(bundles);
      },
      async listPlugins() {
        return rows
          .filter((row) =>
            bundles.some(
              (bundle) => bundle.name === row.moduleName && bundle.enabled && !bundle.error,
            ),
          )
          .map((row) => ({ ...row, fiberPhase: row.enabled ? "active" : "disabled" }));
      },
      async setBundleEnabled(name, enabled) {
        bundles.find((bundle) => bundle.name === name).enabled = enabled;
        changes.push([`bundle:${name}`, enabled]);
        if (enabled) assert.equal(bundles.filter((bundle) => bundle.enabled).length, 1);
        return { application: "applied" };
      },
      async setPluginEnabled(id, enabled) {
        rows.find((row) => row.entryId === id).enabled = enabled;
        changes.push([id, enabled]);
        entry.options.config = structuredClone(persistedConfig);
        assert.ok((await this.listPlugins()).filter((row) => row.enabled).length <= 1);
        return { application: "applied" };
      },
    },
  };
}

test("Desktop reader switching disables the old reader before enabling the other", async () => {
  const ctx = context();
  await switchReader(ctx, "dev");
  assert.deepEqual(ctx.changes, [
    ["stable", false],
    [`bundle:${STABLE_PACKAGE}`, false],
    [`bundle:${DEV_PACKAGE}`, true],
    ["dev", true],
  ]);
  await switchReader(ctx, "stable");
  assert.deepEqual(ctx.changes.slice(-4), [
    ["dev", false],
    [`bundle:${DEV_PACKAGE}`, false],
    [`bundle:${STABLE_PACKAGE}`, true],
    ["stable", true],
  ]);
  await assert.rejects(switchReader(ctx, "unknown"));
  assert.throws(
    () => assertIdle({ agents: { list: () => [{ id: "other", status: "running" }] } }),
    /running conversations/,
  );
});

test("Desktop acceptance restores reader state after failure without changing its configuration", async () => {
  const ctx = context();
  const config = structuredClone(ctx.entry.options.config);
  await assert.rejects(
    withDevelopmentReader(ctx, async () => {
      assert.equal(ctx.rows[1].enabled, true);
      assert.deepEqual(ctx.entry.options.config, config);
      await switchReader(ctx, "off");
      await switchReader(ctx, "dev");
      assert.deepEqual(ctx.entry.options.config, config);
      throw new Error("model failed");
    }),
    /model failed/,
  );
  assert.deepEqual(ctx.entry.options.config, config);
  assert.equal(ctx.rows[0].enabled, true);
  assert.equal(ctx.rows[1].enabled, false);
  assert.deepEqual(
    ctx.bundles.map((bundle) => bundle.enabled),
    [true, false],
  );
});

test("Desktop acceptance leaves development off and clears an incompatible stable selection", async () => {
  const ctx = context();
  ctx.bundles[0].error = { code: "incompatible-version" };
  ctx.bundles[1].enabled = true;
  ctx.rows[1].enabled = true;
  let final;
  await withDevelopmentReader(
    ctx,
    async () => {
      assert.deepEqual(
        ctx.bundles.map((bundle) => bundle.enabled),
        [false, true],
      );
    },
    (state) => (final = state),
  );
  assert.deepEqual(
    final.bundles.map((bundle) => bundle.enabled),
    [false, false],
  );
  assert.deepEqual(final.readers, []);
  assert.equal(ctx.rows[1].enabled, false);
});

test("Desktop final verification leaves the restored stable reader untouched", async () => {
  const ctx = context();
  const requests = [];
  await runDesktopAcceptance(
    async () => {},
    async (op) => {
      requests.push(op);
      if (op === "e2e") return withDevelopmentReader(ctx, async () => {});
      const changes = ctx.changes.length;
      const state = await ensureDevelopmentOff(ctx);
      assert.equal(ctx.changes.length, changes);
      assert.deepEqual(
        state.readers.map((row) => row.moduleName),
        [STABLE_PACKAGE],
      );
      assert.equal(state.readers[0].fiberPhase, "active");
    },
  );
  assert.deepEqual(requests, ["e2e", "dev-off"]);
});

for (const stage of ["setup", "e2e"]) {
  test(`Desktop closes a previously active development reader after ${stage} fails`, async () => {
    const ctx = context();
    await switchReader(ctx, "dev");
    const failure = new Error(`${stage} failed`);
    const requests = [];
    await assert.rejects(
      runDesktopAcceptance(
        async () => {
          if (stage === "setup") throw failure;
        },
        async (op) => {
          requests.push(op);
          if (op === "e2e") throw failure;
          return ensureDevelopmentOff(ctx);
        },
      ),
      (error) => error === failure,
    );
    assert.deepEqual(requests, stage === "setup" ? ["dev-off"] : ["e2e", "dev-off"]);
    assert.deepEqual(ctx.changes.slice(-2), [
      ["dev", false],
      [`bundle:${DEV_PACKAGE}`, false],
    ]);
    assert.ok(ctx.bundles.every((bundle) => !bundle.enabled));
    assert.deepEqual(await ctx.pluginManager.listPlugins(), []);
  });
}

test("Desktop cleanup detects a running component even with its development bundle off", async () => {
  const ctx = context();
  ctx.pluginManager.listPlugins = async () => [
    { ...ctx.rows[1], enabled: false, fiberPhase: "active" },
  ];
  await assert.rejects(ensureDevelopmentOff(ctx), /component did not stop/);
  assert.deepEqual(ctx.changes, []);
});

test("Desktop reports both errors if a busy conversation prevents development shutdown", async () => {
  const ctx = context();
  await switchReader(ctx, "dev");
  const failure = new Error("setup failed");
  ctx.agents.list = () => [{ id: "other", status: "running" }];
  await assert.rejects(
    runDesktopAcceptance(
      async () => {
        throw failure;
      },
      () => ensureDevelopmentOff(ctx),
    ),
    (error) =>
      error instanceof AggregateError &&
      error.errors[0] === failure &&
      /running conversations/.test(error.errors[1].message),
  );
  assert.equal(ctx.bundles[1].enabled, true);
  assert.equal(ctx.rows[1].enabled, true);
});

test("a failed Desktop activation restores the previous reader", async () => {
  const ctx = context();
  const change = ctx.pluginManager.setPluginEnabled.bind(ctx.pluginManager);
  ctx.pluginManager.setPluginEnabled = async (id, enabled) => {
    if (id === "dev" && enabled) return { application: "failed" };
    return change(id, enabled);
  };
  await assert.rejects(switchReader(ctx, "dev"), /did not apply/);
  assert.equal(ctx.rows[0].enabled, true);
  assert.equal(ctx.rows[1].enabled, false);
  assert.deepEqual(
    ctx.bundles.map((bundle) => bundle.enabled),
    [true, false],
  );
});

test("Desktop session cleanup drains the owned Agent and deletes only its verified log", async (t) => {
  const project = makeTemp();
  t.after(() => cleanup(project));
  const sessionId = "owned";
  const path = writeFile(join(project, "owned.jsonl"), "test session");
  const otherPath = writeFile(join(project, "other.jsonl"), "a different session");
  const notices = [];
  let active = true;
  const persistence = {
    async stat(id) {
      assert.equal(active, false);
      assert.equal(id, sessionId);
      if (existsSync(path))
        return { header: { id, cwd: project }, location: { kind: "jsonl", path } };
    },
  };
  const agent = { id: sessionId, ctx: { get: () => persistence } };
  const ctx = {
    agents: { get: () => (active ? agent : undefined) },
    emit: (...args) => notices.push(args),
    sessionController: {
      async list() {
        return { items: [{ sessionId: "other" }] };
      },
    },
  };
  const handle = {
    agent,
    dispose: async () => {
      active = false;
    },
  };
  await assert.rejects(
    disposeTestSession(ctx, { sessionId, project: join(project, "different"), handle }),
    /belongs to another project/,
  );
  assert.equal(existsSync(path), true);
  assert.deepEqual(notices, []);
  active = true;
  assert.deepEqual(await disposeTestSession(ctx, { sessionId, project, handle }), {
    sessionId,
    deleted: true,
  });
  assert.equal(existsSync(path), false);
  assert.equal(existsSync(otherPath), true);
  assert.deepEqual(notices, [["api-session/removed", sessionId]]);
});

test("DSH 0.4 locks only the owned session and releases the lock on success or failure", async () => {
  const sessionId = "owned";
  const project = "/project-a";
  const operations = [];
  let stored = { header: { id: sessionId, cwd: project } };
  const persistence = {
    capabilities: () => ({ delete: true }),
    async reserveDeletion(id) {
      assert.equal(id, sessionId);
      operations.push("reserve");
      return {
        async delete() {
          operations.push("delete");
          stored = undefined;
        },
        async release() {
          operations.push("release");
        },
      };
    },
    async stat(id) {
      assert.equal(id, sessionId);
      operations.push("stat");
      return stored;
    },
  };
  const handle = {
    agent: { id: sessionId, ctx: { get: () => persistence } },
    dispose: async () => operations.push("dispose"),
  };
  const ctx = {
    agents: { get: () => undefined },
    emit: (event, id) => {
      assert.equal(id, sessionId);
      operations.push(event);
    },
    sessionController: { list: async () => ({ items: [] }) },
  };
  await assert.rejects(
    disposeTestSession(ctx, { sessionId, project: "/project-b", handle }),
    /belongs to another project/,
  );
  assert.deepEqual(operations.splice(0), ["dispose", "reserve", "stat", "release"]);
  await disposeTestSession(ctx, { sessionId, project, handle });
  assert.deepEqual(operations, [
    "dispose",
    "reserve",
    "stat",
    "delete",
    "stat",
    "release",
    "api-session/removed",
  ]);
});

test("Desktop removes both test repositories and keeps the report and synthetic memory", async (t) => {
  const directory = makeGitTemp(t);
  const report = writeFile(join(directory, "report.json"), "keep");
  const result = await withTestProjects(directory, (first, second) => {
    for (const { project } of [first, second]) {
      assert.ok(existsSync(join(project, ".git", "HEAD")));
    }
    return { cases: ["passed"] };
  });
  assert.deepEqual(result.cases, ["passed"]);
  assert.equal(result.repositoryCleanup.length, 2);
  for (const label of ["project-a", "project-b"]) {
    const project = join(directory, label);
    assert.ok(result.repositoryCleanup.some((item) => item.project === project && item.deleted));
    assert.equal(existsSync(project), false);
    assert.ok(existsSync(join(directory, "memories", label, "MEMORY.md")));
  }
  assert.equal(readFileSync(report, "utf8"), "keep");
});

test("Desktop cleans up after a failed run and preserves the original error", async (t) => {
  const directory = makeGitTemp(t);
  const failure = new Error("model unavailable");
  let report;
  await assert.rejects(
    withTestProjects(
      directory,
      async () => {
        throw failure;
      },
      { progress: (update) => (report = update) },
    ),
    (error) => error === failure,
  );
  assert.equal(report.repositoryCleanup.length, 2);
  for (const item of report.repositoryCleanup) {
    assert.ok(item.deleted);
    assert.equal(existsSync(item.project), false);
  }
});

test("a setup collision leaves the existing project alone and removes only the new one", async (t) => {
  const directory = makeGitTemp(t);
  const existing = writeFile(join(directory, "project-b", "notes"), "keep");
  await assert.rejects(withTestProjects(directory, assert.fail), { code: "EEXIST" });
  assert.equal(existsSync(join(directory, "project-a")), false);
  assert.equal(readFileSync(existing, "utf8"), "keep");
});

test("Desktop preserves changed repositories, reports why and still cleans their siblings", async (t) => {
  for (const [name, change] of [
    ["unexpected file", (project) => writeFile(join(project, "notes"), "keep")],
    [
      "edited settings",
      (project) => writeFile(join(project, ".claude", "settings.local.json"), "{}"),
    ],
    ["new commit", (project) => git(project, "commit", "-q", "--allow-empty", "-m", "keep")],
    ["new remote", (project) => git(project, "remote", "add", "origin", "../other")],
  ]) {
    await t.test(name, async (t) => {
      const directory = makeGitTemp(t);
      const project = join(directory, "project-a");
      let report;
      await assert.rejects(
        withTestProjects(
          directory,
          (first) => {
            change(first.project);
          },
          { progress: (update) => (report = update) },
        ),
        /repository cleanup failed/,
      );
      const [kept, removed] = report.repositoryCleanup;
      assert.equal(kept.project, project);
      assert.equal(kept.deleted, false);
      assert.match(kept.error, /Repository changed|Unexpected repository entry/);
      assert.ok(existsSync(join(project, ".git", "HEAD")));
      assert.ok(existsSync(join(project, ".claude", "settings.local.json")));
      assert.equal(removed.deleted, true);
      assert.equal(existsSync(removed.project), false);
    });
  }
});

test("a test Agent that failed to stop keeps its working directory", async (t) => {
  const directory = makeGitTemp(t);
  const project = join(directory, "project-a");
  const agents = { list: () => [{ session: { header: { cwd: project } } }] };
  await assert.rejects(
    withTestProjects(directory, () => {}, { agents }),
    /repository cleanup failed/,
  );
  assert.ok(existsSync(join(project, ".git", "HEAD")));
  assert.equal(existsSync(join(directory, "project-b")), false);
});

test("a replaced project cannot redirect cleanup or hide an acceptance failure", async (t) => {
  const directory = makeGitTemp(t);
  const moved = join(directory, "moved");
  const failure = new Error("test failed");
  await assert.rejects(
    withTestProjects(directory, ({ project }) => {
      renameSync(project, moved);
      symlinkSync(moved, project, "junction");
      throw failure;
    }),
    (error) => {
      assert.ok(error instanceof AggregateError);
      assert.equal(error.errors[0], failure);
      assert.match(error.errors[1].message, /Repository path changed/);
      return true;
    },
  );
  assert.ok(existsSync(join(moved, ".git", "HEAD")));
  assert.equal(existsSync(join(directory, "project-b")), false);
});

test("Desktop rejects project creation outside the repository temporary directory", async () => {
  await assert.rejects(withTestProjects(process.cwd(), assert.fail), /outside TEMP_ROOT/);
});

test("Desktop acceptance requires both a hidden model answer and observed transient context", () => {
  const spec = {
    name: "recall",
    prompt: "Recall the historical phrase",
    probes: ["HIDDEN_PROBE"],
    action: "recall",
  };
  const evidence = {
    sessionId: "test",
    answer: "HIDDEN_PROBE",
    probes: new Set(["HIDDEN_PROBE"]),
    forms: new Set(["recall"]),
    calls: [{ name: "claude_code_memory", action: "recall" }],
    persistedMemory: false,
    receiptLeak: false,
  };
  assert.equal(verifyCase(spec, evidence).passed, true);
  assert.throws(
    () => verifyCase(spec, { ...evidence, answer: "I successfully recalled memory" }),
    /real model/,
  );
  assert.throws(() => verifyCase(spec, { ...evidence, probes: new Set() }), /injected context/);
  assert.throws(() => verifyCase(spec, { ...evidence, receiptLeak: true }), /durable tool result/);
  assert.throws(
    () =>
      verifyCase(
        { ...spec, forbidden: ["OTHER_PROJECT"] },
        { ...evidence, probes: new Set(["HIDDEN_PROBE", "OTHER_PROJECT"]) },
      ),
    /unrelated memory/,
  );
  assert.throws(() => verifyCase({ ...spec, prompt: "HIDDEN_PROBE" }, evidence), /user prompt/);
});

test("Desktop setup only appends or replaces its own profile patch block", () => {
  const original = "# user settings\n- id: existing\n  config:\n    note: keep-me\n";
  const first = controlPatch(
    original,
    "/repo/scripts/desktop-control.mjs",
    "/repo/.agent-tmp/control",
  );
  assert.ok(first.startsWith(original));
  assert.equal(
    controlPatch(first, "/repo/scripts/desktop-control.mjs", "/repo/.agent-tmp/control"),
    first,
  );
  assert.ok(
    controlPatch(first, "/other/control.mjs", "/repo/.agent-tmp/control").startsWith(original),
  );
  assert.throws(
    () =>
      controlPatch(first.replace("# END dsh-claude-memory desktop control", ""), "/new", "/tmp"),
    /Incomplete/,
  );
});

test("Desktop background control leaves the activation transaction before registering callbacks", () => {
  const executing = new AsyncLocalStorage();
  const ctx = { get: () => ({ executing }) };
  executing.run(true, () => {
    outsideReload(ctx, () => assert.equal(executing.getStore(), undefined));
    assert.equal(executing.getStore(), true);
  });
  assert.throws(() => outsideReload({ get: () => ({}) }, () => {}), /Unsupported/);
});
