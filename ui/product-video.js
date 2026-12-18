"use strict";
(()=>{
  const $=id=>document.getElementById(id),api=window.eraser.productVideo,canvas=$("productFrame");
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  const player=$("productPlayer"),wrap=$("productFrameWrap"),rect=$("productRect"), list=$("productList");
  const coords=["productLeft","productTop","productRight","productBottom"];
  const fields=[...coords,"productMode","productFrom","productTo","productTolerance"];
  const tasks=new Map(), rows=new Map();
  const defaults=()=>Object.fromEntries(fields.map(id=>[$(id).id,$(id).defaultValue??"recolor"]));
  let selected=null, importing=false, removing=false, exporting=null, picking=false, drag=null;
  const current=()=>tasks.get(selected);
  const values=job=>coords.map(id=>job.settings[id]===""?NaN:Number(job.settings[id])/100);
  const hasBox=job=>{
    const [l,t,r,b]=values(job);
    return [l,t,r,b].every(n=>Number.isFinite(n)&&n>=0&&n<=1)&&r-l>=.03&&b-t>=.03;
  };
  const inputsValid=job=>job.settings.productMode==="cutout"||(+job.settings.productTolerance>=8&&+job.settings.productTolerance<=70&&Number.isInteger(+job.settings.productTolerance));
  let stopRequested=false;
  let running=false,folder="",previewing=false,saveTimer;
  const video=$("productVideo"),effect=$("productEffect");
  const all=()=>[...tasks.values()],checked=()=>all().filter(j=>j.checked);
  const payload=j=>({id:j.id,mode:j.settings.productMode,box:values(j),from:j.settings.productFrom,to:j.settings.productTo,tolerance:Number(j.settings.productTolerance)});
  function persist(){
    clearTimeout(saveTimer);
    return api.save(all().map(({id,settings,changed})=>({id,settings,changed}))).catch(e=>importNote("任务保存失败："+e.message,true));
  }
  function first(){
    video.pause();video.hidden=true;effect.hidden=true;
    wrap.hidden=!current()?.ready;
    $("productCompare").textContent="左右对比";
    $("productSplit").hidden=true;effect.removeAttribute("data-split");
    resize();
  }
  const locked=()=>importing||removing||!!exporting||running||previewing;
  const bound=n=>Math.min(1,Math.max(0,n));
  const statusText=(job)=>{
    if(!job)return "添加视频后，先框选商品。";
    if(job.message)return job.message;
    if(!job.ready)return "正在读取首帧…";
    if(job.changed)return "参数已更改，重新导出后生效。";
    if(job.output)return "上次导出："+job.output;
    return hasBox(job)?"选区已就绪，可以导出。":"请在首帧框选商品。";
  };
  function stage(job){
    if(job===exporting)return job.progress===null?"等待保存位置":"导出中 · "+Math.round(job.progress*100)+"%";
    if(job.failed)return "导出失败";
    if(job.queued)return "排队中";
    if(job.error)return "需检查";
    if(job.output&&!job.changed)return "已导出";
    if(hasBox(job))return job.changed?"参数已更新":"待导出";
    return "待框选";
  }
  function refreshRows(){
    $("productTasksEmpty").hidden=tasks.size>0;
    $("productCount").textContent=tasks.size;
    for(const [id,row] of rows)if(!tasks.has(id)){row.el.remove();rows.delete(id);}
    for(const [id,job] of tasks){
      if(!rows.has(id)){
        const el=document.createElement("div"), open=document.createElement("button"), remove=document.createElement("button"), title=document.createElement("span"), small=document.createElement("small");
        el.className="enhance-task product-task";
        open.type=remove.type="button";
        open.className="text-button product-task-name";
        open.dataset.productTask=id;
        title.textContent=job.name;
        open.title=job.name;
        remove.className="text-button product-remove";
        remove.textContent="移除";
        remove.setAttribute("aria-label","移除 "+job.name);
        remove.title="仅移除任务，不删除视频文件";
        open.append(title,small);
        const check=document.createElement("input");
        check.type="checkbox";check.setAttribute("aria-label","勾选 "+job.name);
        check.onchange=()=>{job.checked=check.checked;refresh();};
        el.append(check,open,remove);
        list.append(el);
        open.onclick=()=>{void select(id);};
        remove.onclick=()=>{void removeTask(id);};
        rows.set(id,{el,check,open,remove,small});
      }
      const row=rows.get(id), state=stage(job);
      row.el.classList.toggle("selected",id===selected);
      row.open.setAttribute("aria-pressed",String(id===selected));
      row.check.checked=!!job.checked;row.check.disabled=locked();
      row.el.classList.toggle("error",!!job.error);
      row.remove.disabled=locked();
      if(row.small.textContent!==state)row.small.textContent=state;
    }
  }
  function refresh(){
    const job=current(), ready=!!job?.ready, mode=job?.settings.productMode||"recolor";
    const [l,t,r,b]=job?values(job):[];
    rect.hidden=!effect.hidden||!(ready&&[l,t,r,b].every(Number.isFinite)&&r>l&&b>t);
    if(!rect.hidden)Object.assign(rect.style,{left:(l*100)+"%",top:(t*100)+"%",width:((r-l)*100)+"%",height:((b-t)*100)+"%"});
    const editable=ready&&!locked();
    const selectedJobs=checked(), count=selectedJobs.length, valid=ready&&hasBox(job)&&inputsValid(job);
    $("productAll").checked=count>0&&count===tasks.size;
    $("productAll").indeterminate=count>0&&count<tasks.size;
    $("productAll").disabled=!tasks.size||locked();
    $("productChecked").textContent="已选 "+count+" / "+tasks.size;
    $("productApply").disabled=!editable||!inputsValid(job)||!selectedJobs.some(j=>j!==job);
    $("productStop").hidden=!exporting;
    $("productStop").disabled=stopRequested;
    $("productStop").textContent=stopRequested?"正在停止…":running?"停止当前及后续任务":"停止当前处理";
    $("productBatch").disabled=!count||locked();
    $("productBatch").textContent=running?"正在批量处理…":count?"批量开始 · "+count:"批量开始";
    $("productBatch").title=count?"依次处理勾选的视频":"请先勾选视频";
    $("productRetry").hidden=!all().some(j=>j.failed);
    $("productRetry").disabled=locked();
    $("productFolder").disabled=locked();
    $("productPath").textContent=$("productPath").title=folder||"每次选择保存位置";
    $("productStage").textContent=job?stage(job):"等待添加";
    $("productFile").title=$("productFile").textContent;
    $("productStatus").classList.toggle("error",!!job?.error);
    $("productFirst").disabled=$("productPlay").disabled=!editable;
    $("productPreview").disabled=!valid||locked();
    $("productPreview").textContent=previewing?"生成中…":"效果预览";
    $("productCompare").hidden=effect.hidden;
    $("productCompare").disabled=locked();
    $("productFirst").setAttribute("aria-pressed",String(ready&&video.hidden&&effect.hidden));
    $("productPlay").setAttribute("aria-pressed",String(!video.hidden));
    $("productPreview").setAttribute("aria-pressed",String(!effect.hidden));
    $("productOptions").disabled=!editable;
    $("productReset").disabled=!editable||!coords.some(id=>job.settings[id]!=="");
    $("productPick").disabled=locked();
    $("productExport").disabled=!ready||locked()||!hasBox(job)||!inputsValid(job);
    $("productExport").textContent=job&&job===exporting?"正在导出…":job?.failed?"重试当前任务":mode==="cutout"?"导出透明视频":"导出换色视频";
    $("productColors").hidden=mode!=="recolor";
    $("productSample").setAttribute("aria-pressed",String(picking));
    wrap.toggleAttribute("data-picking",picking);
    $("productExport").title=$("productPreview").title=!ready?"请先添加视频":!hasBox(job)?"请在首帧框选商品":!inputsValid(job)?"请检查色差容差":"使用当前任务的选区和参数";
    $("productOpen").hidden=$("productReveal").hidden=!job?.output||job===exporting;
    $("productProgress").hidden=!(job&&job===exporting&&job.progress!==null);
    if(!$("productProgress").hidden)$("productProgress").value=job.progress;
    const note=picking?"点一下商品上要替换的颜色，不要点背景。":statusText(job);
    if($("productStatus").textContent!==note)$("productStatus").textContent=note;
    refreshRows();
  }
  function resize(){
    if(wrap.hidden||!player.clientWidth||!player.clientHeight)return;
    const scale=Math.min(player.clientWidth/canvas.width,player.clientHeight/canvas.height);
    wrap.style.width=Math.floor(canvas.width*scale)+"px";
    wrap.style.height=Math.floor(canvas.height*scale)+"px";
  }
  new ResizeObserver(resize).observe(player);
  async function select(id){
    if(id===selected)return;
    first();video.removeAttribute("src");video.load();selected=id;picking=false;drag=null;
    const job=current();
    wrap.hidden=true;
    $("productEmpty").hidden=false;
    $("productEmpty").textContent=job?"正在读取首帧…":"添加视频后，在这里框选首帧商品";
    $("productFile").textContent=job?job.name+" · "+job.width+" × "+job.height+" · "+job.duration.toFixed(2)+" 秒":"未选择视频";
    const settings=job?.settings??defaults();
    fields.forEach(key=>$(key).value=settings[key]);
    if(job)job.ready=false;
    refresh();
    if(!job)return;
    const ticket=Symbol();
    job.preview=ticket;
    try{
      const packed=job.frame.slice("data:image/png;base64,".length);
      const bytes=Uint8Array.from(atob(packed),c=>c.charCodeAt(0));
      const image=await createImageBitmap(new Blob([bytes],{type:"image/png"}));
      try{
        if(current()!==job||job.preview!==ticket)return;
        canvas.width=image.width;
        canvas.height=image.height;
        ctx.drawImage(image,0,0);
      }finally{image.close();}
      job.ready=true;
      $("productEmpty").hidden=true;wrap.hidden=false;
      resize();
    }catch{
      if(current()!==job||job.preview!==ticket)return;
      job.error=true;job.message="无法显示首帧，请移除后重新添加。";
      $("productEmpty").textContent="首帧读取失败";
    }
    refresh();
  }
  function saveFields(job){
    if(!job?.ready||locked())return;
    first();job.failed=false;clearTimeout(saveTimer);saveTimer=setTimeout(persist,180);
    fields.forEach(id=>job.settings[id]=$(id).value);
    job.message="";job.error=false;job.changed=!!job.output;
    refresh();
  }
  function point(event){
    const r=canvas.getBoundingClientRect();
    return [bound((event.clientX-r.left)/r.width),bound((event.clientY-r.top)/r.height)];
  }
  function range(start,end){
    const order=[Math.min(start[0],end[0]),Math.min(start[1],end[1]),Math.max(start[0],end[0]),Math.max(start[1],end[1])];
    coords.forEach((id,i)=>$(id).value=(order[i]*100).toFixed(1));
    saveFields(current());
  }
  canvas.addEventListener("pointerdown",event=>{
    const job=current();
    if(!job?.ready||locked()||event.button!==0)return;
    const at=point(event);
    if(picking){
      const rgb=ctx.getImageData(Math.min(canvas.width-1,Math.floor(at[0]*canvas.width)),Math.min(canvas.height-1,Math.floor(at[1]*canvas.height)),1,1).data;
      $("productFrom").value="#"+[...rgb].slice(0,3).map(n=>n.toString(16).padStart(2,"0")).join("");
      picking=false;saveFields(job);job.message="已取色。";refresh();return;
    }
    drag={start:at,id:event.pointerId,job};canvas.setPointerCapture(event.pointerId);range(at,at);
  });
  canvas.addEventListener("pointermove",event=>{if(drag?.id===event.pointerId&&drag.job===current())range(drag.start,point(event));});
  canvas.addEventListener("pointerup",event=>{if(drag?.id===event.pointerId&&drag.job===current()){range(drag.start,point(event));drag=null;}});
  canvas.addEventListener("lostpointercapture",()=>{drag=null;});
  fields.forEach(id=>$(id).addEventListener(id==="productMode"?"change":"input",()=>{
    if(id==="productMode")picking=false;
    saveFields(current());
  }));
  $("productOptions").addEventListener("change",()=>{if(current()&&!locked())void persist();});
  canvas.addEventListener("pointerup",()=>{if(current()&&!locked())void persist();});
  $("productTheme").onclick=()=>$("homeTheme").click();
  $("productSample").onclick=()=>{first();picking=!picking;refresh();};
  $("productReset").onclick=()=>{picking=false;coords.forEach(id=>$(id).value="");saveFields(current());};
  function importNote(text,error=false){
    $("productImportNote").classList.toggle("error",error);
    $("productImportNote").hidden=!text;
    $("productImportNote").textContent=text;
  }
  async function load(action,restoring=false){
    if(locked())return;
    importing=true;importNote("正在读取所选视频…");refresh();
    try{
      const result=await action();
      if(!result){importNote("");return;}
      if(restoring)folder=result.folder||"";
      for(const item of result.added)tasks.set(item.id,{...item,settings:{...defaults(),...item.settings},ready:false,message:""});
      if(!restoring&&result.added.length)await persist();
      const notices=result.rejected.map(({name,message})=>name+"："+message);
      if(result.limited)notices.push("最多保留 24 个任务，有 "+result.limited+" 个未添加。");
      if(result.duplicates)notices.push("已跳过 "+result.duplicates+" 个重复视频。");
      if(result.added.length)notices.unshift((restoring?"已恢复 ":"已添加 ")+result.added.length+" 个视频。");
      importNote(notices.join("\n"),!!result.rejected.length);
      if(!current()&&result.added.length)await select(result.added[0].id);
    }catch(error){importNote(error.message,true);}
    finally{importing=false;refresh();}
  };
  async function removeTask(id){
    if(locked())return;
    const index=[...tasks.keys()].indexOf(id);
    removing=true;refresh();
    try{
      await api.remove(id);
      tasks.delete(id);
      if(selected===id)await select([...tasks.keys()][index]??[...tasks.keys()].at(-1)??null);
    }catch(error){importNote(error.message);}
    finally{removing=false;refresh();}
  }
  api.onProgress(({id,frame,total})=>{
    if(exporting?.id===id&&total>0){
      exporting.progress=bound(frame/total);exporting.message="正在本机处理，请稍候。";refresh();
    }
  });
  async function processJob(job,batch=false){
    job.queued=false;job.failed=false;
    stopRequested=false;exporting=job;job.progress=null;job.error=false;job.message=folder?"正在本机处理…":"请选择成片保存位置。";picking=false;drag=null;refresh();
    try{
      await persist();
      const result=await api.export({...payload(job),batch});
      if(result){job.output=result.name;job.changed=false;job.message="已导出："+result.name;}
      else job.message=job.output?"已取消，上次成片仍可打开。":"已取消导出。";
    }catch(error){job.failed=job.error=true;job.message=error.message;}
    finally{exporting=null;refresh();}
  };
  $("productReveal").onclick=async()=>{
    const job=current();if(!job?.output)return;
    try{await api.reveal(job.id);}catch(error){job.message=error.message;refresh();}
  };
  $("productPick").onclick=()=>load(()=>api.pick());
  const view=$("productView");
  for(const type of ["dragover","drop"])document.addEventListener(type,event=>{
    if(view.hidden||!event.dataTransfer?.types.includes("Files"))return;
    event.preventDefault();event.stopImmediatePropagation();
    if(type==="drop"){
      const files=Array.from(event.dataTransfer.files);
      if(locked())importNote("正在处理，请稍后再添加视频。",true);
      else void load(()=>api.drop(files));
    }
  },true);
  $("productAll").onchange=e=>{for(const j of all())j.checked=e.target.checked;refresh();};
  $("productApply").onclick=()=>{
    const source=current(),others=checked().filter(j=>j!==source);
    if(locked()||!source||!others.length||!confirm("将当前处理方式及颜色参数应用到另外 "+others.length+" 个视频？各自的选区会保留。"))return;
    for(const j of others){
      for(const key of fields.slice(coords.length))j.settings[key]=source.settings[key];
      j.changed=!!j.output;j.error=j.failed=false;j.message="";
    }
    importNote("已同步 "+others.length+" 个任务，选区保持不变。");refresh();void persist();
  };
  async function chooseFolder(){
    try{
      const path=await api.folder();
      if(!path)return false;
      folder=path;refresh();return true;
    }catch(e){importNote(e.message,true);return false;}
  }
  $("productFolder").onclick=chooseFolder;
  $("productExport").onclick=()=>{
    if(!locked()&&current()?.ready&&hasBox(current())&&inputsValid(current()))void processJob(current());
  };
  async function batch(jobs){
    if(locked()||!jobs.length)return;
    const invalid=jobs.filter(j=>!hasBox(j)||!inputsValid(j));
    if(invalid.length){
      await select(invalid[0].id);
      importNote(invalid.length+" 个任务需要框选或修正参数，已定位到第一项。",true);return;
    }
    running=true;refresh();
    try{
      if(!folder&&!await chooseFolder())return;
      jobs.forEach(j=>j.queued=true);
      for(const [i,j] of jobs.entries()){
        importNote("正在处理 "+(i+1)+" / "+jobs.length+" · "+j.name);
        await processJob(j,true);
        if(stopRequested){importNote("已停止批量处理，未完成任务保留在列表中。");return;}
        j.checked=!!j.failed;
      }
      const failed=jobs.filter(j=>j.failed).length;
      importNote("处理完成 · 成功 "+(jobs.length-failed)+" · 失败 "+failed,!!failed);
    }finally{jobs.forEach(j=>j.queued=false);running=false;refresh();}
  }
  $("productStop").onclick=async()=>{
    if(!exporting||!confirm("停止当前商品视频处理和本批后续任务？已完成的文件会保留。"))return;
    const job=exporting;stopRequested=true;refresh();
    try{await api.stop(job.id);}catch(e){if(exporting===job){stopRequested=false;importNote(e.message,true);refresh();}}
  };
  $("productBatch").onclick=()=>batch(checked());
  $("productRetry").onclick=()=>batch(all().filter(j=>j.failed));
  $("productOpen").onclick=async()=>{
    try{await api.open(selected);}catch(e){importNote(e.message,true);}
  };
  $("productFirst").onclick=()=>{first();refresh();};
  $("productPlay").onclick=async()=>{
    const j=current();first();picking=false;wrap.hidden=true;video.hidden=false;
    if(!video.hasAttribute("src"))video.src="media://video/product-"+j.id+"/source";
    refresh();
    try{await video.play();}catch(e){
      if(current()===j&&!video.hidden&&e.name!=="AbortError"){
        first();refresh();importNote("无法播放该编码，可继续使用首帧框选。",true);
      }
    }
  };
  $("productPreview").onclick=async()=>{
    const j=current();if(!j||locked())return;
    first();picking=false;previewing=true;refresh();
    try{
      const image=await api.preview(payload(j));
      if(current()!==j)return;
      await new Promise((resolve,reject)=>{
        effect.onload=resolve;
        effect.onerror=()=>reject(Error("无法显示首帧效果，请重新预览。"));
        effect.src=image;
      });
      if(current()===j){effect.hidden=false;j.message="首帧效果 · 可左右对比，调整参数后请重新预览。";j.error=false;}
    }catch(e){j.message=e.message;j.error=true;}
    finally{previewing=false;refresh();}
  };
  $("productCompare").onclick=()=>{
    const split=effect.toggleAttribute("data-split");
    $("productSplit").hidden=!split;
    $("productCompare").textContent=split?"完整效果":"左右对比";
    $("productSplit").oninput();
  };
  $("productSplit").oninput=()=>effect.style.setProperty("--split",$("productSplit").value+"%");
  let restored=false;
  function restoreOnce(){
    if(view.hidden||restored)return;
    restored=true;void load(()=>api.restore(),true);
  }
  new MutationObserver(()=>{if(view.hidden)video.pause();else restoreOnce();}).observe(view,{attributes:true,attributeFilter:["hidden"]});
  const tips={Pick:"可多选 MP4、MOV、MKV 或 WebM",First:"回到首帧，拖动鼠标重新框选",Play:"播放原片，使用下方时间轴定位",Compare:"左侧原图，右侧处理效果",Apply:"复制处理方式、颜色和容差，保留各自选区",Folder:"选择后续单条与批量任务的保存目录，同名自动编号",Sample:"点击首帧中的商品颜色",Reset:"仅清除当前视频的框选区域",Retry:"依次重试导出失败的任务",Reveal:"在文件夹中定位上次导出的成片",Open:"使用默认播放器打开上次成片",Theme:"切换深色或浅色"};
  for(const [id,title] of Object.entries(tips))$("product"+id).title=title;
  refresh();
  restoreOnce();
})();
