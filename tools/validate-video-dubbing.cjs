"use strict";
const {app,net,safeStorage}=require("electron");
const fs=require("node:fs");
const path=require("node:path");
const {execFileSync}=require("node:child_process");
const {register}=require("../app/tts.cjs");
const dubbing=require("../app/video-dubbing.cjs");
const root=path.resolve(__dirname,"..");
const profile=path.join(root,"validation","tts-test-profile");
const fixture=path.join(root,"validation","video-translation-phase1","source.mp4");
const destination=path.join(root,"validation","video-translation-phase2");
const media=path.resolve(root,"../Infinite-Canvas-main/tools/ffmpeg");
app.setPath("userData",profile);
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  fs.mkdirSync(destination,{recursive:true});
  const handlers=new Map(),handle=(name,action)=>handlers.set(name,action);
  const tts=register({directory:profile,safeStorage,handle,fetcher:(url,opts)=>net.fetch(url,opts)});
  if(!handlers.get("tts:config")().googleHasKey)throw Error("Missing test Key");
  if(process.argv.includes("--correction")){
    const correctionDir=path.join(root,"validation","video-translation-correction");
    fs.mkdirSync(correctionDir,{recursive:true});
    const sourceSrt=path.join(correctionDir,"source.srt");
    fs.writeFileSync(sourceSrt,"1\n00:00:00,000 --> 00:00:06,000\n第二件半价，每人限购两件。\n","utf8");
    dubbing.register({directory:correctionDir,handle,tts,win:()=>null,dialog:{showOpenDialog:async()=>({filePaths:[sourceSrt]})}});
    await handlers.get("dub:drop")(fixture);
    const initial=await handlers.get("dub:subtitles")();
    const id=initial.cues[0].id;
    await handlers.get("dub:edit")({id,field:"translated",value:"สินค้าทุกชิ้นลดครึ่งราคา"});
    const reviewed=await handlers.get("dub:review")();
    if(!reviewed.cues[0].review.length)throw Error("Incorrect promotion was not flagged");
    const corrected=await handlers.get("dub:correct")(id);
    const cue=corrected.cues[0];
    if(!cue.beforeCorrection||cue.translated===cue.beforeCorrection.translated)throw Error("Correction not applied");
    console.log(JSON.stringify({source:cue.text,previous:cue.beforeCorrection,corrected:cue.translated,review:cue.review}));
    app.exit(0);return;
  }
  await handlers.get("tts:check")();
  console.log("All three model connection checks passed");
  const sourceSrt=path.join(destination,"source.srt");
  let nextExport="";
  const options={directory:path.join(destination,"project"),handle,tts,win:()=>null,dialog:{
    showOpenDialog:async()=>({filePaths:[sourceSrt]}),
    showSaveDialog:async(_win,{defaultPath})=>({filePath:path.join(destination,nextExport||defaultPath)})
  }};
  dubbing.register(options);
  let project=handlers.get("dub:state")();
  if(!process.argv.includes("--resume")){
  project=await handlers.get("dub:drop")(fixture);
  project=await handlers.get("dub:recognize")();
  console.log("Recognized",project.cues.length,"timed cues");
  fs.writeFileSync(path.join(destination,"recognized.json"),JSON.stringify(project.cues,null,2));
  // Exercise full export with a single intentionally timed narration, allowing
  // a full-length translation instead of repeatedly paying for short segments.
  const narration=JSON.parse(fs.readFileSync(path.join(root,"validation","video-translation-phase1","transcript.json"),"utf8")).transcript;
  fs.writeFileSync(sourceSrt,"1\n00:00:00,000 --> 00:00:30,000\n"+narration+"\n");
  project=await handlers.get("dub:subtitles")();
  project=await handlers.get("dub:translate")("th-TH");
  console.log("Translation:",project.cues[0].translated);
  project=await handlers.get("dub:synth")({id:project.cues[0].id,voice:"Kore",rate:0,style:"Natural product narration"});
  }
  if(project.cues[0].audio.duration>30)throw Error("Thai narration exceeds 30-second fixture");
  const before=project.cues[0].audio.signature;
  dubbing.register(options);
  project=handlers.get("dub:state")();
  if(project.cues[0].audio.signature!==before)throw Error("Project recovery failed");
  const audio=await handlers.get("dub:preview")(project.cues[0].id);
  if(audio.toString("ascii",0,4)!=="RIFF")throw Error("Invalid preview WAV");
  for(const kind of ["srt","wav","mp4"]){
    nextExport="result.th-TH."+kind;
    await handlers.get("dub:export")(kind);
  }
  const duration=kind=>Number(execFileSync(path.join(media,"ffprobe.exe"),["-v","error","-show_entries","format=duration","-of","default=noprint_wrappers=1:nokey=1",path.join(destination,"result.th-TH."+kind)],{encoding:"utf8"}).trim());
  for(const kind of ["wav","mp4"]){const actual=duration(kind);if(Math.abs(actual-30)>0.05)throw Error(kind+" duration "+actual);console.log(kind,actual,"seconds");}
  if(process.argv.includes("--review")){
    project=await handlers.get("dub:review")();
    console.log("Review:",JSON.stringify(project.cues.map(c=>c.review)));
  }
  console.log("Recovery, preview, SRT and media export passed");
  app.exit(0);
}).catch(error=>{console.error(error.message);app.exit(1);});
