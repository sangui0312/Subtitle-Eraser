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

test("source language hints persist per project, preserve existing work and are used in batch recognition",{skip:!fs.existsSync(ffmpeg)||!fs.existsSync(ffprobe)},async t=>{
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
  await handlers.get("dub:batch")({ids:[first.id,second.id,third.id],operation:"recognize"});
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
  await handlers.get("dub:batch")({ids:[project.id,otherId],operation:"export",kind:"srt"});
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
  await assert.rejects(handlers.get("dub:batch")({ids:[thirdProject.id,otherId],operation:"translate",locale:"th-TH"}),/批量完成 1\/2/);
  assert.equal(handlers.get("dub:state")().id,otherId);
  assert.equal(handlers.get("dub:state")().cues[0].translated,"One translated");
  assert.ok(handlers.get("dub:list")().projects.find(p=>p.id===thirdProject.id).error);
  await handlers.get("dub:batch")({ids:[otherId],operation:"synth",...settings});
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
