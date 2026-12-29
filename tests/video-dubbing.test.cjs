"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const {execFileSync}=require("node:child_process");
const {register,groupWords,srtTime}=require("../app/video-dubbing.cjs");
const {translationInstruction,reviewInstruction}=require("../app/translation-prompts.cjs");
const {samples}=require("../app/tts-samples.cjs");
const {sourceLanguageOptions,summarizeSpeechLanguages}=require("../app/source-languages.cjs");
const {localTranslationIssues}=require("../app/dubbing-checks.cjs");

function seededProjects(t,count=1,cueCount=1,request=async()=>{throw Error("Unexpected model request");}){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"video-dub-state-"));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const root=path.join(directory,"video-dubbing");
  fs.mkdirSync(root,{recursive:true});
  const projects=Array.from({length:count},(_,index)=>{
    const source=path.join(directory,"source-"+index+".mp4");
    fs.writeFileSync(source,"test fixture");
    const project={id:"project-"+index,source,name:path.basename(source),duration:100,locale:"th-TH",voice:"Kore",rate:0,style:"",cues:Array.from({length:cueCount},(_,cueIndex)=>({id:"cue-"+index+"-"+cueIndex,start:cueIndex*2,end:cueIndex*2+1,text:"Source "+cueIndex,translated:"Old "+cueIndex,audio:null})),output:null};
    fs.mkdirSync(path.join(root,project.id));
    return project;
  });
  const manifest=path.join(root,"projects.json");
  fs.writeFileSync(manifest,JSON.stringify({schema:2,selectedId:projects[0].id,projects}));
  const handlers=new Map();
  const options={directory,handle:(name,handler)=>handlers.set(name,handler),win:()=>null,dialog:{},tts:{googleRequest:async(_endpoint,input)=>{
    const body=JSON.parse(input.body);
    const data=await request(JSON.parse(body.contents[0].parts[0].text),body.systemInstruction.parts[0].text);
    return {candidates:[{content:{parts:[{text:JSON.stringify(data)}]}}]};
  },generate:async()=>{throw Error("Unexpected audio generation");}}};
  const api=register(options);
  return {handlers,options,api,projects,manifest,directory};
}

test("local checks compare independent numbers, quantity pairs, currency, units and model tokens",()=>{
  for(const [source,target] of [["10","100"],["2件","20 pieces"],["10元 100毫升","100元 10ml"],["10美元","10欧元"],["10厘米","10mm"],["A10 IP68","A100 IP680"]]){
    assert.ok(localTranslationIssues(source,target).length,source+" / "+target);
  }
  for(const [source,target] of [["10千克","10 kg"],["十千克","10 kg"],["10kg","10 kg"],["1.5kg","1.5 kg"],["10厘米","10 เซนติเมตร"],["10升","10 lít"],["10克","10 gramos"],["十个","10 pieces"],["USD 10","10 dollars"],["10 mm","10mm"],["小米 元气 这个 条件 产品升级","Xiaomi vitality this condition upgrade"]]){
    assert.deepEqual(localTranslationIssues(source,target),[],source+" / "+target);
  }
});

test("market decimal commas preserve price and weight, ambiguous thousands are flagged",()=>{
  for(const locale of ["es-ES","pt-BR","pt-PT","id-ID","vi-VN"]){
    assert.deepEqual(localTranslationIssues("1.5千克 9.99欧元","1,5 kg 9,99 €",locale),[]);
    assert.ok(localTranslationIssues("1.5千克","15 kg",locale).length);
    assert.ok(localTranslationIssues("1.500千克","1,500 kg",locale).length);
    assert.ok(localTranslationIssues("1.5千克 9.99欧元","9,99 kg 1,5 €",locale).length);
  }
  assert.ok(localTranslationIssues("1.5千克","1,5 kg","en-US").length);
});

test("source edits block stale synthesis and export, full translation repairs only stale and missing cues",async t=>{
  const translatedIds=[];
  const {handlers}=seededProjects(t,1,3,async input=>{translatedIds.push(...input.map(cue=>cue.id));return input.map(cue=>({id:cue.id,translated:cue.text+" translated"}));});
  const original=handlers.get("dub:state")();
  await handlers.get("dub:edit")({id:original.cues[0].id,field:"text",value:"Updated source"});
  await handlers.get("dub:edit")({id:original.cues[1].id,field:"translated",value:""});
  assert.equal(original.cues[0].translationStale,true);
  assert.equal(original.cues[0].translated,"Old 0");
  await assert.rejects(handlers.get("dub:synth")({id:original.cues[0].id,voice:"Kore",rate:0,style:""}),/待重译/);
  await assert.rejects(handlers.get("dub:review")(original.cues[0].id),/待重译/);
  await assert.rejects(handlers.get("dub:export")("srt"),/目标字幕/);
  const repaired=await handlers.get("dub:translate")("th-TH");
  assert.deepEqual(translatedIds,[original.cues[0].id,original.cues[1].id]);
  assert.equal(repaired.cues[0].translationStale,false);
  assert.equal(repaired.cues[2].translated,"Old 2");
  await handlers.get("dub:edit")({id:original.cues[0].id,field:"text",value:"Manual source"});
  await handlers.get("dub:edit")({id:original.cues[0].id,field:"translated",value:"Manual translation"});
  assert.equal(original.cues[0].translationStale,false);
  original.cues[0].ocrUncertain=true;
  await assert.rejects(handlers.get("dub:synth")({id:original.cues[0].id,voice:"Kore",rate:0,style:""}),/待核对/);
  await assert.rejects(handlers.get("dub:export")("srt"),/待核对/);
});

test("changing target language commits only after every translation batch succeeds",async t=>{
  let calls=0,fail=true;
  const fixture=seededProjects(t,1,13,async input=>{
    if(++calls%2===0&&fail)throw Error("second batch failed");
    return input.map(cue=>({id:cue.id,translated:"New "+cue.text}));
  });
  const before=structuredClone(fixture.handlers.get("dub:state")());
  const persisted=fs.readFileSync(fixture.manifest,"utf8");
  await assert.rejects(fixture.handlers.get("dub:translate")("en-US"),/second batch failed/);
  assert.deepEqual(fixture.handlers.get("dub:state")(),before);
  assert.equal(fs.readFileSync(fixture.manifest,"utf8"),persisted);
  fail=false;
  const changed=await fixture.handlers.get("dub:translate")("en-US");
  assert.equal(changed.locale,"en-US");
  assert.ok(changed.cues.every(cue=>cue.translated.startsWith("New ")));
});

test("legacy source edits migrate conservatively and malformed SRT never replaces the current cues",async t=>{
  const fixture=seededProjects(t,1,2);
  const saved=JSON.parse(fs.readFileSync(fixture.manifest,"utf8"));
  saved.projects[0].cues[0].needsReview=true;
  saved.projects[0].cues[1].needsReview=true;
  saved.projects[0].cues[1].previousTranslation="Previous translation";
  fs.writeFileSync(fixture.manifest,JSON.stringify(saved));
  register(fixture.options);
  const before=structuredClone(fixture.handlers.get("dub:state")());
  assert.equal(before.cues[0].translationStale,true);
  assert.equal(before.cues[1].translationStale,false);
  const subtitle=path.join(fixture.directory,"invalid.srt");
  fs.writeFileSync(subtitle,"1\n00:00:01,000 --> 00:00:02,000\nValid\n\n2\ninvalid time\nInvalid\n");
  fixture.options.dialog.showOpenDialog=async()=>({filePaths:[subtitle]});
  await assert.rejects(fixture.handlers.get("dub:subtitles")(),/第 2 段/);
  assert.deepEqual(fixture.handlers.get("dub:state")(),before);
});

test("original and custom modes keep separate scripts across restart without translation",async t=>{
  const {handlers:h,options}=seededProjects(t);
  assert.equal(h.has("dub:batch"),false);
  const original=await h.get("dub:mode")({mode:"original"});
  assert.equal(original.cues[0].translated,"Source 0");
  await h.get("dub:edit")({id:original.cues[0].id,field:"text",value:"原文改动"});
  await h.get("dub:mode")({mode:"custom"});
  const add=h.get("dub:script");
  const p=await add({text:"配音",start:1,end:2});
  assert.equal(p.cues[0].translated,"配音");
  await assert.rejects(add({text:"重叠",start:1,end:3}),/重叠/);
  await assert.rejects(add({text:"超时",start:3,end:101}),/时长/);
  register(options);
  assert.equal(h.get("dub:state")().cues[0].text,"配音");
  const list=h.get("dub:list")("translate");
  assert.equal(list.projects[0].mode,"custom");
  assert.equal(list.visible[0].locale,"th-TH");
  assert.equal(list.visible[0].translated,1);
  assert.equal(h.get("dub:state")().mode,"custom");
  assert.equal((await h.get("dub:mode")({mode:"original"})).cues[0].translated,"原文改动");
  assert.equal((await h.get("dub:mode")({mode:"translate"})).cues[0].translated,"Old 0");
});
test("every supported market has its own translation and review instructions",()=>{
  for(const locale of Object.keys(samples)){
    assert.match(translationInstruction(locale),/禁止脑补/);
    assert.ok(translationInstruction(locale).includes(locale));
    assert.match(reviewInstruction(locale),/优惠适用范围/);
  }
});

test("real word offsets are grouped without discarding punctuation",()=>{
  const cues=groupWords([
    {text:"大家好，",start_offset:"0s",end_offset:"1s"},
    {text:"水杯。",start_offset:"1s",end_offset:"2s"},
    {text:"第二件半价。",start_offset:"3s",end_offset:"5s"},
  ],6);
  assert.equal(cues.length,2);
  assert.equal(cues[0].text,"大家好，水杯。");
  assert.equal(cues[1].start,3);
  assert.equal(srtTime(61.234),"00:01:01,234");
});

const media=process.env.SUBTITLE_TEST_FFMPEG_DIR||path.resolve(__dirname,"../../Infinite-Canvas-main/tools/ffmpeg");
const ffmpeg=path.join(media,"ffmpeg.exe");
const ffprobe=path.join(media,"ffprobe.exe");
test("source languages use documented codes and only report language metadata returned by the model",()=>{
  const options=sourceLanguageOptions();
  assert.equal(options[0].code,"auto");
  assert.equal(new Set(options.map(option=>option.code)).size,options.length);
  for(const code of ["cmn-Hans-CN","yue-Hant-HK","th-TH","id-ID","vi-VN","ms-MY"])assert.ok(options.some(option=>option.code===code));
  const result=summarizeSpeechLanguages([{language_code:"en"},{language_code:"en-US"},{language_code:"th-TH"},{language_code:"und"},{}],"en-GB");
  assert.deepEqual(result.detectedLanguages.map(language=>language.label),["英语","泰语"]);
  assert.equal(result.languageMismatch,false);
  assert.equal(summarizeSpeechLanguages([{language_code:"zh"}],"cmn-Hans-CN").languageMismatch,false);
  assert.equal(summarizeSpeechLanguages([{language_code:"en"}],"th-TH").languageMismatch,true);
  assert.deepEqual(summarizeSpeechLanguages([{}, {language_code:"und"}],"id-ID").detectedLanguages,[]);
});

test("source language hints persist per project, preserve existing work and are used in individual recognition",{skip:!fs.existsSync(ffmpeg)||!fs.existsSync(ffprobe)},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"video-dub-language-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const source=path.join(dir,"source.mp4"),srt=path.join(dir,"source.srt");
  execFileSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i","color=s=160x90:r=25:d=3","-f","lavfi","-i","sine=440:duration=3","-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac","-shortest",source]);
  fs.writeFileSync(srt,"1\n00:00:00,000 --> 00:00:01,000\nOther captions\n");
  const handlers=new Map(),requests=[];
  let detected=["en","vi"],fail=false;
  const options={directory:dir,handle:(name,fn)=>handlers.set(name,fn),win:()=>null,dialog:{showOpenDialog:async()=>({filePaths:[srt]})},tts:{
    googleRequest:async(endpoint,request)=>{
      assert.equal(endpoint,"interactions");
      const body=JSON.parse(request.body);
      assert.equal(body.model,"gemini-3.5-transcribe");
      const config=body.generation_config.transcription_config;
      requests.push(config);
      if(fail)throw Error("mock recognition failure");
      const languages=detected??config.language_codes??["en"];
      return {steps:[{type:"model_output",content:[{annotations:languages.map((language_code,index)=>({type:"word_info",text:"word"+index,language_code,start_offset:index+"s",end_offset:(index+0.5)+"s"}))}]}]};
    }
  }};
  register(options);
  const first=await handlers.get("dub:drop")(source);
  assert.equal(first.sourceLanguage,"auto");
  const automatic=await handlers.get("dub:recognize")();
  assert.equal(requests[0].language_codes,undefined);
  assert.deepEqual(automatic.speechRecognition.detectedLanguages.map(language=>language.label),["英语","越南语"]);
  const originalCues=structuredClone(automatic.cues),originalRecognition=structuredClone(automatic.speechRecognition);
  await handlers.get("dub:source-language")("th-TH");
  assert.deepEqual(handlers.get("dub:state")().cues,originalCues);
  assert.deepEqual(handlers.get("dub:state")().speechRecognition,originalRecognition);
  await assert.rejects(handlers.get("dub:source-language")("invalid-language"),/原视频语言/);
  fail=true;
  await assert.rejects(handlers.get("dub:recognize")(),/mock recognition failure/);
  assert.deepEqual(handlers.get("dub:state")().cues,originalCues);
  assert.deepEqual(handlers.get("dub:state")().speechRecognition,originalRecognition);
  fail=false;detected=["en"];
  const manual=await handlers.get("dub:recognize")();
  assert.deepEqual(requests.at(-1).language_codes,["th-TH"]);
  assert.equal(manual.speechRecognition.languageMismatch,true);
  const secondSource=path.join(dir,"second.mp4"),thirdSource=path.join(dir,"third.mp4");
  fs.copyFileSync(source,secondSource);fs.copyFileSync(source,thirdSource);
  const second=await handlers.get("dub:drop")(secondSource);
  await handlers.get("dub:source-language")("id-ID");
  const third=await handlers.get("dub:drop")(thirdSource);
  await handlers.get("dub:source-language")("ms-MY");
  register(options);
  assert.equal(handlers.get("dub:state")().sourceLanguage,"ms-MY");
  detected=null;
  const beforeBatch=requests.length;
  for(const p of [second,third]){await handlers.get("dub:select")(p.id);await handlers.get("dub:recognize")();}
  assert.deepEqual(requests.slice(beforeBatch).map(config=>config.language_codes),[["id-ID"],["ms-MY"]]);
  assert.equal(handlers.get("dub:state")().id,third.id);
  await handlers.get("dub:select")(second.id);
  assert.equal(handlers.get("dub:state")().speechRecognition.detectedLanguages[0].label,"印度尼西亚语");
  assert.equal(handlers.get("dub:state")().sourceLanguage,"id-ID");
  await handlers.get("dub:select")(first.id);
  assert.equal(handlers.get("dub:state")().sourceLanguage,"th-TH");
  detected=[undefined];
  const unknown=await handlers.get("dub:recognize")();
  assert.deepEqual(unknown.speechRecognition.detectedLanguages,[]);
  assert.equal(unknown.speechRecognition.languageMismatch,false);
  await handlers.get("dub:subtitles")();
  assert.equal(handlers.get("dub:state")().speechRecognition,null);
});

test("two exported cues keep their offsets, silence and cached audio on restart",{skip:!fs.existsSync(ffmpeg)||!fs.existsSync(ffprobe)},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"video-dub-test-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const source=path.join(dir,"source.mp4"),srt=path.join(dir,"source.srt"),output=path.join(dir,"output.wav");
  execFileSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i","color=s=160x90:r=25","-t","10","-c:v","libx264","-pix_fmt","yuv420p",source]);
  fs.writeFileSync(srt,"1\n00:00:01,000 --> 00:00:03,000\nOne\n\n2\n00:00:06,000 --> 00:00:08,000\nTwo\n");
  const clip=path.join(dir,"clip.wav");
  execFileSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i","sine=frequency=440:duration=1","-ar","24000",clip]);
  let calls=0,allowSuggestion=false,correctionMode=false;const handlers=new Map();
  const options={directory:dir,handle:(name,fn)=>handlers.set(name,fn),win:()=>null,dialog:{showOpenDialog:async()=>({filePaths:[srt]}),showSaveDialog:async()=>({filePath:output})},tts:{
    generate:async()=>{calls++;return {bytes:fs.readFileSync(clip)};},
    googleRequest:async(_endpoint,request)=>{
      if(!allowSuggestion)throw Error("Network unexpected");
      const body=JSON.parse(request.body);
      const input=JSON.parse(body.contents[0].parts[0].text);
      const instruction=body.systemInstruction.parts[0].text;
      const data=Array.isArray(input)?(instruction.includes("{id,translated}")?input.map(c=>({id:c.id,translated:correctionMode?c.original:c.text+" translated"})):input.map(c=>({id:c.id,issues:correctionMode&&c.translation==="One translated"?["新增词语"]:[]}))):{candidate:"Two"};
      return {candidates:[{content:{parts:[{text:JSON.stringify(data)}]}}]};
    }
  }};
  register(options);
  await handlers.get("dub:drop")(source);
  const project=await handlers.get("dub:subtitles")();
  for(const cue of project.cues)await handlers.get("dub:edit")({id:cue.id,field:"translated",value:cue.text});
  const settings={voice:"Kore",rate:0,style:""};
  await handlers.get("dub:synth")(settings);
  assert.equal(calls,2);
  register(options);
  await handlers.get("dub:synth")(settings);
  assert.equal(calls,2);
  const exported=await handlers.get("dub:export")("wav");
  assert.equal(exported.exports.wav,true);
  const pcm=execFileSync(ffmpeg,["-hide_banner","-loglevel","error","-i",output,"-f","s16le","-"],{maxBuffer:1024*1024});
  assert.equal(pcm.length,10*24000*2);
  const energy=second=>pcm.subarray(second*48000,(second+1)*48000).some(v=>v!==0);
  assert.equal(energy(0),false);assert.equal(energy(1),true);assert.equal(energy(2),false);
  assert.equal(energy(5),false);assert.equal(energy(6),true);assert.equal(energy(7),false);
  await handlers.get("dub:edit")({id:project.cues[0].id,field:"translated",value:"Changed"});
  await handlers.get("dub:synth")(settings);
  assert.equal(calls,3);
  const id=project.cues[0].id;
  await handlers.get("dub:edit")({id,field:"end",value:5.9});
  await handlers.get("dub:edit")({id,field:"start",value:5.1});
  const fitted=await handlers.get("dub:fit")(id);
  assert.equal(fitted.cues[0].translated,"Changed");
  assert.ok(fitted.cues[0].audio.speed<=1.2);
  assert.ok(fitted.cues[0].audio.duration<=0.905);
  assert.equal(calls,3);
  const second=project.cues[1].id;
  await handlers.get("dub:edit")({id:second,field:"translated",value:"Number two"});
  await handlers.get("dub:synth")(settings);
  await handlers.get("dub:edit")({id:second,field:"end",value:9.9});
  await handlers.get("dub:edit")({id:second,field:"start",value:9.5});
  allowSuggestion=true;
  const suggested=await handlers.get("dub:fit")(second);
  assert.equal(suggested.cues[1].fitSuggestion,"Two");
  assert.equal(suggested.cues[1].translated,"Number two");
  assert.equal(calls,4);
  // Keep the existing task on importing another video with the same basename.
  const other=path.join(dir,"other");fs.mkdirSync(other);
  const secondSource=path.join(other,"source.mp4");fs.copyFileSync(source,secondSource);
  const secondProject=await handlers.get("dub:drop-many")([secondSource,source]);
  assert.equal(secondProject.id,project.id);
  assert.equal(handlers.get("dub:list")().projects.length,2);
  const otherId=handlers.get("dub:list")().projects.find(p=>p.id!==project.id).id;
  await handlers.get("dub:select")(otherId);
  const otherProject=await handlers.get("dub:subtitles")();
  for(const cue of otherProject.cues)await handlers.get("dub:edit")({id:cue.id,field:"translated",value:cue.text+" other"});
  await handlers.get("dub:select")(project.id);
  options.dialog.showOpenDialog=async()=>({filePaths:[other]});
  const saveDialog=options.dialog.showSaveDialog;
  for(const [id,name] of [[project.id,"source.th-TH.srt"],[otherId,"source.th-TH-2.srt"]]){
    await handlers.get("dub:select")(id);
    options.dialog.showSaveDialog=async()=>({filePath:path.join(other,name)});
    await handlers.get("dub:export")("srt");
  }
  options.dialog.showSaveDialog=saveDialog;
  await handlers.get("dub:select")(project.id);
  assert.ok(fs.readFileSync(path.join(other,"source.th-TH.srt"),"utf8").includes("Changed"));
  assert.ok(fs.readFileSync(path.join(other,"source.th-TH-2.srt"),"utf8").includes("One other"));
  register(options);
  assert.equal(handlers.get("dub:state")().id,project.id);
  assert.equal(handlers.get("dub:list")().projects.length,2);
  await handlers.get("dub:select")(otherId);
  assert.equal(handlers.get("dub:state")().cues[0].translated,"One other");
  const thirdSource=path.join(dir,"empty.mp4");fs.copyFileSync(source,thirdSource);
  const thirdProject=await handlers.get("dub:drop")(thirdSource);
  await handlers.get("dub:select")(otherId);
  await handlers.get("dub:edit")({id:otherProject.cues[0].id,field:"translated",value:""});
  await handlers.get("dub:select")(thirdProject.id);
  await assert.rejects(handlers.get("dub:translate")("th-TH"));
  await handlers.get("dub:select")(otherId);
  await handlers.get("dub:translate")("th-TH");
  assert.equal(handlers.get("dub:state")().id,otherId);
  assert.equal(handlers.get("dub:state")().cues[0].translated,"One translated");
  await handlers.get("dub:synth")(settings);
  assert.equal(handlers.get("dub:list")().projects.find(p=>p.id===otherId).generated,2);
  const oldSignature=handlers.get("dub:state")().cues[0].audio.signature;
  const doubaoSettings={model:"doubao-seed-tts-3.0",voice:require("../app/doubao-tts.cjs").voices[0].name,rate:50,style:""};
  await handlers.get("dub:settings")(doubaoSettings);
  await assert.rejects(handlers.get("dub:mix-preview")(),/其他模型/);
  const doubaoProject=await handlers.get("dub:synth")(doubaoSettings);
  assert.equal(doubaoProject.model,"doubao-seed-tts-3.0");
  assert.equal(doubaoProject.cues[0].audio.model,"doubao-seed-tts-3.0");
  assert.notEqual(doubaoProject.cues[0].audio.signature,oldSignature);
  register(options);
  assert.equal(handlers.get("dub:state")().model,"doubao-seed-tts-3.0");
  correctionMode=true;
  const beforeReview=handlers.get("dub:state")();
  const secondReview=beforeReview.cues[1].review;
  const oneReview=await handlers.get("dub:review")(beforeReview.cues[0].id);
  assert.equal(oneReview.cues[0].review.length,1);
  assert.deepEqual(oneReview.cues[1].review,secondReview);
  const reviewed=await handlers.get("dub:review")();
  assert.equal(reviewed.cues[0].review.length,1);
  const untouched=reviewed.cues[1].audio.signature;
  const corrected=await handlers.get("dub:correct")();
  assert.equal(corrected.cues[0].translated,"One");
  assert.equal(corrected.cues[0].beforeCorrection.translated,"One translated");
  assert.deepEqual(corrected.cues[0].review,[]);
  assert.equal(corrected.cues[0].audio,null);
  assert.equal(corrected.cues[1].audio.signature,untouched);
  correctionMode=false;
  const otherCue=JSON.parse(JSON.stringify(corrected.cues[1]));
  const retranslated=await handlers.get("dub:translate")(corrected.locale,corrected.cues[0].id);
  assert.equal(retranslated.cues[0].translated,"One translated");
  assert.equal(retranslated.cues[0].review,null);
  assert.deepEqual(retranslated.cues[1],otherCue);
  await assert.rejects(handlers.get("dub:translate")("en-US",corrected.cues[0].id),/全文翻译/);
  await assert.rejects(handlers.get("dub:translate")(corrected.locale,"missing"),/有效的原文字幕/);
  // Migration leaves the old manifest intact and retains the project ID.
  const legacyRoot=path.join(dir,"legacy","video-dubbing");fs.mkdirSync(legacyRoot,{recursive:true});
  const legacyFile=path.join(legacyRoot,"project.json");fs.writeFileSync(legacyFile,JSON.stringify(otherProject));
  register({...options,directory:path.join(dir,"legacy")});
  assert.equal(handlers.get("dub:state")().id,otherId);
  assert.equal(handlers.get("dub:list")().projects.length,1);
  assert.ok(fs.existsSync(legacyFile));
});

test("overlapping direct exports ask first and mix both clips without shifting them",{skip:!fs.existsSync(ffmpeg)||!fs.existsSync(ffprobe)},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"video-dub-overlap-test-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const source=path.join(dir,"source.mp4"),srt=path.join(dir,"source.srt"),clip=path.join(dir,"clip.wav");
  const ff=args=>execFileSync(ffmpeg,["-hide_banner","-loglevel","error",...args]);
  ff(["-f","lavfi","-i","color=s=160x90:r=25","-t","4","-c:v","libx264","-pix_fmt","yuv420p",source]);
  ff(["-f","lavfi","-i","sine=frequency=440:duration=1","-ar","24000",clip]);
  fs.writeFileSync(srt,"1\n00:00:01,000 --> 00:00:01,800\nOne\n\n2\n00:00:01,500 --> 00:00:02,300\nTwo\n");
  const handlers=new Map(), calls=[];
  let response=0;
  register({directory:dir,handle:(name,fn)=>handlers.set(name,fn),win:()=>null,
    dialog:{showOpenDialog:async()=>({filePaths:[srt]}),
      showMessageBox:async(_win,options)=>{calls.push("confirm");assert.equal(options.defaultId,0);assert.equal(options.cancelId,0);assert.match(options.detail,/同时播放/);return {response};},
      showSaveDialog:async(_win,options)=>{const kind=options.filters[0].extensions[0];calls.push("save:"+kind);return {filePath:path.join(dir,"out."+kind)};}},
    tts:{generate:async()=>({bytes:fs.readFileSync(clip)})}});
  await handlers.get("dub:drop")(source);
  const p=await handlers.get("dub:subtitles")();
  for(const c of p.cues)await handlers.get("dub:edit")({id:c.id,field:"translated",value:c.text});
  await handlers.get("dub:synth")({voice:"Kore",rate:0,style:""});
  assert.equal(await handlers.get("dub:export")("wav"),null);
  assert.deepEqual(calls,["confirm"]);
  assert.equal(fs.existsSync(path.join(dir,"out.wav")),false);
  await assert.rejects(handlers.get("dub:mix-preview")(),/超出可用时间/);
  await handlers.get("dub:export")("srt");
  assert.deepEqual(calls,["confirm","save:srt"]);
  response=1;
  await handlers.get("dub:export")("wav");
  await handlers.get("dub:export")("mp4");
  assert.deepEqual(calls,["confirm","save:srt","confirm","save:wav","confirm","save:mp4"]);
  assert.ok(fs.statSync(path.join(dir,"out.mp4")).size>0);
  const solo=ff(["-i",clip,"-f","s16le","-"]), merged=ff(["-i",path.join(dir,"out.wav"),"-f","s16le","-"]);
  assert.equal(merged.length,4*24000*2);
  const sample=24;
  assert.notEqual(solo.readInt16LE(sample*2),0);
  assert.equal(merged.readInt16LE((24000+sample)*2),solo.readInt16LE(sample*2));
  assert.equal(merged.readInt16LE((36000+sample)*2),solo.readInt16LE((12000+sample)*2)+solo.readInt16LE(sample*2));
  assert.equal(merged.readInt16LE((48000+sample)*2),solo.readInt16LE((12000+sample)*2));
  const previous=calls.length;
  await handlers.get("dub:edit")({id:p.cues[1].id,field:"end",value:4});
  await handlers.get("dub:edit")({id:p.cues[1].id,field:"start",value:3.5});
  await assert.rejects(handlers.get("dub:export")("wav"),/超出视频结尾/);
  assert.equal(calls.length,previous);
});

test("language versions reuse source cues and keep independent translated data and audio",async t=>{
  const {handlers,options}=seededProjects(t,1,2);
  const original=handlers.get("dub:state")();
  const oldCues=original.cues.map(c=>[c.start,c.end,c.text,c.translated]);
  await assert.rejects(handlers.get("dub:language-version")("unknown"),/受支持/);
  const alt=await handlers.get("dub:language-version")("vi-VN");
  assert.notEqual(alt.id,original.id);
  assert.equal(alt.source,original.source);
  assert.equal(alt.locale,"vi-VN");
  assert.deepEqual(alt.cues.map(c=>[c.start,c.end,c.text,c.translated]),oldCues.map(([start,end,text])=>[start,end,text,""]));
  assert.ok(alt.cues.every((c,i)=>!c.audio&&c.id!==original.cues[i].id));
  await handlers.get("dub:edit")({id:alt.cues[0].id,field:"translated",value:"Vietnamese draft"});
  await assert.rejects(handlers.get("dub:translate")("id-ID"),/语言版本/);
  const parent=await handlers.get("dub:language-version")("th-TH");
  assert.equal(parent.id,original.id);
  assert.deepEqual(parent.cues.map(c=>[c.start,c.end,c.text,c.translated]),oldCues);
  register(options);
  const same=await handlers.get("dub:language-version")("vi-VN");
  assert.equal(same.id,alt.id);assert.equal(same.cues[0].translated,"Vietnamese draft");
  assert.equal(handlers.get("dub:list")().projects.length,2);
});

test("glossary is locale-scoped and back translation preserves approved text",async t=>{
  const sent=[];
  const {handlers,options}=seededProjects(t,1,1,async(input,instruction)=>{
    sent.push({input,instruction});
    if(!Array.isArray(input))return {backTranslation:"用于核对的回译"};
    return input.map(({id})=>({id,translated:"T1"}));
  });
  await handlers.get("dub:edit")({id:"cue-0-0",field:"text",value:"Source item"});
  await handlers.get("dub:save-glossary")("Source=T1\nElsewhere=Never");
  await assert.rejects(handlers.get("dub:save-glossary")("A=one\na=two"),/重复/);
  const translated=await handlers.get("dub:translate")("th-TH");
  assert.deepEqual(sent[0].input[0].glossary,[{from:"Source",to:"T1"}]);
  assert.equal(translated.cues[0].translated,"T1");
  const reviewed=await handlers.get("dub:back-translate")("cue-0-0");
  assert.deepEqual(sent[1].input,{locale:"th-TH",translation:"T1"});
  assert.equal(reviewed.cues[0].translated,"T1");
  assert.equal(reviewed.cues[0].backTranslation.text,"用于核对的回译");
  const other=await handlers.get("dub:language-version")("vi-VN");
  assert.equal(other.glossary,"");
  register(options);
  const saved=await handlers.get("dub:language-version")("th-TH");
  assert.match(saved.glossary,/Source=T1/);assert.equal(saved.cues[0].translated,"T1");
});

test("MP4 can mix local music and burn translated captions without changing WAV or source",{skip:!fs.existsSync(ffmpeg)||!fs.existsSync(ffprobe)},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"video-dub-render-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const assets=path.join(dir,"素材 [test]");fs.mkdirSync(assets);
  const files=Object.fromEntries(["source.mp4","source.srt","voice.wav","music.wav"].map(name=>[name,path.join(assets,name)]));
  const ff=args=>execFileSync(ffmpeg,["-hide_banner","-loglevel","error",...args],{maxBuffer:1024*1024});
  ff(["-f","lavfi","-i","color=c=black:s=320x180:r=25","-f","lavfi","-i","sine=frequency=400:duration=4","-t","4","-c:v","libx264","-pix_fmt","yuv420p",files["source.mp4"]]);
  fs.writeFileSync(files["source.srt"],"1\n00:00:01,000 --> 00:00:02,500\nHello\n");
  ff(["-f","lavfi","-i","sine=frequency=800:duration=0.7","-ar","24000",files["voice.wav"]]);
  ff(["-f","lavfi","-i","sine=frequency=220:duration=3","-ar","24000",files["music.wav"]]);
  const sourceHash=require("node:crypto").createHash("sha256").update(fs.readFileSync(files["source.mp4"])).digest("hex");
  const h=new Map();let chosen=files["source.srt"],out=path.join(dir,"plain.mp4");
  const opts={directory:dir,handle:(name,fn)=>h.set(name,fn),win:()=>null,
    dialog:{showOpenDialog:async()=>({filePaths:[chosen]}),showSaveDialog:async()=>({filePath:out})},
    tts:{generate:async()=>({bytes:fs.readFileSync(files["voice.wav"])})}};
  register(opts);
  await h.get("dub:drop")(files["source.mp4"]);
  const p=await h.get("dub:subtitles")();
  await h.get("dub:edit")({id:p.cues[0].id,field:"translated",value:"ทดสอบ字幕 Test"});
  await h.get("dub:synth")({voice:"Kore",rate:0,style:""});
  await h.get("dub:export")("mp4");
  chosen=files["music.wav"];
  await h.get("dub:pick-music")();
  await h.get("dub:render-settings")({burn:true,volume:20});
  register(opts);
  assert.equal(h.get("dub:state")().renderSettings.burn,true);
  out=path.join(dir,"composite.mp4");
  await h.get("dub:export")("mp4");
  const composite=out;
  const readFrame=name=>ff(["-ss","1.4","-i",name,"-frames:v","1","-an","-pix_fmt","gray","-f","rawvideo","-"]);
  const plain=readFrame(path.join(dir,"plain.mp4")), burned=readFrame(composite);
  assert.ok(burned.filter(n=>n>180).length>plain.filter(n=>n>180).length+25,"subtitle visible in decoded frame");
  const preVoice=name=>ff(["-i",name,"-t","0.5","-vn","-ar","24000","-ac","1","-f","s16le","-"]);
  assert.ok(preVoice(composite).some(n=>n!==0),"music starts before the voice");
  out=path.join(dir,"voice-only.wav");
  await h.get("dub:export")("wav");
  assert.ok(preVoice(out).every(n=>n===0),"WAV remains voice-only");
  const meta=JSON.parse(execFileSync(ffprobe,["-v","error","-show_entries","format=duration","-of","json",composite],{encoding:"utf8"}));
  assert.ok(Math.abs(Number(meta.format.duration)-4)<0.06);
  assert.equal(require("node:crypto").createHash("sha256").update(fs.readFileSync(files["source.mp4"])).digest("hex"),sourceHash);
  await h.get("dub:render-settings")({removeMusic:true,burn:false});
  assert.equal(h.get("dub:state")().renderSettings.music,null);
  await h.get("dub:mode")({mode:"custom"});
  await h.get("dub:script")({text:"直接配音",start:0,end:3});
  await h.get("dub:synth")({voice:"Kore",rate:0,style:""});
  out=path.join(dir,"custom.mp4");
  await h.get("dub:export")("mp4");
  assert.ok(preVoice(out).some(n=>n!==0));
  await h.get("dub:mode")({mode:"original"});
  await h.get("dub:synth")({voice:"Kore",rate:0,style:""});
  const peaks=[];
  for(const original of [0,20,100]){
    await h.get("dub:render-settings")({original});
    out=path.join(dir,"original-"+original+".mp4");
    await h.get("dub:export")("mp4");
    const data=preVoice(out);
    peaks.push(Math.max(...new Int16Array(data.buffer,data.byteOffset,data.length/2)));
  }
  assert.ok(peaks[0]===0&&peaks[1]>0&&peaks[2]>peaks[1]*3);
  const original=h.get("dub:state")();
  const custom=await h.get("dub:mode")({mode:"custom"});
  assert.notEqual(original.output,custom.output);
  assert.deepEqual(fs.readFileSync(custom.output),fs.readFileSync(path.join(dir,"custom.mp4")));
  assert.ok(custom.exports.mp4&&custom.cues[0].audioValid);
  const restored=await h.get("dub:mode")({mode:"original"});
  assert.equal(restored.output,original.output);
  assert.ok(restored.exports.mp4&&restored.cues[0].audioValid);
});
