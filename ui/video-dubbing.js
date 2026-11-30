"use strict";
(()=>{
  const $=id=>document.getElementById(id), api=window.eraser.dubbing;
  let project=null,busy=false,audioUrl=null,videoMode="source",filter="all",retry=null,activeIds=new Set();
  const drafts=new Map();
  let tasks=[],checked=new Set();
  function status(message,kind="idle"){
    $("dubStatus").textContent=message;$("dubFeedback").dataset.kind=kind;
    $("dubRetry").hidden=kind!=="error"||!retry;
    if(kind!=="working")$("dubProgress").hidden=true;
  }
  const view=$("dubbingView"), video=$("dubVideo");
  function controls(){
    const has=!!project, cues=project?.cues||[], translated=project?.locale===$("dubLocale").value&&cues.length&&cues.every(c=>c.translated);
    for(const button of view.querySelectorAll("button,input,textarea,select")){
      if(button.id==="dubRetry"){button.disabled=busy;continue;}
      if(button.classList.contains("toolbox-back"))continue;
      button.disabled=busy;
    }
    if(busy)return;
    $("dubBatch").disabled=!checked.size;
    $("dubSelectAll").disabled=!tasks.length;
    for(const button of view.querySelectorAll("[data-dub-synth]"))button.disabled=project?.locale!==$("dubLocale").value||!project?.cues.find(c=>c.id===button.dataset.dubSynth)?.translated;
    for(const button of view.querySelectorAll("[data-dub-listen]"))button.disabled=!project?.cues.find(c=>c.id===button.dataset.dubListen)?.audio;
    $("dubRecognize").disabled=!project?.hasAudio;
    $("dubSrt").disabled=!has;
    $("dubTranslate").disabled=!cues.length;
    $("dubGenerate").disabled=!translated;
    $("dubOriginal").disabled=!has;
    $("dubReview").disabled=!translated;
    $("dubFit").disabled=!translated||!cues.some(c=>c.audio&&c.audio.duration>available(c)+0.005);
    $("dubPreview").disabled=!translated||!cues.every(c=>c.audio);
    for(const button of view.querySelectorAll("[data-dub-export]"))button.disabled=!translated||(button.dataset.dubExport!=="srt"&&!cues.every(c=>c.audio));
    updateOverview();
  }
  function available(cue){
    const ordered=[...project.cues].sort((a,b)=>a.start-b.start);
    const index=ordered.findIndex(c=>c.id===cue.id);
    return Math.max(0,Math.min(project.duration,ordered[index+1]?.start??project.duration)-cue.start);
  }
  const isOver=cue=>cue.end-cue.start>available(cue)+0.001||!!(cue.audio&&cue.audio.duration>available(cue)+0.005);
  const needsReview=cue=>!!cue.translated&&(cue.needsReview||!Array.isArray(cue.review)||cue.review.length>0);
  const matches=(cue,kind)=>kind==="all"||(kind==="pending"&&!cue.audio)||(kind==="over"&&isOver(cue))||(kind==="review"&&needsReview(cue))||(kind==="error"&&!!cue.generationError);
  function updateOverview(){
    const cues=project?.cues||[],total=cues.length,translated=cues.filter(c=>c.translated).length,generated=cues.filter(c=>c.audio).length;
    const over=cues.filter(isOver).length,review=cues.filter(needsReview).length;
    const step=!project?0:!total||translated<total||project.locale!==$("dubLocale").value?1:generated<total?2:over||review?3:4;
    [...$("dubSteps").children].forEach((item,i)=>{item.dataset.state=i<step?"done":i===step?"current":"pending";if(i===step)item.setAttribute("aria-current","step");else item.removeAttribute("aria-current");});
    $("dubSummary").textContent=total?"译文 "+translated+"/"+total+" · 配音 "+generated+"/"+total+" · 超时 "+over:"";
    const steps=["先导入 MP4 视频。",total?"选择目标语言并翻译字幕。":"识别原声或导入已有 SRT。", "选择音色，生成全片配音。",over?"处理超时字幕，再预览成片。":"检查译文疑点并人工核对。","预览译声视频后导出所需格式。"];
    $("dubNext").textContent=steps[step];
    for(const button of view.querySelectorAll("[data-dub-filter]")){
      const value=button.dataset.dubFilter;
      const label=({all:"全部",pending:"待生成",over:"时长超出",review:"待复核 / 疑点",error:"失败"})[value];
      button.textContent=label+" "+cues.filter(c=>matches(c,value)).length;
      button.setAttribute("aria-pressed",String(filter===value));
    }
    $("dubGenerate").textContent=generated&&generated<total?"继续生成配音":"生成全片配音";
  }
  function hint(button,text){button.title=text;}
  async function refreshTasks(){
    const result=await api.list();
    const known=new Set(tasks.map(t=>t.id));
    tasks=result.projects;
    for(const t of tasks)if(!known.has(t.id))checked.add(t.id);
    for(const id of checked)if(!tasks.some(t=>t.id===id))checked.delete(id);
    renderTasks();
  }
  function renderTasks(){
    $("dubTaskCount").textContent=tasks.length;
    const complete=tasks.filter(t=>t.total&&t.generated===t.total&&!t.over&&!t.error).length;
    $("dubQueueSummary").textContent=tasks.length?complete+" 个可交付 · "+(tasks.length-complete)+" 个待处理 · 已选 "+checked.size:"任务记录自动保存";
    $("dubSelectAll").checked=tasks.length>0&&checked.size===tasks.length;
    $("dubSelectAll").indeterminate=checked.size>0&&checked.size<tasks.length;
    const rows=tasks.map(t=>{
      const row=document.createElement("div");row.className="task-item dub-task"+(project?.id===t.id?" selected":"");row.dataset.task=t.id;row.dataset.active=String(project?.id===t.id);
      const check=document.createElement("input");check.type="checkbox";check.checked=checked.has(t.id);check.title="勾选此视频进行批量处理";check.setAttribute("aria-label","勾选 "+t.name);
      check.onchange=()=>{if(check.checked)checked.add(t.id);else checked.delete(t.id);renderTasks();controls();};
      const button=document.createElement("button");button.type="button";button.className="dub-task-select";button.title="切换到 "+t.name+" 的字幕与配音";
      const thumb=document.createElement("span");thumb.className="task-thumb";
      const svg=document.createElementNS("http://www.w3.org/2000/svg","svg"),use=document.createElementNS("http://www.w3.org/2000/svg","use");
      use.setAttribute("href",t.output?"#i-check":"#i-video");svg.append(use);thumb.append(svg);
      const info=document.createElement("span");info.className="task-info";
      const name=document.createElement("strong");name.className="task-name";name.textContent=t.name;name.title=t.name;
      const sub=document.createElement("span");sub.className="task-subline";
      const pill=document.createElement("span");pill.className="task-pill";
      const [label,kind]=t.error?["失败","error"]:!t.total?["待识别",""]:t.translated<t.total?["待翻译",""]:t.generated<t.total?["待配音 "+t.generated+"/"+t.total,""]:t.over?["时长超出 "+t.over,"warning"]:t.output?["已完成","completed"]:["可导出","completed"];
      pill.textContent=label;if(kind)pill.classList.add(kind);
      const duration=document.createElement("span");duration.textContent=t.duration.toFixed(1)+" 秒";
      sub.append(pill,duration);info.append(name,sub);
      if(t.error){const error=document.createElement("span");error.className="dub-task-error";error.textContent=t.error;error.title=t.error;info.append(error);}
      button.append(thumb,info);button.onclick=()=>run("切换视频任务…",()=>api.select(t.id),"已切换到 "+t.name);
      const remove=document.createElement("button");remove.className="remove-task";remove.title="移除任务记录，重新导入同一视频可恢复";remove.setAttribute("aria-label","移除 "+t.name);
      remove.textContent="×";remove.onclick=()=>{if(confirm("移除「"+t.name+"」的任务记录？重新导入该视频可恢复。"))run("正在移除任务…",()=>api.remove(t.id),"任务已移除");};
      row.append(check,button,remove);return row;
    });
    if(!rows.length){const empty=document.createElement("div");empty.className="list-empty";empty.textContent="这里会显示你的视频任务，也可以直接拖入视频文件";rows.push(empty);}
    $("dubTasks").replaceChildren(...rows);
  }
  async function saveDrafts(){
    for(const [key,value] of drafts){
      project=await api.edit(value);
      drafts.delete(key);
    }
  }
  function playVideo(mode){
    if(!project)return;
    const time=video.currentTime||0;
    videoMode=mode;video.src="media://video/dubbing/"+mode+"?v="+Date.now();
    $("dubOriginal").classList.toggle("active",mode==="source");$("dubPreview").classList.toggle("active",mode==="output");
    video.addEventListener("loadedmetadata",()=>{video.currentTime=Math.min(time,video.duration||time);},{once:true});
  }
  function clearProject(){
    project=null;filter="all";videoMode="source";video.pause();video.removeAttribute("src");video.load();$("dubAudio").pause();$("dubAudio").removeAttribute("src");$("dubAudio").load();
    $("dubOriginal").classList.add("active");$("dubPreview").classList.remove("active");render();
  }
  function applyProject(result){
    const changed=project?.id!==result.id;
    project=result;
    if(changed){
      filter="all";$("dubLocale").value=project.locale;$("dubVoice").value=project.voice;$("dubRate").value=String(project.rate);$("dubStyle").value=project.style||"";
      $("dubAudio").pause();$("dubAudio").removeAttribute("src");$("dubAudio").load();
      video.pause();video.currentTime=0;playVideo("source");
    }else if(videoMode==="output"&&!project.output)playVideo("source");
    render();
  }
  function playAudio(bytes){
    const audio=$("dubAudio");audio.pause();
    if(audioUrl)URL.revokeObjectURL(audioUrl);
    audioUrl=URL.createObjectURL(new Blob([bytes],{type:"audio/wav"}));audio.src=audioUrl;audio.play().catch(()=>{});
  }
  function settings(id){return {id,voice:$("dubVoice").value,rate:Number($("dubRate").value),style:$("dubStyle").value};}
  async function run(message,action,success="操作完成",canRetry=false){
    if(busy)return;
    retry=canRetry?()=>run(message,action,success,true):null;
    busy=true;controls();status(message,"working");
    $("dubProgress").hidden=false;$("dubProgress").removeAttribute("value");
    try{
      await saveDrafts();
      const result=await action();
      if(result?.removed){if(result.project)applyProject(result.project);else clearProject();}
      else if(result?.id)applyProject(result);
      else render();
      status(result===null?"操作已取消":success,result===null?"idle":"success");
    }catch(error){status("操作失败："+error.message,"error");try{const recovered=await api.state();if(recovered)applyProject(recovered);}catch{}}
    finally{activeIds.clear();try{await refreshTasks();}finally{busy=false;render();}}
  }
  api.onProgress(value=>{
    if(!busy)return;
    const labels={synth:"配音",translate:"翻译",review:"复核",recognize:"识别",batch:"批量处理"};
    activeIds=new Set(value.ids||[]);
    const progress=$("dubProgress");progress.hidden=false;progress.max=value.total;progress.value=value.done;
    status((value.batchTotal?"批量 "+value.batchDone+"/"+value.batchTotal+" · ":"")+labels[value.task]+"中 · "+value.done+"/"+value.total+(value.name?" · "+value.name:"")+(value.index?" · 第 "+value.index+" 句":""),"working");
    const taskRow=Array.from($("dubTasks").querySelectorAll(".dub-task")).find(row=>row.dataset.task===value.projectId);
    if(taskRow){const pill=taskRow.querySelector(".task-pill");pill.className="task-pill processing";pill.textContent=labels[value.task]+" "+value.done+"/"+value.total;}
    for(const row of $("dubCues").children){
      const processing=activeIds.has(row.dataset.cueId);
      row.classList.toggle("dub-processing",processing);
      const badge=row.querySelector(".dub-badge");
      if(badge)badge.textContent=processing?"处理中":badge.dataset.label;
    }
  });
  function render(){
    $("dubSource").textContent=project?project.name+" · "+project.duration.toFixed(2)+" 秒":"视频预览";
    $("dubSource").title=project?.name||"";
    video.hidden=!project;$("dubVideoEmpty").hidden=!!project;
    const cues=project?.cues||[];
    const scroll=$("dubCues").scrollTop;
    const rows=cues.flatMap((cue,index)=>{
      if(!matches(cue,filter))return [];
      const row=document.createElement("article");row.className="dub-cue";row.dataset.cueId=cue.id;
      const kind=cue.generationError?"error":isOver(cue)||needsReview(cue)?"warning":cue.audio?"success":"pending";
      row.dataset.kind=kind;
      const range=document.createElement("div");range.className="dub-range";
      const seek=document.createElement("button");seek.className="button subtle";seek.textContent="第 "+(index+1)+" 句";
      seek.onclick=()=>{video.currentTime=cue.start;status("已定位第 "+(index+1)+" 句","success");};hint(seek,"将视频定位到本句开始位置");range.append(seek);
      const badge=document.createElement("span");badge.className="dub-badge";badge.dataset.kind=kind;
      badge.textContent=kind==="error"?"生成失败":isOver(cue)?"时长超出":needsReview(cue)?"待复核":cue.audio?"已生成":"待生成";badge.dataset.label=badge.textContent;range.append(badge);
      const save=document.createElement("button");save.className="button subtle";save.textContent="保存修改";hint(save,"保存本句输入的字幕和时间；修改文字后配音需重新生成");
      save.onclick=()=>run("保存字幕…",async()=>project,"修改已保存");
      function bindDraft(input,field){
        const key=cue.id+":"+field;
        if(drafts.has(key))input.value=drafts.get(key).value;
        input.oninput=()=>{drafts.set(key,{id:cue.id,field,value:input.value});save.textContent="保存修改 · 待保存";};
        input.onblur=()=>setTimeout(()=>{if(!busy&&drafts.has(key))run("保存字幕…",async()=>project,"修改已保存");},250);
      }
      for(const field of ["start","end"]){
        const input=document.createElement("input");input.type="number";input.step="0.01";input.min="0";input.max=project.duration;input.value=cue[field].toFixed(3);input.setAttribute("aria-label",field==="start"?"开始秒数":"结束秒数");
        bindDraft(input,field);range.append(input);
      }
      const texts=document.createElement("div");texts.className="dub-texts";
      for(const [field,label] of [["text","原文"],["translated","译文"]]){
        const wrapper=document.createElement("label");wrapper.textContent=label;
        const input=document.createElement("textarea");input.rows=2;input.value=cue[field];input.maxLength=3000;
        bindDraft(input,field);
        wrapper.append(input);texts.append(wrapper);
      }
      const actions=document.createElement("div");actions.className="dub-actions";
      const synth=document.createElement("button");synth.textContent=cue.generationError?"重试本句":"生成并试听";synth.className="button subtle";synth.dataset.dubSynth=cue.id;
      synth.onclick=()=>run("正在生成第 "+(index+1)+" 句…",async()=>{const updated=await api.synth(settings(cue.id));playAudio(await api.preview(cue.id));return updated;},"第 "+(index+1)+" 句配音已生成",true);
      hint(synth,"生成本句目标语言配音并试听，修改后只需重配本句");
      const listen=document.createElement("button");listen.textContent="播放已生成";listen.className="button subtle";listen.dataset.dubListen=cue.id;
      listen.onclick=()=>run("读取配音…",async()=>{playAudio(await api.preview(cue.id));},"正在播放已生成配音");
      hint(listen,"播放已经生成的音频，不发起新的生成请求");
      const duration=document.createElement("span"),gap=available(cue),over=cue.audio&&cue.audio.duration>gap+0.005;
      duration.textContent=cue.audio?"已生成 "+cue.audio.duration.toFixed(2)+" 秒 / 可用 "+gap.toFixed(2)+" 秒"+(over?" · 超时 "+(cue.audio.duration-gap).toFixed(2)+" 秒":cue.audio.speed?" · 已适配 "+cue.audio.speed.toFixed(2)+" 倍":""):"待生成";
      actions.append(save,synth,listen,duration);row.append(range,texts,actions);
      if(cue.generationError){const error=document.createElement("p");error.className="dub-cue-error";error.textContent=cue.generationError;row.append(error);}
      if(over){
        const fit=document.createElement("button");fit.className="button subtle";fit.textContent="适配当前句";
        fit.onclick=()=>run("正在适配时长…",()=>api.fit(cue.id),"时长适配检查完成，请查看本句结果",true);hint(fit,"优先进行本地变速，超出 1.2 倍时提供需人工确认的同义建议");actions.append(fit);
      }
      if(over&&cue.fitSuggestion){
        const suggestion=document.createElement("p");suggestion.textContent="同义精简建议："+cue.fitSuggestion;
        const apply=document.createElement("button");apply.className="button subtle";apply.textContent="采用建议并重新配音";
        hint(apply,"确认建议保留原意后应用译文并重新生成本句");
        apply.onclick=()=>{if(confirm("请确认建议完整保留原文意思，采用后重新生成配音？"))run("正在应用并重新配音…",async()=>{await api.applyFit(cue.id);return api.synth(settings(cue.id));});};
        row.append(suggestion,apply);
      }
      if(cue.previousTranslation){
        const previous=document.createElement("p");previous.className="help-text";previous.textContent="适配前译文："+cue.previousTranslation;row.append(previous);
      }
      const review=document.createElement("p");review.className="help-text";
      review.textContent=cue.needsReview?"原文已修改，请复核译文":Array.isArray(cue.review)?(cue.review.length?"疑点："+cue.review.join("；"):"模型未发现明显疑点，仍需人工核对"):"译文待复核";
      row.append(review);return [row];
    });
    if(!rows.length){const empty=document.createElement("div");empty.className="dub-empty";empty.textContent=cues.length?"当前筛选没有符合条件的字幕":"导入视频后识别原声，或导入已有 SRT。";rows.push(empty);}
    $("dubCues").replaceChildren(...rows);$("dubCues").scrollTop=scroll;controls();
  }
  $("dubPick").onclick=()=>run("正在导入…",api.pick,"视频导入成功，请识别原声或导入字幕");
  const drop=$("dubDrop");
  drop.ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect="copy";};
  drop.ondrop=e=>{e.preventDefault();const files=Array.from(e.dataTransfer.files);if(!files.length){retry=null;status("导入失败：请选择 MP4。","error");return;}run("正在导入视频…",()=>api.dropMany(files),"视频导入成功，请识别原声或导入字幕");};
  $("dubSelectAll").onchange=()=>{checked=$("dubSelectAll").checked?new Set(tasks.map(t=>t.id)):new Set();renderTasks();controls();};
  $("dubBatch").onclick=()=>{
    const [operation,kind]=$("dubBatchAction").value.split(":");
    const input={ids:[...checked],operation,kind,locale:$("dubLocale").value,...settings()};
    if(!confirm("对已选 "+input.ids.length+" 个视频执行 "+$("dubBatchAction").selectedOptions[0].text+"？翻译和配音使用当前配置。"))return;
    run("正在串行处理 "+input.ids.length+" 个视频…",()=>api.batch(input),"批量任务完成",operation!=="export");
  };
  $("dubSrt").onclick=()=>run("导入字幕…",api.subtitles,"原文字幕导入成功");
  $("dubRecognize").onclick=()=>{if(project?.cues.length&&!confirm("重新识别会替换已有字幕，继续？"))return;run("正在提取音频并识别…",api.recognize,"原声识别完成，请核对原文",true);};
  $("dubTranslate").onclick=()=>{const locale=$("dubLocale").value;if(project?.locale!==locale&&project?.cues.some(c=>c.translated)&&!confirm("切换语言将替换当前译文及配音，继续？"))return;run("正在翻译…",()=>api.translate(locale),"翻译完成，请核对译文",true);};
  $("dubReview").onclick=()=>run("正在检查商品信息及译文疑点…",api.review,"译文复核完成，请查看疑点",true);
  $("dubFit").onclick=()=>run("正在适配全部超时字幕…",()=>api.fit(),"时长适配检查完成，请查看剩余超时及改写建议",true);
  $("dubLocale").onchange=()=>{controls();if(project&&project.locale!==$("dubLocale").value)status("已选择新语言，点击翻译字幕应用。");};
  $("dubAudition").onclick=()=>run("读取内置试听…",async()=>{playAudio((await window.eraser.tts.sample($("dubLocale").value,$("dubVoice").value)).bytes);},"正在播放内置音色");
  $("dubGenerate").onclick=()=>run("正在逐句生成配音，已完成的句子会自动保存…",async()=>await api.synth(settings()),"全片配音生成完成，请检查时长",true);
  for(const button of view.querySelectorAll("[data-dub-export]")){
    const kind=button.dataset.dubExport.toUpperCase();
    hint(button,"选择保存位置并导出 "+kind+" 文件");
    button.onclick=()=>run("正在导出 "+kind+"…",()=>api.export(button.dataset.dubExport),kind+" 已导出",true);
  }
  $("dubOriginal").onclick=()=>{playVideo("source");status("已切回原片","success");};
  $("dubPreview").onclick=()=>run("正在合成预览…",async()=>{const result=await api.mixPreview();project=result;playVideo("output");return result;},"译声视频预览已就绪",true);
  $("dubRetry").onclick=()=>retry?.();
  for(const button of view.querySelectorAll("[data-dub-filter]"))button.onclick=()=>{
    if(busy)return;
    filter=button.dataset.dubFilter;render();
  };
  for(const [id,text] of Object.entries({
    dubPick:"选择一个或多个本地 MP4 视频（每个 10 分钟以内）",
    dubRecognize:"提取视频音频，识别原文及时间轴",
    dubSrt:"导入已有 SRT 原文，跳过语音识别",
    dubTranslate:"将未翻译字幕转换为选定目标语言",
    dubReview:"检查商品信息、促销条件及本土化表达疑点",
    dubAudition:"播放选定语言和音色的内置样音",
    dubGenerate:"逐句生成译文音频，自动复用已完成的配音",
    dubFit:"适配所有超时配音，严重超时提供同义建议",
    dubPreview:"合成译声预览，需完成配音并解决时长冲突",
    dubOriginal:"切换回原始视频及原声"
  }))hint($(id),text);
  async function initialize(){
    $("dubLocale").replaceChildren(...[...$("ttsLanguage").options].map(o=>new Option(o.text,o.value)));
    const voices=await window.eraser.tts.googleVoices();
    $("dubVoice").replaceChildren(...voices.map(v=>new Option(v.label+" · "+(v.gender==="Female"?"女声":"男声"),v.name)));
    project=await api.state();
    $("dubLocale").value=project?.locale||"th-TH";$("dubVoice").value=project?.voice||"Kore";$("dubRate").value=String(project?.rate||0);$("dubStyle").value=project?.style||"";
    await refreshTasks();if(project)playVideo("source");render();
  }
  initialize().catch(error=>status("加载失败："+error.message,"error"));
})();
