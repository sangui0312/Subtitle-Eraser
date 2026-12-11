"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {execFileSync}=require("node:child_process");
const {defaultSettings,normalizeOcrSettings,groupFrames,recognizeVisualSubtitles}=require("../app/visual-subtitles.cjs");
const {register}=require("../app/video-dubbing.cjs");

const response=result=>({candidates:[{content:{parts:[{text:JSON.stringify(result)}]}}]});

test("visual subtitles preserve frame times, repeated text, gaps and uncertain blank captions",()=>{
  const cues=groupFrames([
    {text:"第 2 件半价",uncertain:false},
    {text:"第 2 件半价",uncertain:true},
    {text:"",uncertain:false},
    {text:"第 2 件半价",uncertain:false},
    {text:"",uncertain:true},
  ],4,1.1);
  assert.deepEqual(cues.map(({start,end,text,ocrUncertain})=>({start,end,text,ocrUncertain})),[
    {start:0,end:0.5,text:"第 2 件半价",ocrUncertain:true},
    {start:0.75,end:1,text:"第 2 件半价",ocrUncertain:false},
    {start:1,end:1.1,text:"",ocrUncertain:true},
  ]);
  assert.deepEqual(normalizeOcrSettings(),defaultSettings);
  assert.throws(()=>normalizeOcrSettings({region:{x:0.9,y:0,width:0.5,height:1},fps:2}),/字幕区域/);
});

test("failed visual recognition resumes completed image batches without resubmitting them",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"visual-ocr-retry-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const project={source:"fixture.mp4",duration:13,sourceSize:100,sourceMtime:100};
  const ffmpeg=async args=>{
    const pattern=args.at(-1);
    for(let i=0;i<26;i++)fs.writeFileSync(pattern.replace("%05d",String(i).padStart(5,"0")),Buffer.from("fixture-frame-"+i));
  };
  const batches=[];
  let fail=true;
  const request=async(_endpoint,body)=>{
    const ids=body.contents[0].parts.filter(p=>p.text).map(p=>JSON.parse(p.text).id);
    batches.push(ids);
    if(fail&&batches.length===2)return response([]);
    return response(ids.map(id=>({id,text:"字幕",uncertain:false})));
  };
  const run=()=>recognizeVisualSubtitles({project,settings:defaultSettings,directory:dir,ffmpeg,request,report:()=>{}});
  await assert.rejects(run(),/缺帧/);
  assert.equal(fs.readdirSync(dir).some(name=>name.startsWith("ocr-frames-")),false);
  assert.ok(fs.existsSync(path.join(dir,"ocr-progress.json")));
  fail=false;
  const cues=await run();
  assert.deepEqual(batches.map(batch=>batch[0]),[0,12,12,24]);
  assert.equal(cues.length,1);
  assert.equal(cues[0].end,13);
  assert.equal(fs.existsSync(path.join(dir,"ocr-progress.json")),false);
});

const media=process.env.SUBTITLE_TEST_FFMPEG_DIR||path.resolve(__dirname,"../../Infinite-Canvas-main/tools/ffmpeg");
const ffmpeg=path.join(media,"ffmpeg.exe"),ffprobe=path.join(media,"ffprobe.exe");
test("silent MP4 uses cropped frames, preserves cues on failure, verifies original and exports dubbing",{
  skip:!fs.existsSync(ffmpeg)||!fs.existsSync(ffprobe)
},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"visual-ocr-video-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const source=path.join(dir,"silent.mp4"),srt=path.join(dir,"original.srt"),clip=path.join(dir,"clip.wav"),output=path.join(dir,"dubbed.mp4");
  execFileSync(ffmpeg,["-hide_banner","-loglevel","error",
    "-f","lavfi","-i","color=c=black:s=320x180:r=25:d=1",
    "-f","lavfi","-i","color=c=red:s=320x180:r=25:d=1",
    "-f","lavfi","-i","color=c=blue:s=320x180:r=25:d=1",
    "-filter_complex","[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]","-map","[v]","-c:v","libx264","-pix_fmt","yuv420p",source]);
  execFileSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i","sine=frequency=440:duration=0.2","-ar","24000",clip]);
  fs.writeFileSync(srt,"1\n00:00:00,000 --> 00:00:01,000\nOriginal subtitle\n");
  const handlers=new Map(),ocrIds=[];
  let fail=true;
  const options={directory:dir,handle:(name,fn)=>handlers.set(name,fn),win:()=>null,dialog:{
    showOpenDialog:async()=>({filePaths:[srt]}),showSaveDialog:async()=>({filePath:output}),
  },tts:{
    generate:async()=>({bytes:fs.readFileSync(clip)}),
    googleRequest:async(_endpoint,request)=>{
      const body=JSON.parse(request.body);
      if(body.systemInstruction.parts[0].text.includes("画面字幕 OCR")){
        if(fail)throw Error("fixture network failure");
        const parts=body.contents[0].parts;
        const ids=parts.filter(p=>p.text).map(p=>JSON.parse(p.text).id);
        ocrIds.push(...ids);
        for(const part of parts.filter(p=>p.inlineData)){
          const size=execFileSync(ffprobe,["-v","error","-f","mjpeg","-show_entries","stream=width,height","-of","csv=p=0","pipe:0"],{
            input:Buffer.from(part.inlineData.data,"base64"),encoding:"utf8"
          }).trim();
          assert.equal(size,"160,90");
        }
        return response(ids.map(id=>({id,text:id===0?"第一句":id===2?"":"第三句",uncertain:id===2})));
      }
      const input=JSON.parse(body.contents[0].parts[0].text);
      return response(input.map(c=>({id:c.id,translated:c.text+" translated"})));
    },
  }};
  register(options);
  const imported=await handlers.get("dub:drop")(source);
  assert.equal(imported.hasAudio,false);
  const existing=await handlers.get("dub:subtitles")();
  const settings={region:{x:0.25,y:0.5,width:0.5,height:0.5},fps:2};
  await handlers.get("dub:ocr-settings")(settings);
  await assert.rejects(handlers.get("dub:ocr")(),/fixture network failure/);
  assert.deepEqual(handlers.get("dub:state")().cues,existing.cues);
  fail=false;
  const recognized=await handlers.get("dub:ocr")();
  assert.deepEqual(ocrIds,[0,2,4]);
  assert.deepEqual(recognized.cues.map(c=>[c.start,c.end,c.text,c.ocrUncertain]),[
    [0,1,"第一句",false],[1,2,"",true],[2,3,"第三句",false]
  ]);
  const uncertain=recognized.cues[1].id;
  await assert.rejects(handlers.get("dub:translate")("th-TH"),/待核对/);
  await assert.rejects(handlers.get("dub:ocr-confirm")(uncertain),/原文/);
  await handlers.get("dub:edit")({id:uncertain,field:"text",value:"第二句"});
  await handlers.get("dub:ocr-confirm")(uncertain);
  await handlers.get("dub:translate")("th-TH");
  await handlers.get("dub:synth")({voice:"Kore",rate:0,style:""});
  await handlers.get("dub:export")("mp4");
  const metadata=JSON.parse(execFileSync(ffprobe,["-v","error","-show_streams","-of","json",output],{encoding:"utf8"}));
  assert.deepEqual(metadata.streams.map(s=>s.codec_type),["video","audio"]);
  register(options);
  assert.deepEqual(handlers.get("dub:state")().ocrSettings,settings);
  assert.ok(handlers.get("dub:state")().cues.every(c=>c.ocrSource&&!c.ocrUncertain&&c.audio));
  await handlers.get("dub:ocr-remove")(uncertain);
  const priorCues=JSON.parse(JSON.stringify(handlers.get("dub:state")().cues));
  assert.equal(priorCues.length,2);
  const secondSource=path.join(dir,"silent-second.mp4");
  fs.copyFileSync(source,secondSource);
  const second=await handlers.get("dub:drop")(secondSource);
  await handlers.get("dub:ocr-settings")(settings);
  const previousRequests=ocrIds.length;
  await handlers.get("dub:batch")({ids:[imported.id,second.id],operation:"ocr"});
  assert.deepEqual(ocrIds.slice(previousRequests),[0,2,4]);
  assert.equal(handlers.get("dub:state")().id,second.id);
  assert.equal(handlers.get("dub:state")().cues.length,3);
  await handlers.get("dub:select")(imported.id);
  assert.deepEqual(handlers.get("dub:state")().cues,priorCues);
});
