import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { archive, settings } from "../archive.mjs";
const digest = (file) =>
  fs.existsSync(file)
    ? createHash("sha256").update(fs.readFileSync(file)).digest("hex")
    : null;
const log = (app, id) =>
  JSON.parse(
    fs.readFileSync(path.join(app.dir, "data/archive/plans", id + ".json")),
  ).files.map(({ rel, progress, status }) => ({ rel, progress, status }));
const moduleURL = new URL("../archive.mjs", import.meta.url).href;
const note = "---\nvl_id: shared\n---\n原文";
const row = {
  title: "共享",
  target: "shared",
  intent: "新概念",
  action: "补充",
  content: "追加",
};
function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "vl-v03-")),
    base = path.join(temp, "vault");
  fs.mkdirSync(base);
  t.after(() =>
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 }),
  );
  async function app(name, suggestion) {
    const root = path.join(temp, name),
      dir = path.join(root, "topic");
    settings(root, { root: base, confirm: true });
    fs.mkdirSync(path.join(dir, "data/qa"), { recursive: true });
    fs.writeFileSync(path.join(dir, "topic.json"), "{}");
    fs.writeFileSync(path.join(dir, "data/qa/q.json"), '{"q":"概念"}');
    const call = (op, b = {}, fn) => archive(root, dir, op, b, fn);
    await call("enroll", { enabled: true });
    const analyze = (r) =>
      call("analyze", { id: "q" }, () => JSON.stringify([r]));
    const items = async () => (await call("items")).items[0].proposals;
    await analyze(suggestion);
    const preview = (p) =>
      call("preview", { refs: [{ id: p.id, version: p.version }] });
    return { root, dir, call, items, analyze, preview };
  }
  return {
    temp,
    base,
    app,
    md: path.join(base, "vibe-learning/notes/共享.md"),
    canvas: path.join(base, "vibe-learning/canvases/topic.canvas"),
  };
}
test("A06 已记成功后撤回、手改或删除，重试两次保留原状", async (t) => {
  for (const mode of ["撤回", "手改", "删除"]) {
    const f = fixture(t),
      a = await f.app("a", {
        ...row,
        action: mode === "删除" ? "新建" : "补充",
        node: true,
      });
    if (mode !== "删除") fs.writeFileSync(f.md, note);
    const plan = await a.preview((await a.items())[0]);
    const link = fs.linkSync;
    try {
      fs.linkSync = (tmp, to) => {
        if (to === f.canvas)
          throw Object.assign(Error("模拟画布失败"), { code: "EPERM" });
        link(tmp, to);
      };
      await assert.rejects(a.call("commit", { id: plan.id }));
    } finally {
      fs.linkSync = link;
    }
    if (mode === "删除") fs.unlinkSync(f.md);
    else fs.writeFileSync(f.md, mode === "撤回" ? note : "外部改文");
    const before = digest(f.md),
      receipt = log(a, plan.id);
    for (let i = 0; i < 2; i++) {
      const result = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import {archive} from ${JSON.stringify(moduleURL)};try{await archive(...JSON.parse(process.argv[1]));}catch(e){console.log(e.message);process.exit(3)}`,
          JSON.stringify([a.root, a.dir, "commit", { id: plan.id }]),
        ],
        { encoding: "utf8" },
      );
      assert.equal(result.status, 3, result.stderr);
      assert.match(result.stdout, /写入后发生修改/);
      assert.equal(fs.existsSync(f.canvas), false);
      assert.equal(
        fs.existsSync(f.md) ? fs.readFileSync(f.md, "utf8") : null,
        mode === "删除" ? null : mode === "撤回" ? note : "外部改文",
      );
    }
    t.diagnostic(
      JSON.stringify({
        mode,
        before,
        after: digest(f.md),
        receipt,
        retry: log(a, plan.id),
      }),
    );
  }
});
test("A05 独立进程共用物理库，旧计划不可覆盖先提交的追加", async (t) => {
  const f = fixture(t),
    a = await f.app("a", { ...row, content: "追加A" }),
    b = await f.app("b", { ...row, content: "追加B" });
  fs.writeFileSync(f.md, note);
  const pa = await a.preview((await a.items())[0]),
    pb = await b.preview((await b.items())[0]);
  const signal = path.join(f.temp, "release");
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
 import fs from 'node:fs';import {archive} from ${JSON.stringify(moduleURL)};
 const rename=fs.renameSync;fs.renameSync=(tmp,to)=>{if(to===process.argv[1]){process.stdout.write('ready\\n');while(!fs.existsSync(process.argv[2]))Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);}rename(tmp,to);};
 await archive(...JSON.parse(process.argv[3]));`,
      f.md,
      signal,
      JSON.stringify([a.root, a.dir, "commit", { id: pa.id }]),
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] },
  );
  const exited = once(child, "exit");
  try {
    await once(child.stdout, "data");
    await assert.rejects(b.call("commit", { id: pb.id }), /正在写入/);
  } finally {
    fs.writeFileSync(signal, "");
    await exited;
  }
  await assert.rejects(b.call("commit", { id: pb.id }), /变化/);
  assert.match(fs.readFileSync(f.md, "utf8"), /追加A/);
  const fresh = await b.preview((await b.items())[0]);
  await b.call("commit", { id: fresh.id });
  assert.equal(fs.readFileSync(f.md, "utf8"), note + "\n追加A\n\n追加B\n");
  t.diagnostic(
    JSON.stringify({
      sequence: [
        "A预检通过",
        "B占用",
        "A完成",
        "B旧计划冲突",
        "B重新预览后完成",
      ],
      A: log(a, pa.id),
      B: log(b, pb.id),
      B2: log(b, fresh.id),
      sha256: digest(f.md),
    }),
  );
});
test("A03 不同边独立，无向对比交换端点可复用", async (t) => {
  const f = fixture(t),
    edge = {
      ...row,
      action: "复用",
      content: "",
      from: "cache",
      relation: "前置于",
    },
    a = await f.app("a", edge);
  for (const id of ["shared", "cache", "cpu"])
    fs.writeFileSync(
      path.join(path.dirname(f.md), id + ".md"),
      "---\nvl_id: " + id + "\n---\n" + id,
    );
  const nodes = ["shared", "cache", "cpu"].map((id, i) => ({
    id,
    type: "file",
    file: "vibe-learning/notes/" + id + ".md",
    x: i * 300,
    y: 0,
    width: 220,
    height: 100,
  }));
  fs.writeFileSync(f.canvas, JSON.stringify({ nodes, edges: [] }));
  const [old] = await a.items();
  await a.call("decision", { ...old, choice: old.choice, checked: true });
  const fresh = { ...edge, from: "cpu", relation: "对比" };
  await a.analyze(fresh);
  const ps = await a.items();
  assert.equal(ps.length, 2);
  assert.ok(ps[0].checked);
  assert.equal(ps[1].checked, false);
  for (const p of ps) {
    const plan = await a.preview(p);
    await a.call("commit", { id: plan.id });
  }
  await a.analyze({ ...fresh, from: "shared", target: "cpu" });
  assert.equal((await a.items()).length, 2);
  const graph = JSON.parse(fs.readFileSync(f.canvas));
  assert.deepEqual(graph.nodes, nodes);
  assert.equal(graph.edges.length, 2);
  for (const variant of [
    { ...edge, from: "cpu" },
    { ...edge, relation: "依赖" },
    { ...edge, from: "shared", target: "cache" },
  ])
    await a.analyze(variant);
  assert.equal((await a.items()).length, 5);
  t.diagnostic(
    JSON.stringify({
      review: (await a.items()).map((p) => [
        p.id,
        p.status,
        p.choice.from,
        p.choice.relation,
        p.choice.target,
      ]),
      graph,
    }),
  );
});

test("A06 可能已替换且回到基线时要求重新预览，异常退出释放写入权", async (t) => {
  const f = fixture(t),
    a = await f.app("a", row);
  fs.writeFileSync(f.md, note);
  const plan = await a.preview((await a.items())[0]);
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
 import fs from 'node:fs';import {archive} from ${JSON.stringify(moduleURL)};
 const rename=fs.renameSync;fs.renameSync=(tmp,to)=>{if(to===process.argv[1])process.exit(37);rename(tmp,to);};
 await archive(...JSON.parse(process.argv[2]));`,
      f.md,
      JSON.stringify([a.root, a.dir, "commit", { id: plan.id }]),
    ],
    { encoding: "utf8" },
  );
  assert.equal(child.status, 37, child.stderr);
  await assert.rejects(a.call("commit", { id: plan.id }), /无法确认/);
  assert.equal(fs.readFileSync(f.md, "utf8"), note);
  const fresh = await a.preview((await a.items())[0]);
  await a.call("commit", { id: fresh.id });
  assert.equal(fs.readFileSync(f.md, "utf8"), note + "\n追加\n");
});
test("A03 旧决定与建议分叉后首次打开恢复新边", async (t) => {
  const f = fixture(t),
    edge = { ...row, action: "复用", from: "cache", relation: "前置于" },
    a = await f.app("a", edge);
  const file = path.join(a.dir, "data/archive/state.json"),
    s = JSON.parse(fs.readFileSync(file)),
    p = s.items.q.proposals[0];
  delete p.relationSchema;
  p.edited = true;
  p.checked = true;
  p.status = "已应用";
  p.ai = { ...p.ai, from: "cpu", relation: "对比" };
  fs.writeFileSync(file, JSON.stringify(s));
  const [old, next] = await a.items();
  assert.equal(old.id, p.id);
  assert.equal(old.status, "已应用");
  assert.equal(next.ai.from, "cpu");
  assert.equal(next.checked, false);
  await a.analyze(p.ai);
  assert.equal((await a.items()).length, 2);
});
