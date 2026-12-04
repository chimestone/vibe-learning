// 独立运行：node test/personal-learning-browser.mjs。测试数据、截图和测量结果放在 work/。
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { findBrowser } from "../platform.mjs";
import { archive, vault as readVault, notes, finalize } from "../archive.mjs";
import assert from "node:assert/strict";
const outDir = fs.mkdtempSync(path.resolve("work/v02-browser-"));
const data = path.join(outDir, "data"),
  dir = path.join(data, "test"),
  vault = path.join(outDir, "vault");
fs.mkdirSync(path.join(dir, "data", "qa"), { recursive: true });
fs.mkdirSync(vault);
fs.writeFileSync(path.join(dir, "topic.json"), '{"title":"测试"}');
fs.writeFileSync(
  path.join(dir, "data", "qa", "q.json"),
  '{"id":"q","q":"测试问题"}',
);
const sample = path.join(data, "memory");
fs.mkdirSync(path.join(sample, "data", "qa"), {recursive:true});
fs.writeFileSync(path.join(sample, "topic.json"), JSON.stringify({title:"理解计算机内存"}));
for (const [id, q] of [["cache","缓存为什么能加快读取？"],["address","程序如何找到内存中的数据？"]]) {
  fs.writeFileSync(path.join(sample,"data","qa",id+".json"), JSON.stringify({id,q,blocks:[{type:"text",text:"从一次读取开始理解。"}]}));
}
await archive(data, sample, "enroll", { enabled: true });
await archive(data, dir, "enroll", { enabled: true });
await archive(data, dir, "analyze", { id: "q" }, () =>
  JSON.stringify([
    {
      title: "测试笔记",
      intent: "新概念",
      action: "新建",
      reason: "概念",
      content: "初始内容",
    },
  ]),
);
const diagnostics = path.join(outDir, "diagnostics.cjs"),
  trace = path.join(outDir, "reads.jsonl"),
  fault = path.join(outDir, "fail-once");
fs.writeFileSync(
  diagnostics,
  `
const http=require("http"),ctx=new (require("async_hooks").AsyncLocalStorage)();
const emit=http.Server.prototype.emit;http.Server.prototype.emit=function(event,...args){return event==="request"?ctx.run(args[0].url,()=>emit.call(this,event,...args)):emit.call(this,event,...args);};
const fs=require("fs"),read=fs.readFileSync,rename=fs.renameSync;
fs.readFileSync=function(file,...args){if(String(file).endsWith(".md"))fs.appendFileSync(${JSON.stringify(trace)},JSON.stringify({url:ctx.getStore()||null,file:String(file)})+"\\n");return read.call(fs,file,...args)};
fs.renameSync=function(tmp,to){if(String(to).includes("plans") && fs.existsSync(${JSON.stringify(fault)}) && fs.existsSync(${JSON.stringify(path.join(vault, "vibe-learning/notes/测试笔记.md"))})){
fs.unlinkSync(${JSON.stringify(fault)});throw Object.assign(Error("模拟计划日志替换失败"),{code:"EPERM"});}return rename.call(fs,tmp,to);};
`,
);
const server = spawn(
  process.execPath,
  ["--require", diagnostics, "serve.mjs", "run"],
  {
    env: {
      ...process.env,
      VIBE_LEARNING_HOME: data,
      VIBE_LEARNING_PORT: "24916",
    },
    windowsHide: true,
    stdio: "pipe",
  },
);
const base = "http://127.0.0.1:24916";
await new Promise((res, rej) => {
  server.stdout.once("data", res);
  server.once("exit", (code) => rej(Error("测试服务退出 " + code)));
});
const chrome = findBrowser();
if (!chrome) throw new Error("找不到 Chrome/Edge，请用 CHROME 指定路径。");
fs.mkdirSync(outDir, { recursive: true });
const prof = fs.mkdtempSync(path.join(path.resolve(outDir), "prof-"));
const p = spawn(
  chrome,
  [
    "--headless=new",
    "--no-first-run",
    "--no-default-browser-check",
    "--remote-debugging-port=0",
    "--user-data-dir=" + prof,
    "--window-size=1500,950",
    "about:blank",
  ],
  { windowsHide: true, stdio: "ignore" },
);
let ws;
try {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let tabs;
  for (let i = 0; i < 150; i++) {
    try {
      const port = fs
        .readFileSync(path.join(prof, "DevToolsActivePort"), "utf8")
        .split("\n")[0];
      tabs = await (await fetch("http://127.0.0.1:" + port + "/json")).json();
      if (tabs.some((t) => t.type === "page")) break;
    } catch {}
    await sleep(200);
  }
  if (!tabs?.some((t) => t.type === "page"))
    throw new Error("Chrome 调试端口未就绪，请检查浏览器运行权限。");
  ws = new WebSocket(tabs.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0;
  const pend = new Map();
  ws.addEventListener("message", (m) => {
    const o = JSON.parse(m.data);
    if (o.id && pend.has(o.id)) {
      pend.get(o.id)(o.result);
      pend.delete(o.id);
    }
  });
  const send = (method, params = {}) =>
    new Promise((r) => {
      const i = ++id;
      pend.set(i, r);
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  const ev = async (expr) =>
    (
      await send("Runtime.evaluate", {
        expression: expr,
        awaitPromise: true,
        returnByValue: true,
      })
    )?.result?.value;
  const shot = async (name) => {
    const r = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(
      outDir + "/" + name + ".png",
      Buffer.from(r.data, "base64"),
    );
  };
  await send("Page.enable");
  await send("Runtime.enable");

  async function wait(expr) {
    for (let n = 0; n < 120; n++) {
      if (await ev(expr)) return;
      await sleep(100);
    }
    throw Error(
      "界面超时 " + expr + " " + (await ev("document.body.innerText")),
    );
  }
  const measurements = [];
  for (const [width,height,theme] of [[1500,900,"light"],[1500,900,"dark"],[390,844,"dark"],[1143,1000,"light"],[2048,1100,"dark"]]) {
    await send("Emulation.setDeviceMetricsOverride", {width,height,deviceScaleFactor:1,mobile:false});
    await send("Emulation.setEmulatedMedia", {features:[{name:"prefers-color-scheme",value:theme}]});
    await send("Page.navigate", {url:base+"/"});
    for (const [view,ready,click] of [
      ["首页", ".proj[href='/memory/']", ".proj[href='/memory/']"],
      ["学习页", "a[href='api/archive']", "a[href='api/archive']"],
      ["整理页", "#items article:nth-child(2)", null]
    ]) {
      await wait('!!document.querySelector('+JSON.stringify(ready)+')');
      const style = await ev(`({route:location.pathname, background:getComputedStyle(document.body).backgroundColor, font:getComputedStyle(document.body).fontFamily, overflow:document.documentElement.scrollWidth>innerWidth})`);
      assert.equal(style.overflow,false,view+" "+width);
      assert.equal(style.background,theme==="dark"?"rgb(15, 20, 26)":"rgb(242, 244, 247)");
      measurements.push({view,width,height,theme,...style});
      await shot([width,theme,view].join("-"));
      if(click) await ev('document.querySelector('+JSON.stringify(click)+').click()');
    }
  }
  fs.writeFileSync(path.join(outDir,"v04-visual.json"),JSON.stringify(measurements,null,2));
  await send("Page.navigate", { url: base + "/test/api/archive" });
  await wait("document.querySelectorAll('article section').length===1");
  await ev(
    "document.querySelector('details').open=true;document.querySelector('#root').value=" +
      JSON.stringify(vault) +
      ";document.querySelector('#root').dispatchEvent(new Event('input'));document.querySelector('#bind').click()",
  );
  await wait(
    "!document.querySelector('main').inert && document.querySelector('#backup').textContent.includes('可读写')",
  );
  await ev(
    "document.querySelector('article section input[type=checkbox]').click();document.querySelector('article section label:last-child input').click()",
  );
  await wait("!document.querySelector('main').inert");
  await ev("document.querySelector('#preview').click()");
  await wait("!document.querySelector('#plan').hidden");
  assert.equal(
    fs.readdirSync(path.join(vault, "vibe-learning", "notes")).length,
    0,
  );
  const conflict = path.join(vault, "vibe-learning", "canvases", "test.canvas");
  fs.writeFileSync(conflict, "外部编辑");
  await ev(
    "Array.from(document.querySelectorAll('#plan button')).find(b=>b.textContent==='确认写入').click()",
  );
  await wait("document.activeElement.textContent==='写入冲突'");
  assert.equal(
    fs.readdirSync(path.join(vault, "vibe-learning/notes")).length,
    0,
  );
  await shot("确认前冲突");
  fs.unlinkSync(conflict);
  await ev(
    "Array.from(document.querySelectorAll('#plan button')).find(b=>b.textContent==='重新预览').click()",
  );
  await wait(
    "!!Array.from(document.querySelectorAll('#plan button')).find(b=>b.textContent==='确认写入')",
  );
  fs.writeFileSync(fault, "");
  await ev(
    "Array.from(document.querySelectorAll('#plan button')).find(b=>b.textContent==='确认写入').click()",
  );
  await wait("document.activeElement.textContent==='写入失败'");
  assert.match(
    await ev("document.querySelector('#plan').textContent"),
    /EPERM/,
  );
  await shot("执行日志失败");
  await send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Tab",
    windowsVirtualKeyCode: 9,
  });
  await send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Tab",
    windowsVirtualKeyCode: 9,
  });
  assert.equal(await ev("document.activeElement.textContent"), "继续上次写入");
  await ev("document.activeElement.click()");
  await wait(
    "document.querySelector('#plan').textContent.includes('写入完成')",
  );
  assert.equal(await ev("document.activeElement.textContent"), "写入完成");
  await shot("写入完成");
  console.log("焦点：写入冲突、写入完成", outDir);
  assert.match(
    fs.readFileSync(
      path.join(vault, "vibe-learning", "notes", "测试笔记.md"),
      "utf8",
    ),
    /初始内容/,
  );
  const note = notes(readVault(data))[0],
    md = "缓存的定义来自笔记。";
  const label = "缓存一致性 Cache Invalidation 与写入后的失效策略";
  const diagram = {
    t: "view",
    kind: "draw",
    title: "缓存一致性",
    svg:
      '<svg viewBox="0 0 300 80"><rect x="70" y="10" width="160" height="32"/><text x="150" y="31" font-size="16" text-anchor="middle">' +
      label +
      "</text></svg>",
  };
  const labels = [
    label,
    "缓存一致性 ConcurrentModificationException 的处理",
    "缓存一致性 concurrentmodificationexception 的处理",
  ];
  const diagrams = labels.map((value, i) => ({
    ...diagram,
    svg: diagram.svg
      .replace(label, value)
      .replace("<text ", '<text data-example="' + i + '" '),
  }));
  const blocks = [{ t: "text", md }, ...diagrams];
  const qa = {
    id: "cited",
    q: "缓存是什么？",
    at: new Date().toISOString(),
    blocks,
    citations: finalize(data, blocks, [
      {
        occurrence: 0,
        md,
        text: "初始内容",
        kind: "归纳",
        title: note.title,
        noteId: note.id,
        vaultId: readVault(data).vaultId,
        heading: "测试",
        version: "earlier",
      },
    ]),
  };
  fs.writeFileSync(
    path.join(dir, "data", "qa", "cited.json"),
    JSON.stringify(qa),
  );
  fs.writeFileSync(
    path.join(dir, "data", "qa", "aside.json"),
    JSON.stringify({
      id: "aside",
      q: "选段",
      thread: "note",
      anchor: { qa: "cited", text: "定义", start: 3, end: 5 },
      at: new Date().toISOString(),
      blocks: diagrams,
    }),
  );
  await send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await send("Emulation.setEmulatedMedia", {
    features: [
      {
        name: "prefers-reduced-motion",
        value:
          process.env.VL_TEST_MOTION === "normal" ? "no-preference" : "reduce",
      },
    ],
  });
  await send("Page.navigate", { url: base + "/test/" });
  await wait("!!document.querySelector('[data-source]')");
  for (const action of ["close", "Escape"]) {
    await ev(
      "(()=>{const n=document.querySelector('#qa-cited .a-text p').firstChild,r=document.createRange();r.setStart(n,0);r.setEnd(n,2);getSelection().removeAllRanges();getSelection().addRange(r);document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));})()",
    );
    if (action === "Escape")
      await ev(
        "document.dispatchEvent(new KeyboardEvent('keyup',{key:'Shift',shiftKey:true,bubbles:true}))",
      );
    if (
      action === "Escape" &&
      !(await ev("!document.querySelector('#selbar').hidden"))
    ) {
      await ev(
        "getSelection().removeAllRanges();document.dispatchEvent(new KeyboardEvent('keyup',{key:'Shift'}));const r=document.createRange();const n=document.querySelector('#qa-cited .a-text p').firstChild;r.setStart(n,0);r.setEnd(n,2);getSelection().addRange(r);document.dispatchEvent(new KeyboardEvent('keyup',{key:'Shift'}));",
      );
    }
    await wait("!document.querySelector('#selbar').hidden");
    if (action === "close")
      await ev("document.querySelector('[data-sb=close]').click()");
    else
      await ev(
        "document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))",
      );
    assert.deepEqual(
      await ev(
        "[getSelection().toString(),document.activeElement.className,document.querySelector('#selbar').hidden]",
      ),
      ["缓存", "a", true],
    );
  }
  await ev("document.querySelector('[data-source]').click()");
  await wait(
    "document.querySelector('#modal-body').textContent.includes('初始内容')",
  );
  await ev("document.querySelector('[data-current]').click()");
  await wait(
    "document.querySelector('#modal-title').textContent.includes('当前版本')",
  );
  await ev("document.querySelector('#modal-close').click()");
  assert.equal(
    await ev("document.activeElement.matches('[data-source]')"),
    true,
  );
  const traceRows = fs
    .readFileSync(trace, "utf8")
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  const counts = Object.fromEntries(
    ["col", "citation", "note-current"].map((route) => [
      route,
      traceRows
        .filter((row) => row.url?.split("?")[0].endsWith("/api/" + route))
        .map((row) => path.basename(row.file)),
    ]),
  );
  assert.deepEqual(counts, {
    col: [],
    citation: [],
    "note-current": ["测试笔记.md"],
  });
  console.log("HTTP 读取记录", counts);
  const geometry = [];
  for (const width of [1440, 390]) {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 900,
      deviceScaleFactor: 1,
      mobile: width === 390,
    });
    for (const large of [false, true]) {
      await send("Page.reload");
      await wait("!!document.querySelector('#qa-cited .dw text tspan')");
      if (large) {
        await ev(
          "(()=>{const st=document.createElement('style');st.textContent='.dw svg text{font-size:24px!important}';document.head.append(st);})()",
        );
      }
      await ev("document.querySelector('[data-source]').click()");
      await wait("!!document.querySelector('.source-fragment')");
      await shot("引用展开-"+width);
      await sleep(200);
      for (const [i, expected] of labels.entries())
        for (const selector of [
          `#qa-cited .dw text[data-example="${i}"]`,
          `.card .dw text[data-example="${i}"]`,
        ]) {
          const measure = await ev(
            "(()=>{const e=document.querySelector(" +
              JSON.stringify(selector) +
              "),r=e._layoutOwner.getBoundingClientRect(),b=e.getBoundingClientRect();return {label:e.textContent,node:[r.left,r.top,r.right,r.bottom],text:[b.left,b.top,b.right,b.bottom]}})()",
          );
          geometry.push({ width, large, selector, ...measure });
          assert.equal(measure.label, expected);
          const [l, t, r, b] = measure.node,
            [x, y, z, w] = measure.text;
          assert.ok(
            z > x &&
              x >= l - 0.5 &&
              z <= r + 0.5 &&
              y >= t - 0.5 &&
              w <= b + 0.5,
            JSON.stringify(measure),
          );
        }
      await ev("document.querySelector('#modal-close').click()");
      await ev(
        "document.querySelector('#qa-cited [data-example=\"1\"]').scrollIntoView({block:'center'})",
      );
      await shot("长术语-" + width + "-" + large);
    }
  }
  fs.writeFileSync(
    path.join(outDir, "bounds.json"),
    JSON.stringify(geometry, null, 2),
  );
  await send("Emulation.setTouchEmulationEnabled", { enabled: true });
  async function tap(selector) {
    const pt = await ev(
      "(()=>{const b=document.querySelector(" +
        JSON.stringify(selector) +
        ");b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()",
    );
    await send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [pt],
    });
    await send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  }
  async function inputCase(selector) {
    const key = JSON.stringify(selector);
    const result = await ev(
      "(()=>{const t=document.querySelector(" +
        key +
        ");t.focus();t.value='甲乙';t.setSelectionRange(1,1);const press=init=>t.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,...init}));press({isComposing:true,keyCode:229});press({shiftKey:true});return [t.value,t.selectionStart,t===document.activeElement]})()",
    );
    assert.deepEqual(result, ["甲\n乙", 2, true]);
  }
  async function mockSend() {
    await ev(
      "window.sent=[];const originalFetch=window.fetch;window.fetch=async(url,init)=>{if(String(url).endsWith('api/ask') || String(url).endsWith('api/new')){window.sent.push(JSON.parse(init.body));await new Promise(r=>window.finishSend=r);return new Response('{}',{status:503});}return originalFetch(url,init);};",
    );
  }
  async function sendCase(input, button) {
    for (const mode of ["keyboard", "mouse", "touch"]) {
      const text = mode + " test",
        before = await ev("window.sent.length");
      await ev(
        "(()=>{const t=document.querySelector(" +
          JSON.stringify(input) +
          ");t.value=" +
          JSON.stringify(text) +
          ";t.dispatchEvent(new Event('input',{bubbles:true}));t.focus();t.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,keyCode:229,bubbles:true}));})()",
      );
      assert.equal(await ev("window.sent.length"), before);
      if (mode === "touch") await tap(button);
      else if (mode === "mouse")
        await ev(
          "document.querySelector(" + JSON.stringify(button) + ").click()",
        );
      else
        await ev(
          "document.querySelector(" +
            JSON.stringify(input) +
            ").dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))",
        );
      await wait("window.sent.length===" + (before + 1));
      const posted = await ev("window.sent.at(-1)");
      assert.equal(posted.question || posted.q, text);
      if (input === ".card-input") assert.equal(posted.selection, "定义");
      await ev(
        "document.querySelector(" + JSON.stringify(button) + ")?.click()",
      );
      assert.equal(await ev("window.sent.length"), before + 1);
      await ev("window.finishSend()");
      await wait(
        "!document.querySelector('#pending') && !document.querySelector('#go:disabled')",
      );
    }
  }
  await mockSend();
  await ev("document.querySelector('[data-card-send]').click()");
  await wait("document.activeElement.matches('.card-input')");
  await inputCase(".card-input");
  await sendCase(".card-input", "[data-card-send]");
  await inputCase("#ask-input");
  await tap("#ask-form [data-newline]");
  assert.equal(
    await ev("document.querySelector('#ask-input').value"),
    "甲\n\n乙",
  );
  await sendCase("#ask-input", "#btn-send");
  await send("Page.navigate", { url: base + "/" });
  await wait("!!document.querySelector('#new')");
  await mockSend();
  await inputCase("#q");
  await tap("#new [data-newline]");
  assert.equal(await ev("document.querySelector('#q').value"), "甲\n\n乙");
  await sendCase("#q", "#go");
  console.log("首页和提问框：模拟组词、Shift+Enter 和触摸换行通过");
  console.log("长标签边界", outDir);
  console.log("窄屏、减少动态效果：展开依据、当前全文、关闭后焦点返回通过");
  console.log("浏览器验收通过：设置、选择、预览、确认与写入状态");
} finally {
  server.kill();
  // 让 Chrome 自己关掉子进程，避免 Windows 的配置文件锁遗留。
  if (ws?.readyState === WebSocket.OPEN)
    ws.send(JSON.stringify({ id: 2147483646, method: "Browser.close" }));
  if (p.exitCode === null) {
    const closed = new Promise((r) => p.once("exit", r));
    await Promise.race([closed, new Promise((r) => setTimeout(r, 5000))]);
    if (p.exitCode === null) {
      p.kill();
      await closed;
    }
  }
  ws?.close();
  try {
    fs.rmSync(prof, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 300,
    });
  } catch {
    console.warn("浏览器暂时占用测试目录，可在浏览器退出后清理：" + prof);
  }
}
