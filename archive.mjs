import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";

const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};
const hash = (text) => createHash("sha256").update(text).digest("hex");
function read(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return fallback;
    throw e;
  }
}
function write(file, text, createOnly = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    fs.writeFileSync(tmp, text, { flag: "wx" });
    if (createOnly) fs.linkSync(tmp, file);
    else fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
function safe(root, relative) {
  let cur = root;
  for (const part of relative.split("/")) {
    if (!part || /[\\/:]/.test(part) || part === "." || part === "..")
      fail("无效路径");
    cur = path.join(cur, part);
    if (fs.lstatSync(cur, { throwIfNoEntry: false })?.isSymbolicLink())
      fail("管理范围内存在链接", 403);
  }
  return cur;
}
const configFile = (root) => path.join(root, "_vault.json");
export function settings(root, body) {
  if (!body) {
    const cfg = read(configFile(root), {});
    let health = "尚未绑定";
    if (cfg.root) {
      try {
        const bound = vault(root);
        for (const name of ["notes", "canvases", "assets"])
          fs.accessSync(
            safe(bound.root, "vibe-learning/" + name),
            fs.constants.R_OK | fs.constants.W_OK,
          );
        health = "可读写";
      } catch (e) {
        health =
          e.code === "EACCES" ? "缺少读写权限" : "原位置不可用，请重新绑定";
      }
    }
    return { dataRoot: root, ...cfg, health };
  }
  if (!path.isAbsolute(body.root || "") || body.confirm !== true)
    fail("请先确认 Vault 绝对路径");
  if (!fs.existsSync(body.root)) fail("所选目录不存在", 404);
  const base = fs.realpathSync(body.root);
  if (!fs.statSync(base).isDirectory()) fail("请选择目录");
  const managed = safe(base, "vibe-learning");
  for (const name of ["notes", "canvases", "assets"])
    fs.mkdirSync(safe(base, "vibe-learning/" + name), { recursive: true });
  const marker = safe(base, "vibe-learning/.vault-id");
  if (!fs.existsSync(marker))
    fs.writeFileSync(marker, randomUUID(), { flag: "wx" });
  const vaultId = fs.readFileSync(marker, "utf8").trim();
  if (!/^[a-f0-9-]{36}$/.test(vaultId)) fail("Vault 身份文件无效");
  const previous = read(configFile(root), {});
  const binding =
    previous.vaultId === vaultId && previous.binding
      ? previous.binding
      : randomUUID();
  const cfg = {
    binding,
    root: base,
    managed,
    vaultId,
    retrieval: body.retrieval === true,
  };
  write(configFile(root), JSON.stringify(cfg));
  refreshCatalog(cfg);
  return settings(root);
}
export function vault(root) {
  const cfg = read(configFile(root), {});
  if (
    !cfg.root ||
    fs.realpathSync(cfg.root) !== cfg.root ||
    fs
      .readFileSync(safe(cfg.root, "vibe-learning/.vault-id"), "utf8")
      .trim() !== cfg.vaultId
  )
    fail("请重新绑定 Vault", 409);
  return cfg;
}
// Metadata can be inspected on a citation click. Markdown is indexed separately.
const catalogs = new Map();
function inventory(cfg, relative = "vibe-learning/notes") {
  const entries = [];
  for (const item of fs.readdirSync(safe(cfg.root, relative), {
    withFileTypes: true,
  })) {
    if (item.isSymbolicLink()) continue;
    const rel = relative + "/" + item.name;
    if (item.isDirectory()) {
      entries.push(...inventory(cfg, rel));
      continue;
    }
    if (!item.isFile() || !/\.md$/i.test(item.name)) continue;
    const st = fs.statSync(safe(cfg.root, rel), { bigint: true });
    entries.push({
      rel,
      key: String(st.dev) + ":" + st.ino,
      stamp: String(st.mtimeNs) + ":" + st.size + ":" + st.ctimeNs,
    });
  }
  return entries;
}
function parseNote(rel, text) {
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1] || "";
  const id = /^vl_id:[ \t]*([\w-]+)[ \t]*\r?$/m.exec(header)?.[1];
  const names = (key) => {
    const value = new RegExp(
      "^" + key + ":[ \\t]*(.*)((?:\\r?\\n[ \\t]*-[ \\t]+[^\\n]+)*)",
      "m",
    ).exec(header);
    return value
      ? (value[1] + value[2])
          .replace(/[\[\]"']/g, "")
          .split(/,|\r?\n\s*-\s*/)
          .map((t) => t.trim())
          .filter(Boolean)
      : [];
  };
  return {
    id: id || "file-" + hash(rel),
    bound: !!id,
    title: path.basename(rel).slice(0, -3),
    aliases: names("aliases"),
    tags: names("tags"),
    rel,
    text,
  };
}
function refreshCatalog(cfg, withText = false) {
  const entries = inventory(cfg);
  const prior = catalogs.get(cfg.binding) || new Map(),
    next = new Map(),
    list = [];
  for (const entry of entries) {
    let note = prior.get(entry.rel);
    if (
      withText ||
      !note ||
      note.key !== entry.key ||
      note.stamp !== entry.stamp
    ) {
      const parsed = parseNote(
        entry.rel,
        fs.readFileSync(safe(cfg.root, entry.rel), "utf8"),
      );
      if (withText) list.push(parsed);
      note = { ...entry, id: parsed.id };
    }
    next.set(entry.rel, note);
  }
  catalogs.set(cfg.binding, next);
  return list;
}
export function updateNoteIndex(root) {
  const cfg = vault(root);
  refreshCatalog(cfg);
}
export function notes(cfg) {
  return refreshCatalog(cfg, true);
}
const stateFile = (dir) => path.join(dir, "data", "archive", "state.json");
const state = (dir) => read(stateFile(dir), { enabled: false, items: {} });
const save = (dir, s) => write(stateFile(dir), JSON.stringify(s));
export function collect(dir, id, qa) {
  const s = state(dir);
  if (!s.enabled || Object.hasOwn(s.items, id) || !qa?.q) return;
  s.items[id] = {
    id,
    q: qa.q,
    anchor: qa.anchor?.text || "",
    status: qa.interrupted ? "暂缓" : "待分析",
    proposals: [],
  };
  save(dir, s);
}
function scan(dir) {
  const known = state(dir).items;
  const folder = path.join(dir, "data", "qa");
  for (const file of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
    if (/^[\w-]+\.json$/.test(file) && !Object.hasOwn(known, file.slice(0, -5)))
      collect(dir, file.slice(0, -5), read(path.join(folder, file)));
  }
}
const actions = ["新建", "补充", "替换", "复用", "暂缓", "跳过"];
function attachments(dir) {
  const folder = safe(dir, "files");
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder, { withFileTypes: true })
    .filter(
      (e) =>
        e.isFile() &&
        /\.(?:pdf|png|jpe?g|gif|webp|txt)$/i.test(e.name) &&
        fs.statSync(safe(folder, e.name)).size <= 16 * 1024 * 1024,
    )
    .map((e) => ({ id: hash(e.name), name: e.name }));
}
const intents = ["新概念", "辅助理解", "纠错或补条件", "未明"];
function decision(p) {
  if (!actions.includes(p.action) || !intents.includes(p.intent))
    fail("无效决定");
  if (
    p.intent === "辅助理解" &&
    (!["补充", "跳过", "暂缓"].includes(p.action) || p.node || p.from)
  )
    fail("辅助理解仅可补充、跳过或暂缓");
  return Object.fromEntries(
    [
      "action",
      "intent",
      "title",
      "content",
      "old",
      "target",
      "from",
      "relation",
      "asset",
      "node",
    ].map((k) => [k, k === "node" ? p[k] === true : String(p[k] ?? "")]),
  );
}
const analyzing = new Map();
function relationKey(row) {
  if (!row.from || !row.relation) return "";
  const endpoints = [row.from, row.target || row.title];
  if (row.relation.trim() === "对比") endpoints.sort();
  return JSON.stringify([row.relation.trim(), ...endpoints]);
}
function repairRelations(dir, s) {
  let changed = false;
  for (const item of Object.values(s.items)) {
    for (const p of [...item.proposals]) {
      if (p.relationSchema === 1) continue;
      if (
        (p.edited || p.status === "已应用") &&
        relationKey(p.ai) &&
        relationKey(p.ai) !== relationKey(p.choice)
      ) {
        const ai = p.ai;
        if (
          !item.proposals.some(
            (q) =>
              q !== p &&
              relationKey(q.ai) === relationKey(ai) &&
              q.ai.content === ai.content,
          )
        ) {
          item.proposals.push({
            id: randomUUID(),
            version: 1,
            ai,
            choice: decision(ai),
            status: "待核对",
            checked: false,
            relationSchema: 1,
          });
        }
        p.ai = { ...ai, ...p.choice };
      }
      p.relationSchema = 1;
      changed = true;
    }
  }
  if (changed) save(dir, s);
}
function physicalKey(cfg) {
  const st = fs.statSync(cfg.managed, { bigint: true });
  return String(st.dev) + ":" + st.ino;
}
export async function archive(root, dir, op, b, analyze) {
  if (op !== "commit") return operate(root, dir, op, b, analyze);
  const key = physicalKey(vault(root));
  // Exclusive loopback listeners are released by the kernel even after a forced exit.
  const port = 49152 + (parseInt(hash(key).slice(0, 8), 16) % 16384);
  const lock = net.createServer((socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    lock.once("error", (e) =>
      reject(
        e.code === "EADDRINUSE"
          ? Object.assign(Error("笔记库正在写入，请重试"), { status: 423 })
          : e,
      ),
    );
    const address =
      process.platform === "win32"
        ? { path: "\\\\.\\pipe\\vibe-learning-vault-" + hash(key) }
        : { host: "127.0.0.1", port, exclusive: true };
    lock.listen(address, resolve);
  });
  try {
    if (physicalKey(vault(root)) !== key) fail("绑定已变化，请重新预览", 409);
    return await operate(root, dir, op, b, analyze);
  } finally {
    await new Promise((resolve) => lock.close(resolve));
  }
}
async function operate(root, dir, op, b, analyze) {
  let s = state(dir);
  if (["items", "analyze", "start-analysis"].includes(op))
    repairRelations(dir, s);
  if (op === "enroll") {
    s.enabled = b.enabled === true;
    save(dir, s);
    if (s.enabled) scan(dir);
    return { enabled: s.enabled };
  }
  if (op === "items") {
    if (s.enabled) scan(dir);
    s = state(dir);
    let targets = [];
    try {
      targets = notes(vault(root)).map(({ id, title }) => ({ id, title }));
    } catch {}
    const offset = Math.max(0, Number(b.cursor) || 0),
      items = Object.values(s.items);
    for (const item of items) {
      if (item.status === "分析中" && !analyzing.has(dir + "/" + item.id))
        item.status = "分析中断，可重试";
    }
    let pending = [];
    const folder = path.join(dir, "data", "archive", "plans");
    if (fs.existsSync(folder))
      pending = fs
        .readdirSync(folder)
        .filter((n) => n.endsWith(".json"))
        .map((n) => read(path.join(folder, n)))
        .filter(
          (plan) =>
            !plan.done &&
            plan.started &&
            !plan.rejected &&
            plan.binding === read(configFile(root), {}).binding,
        )
        .map((plan) => ({
          id: plan.id,
          files: plan.files.map(({ rel, status }) => ({
            rel,
            status: status || "未写",
          })),
        }));
    return {
      pending,
      attachments: attachments(dir),
      enabled: s.enabled,
      items: items.slice(offset, offset + 25),
      next: offset + 25 < items.length ? offset + 25 : null,
      targets,
    };
  }
  if (op === "analyze" || op === "start-analysis") {
    const item = s.items[b.id];
    if (!item?.id) fail("候选不存在", 404);
    const key = dir + "/" + item.id;
    if (analyzing.has(key))
      return op === "start-analysis"
        ? { status: "分析中" }
        : analyzing.get(key);
    item.status = "分析中";
    save(dir, s);
    const task = (async () => {
      const qa = read(path.join(dir, "data", "qa", item.id + ".json"));
      if (!qa) fail("来源问答已移走", 404);
      let anchor = qa.anchor;
      if (!anchor && qa.thread) {
        const folder = path.join(dir, "data", "qa");
        for (const f of fs
          .readdirSync(folder)
          .filter((f) => /^[\w-]+\.json$/.test(f))) {
          const sibling = read(path.join(folder, f));
          if (sibling?.thread === qa.thread && sibling.anchor) {
            anchor = sibling.anchor;
            break;
          }
        }
      }
      const parent = anchor?.qa;
      const context = {
        topic: read(path.join(dir, "topic.json")).title,
        qa,
        anchor,
        parent:
          typeof parent === "string" && /^[\w-]+$/.test(parent)
            ? read(path.join(dir, "data", "qa", parent + ".json"))
            : null,
      };
      const rules = fs.readFileSync(
        new URL("./docs/obsidian/format.zh-CN.md", import.meta.url),
        "utf8",
      );
      let targets = [];
      try {
        targets = notes(vault(root))
          .map(({ id, title, aliases }) => ({ id, title, aliases }))
          .slice(0, 150);
      } catch {}
      const result = await analyze(
        rules +
          "\n已有笔记（可建议 target ID、区分同名笔记）：" +
          JSON.stringify(targets) +
          "\n把资料拆成独立概念提议。仅输出 JSON 数组，每条有 intent（新概念、辅助理解、纠错或补条件、未明）、reason、title、content（脱离问答也能读懂的简洁笔记）、action（新建、补充、复用、替换、暂缓、跳过）。不确定的纠错暂缓。资料：" +
          JSON.stringify(context).slice(0, 50000),
      );
      const rows = JSON.parse(result.replace(/^\s*```(?:json)?|```\s*$/g, ""));
      if (
        !Array.isArray(rows) ||
        !rows.length ||
        rows.some(
          (p) =>
            !p?.title ||
            !actions.includes(p.action) ||
            !intents.includes(p.intent),
        )
      )
        fail("模型建议格式有误，可以重试", 422);
      s = state(dir);
      const current = s.items[b.id];
      // Match against the previous batch only. A title is display text, never identity.
      const key = (row) =>
        JSON.stringify([
          row.action,
          row.from && row.relation === "对比" ? "" : row.target || "",
          relationKey(row),
          row.old || "",
          row.content || "",
          row.action === "新建" ? row.title : "",
        ]);
      const oldRows = current.proposals.slice();
      const accounted = new Set();
      for (const row of rows) {
        row.asset = "";
        const matches = oldRows.filter((p) => key(p.ai) === key(row));
        const unique =
          matches.length === 1 &&
          rows.filter((r) => key(r) === key(row)).length === 1;
        if (unique) {
          const p = matches[0];
          if (p.status === "已应用") continue;
          if (!p.edited && JSON.stringify(p.ai) !== JSON.stringify(row)) {
            p.choice = decision(row);
            p.version++;
          }
          p.ai = row;
        } else {
          // Identical ambiguous rows already on screen need no new decision or ID.
          const unchanged = matches.find(
            (p) =>
              !accounted.has(p.id) &&
              JSON.stringify(decision(p.ai)) ===
                JSON.stringify(decision(row)) &&
              p.ai.reason === row.reason,
          );
          if (unchanged) {
            accounted.add(unchanged.id);
            continue;
          }
          current.proposals.push({
            id: randomUUID(),
            version: 1,
            relationSchema: 1,
            ai: row,
            choice: decision(row),
            checked: false,
            status: oldRows.length ? "待核对" : "待审",
          });
        }
      }
      current.status = "已分析";
      save(dir, s);
      return { ok: true };
    })()
      .catch((err) => {
        const latest = state(dir);
        if (latest.items[b.id]) {
          latest.items[b.id].status = "分析失败，可重试";
          save(dir, latest);
        }
        throw err;
      })
      .finally(() => analyzing.delete(key));
    analyzing.set(key, task);
    if (op === "start-analysis") {
      task.catch(() => {});
      return { status: "分析中" };
    }
    return task;
  }
  const proposals = Object.values(s.items).flatMap((i) => i.proposals);
  function selected(ref) {
    const p = proposals.find((p) => p.id === ref.id);
    if (!p || p.version !== ref.version || p.status === "已应用")
      fail("审阅版本已变化，请刷新", 409);
    return p;
  }
  if (op === "decision") {
    const p = selected(b);
    p.choice = decision(b.choice);
    p.edited = true;
    p.checked = b.checked === true;
    p.version++;
    p.status = ["暂缓", "跳过"].includes(p.choice.action)
      ? p.choice.action
      : "已选";
    save(dir, s);
    return p;
  }
  const cfg = vault(root);
  const planDir = path.join(dir, "data", "archive", "plans");
  if (op === "preview") {
    if (
      !Array.isArray(b.refs) ||
      !b.refs.length ||
      new Set(b.refs.map((r) => r.id)).size !== b.refs.length
    )
      fail("请选择提议");
    const catalog = notes(cfg),
      files = new Map(),
      nodes = [],
      edges = [];
    const load = (rel) => {
      if (!files.has(rel)) {
        const file = safe(cfg.root, rel),
          bytes = fs.existsSync(file) ? fs.readFileSync(file) : null;
        const old = bytes?.toString("utf8") ?? null;
        files.set(rel, {
          rel,
          old,
          baseline: bytes ? hash(bytes) : null,
          text: old,
        });
      }
      return files.get(rel);
    };
    for (const ref of b.refs) {
      const p = selected(ref);
      let c = p.choice;
      // A later edge for the same source must not append its already-approved paragraph again.
      if (c.from && ["补充", "替换", "新建"].includes(c.action)) {
        const siblings = Object.values(s.items).find((item) =>
          item.proposals.includes(p),
        ).proposals;
        const prior = siblings.find(
          (q) =>
            q !== p &&
            (q.status === "已应用" ||
              b.refs
                .slice(0, b.refs.indexOf(ref))
                .some((r) => r.id === q.id)) &&
            ["action", "target", "old", "content", "asset"].every(
              (k) => q.choice[k] === c[k],
            ) &&
            (c.action !== "新建" || q.choice.title === c.title),
        );
        if (
          prior &&
          c.action === "新建" &&
          !catalog.some((n) => n.id === prior.id) &&
          prior.status !== "已应用"
        ) {
          const rel = "vibe-learning/notes/" + prior.choice.title + ".md";
          if (c.node) nodes.push(rel);
          edges.push([c.from, c.relation.trim(), rel]);
          continue;
        }
        if (prior)
          c = {
            ...c,
            action: "复用",
            target: c.action === "新建" ? prior.id : c.target,
            asset: "",
          };
      }
      if (["暂缓", "跳过"].includes(c.action)) fail("请先修改暂缓或跳过项");
      let rel;
      if (c.action === "新建") {
        if (
          /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(c.title) ||
          !c.title.trim() ||
          /[<>:"/\\|?*\x00-\x1f]/.test(c.title) ||
          /[ .]$/.test(c.title) ||
          c.title.length > 100
        )
          fail("笔记标题不适合作为文件名");
        rel = "vibe-learning/notes/" + c.title + ".md";
        const f = load(rel);
        if (
          f.text !== null ||
          catalog.some((n) =>
            [n.title, ...n.aliases].some(
              (name) => name.toLowerCase() === c.title.toLowerCase(),
            ),
          )
        )
          fail("存在同名笔记，请选择复用", 409);
        if (!c.content.trim()) fail("缺少正文");
        f.text =
          "---\nvl_id: " +
          p.id +
          "\n---\n# " +
          c.title +
          "\n\n" +
          c.content +
          "\n";
      } else {
        const matches = catalog.filter((n) => n.id === c.target);
        if (matches.length !== 1) fail("请选择唯一的目标笔记");
        const n = matches[0];
        rel = n.rel;
        const f = load(rel);
        if (
          !n.bound &&
          f.text === n.text &&
          (c.action !== "复用" || c.node || c.from)
        ) {
          const id = randomUUID();
          if (!f.text.startsWith("---"))
            f.text = "---\nvl_id: " + id + "\n---\n" + f.text;
          else if (/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.test(f.text))
            f.text = f.text.replace(/^---\r?\n/, "---\nvl_id: " + id + "\n");
          else fail("无法识别笔记属性，请先核对", 409);
        }
        if (c.action === "补充" || c.action === "替换") {
          if (!c.content.trim()) fail("缺少改文");
          if (
            c.action === "替换" &&
            f.text.startsWith("---") &&
            f.text.slice(0, f.text.indexOf("\n---", 3) + 4).includes(c.old)
          )
            fail("替换只允许修改正文");
          if (c.action === "补充") f.text += "\n" + c.content + "\n";
          else {
            if (!c.old || f.text.split(c.old).length !== 2)
              fail("原文无法唯一定位", 409);
            f.text = f.text.replace(c.old, () => c.content);
          }
        }
      }
      if (c.asset) {
        if (!["新建", "补充", "替换"].includes(c.action))
          fail("添加附件需要选中正文改动");
        const source = attachments(dir).find((file) => file.id === c.asset);
        if (!source) fail("选中的项目附件不可用", 404);
        const digest = hash(fs.readFileSync(safe(dir, "files/" + source.name)));
        const assetRel =
          "vibe-learning/assets/" +
          digest +
          path.extname(source.name).toLowerCase();
        const target = safe(cfg.root, assetRel);
        const old = fs.existsSync(target)
          ? hash(fs.readFileSync(target))
          : null;
        if (old !== null && old !== digest) fail("附件内容已发生变化", 409);
        files.set(assetRel, {
          rel: assetRel,
          old,
          text: digest,
          source: source.name,
        });
        const link = "![[" + assetRel + "]]";
        const note = load(rel);
        if (!note.text.includes(link)) note.text += "\n" + link + "\n";
      }
      if (c.node) nodes.push(rel);
      if (c.from) edges.push([c.from, c.relation.trim(), rel]);
    }
    if (nodes.length || edges.length) {
      const f = load(
          "vibe-learning/canvases/" + path.basename(dir) + ".canvas",
        ),
        canvas = JSON.parse(f.text || '{"nodes":[],"edges":[]}');
      canvas.nodes ??= [];
      canvas.edges ??= [];
      const ids = new Set();
      for (const obj of [...canvas.nodes, ...canvas.edges]) {
        if (!obj.id || ids.has(obj.id)) fail("画布元素 ID 无效或重复", 409);
        ids.add(obj.id);
      }
      if (
        canvas.edges.some(
          (e) =>
            ![e.fromNode, e.toNode].every((id) =>
              canvas.nodes.some((n) => n.id === id),
            ),
        )
      )
        fail("原画布有缺失的端点", 409);
      const node = (rel) =>
        canvas.nodes.find((n) => n.type === "file" && n.file === rel);
      for (const file of nodes)
        if (!node(file))
          canvas.nodes.push({
            id: randomUUID(),
            type: "file",
            file,
            x: Math.max(-360, ...canvas.nodes.map((n) => n.x + n.width)) + 360,
            y: 0,
            width: 300,
            height: 200,
          });
      for (const [fromId, label, to] of edges) {
        const candidates = catalog.filter((n) => n.id === fromId);
        const source = proposals.find(
          (p) =>
            p.id === fromId &&
            p.choice.action === "新建" &&
            b.refs.some((ref) => ref.id === p.id),
        );
        const from = source
          ? "vibe-learning/notes/" + source.choice.title + ".md"
          : candidates.length === 1
            ? candidates[0].rel
            : null;
        if (!from || !label) fail("缺少关系起点或关系名称");
        const a = node(from)?.id,
          z = node(to)?.id;
        if (!a || !z)
          fail(
            "请补选画布端点：" +
              [!a && from, !z && to].filter(Boolean).join("、"),
          );
        if (
          !canvas.edges.some(
            (e) =>
              e.label === label &&
              ((e.fromNode === a && e.toNode === z) ||
                (label === "对比" && e.fromNode === z && e.toNode === a)),
          )
        )
          canvas.edges.push({
            id: randomUUID(),
            fromNode: a,
            toNode: z,
            label,
          });
      }
      f.text = JSON.stringify(canvas, null, 2);
    }
    const plan = {
      id: randomUUID(),
      progressSchema: 1,
      binding: cfg.binding,
      vaultId: cfg.vaultId,
      refs: b.refs,
      files: [...files.values()].sort(
        (a, b) => Number(!!b.source) - Number(!!a.source),
      ),
    };
    write(path.join(planDir, plan.id + ".json"), JSON.stringify(plan));
    return plan;
  }
  if (op === "commit") {
    if (!/^[a-f0-9-]{36}$/.test(b.id)) fail("无效计划");
    const file = path.join(planDir, b.id + ".json"),
      plan = read(file);
    if (!plan) fail("计划不存在", 404);
    if (plan.vaultId !== cfg.vaultId || plan.binding !== cfg.binding)
      throw Object.assign(new Error("计划与当前 Vault 不匹配，请重新预览"), {
        status: 409,
        files: plan.files.map((f) => ({
          rel: f.rel,
          status: f.status || "未写",
        })),
      });
    if (plan.done) return plan;
    if (
      plan.refs.every(
        (ref) =>
          proposals.find((p) => p.id === ref.id)?.appliedPlan === plan.id,
      )
    ) {
      plan.done = true;
      write(file, JSON.stringify(plan));
      return plan;
    }
    // The single local server executes this entire commit synchronously. No other
    // application request can interleave between preflight and the last write.
    const persist = () => write(file, JSON.stringify(plan));
    const resultRows = () =>
      plan.files.map(({ rel, status, expected, actual }) => ({
        rel,
        status: status || "未写",
        expected,
        actual,
      }));
    function report(message, status, code) {
      throw Object.assign(new Error(message), {
        status,
        code,
        files: resultRows(),
      });
    }
    if (plan.rejected) report("旧计划已失效，请重新预览", 409);
    function inspect(f) {
      const target = safe(cfg.root, f.rel);
      const bytes = fs.existsSync(target) ? fs.readFileSync(target) : null;
      return { target, now: bytes === null ? null : hash(bytes) };
    }
    function baseline(f) {
      if (f.old === null) return null;
      return f.source ? f.old : (f.baseline ?? hash(f.old));
    }
    function conflict(f, expected, actual) {
      f.status = "冲突";
      f.expected = expected ?? "不存在";
      f.actual = actual ?? "不存在";
      throw Object.assign(new Error("文件发生变化：" + f.rel), { status: 409 });
    }
    function source(f) {
      const name = safe(dir, "files/" + f.source);
      const digest = fs.existsSync(name) ? hash(fs.readFileSync(name)) : null;
      if (digest !== f.text) conflict(f, f.text, digest);
    }
    const recovering = !!plan.started;
    let active;
    try {
      for (const ref of plan.refs) selected(ref);
      function verifyRecovery(f, now) {
        const desired = f.source ? f.text : hash(f.text);
        if (now === desired) return;
        if (f.progress === "written" || f.status === "已写") {
          f.progress = "written";
          throw Object.assign(
            Error("写入后发生修改：" + f.rel + "，请重新预览"),
            { status: 409 },
          );
        }
        if (f.progress === "replacing" || !plan.progressSchema) {
          throw Object.assign(
            Error("无法确认是否已经替换：" + f.rel + "，请重新预览"),
            { status: 409 },
          );
        }
      }
      if (recovering)
        for (const f of plan.files) {
          active = f;
          verifyRecovery(f, inspect(f).now);
        }
      if (!plan.started) {
        for (const f of plan.files) {
          active = f;
          const { now } = inspect(f);
          if (now !== baseline(f)) conflict(f, baseline(f), now);
          if (f.source) source(f);
        }
        active = null;
        plan.started = true;
        try {
          persist();
        } catch (e) {
          plan.started = false;
          throw e;
        }
      }
      for (const f of plan.files) {
        active = f;
        const { target, now } = inspect(f);
        if (recovering) verifyRecovery(f, now);
        if (!recovering && now !== baseline(f)) conflict(f, baseline(f), now);
        if (now !== (f.source ? f.text : hash(f.text))) {
          if (now !== baseline(f)) conflict(f, baseline(f), now);
          let content = f.text;
          if (f.source) {
            content = fs.readFileSync(safe(dir, "files/" + f.source));
            if (hash(content) !== f.text) conflict(f, f.text, hash(content));
          }
          f.progress = "replacing";
          persist();
          const latest = inspect(f).now;
          if (latest !== baseline(f)) conflict(f, baseline(f), latest);
          write(target, content, f.old === null);
        }
        f.progress = "written";
        f.status = "已写";
        active = null;
        persist();
      }
    } catch (e) {
      if (!plan.started) plan.rejected = true;
      const status = e.status || (e.code === "EEXIST" ? 409 : 500);
      if (active) active.status = status === 409 ? "冲突" : "失败";
      try {
        persist();
      } catch (logError) {
        report("执行日志保存失败：" + logError.code, 500, logError.code);
      }
      report(e.message + (plan.rejected ? "，请重新预览" : ""), status, e.code);
    }
    for (const ref of plan.refs) {
      const p = selected(ref);
      p.status = "已应用";
      p.appliedPlan = plan.id;
    }
    save(dir, s);
    plan.done = true;
    write(file, JSON.stringify(plan));
    return plan;
  }
  fail("未知操作", 404);
}
export function retrieve(root, question, selection = "") {
  if (
    selection &&
    /^(这里|这句|这段|文中|其中|这个|那个|它|这里的|这句话).{0,20}(指谁|指什么|什么意思|怎么理解)[？?。]*$/.test(
      question.trim(),
    )
  )
    return [];
  try {
    const cfg = vault(root);
    if (!cfg.retrieval || !question) return [];
    const terms = question.toLowerCase().match(/[a-z0-9_]{2,}/g) || [];
    for (const m of question.matchAll(/(?=([\u3400-\u9fff]{2}))/g))
      terms.push(m[1]);
    const tokens = [...new Set(terms)];
    const hits = [];
    for (const n of notes(cfg)) {
      const version = hash(n.text);
      let heading = "";
      for (const chunk of n.text
        .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "")
        .split(/\r?\n\s*\r?\n/)) {
        const h = chunk.match(/^#+\s+(.+)/);
        if (h) heading = h[1];
        const text = chunk.slice(0, 900);
        const score = tokens.reduce(
          (sum, t) =>
            sum +
            ([n.title, ...n.aliases, ...n.tags].some((name) =>
              name.toLowerCase().includes(t),
            )
              ? 3
              : 0) +
            (text.toLowerCase().includes(t) ? 1 : 0),
          0,
        );
        if (score)
          hits.push({
            score,
            title: n.title,
            heading,
            noteId: n.id,
            vaultId: cfg.vaultId,
            version,
            text,
          });
      }
    }
    return hits
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map((h, i) => ({ ...h, id: "s" + (i + 1) }));
  } catch {
    return [];
  }
}
export function evidence(text, hits) {
  const refs = [],
    counts = new Map();
  let invalid = false;
  for (const line of text.split("\n")) {
    let block;
    try {
      block = JSON.parse(line);
    } catch {
      continue;
    }
    if (block?.t !== "text" || typeof block.md !== "string") continue;
    const occurrence = counts.get(block.md) || 0;
    counts.set(block.md, occurrence + 1);
    if (!Array.isArray(block.sources)) continue;
    for (const ref of block.sources) {
      const hit = hits.find((h) => h.id === ref?.id);
      if (
        !hit ||
        !["归纳", "摘录"].includes(ref.kind) ||
        (ref.kind === "摘录" &&
          (!ref.quote ||
            !hit.text.includes(ref.quote) ||
            !block.md.includes(ref.quote)))
      ) {
        invalid = true;
        continue;
      }
      refs.push({
        ...hit,
        occurrence,
        text: ref.kind === "摘录" ? ref.quote : hit.text,
        kind: ref.kind,
        md: block.md,
      });
    }
  }
  return { refs, invalid };
}
export function finalize(root, blocks, refs) {
  const citations = [];
  for (const r of refs) {
    let occurrence = 0;
    const block = blocks.findIndex(
      (b) => b?.t === "text" && b.md === r.md && occurrence++ === r.occurrence,
    );
    if (block < 0) continue;
    const snapshotId = hash(r.text),
      file = path.join(root, "_snapshots", snapshotId + ".txt");
    if (!fs.existsSync(file)) write(file, r.text);
    const { title, heading, noteId, vaultId, version, kind } = r;
    citations.push({
      number: citations.length + 1,
      block,
      title,
      heading,
      noteId,
      vaultId,
      version,
      kind,
      snapshotId,
    });
  }
  return citations;
}
export function citation(root, qa, number, current) {
  const c = qa?.citations?.find((c) => c.number === number);
  if (!c || !/^\w{64}$/.test(c.snapshotId)) fail("引用不存在", 404);
  let cfg,
    reason = "",
    target;
  try {
    cfg = vault(root);
    if (cfg.vaultId !== c.vaultId) reason = "原笔记库未授权";
    else {
      const index = catalogs.get(cfg.binding);
      if (!index) reason = "笔记定位索引尚未就绪";
      else {
        const byKey = new Map([...index.values()].map((n) => [n.key, n]));
        const candidates = [];
        let uncertain = false;
        for (const file of inventory(cfg)) {
          const known = byKey.get(file.key);
          if (!known || (known.id !== c.noteId && known.stamp !== file.stamp)) {
            uncertain = true;
            continue;
          }
          if (known.id === c.noteId) candidates.push(file);
        }
        if (candidates.length > 1) reason = "存在重复的笔记 ID";
        else if (uncertain) reason = "定位索引正在更新，请稍后重试";
        else if (!candidates.length) reason = "目标笔记已移出或删除";
        else target = candidates[0];
      }
    }
  } catch {
    reason = "原笔记库不可访问";
  }
  let text,
    title = c.title,
    status = reason || "当前版本待核对";
  if (current) {
    if (reason) fail("当前笔记不可用：" + reason, 404);
    text = fs.readFileSync(safe(cfg.root, target.rel), "utf8");
    const actual = parseNote(target.rel, text);
    if (actual.id !== c.noteId) fail("当前笔记不可用：目标身份已变化", 409);
    title = actual.title;
    status = hash(text) === c.version ? "版本一致" : "笔记已更新";
  } else
    text = fs.readFileSync(
      path.join(root, "_snapshots", c.snapshotId + ".txt"),
      "utf8",
    );
  return {
    title,
    heading: c.heading,
    kind: c.kind,
    status,
    text,
    available: !reason,
  };
}
