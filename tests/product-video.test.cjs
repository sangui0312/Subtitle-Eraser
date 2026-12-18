"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {execFileSync,spawnSync}=require("node:child_process");
const {register,metadata,options}=require("../app/product-video.cjs");
const python=process.env.SUBTITLE_PRODUCT_PYTHON||"python";
const media=process.env.SUBTITLE_TEST_FFMPEG_DIR||path.resolve(__dirname,"../../Infinite-Canvas-main/tools/ffmpeg");
const ffmpeg=path.join(media,"ffmpeg.exe"),ffprobe=path.join(media,"ffprobe.exe");

test("product video validates dimensions, rotation, duration, region and mode",()=>{
  const clip={streams:[{codec_type:"video",width:1920,height:1080,avg_frame_rate:"60/1",duration:2,side_data_list:[{rotation:-90}]},{codec_type:"audio"}]};
  assert.deepEqual(metadata(clip),{width:1080,height:1920,duration:2,fps:30,hasAudio:true});
  assert.throws(()=>metadata({streams:[{...clip.streams[0],duration:31}]}),/30 秒/);
  assert.throws(()=>options({mode:"recolor",box:[0,0,1,1],from:"#red",to:"#ffffff",tolerance:30}),/颜色|原色/);
  assert.throws(()=>options({mode:"cutout",box:[0,0,0,1]}),/框选/);
});
const local=fs.existsSync(ffmpeg)&&fs.existsSync(ffprobe)&&spawnSync(python,["-c","import cv2, numpy"],{windowsHide:true}).status===0;
test("product video dialog path tracks movement, recolors, exports real alpha, and retains audio",{skip:!local},async t=>{
  const scratch=fs.mkdtempSync(path.join(os.tmpdir(),"product-video-")), asset=path.join(scratch,"商品 样片");
  fs.mkdirSync(asset);t.after(()=>fs.rmSync(scratch,{recursive:true,force:true}));
  const source=path.join(asset,"样片.mp4"),width=160,height=96,frames=12;
  const ff=(args,input)=>execFileSync(ffmpeg,["-hide_banner","-loglevel","error",...args],{input,windowsHide:true,maxBuffer:4*1024*1024});
  const rgb=Buffer.alloc(width*height*3*frames);
  for(let i=0;i<frames;i++){
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const localX=x-28-2*i;
      const c=y>=33&&y<40&&localX>=11&&localX<23?[250,230,180]:y>=29&&y<63&&localX>=5&&localX<44?[211,37,30]:y>=25&&y<66&&localX>=0&&localX<47?[182,29,24]:[191,166,125];
      const n=((i*height+y)*width+x)*3;
      for(let k=0;k<3;k++)rgb[n+k]=c[k];
    }
  }
  ff(["-f","rawvideo","-pix_fmt","rgb24","-s","160x96","-r","12","-i","pipe:0","-f","lavfi","-i","sine=frequency=330:duration=1",
      "-t","1","-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac",source],rgb);
  const second=path.join(asset,"另一样片.mp4"), invalid=path.join(asset,"损坏.mp4");
  fs.copyFileSync(source,second);fs.writeFileSync(invalid,"not a video");
  const sourceBytes=fs.readFileSync(source), handlers=new Map(), progress=[];
  let cancelled=true, filename=path.join(asset,"输出.mp4"), revealed;
  const engine=register({profile:scratch,handle:(name,fn)=>handlers.set(name,fn),win:()=>null,mediaDir:media,python,report:e=>progress.push(e),
    dialog:{showOpenDialog:async(_win,opts)=>{
      assert.ok(opts.properties.includes("multiSelections"));
      return {filePaths:[source,invalid,second,source]};
    },showSaveDialog:async()=>cancelled?{canceled:true}:{filePath:filename}},
    shell:{showItemInFolder:value=>{revealed=value;}}});
  const pick=await handlers.get("product:pick")();
  assert.deepEqual(pick.added.map(item=>item.name),["样片.mp4","另一样片.mp4"]);
  const [meta,other]=pick.added;
  assert.equal(pick.duplicates,1);assert.equal(pick.rejected[0].name,"损坏.mp4");
  assert.equal((await handlers.get("product:pick")()).added.length,0);
  assert.equal(meta.width,width);assert.equal(meta.height,height);assert.equal(meta.hasAudio,true);assert.match(meta.frame,/^data:image\/png;base64,/);
  const input={id:meta.id,mode:"recolor",box:[.125,.18,.51,.79],from:"#d3251e",to:"#2051d0",tolerance:40};
  assert.equal(await handlers.get("product:export")(input),null);
  assert.equal(fs.existsSync(filename),false);
  cancelled=false;
  for(const mode of ["recolor","cutout"]){
    filename=path.join(asset,mode+(mode==="cutout"?".webm":".mp4"));
    assert.equal((await handlers.get("product:export")({...input,mode})).name,path.basename(filename));
    assert.equal(engine.isBusy(),false);
    assert.ok(progress.some(p=>p.id===meta.id&&p.frame>1));
    await assert.rejects(handlers.get("product:export")({...input,mode}),/已存在/);
    const media=JSON.parse(execFileSync(ffprobe,["-v","error","-show_streams","-of","json",filename],{encoding:"utf8"}));
    assert.ok(media.streams.some(s=>s.codec_type==="audio"));
    const rgba=ff([...(mode==="cutout"?["-c:v","libvpx-vp9"]:[]),"-i",filename,"-an","-f","rawvideo","-pix_fmt","rgba","pipe:1"]);
    assert.equal(rgba.length,width*height*4*frames);
    const pixel=(i,x,y)=>rgba.subarray(((i*height+y)*width+x)*4,((i*height+y)*width+x)*4+4);
    for(const i of [0,5,11]){
      const center=pixel(i,54+2*i,50),bg=pixel(i,5,5),logo=pixel(i,44+2*i,36);
      if(mode==="cutout"){assert.ok(center[3]>225);assert.ok(bg[3]<5);}
      else{assert.ok(center[2]>center[0]);assert.ok(bg[0]>bg[2]);assert.ok(logo[0]>logo[2]);}
    }
    await handlers.get("product:reveal")(meta.id);assert.equal(revealed,filename);
  }
  const firstOut=filename;
  filename=path.join(asset,"第二个.webm");
  await handlers.get("product:export")({...input,id:other.id,mode:"cutout"});
  await handlers.get("product:reveal")(other.id);assert.equal(revealed,filename);
  await handlers.get("product:reveal")(meta.id);assert.equal(revealed,firstOut);
  assert.equal(await handlers.get("product:remove")(other.id),true);
  await assert.rejects(handlers.get("product:export")({...input,id:other.id}),/重新选择/);
  assert.ok(fs.existsSync(second)&&fs.existsSync(filename));
  const restored=new Map();
  await handlers.get("product:save")([{id:meta.id,settings:{productLeft:"12.5"},changed:true}]);
  register({profile:scratch,handle:(name,fn)=>restored.set(name,fn),mediaDir:media,python,win:()=>null,dialog:{showOpenDialog:async()=>({filePaths:[asset]})}});
  const state=await restored.get("product:restore")();
  assert.equal(state.added.length,1);
  assert.equal(state.added[0].settings.productLeft,"12.5");
  assert.equal(state.added[0].output,path.basename(firstOut));
  const job={...input,id:state.added[0].id,batch:true};
  assert.match(await restored.get("product:preview")(job),/^data:image\/png;base64,/);
  await restored.get("product:folder")();
  const interrupted=restored.get("product:export")(job);
  await restored.get("product:stop")(job.id);
  assert.equal(await interrupted,null);
  assert.ok(!fs.readdirSync(asset).some(name=>name.startsWith(".product-")));
  const collision=path.join(asset,"样片-换色.mp4");
  fs.writeFileSync(collision,"keep");
  assert.equal((await restored.get("product:export")(job)).name,"样片-换色 (2).mp4");
  assert.equal(fs.readFileSync(collision,"utf8"),"keep");
  assert.deepEqual(fs.readFileSync(source),sourceBytes);
  assert.ok(!fs.readdirSync(asset).some(name=>name.startsWith(".product-")));
});
