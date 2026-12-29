"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { writeJSON } = require("./store.cjs");
const doubao=require("./doubao-tts.cjs");
const locales = ["zh-CN","zh-TW","zh-HK","th-TH","id-ID","vi-VN","es-ES","es-MX","pt-BR","pt-PT","en-US","en-GB","ms-MY"];
const googleModels = ["gemini-3.8-flash-tts", "gemini-2.5-pro-preview-tts"];
const {voices:googleVoiceDetails, samples:sampleTexts, model:sampleModel} = require("./tts-samples.cjs");
const googleVoices = Object.keys(googleVoiceDetails);
const googleVoiceOptions = () => googleVoices.map(name=>({name,label:name+" · "+googleVoiceDetails[name].description,locale:"",gender:googleVoiceDetails[name].gender}));
function pcmToWav(pcm, sampleRate = 24000) {
  if (!pcm.length || pcm.length % 2) throw new Error("无效的 PCM 音频。");
  const header = Buffer.alloc(44);
  header.write("RIFF"); header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8); header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
function parseSrtDetailed(text) {
  const cues=[],invalidBlocks=[];
  const source=String(text).replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n").trim();
  if(!source)return {cues,invalidBlocks};
  const time=s=>{
    const [h,m,sec,ms]=s.split(/[:,.]/);
    return Number(h)*3600+Number(m)*60+Number(sec)+Number(ms.padEnd(3,"0"))/1000;
  };
  source.split(/\n[\t ]*\n+/).forEach((block,index)=>{
    const lines=block.split("\n").map(line=>line.trim());
    const i=/^\d+$/.test(lines[0])?1:0;
    const match=lines[i]?.match(/^(\d{1,}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,}:\d{2}:\d{2}[,.]\d{1,3})(?:\s+X1:\d+\s+X2:\d+\s+Y1:\d+\s+Y2:\d+)?$/);
    const content=lines.slice(i+1).join(" ").trim();
    const broken=/[\uFFFD\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(block)||lines.slice(i+1).some(line=>line.includes("-->"));
    const validTimes=match&&[match[1],match[2]].every(value=>value.split(/[:,.]/).slice(1,3).every(part=>Number(part)<60));
    if(!validTimes||broken||!content){invalidBlocks.push(index+1);return;}
    const start=time(match[1]),end=time(match[2]);
    if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start){invalidBlocks.push(index+1);return;}
    cues.push({start,end,text:content});
  });
  return {cues,invalidBlocks};
}
function parseSrt(text) { return parseSrtDetailed(text).cues; }
function register({handle,dialog,win,safeStorage,directory,fetcher = fetch}) {
  const googleFile = path.join(directory,"google-tts.json");
  const doubaoFile = path.join(directory,"doubao-tts.json");
  const cache = new Map();
  let googleKey = "",doubaoKey="";
  try {
    const saved = JSON.parse(fs.readFileSync(googleFile,"utf8"));
    googleKey = safeStorage.decryptString(Buffer.from(saved.encrypted,"base64"));
  } catch {}
  try{
    const saved=JSON.parse(fs.readFileSync(doubaoFile,"utf8"));
    doubaoKey=safeStorage.decryptString(Buffer.from(saved.encrypted,"base64"));
  }catch{}
  let busy = false;
  const publicConfig = () => ({googleHasKey:!!googleKey,doubaoHasKey:!!doubaoKey});
  async function googleRequest(endpoint, options = {}, key = googleKey) {
    if (!key) throw new Error("请先配置 Google API Key。");
    let response;
    try {
      response = await fetcher("https://generativelanguage.googleapis.com/v1beta/" + endpoint, {
        ...options, headers: {"x-goog-api-key":key,...options.headers}, signal:AbortSignal.timeout(options.method==="POST"?120000:15000)
      });
    } catch (error) {
      throw new Error(error.name==="TimeoutError"||error.name==="AbortError"?"Google 连接超时，请检查网络或系统代理。":"无法连接 Google，请检查网络或系统代理。");
    }
    if (!response.ok) {
      if (response.status===429) {
        const info=await response.json().catch(()=>({}));
        const details=info.error?.details||[];
        const violations=details.filter(item=>item["@type"]?.endsWith("QuotaFailure")).flatMap(item=>item.violations||[]);
        const quota=violations.map(item=>item.quotaId||item.quotaMetric||"").filter(Boolean).join(", ");
        const wait=details.find(item=>item["@type"]?.endsWith("RetryInfo"))?.retryDelay||"";
        throw new Error(("Google 请求失败（HTTP 429）。"+(quota?"额度限制："+quota+"。":"请检查计费和额度。")+(wait?"建议重试间隔："+wait+"。":"")).replaceAll(key,"[已隐藏]"));
      }
      const messages={400:"请检查 API Key 或请求参数。",401:"API Key 无效。",403:"请检查 API Key 的项目权限、服务地区与 API 限制。",404:"当前模型不可用，请切换另一个模型。",429:"配额已用尽，请检查计费和额度。"};
      throw new Error("Google 请求失败（HTTP "+response.status+"）。"+(messages[response.status]||"请稍后重试。"));
    }
    return response.json();
  }
  handle("tts:config",publicConfig);
  handle("tts:google-voices",googleVoiceOptions);
  handle("tts:doubao-voices",()=>doubao.voices);
  handle("tts:sample",(locale,voice,provider="google")=>{
    if(provider==="doubao"){
      const selected=doubao.voices.find(v=>v.name===voice);
      if(!selected||!Object.hasOwn(sampleTexts,locale))throw Error("无效的试听音色。");
      const bytes=fs.readFileSync(path.join(__dirname,"doubao-samples",voice+".wav"));
      if(bytes.length<=44||bytes.toString("ascii",0,4)!=="RIFF"||bytes.toString("ascii",8,12)!=="WAVE")throw Error("豆包试听文件无效。");
      return {bytes,locale:selected.sampleLocale,model:doubao.model};
    }
    if (!Object.hasOwn(sampleTexts,locale)||!Object.hasOwn(googleVoiceDetails,voice)) throw new Error("无效的试听音色。");
    const directory=path.join(__dirname,"tts-samples");
    const requested=path.join(directory,locale+"-"+voice+".wav");
    const source=fs.existsSync(requested)?locale:"en-US";
    const file=path.join(directory,source+"-"+voice+".wav");
    if(!fs.existsSync(file)) throw new Error("此音色的内置试听尚未准备好。");
    const bytes=fs.readFileSync(file);
    if(bytes.length<=44||bytes.toString("ascii",0,4)!=="RIFF"||bytes.toString("ascii",8,12)!=="WAVE")throw new Error("内置试听文件无效。");
    return {bytes,locale:source,model:sampleModel};
  });
  function keyInput(input) {
    if (!["google","doubao"].includes(input?.provider)) throw new Error("仅支持 Google 或豆包配音。");
    const current=input.provider==="doubao"?doubaoKey:googleKey;
    if(input.key!=null&&typeof input.key!=="string")throw new Error("API Key 格式无效。");
    const key=(input.key||"").trim()||current;
    if (!key || key.length>4096 || /\s/.test(key)) throw new Error("API Key 格式无效。");
    if (!safeStorage.isEncryptionAvailable()) throw new Error("无法使用 Windows 加密存储。");
    return {provider:input.provider,key,current};
  }
  function saveKey({provider,key,current}) {
    writeJSON(provider==="doubao"?doubaoFile:googleFile,{encrypted:safeStorage.encryptString(key).toString("base64")});
    if(current!==key)cache.clear();
    if(provider==="doubao")doubaoKey=key;else googleKey=key;
    return publicConfig();
  }
  async function checkKey(provider,key) {
    if(provider==="doubao")await doubao.synthesize(fetcher,key,{locale:"zh-TW",voice:doubao.voices[0].name,text:"你好",rate:0,style:""});
    else for(const model of ["gemini-3.5-transcribe","gemini-3.5-flash-lite","gemini-3.8-flash-tts"])await googleRequest("models/"+model,{},key);
    return true;
  }
  handle("tts:save",input => {
    if(busy)throw new Error("正在处理配音请求，请稍后重试。");
    return saveKey(keyInput(input));
  });
  handle("tts:test-save",async input=>{
    if(busy)throw new Error("正在处理配音请求，请稍后重试。");
    const candidate=keyInput(input);
    busy=true;
    try{
      await checkKey(candidate.provider,candidate.key);
      return saveKey(candidate);
    }catch(error){
      let message=String(error.message||"密钥验证或保存失败，请重试。");
      for(const key of [candidate.key,candidate.current].filter(Boolean))message=message.replaceAll(key,"[已隐藏]");
      throw new Error(message);
    }finally{busy=false;}
  });
  handle("tts:voices",async (provider,model) => {
    if (provider !== "google" || !googleModels.includes(model)) throw new Error("模型无效。");
    await googleRequest("models/"+model);
    return googleVoiceOptions();
  });
  function readSubtitle(f) {
    if (typeof f !== "string" || path.extname(f).toLowerCase() !== ".srt") throw new Error("请选择 SRT 字幕文件。");
    if(fs.statSync(f).size>2*1024*1024)throw new Error("字幕文件过大。");
    const {cues,invalidBlocks}=parseSrtDetailed(fs.readFileSync(f,"utf8"));
    if(invalidBlocks.length)throw new Error("字幕第 "+invalidBlocks.join("、")+" 段格式或编码异常，未导入。请检查时间、文本和 UTF-8 编码后重试。");
    if(!cues.length)throw new Error("未读取到有效字幕，请检查 SRT 格式和 UTF-8 编码。");
    return cues;
  }
  handle("tts:check",async(provider="google")=>{
    if(!["google","doubao"].includes(provider))throw new Error("仅支持 Google 或豆包配音。");
    if(busy)throw new Error("正在处理配音请求，请稍后重试。");
    busy=true;
    try{return await checkKey(provider,provider==="doubao"?doubaoKey:googleKey);}finally{busy=false;}
  });
  handle("tts:import",async () => {
    const result=await dialog.showOpenDialog(win(),{properties:["openFile"],filters:[{name:"SRT字幕",extensions:["srt"]}]});
    if(result.canceled)return null;
    return readSubtitle(result.filePaths[0]);
  });
  handle("tts:drop",readSubtitle);
  const generate = async input => {
    const text=String(input.text||"").trim(), rate=Number(input.rate);
    if (input.provider === "doubao"){
      const {model,locale,voice}=input,style=String(input.style||"").trim();
      if(!text||text.length>3000||model!==doubao.model||!locales.includes(locale)||!doubao.voices.some(v=>v.name===voice)||style.length>500||!Number.isFinite(rate)||rate< -50||rate>100)throw Error("请检查豆包的文案、音色和语速。");
      if(busy)throw Error("正在生成音频。");
      const id=createHash("sha256").update(JSON.stringify(["doubao",model,locale,voice,rate,style,text])).digest("hex");
      let wav=input.force===true?undefined:cache.get(id),cached=!!wav;
      if(!wav){
        busy=true;
        try{
          const {pcm}=await doubao.synthesize(fetcher,doubaoKey,{text,locale,voice,rate,style});
          wav=pcmToWav(pcm);cache.set(id,wav);
          if(cache.size>40)cache.delete(cache.keys().next().value);
        }finally{busy=false;}
      }
      return {id,bytes:wav,cached,characters:[...text].length};
    }
    if (input.provider !== "google") throw new Error("仅支持 Google 或豆包配音。");
      const {model,locale,voice}=input, style=String(input.style||"").trim();
      if (!text||text.length>3000||!googleModels.includes(model)||!locales.includes(locale)||!googleVoices.includes(voice)||style.length>500||!Number.isFinite(rate)||rate< -30||rate>30) throw new Error("请检查文案、语言、模型、音色和语速。");
      if (busy) throw new Error("正在生成音频。");
      const id=createHash("sha256").update(JSON.stringify(["google",model,locale,voice,rate,style,text])).digest("hex");
      let wav=input.force===true?undefined:cache.get(id), cached=!!wav;
      if(!wav){
        busy=true;
        try {
          const direction="Accent: "+locale+". Speaking pace: "+(rate===0?"natural":rate+" percent relative to normal")+". Style: "+(style||"Natural and clear")+".";
          let audio;
          if (model === "gemini-3.8-flash-tts") {
            const result = await googleRequest("interactions", {method:"POST", headers:{"Content-Type":"application/json"},body:JSON.stringify({
              model,input:[{type:"user_input",content:[{type:"text",text,annotations:[{type:"speech_metadata",style:direction}]}]}],
              response_format:{type:"audio"},generation_config:{speech_config:[{voice}]}
            })});
            const block=result.steps?.filter(step=>step.type==="model_output").flatMap(step=>step.content||[]).filter(part=>part.type==="audio"&&part.data).at(-1);
            if(block) audio={data:block.data,mimeType:block.mime_type||"audio/wav"};
          } else {
            const prompt="Read aloud exactly the text after TEXT, in its original language. Do not translate or read instructions aloud. "+direction+"\nTEXT:\n"+text;
            const result=await googleRequest("models/"+model+":generateContent",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{responseModalities:["AUDIO"],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:voice}}}}})});
            audio=result.candidates?.flatMap(c=>c.content?.parts||[]).find(p=>p.inlineData?.data)?.inlineData;
          }
          if(!audio||!/^audio\//i.test(audio.mimeType||""))throw new Error("Google 没有返回音频。");
          const pcm=Buffer.from(audio.data,"base64");
          if (pcm.toString("ascii",0,4)==="RIFF"&&pcm.toString("ascii",8,12)==="WAVE") wav=pcm;
          else {
            const sampleRate=Number(audio.mimeType.match(/rate=(\d+)/i)?.[1]||24000);
            if(!/audio\/(L16|pcm)/i.test(audio.mimeType)||sampleRate<8000||sampleRate>48000)throw new Error("Google 返回的音频格式暂不支持。");
            wav=pcmToWav(pcm,sampleRate);
          }
          cache.set(id,wav);
          if(cache.size>40)cache.delete(cache.keys().next().value);
        }finally{busy=false;}
      }
      return {id,bytes:wav,cached,characters:[...text].length};
  };
  handle("tts:generate",generate);
  handle("tts:export",async id=>{
    const wav=cache.get(id);
    if(!wav)throw new Error("请先生成配音。");
    const result=await dialog.showSaveDialog(win(),{defaultPath:"字幕配音.wav",filters:[{name:"WAV",extensions:["wav"]}]});
    if(!result.canceled){fs.writeFileSync(result.filePath,wav);return true;}
    return false;
  });
  return {googleRequest,generate,isBusy:()=>busy};
}
module.exports={register,parseSrt,parseSrtDetailed};
