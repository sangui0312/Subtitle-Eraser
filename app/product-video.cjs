"use strict";
const fs=require("node:fs"),path=require("node:path");
const {execFile,spawn}=require("node:child_process");
const {promisify}=require("node:util");
const {randomUUID}=require("node:crypto");
const exec=promisify(execFile);
const extensions=["mp4","mov","mkv","webm"];
const bound=(value,min,max)=>Math.min(max,Math.max(min,value));

function options(input){
  if(!input||!["recolor","cutout"].includes(input.mode))throw Error("请选择视频换色或抠像。");
  const {box}=input;
  if(!Array.isArray(box)||box.length!==4||!box.every(x=>Number.isFinite(x)&&x>=0&&x<=1)||box[2]-box[0]<0.03||box[3]-box[1]<0.03)throw Error("请在首帧框选商品，并留一点背景。");
  const base={mode:input.mode,box:[...box]};
  if(input.mode==="cutout")return base;
  if(!/^#[\da-f]{6}$/i.test(input.from)||!/^#[\da-f]{6}$/i.test(input.to))throw Error("请选择有效的原色和目标色。");
  const tolerance=Number(input.tolerance);
  if(!Number.isFinite(tolerance)||tolerance<8||tolerance>70)throw Error("颜色容差应在 8–70 之间。");
  return {...base,from:input.from,to:input.to,tolerance};
}
function metadata(info){
  const stream=info.streams?.find(s=>s.codec_type==="video"&&!s.disposition?.attached_pic);
  if(!stream)throw Error("文件没有可处理的视频流。");
  let width=Number(stream.width),height=Number(stream.height);
  const rotation=Number(stream.side_data_list?.find(item=>item.rotation!==undefined)?.rotation??stream.tags?.rotate??0);
  if(Math.abs(rotation)%180===90)[width,height]=[height,width];
  const duration=Number(stream.duration||info.format?.duration);
  if(!Number.isFinite(duration)||duration<=0||duration>30.02||!Number.isInteger(width)||!Number.isInteger(height)||Math.min(width,height)<16||Math.max(width,height)>1920)throw Error("请选择不超过 30 秒、最长边不超过 1920 像素的单镜头视频。");
  const [num,den]=String(stream.avg_frame_rate||"").split("/").map(Number);
  const fps=Number.isFinite(num/den)&&num/den>0?bound(num/den,1,30):25;
  return {width:width-width%2,height:height-height%2,duration:Math.min(duration,30),fps:Number(fps.toFixed(6)),hasAudio:info.streams.some(s=>s.codec_type==="audio")};
}
function register({handle,dialog,win,shell,profile,log=()=>{},report=()=>{},mediaDir,python=process.env.SUBTITLE_PRODUCT_PYTHON||"python"}){
  const resourceDir=process.resourcesPath||"";
  const findMedia=()=>mediaDir||[
    path.join(resourceDir,"ffmpeg"),path.resolve(__dirname,"../build/ffmpeg"),path.resolve(__dirname,"../../Infinite-Canvas-main/tools/ffmpeg")
  ].find(d=>fs.existsSync(path.join(d,"ffmpeg.exe"))&&fs.existsSync(path.join(d,"ffprobe.exe")));
  const script=[path.join(resourceDir,"app.asar.unpacked","app","product-video.py"),path.join(__dirname,"product-video.py")].find(f=>fs.existsSync(f));
  const sources=new Map();
  const taskLimit=24;
  let busy=false,activeRender=null;
  handle("product:stop",id=>{
    if(!activeRender||activeRender.id!==id)throw Error("当前视频已结束或尚未开始处理。");
    fs.writeFileSync(activeRender.marker,"stop",{flag:"wx"});
    activeRender.stopped=true;
  });
  const locked=fn=>async(...args)=>{
    if(busy)throw Error("正在处理视频，请稍候。");
    busy=true;
    try{return await fn(...args);}finally{busy=false;}
  };
  const ff=async(tool,args)=>{
    const dir=findMedia();
    if(!dir)throw Error("未找到 FFmpeg / FFprobe。");
    return exec(path.join(dir,tool+".exe"),args,{windowsHide:true,encoding:"buffer",maxBuffer:6*1024*1024,timeout:30000});
  };
  const thumbnail=async(file)=>"data:image/png;base64,"+(await ff("ffmpeg",["-hide_banner","-loglevel","error","-i",file,"-map","0:V:0","-frames:v","1","-vf","scale='min(720,iw)':-2","-f","image2pipe","-vcodec","png","pipe:1"])).stdout.toString("base64");
  function render(input,id){
    return new Promise((resolve,reject)=>{
      const child=spawn(python,[script],{windowsHide:true,stdio:["pipe","pipe","pipe"]});
      let lines="",errors="";
      child.stdin.on("error",()=>{});
      child.stdout.setEncoding("utf8").on("data",chunk=>{
        lines+=chunk;let split;
        while((split=lines.indexOf("\n"))!==-1){
          try{report({...JSON.parse(lines.slice(0,split)),id});}catch{}
          lines=lines.slice(split+1);
        }
      });
      child.stderr.setEncoding("utf8").on("data",chunk=>{errors=(errors+chunk).slice(-1800);});
      child.once("error",error=>reject(Error(error.code==="ENOENT"?"未找到本地 Python。此工具需要 Python、OpenCV 和 NumPy。":error.message)));
      child.once("close",code=>code===0?resolve():reject(Error(errors.includes("ModuleNotFoundError")?"本机 Python 缺少 OpenCV 或 NumPy。":errors.trim().split("\n").at(-1)||"视频处理未完成。")));
      child.stdin.end(JSON.stringify(input));
    });
  }
  let folder="";
  const stateFile=profile&&path.join(profile,"product-tasks.json");
  const save=()=>{
    if(!stateFile)return;
    const rows=[...sources.values()].map(({source,size,mtime,output,settings,changed})=>({source,size,mtime,output,settings,changed}));
    fs.writeFileSync(stateFile+".tmp",JSON.stringify({folder,rows}));
    fs.renameSync(stateFile+".tmp",stateFile);
  };
  handle("product:save",rows=>{
    for(const row of rows){
      const item=sources.get(row.id);
      if(item){
        const area=s=>["Left","Top","Right","Bottom"].map(k=>s?.["product"+k]).join(",");
        if(area(item.settings)!==area(row.settings)){
          const box=area(row.settings).split(",");
          if(box.every(v=>v!==""&&Number.isFinite(+v)&&+v>=0&&+v<=100))
            log("info","更新商品选区",path.basename(item.source)+" · 左上右下 (%) "+box.map(Number).join(" / "));
        }
        item.settings=row.settings;item.changed=!!row.changed;
      }
    }
    save();
  });
  handle("product:folder",locked(async()=>{
    const d=await dialog.showOpenDialog(win(),{defaultPath:folder||undefined,properties:["openDirectory","createDirectory"]});
    if(d.canceled||!d.filePaths?.length)return null;
    folder=d.filePaths[0];save();return folder;
  }));
  handle("product:pick",locked(async()=>{
    const d=await dialog.showOpenDialog(win(),{properties:["openFile","multiSelections"],filters:[{name:"视频",extensions}]});
    if(d.canceled)return null;
    return add(d.filePaths);
  }));
  handle("product:drop",locked(paths=>add(paths)));
  handle("product:restore",locked(async()=>{
    if(!stateFile||!fs.existsSync(stateFile))return null;
    const data=JSON.parse(fs.readFileSync(stateFile,"utf8"));
    if(data.folder&&fs.statSync(data.folder,{throwIfNoEntry:false})?.isDirectory())folder=data.folder;
    const saved=new Map(data.rows.map(row=>[row.source,row]));
    return {...await add([...saved.keys()],saved),folder};
  }));
  async function add(paths,saved=new Map()){
    const added=[],rejected=[];
    let duplicates=0,limited=0;
    for(const source of paths||[]){
      const name=path.basename(source);
      try{
        if(!extensions.includes(path.extname(source).slice(1).toLowerCase()))throw Error("不支持的视频格式。");
        if(!path.isAbsolute(source))throw Error("请使用本机文件。");
        const actual=fs.realpathSync.native(source), key=process.platform==="win32"?actual.toLowerCase():actual;
        if([...sources.values()].some(record=>record.key===key)){duplicates++;continue;}
        if(sources.size>=taskLimit){limited++;continue;}
        const stat=fs.statSync(source);
        if(!stat.isFile())throw Error("请选择本机视频文件。");
        const old=saved.get(source);
        if(old&&(stat.size!==old.size||stat.mtimeMs!==old.mtime))throw Error("源文件已变化，请重新添加。");
        const probe=await ff("ffprobe",["-v","error","-show_streams","-show_format","-of","json",source]).catch(()=>{throw Error("无法读取视频，请检查文件。");});
        const meta=metadata(JSON.parse(probe.stdout.toString("utf8")));
        const frame=await thumbnail(source).catch(()=>{throw Error("无法读取首帧，请检查视频编码或文件。");});
        const id=randomUUID();
        const output=old?.output&&/\.(mp4|webm)$/i.test(old.output)&&fs.existsSync(old.output)?old.output:null;
        const settings=old?.settings,changed=!!old?.changed;
        sources.set(id,{id,key,source,size:stat.size,mtime:stat.mtimeMs,...meta,output,settings,changed});
        added.push({id,name,...meta,frame,settings,changed,output:output&&path.basename(output)});
      }catch(error){rejected.push({name,message:error.code?"无法访问视频文件。":error.message});}
    }
    return {added,rejected,duplicates,limited};
  }
  handle("product:remove",locked(id=>{const removed=sources.delete(id);save();return removed;}));
  handle("product:preview",locked(async input=>{
    const item=sources.get(input?.id),dir=findMedia();
    if(!item||!dir||!script)throw Error("请检查视频和本地处理组件。");
    const stat=fs.statSync(item.source,{throwIfNoEntry:false});
    if(!stat||stat.size!==item.size||stat.mtimeMs!==item.mtime)throw Error("源视频已变化，请重新添加。");
    const target=path.join(require("node:os").tmpdir(),"product-"+randomUUID()+".png");
    try{
      const {source,width,height,duration,fps}=item;
      await render({source,width,height,duration,fps,...options(input),preview:true,target,ffmpeg:path.join(dir,"ffmpeg.exe")},item.id);
      return "data:image/png;base64,"+fs.readFileSync(target,"base64");
    }finally{if(fs.existsSync(target))fs.unlinkSync(target);}
  }));
  handle("product:open",async id=>{
    const output=sources.get(id)?.output;
    if(!output||!fs.existsSync(output))throw Error("成片已移动或删除。");
    if(await shell.openPath(output))throw Error("无法打开成片，请检查默认播放器。");
  });
  handle("product:export",locked(async input=>{
    const selected=sources.get(input?.id);
    if(!selected)throw Error("请重新选择源视频。");
    const settings=options(input);
    const ext=settings.mode==="cutout"?"webm":"mp4";
    const fileName=path.parse(selected.source).name+(ext==="webm"?"-透明":"-换色")+"."+ext;
    let destination=folder&&path.join(folder,fileName);
    if(input.batch&&!folder)throw Error("请先选择输出目录。");
    if(destination){
      const stem=path.parse(fileName).name;
      for(let n=2;fs.existsSync(destination);n++)destination=path.join(folder,stem+" ("+n+")."+ext);
    }
    const d=destination?{filePath:destination}:await dialog.showSaveDialog(win(),{defaultPath:fileName,filters:[{name:ext.toUpperCase(),extensions:[ext]}]});
    if(d.canceled||!d.filePath)return null;
    if(path.extname(d.filePath).toLowerCase()!=="."+ext)throw Error("请保存为 "+ext.toUpperCase()+"。");
    if(fs.existsSync(d.filePath))throw Error("目标文件已存在，请换个名称，避免覆盖。");
    const stat=fs.statSync(selected.source,{throwIfNoEntry:false});
    if(!stat?.isFile()||stat.size!==selected.size||stat.mtimeMs!==selected.mtime)throw Error("源视频已移动或变化，请重新选择。");
    const dir=findMedia();
    if(!dir||!script)throw Error("本地处理组件不完整。");
    const temp=path.join(path.dirname(d.filePath),".product-"+randomUUID()+"."+ext);
    try{
      const {source,width,height,duration,fps,hasAudio}=selected;
      activeRender={id:selected.id,marker:temp+".stop",stopped:false};
      try{
        await render({source,width,height,duration,fps,hasAudio,...settings,ffmpeg:path.join(dir,"ffmpeg.exe"),target:temp,stopFile:activeRender.marker},selected.id);
      }catch(e){if(!activeRender.stopped)throw e;}
      if(activeRender.stopped)return null;
      if(!fs.statSync(temp).size)throw Error("未生成有效视频。");
      // COPYFILE_EXCL avoids overwriting a file created after the Save dialog.
      fs.copyFileSync(temp,d.filePath,fs.constants.COPYFILE_EXCL);
      selected.output=d.filePath;selected.changed=false;
      save();
      return {name:path.basename(selected.output)};
    }finally{
      const marker=activeRender?.marker;activeRender=null;
      if(marker&&fs.existsSync(marker))fs.unlinkSync(marker);
      if(fs.existsSync(temp))fs.unlinkSync(temp);
    }
  }));
  handle("product:reveal",id=>{
    const output=sources.get(id)?.output;
    if(!output||!fs.existsSync(output))throw Error("成片已移动或删除。");
    shell.showItemInFolder(output);
  });
  return {name:id=>sources.has(id)?path.basename(sources.get(id).source):"",isBusy:()=>busy,media:(id,kind)=>kind==="source"?sources.get(id)?.source:null};
}
module.exports={register,metadata,options};
