"use strict";
const {diagnostic}=require("./activity-log.cjs");
const tools={tts:"字幕配音",dub:"视频翻译配音",product:"商品视频处理",updates:"软件运行"};
const stages={canceled:"云端已取消",draft:"待开始",queued:"已排队",uploading:"上传中",submitting:"提交中",processing:"云端处理中",download_pending:"等待下载",downloading:"下载中",completed:"处理完成",submission_unknown:"提交状态未知",error:"提交失败",cloud_failed:"云端处理失败",query_error:"查询失败",download_error:"下载失败"};
const actions={
  tts:{generate:"生成配音",export:"导出 WAV",import:"导入字幕",drop:"拖入字幕",sample:"试听音色",check:"测试连接","test-save":"测试连接"},
  dub:{pick:"导入视频",drop:"拖入视频","drop-many":"批量导入",subtitles:"导入字幕",recognize:"识别原声",ocr:"识别画面字幕",translate:"翻译",review:"审查译文",correct:"重新翻译","back-translate":"回译",synth:"生成配音",fit:"适配时长","mix-preview":"合成预览",export:"导出",mode:"切换配音模式或语言",script:"编辑配音文案"},
  product:{pick:"导入视频",drop:"拖入视频",preview:"首帧预览",export:"导出视频",folder:"选择输出目录",restore:"恢复任务",remove:"移除任务"},
  updates:{check:"检查更新",download:"下载更新",install:"安装更新"}
};
const keys={model:"模型",voice:"音色",provider:"服务",locale:"语种",rate:"语速",mode:"模式",from:"原色",to:"目标色",tolerance:"容差",batch:"批量",kind:"格式",operation:"操作",selection:"选区方式",encodeMode:"编码",version:"版本",resolution:"分辨率",fps:"帧率",scene:"场景",codec:"编码",resolution_limit:"分辨率限制",bitrate:"码率",bitrate_level:"码率级别",enhance_style:"增强风格"};
const values={recolor:"商品换色",cutout:"透明抠像",true:"是",false:"否",region:"手动",standard:"标准",professional:"专业",fast:"快速",generative:"生成式",Subtitle:"字幕"};
const params=(input={},fields=[])=>fields.flatMap(k=>{
  const value=input?.[k];
  return ["string","number","boolean"].includes(typeof value)?[(keys[k]||k)+" "+(Object.hasOwn(values,value)?values[value]:String(value).slice(0,80))]:[];
}).join(" ");
const region=box=>Array.isArray(box)&&box.length===4&&box.every(Number.isFinite)?"选区 "+box.map(v=>+(v*100).toFixed(1)+"%").join(" / "):"";
function activityEvents(log){
  const previous=new Map();
  // Logging must never change the result of an operation or interrupt the queue.
  function observe(fn){try{return fn();}catch{return undefined;}}
  function tasks(list){
    observe(()=>{
      const active=new Set(list.map(t=>t.id));
      for(const id of previous.keys())if(!active.has(id))previous.delete(id);
      for(const t of list){
        const bucket=Math.floor((t.progress||0)/25)*25;
        const key=t.state+":"+!!t.paused+":"+bucket+":"+!!t.error;
        if(previous.get(t.id)===key)continue;
        previous.set(t.id,key);
        const enhance=t.kind==="enhance",opts=t.options||{};
        const settings=enhance?params(opts,["version"])+" "+params(opts.settings,["resolution","bitrate_level","bitrate","fps","scene","enhance_style","resolution_limit","color_style","skin_smoothing","face_sharpness","glare_suppression","bit_depth","codec","pix_fmt","dynamic_range"]):
          params(opts,["mode","selection","encodeMode"])+" 选区数 "+(opts.rects?.length||0);
        log.write(enhance?"画质增强":"字幕擦除",t.paused||t.state==="canceled"||t.state==="draft"?"info":t.error?"error":t.state==="completed"?"success":"info",
          (t.paused?"已停止等待":stages[t.state]||"状态变化")+(bucket?" "+bucket+"%":""),[t.name,settings,t.error&&diagnostic(t.error)].filter(Boolean).join(" · "));
      }
    });
  }
  async function run(name,args,fn,context){
    const [group,op]=name.split(":"),title=actions[group]?.[op],input=args[0];
    const direct=group==="dub"&&["original","custom"].includes(op==="mode"?input?.mode:context.dubMode?.());
    const tool=direct?tools.tts:tools[group];
    if(!title){
      try{return await fn(...args);}
      catch(e){
        if(!name.startsWith("logs:")){
          const kind=group==="files"?args.at(-1):group==="tasks"?context.kind(input):null;
          log.write(tool||(kind==="enhance"?"画质增强":kind==="subtitle"?"字幕擦除":"软件运行"),"error","操作失败 · "+name,diagnostic(e));
        }
        throw e;
      }
    }
    const start=Date.now();
    const info=observe(()=>{
      if(group==="product"&&["preview","export"].includes(op))
        return [context.product(input.id),params(input,input.mode==="cutout"?["mode","batch"]:["mode","from","to","tolerance","batch"]),region(input.box)].filter(Boolean).join(" · ");
      if(name==="tts:generate")return params(input,["provider","model","locale","voice","rate"]);
      if(name==="tts:sample")return params({locale:args[0],voice:args[1]},["locale","voice"]);
      if(group==="dub")return [context.dub(),params(input,["operation","kind","model","voice","rate"])].filter(Boolean).join(" · ");
      return "";
    })||"";
    if(!["restore","pick","folder","import","remove","sample"].includes(op))log.write(tool,"info","开始"+title,info);
    const elapsed=()=>((Date.now()-start)/1000).toFixed(2)+" 秒";
    try{
      const result=await fn(...args);
      observe(()=>{
        if(op==="restore"&&!result?.added?.length&&!result?.rejected?.length)return;
        const errors=result?.rejected||[];
        for(const err of errors)log.write(tool,"error",title+"失败",[err.name,diagnostic(err.message)].join(" · "));
        const canceled=result===null||result===false;
        const summary=Array.isArray(result?.added)?"添加 "+result.added.length+" · 跳过重复 "+(result.duplicates||0):"";
        log.write(tool,errors.length?"warn":canceled||group==="updates"?"info":"success",
          title+(canceled?"已取消":errors.length?"有失败项":group==="updates"?"已请求":"完成"),
          [info,summary,elapsed()].filter(Boolean).join(" · "));
      });
      return result;
    }catch(e){
      log.write(tool,"error",title+"失败",[diagnostic(e),info,elapsed()].filter(Boolean).join(" · "));
      throw e;
    }
  }
  return {tasks,run};
}
module.exports={activityEvents};
