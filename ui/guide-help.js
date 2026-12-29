"use strict";
(()=>{
  const $=id=>document.getElementById(id);
  const library=$("helpLibrary"),hub=$("guideHub"),overlay=$("helpOverlay"),bar=$("pickBar");
  const topics=window.guideTopics,tracks=window.guideVoice||{};
  const search=$("helpSearch"),group=$("helpGroup"),list=$("helpList");
  const voice=new Audio(),progress=$("helpProgress"),read=$("helpRead");
  voice.preservesPitch=true;
  const labels={
    home:"返回首页|最近任务",fold:"收起左栏|展开左栏",theme:"切换主题",guide:"新手引导|直接使用|下次不再提示|指给我看|观看教程|专业模式",
    settings:"设置|管理密钥",videoKey:"视频擦除与增强|验证并保存|清除已保存密钥",voiceKey:"识别、翻译与配音|备用配音服务|验证并保存",
    clean:"清理临时文件",update:"检查更新|重新检查|发布页面|下载更新|安装更新",close:"取消|关闭 ×",
    erase:"字幕擦除|选择视频|添加视频",link:"添加视频链接|视频地址|添加视频",tasks:"全选待开始|勾选视频|批量开始",remove:"切换视频|移除任务 ×",
    range:"底部字幕|画面文字|小文件|处理模式",region:"默认范围|手动框选|新增区域|区域 1",clear:"删除区域 ×|清空区域|复制选区到勾选视频",
    time:"整段视频|仅处理指定片段|跳过指定片段|添加时间段|设为播放位置|删除|保存时间段",algorithm:"更多设置|擦除算法|V5|V5.6|V4",
    filter:"字幕识别高级设置|最小文字高度|最大文字高度|最大水平居中偏移|恢复默认",encode:"画质优先|文件大小优先|选择文件夹",
    start:"开始擦除|打开成片文件夹|增强成片",play:"播放 / 暂停|进度条|全屏",compare:"原视频|擦除结果|增强结果|滑动对比|对比分界线",
    enhance:"画质增强|添加视频",presets:"通用清晰|快速增强|老片修复|专业输出|增强版本",look:"增强场景|增强风格|色彩风格",
    portrait:"人像磨皮|人脸清晰度|眩光抑制",resolution:"目标分辨率|短边像素",bitrate:"码率档位|精确码率 kbps|目标帧率 fps",
    pro:"色深|编码|像素格式|动态范围",cloud:"云端保存地址|任务队列 ID|回调地址|回调参数",groups:"画面|输出|专业输出|任务高级设置",
    enhanceSave:"保存参数|参数应用到勾选视频|开始增强",result:"复制云端结果地址|打开成片文件夹",
    voice:"字幕配音|视频配音|自定义配音",srt:"导入 SRT|全选字幕|试听文案",locale:"配音模型|配音语言",speaker:"音色库|选择音色|试听音色",
    pace:"语速|慢 −15%|正常 0%|快 +15%|朗读风格",wav:"生成配音|导出 WAV",script:"文案|开始 / 结束（秒）|从当前画面开始|添加到时间轴",
    translate:"视频翻译配音|添加视频|切换视频",stages:"导入识别|译文生成|译文审查|配音生成|成片导出|下一步",source:"原视频语言|识别原声|导入原文 SRT",
    ocr:"框选区域|恢复底部|识别精度|识别画面字幕",target:"目标语言|翻译字幕|新建或切换语言版本",terms:"本地术语库|保存术语",
    review:"检查译文疑点|修正全部问题译文",filterCue:"全部|待重译|待生成|时长超出|待审查|有疑点|时间重叠|原文待核对|失败|上一句|下一句|下一处问题",
    edit:"起止时间|原文|译文|保存修改|确认原文|删除本句|移除本句",single:"翻译本句|重新翻译|审查本句|修正译文|回译成中文|查看修正前译文及审查意见",
    synth:"生成全片配音|重新生成配音|试听配音|重试本句",fit:"适配当前句|适配全部超时字幕|采用建议并重新配音",
    mix:"原视频|配音视频|原声音量",music:"MP4 字幕和伴奏|烧录配音字幕|选择本地伴奏|移除伴奏|伴奏音量",export:"导出 SRT|导出 WAV|导出 MP4",
    product:"商品视频处理|添加视频|商品换色|主体抠像",box:"首帧框选|手动微调选区|左 / 上 / 右 / 下 %|清除选区",
    sample:"从首帧取色|商品原色|目标色|色差容差",productPreview:"原视频|效果预览|左右对比|分界线",
    productApply:"全选|应用参数到勾选任务|批量开始",productExport:"输出目录|导出换色视频|导出透明视频|打开成片|打开文件夹",
    productRetry:"停止当前处理|重试失败任务",queue:"任务队列与并发设置|同时上传|云端名额|同时下载|保存并发",
    unqueue:"取消排队|取消全部排队|停止上传|停止下载",pause:"停止等待|申请取消|恢复查询|重新下载|恢复原请求",
    logs:"运行日志|工具|级别|时间|关键词|重置筛选",logExport:"自动刷新|上一页|下一页|导出 TXT|清空全部"
  };
  const questions={
    voice:"没有字幕文件怎么配音 没有srt怎么给原视频配音 视频没声音",ocr:"没有字幕 没有srt 只有画面字幕 静音硬字幕提取 无人声",
    script:"无声视频配音 自己写文案",fit:"为什么配音超时 时长超出 声音太长",sample:"商品换色为什么背景也变色了 怎么把蓝色改红色",
    range:"怎么只擦除指定位置 去字幕 框选无效",encode:"视频处理完成后保存在哪里 找不到成片",settings:"为什么按钮是灰色的 不能点击 未配置 API key",
    source:"识别语言不对",single:"单句审查 重新生成译文",result:"下载地址 成片在哪",productRetry:"本地处理失败 Python OpenCV NumPy",
    pause:"怎么取消任务",music:"背景音乐 BGM 嵌入字幕",box:"商品抠图 去背景",filterCue:"原文待核对 待重译"
  };
  const clean=s=>s.toLowerCase().replace(/[\s，。、？?!！「」·（）]/g,"");
  const records=topics.map(t=>({...t,labels:labels[t.id].split("|"),
    index:clean([t.title,labels[t.id],questions[t.id]||"",t.body,t.example,t.when,t.group].join("|"))}));
  for(const text of new Set(records.map(t=>t.group)))group.add(new Option(text,text));
  const selectors=records.flatMap(t=>t.selectors.map(s=>[s,t]));
  const matchSelector=selectors.map(([s])=>s).join(",");
  function locate(node){
    if(node?.closest("label")?.control)node=node.closest("label").control;
    const el=node?.closest(matchSelector);
    if(!el)return null;
    const matches=selectors.filter(([s])=>el.matches(s));
    const [,topic]=matches.find(([s])=>s.includes("data-guide-action")||s.includes("data-dub-"))||matches[0];
    return {el,topic};
  }
  let selected,filtered=[],frame=0,active=-1,inspecting=false,returnToPicker=false;
  function stop(){
    cancelAnimationFrame(frame);voice.pause();voice.onended=null;voice.onerror=null;
    read.textContent="播放女声讲解";
  }
  function point(index,force=false){
    if(!force&&active===index)return;
    active=index;
    const diagram=$("helpDiagram"),items=diagram.querySelectorAll("span");
    const label=items[index],pointer=$("helpPointer");
    if(!label||!pointer)return;
    items.forEach((node,i)=>node.classList.toggle("indicated",i===index));
    pointer.hidden=!$("guideMotion").checked;
    pointer.style.transform="translate("+(label.offsetLeft+label.offsetWidth*.68)+"px,"+(label.offsetTop+label.offsetHeight*.73)+"px)";
  }
  function track(){
    if(voice.paused||!library.open)return;
    if(Number.isFinite(voice.duration)&&voice.duration>0){
      const p=Math.min(voice.currentTime/voice.duration,1);
      progress.value=p;
      point(Math.min(selected.labels.length-1,Math.floor(p*selected.labels.length)));
    }
    frame=requestAnimationFrame(track);
  }
  function play(){
    if(!selected)return;
    const key=tracks["help-"+selected.id];
    if(!key){read.textContent="本条暂无录音";return;}
    if(!voice.paused){voice.pause();cancelAnimationFrame(frame);read.textContent="继续讲解";return;}
    if(voice.dataset.clip!==key||voice.ended){
      voice.dataset.clip=key;voice.src="../app/guide-voice/"+key+".ogg";
    }
    voice.playbackRate=Number($("helpSpeed").value);
    voice.onended=()=>{
      progress.value=1;read.textContent="重新讲解";
      const next=filtered[filtered.indexOf(selected)+1];
      if(next&&$("helpAuto").checked)select(next,true);
    };
    voice.onerror=()=>{read.textContent="讲解加载失败";delete voice.dataset.clip;};
    read.textContent="暂停讲解";
    voice.play().then(()=>{cancelAnimationFrame(frame);track();}).catch(e=>{if(e.name!=="AbortError")voice.onerror?.();});
  }
  function select(t,autoplay=false){
    stop();selected=t;progress.value=0;delete voice.dataset.clip;
    const pos=filtered.indexOf(t);
    $("helpPrev").disabled=pos<=0;$("helpNext").disabled=pos<0||pos===filtered.length-1;
    read.disabled=!t||!tracks["help-"+t.id];$("helpArticle").hidden=!t;
    if(t&&!tracks["help-"+t.id])read.textContent="本条录音待补 · 可阅读文字";
    if(!t)return;
    for(const b of list.children)b.setAttribute("aria-current",String(b.dataset.topic===t.id));
    list.children[pos]?.scrollIntoView({block:"nearest"});
    $("helpSection").textContent=t.group+"　/　"+(pos+1)+" 项，共 "+filtered.length+" 项";
    $("helpName").textContent=t.title;
    $("helpDescription").textContent=t.body;
    $("helpExample").textContent=t.example;
    $("helpCondition").textContent=t.when;
    $("helpArticle").scrollTop=0;
    const example=window.guideScenes.lessons.find(l=>l.id===t.lesson);
    $("helpWatch").textContent="看相关演示 · "+example.name+" →";
    $("helpWatch").onclick=()=>{
      dismiss(false);
      const step=example.steps.findIndex(([key,,,opt])=>t.selectors.includes(key)||t.selectors.includes(opt?.live));
      window.playGuideTopic(t.lesson,Math.max(0,step));
    };
    const pointer=$("guideCursor").cloneNode(true);
    pointer.id="helpPointer";pointer.removeAttribute("style");
    $("helpDiagram").replaceChildren(...t.labels.map(text=>{
      const label=document.createElement("span");label.textContent=text;return label;
    }),pointer);
    active=-1;point(0);
    if(autoplay)play();
  }
  function refresh(initial,autoplay=false){
    const term=clean(search.value);
    const words=term.split(/为什么|怎么|如何|没有办法|不能|可以|怎么办|需要|我要|的|了/).filter(s=>s.length>=2);
    const score=t=>!term?1:t.index.includes(term)?(clean(labels[t.id]).includes(term)?6:4):
      words.length&&words.every(w=>t.index.includes(w))?2:0;
    filtered=records.filter(t=>(!group.value||group.value===t.group)&&score(t)).sort((a,b)=>score(b)-score(a));
    $("helpCount").textContent=filtered.length?"找到 "+filtered.length+" 项功能说明":"没有匹配项，试试「配音」或清空搜索";
    list.replaceChildren(...filtered.map(t=>{
      const b=document.createElement("button");b.textContent=t.title;b.dataset.topic=t.id;
      b.onclick=()=>select(t,$("guideSpeech").checked);return b;
    }));
    list.scrollTop=0;
    select(filtered.find(t=>t.id===initial)||filtered[0],autoplay);
  }
  function show(t,fromPick=false){
    if(hub.open)hub.close();
    returnToPicker=fromPick;
    $("helpPick").textContent=fromPick?"继续点选":"点哪里学哪里";
    $("helpClose").textContent=fromPick?"结束教学":"关闭";
    search.value="";group.value=t?.group||"";
    library.showModal();refresh(t?.id,fromPick&&$("guideSpeech").checked);
    if(!fromPick)search.focus();
  }
  function dismiss(resume){
    stop();library.close();
    if(resume)inspect();
  }
  search.oninput=()=>refresh();group.onchange=()=>refresh();
  $("helpPrev").onclick=()=>select(filtered[filtered.indexOf(selected)-1],$("guideSpeech").checked);
  $("helpNext").onclick=()=>select(filtered[filtered.indexOf(selected)+1],$("guideSpeech").checked);
  $("helpSpeed").onchange=()=>{voice.playbackRate=Number($("helpSpeed").value);};
  $("helpAuto").onchange=()=>{if($("helpAuto").checked&&voice.paused)play();};
  $("helpClose").onclick=()=>dismiss(false);
  $("helpPick").onclick=()=>dismiss(true);
  $("helpOpen").onclick=$("guideBrowse").onclick=()=>show();
  library.oncancel=e=>{e.preventDefault();dismiss(returnToPicker);};
  library.onkeydown=e=>e.stopPropagation();
  read.onclick=play;
  window.addEventListener("resize",()=>{if(library.open&&selected)point(active,true);});

  // A top-layer shield receives real input. Hit-testing reads only the control's
  // identity; no click, keystroke, form value or file is forwarded to the tool.
  const ring=$("helpRing");
  function under(e){
    overlay.style.pointerEvents="none";
    const hit=document.elementFromPoint(e.clientX,e.clientY);
    overlay.style.removeProperty("pointer-events");
    return hit;
  }
  function leave(){
    if(!inspecting)return;
    inspecting=false;overlay.hidePopover();document.body.append(overlay);
  }
  function inspect(){
    if(hub.open)hub.close();
    if(inspecting)return;
    const modal=document.querySelector("dialog[open]");
    (modal||document.body).append(overlay);
    ring.hidden=true;bar.classList.remove("atTop");
    inspecting=true;overlay.showPopover();$("pickExit").focus({preventScroll:true});
  }
  function indicate(e){
    if(bar.contains(e.target))return;
    const hit=locate(under(e));
    ring.hidden=!hit;
    if(!hit)return;
    const r=hit.el.getBoundingClientRect();
    Object.assign(ring.style,{left:r.x-4+"px",top:r.y-4+"px",width:r.width+8+"px",height:r.height+8+"px"});
    if(r.bottom>innerHeight-86)bar.classList.add("atTop");
    else if(r.top<86)bar.classList.remove("atTop");
    return hit.topic;
  }
  overlay.onpointermove=indicate;
  overlay.onclick=e=>{
    e.stopPropagation();e.preventDefault();
    if(bar.contains(e.target))return;
    const t=indicate(e);
    if(t){leave();show(t,true);}
    else bar.querySelector("b").textContent="请选择按钮或参数";
  };
  overlay.addEventListener("wheel",e=>{
    e.preventDefault();e.stopPropagation();
    let el=under(e);
    while(el&&el!==document.body){
      if(el.scrollHeight>el.clientHeight&&/auto|scroll/.test(getComputedStyle(el).overflowY)){
        el.scrollTop+=e.deltaY;break;
      }
      el=el.parentElement;
    }
    ring.hidden=true;
  },{passive:false});
  window.addEventListener("keydown",e=>{
    if(inspecting){
      e.preventDefault();e.stopImmediatePropagation();
      if(e.key==="Escape"||e.key==="F1"||e.key==="Enter")leave();
    }else if(e.key==="F1"&&!$("guidePlayer").open&&!library.open){
      e.preventDefault();e.stopImmediatePropagation();inspect();
    }
  },true);
  for(const action of ["drop","dragover","contextmenu"])window.addEventListener(action,e=>{
    if(inspecting||library.open){e.preventDefault();e.stopImmediatePropagation();}
  },true);
  $("pickExit").onclick=leave;
  $("guideInspect").onclick=inspect;
  for(const dialog of document.querySelectorAll("dialog:not(#guideHub,#guidePlayer,#helpLibrary)")){
    const b=document.createElement("button");
    b.type="button";b.className="dialogHelp";b.textContent="点选讲解";b.title="查看窗口内各项说明（F1）";
    b.onclick=inspect;
    // Keep headings intact: other panels update them when their state changes.
    const heading=dialog.querySelector("h2");
    if(heading)heading.after(b);
    dialog.addEventListener("close",()=>{if(dialog.contains(overlay))leave();});
  }
})();
