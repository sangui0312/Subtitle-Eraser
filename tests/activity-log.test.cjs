"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {ActivityLog}=require("../app/activity-log.cjs");
const {activityEvents}=require("../app/activity-events.cjs");
function setup(t,limit){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"activity-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return new ActivityLog(dir,limit);
}
test("filter, paginate, redact before storage and export without overwriting",async t=>{
  const log=setup(t);
  for(let i=0;i<111;i++)log.write("软件运行","info","启动 "+i);
  log.write("商品视频处理","error","测试","Authorization: Bearer test-sensitive-value\nhttps://example.invalid/private");
  const restored=new ActivityLog(path.dirname(log.dir));
  assert.equal((await restored.query({offset:100})).rows.length,12);
  assert.equal((await restored.query({from:Date.now()+5000})).count,0);
  const file=path.join(log.dir,"user.txt");
  assert.equal(await restored.export(file,{level:"error",keyword:"测试"}),1);
  await assert.rejects(restored.export(file,{}),{code:"EEXIST"});
  for(const f of fs.readdirSync(log.dir))assert.doesNotMatch(fs.readFileSync(path.join(log.dir,f),"utf8"),/test-sensitive|example.invalid/);
  restored.clear();assert.deepEqual(fs.readdirSync(log.dir),["user.txt"]);
});
test("bounded logs expire and clear only owned files",async t=>{
  const log=setup(t,4096);
  const old=path.join(log.dir,(Date.now()-15*86400000)+"-"+require("node:crypto").randomUUID()+".jsonl");
  fs.writeFileSync(old,"expired");
  for(let i=0;i<200;i++)log.write("软件运行","info","启动 "+i,"v1.4.1");
  assert.ok(!fs.existsSync(old));
  assert.ok(log.files().reduce((s,n)=>s+fs.statSync(path.join(log.dir,n)).size,0)<=4096);
  assert.ok((await log.query({keyword:"启动 199"})).count);
});
test("five tools log only selected metadata and report failures",async t=>{
  const log=setup(t),events=activityEvents(log),context={product:()=>"样片.mp4",dub:()=>"翻译.mp4"};
  const tasks=["subtitle","enhance"].map(kind=>({kind,id:kind,name:kind,state:"uploading",options:{version:"fast",rects:[{}]}}));
  events.tasks(tasks);events.tasks(tasks);
  await events.run("tts:generate",[{model:"modelA",voice:"Kore",text:"private-text",key:"sensitive"}],async()=>({bytes:"secret-audio"}),context);
  await events.run("dub:script",[{text:"private-script"}],async()=>({}),context);
  await assert.rejects(events.run("dub:review",[],async()=>{throw Error("HTTP 429 private-error");},context));
  await assert.rejects(events.run("product:preview",[{id:"sample",box:[0,0,1,1]}],async()=>{throw Error("OpenCV private-error");},context));
  const {rows}=await log.query();
  assert.equal(new Set(rows.map(r=>r.tool)).size,5);
  assert.equal(rows.filter(r=>r.title==="上传中").length,2);
  assert.equal(rows.filter(r=>r.level==="error").length,2);
  assert.doesNotMatch(JSON.stringify(rows),/private-|sensitive|secret-audio/);
  assert.match(JSON.stringify(rows),/Kore/);
});
