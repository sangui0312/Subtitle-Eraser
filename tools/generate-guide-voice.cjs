"use strict";
// Development only. Render the published tutorial copy, never project or user text.
const {app,net,safeStorage}=require("electron");
const path=require("node:path"),fs=require("node:fs"),vm=require("node:vm");
const {createHash}=require("node:crypto"),{execFileSync}=require("node:child_process");
const root=path.resolve(__dirname,".."),dir=path.join(root,"app/guide-voice");
const directory=path.join(root,"validation/tts-test-profile");
const {register}=require("../app/tts.cjs");
const models=["gemini-3.8-flash-tts","gemini-2.5-pro-preview-tts"];
const model=process.env.GUIDE_VOICE_MODEL||models[0],voice="Aoede",locale="zh-CN",rate=-5;
if(!models.includes(model))throw Error("unsupported guide voice model");
const style="标准普通话，耐心亲切的女性软件培训老师，语速略慢，清晰自然，突出按钮名称。只读原文，不加开场白或解释。";
const windowData={};
const fake={window:windowData,document:{getElementById:()=>({cloneNode:()=>null})}};
for(const name of ["guide-scenes.js","guide-topics.js"]){
  const file=path.join(root,"ui",name);
  if(fs.existsSync(file))vm.runInNewContext(fs.readFileSync(file,"utf8"),fake);
}
const phrases=new Map();
for(const l of windowData.guideScenes.lessons)l.steps.forEach(([,title,body],i)=>phrases.set(l.id+"-"+i,title+"。"+body));
for(const t of windowData.guideTopics||[])phrases.set("help-"+t.id,t.title+"。"+t.body);
const hash=(text,modelName=model)=>createHash("sha256").update(JSON.stringify({model:modelName,voice,locale,rate,style,text})).digest("hex").slice(0,24);
// Model-specific hashes preserve original recordings. Prefer the original model's clip when present.
const availableKey=text=>models.map(m=>hash(text,m)).find(key=>fs.existsSync(path.join(dir,key+".ogg")));
app.setPath("userData",directory);
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  const handlers=new Map();
  const client=()=>register({directory,safeStorage,handle:(k,h)=>handlers.set(k,h),fetcher:(url,opt)=>net.fetch(url,opt)});
  const first=client();
  const check=process.argv.includes("--check");
  if(!check&&!handlers.get("tts:config")().googleHasKey)throw Error("credential unavailable");
  fs.mkdirSync(dir,{recursive:true});
  const result={},seen=new Set();
  let generated=0,missing=0;
  const pending=new Map();
  for(const [id,text] of phrases){
    const key=hash(text);
    if(!pending.has(key))pending.set(key,[id,text]);
    result[id]=key;
  }
  const jobs=pending.values();
  let stopped=false,backoff=0;
  async function work({generate}){
  for(const [id,text] of jobs){
    if(stopped)return;
    const existing=availableKey(text),key=existing||hash(text),file=path.join(dir,key+".ogg");
    if(!existing){
      if(check||process.argv.includes("--one")&&generated){missing++;continue;}
      let response;
      for(let attempt=0;!response;attempt++){
        while(backoff>Date.now())await new Promise(r=>setTimeout(r,backoff-Date.now()));
        if(stopped)return;
        try{response=await generate({model,voice,locale,rate,style,provider:"google",text});}
        catch(e){
          if(attempt>=4||!/HTTP (429|50[0234])/.test(e.message)||/PerDay|per.day|daily|RequestsPerDay/i.test(e.message)){stopped=true;console.error(e.message);throw e;}
          console.log("Waiting after",e.message);
          backoff=Date.now()+Math.min(120000,(attempt+1)*35000);
        }
      }
      const data=execFileSync(path.join(root,"build/ffmpeg/ffmpeg.exe"),["-v","error","-i","pipe:0","-vn","-c:a","libopus","-b:a","48k","-f","ogg","pipe:1"],{input:response.bytes,windowsHide:true,maxBuffer:4*1024*1024});
      if(data.length<2000||data.toString("ascii",0,4)!=="OggS")throw Error("invalid clip");
      fs.writeFileSync(file,data);generated++;console.log("Saved",id,generated,model);
    }
    seen.add(key);result[id]=key;
  }
  }
  const threads=check||process.argv.includes("--one")?1:Math.max(1,Math.min(3,Number(process.env.GUIDE_VOICE_JOBS)||1));
  let failed;
  try{await Promise.all(Array.from({length:threads},(_,i)=>work(i?client():first)));}catch(e){failed=e;}
  const cached=Object.fromEntries([...phrases].map(([id,text])=>[id,availableKey(text)]).filter(([,key])=>!!key));
  const manifest="window.guideVoice="+JSON.stringify(cached,null,2)+";\n";
  if(!check&&!process.argv.includes("--one"))fs.writeFileSync(path.join(root,"ui/guide-voice.js"),manifest);
  console.log({steps:phrases.size,clips:new Set(Object.values(cached)).size,generated,missing:phrases.size-Object.keys(cached).length});
  app.exit(failed||check&&missing?1:0);
}).catch(e=>{console.error("Generation stopped:",e.message.match(/HTTP \d{3}|credential unavailable|invalid clip|没有返回音频|请求失败|无法连接|网络请求失败/)?.[0]||e.name);app.exit(1);});
