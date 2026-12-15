const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {register,parseSrt,parseSrtDetailed}=require("../app/tts.cjs");
test("SRT import preserves times and joins multiline text",()=>{
  assert.deepEqual(parseSrt("1\r\n00:00:01,000 --> 00:00:03,500\r\nA\r\nB\r\n"),[{start:1,end:3.5,text:"A B"}]);
});
test("SRT details accept fractional timestamps and report every malformed block",()=>{
  const blocks=[
    "1\n00:00:01,25 --> 00:00:03.5\n第一句\n第二行",
    "2\n00:60:01,000 --> 01:00:03,000\n无效分钟",
    "00:00:04,000 --> 00:00:05,000\n无编号字幕",
    "4\n00:00:05,000 --> 00:00:06,000\n乱码\uFFFD",
    "5\n00:00:06,000 --> 00:00:06,000\n倒序",
    "6\n00:00:07,000 --> 00:00:08,000\n",
    "7\n00:00:09,000 --> 00:00:10,000 garbage\n异常时间行",
    "8\n00:00:11,000 --> 00:00:12,000\n缺少分段\n9\n00:00:12,000 --> 00:00:13,000\n下一句",
    "损坏段"
  ];
  const text="\uFEFF"+blocks.join("\r\n\r\n");
  const result=parseSrtDetailed(text);
  assert.deepEqual(result.cues,[{start:1.25,end:3.5,text:"第一句 第二行"},{start:4,end:5,text:"无编号字幕"}]);
  assert.deepEqual(result.invalidBlocks,[2,4,5,6,7,8,9]);
  assert.deepEqual(parseSrt(text),result.cues);
  assert.deepEqual(parseSrtDetailed("  \n  "),{cues:[],invalidBlocks:[]});
});
test("SRT import rejects partial files visibly instead of omitting damaged cues",t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"tts-srt-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,"fixture.srt"),handlers=new Map();
  register({directory:dir,handle:(name,fn)=>handlers.set(name,fn),safeStorage:{}});
  fs.writeFileSync(file,"1\n00:00:01,00 --> 00:00:02,00\n有效\n\n2\n损坏时间\n文案");
  assert.throws(()=>handlers.get("tts:drop")(file),/第 2 段.*未导入/);
  fs.writeFileSync(file,"1\n00:00:01,00 --> 00:00:02,00\n有效");
  assert.deepEqual(handlers.get("tts:drop")(file),[{start:1,end:2,text:"有效"}]);
});
test("disabled Azure provider cannot save, query or generate",async ()=>{
  const handlers=new Map();
  register({directory:"",handle:(name,fn)=>handlers.set(name,fn),safeStorage:{},fetcher:()=>{throw new Error("Unexpected network call");}});
  assert.throws(()=>handlers.get("tts:save")({provider:"azure",key:"test"}),/仅支持/);
  await assert.rejects(handlers.get("tts:voices")("azure"),/模型无效/);
  await assert.rejects(handlers.get("tts:generate")({provider:"azure"}),/仅支持/);
});
test("Google models use one key, preserve transcript and return WAV",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"tts-google-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const handlers=new Map(), original=global.fetch;
  t.after(()=>global.fetch=original);
  const pcm=Buffer.from([0,0,1,0]);
  const wav=Buffer.alloc(48);wav.write("RIFF");wav.write("WAVE",8);
  let generated=0;
  global.fetch=async (url,opts)=>{
    assert.equal(opts.headers["x-goog-api-key"],"google-test-key");
    if(opts.method!=="POST")return Response.json({name:"models/gemini-3.8-flash-tts"});
    generated++;
    const body=JSON.parse(opts.body);
    if(url.endsWith("/interactions")){
      assert.equal(body.input[0].content[0].text,"สวัสดี");
      assert.match(body.input[0].content[0].annotations[0].style,/th-TH/);
      return Response.json({steps:[{type:"model_output",content:[{type:"audio",data:wav.toString("base64"),mime_type:"audio/wav"}]}]});
    }
    return Response.json({candidates:[{content:{parts:[{inlineData:{data:pcm.toString("base64"),mimeType:"audio/L16;rate=24000"}}]}}]});
  };
  register({directory:dir,handle:(name,fn)=>handlers.set(name,fn),win:()=>null,safeStorage:{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s)},dialog:{}});
  await handlers.get("tts:save")({provider:"google",key:"google-test-key"});
  assert.equal(handlers.get("tts:config")().googleHasKey,true);
  const voiceOptions=await handlers.get("tts:voices")("google","gemini-3.8-flash-tts");
  assert.equal(voiceOptions.length,8);
  assert.equal(voiceOptions.filter(v=>v.gender==="Female").length,4);
  assert.equal(voiceOptions.filter(v=>v.gender==="Male").length,4);
  assert.deepEqual(handlers.get("tts:google-voices")(),voiceOptions);
  const input={provider:"google",model:"gemini-3.8-flash-tts",locale:"th-TH",voice:"Kore",rate:0,style:"亲切",text:"สวัสดี"};
  assert.deepEqual((await handlers.get("tts:generate")(input)).bytes,wav);
  assert.equal((await handlers.get("tts:generate")(input)).cached,true);
  const pro=await handlers.get("tts:generate")({...input,model:"gemini-2.5-pro-preview-tts"});
  assert.equal(pro.bytes.toString("ascii",0,4),"RIFF");
  assert.deepEqual(pro.bytes.subarray(44),pcm);
  assert.equal(generated,2);
});
test("all eight Google voices have an offline WAV sample without API calls",()=>{
  const handlers=new Map();
  register({directory:"",handle:(name,fn)=>handlers.set(name,fn),safeStorage:{},fetcher:()=>{throw new Error("Offline sample must not call network");}});
  const voices=handlers.get("tts:google-voices")();
  assert.equal(voices.length,8);
  for(const voice of voices){
    const english=handlers.get("tts:sample")("en-US",voice.name);
    assert.equal(english.locale,"en-US");
    assert.ok(english.bytes.length>44);
    const thai=handlers.get("tts:sample")("th-TH",voice.name);
    assert.ok(["en-US","th-TH"].includes(thai.locale));
    assert.ok(thai.bytes.length>44);
  }
  assert.throws(()=>handlers.get("tts:sample")("en-US","../credentials"),/无效/);
});
test("Doubao 3.0 uses independent key, mapped language, native speed and complete PCM stream",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"tts-doubao-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const handlers=new Map();
  let calls=0;
  const response=[
    {event:"ready",session_id:"test"},
    {event:"audio",audio:Buffer.from([1,0]).toString("base64")},
    {event:"audio",audio:Buffer.from([2,0]).toString("base64")},
    {event:"final",is_final:true,reason:"TTS_STREAM_FINAL_REASON_CLOSED"}
  ].map(v=>JSON.stringify(v)).join("\n");
  register({directory:dir,handle:(name,fn)=>handlers.set(name,fn),safeStorage:{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s)},fetcher:async(url,opts)=>{
    calls++;
    assert.match(url,/voice\.cn-beijing\.volces\.com\/api\/v3\/text-to-speech\//);
    assert.equal(opts.headers["X-Api-Key"],"doubao-test-key");
    const body=JSON.parse(opts.body);
    assert.equal(body.language_code,"th");assert.equal(body.voice_settings.speed,1.5);
    assert.equal(body.output_format.format,"pcm");assert.equal(body.output_format.sample_rate,24000);
    return new Response(response);
  }});
  const voices=handlers.get("tts:doubao-voices")();
  assert.equal(voices.filter(v=>v.gender==="Female").length,4);
  assert.equal(voices.filter(v=>v.gender==="Male").length,4);
  for(const voice of voices)assert.ok(handlers.get("tts:sample")("th-TH",voice.name,"doubao").bytes.length>44);
  assert.equal(calls,0);
  await handlers.get("tts:save")({provider:"doubao",key:"doubao-test-key"});
  assert.deepEqual(handlers.get("tts:config")(),{googleHasKey:false,doubaoHasKey:true});
  const input={provider:"doubao",model:"doubao-seed-tts-3.0",locale:"th-TH",voice:voices[0].name,rate:50,text:"สวัสดี"};
  const result=await handlers.get("tts:generate")(input);
  assert.equal(result.bytes.toString("ascii",0,4),"RIFF");
  assert.deepEqual(result.bytes.subarray(44),Buffer.from([1,0,2,0]));
  assert.equal((await handlers.get("tts:generate")(input)).cached,true);
  assert.equal(calls,1);
  const {decodeStream}=require("../app/doubao-tts.cjs");
  assert.throws(()=>decodeStream('{"event":"audio","audio":"AQI="}'),/未完整/);
});
for(const provider of ["google","doubao"]){
  test(provider+" forced regeneration bypasses cache and preserves old audio on failure",async t=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),"tts-force-"));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const handlers=new Map();
    let calls=0,fail=false;
    const instance=register({directory:dir,handle:(name,fn)=>handlers.set(name,fn),safeStorage:{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s)},fetcher:async()=>{
      calls++;
      if(fail)return new Response("",{status:503});
      const pcm=Buffer.from([calls,0]);
      if(provider==="google")return Response.json({steps:[{type:"model_output",content:[{type:"audio",data:pcm.toString("base64"),mime_type:"audio/L16;rate=24000"}]}]});
      return new Response([{event:"audio",audio:pcm.toString("base64")},{event:"final",is_final:true,reason:"TTS_STREAM_FINAL_REASON_CLOSED"}].map(v=>JSON.stringify(v)).join("\n"));
    }});
    handlers.get("tts:save")({provider,key:"fixture-key"});
    const input={provider,model:provider==="google"?"gemini-3.8-flash-tts":"doubao-seed-tts-3.0",locale:"en-US",voice:provider==="google"?"Kore":handlers.get("tts:doubao-voices")()[0].name,rate:0,text:"Hello"};
    const first=await instance.generate(input);
    assert.equal((await instance.generate({...input,force:"true"})).cached,true);
    assert.equal(calls,1);
    const second=await instance.generate({...input,force:true});
    assert.equal(second.cached,false);
    assert.equal(second.id,first.id);
    assert.notDeepEqual(second.bytes,first.bytes);
    fail=true;
    await assert.rejects(instance.generate({...input,force:true}),/HTTP 503/);
    assert.equal(instance.isBusy(),false);
    assert.deepEqual((await instance.generate(input)).bytes,second.bytes);
    assert.equal(calls,3);
  });
  test(provider+" validates candidate key before saving and serializes credential changes",async t=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),"tts-key-"));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const handlers=new Map(),seen=[];
    let release,blocked=false,fail=false,encryptionFails=false;
    const instance=register({directory:dir,handle:(name,fn)=>handlers.set(name,fn),safeStorage:{isEncryptionAvailable:()=>true,encryptString:s=>{if(encryptionFails)throw Error("Cannot encrypt "+s);return Buffer.from(s);}},fetcher:async(url,options)=>{
      const key=options.headers[provider==="google"?"x-goog-api-key":"X-Api-Key"];
      seen.push(key);
      if(blocked)await new Promise(resolve=>{release=resolve;});
      if(fail){
        if(provider==="google")return Response.json({error:{details:[{"@type":"QuotaFailure",violations:[{quotaId:key}]}]}},{status:429});
        return Response.json({error:{message:key}},{status:500});
      }
      if(provider==="google")return Response.json({name:url});
      return new Response('{"event":"audio","audio":"AQA="}\n{"event":"final","is_final":true,"reason":"TTS_STREAM_FINAL_REASON_CLOSED"}');
    }});
    handlers.get("tts:save")({provider,key:"old-fixture-key"});
    const file=path.join(dir,provider+"-tts.json"),before=fs.readFileSync(file);
    fail=true;blocked=true;
    const pending=handlers.get("tts:test-save")({provider,key:"candidate-fixture-key"});
    assert.equal(instance.isBusy(),true);
    assert.throws(()=>handlers.get("tts:save")({provider,key:"another-key"}),/正在处理/);
    await assert.rejects(handlers.get("tts:test-save")({provider,key:"another-key"}),/正在处理/);
    await assert.rejects(handlers.get("tts:check")(provider),/正在处理/);
    blocked=false;release();
    await assert.rejects(pending,error=>!error.message.includes("candidate-fixture-key")&&/已隐藏/.test(error.message));
    assert.equal(instance.isBusy(),false);
    assert.deepEqual(fs.readFileSync(file),before);
    fail=false;
    await handlers.get("tts:check")(provider);
    assert.equal(seen.at(-1),"old-fixture-key");
    encryptionFails=true;
    await assert.rejects(handlers.get("tts:test-save")({provider,key:"candidate-fixture-key"}),error=>!error.message.includes("candidate-fixture-key"));
    assert.deepEqual(fs.readFileSync(file),before);
    encryptionFails=false;
    const result=await handlers.get("tts:test-save")({provider,key:"candidate-fixture-key"});
    assert.equal(result[provider+"HasKey"],true);
    assert.notDeepEqual(fs.readFileSync(file),before);
    await handlers.get("tts:check")(provider);
    assert.equal(seen.at(-1),"candidate-fixture-key");
    await assert.rejects(handlers.get("tts:test-save")({provider,key:"bad key"}),/格式无效/);
  });
}
test("single-clip UI invalidates changed settings, explicitly regenerates and exposes failures",async()=>{
  const vm=require("node:vm"),elements=new Map(),requests=[];
  const element=id=>{
    if(elements.has(id))return elements.get(id);
    const value={id,value:"",disabled:false,dataset:{},textContent:"",classList:{contains:()=>false},pause(){},load(){},removeAttribute(name){delete this[name];},addEventListener(){},querySelectorAll(){return [];},replaceChildren(...items){this.children=items;if(items[0]?.value)this.value=items[0].value;}};
    elements.set(id,value);return value;
  };
  element("ttsModel").value="gemini-3.8-flash-tts";
  element("ttsRate").value="0";
  const api={googleVoices:async()=>[{name:"Kore",label:"Kore"}],config:async()=>({googleHasKey:true}),generate:async input=>{requests.push(input);return {id:"fixture-audio",bytes:Buffer.from([1,0]),characters:5};},testSave:async()=>{throw Error("候选密钥无效，原密钥已保留");},import:async()=>{throw Error("字幕第 2 段格式或编码异常，未导入。");}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../ui/tts.js"),"utf8"),{window:{eraser:{tts:api}},document:{getElementById:element,querySelectorAll:()=>[{},{},{}]},Option:function(label,value){this.label=label;this.value=value;},URL:{createObjectURL:()=>"blob:fixture",revokeObjectURL(){}},Blob});
  await new Promise(resolve=>setImmediate(resolve));
  element("ttsText").value="Hello";
  await element("ttsGenerate").onclick();
  assert.equal(requests.at(-1).force,false);
  assert.equal(element("ttsView").dataset.status,"completed");
  assert.equal(element("ttsExport").disabled,false);
  assert.equal(element("ttsGenerate").textContent,"重新生成配音");
  await element("ttsGenerate").onclick();
  assert.equal(requests.at(-1).force,true);
  for(const [id,event] of [["ttsLanguage","onchange"],["ttsVoice","onchange"],["ttsRate","oninput"],["ttsStyle","oninput"],["ttsText","oninput"]]){
    element(id)[event]();
    assert.equal(element("ttsExport").disabled,true);
    assert.equal(element("ttsAudio").src,undefined);
    assert.match(element("ttsStatus").textContent,/重新生成/);
    assert.equal(element("ttsView").dataset.status,"idle");
    await element("ttsGenerate").onclick();
  }
  await element("ttsImport").onclick();
  assert.match(element("ttsStatus").textContent,/第 2 段/);
  assert.equal(element("ttsView").dataset.status,"error");
  for(const [button,key,message] of [["ttsConnect","ttsKey","ttsConnectionStatus"],["doubaoConnect","doubaoKey","doubaoConnectionStatus"]]){
    const placeholder=element(key).placeholder;
    element(key).value="candidate-fixture-key";
    await element(button).onclick();
    assert.equal(element(message).dataset.kind,"error");
    assert.equal(element(key).value,"candidate-fixture-key");
    assert.equal(element(key).placeholder,placeholder);
  }
});
