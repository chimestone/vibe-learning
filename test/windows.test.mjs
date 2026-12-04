// 真正启动后台服务，用 npm shim 形态的本地替身验证流式问答，不消耗模型额度。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { claudeCommand, findBrowser, claudeEnvironment } from '../platform.mjs';

// 服务重启后不复用上一个进程留下的 HTTP keep-alive 连接。
const request = (url, options = {}) => fetch(url, { ...options, headers: { Connection:'close', ...options.headers } });

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
test('Windows: 安装、中文空格路径、后台启停、流式问答和持久化', { skip: process.platform !== 'win32', timeout: 60000 }, async () => {
  const work = path.join(here, 'work');
  fs.mkdirSync(work, { recursive: true });
  const temp = fs.mkdtempSync(path.join(work, 'Windows 中文 path-'));
  const data = path.join(temp, 'data');
  const mock = path.join(temp, 'cli with spaces');
  const config = path.join(temp,'config');
  fs.mkdirSync(config, { recursive:true });
  fs.writeFileSync(path.join(config,'settings.json'), '\ufeff' + JSON.stringify({env:{ANTHROPIC_AUTH_TOKEN:'test-only', ANTHROPIC_BASE_URL:'https://example.invalid', UNSAFE_UNRELATED_ENV:'do-not-inherit'}}));
  const isolatedEnv = claudeEnvironment({CLAUDE_CONFIG_DIR:config, ANTHROPIC_AUTH_TOKEN:'process-wins'});
  assert.equal(isolatedEnv.ANTHROPIC_AUTH_TOKEN,'process-wins');
  assert.equal(isolatedEnv.ANTHROPIC_BASE_URL,'https://example.invalid');
  assert.equal(isolatedEnv.UNSAFE_UNRELATED_ENV, undefined);
  const cli = path.join(mock, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
  fs.mkdirSync(path.dirname(cli), { recursive: true });
  const shim = path.join(mock, 'claude.cmd');
  fs.writeFileSync(shim, '@echo off\r\n');
  fs.writeFileSync(cli, `
    const fs = require('node:fs');
    if (process.argv.includes('--version')) { console.log('mock'); process.exit(); }
    if (process.argv.includes('--help')) { console.log('--setting-sources --disable-slash-commands --settings'); process.exit(); }
    if (process.argv.includes('auth')) { console.log('{"loggedIn":true}'); process.exit(); }
    let p=''; process.stdin.setEncoding('utf8'); process.stdin.on('data', s=>p+=s);
    process.stdin.on('end', ()=>{
      if (!process.argv.includes('--disable-slash-commands')) process.exit(2);
      const settings = JSON.parse(process.argv[process.argv.indexOf('--settings')+1]);
      if (!settings.disableAllHooks || settings.autoMemoryEnabled !== false || settings.claudeMdExcludes[0] !== '**') process.exit(2);
      if (p === 'wait') { fs.writeFileSync('running-pid',String(process.pid)); setTimeout(()=>{},60000); return; }
      const answer = p.includes('把资料拆成独立概念提议') ? JSON.stringify([{title:'缓存',content:'缓存保存常用数据。',intent:'新概念',action:'新建',reason:'独立概念'}])
        : p.includes('以下笔记片段仅为参考资料') ? JSON.stringify({t:'text',md:'旧笔记介绍了缓存。',sources:[{id:'s1',kind:'归纳'}]})
        : p === 'Windows smoke' ? '中文流式回答 & % " test' : JSON.stringify({title:'Windows 测试', scope:'测试', brief:'本地替身', starters:['为什么？']});
      console.log(JSON.stringify({type:'stream_event', event:{type:'content_block_delta',delta:{type:'text_delta',text:answer}}}));
      console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,result:answer}));
    });
  `);
  assert.equal(claudeCommand({ VIBE_LEARNING_CLAUDE: shim }).file, process.execPath);
  assert.deepEqual(claudeCommand({ VIBE_LEARNING_CLAUDE: shim }).args, [cli]);
  assert.throws(() => claudeCommand({ VIBE_LEARNING_CLAUDE: path.join(temp, 'missing.exe') }), /找不到/);
  assert.ok(findBrowser(), '安装 Chrome/Edge 后再跑检查');
  const probe = net.createServer();
  await new Promise(r => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await new Promise(r => probe.close(r));
  const env = { ...process.env, VIBE_LEARNING_HOME: data, VIBE_LEARNING_PORT: String(port), VIBE_LEARNING_NO_OPEN: '1', VIBE_LEARNING_CLAUDE: shim, VIBE_LEARNING_APP_DIR: path.join(temp, 'launcher'), VIBE_LEARNING_DESKTOP: '' };
  const command = (...args) => execFileSync(process.execPath, args, { cwd: here, env, windowsHide: true, encoding: 'utf8', timeout: 25000 });
  const base = 'http://127.0.0.1:' + port;
  const headers = { Origin: base, 'Content-Type': 'application/json' };
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(here,'install.ps1'), '-NoOpen'], { env, windowsHide:true, encoding:'utf8', timeout:25000 });
    const launcher = path.join(env.VIBE_LEARNING_APP_DIR, 'Start Vibe Learning.ps1');
    assert.equal(fs.readFileSync(launcher).subarray(0,3).toString('hex'), 'efbbbf');
    assert.ok(fs.existsSync(path.join(env.VIBE_LEARNING_APP_DIR, 'Vibe Learning.lnk')));
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', launcher], { env, windowsHide:true, timeout:10000 });
    let ready = false;
    for (let i=0;i<100;i++) {
      try { ready = (await request(base + '/__vl')).ok; if (ready) break; } catch {}
      await new Promise(r=>setTimeout(r,100));
    }
    assert.ok(ready, '双击入口启动服务');
    const first = await (await request(base + '/__vl')).json();
    command('serve.mjs');
    assert.equal((await (await request(base + '/__vl')).json()).pid, first.pid, '重复启动复用服务');
    assert.match(await (await request(base)).text(), /Vibe Learning/);
    assert.equal((await request(base + '/_vendor/marked.min.js')).status, 200);
    assert.equal((await request(base + '/api/new', {method:'POST', headers:{...headers, Origin:'https://invalid.example'}, body:'{}'})).status, 403);
    const created = await request(base + '/api/new', { method: 'POST', headers, body: JSON.stringify({q:'中文问题'}) });
    assert.equal(created.status, 200);
    const {slug} = await created.json();
    const page = await request(base + '/' + slug + '/');
    assert.equal(page.status, 200);
    const result = await request(base + '/' + slug + '/api/ask', { method:'POST', headers, body:JSON.stringify({tools:false, turns:[{role:'user',content:'Windows smoke'}]}) });
    const chunks = (await result.text()).trim().split('\n').map(s=>JSON.parse(s));
    assert.equal(chunks[0].delta, '中文流式回答 & % " test');
    assert.equal(chunks.at(-1).done, true);
    const payload = { q:'中文', at:new Date().toISOString(), blocks:[{t:'text',md:'持久化'}] };
    const saved = await (await request(base + '/' + slug + '/api/add?col=qa', {method:'POST',headers,body:JSON.stringify(payload)})).json();
    assert.equal(JSON.parse(fs.readFileSync(path.join(data,slug,'data','qa',saved.id+'.json'),'utf8')).q,'中文');
    const api = async (name, body, method=body?'POST':'GET') => {
      const url = name.startsWith('/')?base+name:base+'/'+slug+'/api/'+name;
      const response = await request(url,{method,headers,body:body?JSON.stringify(body):undefined});
      assert.ok(response.ok,name+' '+response.status);
      return response.json();
    };
    const libraryDir=path.join(temp,'笔记库');fs.mkdirSync(libraryDir);
    await api('/api/vault',{root:libraryDir,confirm:true,retrieval:true});
    assert.match(await (await request(base+'/'+slug+'/api/archive')).text(),/确认写入/);
    await api('archive-enroll',{enabled:true});
    await api('archive-analyze',{id:saved.id});
    let proposal;
    for(let attempt=0;attempt<100 && !proposal;attempt++){
      proposal=(await api('archive-items')).items[0].proposals[0];
      if(!proposal)await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.ok(proposal,'候选已分析');
    const plan=await api('archive-preview',{refs:[{id:proposal.id,version:proposal.version}]});
    await api('archive-commit',{id:plan.id});
    const answer=await request(base+'/'+slug+'/api/ask',{method:'POST',headers,body:JSON.stringify({tools:false,qaId:'cited',question:'缓存',turns:[{content:'缓存是什么'}]})});
    const last=JSON.parse((await answer.text()).trim().split('\n').at(-1));
    assert.ok(last.receipt);
    await api('doc?path=qa/cited',{id:'cited',q:'缓存',receipt:last.receipt,blocks:[JSON.parse(last.text)],citations:[{snapshotId:'forged'}]},'PUT');
    const cited=(await api('doc?path=qa/cited')).data;
    assert.equal(cited.citations.length,1);
    assert.notEqual(cited.citations[0].snapshotId,'forged');
    assert.ok(!Object.hasOwn(cited.citations[0],'text'));
    assert.equal((await api('citation?qaId=cited&number=1')).kind,'归纳');
    assert.match((await api('note-current?qaId=cited&number=1')).text,/缓存保存常用数据/);
    command('serve.mjs', 'stop');
    command('serve.mjs');
    assert.equal((await (await request(base + '/api/home')).json()).topics.length, 1);
    // 源文件更新时，打开入口能识别并重启后台服务。
    const platform = path.join(here, 'platform.mjs');
    const before = fs.statSync(platform);
    try {
      fs.utimesSync(platform, before.atime, new Date(Date.now() + 1000));
      const pid = (await (await request(base + '/__vl')).json()).pid;
      command('serve.mjs');
      assert.notEqual((await (await request(base + '/__vl')).json()).pid, pid);
    } finally { fs.utimesSync(platform, before.atime, before.mtime); }
    const pending = request(base+'/'+slug+'/api/ask', {method:'POST',headers,body:JSON.stringify({tools:false, turns:[{role:'user',content:'wait'}]})}).then(r=>r.text()).catch(()=>null);
    const pidFile = path.join(data,slug,'running-pid');
    for (let i=0;i<100 && !fs.existsSync(pidFile);i++) await new Promise(r=>setTimeout(r,50));
    assert.ok(fs.existsSync(pidFile));
    const agentPid = Number(fs.readFileSync(pidFile,'utf8'));
    command('serve.mjs', 'stop');
    await pending;
    assert.throws(()=>process.kill(agentPid,0), '停止服务时取消正在进行的 AI 请求');
  } finally {
    command('serve.mjs', 'stop');
    // 只删除本测试新建且位于 work/ 下的绝对目录。
    assert.ok(path.resolve(temp).startsWith(path.resolve(work) + path.sep));
    fs.rmSync(temp, { recursive:true, force:true, maxRetries:10, retryDelay:200 });
  }
});
