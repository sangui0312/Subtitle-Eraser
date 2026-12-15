"use strict";
(()=>{
  const $=id=>document.getElementById(id), api=window.eraser.dubbing;
  let project=null,busy=false,audioUrl=null,videoMode="source",filter="all",retry=null,activeIds=new Set();
  const drafts=new Map();
  let tasks=[],checked=new Set();
  let batchRunning=false, pauseRequested=false, resumeBatch=null, retryFailed=null;
  let activeTaskId=null;
  const timeSlots=new Map();
  const cueIndex=new Map();
  let selectedStage=0,selectedCue=null,playingRow=null,pendingVideoTime=null;
  const stageTabs=[...$("dubSteps").children];
  const sections=[...document.querySelectorAll(".dub-options .stage-body")];
  const stageNames=["导入识别","翻译字幕","审查译文","生成配音","导出文件"];
  const foot=$("stageGo");
  $("dubSteps").parentElement.prepend($("dubSteps"));
  function showStage(index){
    if(index!==0&&ocrDrawing)cancelOcrDrawing(true);
    selectedStage=index;
    sections.forEach((section,position)=>{
      section.hidden=index!==position;
      stageTabs[position].setAttribute("aria-selected",String(index===position));
    });
    $("dubGenerate").hidden=index!==3;
    foot.hidden=index===4;
    foot.title="切换到下一阶段的设置，不会自动执行操作";
    foot.textContent=index===4?"返回":"下一步 · "+stageNames[index+1]+" →";
    sections[index].parentElement.scrollTop=0;
  }
  $("dubSteps").setAttribute("role","tablist");
  stageTabs.forEach((tab,index)=>{
    tab.tabIndex=0;tab.setAttribute("role","tab");
    tab.title="查看"+stageNames[index]+"设置";
    tab.onclick=()=>showStage(index);
    tab.onkeydown=event=>{
      if(["Enter"," "].includes(event.key)){event.preventDefault();showStage(index);}
      if(["ArrowLeft","ArrowRight"].includes(event.key)){
        const target=(index+(event.key==="ArrowRight"?1:4))%5;
        showStage(target);stageTabs[target].focus();
      }
    };
  });
  foot.onclick=()=>showStage(Math.min(4,selectedStage+1));
  const overlaps=cue=>cue.end-cue.start>available(cue)+0.001;
  const tooLong=cue=>hasAudio(cue)&&cue.audio.duration>available(cue)+0.005;
  const flagged=cue=>!!(cue.ocrUncertain||cue.translationStale||cue.generationError||cue.review?.length||isOver(cue)||cue.audio&&!hasAudio(cue));
  function selectRow(row,seek=true){
    if(!row||busy)return;
    selectedCue=row.dataset.cueId;
    for(const item of $("dubCues").querySelectorAll(".dub-cue"))item.classList.toggle("expanded",item===row);
    if(seek){
      const start=cueIndex.get(selectedCue).start;
      if(pendingVideoTime===null)video.currentTime=start;
      else pendingVideoTime=start;
    }
    row.scrollIntoView({block:"nearest"});
  }
  function moveCue(direction,problem=false){
    if(busy)return;
    if(problem&&filter!=="all"){filter="all";render();}
    const rows=[...$("dubCues").querySelectorAll(".dub-cue")];
    const anchor=selectedCue??(problem?null:currentCue()?.id);
    let index=rows.findIndex(row=>row.dataset.cueId===anchor);
    // No visible cue under the playhead: step from the gap, wrapping at either end.
    if(index<0&&!problem){
      const time=playbackTime();
      const next=rows.findIndex(row=>cueIndex.get(row.dataset.cueId).start>time);
      const boundary=next<0?0:next;
      index=direction>0?boundary-1:boundary;
    }
    for(let offset=1;offset<=rows.length;offset++){
      const row=rows[(index+direction*offset+rows.length)%rows.length];
      if(!problem||flagged(cueIndex.get(row.dataset.cueId))){selectRow(row);return;}
    }
  }
  $("cuePrev").onclick=()=>moveCue(-1);
  $("cueNext").onclick=()=>moveCue(1);
  $("cueProblem").onclick=()=>moveCue(1,true);
  document.addEventListener("keydown",event=>{
    if(view.hidden||!event.altKey||!["ArrowUp","ArrowDown"].includes(event.key))return;
    event.preventDefault();moveCue(event.key==="ArrowUp"?-1:1);
  });
  window.addEventListener("open-dub-project",event=>{
    if(busy){status("当前任务正在执行，完成后可切换视频。","warning");return;}
    if(event.detail!==project?.id)run("切换视频任务…",()=>api.select(event.detail),"已打开视频任务");
  });
  function updateActivity(){
    window.dispatchEvent(new CustomEvent("dubbing-activity",{detail:{tasks,activeId:busy?activeTaskId:null}}));
  }
  function indexCues(){
    timeSlots.clear();
    cueIndex.clear();
    const sorted=[...(project?.cues||[])].sort((first,second)=>first.start-second.start);
    sorted.forEach((cue,index)=>{
      const next=Math.min(project.duration,sorted[index+1]?.start??project.duration);
      timeSlots.set(cue.id,Math.max(0,next-cue.start));
      cueIndex.set(cue.id,cue);
    });
  }
  const translatedCue=cue=>!!cue?.translated&&!cue.translationStale&&!cue.ocrUncertain;
  const hasAudio=cue=>translatedCue(cue)&&!!cue.audio&&cue.audioValid!==false;
  let phaseProgress=null,phaseFailure=null;
  let cueAudioUrl=null,cueAudioId=null,cueAudioName=null;
  const cueAudio=document.createElement("audio");cueAudio.controls=true;cueAudio.className="dub-inline-audio";
  cueAudio.id="dubCueAudio";
  function stopCueAudio(){
    cueAudio.pause();cueAudio.removeAttribute("src");cueAudio.load();
    if(cueAudioUrl)URL.revokeObjectURL(cueAudioUrl);
    cueAudioUrl=null;cueAudioId=null;cueAudioName=null;
  }
  function setCueAudio(cue,bytes){
    stopCueAudio();$("dubAudio").pause();$("dubVideo").pause();
    cueAudioId=cue.id;cueAudioName=cue.audio?.name;
    cueAudioUrl=URL.createObjectURL(new Blob([bytes],{type:"audio/wav"}));cueAudio.src=cueAudioUrl;
  }
  function updatePlayback(){
    for(const row of $("dubCues").querySelectorAll(".dub-cue")){
      const playing=row.dataset.cueId===cueAudioId&&!cueAudio.paused&&!cueAudio.ended;
      row.classList.toggle("dub-listening",playing);
      const button=row.querySelector("[data-dub-listen]");if(button)button.textContent=playing?"Ⅱ 暂停试听":"▶ 试听配音";
    }
  }
  for(const event of ["play","pause","ended"])cueAudio.addEventListener(event,updatePlayback);
  let voiceSets={google:[],doubao:[]};
  const provider=()=>$("dubModel").value==="doubao-seed-tts-3.0"?"doubao":"google";
  function modelOptions(voice,rate){
    const selected=provider();
    $("dubVoice").replaceChildren(...voiceSets[selected].map(v=>new Option(v.label+" · "+(v.gender==="Female"?"女声":"男声"),v.name)));
    if(voiceSets[selected].some(v=>v.name===voice))$("dubVoice").value=voice;
    const rates=selected==="doubao"?[-50,-30,-15,0,15,30,50,75,100]:[-30,-15,0,15,30];
    $("dubRate").replaceChildren(...rates.map(r=>new Option(r===0?"正常":(r>0?"+":"")+r+"%",String(r))));
    $("dubRate").value=String(rates.includes(Number(rate))?rate:0);
  }
  function status(message,kind="idle"){
    $("dubStatus").textContent=message;$("dubFeedback").dataset.kind=kind;
    $("dubRetry").hidden=kind!=="error"||!retry;
    if(kind!=="working")$("dubProgress").hidden=true;
  }
  const view=$("dubbingView"), video=$("dubVideo");
  const playbackTime=()=>pendingVideoTime??video.currentTime;
  function currentCue(){
    const time=playbackTime();
    return project?.cues.find(cue=>cue.start<=time&&time<cue.end);
  }
  function highlightCue(){
    const current=currentCue();
    if(playingRow?.isConnected&&current&&playingRow.dataset.cueId===current.id)return;
    playingRow?.classList.remove("current-cue");
    playingRow=current?$("dubCues").querySelector('[data-cue-id="'+CSS.escape(current.id)+'"]'):null;
    playingRow?.classList.add("current-cue");
    if(!video.paused&&!$("dubCues").contains(document.activeElement))playingRow?.scrollIntoView({block:"nearest"});
  }
  video.addEventListener("timeupdate",highlightCue);
  const ocrOverlay=$("dubOcrOverlay"), ocrRectangle=$("dubOcrRectangle");
  const bottomRegion={x:0,y:0.65,width:1,height:0.35};
  let ocrRegionVisible=false,ocrDrawing=false,ocrAnchor=null,ocrDragRegion=null;
  const ocrSettings=()=>project?.ocrSettings||{region:bottomRegion,fps:2};
  function updateOcrOverlay(){
    if(video.controls===ocrDrawing)video.controls=!ocrDrawing;
    const region=ocrDragRegion||ocrSettings().region;
    const width=video.clientWidth,height=video.clientHeight;
    ocrOverlay.hidden=!project||!ocrRegionVisible||videoMode!=="source"||!video.videoWidth||!video.videoHeight||!width||!height;
    ocrOverlay.classList.toggle("drawing",ocrDrawing&&!busy);
    if(ocrOverlay.hidden)return;
    const scale=Math.min(width/video.videoWidth,height/video.videoHeight);
    const displayedWidth=video.videoWidth*scale,displayedHeight=video.videoHeight*scale;
    Object.assign(ocrOverlay.style,{left:(width-displayedWidth)/2+"px",top:(height-displayedHeight)/2+"px",width:displayedWidth+"px",height:displayedHeight+"px"});
    Object.assign(ocrRectangle.style,{left:region.x*100+"%",top:region.y*100+"%",width:region.width*100+"%",height:region.height*100+"%"});
  }
  function cancelOcrDrawing(hide=false){
    ocrDrawing=false;ocrAnchor=null;ocrDragRegion=null;
    if(hide)ocrRegionVisible=false;
    $("dubOcrRegion").textContent="框选区域";
    updateOcrOverlay();
  }
  function showOcrRegion(){
    if(videoMode!=="source")playVideo("source");
    video.pause();
    ocrRegionVisible=true;updateOcrOverlay();
  }
  function regionPoint(event){
    const rect=ocrOverlay.getBoundingClientRect();
    const clamp=value=>Math.max(0,Math.min(1,value));
    return {x:clamp((event.clientX-rect.left)/rect.width),y:clamp((event.clientY-rect.top)/rect.height)};
  }
  function dragRectangle(point){
    return {x:Math.min(ocrAnchor.x,point.x),y:Math.min(ocrAnchor.y,point.y),width:Math.abs(point.x-ocrAnchor.x),height:Math.abs(point.y-ocrAnchor.y)};
  }
  ocrOverlay.addEventListener("pointerdown",event=>{
    if(busy||!ocrDrawing||event.button!==0)return;
    event.preventDefault();ocrAnchor=regionPoint(event);
    ocrDragRegion=dragRectangle(ocrAnchor);
    ocrOverlay.setPointerCapture(event.pointerId);updateOcrOverlay();
  });
  ocrOverlay.addEventListener("pointermove",event=>{
    if(!ocrAnchor)return;
    ocrDragRegion=dragRectangle(regionPoint(event));updateOcrOverlay();
  });
  ocrOverlay.addEventListener("pointerup",event=>{
    if(!ocrAnchor)return;
    const region=dragRectangle(regionPoint(event));
    if(ocrOverlay.hasPointerCapture(event.pointerId))ocrOverlay.releasePointerCapture(event.pointerId);
    if(region.width<0.02||region.height<0.02){
      ocrAnchor=null;ocrDragRegion=null;updateOcrOverlay();
      status("字幕区域太小，请重新拖动框选。","error");return;
    }
    cancelOcrDrawing();
    run("保存字幕区域…",()=>api.ocrSettings({region,fps:ocrSettings().fps}),"字幕识别区域已保存");
  });
  ocrOverlay.addEventListener("pointercancel",()=>{ocrAnchor=null;ocrDragRegion=null;updateOcrOverlay();});
  window.addEventListener("keydown",event=>{
    if(event.key==="Escape"&&ocrDrawing){cancelOcrDrawing(true);status("已取消区域框选");}
  });
  new ResizeObserver(updateOcrOverlay).observe(video);
  video.addEventListener("loadedmetadata",()=>{
    // A cue click during a source change supersedes the position being restored.
    if(pendingVideoTime!==null){
      video.currentTime=Math.min(pendingVideoTime,video.duration||pendingVideoTime);
      pendingVideoTime=null;
    }
    updateOcrOverlay();
  });
  video.addEventListener("play",()=>{cueAudio.pause();$("dubAudio").pause();cancelOcrDrawing(true);});
  function controls(){
    const has=!!project, cues=project?.cues||[], translated=project?.locale===$("dubLocale").value&&cues.length&&cues.every(translatedCue);
    for(const button of view.querySelectorAll("button,input,textarea,select")){
      if(button.id==="dubRetry"){button.disabled=busy;continue;}
      if(button.classList.contains("toolbox-back"))continue;
      button.disabled=busy;
    }
    $("dubPause").hidden=!batchRunning;
    $("dubPause").disabled=pauseRequested;
    $("dubPause").textContent=pauseRequested?"当前视频完成后暂停…":"处理完当前视频后暂停";
    $("dubResume").hidden=busy||!resumeBatch;
    $("dubRetryFailed").hidden=busy||!retryFailed||!!resumeBatch;
    if(busy)return;
    $("dubBatch").disabled=!checked.size;
    $("dubBatch").title=checked.size?"仅处理勾选的 "+checked.size+" 个视频":"先在左侧勾选视频";
    $("dubBatch").textContent=checked.size?"执行批量操作（"+checked.size+"）":"请先勾选视频";
    $("cuePrev").disabled=$("cueNext").disabled=$("dubCues").querySelectorAll(".dub-cue").length<2;
    $("cueProblem").disabled=!cues.some(flagged);
    $("dubSelectAll").disabled=!tasks.length;
    for(const button of view.querySelectorAll("[data-dub-synth]"))button.disabled=project?.locale!==$("dubLocale").value||!translatedCue(cueIndex.get(button.dataset.dubSynth));
    for(const button of view.querySelectorAll("[data-dub-listen]"))button.disabled=!hasAudio(cueIndex.get(button.dataset.dubListen));
    const mismatch=project?.locale!==$("dubLocale").value&&cues.some(c=>c.translated);
    for(const button of view.querySelectorAll("[data-dub-translate]")){
      const cue=cueIndex.get(button.dataset.dubTranslate);
      button.disabled=!cue?.text.trim()||mismatch||!!cue?.ocrUncertain;
      button.title=cue?.ocrUncertain?"请先确认本句识别出的原文":mismatch?"切换语言请使用全文翻译":"单独翻译或重新翻译本句，译文有变化时仅本句配音与审查失效";
    }
    for(const button of view.querySelectorAll("[data-dub-correct]")){
      const cue=cueIndex.get(button.dataset.dubCorrect);
      button.disabled=mismatch||!translatedCue(cue)||!Array.isArray(cue.review)||!cue.review.length;
    }
    for(const button of view.querySelectorAll("[data-dub-review]"))button.disabled=mismatch||!translatedCue(cueIndex.get(button.dataset.dubReview));
    $("dubRecognize").disabled=!project?.hasAudio;
    $("dubSourceLanguage").disabled=!project?.hasAudio;
    for(const id of ["dubOcr","dubOcrRegion","dubOcrReset","dubOcrFps"])$(id).disabled=!has;
    $("dubSrt").disabled=!has;
    $("dubGlossary").disabled=!has||mismatch;
    $("dubSaveGlossary").disabled=!has||mismatch;
    for(const button of view.querySelectorAll("[data-dub-back]"))
      button.disabled=mismatch||!translatedCue(cueIndex.get(button.dataset.dubBack));
    const unconfirmed=cues.some(c=>c.ocrUncertain);
    const switchVersion=mismatch&&(!!project?.languageFamily||cues.some(c=>c.translated));
    $("dubTranslate").disabled=!cues.length||(unconfirmed&&!switchVersion);
    const pending=cues.filter(c=>!translatedCue(c)).length;
    $("dubTranslate").textContent=switchVersion?"新建或切换语言版本":mismatch?"翻译为所选语言":cues.some(c=>c.translationStale)?"更新待翻译字幕（"+pending+"）":"翻译字幕";
    $("dubTranslate").title=switchVersion?"复用原文和时间轴，不覆盖已有语言或配音":unconfirmed?"请先确认识别存疑的原文":"翻译缺失及原文改动的句子，保留其他译文";
    $("dubGenerate").disabled=!translated;
    $("dubOriginal").disabled=!has;
    $("dubReview").disabled=!translated;
    const issues=cues.filter(c=>c.translated&&Array.isArray(c.review)&&c.review.length).length;
    $("dubCorrect").disabled=!translated||!issues;
    $("dubCorrect").textContent="修正全部问题译文"+(issues?"（"+issues+"）":"");
    $("dubFit").disabled=!translated||!cues.some(c=>hasAudio(c)&&c.audio.duration>available(c)+0.005);
    const audioReady=cues.every(hasAudio);
    $("dubBurn").disabled=!has;
    $("dubMusicPick").disabled=!has;
    $("dubMusicRemove").disabled=!project?.renderSettings?.music;
    $("dubMusicVolume").disabled=!project?.renderSettings?.music;
    $("dubPreview").disabled=!translated||!audioReady||cues.some(isOver);
    for(const button of view.querySelectorAll("[data-dub-export]"))button.disabled=!translated||(button.dataset.dubExport!=="srt"&&!audioReady);
    updateOverview();
  }
  const available=cue=>timeSlots.get(cue.id);
  const isOver=cue=>cue.end-cue.start>available(cue)+0.001||(hasAudio(cue)&&cue.audio.duration>available(cue)+0.005);
  const needsReview=cue=>translatedCue(cue)&&(cue.needsReview||!Array.isArray(cue.review)||cue.review.length>0);
  function matches(cue,kind){
    switch(kind){
      case "pending":return translatedCue(cue)&&!hasAudio(cue);
      case "over":return tooLong(cue);
      case "overlap":return overlaps(cue);
      case "issues":return !!cue.review?.length;
      case "review":return needsReview(cue)&&!cue.review?.length;
      case "ocr":return !!cue.ocrUncertain;
      case "stale":return !!cue.translationStale;
      case "error":return !!cue.generationError;
      default:return true;
    }
  }
  function updateOverview(){
    const cues=project?.cues||[],total=cues.length,localeMatches=project?.locale===$("dubLocale").value;
    const translated=localeMatches?cues.filter(translatedCue).length:0;
    const reviewed=localeMatches?cues.filter(c=>translatedCue(c)&&Array.isArray(c.review)&&!c.needsReview).length:0;
    const issues=localeMatches?cues.filter(c=>c.translated&&Array.isArray(c.review)&&c.review.length).length:0;
    const unconfirmed=cues.filter(c=>c.ocrUncertain).length;
    const generated=localeMatches?cues.filter(hasAudio).length:0;
    const over=cues.filter(isOver).length,failures=cues.filter(c=>c.generationError).length;
    const exported=localeMatches?Object.keys(project?.exports||{}).filter(k=>project.exports[k]):[];
    const finished=[!!project,total>0&&translated===total,total>0&&reviewed===total&&!issues,total>0&&generated===total&&!over&&!failures,exported.length>0];
    const step=finished.indexOf(false);
    const current=phaseProgress?.index??(step===-1?4:step);
    const details=[total?total+" 条字幕":project?"待识别":"待导入",total?translated+"/"+total+" 条":"待翻译",total?reviewed+"/"+total+" 条"+(issues?" · "+issues+" 条疑点":""):"待审查",total?generated+"/"+total+" 条"+(over?" · "+over+" 条冲突":""):"待生成",exported.length?exported.map(k=>k.toUpperCase()).join(" / ")+" 已导出":"待导出"];
    [...$("dubSteps").children].forEach((item,i)=>{
      const working=phaseProgress?.index===i;
      const error=phaseFailure===i||(i===3&&failures>0);
      const warning=(i===1&&unconfirmed>0)||(i===2&&issues>0)||(i===3&&over>0);
      const kind=working?"working":error?"error":warning?"warning":finished[i]?"done":i===current?"current":"pending";
      item.dataset.state=kind;
      item.querySelector(".dub-step-icon").textContent=kind==="done"?"✓":kind==="error"?"!":kind==="warning"?"!":i+1;
      item.querySelector(".dub-step-detail").textContent=working?(phaseProgress.stage==="extract"?"正在抽帧":"处理中 "+phaseProgress.done+"/"+phaseProgress.total):i===1&&unconfirmed?unconfirmed+" 条原文待核对":details[i];
      if(i===current&&step!==-1)item.setAttribute("aria-current","step");else item.removeAttribute("aria-current");
    });
    $("dubSummary").textContent=total?"共 "+total+" 条字幕"+(unconfirmed?" · "+unconfirmed+" 条原文待核对":""):"";
    const steps=["先导入 MP4 视频。",unconfirmed?"请核对标记的画面字幕原文。":total?"选择目标语言并翻译字幕。":"识别原声、画面字幕或导入已有 SRT。","审查译文，可单独修正疑点。",over?"处理超时字幕，再预览成片。":"选择音色并生成配音。","预览译声视频后导出所需格式。"];
    const missing=total-translated, voiceMissing=total-generated;
    const conflicts=cues.filter(overlaps).length, long=cues.filter(tooLong).length;
    const limits=[];
    if(!total)limits.push("请先导入视频并获取字幕");
    else if(missing)limits.push(missing+" 句需要翻译或确认原文");
    if(voiceMissing)limits.push(voiceMissing+" 句待配音");
    if(conflicts)limits.push(conflicts+" 句字幕时间重叠");
    if(long)limits.push(long+" 句配音超时");
    $("stageNote").textContent=[total&&!missing?"✓ 可以导出 SRT":"SRT 需要完整译文",limits.length?"WAV / MP4 暂不可用":"✓ 可以导出 WAV / MP4",...limits,issues?issues+" 句译文有疑点，建议先核对":""].filter(Boolean).join("\n");
    $("dubNext").textContent=step===-1?"已导出，可继续导出其他格式。":steps[step];
    if(!total)$("dubNext").textContent=project?"选择识别原声、识别画面字幕或导入 SRT。":"先添加视频，再选择字幕来源。";
    else if(unconfirmed)$("dubNext").textContent=unconfirmed+" 句原文待确认，点击「下一处问题」定位。";
    else if(conflicts||long)$("dubNext").textContent=limits.join(" · ");
    for(const button of view.querySelectorAll("[data-dub-filter]")){
      const value=button.dataset.dubFilter;
      const label=({all:"全部",stale:"待重译",pending:"待配音",over:"配音超时",overlap:"时间重叠",review:"待审查",issues:"有疑点",ocr:"原文待核对",error:"失败"})[value];
      const count=cues.filter(c=>matches(c,value)).length;
      button.hidden=!count&&value!=="all"&&filter!==value;
      button.textContent=label+" "+count;
      button.setAttribute("aria-pressed",String(filter===value));
    }
    const regenerate=total>0&&generated===total;
    $("dubGenerate").textContent=regenerate?"重新生成全片配音":generated?"继续生成配音":"生成全片配音";
    $("dubGenerate").title=regenerate?"再次合成全部字幕，不复用已有配音":"逐句生成译文音频，复用参数一致的配音";
  }
  function hint(button,text){button.title=text;}
  async function refreshTasks(){
    const result=await api.list();
    tasks=result.projects;
    const existing=new Set(tasks.map(task=>task.id));
    for(const id of checked)if(!existing.has(id))checked.delete(id);
    for(const batch of [resumeBatch,retryFailed]){
      if(batch)batch.ids=batch.ids.filter(id=>existing.has(id));
    }
    if(!resumeBatch?.ids.length)resumeBatch=null;
    if(!retryFailed?.ids.length)retryFailed=null;
    if(resumeBatch)$("dubResume").textContent="继续"+batchLabel(resumeBatch)+"（"+resumeBatch.ids.length+"）";
    if(retryFailed)$("dubRetryFailed").textContent="重试失败视频（"+retryFailed.ids.length+"）";
    renderTasks();
    updateActivity();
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
      const [label,kind]=t.error?["失败","error"]:!t.total?["待识别",""]:t.translated<t.total?["待翻译",""]:t.generated<t.total?["待配音 "+t.generated+"/"+t.total,""]:t.over?["时长超出 "+t.over,"warning"]:t.exported?["已导出","completed"]:["可导出","completed"];
      pill.textContent=label;if(kind)pill.classList.add(kind);
      const duration=document.createElement("span");duration.textContent=([...$("dubLocale").options].find(option=>option.value===t.locale)?.text||t.locale||"")+" · "+t.duration.toFixed(1)+" 秒";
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
      if(!drafts.size)window.eraser.markDrafts("dubbing",false);
    }
  }
  function playVideo(mode,time=playbackTime()){
    if(!project)return;
    cancelOcrDrawing(true);
    pendingVideoTime=time;
    videoMode=mode;video.src="media://video/dubbing/"+mode+"?v="+Date.now();
    $("dubOriginal").classList.toggle("active",mode==="source");$("dubPreview").classList.toggle("active",mode==="output");
  }
  function clearProject(){
    pendingVideoTime=null;
    stopCueAudio();
    cancelOcrDrawing(true);
    project=null;filter="all";videoMode="source";video.pause();video.removeAttribute("src");video.load();$("dubAudio").pause();$("dubAudio").removeAttribute("src");$("dubAudio").load();
    $("dubOriginal").classList.add("active");$("dubPreview").classList.remove("active");render();
  }
  function applyProject(result){
    const changed=project?.id!==result.id;
    const languageChanged=project?.locale!==result.locale;
    if(changed||languageChanged||project?.glossary!==result.glossary)$("dubGlossary").value=result.glossary||"";
    project=result;
    if(changed||languageChanged)$("dubLocale").value=project.locale;
    const model=project.model||"gemini-3.8-flash-tts";
    if(changed||$("dubModel").value!==model||$("dubVoice").value!==project.voice||Number($("dubRate").value)!==project.rate){
      $("dubModel").value=model;
      modelOptions(project.voice,project.rate);
    }
    $("dubStyle").value=project.style||"";
    $("dubBurn").checked=!!project.renderSettings?.burn;
    $("dubMusicVolume").value=project.renderSettings?.volume??15;
    $("dubMusicName").textContent=project.renderSettings?.music?.name||"未选择伴奏";
    $("dubMusicName").title=project.renderSettings?.music?.name||"";
    if(changed){
      selectedCue=null;
      showStage(project.cues.length?project.cues.every(translatedCue)?2:1:0);
      stopCueAudio();
      cancelOcrDrawing(true);
      filter="all";
      $("dubAudio").pause();$("dubAudio").removeAttribute("src");$("dubAudio").load();
      video.pause();playVideo("source",0);
    }else if(videoMode==="output"&&!project.output)playVideo("source");
  }
  function playAudio(bytes){
    stopCueAudio();
    const audio=$("dubAudio");audio.pause();
    if(audioUrl)URL.revokeObjectURL(audioUrl);
    audioUrl=URL.createObjectURL(new Blob([bytes],{type:"audio/wav"}));audio.src=audioUrl;audio.play().catch(()=>{});
  }
  function settings(id){return {id,model:$("dubModel").value,voice:$("dubVoice").value,rate:Number($("dubRate").value),style:$("dubStyle").value};}
  async function run(message,action,success="操作完成",canRetry=false){
    if(busy)return;
    if(ocrDrawing)cancelOcrDrawing(true);
    retry=canRetry?()=>run(message,action,success,true):null;phaseFailure=null;phaseProgress=null;
    busy=true;activeTaskId=project?.id;updateActivity();controls();status(message,"working");
    $("dubProgress").hidden=false;$("dubProgress").removeAttribute("value");
    let outcome;
    try{
      await saveDrafts();
      const result=await action();
      if(result?.removed){if(result.project)applyProject(result.project);else clearProject();}
      else if(result?.id)applyProject(result);
      if(result===null)outcome={message:"操作已取消",kind:"idle"};
      else{
        const feedback=typeof success==="function"?success(result):success;
        outcome=typeof feedback==="string"?{message:feedback,kind:"success"}:feedback;
      }
    }catch(error){
      phaseFailure=phaseProgress?.index??null;
      outcome={message:"操作失败："+error.message,kind:"error"};
      try{
        const recovered=await api.state();
        if(recovered){
          if(phaseFailure===1)$("dubLocale").value=recovered.locale;
          applyProject(recovered);
        }
      }catch{}
    }
    finally{
      try{await refreshTasks();}
      catch(error){outcome={message:"刷新任务列表失败："+error.message,kind:"error"};}
      finally{
        busy=false;activeIds.clear();phaseProgress=null;
        updateActivity();render();
        if(outcome)status(outcome.message,outcome.kind);
      }
    }
  }
  api.onProgress(value=>{
    if(!busy)return;
    if(value.projectId&&activeTaskId!==value.projectId){
      activeTaskId=value.projectId;
      updateActivity();
    }
    const labels={synth:"配音",fit:"时长适配",translate:"翻译",review:"复核",correct:"修正并复核",recognize:"识别",ocr:"识别画面字幕",export:"导出",batch:"批量处理"};
    const index={recognize:1,ocr:1,translate:1,review:2,correct:2,synth:3,fit:3,export:4}[value.task];
    if(index!==undefined&&(!value.projectId||value.projectId===project?.id)){phaseProgress={index,done:value.done,total:value.total,stage:value.stage};updateOverview();}
    activeIds=new Set(value.ids||[]);
    const progress=$("dubProgress");progress.hidden=false;progress.max=value.total;
    if(value.stage==="extract")progress.removeAttribute("value");else progress.value=value.done;
    const detail=value.stage==="extract"?"正在裁切并抽取视频画面":labels[value.task]+"中 · "+value.done+"/"+value.total+(value.task==="ocr"?" 张去重画面":"");
    status((value.batchTotal?"批量 "+value.batchDone+"/"+value.batchTotal+" · ":"")+detail+(value.name?" · "+value.name:"")+(value.index?" · 第 "+value.index+" 句":""),"working");
    const taskRow=Array.from($("dubTasks").querySelectorAll(".dub-task")).find(row=>row.dataset.task===value.projectId);
    if(taskRow){const pill=taskRow.querySelector(".task-pill");pill.className="task-pill processing";pill.textContent=labels[value.task]+" "+value.done+"/"+value.total;}
    for(const row of $("dubCues").children){
      const processing=activeIds.has(row.dataset.cueId);
      row.classList.toggle("dub-processing",processing);
      const badge=row.querySelector(".dub-badge");
      if(badge)badge.textContent=processing?"处理中":badge.dataset.label;
    }
  });
  function renderSpeechLanguage(){
    const select=$("dubSourceLanguage"), note=$("dubSpeechLanguageStatus");
    const configured=project?.sourceLanguage??"auto";
    select.value=configured;
    note.dataset.kind="idle";
    if(!project){
      note.textContent="导入视频后设置原声语言。";return;
    }
    if(!project.hasAudio){
      note.textContent="当前视频无音轨，可识别画面字幕或导入 SRT。";return;
    }
    const recognized=project.speechRecognition;
    if(!recognized){
      note.textContent=configured==="auto"?"自动检测原声语言，支持未知或混合语种。":"识别原声时将使用所选语言作为提示。";return;
    }
    const detected=recognized.detectedLanguages.map(language=>language.label);
    const hintLabel=Array.from(select.options).find(option=>option.value===recognized.languageHint)?.textContent||recognized.languageHint;
    let message=detected.length?"上次识别："+detected.join("、")+(detected.length>1?"（多语种）":""):"上次识别未返回具体语种。";
    message+=" · 识别设置："+hintLabel;
    if(recognized.languageMismatch){
      message+="。检测语种与所选语言提示不同，请核对原文。";note.dataset.kind="warning";
    }
    if(configured!==recognized.languageHint){
      message+="。原声语言已更改，重新识别后生效。";note.dataset.kind="warning";
    }
    note.textContent=message;
  }
  function render(){
    indexCues();
    $("dubSource").textContent=project?project.name+" · "+project.duration.toFixed(2)+" 秒":"视频预览";
    $("dubSource").title=project?.name||"";
    video.hidden=!project;$("dubVideoEmpty").hidden=!!project;
    renderSpeechLanguage();
    const {region,fps}=ocrSettings();
    $("dubOcrFps").value=String(fps);
    const isDefault=Object.keys(bottomRegion).every(key=>Math.abs(region[key]-bottomRegion[key])<0.00001);
    $("dubOcrHint").textContent=isDefault?"识别范围：画面底部 35%":"自定义区域 · 宽 "+Math.round(region.width*100)+"% / 高 "+Math.round(region.height*100)+"%";
    updateOcrOverlay();
    const cues=project?.cues||[];
    if(filter==="ocr"&&!cues.some(c=>c.ocrSource))filter="all";
    if(filter==="stale"&&!cues.some(c=>c.translationStale))filter="all";
    if(cueAudioId&&!cues.some(c=>c.id===cueAudioId&&hasAudio(c)&&c.audio.name===cueAudioName&&matches(c,filter)))stopCueAudio();
    const scroll=$("dubCues").scrollTop;
    const rows=cues.flatMap((cue,index)=>{
      if(!matches(cue,filter))return [];
      const row=document.createElement("article");row.className="dub-cue";row.dataset.cueId=cue.id;
      const brief=document.createElement("div");brief.className="cue-summary";
      for(const text of [cue.text,cue.translationStale?"原文已修改，待重译":cue.translated||"待翻译"]){
        const part=document.createElement("span");part.textContent=text;brief.append(part);
      }
      row.onclick=event=>{if(!event.target.closest("button,input,textarea,audio,details,label"))selectRow(row);};
      const ready=hasAudio(cue),outdated=!!cue.audio&&!ready;
      const kind=cue.generationError?"error":cue.ocrUncertain||cue.translationStale||outdated||isOver(cue)||needsReview(cue)?"warning":ready?"success":"pending";
      row.dataset.kind=kind;
      const range=document.createElement("div");range.className="dub-range";
      const seek=document.createElement("button");seek.className="button subtle";seek.textContent="第 "+(index+1)+" 句";
      hint(seek,"展开并跳转到本句开始位置");range.append(seek);
      const badge=document.createElement("span");badge.className="dub-badge";badge.dataset.kind=kind;
      const stamp=document.createElement("span");stamp.className="cue-stamp";
      stamp.textContent=cue.start.toFixed(2)+" – "+cue.end.toFixed(2)+" 秒";range.append(stamp);
      seek.onclick=()=>selectRow(row);
      badge.textContent=kind==="error"?"生成失败":cue.ocrUncertain?"原文待核对":cue.translationStale?"待重译":outdated?"待重新配音":isOver(cue)?"时长超出":needsReview(cue)?"待复核":ready?"已生成":"待生成";badge.dataset.label=badge.textContent;range.append(badge);
      const save=document.createElement("button");save.className="button subtle";save.textContent="保存修改";hint(save,"保存本句输入的字幕和时间；修改文字后配音需重新生成");
      save.onclick=()=>run("保存字幕…",async()=>project,"修改已保存");
      function bindDraft(input,field){
        const key=cue.id+":"+field;
        if(drafts.has(key))input.value=drafts.get(key).value;
        input.oninput=()=>{
          if(!drafts.size)window.eraser.markDrafts("dubbing",true);
          drafts.set(key,{id:cue.id,field,value:input.value});
          save.textContent="保存修改 · 待保存";
        };
        input.onblur=()=>setTimeout(()=>{
          if(!busy&&drafts.size&&!document.activeElement?.matches("#dubCues textarea, #dubCues input"))
            run("保存字幕…",async()=>project,"修改已保存");
        },250);
      }
      for(const field of ["start","end"]){
        const input=document.createElement("input");input.type="number";input.step="0.01";input.min="0";input.max=project.duration;input.value=cue[field].toFixed(3);input.setAttribute("aria-label",field==="start"?"开始秒数":"结束秒数");
        bindDraft(input,field);range.append(input);
      }
      const texts=document.createElement("div");texts.className="dub-texts";
      for(const [field,label] of [["text","原文"],["translated","译文"]]){
        const wrapper=document.createElement("label");wrapper.textContent=label;
        const input=document.createElement("textarea");input.rows=2;input.value=cue[field];input.maxLength=3000;
        if(cue.translationStale&&field==="translated"){
          wrapper.textContent="旧译文 · 待更新";
          wrapper.classList.add("dub-stale-notice");
          input.classList.add("dub-stale");
        }
        bindDraft(input,field);
        wrapper.append(input);texts.append(wrapper);
      }
      const actions=document.createElement("div");actions.className="dub-actions";
      const synth=document.createElement("button");synth.textContent=cue.generationError?"重试本句":cue.audio?"重新生成配音":"生成配音";synth.className="button subtle";synth.dataset.dubSynth=cue.id;
      synth.onclick=()=>run("正在生成第 "+(index+1)+" 句…",()=>api.synth({...settings(cue.id),force:ready}),"第 "+(index+1)+" 句配音已生成，可在本句试听",true);
      hint(synth,ready?"重新请求本句配音，成功后替换当前音频":"使用当前参数生成本句配音");
      const duration=document.createElement("span"),gap=available(cue),over=ready&&cue.audio.duration>gap+0.005;
      duration.textContent=ready?"已生成 "+cue.audio.duration.toFixed(2)+" 秒 / 可用 "+gap.toFixed(2)+" 秒 · "+(cue.audio.model==="doubao-seed-tts-3.0"?"豆包":"Google")+(over?" · 超时 "+(cue.audio.duration-gap).toFixed(2)+" 秒":cue.audio.speed?" · 已适配 "+cue.audio.speed.toFixed(2)+" 倍":""):outdated?"原配音已失效，请重新生成":"待生成";
      if(cue.end-cue.start>gap+0.001)duration.textContent+=" · 字幕时间重叠，请调整起止时间";
      actions.append(save,synth,duration);row.append(range,texts,actions);
      if(ready){
        const player=document.createElement("div");player.className="dub-cue-player";
        const listen=document.createElement("button");listen.textContent="▶ 试听配音";listen.className="button primary dub-listen";listen.dataset.dubListen=cue.id;
        listen.onclick=async()=>{
          if(cueAudioId===cue.id&&cueAudioName===cue.audio.name){
            if(cueAudio.paused)await cueAudio.play().catch(()=>{});else cueAudio.pause();return;
          }
          await run("正在读取第 "+(index+1)+" 句配音…",async()=>{setCueAudio(cue,await api.preview(cue.id));},"第 "+(index+1)+" 句配音已就绪");
          if(cueAudioId===cue.id)await cueAudio.play().catch(()=>{});
        };
        hint(listen,"在本句下方播放或暂停已生成的配音，无需再次调用模型");
        const playerLabel=document.createElement("span");playerLabel.textContent=cue.audio.duration.toFixed(2)+" 秒 · 本句音频";
        player.append(listen,playerLabel);
        if(cueAudioId===cue.id){player.append(cueAudio);if(!cueAudio.paused)row.classList.add("dub-listening");}
        row.append(player);
      }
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
      review.textContent=cue.translationStale?"原文已改，请重新翻译本句或手动更新译文。":cue.needsReview?"译文已修改，请复核":Array.isArray(cue.review)?(cue.review.length?"疑点："+cue.review.join("；"):"未发现明显疑点，仍需人工核对"):"译文待复核";
      const reviewActions=document.createElement("div");reviewActions.className="dub-review-actions";
      const translateOne=document.createElement("button");translateOne.className="button subtle";translateOne.textContent=cue.translated?"重新翻译":"翻译本句";translateOne.dataset.dubTranslate=cue.id;
      hint(translateOne,"单独翻译本句，保留其他句子");
      translateOne.onclick=()=>{const locale=$("dubLocale").value;if(cue.translated&&!confirm("重新翻译本句？如果译文发生变化，需要重新审查和配音。"))return;run("正在翻译第 "+(index+1)+" 句…",()=>api.translate(locale,cue.id),"第 "+(index+1)+" 句翻译完成，请核对",true);};
      const reviewOne=document.createElement("button");reviewOne.className="button subtle";reviewOne.textContent="审查本句";reviewOne.dataset.dubReview=cue.id;
      hint(reviewOne,"单独检查本句的译文，保留其他字幕审查结果及配音");
      reviewOne.onclick=()=>run("正在审查第 "+(index+1)+" 句…",()=>api.review(cue.id),"第 "+(index+1)+" 句审查完成",true);
      {
        const correction=document.createElement("button");correction.className="button subtle dub-correct";correction.textContent="修正译文";correction.dataset.dubCorrect=cue.id;
        hint(correction,"根据原文、译文和审查意见重新翻译本句，再自动复核");
        correction.onclick=()=>run("正在修正第 "+(index+1)+" 句并复核…",()=>api.correct(cue.id),"译文修正与复核完成，请核对结果",true);
        reviewActions.append(translateOne,reviewOne,correction);
      }
      const back=document.createElement("button");
      back.className="button subtle";back.textContent="回译成中文";back.dataset.dubBack=cue.id;
      hint(back,"使用当前译文做辅助回译，不修改译文或配音");
      back.onclick=()=>run("正在回译本句…",()=>api.backTranslate(cue.id),"回译完成，请对照原文核对",true);
      reviewActions.append(back);
      if(cue.backTranslation&&cue.backTranslation.translation===cue.translated&&!cue.translationStale){
        const result=document.createElement("p");result.className="help-text";
        result.textContent="中文回译（仅供核对）："+cue.backTranslation.text;reviewActions.append(result);
      }
      texts.after(reviewActions,review);
      if(cue.ocrSource){
        const sourceActions=document.createElement("div");sourceActions.className="dub-ocr-cue";
        if(cue.ocrUncertain){
          const confirmText=document.createElement("button");confirmText.className="button subtle";confirmText.textContent="确认原文";
          hint(confirmText,"核对画面字幕，填写清楚原文字句后确认");
          confirmText.onclick=()=>run("确认识别原文…",()=>api.confirmOcr(cue.id),"本句原文已确认");
          const warning=document.createElement("span");warning.className="dub-ocr-warning";warning.textContent=cue.text?"识别存疑，请对照视频核对原文。":"字幕无法辨清，请填写原文或移除本句。";
          sourceActions.append(confirmText,warning);
        }
        const remove=document.createElement("button");remove.className="button subtle";remove.textContent="移除本句";
        hint(remove,"移除误识别的画面字幕及本句相关配音");
        remove.onclick=()=>{if(confirm("移除第 "+(index+1)+" 句画面字幕？"))run("正在移除字幕…",()=>api.removeOcr(cue.id),"已移除本句字幕");};
        sourceActions.append(remove);texts.after(sourceActions);
      }
      if(cue.beforeCorrection){
        const previous=document.createElement("details");previous.className="dub-previous";
        const summary=document.createElement("summary");summary.textContent="查看修正前译文及审查意见";
        const old=document.createElement("p");old.textContent=cue.beforeCorrection.translated;
        const issues=document.createElement("p");issues.textContent=cue.beforeCorrection.issues.join("；");
        previous.append(summary,old,issues);row.append(previous);
      }
      if(!cue.ocrUncertain&&!cue.translationStale&&!cue.generationError){
        if(overlaps(cue))badge.textContent="字幕时间重叠";
        else if(tooLong(cue))badge.textContent="配音超出 "+(cue.audio.duration-available(cue)).toFixed(2)+" 秒";
        else if(!cue.translated)badge.textContent="待翻译";
        else if(cue.review?.length)badge.textContent="译文有疑点";
        badge.dataset.label=badge.textContent;
      }
      range.after(brief);
      return [row];
    });
    if(!rows.length){const empty=document.createElement("div");empty.className="dub-empty";empty.textContent=cues.length?"当前筛选没有符合条件的字幕":"导入视频后识别原声、画面字幕或已有 SRT。";rows.push(empty);}
    const expanded=rows.find(item=>item.dataset.cueId===selectedCue)||(rows.length===1?rows[0]:null);
    selectedCue=expanded?.dataset.cueId||null;
    if(selectedCue)expanded.classList.add("expanded");
    $("dubCues").replaceChildren(...rows);$("dubCues").scrollTop=scroll;updatePlayback();controls();highlightCue();
  }
  $("dubPick").onclick=()=>run("正在导入…",api.pick,"视频导入成功，请选择字幕来源");
  const drop=$("dubDrop");
  drop.ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect="copy";};
  drop.ondrop=e=>{e.preventDefault();const files=Array.from(e.dataTransfer.files);if(!files.length){retry=null;status("导入失败：请选择 MP4。","error");return;}run("正在导入视频…",()=>api.dropMany(files),"视频导入成功，请选择字幕来源");};
  $("dubSelectAll").onchange=()=>{checked=$("dubSelectAll").checked?new Set(tasks.map(t=>t.id)):new Set();renderTasks();controls();};
  function batchLabel(input){
    const value=input.kind?"export:"+input.kind:input.operation;
    return Array.from($("dubBatchAction").options).find(option=>option.value===value).text;
  }
  function runBatch(input,mode){
    if(busy)return;
    const label=batchLabel(input);
    const details={
      ocr:"使用各视频的字幕区域和精度，跳过已有字幕的视频。",
      recognize:"使用各视频的原声语言设置，跳过已有字幕的视频。",
      translate:"只翻译缺失或已失效的译文。目标语言为 "+$("dubLocale").selectedOptions[0].text+"。",
      synth:"将所选音色、语速和风格应用到这些视频。",
      review:"按各视频的当前译文审查商品信息。",
      fit:"优先本地变速。需要改写的句子会保留建议，等待确认。",
      export:"选择一个文件夹保存成片，同名文件会自动编号。"
    };
    const description=mode==="new"?details[input.operation]:"沿用该批次的参数。";
    if(!confirm("对 "+input.ids.length+" 个视频执行「"+label+"」？"+description))return;
    run("准备批量处理 "+input.ids.length+" 个视频…",async()=>{
      batchRunning=true;pauseRequested=false;controls();
      try{
        return await api.batch(input);
      }finally{
        batchRunning=false;pauseRequested=false;
      }
    },result=>{
      const summary=result.batchResult;
      const retained=mode==="resume"&&retryFailed?retryFailed.ids:[];
      const failedIds=[...new Set([...retained,...summary.errors.map(item=>item.id)])];
      retryFailed=failedIds.length?{...input,ids:failedIds}:null;
      resumeBatch=summary.remainingIds.length?{...input,ids:summary.remainingIds}:null;
      const parts=[label+"成功 "+summary.succeeded+" 个"];
      if(summary.skipped)parts.push("跳过 "+summary.skipped+" 个");
      if(summary.failed)parts.push("失败 "+summary.failed+" 个");
      if(resumeBatch)parts.push("已暂停，剩余 "+summary.remainingIds.length+" 个");
      const errors=summary.errors.slice(0,3).map(item=>item.name+"："+item.message);
      return {message:[parts.join(" · "),...errors].join("\n"),kind:summary.failed?"error":resumeBatch?"warning":"success"};
    });
  }
  $("dubBatch").onclick=()=>{
    const [operation,kind]=$("dubBatchAction").value.split(":");
    const input={ids:[...checked],operation,kind,locale:$("dubLocale").value,...settings()};
    if(resumeBatch&&!confirm("开始新批次将替换暂停的队列，已完成的结果会保留。继续吗？"))return;
    runBatch(input,"new");
  };
  $("dubPause").onclick=async()=>{
    if(!batchRunning||pauseRequested)return;
    pauseRequested=true;controls();
    try{
      const response=await api.stopBatch();
      if(!response.requested&&batchRunning){pauseRequested=false;controls();}
    }catch(error){
      if(!batchRunning)return;
      pauseRequested=false;controls();status(error.message,"error");
    }
  };
  $("dubResume").onclick=()=>runBatch(resumeBatch,"resume");
  $("dubRetryFailed").onclick=()=>runBatch(retryFailed,"retry");
  $("dubSrt").onclick=()=>{
    if(project?.cues.length&&!confirm("导入新 SRT 将替换当前原文、译文和配音。继续吗？"))return;
    run("导入字幕…",api.subtitles,"原文字幕导入成功");
  };
  $("dubSourceLanguage").onchange=()=>{
    const language=$("dubSourceLanguage").value;
    run("保存原声语言设置…",()=>api.sourceLanguage(language),result=>result.speechRecognition&&result.speechRecognition.languageHint!==language?"原声语言已保存，重新识别原声时生效":"原声语言设置已保存");
  };
  $("dubRecognize").onclick=()=>{
    if(project?.cues.length&&!confirm("重新识别会替换已有字幕、译文及配音，继续？"))return;
    cancelOcrDrawing(true);
    run("正在提取音频并识别…",async()=>{const result=await api.recognize();filter="all";return result;},result=>{
      const detected=result.speechRecognition.detectedLanguages.map(language=>language.label);
      if(result.speechRecognition.languageMismatch){
        return {message:"原声识别完成，检测到 "+detected.join("、")+"，与指定语种不同，请核对原文",kind:"warning"};
      }
      return "原声识别完成"+(detected.length?"，检测到："+detected.join("、"):"，未返回具体语种")+"，请核对原文";
    },true);
  };
  $("dubOcrRegion").onclick=()=>{
    if(!project||busy)return;
    if(ocrDrawing){cancelOcrDrawing(true);status("已取消区域框选");return;}
    showOcrRegion();ocrDrawing=true;updateOcrOverlay();$("dubOcrRegion").textContent="取消框选";
    status("在原视频画面中拖动鼠标框选字幕区域，松开后自动保存。");
  };
  $("dubOcrReset").onclick=()=>{
    cancelOcrDrawing();showOcrRegion();
    run("恢复默认字幕区域…",()=>api.ocrSettings({region:bottomRegion,fps:ocrSettings().fps}),"已恢复画面底部 35%");
  };
  $("dubOcrFps").onchange=()=>{
    const fps=Number($("dubOcrFps").value);
    run("保存识别精度…",()=>api.ocrSettings({region:ocrSettings().region,fps}),"识别精度已保存");
  };
  $("dubOcr").onclick=()=>{
    if(project?.cues.length&&!confirm("重新识别画面字幕后将替换已有字幕、译文与配音，继续？"))return;
    cancelOcrDrawing(true);
    run("正在抽取画面字幕…",async()=>{const result=await api.recognizeVisual();filter="all";return result;},result=>{
      const count=result.cues.filter(c=>c.ocrUncertain).length;
      return "画面字幕识别完成，共 "+result.cues.length+" 句"+(count?"，"+count+" 句原文待核对":"，请核对原文及时间轴");
    },true);
  };
  $("dubTranslate").onclick=()=>{
    const locale=$("dubLocale").value;
    if(project?.locale!==locale&&(project?.languageFamily||project?.cues.some(c=>c.translated))){
      return run("正在打开独立语言版本…",()=>api.languageVersion(locale),"已切换语言版本，其他语言和配音保留。");
    }
    return run("正在翻译…",()=>api.translate(locale),"翻译完成，请核对译文",true);
  };
  $("dubSaveGlossary").onclick=()=>run("正在保存术语…",()=>api.saveGlossary($("dubGlossary").value),"术语已保存，仅影响后续翻译和修正");
  $("dubReview").onclick=()=>run("正在检查商品信息及译文疑点…",api.review,"译文复核完成，请查看疑点",true);
  $("dubCorrect").onclick=()=>run("正在修正全部有疑点的译文并复核…",()=>api.correct(),"修正与复核完成，修改过的句子需重新生成配音",true);
  $("dubFit").onclick=()=>run("正在适配全部超时字幕…",()=>api.fit(),"时长适配检查完成，请查看剩余超时及改写建议",true);
  $("dubLocale").onchange=()=>{controls();if(project&&project.locale!==$("dubLocale").value)status(project.languageFamily||project.cues.some(c=>c.translated)?"可打开独立语言版本，不覆盖已有译文。":"已选择新语言，点击翻译字幕应用。");};
  function saveSettings(){
    if(project)run("正在保存配音参数…",()=>api.settings(settings()),result=>{
      const invalid=result.cues.filter(cue=>cue.audio&&!hasAudio(cue)).length;
      return invalid?{message:"参数已更改，"+invalid+" 句需重新配音。点击生成全片配音可更新。",kind:"warning"}:"配音参数已保存";
    });
  }
  $("dubModel").onchange=()=>{modelOptions();controls();saveSettings();};
  $("dubVoice").onchange=saveSettings;
  $("dubRate").onchange=saveSettings;
  $("dubStyle").onchange=saveSettings;
  $("dubAudition").onclick=()=>run("读取内置试听…",async()=>{playAudio((await window.eraser.tts.sample($("dubLocale").value,$("dubVoice").value,provider())).bytes);},provider()==="doubao"?"播放官方音色样例（普通话或英语）":"正在播放内置音色");
  $("dubGenerate").onclick=()=>{
    const force=project.cues.length>0&&project.cues.every(hasAudio)&&!drafts.size;
    if(force&&!confirm("全部字幕已有配音。确认重新合成全部 "+project.cues.length+" 句？如仅需修改一句，可使用该句的重新生成按钮。"))return;
    run("正在逐句生成配音，已完成的句子会自动保存…",()=>api.synth({...settings(),force}),"全片配音生成完成，请检查时长",!force);
  };
  for(const button of view.querySelectorAll("[data-dub-export]")){
    const kind=button.dataset.dubExport.toUpperCase();
    hint(button,"选择保存位置并导出 "+kind+" 文件");
    button.onclick=()=>run("正在导出 "+kind+"…",()=>api.export(button.dataset.dubExport),kind+" 已导出",true);
  }
  $("dubMusicPick").onclick=()=>run("正在读取伴奏…",api.pickMusic,"已选择本地伴奏");
  $("dubMusicRemove").onclick=()=>run("正在移除伴奏设置…",()=>api.renderSettings({removeMusic:true}),"已移除伴奏设置");
  $("dubMusicVolume").onchange=()=>run("正在保存伴奏音量…",()=>api.renderSettings({volume:$("dubMusicVolume").value}),"伴奏音量已保存");
  $("dubBurn").onchange=()=>run("正在保存导出设置…",()=>api.renderSettings({burn:$("dubBurn").checked}),"字幕烧录设置已保存");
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
    dubFit:"适配所有超时配音，严重超时提供同义建议",
    dubPreview:"合成译声预览，需完成配音并解决时长冲突",
    dubOriginal:"切换回原始视频及原声"
  }))hint($(id),text);
  async function initialize(){
    showStage(0);
    $("dubLocale").replaceChildren(...[...$("ttsLanguage").options].map(o=>new Option(o.text,o.value)));
    const groups=new Map();
    $("dubSourceLanguage").replaceChildren();
    for(const {code,label,group} of await api.sourceLanguages()){
      if(!group){$("dubSourceLanguage").append(new Option(label,code));continue;}
      if(!groups.has(group)){
        const node=document.createElement("optgroup");node.label=group;
        groups.set(group,node);$("dubSourceLanguage").append(node);
      }
      groups.get(group).append(new Option(label,code));
    }
    voiceSets={google:await window.eraser.tts.googleVoices(),doubao:await window.eraser.tts.doubaoVoices()};
    project=await api.state();
    $("dubLocale").value=project?.locale||"th-TH";$("dubModel").value=project?.model||"gemini-3.8-flash-tts";modelOptions(project?.voice||"Kore",project?.rate||0);$("dubStyle").value=project?.style||"";
    await refreshTasks();if(project)playVideo("source");render();
  }
  initialize().catch(error=>status("加载失败："+error.message,"error"));
})();
