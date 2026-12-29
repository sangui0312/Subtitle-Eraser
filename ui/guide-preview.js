"use strict";
window.makeGuidePreview=host=>{
  const {originals,pages}=window.guideScenes;
  const root=host.attachShadow({mode:"open"});
  const loaded=Promise.all([...document.querySelectorAll('head link[rel=stylesheet]')].map(link=>new Promise((resolve,reject)=>{
    const sheet=link.cloneNode();sheet.onload=resolve;sheet.onerror=reject;root.append(sheet);
  })));
  const scene=document.createElement("div");
  scene.className="guideScene";root.append(document.querySelector(".icon-defs").cloneNode(true),scene);
  const find=q=>scene.querySelector(q);
  const el=id=>find("#"+id);
  function copy(id){
    const node=originals.get(id).cloneNode(true);node.hidden=false;
    scene.append(node);return node;
  }
  const textLabel=(id,label)=>{find('label[for="'+id+'"]').textContent=label;};
  const text=(id,str)=>{el(id).textContent=str;};
  function select(id,label){
    el(id).replaceChildren(new Option(label,label,true,true));
  }
  const line="大家好，今天和你分享一款实用好物。";
  const product="随行杯 · 商品展示.mp4";
  function film(target,{red,clear,caption,blur,box}){
    const frame=document.createElement("div");frame.id="sampleFilm";
    frame.className=clear?"checker":"";
    frame.innerHTML=`<svg viewBox="0 0 640 360" width="100%" height="100%" preserveAspectRatio="none" aria-label="示例商品视频・随行杯">
      <defs>
        <linearGradient id="wall" x2="0.85" y2="1"><stop stop-color="#b6c9c5"/><stop offset=".5" stop-color="#fff9e9"/><stop offset="1" stop-color="#d2c6ae"/></linearGradient>
        <linearGradient id="cup"><stop stop-color="${red?"#9e201e":"#144988"}"/><stop offset=".24" stop-color="${red?"#fa7665":"#6db9ef"}"/><stop offset=".68" stop-color="${red?"#db322c":"#2072bd"}"/><stop offset=".98" stop-color="${red?"#751d19":"#123360"}"/></linearGradient>
        <linearGradient id="metal"><stop stop-color="#6e716e"/><stop offset=".21" stop-color="#fafaf4"/><stop offset=".52" stop-color="#aab1b6"/><stop offset=".76" stop-color="#f4f2e9"/><stop offset="1" stop-color="#575d66"/></linearGradient>
      </defs>
      ${clear?"":`<g><rect width="640" height="360" fill="url(#wall)"/><path fill="#fff" opacity=".48" d="M70 0h100L64 250H0v-84zM210 0h34L138 250h-34z"/>
      <path fill="#e5d8c6" d="M0 240L640 225V360H0Z"/><ellipse cx="365" cy="295" rx="148" ry="14" opacity=".15"/>
      <g fill="#637b5c"><path d="M640 135Q545 56 495 90Q543 154 640 135"/><path d="M640 89Q576 68 558 0Q636 5 640 89"/><path d="M646 186Q562 139 532 196Q585 214 646 186"/></g>
      <text x="40" y="62" fill="#263e40" font-size="13" letter-spacing="4">DAILY   /   01</text><text x="38" y="106" fill="#263e40" font-size="32" font-weight="bold">轻盈随行</text></g>`}
      <g><rect x="236" y="71" width="168" height="228" rx="30" fill="url(#cup)"/>
      <ellipse cx="320" cy="285" rx="79" ry="14" opacity=".09"/>
      <rect x="242" y="43" width="156" height="45" rx="12" fill="url(#metal)"/>
      <ellipse cx="320" cy="46" rx="77" ry="14" fill="#454c54"/><ellipse cx="320" cy="44" rx="63" ry="10" fill="#202735"/>
      <rect x="244" y="76" width="152" height="5" fill="#303741"/>
      <path d="M257 106v156" stroke="white" opacity=".22" stroke-width="4" stroke-linecap="round"/>
      <text x="320" y="159" font-size="16" font-weight="bold" fill="#fff" text-anchor="middle" letter-spacing="3">SORA</text>
      <path d="M298 172q11 -7 22 0t22 0" stroke="#fff" fill="none"/></g>
      ${caption?'<rect x="161" y="299" width="318" height="42" rx="6" fill="#182136" opacity=".8"/><text x="320" y="327" text-anchor="middle" fill="white" font-size="18">大家好，今天和你分享一款实用好物。</text>':""}
      ${box?'<rect x="215" y="20" width="210" height="300" rx="3" stroke="#00ffdc" stroke-width="3" fill="none"/>':""}
    </svg>`;
    if(blur)frame.firstChild.style.filter="blur(2px)";
    target.replaceChildren(frame);
    const w=Math.max(1,Math.min(target.clientWidth,target.clientHeight*16/9));
    frame.style.width=w+"px";frame.style.height=w*9/16+"px";
  }
  function render(lesson,index){
    scene.replaceChildren();
    const {id,variant,steps}=lesson;
    const [selector,,,opt={}]=steps[index],result=opt.result,stage=opt.stage||0;
    const page=opt.home?"home":opt.choose?"tts":lesson.page;
    const voice=page==="dubbing"||page==="tts"&&variant!=="srt"&&!opt.choose;
    const imported=steps.slice(0,index).some(([key])=>["#addFilesBtn","#enhanceAdd","#productPick","#dubPick","#ttsImport"].includes(key));
    copy("studioNav");
    find('[data-page="'+page+'"]').setAttribute("aria-current","page");
    if(page==="tts"){
      copy("voiceModes");find('[data-voice-mode="'+(opt.choose?"srt":variant)+'"]').setAttribute("aria-pressed","true");
    }
    const view=copy(page==="home"?"toolHome":voice?"dubbingView":page+"View");
    if(page==="home"){
      for(const tile of view.querySelectorAll("[data-open-tool]")){
        const icon=document.querySelector('[data-open-tool="'+tile.dataset.openTool+'"] .tool-card-icon');
        if(icon)tile.querySelector(".tool-card-icon").replaceWith(icon.cloneNode(true));
      }
      el("welcomeGuide").hidden=true;text("studioRecent","暂无视频任务");text("studioKeys","示例环境 · 无需配置");
      if(opt.settings||opt.queue){
        const panel=copy(opt.queue?"queueDialog":"settingsDialog");
        panel.open=true;panel.classList.add("mockModal");
        if(opt.settings){
          textLabel("ttsKey","识别、翻译与配音 · API Key");
          textLabel("doubaoKey","备用配音服务 · API Key");
        }
        if(opt.queue){
          for(const k of ["Upload","Cloud","Download"])select("limit"+k,k==="Cloud"?"3":"2");
          text("queueCounts","排队 1 · 云端跟踪 1");
          el("queueRows").innerHTML='<div><div>随行杯 · 排队中</div><button class="button subtle" id="mockCancel">取消排队</button></div><div><div>保温杯 · 处理中</div><button class="button subtle">停止等待</button><button class="button subtle" id="mockStop">申请取消</button></div>';
          if(selector==="#mockStop"){el("mockCancel").parentElement.remove();text("queueCounts","排队 0 · 云端跟踪 1");}
        }
      }
    }
    if(page==="subtitle"||page==="enhance"){
      const sub=page==="subtitle";
      const presets=document.getElementById(sub?"subtitlePreset":"enhancePreset").closest(".preset-control").cloneNode(true);
      (sub?find('label[for="processingMode"]'):el("enhanceFields")).before(presets);
      if(!sub)text("enhanceDraftHint","示例参数 · 通用清晰");
      for(const button of presets.querySelectorAll("[data-preset]")){
        if(button.lastElementChild.dataset.fullLabel)button.lastElementChild.textContent=button.lastElementChild.dataset.fullLabel;
        button.disabled=false;button.setAttribute("aria-pressed",String(button.dataset.preset===(sub?id==="region"?"text":"subtitle":"general")));
      }
      if(id==="region"&&selector!=='[data-preset="text"]'){
        select("processingMode","画面文字模式");text("processingModeHelp","框选要去掉的文字区域。");
        el("autoModeBtn").classList.remove("active");el("regionModeBtn").classList.add("active");
      }
      if(imported){
        text(sub?"taskList":"enhanceList",product);text(sub?"previewTitle":"enhanceTitle",product);
        text(sub?"outputFolder":"enhanceFolderLabel","视频 / 成片");
        if(sub){
          text("taskCount","1");text("statusTitle",result?"已完成":"待开始");text("statusDetail",result?"成片已保存":"请核对字幕区域");
          text("startBtn",result?"打开成片文件夹":"开始擦除");
          const compare=el("compareBtn");compare.hidden=!result;
          film(el("previewStage"),{caption:!result});
          el("previewStage").append(compare);
        }else{
          text("enhanceCompare","原片 / 成片对比");el("enhanceReveal").hidden=!result;
          text("enhanceStart",result?"已完成":"增强当前视频");
          film(el("enhanceVideo").parentElement,{blur:!result});
        }
      }
    }
    if(page==="product"){
      el("productOptions").disabled=false;
      const cut=id==="cut"&&["#productPreview","#productExport"].includes(selector);
      el("productMode").value=cut?"cutout":"recolor";el("productColors").hidden=cut;
      text("productExport",cut?"导出透明视频":"导出换色视频");
      el("productFrom").value="#2072bd";el("productTo").value=["#productPreview","#productCompare","#productExport"].includes(selector)?"#db322c":"#2460bc";
      el("productCompare").hidden=!result;
      if(imported){
        text("productList",product);text("productFile",product);text("productCount","1");el("productTasksEmpty").hidden=true;
        film(el("productPlayer"),{clear:result&&cut,red:result&&!cut,box:!result&&!opt.drag});
      }
    }
    if(page==="tts"&&!voice){
      select("ttsModel","默认配音");select("ttsVoice","Kore · 沉稳有力 · 女声");select("ttsLanguage","中文");
      if(imported){
        text("ttsCues","00:00 – 00:05　"+line);
        if(selector!=="#ttsSelectAll"){el("ttsSelectAll").checked=true;el("ttsText").value=line;}
        if(result)text("ttsStatus","配音生成完成，可播放或导出 WAV。");
      }
    }
    if(voice){
      const direct=page==="tts", custom=id==="custom";
      el("dubSteps").parentElement.prepend(el("dubSteps"));
      el("dubSteps").classList.toggle("direct",direct);
      [...el("dubSteps").children].forEach((tab,i)=>{
        tab.hidden=direct&&(i===1||i===2);
        tab.setAttribute("aria-selected",String(i===stage));
        tab.querySelector(".dub-step-icon").textContent=i<stage?"✓":direct&&i>=3?i-1:i+1;
      });
      if(custom)find("#dubSteps strong").textContent="编写文案";
      [...view.querySelectorAll(".stage-body")].forEach((part,i)=>part.hidden=i!==stage);
      el("dubRecognition").hidden=custom;el("dubScript").hidden=!custom;el("directLanguage").hidden=!direct;
      el("scriptEnd").value=5;el("scriptStart").value=0;
      if(custom&&selector!=="#scriptText")el("scriptText").value=line;
      select("dubModel","默认配音");select("directLocale","普通话");select("dubLocale","泰语");select("dubVoice","Kore · 沉稳有力 · 女声");
      el("dubGenerate").hidden=stage!==3;el("stageGo").hidden=stage===4;
      if(imported){
        text("dubSource",product);text("dubTasks",product);text("dubTaskCount","1");
        film(find(".dub-preview-stage"),{caption:!custom});
        if(opt.cue||stage>0){
          el("dubCues").innerHTML='<article class="dub-cue expanded"><b>第 1 句　 0.000 – 5.000 秒</b><p>'+line+'</p>'+(!direct&&stage>=2?'<p>วันนี้เรามีสินค้าดี ๆ มาแนะนำให้คุณ</p>':'')+'</article>';
          text("dubStatus",stage===4||opt.audio?"配音已生成 · 可试听":stage===2?"翻译完成，请核对译文":"已准备好文案");
        }
      }
    }
    for(const button of view.querySelectorAll(":disabled"))button.disabled=false;
    const target=find(selector);
    if(!target)throw Error("找不到教学位置："+selector);
    target.hidden=false;
    target.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
    return target;
  }
  return {loaded,render,clear:()=>scene.replaceChildren()};
};
