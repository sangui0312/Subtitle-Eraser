"use strict";
(()=>{
  const $=id=>document.getElementById(id);
  const {lessons,pages}=window.guideScenes,lessonBy=id=>lessons.find(l=>l.id===id);
  const stages=[
    {name:"基础配置",ids:["setup"]},
    {name:"基础视频处理",ids:["auto","region","enhance"]},
    {name:"配音入门",ids:["tts","custom","original","ocr"]},
    {name:"进阶功能",ids:["translate","color","cut"]},
    {name:"高级管理",ids:["queue"]}
  ];
  const courses=stages.flatMap(stage=>stage.ids.map(lessonBy));
  const courseNo=item=>String(courses.indexOf(item)+1).padStart(2,"0");
  const nextCourse=()=>courses[courses.indexOf(lesson)+1];
  const completedCount=()=>courses.filter(item=>prefs.completed?.[item.id]).length;
  const storage="studio-guide-v1";
  let prefs={};
  try{prefs=JSON.parse(localStorage.getItem(storage))||{};}catch{}
  function save(){try{localStorage.setItem(storage,JSON.stringify(prefs));}catch{}}
  const hub=$("guideHub"),player=$("guidePlayer"),shield=$("guideShield"),card=$("guideNote");
  const preview=window.makeGuidePreview($("guideStage"));
  let kind="demo",lesson,index=0,paused=false,elapsed=0,frame=0,stamp=0,duration=0;
  let target,goal,drag,start,finish,origin,point,accepted=false,soundPlayed=false,done=false,token=0;
  const speed=$("guideSpeed"),motion=$("guideMotion"),speech=$("guideSpeech");
  const narration=new Audio();
  narration.preservesPitch=true;
  const tracks=window.guideVoice||{};
  const system=window.speechSynthesis;
  const audio=new Audio();
  let reader=null,spoken=false;
  function voices(){
    reader=system?.getVoices().find(v=>v.localService&&/^zh[-_]CN/i.test(v.lang));
    speech.disabled=!reader&&!Object.keys(tracks).length;
    speech.checked=!speech.disabled&&(prefs.speech??true);
    $("guideSpeechLabel").title=Object.keys(tracks).length?"播放内置普通话女声讲解":reader?"使用本机中文语音朗读步骤":"本机没有可用的离线普通话语音，请阅读步骤文字";
  }
  system?.addEventListener("voiceschanged",voices);voices();
  let narrating=false,stepProgress=0,hold=0,courseTimer=0;
  function stopAudio(){
    audio.pause();narration.pause();narration.onended=narration.onerror=narration.onloadedmetadata=null;
    if(spoken&&!narrating)system?.cancel();
    spoken=narrating=false;
  }
  function speak(){
    if(!speech.checked||done||!player.open||accepted)return;
    stopAudio();
    const key=tracks[lesson.id+"-"+index];
    if(key){
      const active=token;
      spoken=narrating=true;
      narration.onloadedmetadata=()=>{
        if(active===token&&Number.isFinite(narration.duration))duration=Math.max(3200,narration.duration*1000);
      };
      narration.onended=()=>{if(active===token)spoken=narrating=false;};
      narration.onerror=()=>{if(active===token){spoken=narrating=false;feedback("讲解暂不可用，请阅读文字。");}};
      narration.src="../app/guide-voice/"+key+".ogg";
      narration.playbackRate=Number(speed.value);
      return;
    }
    if(!reader||paused)return;
    const msg=new SpeechSynthesisUtterance(lesson.steps[index].slice(1,3).join("。"));
    msg.voice=reader;msg.rate=Math.min(1.6,Number(speed.value));msg.lang=reader.lang;
    const active=token;
    msg.onend=msg.onerror=()=>{if(active===token)spoken=false;};
    spoken=true;system.speak(msg);
  }
  speech.onchange=()=>{prefs.speech=speech.checked;save();stopAudio();speak();play();};
  motion.checked=prefs.motion??!matchMedia("(prefers-reduced-motion:reduce)").matches;
  speed.value=[...speed.options].some(o=>o.value===String(prefs.speed))?String(prefs.speed):"1.25";
  speed.onchange=()=>{prefs.speed=Number(speed.value);narration.playbackRate=prefs.speed;save();};
  motion.onchange=()=>{prefs.motion=motion.checked;save();player.classList.toggle("motion",motion.checked);paint();};
  const clamp=(v,min,max)=>Math.max(min,Math.min(v,max));
  function at(node,x,y,w,h){
    node.style.left=x+"px";node.style.top=y+"px";
    if(w!==undefined){node.style.width=w+"px";node.style.height=h+"px";}
  }
  const inside=(p,r,pad=0)=>p.x>=r.left-pad&&p.y>=r.top-pad&&p.x<=r.right+pad&&p.y<=r.bottom+pad;
  function feedback(text,type=""){
    $("guideFeedback").textContent=text;$("guideFeedback").dataset.kind=type;
    if(target)place();
  }
  function place(){
    const r=target.getBoundingClientRect(),w=shield.clientWidth,h=shield.clientHeight;
    const pad=5;
    at($("guideSpot"),r.x-pad,r.y-pad,r.width+pad*2,r.height+pad*2);
    const cw=card.offsetWidth,ch=card.offsetHeight,mx=r.x+r.width/2,my=r.y+r.height/2;
    const right=w-r.right>cw+34,left=r.x>cw+34;
    let x,y,ax,ay;
    if(right||left){
      const after=right&&(!left||mx<w/2);
      x=after?r.right+22:r.left-cw-22;y=clamp(my-ch/2,10,h-ch-10);
      ax=after?-7:cw-9;ay=clamp(my-y-7,14,ch-24);
    }else{
      const below=my<h/2;
      x=clamp(mx-cw/2,10,w-cw-10);y=clamp(below?r.bottom+22:r.top-ch-22,10,h-ch-10);
      ax=clamp(mx-x-7,16,cw-28);ay=below?-7:ch-9;
    }
    at(card,x,y);card.style.setProperty("--arrowX",ax+"px");card.style.setProperty("--arrowY",ay+"px");
    const opts=lesson.steps[index][3]||{};
    const xy=(a,b)=>({x:r.left+r.width*a,y:r.top+r.height*b});
    drag=opts.drag;
    if(drag){
      start=xy(...drag);finish=xy(...drag.slice(2));
      goal={left:start.x,top:start.y,right:finish.x,bottom:finish.y};
      at($("guideGoal"),start.x,start.y,finish.x-start.x,finish.y-start.y);
    }else{
      start=finish=xy(...(opts.point||[.52,.53]));
      goal=opts.point?{left:start.x-24,right:start.x+24,top:start.y-18,bottom:start.y+18}:r;
      if(opts.point)at($("guideGoal"),goal.left,goal.top,48,36);
    }
    $("guideGoal").hidden=!drag&&!opts.point;
  }
  function box(a,b){
    $("guideBox").hidden=false;
    at($("guideBox"),Math.min(a.x,b.x),Math.min(a.y,b.y),Math.abs(a.x-b.x),Math.abs(a.y-b.y));
  }
  const ease=p=>p*p*(3-2*p);
  function paint(){
    if(!target||done)return;
    const animated=motion.checked;
    const t=animated?elapsed:3000;
    const p=ease(clamp(t/1050,0,1)),q=drag?ease(clamp((t-1370)/1420,0,1)):0;
    const x=origin.x+(start.x-origin.x)*p+(finish.x-start.x)*q;
    const y=origin.y+(start.y-origin.y)*p+(finish.y-start.y)*q-Math.sin(p*Math.PI)*Math.min(55,origin.y/2,start.y/2);
    point={x,y};
    const cursor=$("guideCursor");
    cursor.toggleAttribute("hidden",!animated||!!drawing||accepted);
    at(cursor,x-2,y-2);
    cursor.style.transform=t>1090&&t<(drag?2790:1320)?"scale(.78)":"none";
    const wave=$("guidePulse"),progress=clamp((t-1080)/680,0,1);
    wave.hidden=accepted||!animated||progress<=0||progress>=1||!!drawing;
    at(wave,x,y);wave.style.opacity=1-progress;wave.style.transform="translate(-50%,-50%) scale("+(.25+1.3*progress)+")";
    if(!drawing&&drag&&!accepted){
      if(t>1370)box(start,point);else $("guideBox").hidden=true;
    }
    // The completion badge has its own clock. Never rewind the animation or the bar.
    const pos=narrating&&Number.isFinite(narration.duration)?narration.currentTime/narration.duration:elapsed/duration;
    stepProgress=accepted?1:kind==="practice"?0:Math.max(stepProgress,clamp(pos,0,1));
    $("guideTime").value=(index+stepProgress)/lesson.steps.length;
  }
  function tick(now){
    if(!player.open||paused||done||!target)return;
    const delta=clamp(now-stamp,0,100)*Number(speed.value);stamp=now;
    if(accepted){
      hold+=delta;
      if(hold>=800){step(index+1);return;}
      frame=requestAnimationFrame(tick);return;
    }
    elapsed+=delta;
    paint();
    if(!accepted&&!soundPlayed&&elapsed>1420&&lesson.steps[index][3]?.audio&&!speech.checked){
      soundPlayed=true;
      audio.src="../app/tts-samples/"+(lesson.id==="translate"?"th-TH":"zh-TW")+"-Kore.wav";
      audio.play().catch(()=>{});
    }
    if(kind==="demo"&&!accepted&&elapsed>=duration&&(!spoken||(!narrating&&elapsed>duration+10000))){
      complete();return;
    }

    if(kind==="practice"&&!accepted&&elapsed>3000&&!spoken)return;
    frame=requestAnimationFrame(tick);
  }
  function play(){
    cancelAnimationFrame(frame);
    $("guidePause").textContent=paused?"继续":"暂停";
    if(paused){audio.pause();narration.pause();if(spoken&&!narrating)system.pause();return;}
    if(narrating&&narration.paused){
      const active=token;
      narration.play().catch(e=>{if(active===token&&e.name!=="AbortError")narration.onerror?.();});
    }else if(spoken&&!narrating)system.resume();
    if(!accepted&&soundPlayed&&audio.paused&&!audio.ended)audio.play().catch(()=>{});
    stamp=performance.now();frame=requestAnimationFrame(tick);
  }
  function complete(){
    accepted=true;hold=0;stopAudio();paint();
    $("guideBox").hidden=!drag;
    if(drag)box(start,finish);
    feedback("✓ 已完成这一步","ok");
    play();
  }
  function clearCourseTimer(){
    clearInterval(courseTimer);courseTimer=0;
  }
  function advanceCourse(){
    const next=nextCourse();
    if(!player.open||!done||!next)return;
    close();startLesson(next);
  }
  function scheduleNextCourse(){
    clearCourseTimer();
    const next=nextCourse(),status=$("guideCourseStatus"),toggle=$("guideAutoToggle");
    $("guideNextCourse").hidden=!next;
    $("guideNextCourse").textContent=next?"立即下一课 · "+courseNo(next):"";
    toggle.hidden=!next||kind!=="demo";
    toggle.textContent=prefs.autoNext===false?"恢复连续播放":"暂停连续播放";
    if(!next){
      status.textContent=completedCount()===courses.length?"全部 12 课已学完":"已到学习路线末尾，可返回目录补学其他课程。";
      return;
    }
    if(kind!=="demo"||prefs.autoNext===false){
      status.textContent="下一课："+courseNo(next)+" · "+next.name+(kind==="demo"?"（已暂停连续播放）":"");
      return;
    }
    const active=token,deadline=performance.now()+3000;
    const update=()=>{
      if(active!==token||!player.open||!done||kind!=="demo"){clearCourseTimer();return;}
      const left=Math.max(0,Math.ceil((deadline-performance.now())/1000));
      status.textContent=left+" 秒后进入第 "+courseNo(next)+" 课 · "+next.name;
      if(left===0)advanceCourse();
    };
    courseTimer=setInterval(update,100);update();
  }
  function stop(){
    clearCourseTimer();
    ++token;cancelAnimationFrame(frame);stopAudio();target=null;drawing=null;
    if(system?.paused&&speech.checked)system.resume();
  }
  function close(){
    stop();preview.clear();if(player.open)player.close();
    point=null;
  }
  function step(next){
    stop();stepProgress=0;accepted=false;done=next>=lesson.steps.length;elapsed=0;soundPlayed=false;
    $("guideFinish").hidden=!done;shield.hidden=done;
    $("guidePause").disabled=$("guideNext").disabled=done;
    $("guidePractice").hidden=kind==="practice";
    if(done){
      prefs.completed={...prefs.completed,[lesson.id]:true};
      const next=nextCourse();
      if(next)prefs.resume={id:next.id,index:0,kind};
      else delete prefs.resume;
      save();
      $("guideTime").value=1;$("guideBack").disabled=false;
      $("guideFinish").querySelector("h2").textContent="已学完 · "+lesson.name;
      $("guideFinish").querySelector("p").textContent="刚才使用的是示例，没有上传或保存文件。现在可以用自己的素材试一试。";
      $("guideFinish").querySelector("small").textContent=kind==="demo"?"演示结束":"练习结束";
      scheduleNextCourse();
      (next?$("guideNextCourse"):$("guideReal")).focus();return;
    }
    index=Math.max(0,next);
    prefs.resume={id:lesson.id,index,kind};save();
    const [selector,title,body,opts={}]=lesson.steps[index];
    $("guideStep").textContent="第 "+courseNo(lesson)+" / "+courses.length+" 课　·　"+(kind==="demo"?"自动演示":"跟随练习")+"　·　"+(index+1)+" / "+lesson.steps.length;
    $("guideHeading").textContent=title;$("guideBody").textContent=body;
    $("guideNext").textContent=kind==="practice"?"跳过此步":"下一步";
    $("guideBack").disabled=index===0;$("guideBox").hidden=true;
    $("guideTry").textContent=kind==="demo"?"跟随练习":"自动演示";
    feedback(kind==="demo"?"正在演示，无需点击":opts.drag?"请你沿虚线拖框":opts.point?"请你点击虚线内的颜色":"请你点击高亮位置");
    try{
      target=preview.render(lesson,index);
      if(!target.getClientRects().length)throw Error(selector);
    }catch(e){
      console.error("Tutorial target",lesson.id,index,e.message);close();toast("当前步骤无法显示，请重新打开教程。",true);return;
    }
    origin=point||{x:shield.clientWidth*.48,y:shield.clientHeight*.55};
    duration=Math.max(opts.audio?6100:4600,(body.length+title.length)*118)+(opts.drag?1300:0);
    place();paint();
    if(motion.checked)card.animate([{opacity:0,transform:"translateY(7px)"},{opacity:1,transform:"none"}],{duration:230});
    speak();play();
  }
  let drawing=null;
  shield.onpointerdown=e=>{
    if(!target||done||accepted||paused||kind!=="practice"||e.button!==0||!e.isPrimary)return;
    const p={x:e.clientX,y:e.clientY};
    if(drag){
      if(!inside(p,target.getBoundingClientRect())){feedback("请在画面内按住左键开始拖动。","bad");return;}
      drawing=p;shield.setPointerCapture(e.pointerId);box(p,p);$("guideCursor").setAttribute("hidden","");return;
    }
    if(inside(p,goal,5))complete();
    else feedback("再试一次，点击发亮的区域。","bad");
  };
  shield.onpointermove=e=>{if(drawing)box(drawing,{x:e.clientX,y:e.clientY});};
  shield.onpointercancel=()=>{drawing=null;};
  shield.onpointerup=e=>{
    if(!drawing)return;
    const end={x:e.clientX,y:e.clientY};
    const a=drawing;drawing=null;
    const margin=Math.min(20,(goal.bottom-goal.top)*.42);
    if(Math.abs(a.x-start.x)<=28&&Math.abs(a.y-start.y)<=margin&&Math.abs(end.x-finish.x)<=28&&Math.abs(end.y-finish.y)<=margin){
      complete();
    }else{
      $("guideBox").hidden=true;
      feedback("请从虚线左上角拖到右下角，四周留一点空隙。","bad");
    }
  };
  function resize(){
    if(!player.open||done||!target)return;
    drawing=null;
    const previous=elapsed;
    target=preview.render(lesson,index);place();elapsed=previous;paint();
  }
  window.addEventListener("resize",resize);
  player.oncancel=e=>{e.preventDefault();close();};
  for(const event of ["dragover","drop"])window.addEventListener(event,e=>{
    if(player.open||hub.open){e.preventDefault();e.stopImmediatePropagation();}
  },true);
  player.addEventListener("keydown",e=>{
    e.stopPropagation();
    if(e.target.tagName==="SELECT")return;
    if(e.key==="ArrowRight"||e.key==="ArrowLeft"){
      e.preventDefault();
      if(done){if(e.key==="ArrowRight")advanceCourse();else step(index);return;}
      step(index+(e.key==="ArrowRight"?1:-1));
    }
  });
  $("guideNext").onclick=()=>step(index+1);
  $("guideBack").onclick=()=>step(done?index:index-1);
  $("guidePause").onclick=()=>{paused=!paused;play();};
  $("guideAgain").onclick=()=>{paused=false;step(index);};
  $("guideRepeat").onclick=()=>{kind="demo";paused=false;step(0);};
  $("guideNextCourse").onclick=advanceCourse;
  $("guideAutoToggle").onclick=()=>{
    prefs.autoNext=prefs.autoNext===false;save();
    $("guideAutoNext").checked=prefs.autoNext;
    scheduleNextCourse();
  };
  $("guideTry").onclick=()=>{kind=kind==="demo"?"practice":"demo";paused=false;step(done?0:index);};
  $("guidePractice").onclick=()=>{kind="practice";paused=false;step(0);};
  $("guideExit").onclick=close;
  $("guideMenu").onclick=()=>{close();library();};
  $("guideReal").onclick=()=>{close();real(lesson);};
  async function startLesson(item,position=0){
    lesson=item;hub.close();
    if(kind==="live"){await real(item);return;}
    for(const media of document.querySelectorAll("audio,video"))if(!media.paused)media.pause();
    player.showModal();player.classList.toggle("motion",motion.checked);
    const current=++token;
    try{await preview.loaded;}catch{close();toast("教程样式加载失败，请重新启动软件。",true);return;}
    if(current!==token||!player.open)return;
    paused=false;step(position);
  }

  window.playGuideTopic=(id,position)=>{
    kind="demo";startLesson(lessonBy(id),position);
  };
  const query=selector=>document.querySelector(selector);
  function context(){
    const page=window.toolbox.mode;
    if(page==="tts")return query('[data-voice-mode][aria-pressed="true"]')?.dataset.voiceMode||"srt";
    return page;
  }
  let requested=null;
  function suggested(){
    const mode=context();
    if(requested&&(requested.variant||requested.page)===mode)return requested;
    return lessonBy(({subtitle:current()?.options?.selection==="region"?"region":"auto",enhance:"enhance",srt:"tts",original:"original",custom:"custom",dubbing:"translate",product:$("productMode").value==="cutout"?"cut":"color"})[mode]||"setup");
  }
  const descriptions={
    demo:"看虚拟鼠标操作，随时暂停或重播。全程使用示例，不会上传或提交任务。",
    practice:"跟着提示点按钮、框选区域，点错可以重试。不会改动自己的视频。",
    live:"打开对应工具，用自己的文件操作。软件只提示下一步，实际提交或生成会使用服务额度。"
  };
  function selectKind(next){
    kind=next;
    for(const b of $("guideTypes").children)b.setAttribute("aria-pressed",String(b.dataset.kind===kind));
    $("guideKindHint").textContent=descriptions[kind];
    $("guideAutoNextLabel").hidden=kind!=="demo";
  }
  function library(){
    selectKind(kind);
    $("guideHubTitle").textContent="新手学习路线";
    $("guideRouteProgress").value=completedCount();
    $("guideRouteCount").textContent="已学 "+completedCount()+" / "+courses.length+" 课";
    $("guideAutoNext").checked=prefs.autoNext!==false;
    const resume=prefs.resume,item=lessonBy(resume?.id);
    $("resumeGuide").hidden=!item||!item.steps[resume.index];
    if(item){
      $("resumeGuide").textContent="▶　继续"+(resume.kind==="practice"?"练习":"观看")+"　第 "+courseNo(item)+" 课 · "+item.name+"　·　第 "+(resume.index+1)+" 步";
      $("resumeGuide").onclick=()=>{kind=resume.kind;startLesson(item,resume.index);};
    }
    $("guideChoices").replaceChildren(...stages.flatMap((stage,i)=>{
      const heading=document.createElement("h3");
      heading.className="guide-stage-heading";
      const count=stage.ids.filter(id=>prefs.completed?.[id]).length;
      const label=document.createElement("span"),summary=document.createElement("small");
      label.textContent=String(i+1).padStart(2,"0")+"　"+stage.name;
      summary.textContent=count+" / "+stage.ids.length+" 课";
      heading.append(label,summary);
      return [heading,...stage.ids.map(id=>{
        const l=lessonBy(id);
        const btn=document.createElement("button"),tag=document.createElement("em"),small=document.createElement("small");
        btn.dataset.lesson=l.id;
        btn.classList.toggle("mastered",!!prefs.completed?.[l.id]);
        tag.textContent=prefs.completed?.[l.id]?"✓ 已学":l.steps.length+" 步";
        small.textContent=l.subtitle;
        const title=document.createElement("span");title.className="guide-course-title";
        title.textContent=courseNo(l)+"　"+l.name;
        btn.append(tag,title,small);btn.onclick=()=>startLesson(l);return btn;
      })];
    }));
    $("guideSimple").textContent=prefs.simple?"切换到专业模式":"开启新手模式";
    $("guideAnswers").hidden=true;
    if(!hub.open)hub.showModal();
    hub.scrollTop=0;
  }
  for(const b of $("guideTypes").children)b.onclick=()=>selectKind(b.dataset.kind);
  $("guideStartRoute").onclick=()=>startLesson(courses[0]);
  $("guideAutoNext").onchange=()=>{prefs.autoNext=$("guideAutoNext").checked;save();};
  for(const [q,a] of [
    ["没有 SRT 文件，能直接给视频配音吗？","可以。选「字幕配音 → 视频配音」，有声音就识别原声，只有画面字幕就识别画面字幕。两者都没有，选「自定义配音」自己写文案。要换语言则用「视频翻译配音」。"],
    ["为什么按钮是灰色的？","演示和跟随练习只用本地示例。实际的云端处理、识别、翻译、审查和生成需要相应的服务权限。先检查设置中对应的密钥，再检查素材、字幕和上一阶段是否就绪。"],
    ["底部字幕、画面文字和增强预设怎么选？","对白在下方用底部字幕，指定位置用画面文字并拖框。增强先试通用预设，分辨率越高处理通常越慢。输出码率越高，成片往往越大。"],
    ["配音提示超时怎么办？","朗读超过了这句能用的时间。先试时长适配，或略微加快语速。0% 是正常速度，正数更快，负数更慢。注意核对数字和商品信息。"],
    ["怎么取消？成片在哪里？","打开队列查看进度。停止等待只会暂停本机查询，云端任务可能仍在运行。取消以平台返回结果为准。擦除或增强完成后可打开成片文件夹，配音和商品视频需要手动导出。"],
    ["为什么商品预览失败？","检查本机是否有 Python 3、OpenCV 和 NumPy。选择短视频，先在首帧框选整个商品，再取色或抠像。"]
  ]){
    const row=document.createElement("details"),title=document.createElement("summary"),answer=document.createElement("p");
    title.textContent=q;answer.textContent=a;row.append(title,answer);$("guideAnswers").append(row);
  }
  $("guideHelp").onclick=()=>{
    const a=$("guideAnswers");a.hidden=!a.hidden;
    if(!a.hidden)a.scrollIntoView({block:"nearest"});
  };
  $("guideReset").onclick=()=>{
    if(!confirm("清除已学标记和上次学习位置？不会影响视频、任务或密钥。"))return;
    delete prefs.completed;delete prefs.resume;save();library();
  };
  $("welcomeGuide").hidden=!!prefs.quiet;
  $("guideQuiet").onchange=e=>{prefs.quiet=e.target.checked;save();};
  $("guideDismiss").onclick=()=>{$("welcomeGuide").hidden=true;};
  $("guideWelcome").onclick=()=>{$("welcomeGuide").hidden=true;kind="demo";library();};
  $("guideOpen").onclick=()=>{kind="demo";library();};
  $("hubClose").onclick=()=>hub.close();
  hub.addEventListener("keydown",e=>e.stopPropagation());
  async function real(item){
    requested=item;
    setSimple(true);
    if(item.page==="home"){
      $(item.id==="setup"?"studioSettings":"queueOpen").click();return;
    }
    if(context()!==(item.variant||item.page))await window.toolbox.open(item.page,undefined,item.variant);
    refresh();
  }
  function hint(){
    const page=window.toolbox.mode,route=suggested().id;
    const keyHint=model=>{
      const backup=$(model)?.value==="doubao-seed-tts-3.0";
      const key=$("studioKeys").children[backup?2:1]?.querySelector("span");
      if(key&&!key.classList.contains("configured"))return ["先打开设置，填写「"+(backup?"备用配音服务":"识别、翻译与配音")+"」密钥。","#studioSettings"];
    };
    const missing=["请先打开设置，验证并保存「视频擦除与增强」密钥。","#studioSettings"];
    if(page==="subtitle"){
      const job=current();
      if(!job)return ["先添加视频，也可以把文件拖进左侧列表。","#addFilesBtn"];
      if(job.state==="completed")return ["擦除已完成。对比原片后，点这里打开保存位置。","#startBtn"];
      if(!["draft","error","canceled","cloud_failed"].includes(job.state))return ["在队列里查看进度、下载状态或取消任务。","#queueOpen"];
      if(route==="region"&&job.options?.selection!=="region")return ["选择「画面文字」，准备手动框选。",'[data-preset="text"]'];
      if(job.options?.selection==="region"&&!job.options.rects?.length)return ["拖动鼠标框住要擦除的文字，尽量避开商品。","#selectionOverlay"];
      if(!state.hasKey)return missing;
      return ["检查擦除范围和保存位置，再开始处理。上传会使用云端额度。","#startBtn"];
    }
    if(page==="enhance"){
      if(!query("#enhanceList .enhance-task.selected"))return ["先添加想变清晰的视频，尽量使用原片。","#enhanceAdd"];
      if(!$("enhanceReveal").hidden)return ["增强已完成，可以打开成片文件夹。","#enhanceReveal"];
      if(!state.hasKey)return missing;
      return $("enhanceStart").disabled?["查看当前任务的处理进度。","#queueOpen"]:["第一次可先用通用预设，确认保存位置后再开始增强。","#enhanceStart"];
    }
    if(page==="product"){
      if($("productFrameWrap").hidden)return ["先添加视频，首帧要能看清整个商品。","#productPick"];
      if(!$("productReveal").hidden)return ["已导出，打开文件夹检查成片。","#productReveal"];
      if(!$("productLeft").value)return ["在首帧上拖框，包住整个商品。","#productFrame"];
      const cut=$("productMode").value==="cutout";
      if(cut!==(route==="cut"))return ["切换处理方式到"+(cut?"商品换色":"主体抠像")+"。","#productMode"];
      if($("productSample").getAttribute("aria-pressed")==="true")return ["点击商品原色，避开反光和阴影。","#productFrame"];
      if(!$("productCompare").hidden)return ["检查预览效果，确认后导出。","#productExport"];
      return [cut?"先预览，检查商品边缘是否完整。":"先取色，再选目标颜色，最后预览首帧效果。","#productPreview"];
    }
    if(context()==="srt"){
      if(!$("ttsText").value.trim())return ["有字幕就导入 SRT，也可以直接输入文案。有视频请选上方「视频配音」。","#ttsImport"];
      if($("ttsExport").disabled&&keyHint("ttsModel"))return keyHint("ttsModel");
      return $("ttsExport").disabled?["选择音色，试听满意后再生成自己的配音。","#ttsGenerate"]:["先听生成效果，满意后保存为 WAV。","#ttsExport"];
    }
    const tabs=[...$("dubSteps").children],working=tabs.find(t=>t.dataset.state==="working");
    if(working)return ["正在处理，请等待完成后再继续。","#dubSteps"];
    if(!$("dubVideoEmpty").hidden)return ["添加视频，再选择从哪里获得文案。","#dubPick"];
    if(!$("dubOcrOverlay").hidden)return ["在画面中拖框包住字幕，尽量避开其他文字。","#dubOcrOverlay"];
    const tab=tabs.findIndex(t=>t.getAttribute("aria-selected")==="true");
    if(tabs.some(t=>t.dataset.state==="warning")&&!$("cueProblem").disabled)return [$("dubNext").textContent,"#cueProblem"];
    const stage=!query("#dubCues .dub-cue")?0:[1,2,3,4].find(i=>!tabs[i].hidden&&tabs[i].dataset.state!=="done")??4;
    if((stage===0&&route!=="custom"||stage===1||stage===2)&&keyHint())return keyHint();
    if(stage===3&&keyHint("dubModel"))return keyHint("dubModel");
    if(stage===0&&route!=="custom"&&$("dubRecognize").disabled)return ["这段视频没有原声。识别画面字幕，或导入已有 SRT。",tab===0?"#dubOcr":"#dubSteps li:first-child"];
    const action=[route==="custom"?($("scriptText").value.trim()?"#scriptAdd":"#scriptText"):route==="ocr"?"#dubOcr":"#dubRecognize","#dubTranslate","#dubReview","#dubGenerate",'[data-dub-export="mp4"]'][stage];
    const tip=stage===0&&route==="ocr"?"先框选字幕区域，再识别画面字幕。":$("dubNext").textContent;

    return [tip,tab!==stage?"#dubSteps li:nth-child("+(stage+1)+")":action];
  }
  let timer,highlight,outlineTimer;
  function refresh(){
    const active=!!prefs.simple&&window.toolbox.mode!=="home";
    $("liveGuide").hidden=!active;
    if(document.body.classList.contains("guided")!==active){
      document.body.classList.toggle("guided",active);
      window.dispatchEvent(new Event("guide-mode"));
    }
    if(!active||hub.open||player.open)return;
    const [text]=hint();
    if($("liveText").textContent!==text)$("liveText").textContent=$("liveText").title=text;
  }
  function setSimple(enabled){
    prefs.simple=enabled;save();clearInterval(timer);
    if(!enabled){
      requested=null;highlight?.classList.remove("guideTarget");
    }
    for(const el of document.querySelectorAll("[data-preset]")){
      const label=el.lastElementChild;
      label.dataset.fullLabel??=label.textContent;
      const plain={subtitle:"底部字幕",text:"手动框选",compact:"减小体积",general:"日常商品",quick:"优先速度",old:"修复老片",professional:"4K 输出"};
      label.textContent=enabled?plain[el.dataset.preset]||label.dataset.fullLabel:label.dataset.fullLabel;
    }
    refresh();
    if(enabled)timer=setInterval(refresh,500);
    const advanced=$("guideAdvanced");
    if(enabled&&!advanced){
      const group=document.createElement("details"),summary=document.createElement("summary");
      group.id="guideAdvanced";group.className="guideAdvanced";summary.textContent="更多设置 · 时间范围与算法";group.append(summary);
      const sections=[$("timeRangesBtn"),$("modelVersion")].map(b=>b.closest(".setting-section"));
      if(sections.every(Boolean)){sections[0].before(group);group.append(...sections);}
      for(const panel of document.querySelectorAll("#enhanceFields details[open]")){panel.dataset.guideClosed="true";panel.open=false;}
    }else if(!enabled&&advanced){
      advanced.replaceWith(...[...advanced.children].slice(1));
      for(const panel of document.querySelectorAll("#enhanceFields details[data-guide-closed]")){panel.open=true;delete panel.dataset.guideClosed;}
    }
  }
  $("liveLocate").onclick=()=>{
    const node=query(hint()[1]);
    if(node&&!node.getClientRects().length&&document.body.classList.contains("studio-folded"))$("toggleTasks").click();
    if(!node)return;
    highlight?.classList.remove("guideTarget");clearTimeout(outlineTimer);
    highlight=node;
    for(let p=node.parentElement;p;p=p.parentElement)if(p.tagName==="DETAILS")p.open=true;
    node.scrollIntoView({block:"center",behavior:motion.checked?"smooth":"instant"});
    node.classList.add("guideTarget");
    outlineTimer=setTimeout(()=>node.classList.remove("guideTarget"),3500);
  };
  $("productMode").addEventListener("change",()=>{if(requested?.page==="product")requested=null;});
  $("liveWatch").onclick=()=>{kind="demo";startLesson(suggested());};
  $("liveStop").onclick=()=>setSimple(false);
  $("guideSimple").onclick=()=>{hub.close();setSimple(!prefs.simple);toast(prefs.simple?"新手模式已开启，进入工具后将显示操作提示。":"已切换到专业模式。");};
  window.addEventListener("studio-page",()=>queueMicrotask(refresh));
  if(prefs.simple)setSimple(true);
})();
