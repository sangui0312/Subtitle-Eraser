"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const api = window.eraser.tts;
  const languages = {"zh-TW":"繁中 · 台湾国语","zh-HK":"繁中 · 香港粤语","th-TH":"泰语","id-ID":"印尼语","vi-VN":"越南语","es-ES":"西班牙语 · 西班牙","es-MX":"西班牙语 · 墨西哥","pt-BR":"葡萄牙语 · 巴西","pt-PT":"葡萄牙语 · 葡萄牙","en-US":"英语 · 美国","en-GB":"英语 · 英国","ms-MY":"马来语"};
  let cues=[], voices=[], selected=[], id=null, url=null, busy=false, duration=0;
  const model=()=>$("ttsModel").value;
  const provider=()=>model()==="doubao-seed-tts-3.0"?"doubao":"google";
  let sampleUrl=null;
  let voiceCards=null, ratePresets=null, parameterSummary=null;
  function feedback(){
    if(parameterSummary){
      const voice=voices.find(v=>v.name===$("ttsVoice").value);
      parameterSummary.textContent=[languages[$("ttsLanguage").value],voice?.label,$("ttsRateLabel").textContent,$("ttsStyle").value.trim()?"已设朗读风格":"自然朗读"].filter(Boolean).join(" · ");
    }
    if(voiceCards)for(const button of voiceCards.querySelectorAll("button[data-voice]"))button.setAttribute("aria-pressed",String(button.dataset.voice===$("ttsVoice").value));
    if(ratePresets)for(const button of ratePresets.querySelectorAll("button"))button.setAttribute("aria-pressed",String(Number(button.dataset.rate)===Number($("ttsRate").value)));
  }
  // Keep the native controls as the source of truth and a keyboard-accessible fallback.
  if(document.createElement){
    voiceCards=document.createElement("div");voiceCards.className="tts-voice-cards";voiceCards.setAttribute("role","group");voiceCards.setAttribute("aria-label","选择音色或试听");
    document.querySelector(".voice-bank-title").after(voiceCards);
    ratePresets=document.createElement("div");ratePresets.className="tts-rate-presets";ratePresets.setAttribute("role","group");ratePresets.setAttribute("aria-label","语速档位");
    $("ttsRate").parentElement.after(ratePresets);
    parameterSummary=document.createElement("p");parameterSummary.className="tts-parameter-summary";parameterSummary.setAttribute("aria-live","polite");
    $("ttsTiming").after(parameterSummary);
    $("ttsText").setAttribute("aria-label","配音文案，最多 3000 字符");
  }
  function renderRatePresets(){
    if(!ratePresets)return;
    const values=provider()==="doubao"?[-50,-25,0,25,50,100]:[-30,-15,0,15,30];
    ratePresets.replaceChildren(...values.map(value=>{
      const button=document.createElement("button");button.type="button";button.className="button subtle";button.dataset.rate=value;
      button.textContent=value===0?"正常":(value>0?"+":"")+value+"%";
      button.onclick=()=>{if(busy)return;$("ttsRate").value=value;$("ttsRate").oninput();};return button;
    }));feedback();
  }
  function clearSample() {
    const player=$("ttsSampleAudio");
    player.pause(); player.removeAttribute("src"); player.load(); player.hidden=true;
    if(sampleUrl) URL.revokeObjectURL(sampleUrl);
    sampleUrl=null;$("ttsSampleStatus").textContent="";
  }
  function updateRate(){
    const value=Number($("ttsRate").value);
    const label=value<=-25?"很慢":value<0?"较慢":value===0?"正常":value<25?"较快":"很快";
    $("ttsRateLabel").textContent=(value>0?"+":"")+value+"% · "+label;
    feedback();
  }
  const status = (message,kind=busy?"working":id?"completed":"idle") => { $("ttsStatus").textContent=message;$("ttsView").dataset.status=kind; };
  const option = (value,label) => new Option(label,value);
  $("ttsLanguage").replaceChildren(...Object.entries(languages).map(([k,v])=>option(k,v)));
  function timing() {
    const span=selected.length?cues[selected.at(-1)].end-cues[selected[0]].start:0;
    const parts=[cues.length?"已选 "+selected.length+" / "+cues.length+" 条字幕":"自由文案",span?"字幕 "+span.toFixed(2)+" 秒":"",$("ttsText").value.length+" / 3000 字符"].filter(Boolean);
    if(duration)parts.push("朗读 "+duration.toFixed(2)+" 秒",...(span&&duration>span?["超出 "+(duration-span).toFixed(2)+" 秒"]:[]));
    $("ttsTiming").textContent=parts.join(" · ");
  }
  function invalidate() {
    id=null;duration=0;$("ttsExport").disabled=true;
    $("ttsGenerate").textContent="生成配音";
    $("ttsAudio").pause();$("ttsAudio").removeAttribute("src");$("ttsAudio").load();
    $("ttsAudio").hidden=true;
    if(url)URL.revokeObjectURL(url);url=null;timing();
  }
  function renderVoices(){
    $("ttsVoice").replaceChildren(...voices.map(v=>option(v.name,v.label+(v.gender?" · "+(v.gender==="Female"?"女声":"男声"):""))));
    clearSample();
    if(voiceCards)voiceCards.replaceChildren(...voices.map(v=>{
      const card=document.createElement("div");card.className="tts-voice-card";
      const choice=document.createElement("button");choice.type="button";choice.className="tts-voice-choice";choice.dataset.voice=v.name;
      const title=document.createElement("strong"),detail=document.createElement("span");title.textContent=v.label.split(" · ")[0];
      detail.textContent=[v.gender==="Female"?"女声":v.gender==="Male"?"男声":"音色",...v.label.split(" · ").slice(1)].join(" · ");choice.append(title,detail);
      choice.onclick=()=>{if(busy||$("ttsVoice").value===v.name)return;$("ttsVoice").value=v.name;settingsChanged();};
      const sample=document.createElement("button");sample.type="button";sample.className="button subtle tts-card-sample";sample.textContent="试听";sample.setAttribute("aria-label","试听 "+v.label);
      sample.title="试听 "+v.label+"，保留当前配音";
      sample.onclick=()=>audition(v.name);
      card.append(choice,sample);return card;
    }));
    feedback();
  }
  async function run(action){
    if(busy)return;
    busy=true;
    $("ttsView").dataset.status="working";
    const controls=[...$("ttsView").querySelectorAll("button,input,select,textarea")].filter(el=>!el.classList.contains("toolbox-back"));
    const prior=controls.map(el=>el.disabled);
    controls.forEach(el=>el.disabled=true);
    try{await action();}catch(e){status(e.message,"error");}
    finally{busy=false;controls.forEach((el,i)=>el.disabled=prior[i]);$("ttsExport").disabled=!id;$("ttsSelectAll").disabled=!cues.length;$("ttsAudition").disabled=false;if($("ttsView").dataset.status==="working")$("ttsView").dataset.status=id?"completed":"idle";}
  }
  $("ttsConnect").onclick=async()=>{
    const button=$("ttsConnect"), message=$("ttsConnectionStatus");
    button.disabled=true;message.textContent="正在测试连接…";message.dataset.kind="working";
    try{
      await api.testSave({provider:"google",key:$("ttsKey").value});
      $("ttsKey").value="";$("ttsKey").placeholder="已保存密钥";
      invalidate();status("密钥已验证并保存，请重新生成配音。","idle");
      message.textContent="连接成功，密钥已保存";message.dataset.kind="success";
    }catch(error){message.textContent=error.message;message.dataset.kind="error";}
    finally{button.disabled=false;}
  };
  $("doubaoConnect").onclick=async()=>{
    const button=$("doubaoConnect"),message=$("doubaoConnectionStatus");
    button.disabled=true;message.textContent="正在测试语音合成…";message.dataset.kind="working";
    try{
      await api.testSave({provider:"doubao",key:$("doubaoKey").value});
      $("doubaoKey").value="";$("doubaoKey").placeholder="已保存密钥";
      invalidate();status("密钥已验证并保存，请重新生成配音。","idle");
      message.textContent="连接成功，密钥已保存";message.dataset.kind="success";
    }catch(error){message.textContent=error.message;message.dataset.kind="error";}
    finally{button.disabled=false;}
  };
  function updateSelection(indices) {
    selected=indices;
    $("ttsText").value=selected.map(n=>cues[n].text).join(" ");
    $("ttsSelectAll").textContent=selected.length===cues.length&&cues.length?"取消全选":"全选字幕";
    invalidate();
    status("已选择 "+selected.length+" 条字幕"+($("ttsText").value.length>3000?"，超过 3000 字符，请分段生成。":""));
  }
  $("ttsSelectAll").onclick=()=>{
    const all=selected.length!==cues.length;
    const indices=all?cues.map((_,i)=>i):[];
    for(const check of $("ttsCues").querySelectorAll("input"))check.checked=all;
    updateSelection(indices);
  };
  async function importSubtitle(request) {
    const imported=await request();if(!imported)return;
    cues=imported;selected=[];$("ttsText").value="";invalidate();
    const fragment=document.createDocumentFragment();
    cues.forEach((cue,i)=>{
      const label=document.createElement("label"), check=document.createElement("input");
      check.type="checkbox";check.dataset.index=i;
      check.onchange=()=>{
        const all=[...$("ttsCues").querySelectorAll("input:checked")].map(el=>Number(el.dataset.index));
        if(all.some((n,j)=>j&&n!==all[j-1]+1)){check.checked=selected.includes(i);status("请选择连续字幕。");return;}
        updateSelection(all);
      };
      label.append(check,document.createTextNode(" "+cue.start.toFixed(2)+"–"+cue.end.toFixed(2)+" 秒 · "+cue.text));fragment.append(label);
    });
    $("ttsCues").replaceChildren(fragment);
    $("ttsSelectAll").textContent="全选字幕";
    status("已导入 "+cues.length+" 条字幕");
  }
  $("ttsImport").onclick=()=>run(()=>importSubtitle(()=>api.import()));
  const dropZone=$("ttsDropZone");
  dropZone.addEventListener("dragover",event=>{
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect="copy";
    dropZone.classList.add("tts-dragover");
  });
  dropZone.addEventListener("dragleave",event=>{
    if(!dropZone.contains(event.relatedTarget))dropZone.classList.remove("tts-dragover");
  });
  dropZone.addEventListener("drop",event=>{
    event.preventDefault();
    event.stopPropagation();
    dropZone.classList.remove("tts-dragover");
    const files=Array.from(event.dataTransfer.files);
    if(files.length&&files.every(file=>/\.mp4$/i.test(file.name))){
      if(busy)return status("正在处理字幕，请稍后再导入视频。");
      return window.toolbox.open("tts",null,"original",files);
    }
    if(files.length!==1||!files[0].name.toLowerCase().endsWith(".srt")){
      status("请拖入一个 SRT 或 MP4 视频，请勿混合导入。");
      return;
    }
    run(()=>importSubtitle(()=>api.drop(files[0])));
  });
  function settingsChanged(){
    invalidate();clearSample();feedback();status("配音设置已修改，请重新生成配音。","idle");
  }
  $("ttsLanguage").onchange=()=>{renderVoices();settingsChanged();};
  $("ttsVoice").onchange=settingsChanged;
  $("ttsText").oninput=()=>{invalidate();status("文案已修改，请重新生成配音。","idle");};
  $("ttsRate").oninput=()=>{updateRate();settingsChanged();};
  $("ttsStyle").oninput=settingsChanged;
  $("ttsAudition").onclick=()=>audition($("ttsVoice").value);
  const audition=voice=>run(async()=>{
    clearSample();
    const sampleStatus=$("ttsSampleStatus");
    if(!$("ttsVoice").value){sampleStatus.textContent="请选择音色。";return;}
    sampleStatus.textContent="正在读取内置试听…";
    try {
      const result=await api.sample($("ttsLanguage").value,voice,provider());
      sampleUrl=URL.createObjectURL(new Blob([result.bytes],{type:"audio/wav"}));
      const player=$("ttsSampleAudio");
      player.src=sampleUrl;player.hidden=false;
      $("ttsAudio").pause();
      sampleStatus.textContent=(provider()==="doubao"?"官方音色样例 · ":"内置试听 · ")+(languages[result.locale]||"普通话")+(provider()==="doubao"?" · 豆包 3.0":" · 3.8 Flash · 0% 语速");
      sampleStatus.textContent=(voices.find(item=>item.name===voice)?.label||voice)+" · "+sampleStatus.textContent;
      await player.play().catch(()=>{sampleStatus.textContent+=" · 点击播放";});
    }catch(e){sampleStatus.textContent=e.message;}
  });
  async function refreshSettings() {
    $("ttsSampleHint").textContent="内置样本使用 3.8 Flash、正常语速，试听不消耗额度。";
    $("ttsKey").value="";
    voices=await api.googleVoices();renderVoices();
    const config=await api.config();
    $("ttsKey").placeholder=config.googleHasKey?"已保存密钥":"输入 API Key";
    $("ttsConnectionStatus").textContent=config.googleHasKey?"密钥已保存":"尚未配置密钥";
    $("doubaoKey").placeholder=config.doubaoHasKey?"已保存密钥":"输入 API Key";
    $("doubaoConnectionStatus").textContent=config.doubaoHasKey?"密钥已保存":"尚未配置密钥";
    status(config.googleHasKey?"可开始配音":"正式生成请前往设置填写 API Key");
  }
  $("ttsModel").onchange=()=>run(async()=>{
    invalidate();
    const isDoubao=provider()==="doubao";
    voices=isDoubao?await api.doubaoVoices():await api.googleVoices();renderVoices();invalidate();
    const rate=$("ttsRate");rate.min=isDoubao?-50:-30;rate.max=isDoubao?100:30;rate.value=0;updateRate();
    renderRatePresets();
    const labels=document.querySelectorAll(".tts-rate-scale span");
    labels[0].textContent=isDoubao?"慢 -50%":"慢 -30%";labels[2].textContent=isDoubao?"快 +100%":"快 +30%";
    $("ttsSampleHint").textContent=isDoubao?"内置样例来自官方音色列表（普通话或英语），无需联网。":"内置样本使用 3.8 Flash、正常语速，试听不消耗额度。";
    status("已切换模型，请重新生成配音。");
  });
  $("ttsAudio").onloadedmetadata=()=>{duration=$("ttsAudio").duration;timing();};
  $("ttsGenerate").onclick=()=>run(async()=>{
    const force=!!id;
    status(force?"正在重新生成配音…":"正在生成配音…");
    const result=await api.generate({provider:provider(),model:model(),locale:$("ttsLanguage").value,style:$("ttsStyle").value,text:$("ttsText").value,voice:$("ttsVoice").value,rate:$("ttsRate").value,force});
    invalidate();
    id=result.id;url=URL.createObjectURL(new Blob([result.bytes],{type:"audio/wav"}));
    $("ttsGenerate").textContent="重新生成配音";
    $("ttsAudio").src=url;$("ttsAudio").hidden=false;status((result.cached?"已复用本次会话的音频":"生成完成")+" · "+result.characters+" 文本字符");
  });
  $("ttsExport").onclick=()=>run(async()=>{if(await api.export(id))status("WAV 已导出");});
  run(refreshSettings);
  updateRate();
  renderRatePresets();
  $("ttsAudio").hidden=true;
  timing();
})();
