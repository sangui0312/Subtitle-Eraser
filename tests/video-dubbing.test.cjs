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
test("two exported cues keep their offsets, silence and cached audio on restart",{skip:!fs.existsSync(ffmpeg)||!fs.existsSync(ffprobe)},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"video-dub-test-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const source=path.join(dir,"source.mp4"),srt=path.join(dir,"source.srt"),output=path.join(dir,"output.wav");
  execFileSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i","color=s=160x90:r=25","-t","10","-c:v","libx264","-pix_fmt","yuv420p",source]);
  fs.writeFileSync(srt,"1\n00:00:01,000 --> 00:00:03,000\nOne\n\n2\n00:00:06,000 --> 00:00:08,000\nTwo\n");
  const clip=path.join(dir,"clip.wav");
  execFileSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i","sine=frequency=440:duration=1","-ar","24000",clip]);
  let calls=0,allowSuggestion=false;const handlers=new Map();
  const options={directory:dir,handle:(name,fn)=>handlers.set(name,fn),win:()=>null,dialog:{showOpenDialog:async()=>({filePaths:[srt]}),showSaveDialog:async()=>({filePath:output})},tts:{
    generate:async()=>{calls++;return {bytes:fs.readFileSync(clip)};},
    googleRequest:async(_endpoint,request)=>{
      if(!allowSuggestion)throw Error("Network unexpected");
      const body=JSON.parse(request.body);
      const input=JSON.parse(body.contents[0].parts[0].text);
      const data=Array.isArray(input)?(body.systemInstruction.parts[0].text.includes("{id,translated}")?input.map(c=>({id:c.id,translated:c.text+" translated"})):[{id:input[0].id,issues:[]}]):{candidate:"Two"};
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
  await handlers.get("dub:export")("wav");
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
  // Migration leaves the old manifest intact and retains the project ID.
  const legacyRoot=path.join(dir,"legacy","video-dubbing");fs.mkdirSync(legacyRoot,{recursive:true});
  const legacyFile=path.join(legacyRoot,"project.json");fs.writeFileSync(legacyFile,JSON.stringify(otherProject));
  register({...options,directory:path.join(dir,"legacy")});
  assert.equal(handlers.get("dub:state")().id,otherId);
  assert.equal(handlers.get("dub:list")().projects.length,1);
  assert.ok(fs.existsSync(legacyFile));
});
