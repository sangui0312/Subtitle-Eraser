"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {randomUUID,createHash} = require("node:crypto");
const {execFile} = require("node:child_process");
const {promisify} = require("node:util");
const {writeJSON} = require("./store.cjs");
const {parseSrt} = require("./tts.cjs");
const {samples} = require("./tts-samples.cjs");
const {voices:googleVoices}=require("./tts-samples.cjs");
const {voices:doubaoVoices}=require("./doubao-tts.cjs");
const {translationInstruction,reviewInstruction,shorteningInstruction,correctionInstruction}=require("./translation-prompts.cjs");
const {defaultSettings:defaultOcrSettings,normalizeOcrSettings,recognizeVisualSubtitles}=require("./visual-subtitles.cjs");
const {sourceLanguageOptions,validateSourceLanguage,summarizeSpeechLanguages}=require("./source-languages.cjs");
const run = promisify(execFile);

function groupWords(words,duration) {
  const cues=[];
  let current=null;
  for(const word of words){
    const start=parseFloat(word.start_offset),end=parseFloat(word.end_offset);
    if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<start||end>duration+0.05) throw Error("识别返回的时间戳无效。");
    if(!current || start-current.end>0.45 || current.end-current.start>=15 || /[。！？.!?]$/.test(current.text)){
      current={id:randomUUID(),start,end:Math.min(end,duration),text:word.text,translated:"",audio:null};
      cues.push(current);
    }else{
      const separator=/[\p{Script=Han}]$/u.test(current.text)||/^[\p{Script=Han}\p{Punctuation}]/u.test(word.text)?"":" ";
      current.text+=separator+word.text;
      current.end=Math.min(end,duration);
    }
  }
  return cues;
}
function srtTime(seconds){
  const ms=Math.round(seconds*1000);
  return [Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,"0")).join(":")+","+String(ms%1000).padStart(3,"0");
}
function register({handle:registerHandler,dialog,win,directory,tts,report:notify=()=>{}}){
  const root=path.join(directory,"video-dubbing"),manifest=path.join(root,"projects.json");
  let projects=[],archived=[],selectedId=null,project=null,busy=false,batchContext=null;
  const report=value=>notify({...value,projectId:project?.id,...(batchContext&&value.task!=="batch"?{name:project?.name,batchDone:batchContext.done,batchTotal:batchContext.total}:{})});
  if(fs.existsSync(manifest)){
    const saved=JSON.parse(fs.readFileSync(manifest,"utf8"));
    if(saved.schema!==2||!Array.isArray(saved.projects))throw Error("视频项目列表格式无效。");
    projects=saved.projects;archived=Array.isArray(saved.archived)?saved.archived:[];selectedId=saved.selectedId;
  }else{
    const legacy=path.join(root,"project.json");
    if(fs.existsSync(legacy)){
      const saved=JSON.parse(fs.readFileSync(legacy,"utf8"));
      if(saved?.id){projects=[saved];selectedId=saved.id;}
    }
  }
  project=projects.find(p=>p.id===selectedId)||projects[0]||null;
  selectedId=project?.id||null;
  const persist=()=>writeJSON(manifest,{schema:2,selectedId,projects,archived});
  if(project&&!fs.existsSync(manifest))persist();
  const actions=new Map();
  function handle(name,fn){
    const action=fn.unguarded||fn;actions.set(name,action);
    registerHandler(name,fn.unguarded&&["dub:recognize","dub:ocr","dub:translate","dub:synth","dub:export"].includes(name)?guard(async(...args)=>{
      const result=await action(...args);
      if(result&&project?.batchOperation===name.slice(4)){project.batchError=null;project.batchOperation=null;persist();}
      return result;
    }):fn);
  }
  const folder=()=>path.join(root,project.id);
  const file=name=>path.join(folder(),name);
  const mediaDir=process.env.SUBTITLE_TEST_FFMPEG_DIR||[
    path.join(process.resourcesPath||"","ffmpeg"),
    path.resolve(__dirname,"../../Infinite-Canvas-main/tools/ffmpeg")
  ].find(dir=>fs.existsSync(path.join(dir,"ffmpeg.exe"))&&fs.existsSync(path.join(dir,"ffprobe.exe")));
  async function command(tool,args){
    if(!mediaDir)throw Error("未找到媒体处理组件 FFmpeg，请配置测试版媒体组件路径。");
    try{return await run(path.join(mediaDir,tool+".exe"),args,{windowsHide:true,maxBuffer:4*1024*1024,timeout:180000});}
    catch(error){throw Error("媒体处理失败："+(String(error.stderr||"").trim().slice(-500)||"请检查媒体文件。"));}
  }
  async function probe(source){
    const {stdout}=await command("ffprobe",["-v","error","-show_streams","-show_format","-of","json",source]);
    return JSON.parse(stdout);
  }
  const ffmpeg=args=>command("ffmpeg",["-hide_banner","-loglevel","error","-y",...args]);
  const state=()=>project;
  const requireProject=()=>{
    if(!project||!fs.existsSync(project.source))throw Error("请选择可读取的视频。");
    const stat=fs.statSync(project.source);
    if(project.sourceSize!==undefined&&(stat.size!==project.sourceSize||stat.mtimeMs!==project.sourceMtime))throw Error("源视频已发生变化，请重新导入。");
  };
  const guard=fn=>{
    const wrapped=async(...args)=>{
      if(busy)throw Error("当前有任务执行中。");
      busy=true;
      try{return await fn(...args);}finally{busy=false;}
    };
    wrapped.unguarded=fn;
    return wrapped;
  };
  const post=(endpoint,body)=>tts.googleRequest(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  async function textRequest(instruction,input){
    const result=await post("models/gemini-3.5-flash-lite:generateContent",{
      systemInstruction:{parts:[{text:instruction}]},
      contents:[{parts:[{text:JSON.stringify(input)}]}],
      generationConfig:{responseMimeType:"application/json"}
    });
    const raw=result.candidates?.[0]?.content?.parts?.filter(p=>!p.thought).map(p=>p.text||"").join("");
    return JSON.parse(raw);
  }
  const invalidate=()=>{project.output=null;project.exports={};};
  async function importVideo(source){
    if(typeof source!=="string"||path.extname(source).toLowerCase()!==".mp4")throw Error("请选择 MP4 视频。");
    const existing=projects.find(p=>path.resolve(p.source).toLowerCase()===path.resolve(source).toLowerCase());
    const stat=fs.statSync(source);
    if(existing&&existing.sourceSize===stat.size&&existing.sourceMtime===stat.mtimeMs){project=existing;selectedId=existing.id;persist();return state();}
    const restored=archived.find(p=>path.resolve(p.source).toLowerCase()===path.resolve(source).toLowerCase()&&p.sourceSize===stat.size&&p.sourceMtime===stat.mtimeMs);
    if(restored){archived=archived.filter(p=>p.id!==restored.id);projects.push(restored);project=restored;selectedId=restored.id;persist();return state();}
    const metadata=await probe(source),video=metadata.streams.find(s=>s.codec_type==="video"),audio=metadata.streams.find(s=>s.codec_type==="audio");
    const duration=Number(video?.duration||metadata.format.duration);
    if(!video||!Number.isFinite(duration)||duration<=0||duration>600)throw Error("请选择 10 分钟以内的有效视频。");
    project={schema:1,id:randomUUID(),source,name:path.basename(source),sourceSize:stat.size,sourceMtime:stat.mtimeMs,duration,videoStart:Number(video.start_time||0),audioStart:audio?Number(audio.start_time||0):0,hasAudio:!!audio,sourceLanguage:"auto",locale:"th-TH",voice:"Kore",rate:0,style:"",cues:[],output:null};
    fs.mkdirSync(folder(),{recursive:true});
    projects.push(project);selectedId=project.id;
    persist();return state();
  }
  async function importMany(sources){
    if(!Array.isArray(sources)||!sources.length)throw Error("请选择 MP4 视频。");
    const errors=[];
    for(const source of sources){
      try{await importVideo(source);}catch(error){errors.push(path.basename(String(source))+ "："+error.message);}
    }
    if(errors.length)throw Error(errors.join("\n"));
    return state();
  }
  handle("dub:list",()=>({selectedId,projects:projects.map(p=>{
    const ordered=[...p.cues].sort((a,b)=>a.start-b.start);
    const over=ordered.filter((c,i)=>{const limit=ordered[i+1]?.start??p.duration;return c.end>limit+0.001||c.audio&&c.start+c.audio.duration>limit+0.005;}).length;
    return {id:p.id,name:p.name,duration:p.duration,locale:p.locale,total:p.cues.length,translated:p.cues.filter(c=>c.translated).length,generated:p.cues.filter(c=>c.audio).length,over,output:!!p.output,error:p.batchError||p.cues.find(c=>c.generationError)?.generationError||null};
  })}));
  handle("dub:select",guard(id=>{
    const selected=projects.find(p=>p.id===id);
    if(!selected)throw Error("视频任务不存在。");
    project=selected;selectedId=id;persist();return state();
  }));
  handle("dub:remove",guard(id=>{
    const index=projects.findIndex(p=>p.id===id);
    if(index<0)throw Error("视频任务不存在。");
    archived.push(projects[index]);projects.splice(index,1);
    if(selectedId===id){project=projects[Math.min(index,projects.length-1)]||null;selectedId=project?.id||null;}
    persist();return {removed:true,project:state()};
  }));
  handle("dub:state",state);
  handle("dub:source-languages",sourceLanguageOptions);
  handle("dub:source-language",guard(language=>{
    requireProject();
    project.sourceLanguage=validateSourceLanguage(language);
    persist();return state();
  }));
  handle("dub:pick",guard(async()=>{
    const selected=await dialog.showOpenDialog(win(),{properties:["openFile","multiSelections"],filters:[{name:"视频",extensions:["mp4"]}]});
    return selected.canceled?null:importMany(selected.filePaths);
  }));
  handle("dub:drop",guard(importVideo));
  handle("dub:drop-many",guard(importMany));
  handle("dub:subtitles",guard(async()=>{
    requireProject();
    const selected=await dialog.showOpenDialog(win(),{properties:["openFile"],filters:[{name:"字幕",extensions:["srt"]}]});
    if(selected.canceled)return null;
    const source=selected.filePaths[0];
    if(fs.statSync(source).size>2*1024*1024)throw Error("字幕过大。");
    const cues=parseSrt(fs.readFileSync(source,"utf8"));
    if(!cues.length||cues.some(c=>c.start<0||c.end>project.duration))throw Error("字幕时间超出视频范围或格式无效。");
    project.cues=cues.map(c=>({...c,id:randomUUID(),translated:"",audio:null}));project.speechRecognition=null;invalidate();persist();return state();
  }));
  handle("dub:recognize",guard(async()=>{
    requireProject();if(!project.hasAudio)throw Error("视频没有音轨，可导入 SRT。");
    const languageHint=validateSourceLanguage(project.sourceLanguage??"auto");
    report({task:"recognize",done:0,total:1});
    const extracted=file("extracted.mp3");
    const offset=project.audioStart-project.videoStart;
    const filters=offset>=0?`adelay=${Math.round(offset*1000)}:all=1,apad`:`atrim=start=${-offset},asetpts=PTS-STARTPTS,apad`;
    await ffmpeg(["-i",project.source,"-map","0:a:0","-af",filters,"-t",String(project.duration),"-ar","16000","-ac","1","-c:a","libmp3lame","-b:a","64k",extracted]);
    const transcriptionConfig={mode:{type:"verbatim",timestamp_granularities:["word"]}};
    if(languageHint!=="auto")transcriptionConfig.language_codes=[languageHint];
    const result=await post("interactions",{model:"gemini-3.5-transcribe",input:[{type:"audio",mime_type:"audio/mp3",data:fs.readFileSync(extracted).toString("base64")}],generation_config:{transcription_config:transcriptionConfig}});
    const words=(result.steps||[]).filter(s=>s.type==="model_output").flatMap(s=>s.content||[]).flatMap(c=>c.annotations||[]).filter(a=>a.type==="word_info");
    if(!words.length)throw Error("未识别到人声或时间戳，可导入 SRT。");
    const cues=groupWords(words,project.duration),speechRecognition=summarizeSpeechLanguages(words,languageHint);
    project.cues=cues;project.sourceLanguage=languageHint;project.speechRecognition=speechRecognition;
    invalidate();persist();report({task:"recognize",done:1,total:1});return state();
  }));
  handle("dub:ocr-settings",guard(input=>{
    requireProject();
    project.ocrSettings=normalizeOcrSettings(input);
    persist();
    return state();
  }));
  handle("dub:ocr",guard(async()=>{
    requireProject();
    const settings=normalizeOcrSettings(project.ocrSettings||defaultOcrSettings);
    const cues=await recognizeVisualSubtitles({project,settings,directory:folder(),ffmpeg,request:post,report});
    project.cues=cues;
    project.speechRecognition=null;
    project.ocrSettings=settings;
    invalidate();persist();
    return state();
  }));
  handle("dub:ocr-confirm",guard(id=>{
    requireProject();
    const cue=project.cues.find(c=>c.id===id&&c.ocrSource);
    if(!cue||!cue.text.trim())throw Error("请填写识别出的原文，或移除无字幕的句子。");
    cue.ocrUncertain=false;
    persist();return state();
  }));
  handle("dub:ocr-remove",guard(id=>{
    requireProject();
    const index=project.cues.findIndex(c=>c.id===id&&c.ocrSource);
    if(index<0)throw Error("找不到该画面字幕。");
    project.cues.splice(index,1);
    invalidate();persist();return state();
  }));
  handle("dub:translate",guard(async(locale,id)=>{
    requireProject();if(!Object.hasOwn(samples,locale)||!project.cues.length)throw Error("请选择语言并准备原文。");
    if(id!==undefined){
      const c=project.cues.find(c=>c.id===id);
      if(!c||!c.text.trim())throw Error("请选择有效的原文字幕。");
      if(c.ocrUncertain)throw Error("请先核对并确认本句识别出的原文。");
      if(project.locale!==locale&&project.cues.some(c=>c.translated))throw Error("切换目标语言请使用全文翻译，避免混合不同语言。");
      report({task:"translate",done:0,total:1,ids:[id]});
      const result=await textRequest(translationInstruction(locale),[{id:c.id,text:c.text,availableSeconds:c.end-c.start}]);
      if(!Array.isArray(result)||result.length!==1||result[0]?.id!==id||typeof result[0].translated!=="string"||!result[0].translated.trim()||result[0].translated.trim().length>3000)throw Error("译文缺句或格式异常，请重试。");
      const translated=result[0].translated.trim(),changed=c.translated!==translated||project.locale!==locale;
      project.locale=locale;
      if(changed){c.translated=translated;c.audio=null;c.review=null;c.beforeCorrection=null;c.fitSuggestion=null;c.previousTranslation=null;c.generationError=null;c.needsReview=false;invalidate();}
      persist();report({task:"translate",done:1,total:1});return state();
    }
    if(project.cues.some(c=>c.ocrUncertain))throw Error("有画面字幕待核对，请先确认原文或移除无效字幕。");
    if(project.locale!==locale){project.locale=locale;project.cues.forEach(c=>{c.translated="";c.audio=null;c.review=null;c.beforeCorrection=null;c.fitSuggestion=null;c.generationError=null;c.needsReview=false;});invalidate();persist();}
    for(let i=0;i<project.cues.length;i+=12){
      const batch=project.cues.slice(i,i+12).filter(c=>!c.translated);
      if(!batch.length)continue;
      report({task:"translate",done:project.cues.filter(c=>c.translated).length,total:project.cues.length,ids:batch.map(c=>c.id)});
      const translations=await textRequest(translationInstruction(locale),batch.map(c=>({id:c.id,text:c.text,availableSeconds:c.end-c.start})));
      if(!Array.isArray(translations)||translations.length!==batch.length||batch.some(c=>translations.filter(t=>t.id===c.id&&typeof t.translated==="string"&&t.translated.trim()).length!==1))throw Error("译文缺句或编号异常，请重试。");
      for(const c of batch)c.translated=translations.find(t=>t.id===c.id).translated.trim();
      invalidate();persist();
      report({task:"translate",done:project.cues.filter(c=>c.translated).length,total:project.cues.length});
    }
    return state();
  }));
  handle("dub:edit",guard(input=>{
    requireProject();const c=project.cues.find(c=>c.id===input.id);
    if(!c)throw Error("字幕不存在。");
    if(!["text","translated","start","end"].includes(input.field))throw Error("字段无效。");
    if(input.field==="start"||input.field==="end"){
      const value=Number(input.value);
      if(!Number.isFinite(value)||value<0||value>project.duration||(input.field==="start"?value>=c.end:value<=c.start))throw Error("字幕时间无效。");
      c[input.field]=value;
      c.fitSuggestion=null;
    }else{
      const value=String(input.value).trim();if(value.length>3000)throw Error("文案过长。");
      if(c[input.field]!==value){
        c[input.field]=value;c.audio=null;c.review=null;c.fitSuggestion=null;c.generationError=null;
        if(input.field==="text"&&c.ocrSource&&!value)c.ocrUncertain=true;
        if(input.field==="text"&&c.translated)c.needsReview=true;
        if(input.field==="translated")c.needsReview=false;
      }
    }
    invalidate();persist();return state();
  }));
  async function checkTranslations(batch){
    const reviews=await textRequest(reviewInstruction(project.locale),batch.map(c=>({id:c.id,original:c.text,translation:c.translated})));
    if(!Array.isArray(reviews)||reviews.length!==batch.length||batch.some(c=>reviews.filter(item=>item.id===c.id&&Array.isArray(item.issues)&&item.issues.every(s=>typeof s==="string")).length!==1))throw Error("复核结果缺句，请重试。");
    return new Map(batch.map(c=>{
      const issues=[...reviews.find(r=>r.id===c.id).issues];
      for(const number of c.text.match(/\d+(?:[.,]\d+)*/g)||[]){
        if(!c.translated.includes(number))issues.push("原文数字 "+number+" 在译文中未直接出现，请核对当地写法和含义。");
      }
      return [c.id,issues];
    }));
  }
  handle("dub:review",guard(async id=>{
    requireProject();
    const selected=id?project.cues.filter(c=>c.id===id):project.cues;
    if(!selected.length||selected.some(c=>!c.translated))throw Error("请先生成或填写需要审查的译文。");
    for(let i=0;i<selected.length;i+=12){
      const batch=selected.slice(i,i+12);
      report({task:"review",done:i,total:selected.length,ids:batch.map(c=>c.id)});
      const reviews=await checkTranslations(batch);
      for(const c of batch){
        c.review=reviews.get(c.id);c.needsReview=false;
      }
      persist();
      report({task:"review",done:i+batch.length,total:selected.length});
    }
    return state();
  }));
  handle("dub:correct",guard(async id=>{
    requireProject();
    const selected=project.cues.filter(c=>(!id||c.id===id)&&c.translated&&Array.isArray(c.review)&&c.review.length);
    if(!selected.length)throw Error("没有已审查且存在疑点的译文。");
    for(let i=0;i<selected.length;i+=12){
      const batch=selected.slice(i,i+12);
      report({task:"correct",done:i,total:selected.length,ids:batch.map(c=>c.id)});
      const corrections=await textRequest(correctionInstruction(project.locale),batch.map(c=>({id:c.id,original:c.text,translation:c.translated,issues:c.review,availableSeconds:c.end-c.start})));
      if(!Array.isArray(corrections)||corrections.length!==batch.length||batch.some(c=>corrections.filter(t=>t.id===c.id&&typeof t.translated==="string"&&t.translated.trim()&&t.translated.trim().length<=3000).length!==1))throw Error("修正译文缺句或格式异常，请重试。");
      const candidates=batch.map(c=>({...c,translated:corrections.find(t=>t.id===c.id).translated.trim()}));
      const reviews=await checkTranslations(candidates);
      for(const c of batch){
        const candidate=candidates.find(t=>t.id===c.id).translated;
        if(candidate!==c.translated){
          c.beforeCorrection={translated:c.translated,issues:[...c.review]};
          c.translated=candidate;c.audio=null;c.fitSuggestion=null;c.generationError=null;invalidate();
        }
        c.review=reviews.get(c.id);c.needsReview=false;
      }
      persist();report({task:"correct",done:i+batch.length,total:selected.length});
    }
    return state();
  }));
  function saveVoiceSettings(input){
    const model=input.model||"gemini-3.8-flash-tts";
    if(!["gemini-3.8-flash-tts","doubao-seed-tts-3.0"].includes(model))throw Error("配音模型无效。");
    const provider=model==="doubao-seed-tts-3.0"?"doubao":"google";
    const rate=Number(input.rate),style=String(input.style||"");
    const validVoice=provider==="doubao"?doubaoVoices.some(v=>v.name===input.voice):Object.hasOwn(googleVoices,input.voice);
    if(!validVoice||!Number.isFinite(rate)||rate<(provider==="doubao"?-50:-30)||rate>(provider==="doubao"?100:30)||style.length>500)throw Error("配音参数无效。");
    if((project.model||"gemini-3.8-flash-tts")!==model)invalidate();
    project.model=model;project.voice=input.voice;project.rate=rate;project.style=style;persist();
    return {model,provider};
  }
  handle("dub:settings",guard(input=>{requireProject();saveVoiceSettings(input);return state();}));
  handle("dub:synth",guard(async input=>{
    requireProject();
    const {model,provider}=saveVoiceSettings(input);
    const selected=input.id?project.cues.filter(c=>c.id===input.id):project.cues;
    if(!selected.length||selected.some(c=>!c.translated))throw Error("请先完成目标字幕。");
    let done=0;
    for(const c of selected){
      const signature=createHash("sha256").update(JSON.stringify([...(provider==="doubao"?[model]:[]),project.locale,input.voice,input.rate,input.style,c.translated])).digest("hex");
      report({task:"synth",done,total:selected.length,ids:[c.id],index:project.cues.indexOf(c)+1});
      try{
        if(c.audio?.signature!==signature||!fs.existsSync(file(c.audio.name))){
          const result=await tts.generate({provider,model,locale:project.locale,voice:input.voice,rate:input.rate,style:input.style,text:c.translated});
          const name=c.id+"-"+signature+".wav";fs.writeFileSync(file(name),result.bytes);
          const duration=Number((await probe(file(name))).format.duration);
          c.audio={name,signature,duration,model,voice:input.voice,rate:input.rate,style:input.style};invalidate();
        }
        c.generationError=null;persist();
      }catch(error){
        c.generationError=error.message;persist();
        throw Error("第 "+(project.cues.indexOf(c)+1)+" 句配音失败："+error.message+"。已完成的配音已保存，可继续生成。");
      }
      report({task:"synth",done:++done,total:selected.length});
    }
    project.model=model;project.voice=input.voice;project.rate=input.rate;project.style=input.style;persist();return state();
  }));
  handle("dub:preview",guard(id=>{
    requireProject();const c=project.cues.find(c=>c.id===id);
    if(!c?.audio)throw Error("请先生成该句配音。");
    return fs.readFileSync(file(c.audio.name));
  }));
  handle("dub:fit",guard(async id=>{
    requireProject();
    const ordered=[...project.cues].sort((a,b)=>a.start-b.start);
    for(let i=0;i<ordered.length;i++){
      const c=ordered[i];
      if((id&&c.id!==id)||!c.audio)continue;
      const available=Math.min(project.duration,ordered[i+1]?.start??project.duration)-c.start;
      if(available<=0||c.audio.duration<=available+0.005)continue;
      const original=c.audio.original||{name:c.audio.name,duration:c.audio.duration};
      const target=Math.max(0.001,available-0.025);
      const factor=original.duration/target;
      if(factor<=1.2&&fs.existsSync(file(original.name))){
        const name=c.id+"-fit-"+randomUUID()+".wav";
        await ffmpeg(["-i",file(original.name),"-af","atempo="+factor.toFixed(6),"-c:a","pcm_s16le",file(name)]);
        const duration=Number((await probe(file(name))).format.duration);
        if(Number.isFinite(duration)&&duration<=available+0.005){
          c.audio={...c.audio,name,duration,original,speed:factor};
          c.fitSuggestion=null;invalidate();persist();continue;
        }
      }
      if(c.fitSuggestion)continue;
      const result=await textRequest(shorteningInstruction(project.locale),{original:c.text,translation:c.translated,availableSeconds:available,spokenSeconds:c.audio.duration});
      const candidate=typeof result?.candidate==="string"?result.candidate.trim():"";
      if(candidate&&candidate!==c.translated&&candidate.length<=3000){
        const review=await textRequest(reviewInstruction(project.locale),[{id:c.id,original:c.text,translation:candidate}]);
        if(Array.isArray(review)&&review.length===1&&review[0].id===c.id&&Array.isArray(review[0].issues)&&review[0].issues.length===0){
          c.fitSuggestion=candidate;persist();
        }
      }
    }
    return state();
  }));
  handle("dub:apply-fit",guard(id=>{
    requireProject();
    const c=project.cues.find(c=>c.id===id);
    if(!c?.fitSuggestion)throw Error("没有可用的同义精简建议。");
    c.previousTranslation=c.translated;
    c.translated=c.fitSuggestion;
    c.fitSuggestion=null;c.audio=null;c.review=null;c.generationError=null;c.needsReview=true;
    invalidate();persist();return state();
  }));
  async function assemble(){
    const cues=[...project.cues].sort((a,b)=>a.start-b.start);
    if(!cues.length||cues.some(c=>!c.audio||!fs.existsSync(file(c.audio.name))))throw Error("请先生成全部字幕配音。");
    if(cues.some(c=>(c.audio.model||"gemini-3.8-flash-tts")!==(project.model||"gemini-3.8-flash-tts")))throw Error("部分配音使用其他模型，请使用当前模型生成全片配音。");
    for(let i=0;i<cues.length;i++){
      const c=cues[i],limit=Math.min(project.duration,cues[i+1]?.start??project.duration);
      if(c.end>limit+0.001||c.start+c.audio.duration>limit+0.005)throw Error("第 "+(i+1)+" 句超出可用时间，请缩短译文或调整语速。");
    }
    // Render each sound into a fixed-length mono timeline using sample positions.
    const rate=24000,total=Math.round(project.duration*rate),pcm=Buffer.alloc(total*2);
    for(const c of cues){
      const raw=file("segment.pcm");
      await ffmpeg(["-i",file(c.audio.name),"-ar",String(rate),"-ac","1","-f","s16le",raw]);
      const data=fs.readFileSync(raw),offset=Math.round(c.start*rate)*2;
      if(offset+data.length>pcm.length)throw Error("配音超出片尾。");
      data.copy(pcm,offset);
    }
    const raw=file("timeline.pcm");fs.writeFileSync(raw,pcm);
    await ffmpeg(["-f","s16le","-ar",String(rate),"-ac","1","-i",raw,"-c:a","pcm_s16le",file("timeline.wav")]);
    return file("timeline.wav");
  }
  async function renderVideo(){
    await assemble();
    const source=file("dubbed.mp4");
    await ffmpeg(["-i",project.source,"-i",file("timeline.wav"),"-map","0:v:0","-map","1:a:0","-c:v","copy","-c:a","aac","-t",String(project.duration),"-movflags","+faststart",source]);
    project.output=source;persist();return source;
  }
  handle("dub:mix-preview",guard(async()=>{requireProject();await renderVideo();return state();}));
  async function exportProject(kind,target){
    requireProject();
    if(!["srt","wav","mp4"].includes(kind))throw Error("导出类型无效。");
    if(!project.cues.length||project.cues.some(c=>!c.translated))throw Error("请先完成全部译文。");
    const selected=target?{filePath:target}:await dialog.showSaveDialog(win(),{defaultPath:path.parse(project.name).name+"."+project.locale+"."+kind,filters:[{name:kind.toUpperCase(),extensions:[kind]}]});
    if(selected.canceled)return null;
    report({task:"export",done:0,total:1});
    if(path.resolve(selected.filePath).toLowerCase()===path.resolve(project.source).toLowerCase())throw Error("请选择其他路径，避免覆盖源视频。");
    let source;
    if(kind==="srt"){
      source=file("translated.srt");fs.writeFileSync(source,[...project.cues].sort((a,b)=>a.start-b.start).map((c,i)=>`${i+1}\r\n${srtTime(c.start)} --> ${srtTime(c.end)}\r\n${c.translated}\r\n`).join("\r\n"),"utf8");
    }else{
      source=await assemble();
      if(kind==="mp4"){
        source=await renderVideo();
      }
    }
    const temp=selected.filePath+"."+randomUUID()+".tmp";
    fs.copyFileSync(source,temp);fs.renameSync(temp,selected.filePath);
    project.exports={...project.exports,[kind]:true};persist();report({task:"export",done:1,total:1});
    return state();
  }
  handle("dub:export",guard(exportProject));
  handle("dub:batch",guard(async input=>{
    if(!Array.isArray(input.ids)||!input.ids.length||!["recognize","ocr","translate","synth","export"].includes(input.operation))throw Error("请选择批量任务。");
    const targets=[...new Set(input.ids)].map(id=>projects.find(p=>p.id===id));
    if(targets.some(p=>!p))throw Error("视频任务不存在。");
    let destination;
    if(input.operation==="export"){
      if(!["srt","wav","mp4"].includes(input.kind))throw Error("导出格式无效。");
      const selected=await dialog.showOpenDialog(win(),{properties:["openDirectory","createDirectory"]});
      if(selected.canceled)return null;
      destination=selected.filePaths[0];
    }
    const original=project,errors=[];
    let done=0;
    try{
      for(const target of targets){
        project=target;
        batchContext={done,total:targets.length};
        report({task:"batch",done,total:targets.length,name:target.name});
        try{
          requireProject();
          if(input.operation==="recognize"){
            if(!target.cues.length)await actions.get("dub:recognize")();
          }else if(input.operation==="ocr"){
            if(!target.cues.length)await actions.get("dub:ocr")();
          }else if(input.operation==="translate"){
            if(target.locale!==input.locale&&target.cues.some(c=>c.translated))throw Error("已有其他语言译文，请单独切换语言。");
            await actions.get("dub:translate")(input.locale);
          }else if(input.operation==="synth"){
            await actions.get("dub:synth")({model:input.model,voice:input.voice,rate:input.rate,style:input.style});
          }else{
            const stem=path.parse(target.name).name+"."+target.locale;
            let output=path.join(destination,stem+"."+input.kind),n=2;
            while(fs.existsSync(output))output=path.join(destination,stem+"-"+n++ +"."+input.kind);
            await exportProject(input.kind,output);
          }
          target.batchError=null;target.batchOperation=null;
        }catch(error){target.batchError=error.message;target.batchOperation=input.operation;errors.push(target.name+"："+error.message);}
        persist();report({task:"batch",done:++done,total:targets.length,name:target.name});
      }
    }finally{batchContext=null;project=original;persist();}
    if(errors.length)throw Error("批量完成 "+(done-errors.length)+"/"+done+"，失败：\n"+errors.join("\n"));
    return state();
  }));
  return {media:kind=>{const active=projects.find(p=>p.id===selectedId);return kind==="source"?active?.source:active?.output;}};
}
module.exports={register,groupWords,srtTime};
