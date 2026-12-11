const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {register,parseSrt}=require("../app/tts.cjs");
test("SRT import preserves times and joins multiline text",()=>{
  assert.deepEqual(parseSrt("1\r\n00:00:01,000 --> 00:00:03,500\r\nA\r\nB\r\n"),[{start:1,end:3.5,text:"A B"}]);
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
