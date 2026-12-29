"use strict";
const assert = require("node:assert/strict");
module.exports = async ({execute,until,win,screenshot,sleep,store})=>{
  const run=body=>execute('(()=>{const get=id=>document.getElementById(id),click=id=>get(id).click(),q=s=>document.querySelector(s);'+body+'})()');
  const before=JSON.stringify(store.data);
  assert.deepEqual(await run('return [get("guideSpeed").value,get("helpSpeed").value]'),["1.25","1.25"],"default narration speeds");
  await run('window.smokeErrors=[]; for(const name of ["error","unhandledrejection"])window.addEventListener(name,()=>window.smokeErrors.push(name))');
  win.webContents.setAudioMuted(true);
  await screenshot("guide-welcome.png");
  await run('click("guideWelcome")');
  assert.ok(await run('return get("guideHub").open'));
  const order=["setup","auto","region","enhance","tts","custom","original","ocr","translate","color","cut","queue"];
  const currentOrder=()=>run('return [...get("guideChoices").querySelectorAll("[data-lesson]")].map(b=>b.dataset.lesson)');
  assert.deepEqual(await currentOrder(),order,"fixed learning route");
  assert.equal(await run('return get("guideChoices").querySelectorAll(".guide-stage-heading").length'),5);
  assert.equal(await run('return get("guideAutoNext").checked'),true);
  await screenshot("guide-library.png");
  const errors=[];
  let steps=0;
  const lessons=await execute('guideScenes.lessons.map(l=>[l.id,l.steps.length])');
  assert.equal(lessons.length,12);
  for(const small of [false,true]){
    if(small){
      win.setSize(1060,740);
      await run('click("studioTheme")');
      await sleep(400);
    }
    await screenshot("guide-home-"+small+".png");
    for(const [id,n] of lessons){
      await run('if(!get("guideHub").open)click("guideOpen");q("[data-lesson='+id+']").click()');
      await sleep(40);
      for(let i=0;i<n;i++){
        const check=await run(`
          if(!get("guidePlayer").open)return "closed";
          get("guidePause").textContent==="暂停"&&click("guidePause");
          const sel=guideScenes.lessons.find(l=>l.id==="${id}").steps[${i}][0];
          const root=get("guideStage").shadowRoot;
          const target=root.querySelector(sel);
          if(!target)return "missing "+sel;
          const film=root.querySelector("#sampleFilm svg");
          if(film&&(film.clientWidth<140||film.clientHeight<75))return ["film",sel,film.clientWidth,film.clientHeight];
          const r=target.getBoundingClientRect(),note=get("guideNote").getBoundingClientRect(),h=get("guideShield").clientHeight;
          if(r.width<2||r.height<2||r.left< -1||r.top< -1||r.right>innerWidth+1||r.bottom>h+1||note.left<0||note.top<0||note.bottom>h+1||note.right>innerWidth)return [sel,r.x,r.y,r.width,r.height,innerWidth,h];
          if(note.x<r.right&&note.right>r.left&&note.y<r.bottom&&note.bottom>r.top)return ["overlap",sel];
          return "";
        `);
        if(check){errors.push([small,id,i,check]);if(check==="closed")break;}
        if((id==="color"&&i===2)||(id==="original"&&i===5))await screenshot("guide-"+id+"-"+small+".png");
        steps++;
        await run('click("guideNext")');
      }
      await run('if(get("guidePlayer").open)click("guideExit")');
    }
  }
  await run('click("studioTheme")');await sleep(250);
  assert.ok(JSON.stringify(store.data)===before,"Unexpected project changes");
  assert.equal(errors.length,0,JSON.stringify(errors));
  await run('click("guideOpen");get("guideSpeech").checked=false;q("[data-lesson=color]").click()');
  await sleep(220);
  const position=()=>run('return get("guideCursor").style.left');
  const first=await position();
  await sleep(350);
  assert.notEqual(first,await position());
  await run('click("guidePause")');
  const paused=await position();
  await sleep(230);assert.equal(paused,await position());
  await run('window.barSamples=[];function record(){barSamples.push(get("guideTime").value);if(!get("guideStep").textContent.includes("2 / 9"))requestAnimationFrame(record)}record();get("guideSpeed").value="2";get("guideSpeed").dispatchEvent(new Event("change"));click("guidePause")');
  await until('document.querySelector("#guideStep").textContent.includes("2 / 9")',"automatic progression");
  assert.ok(await run('return barSamples.length>5&&barSamples.every((p,i)=>!i||p>=barSamples[i-1])&&barSamples.at(-1)>=1/9'),"progress went backwards across completion");
  await run('click("guideTry")');
  const gesture=async(x,y,endX=x,endY=y)=>{
    const send=(type,left,top)=>win.webContents.sendInputEvent({type,x:Math.round(left),y:Math.round(top),button:"left",clickCount:1});
    send("mouseMove",x,y);send("mouseDown",x,y);await sleep(60);
    send("mouseMove",endX,endY);send("mouseUp",endX,endY);await sleep(60);
  };
  const bounds=id=>run('return get("'+id+'").getBoundingClientRect().toJSON()');
  const ok=()=>until('document.getElementById("guideFeedback").dataset.kind==="ok"',"gesture accepted");
  const fail=()=>until('document.getElementById("guideFeedback").dataset.kind==="bad"',"incorrect gesture");
  await gesture(12,12);await fail();
  const spot=await bounds("guideSpot");
  await gesture(spot.x+spot.width/2,spot.y+spot.height/2);await ok();
  await until('document.querySelector("#guideStep").textContent.includes("3 / 9")',"drag instruction");
  const goal=await bounds("guideGoal");
  await gesture(goal.x,goal.y,goal.x+8,goal.y+8);await fail();
  await gesture(goal.x,goal.y,goal.right,goal.bottom);await ok();
  await sleep(500);
  await run('click("guideNext");click("guideExit");click("guideOpen");click("resumeGuide")');
  await sleep(150);
  assert.ok(await run('return get("guideStep").textContent.includes("5 / 9")'));
  const color=await bounds("guideGoal");await gesture(color.x+15,color.y+12);await ok();
  await run('click("guideExit")');
  assert.ok(JSON.stringify(store.data)===before,"Practice changed stored project");
  await require("./guide-help-smoke.cjs")({execute,run,gesture,screenshot,until,sleep,win});
  if(process.argv.includes("--record-guide")){
    const fs=require("node:fs"),path=require("node:path");
    const dir=fs.mkdtempSync(path.join(__dirname,"../validation/guide-frames-"));
    await run('click("guideOpen");q("[data-lesson=color]").click()');
    await sleep(180);
    await run('get("guideSpeed").value="1";click("guideNext")');
    await sleep(1200);
    let count=0;
    for(const duration of [3200,1550,1850,1400,1400,1800]){
      await run('click("guideNext")');
      const start=Date.now();
      for(let time=0;time<duration;time+=1000/15){
        await sleep(Math.max(0,start+time-Date.now()));
        const frame=await win.webContents.capturePage();
        fs.writeFileSync(path.join(dir,String(count++).padStart(4,"0")+".png"),frame.toPNG());
      }
    }
    await run('click("guideExit")');
  }
  await run('window.samplePlayed=false;const play=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){HTMLMediaElement.prototype.play=play;this.onplaying=()=>window.samplePlayed=true;return play.call(this)};click("guideOpen");q("[data-lesson=tts]").click()');
  await sleep(150);
  await run('for(let i=0;i<5;i++)click("guideNext")');
  await until("window.samplePlayed","local sample playback");
  await run('click("guideExit")');
  for(const id of ["auto","enhance","color","tts","original","custom","translate"]){
    await run('click("guideOpen");q("[data-kind=live]").click();q("[data-lesson='+id+']").click()');
    await sleep(350);
    const status=await run('click("liveLocate");const t=q(".guideTarget");return [get("liveText").textContent,t?.id,t?.getBoundingClientRect().width,document.body.scrollWidth<=innerWidth,!get("liveGuide").hidden]');
    assert.ok(status[0]&&status[2]&&status[3]&&status[4],id+" "+JSON.stringify(status));
    if(id==="original"||id==="auto")await screenshot("guide-live-"+id+".png");
    if(id==="original")assert.ok(await run('return get("stageGo").disabled&&get("stageGo").textContent.includes("添加视频")'));
    await run('click("liveStop")');
    if(id==="original")assert.ok(await run('return !get("stageGo").disabled'));
    assert.ok(await run('return get("liveGuide").hidden&&!get("guideAdvanced")'));
  }
  // Verify cross-course navigation in the real player, including cancellation.
  const begin=async(id,mode="demo")=>{
    await run('click("guideOpen");q("[data-kind='+mode+']").click();get("guideSpeech").checked=false;q("[data-lesson='+id+']").click()');
    await until('document.getElementById("guidePlayer").open&&!document.getElementById("guideShield").hidden&&document.getElementById("guideStep").textContent.includes("第 '+String(order.indexOf(id)+1).padStart(2,"0")+' / 12 课")',"course start "+id);
  };
  const finish=async(id)=>{
    const n=lessons.find(([key])=>key===id)[1];
    await run('for(let i=0;i<='+n+';i++){if(!get("guideNext").disabled)click("guideNext")}');
    await until('!document.getElementById("guideFinish").hidden',"end of "+id);
  };
  await run('click("guideOpen")');
  assert.deepEqual(await currentOrder(),order,"route unchanged after using other tools");
  await run('click("hubClose")');
  await begin("setup");await finish("setup");
  assert.ok(await run('return get("guideCourseStatus").textContent.includes("第 02 课")'));
  await screenshot("guide-course-finish.png");
  await until('document.getElementById("guideFinish").hidden&&document.getElementById("guideStep").textContent.includes("第 02 / 12 课")',"auto next course");
  await finish("auto");await run('click("guideAutoToggle")');
  await sleep(3300);
  assert.ok(await run('return !get("guideFinish").hidden&&get("guideCourseStatus").textContent.includes("已暂停")'));
  await run('click("guideNextCourse")');
  await until('document.getElementById("guideFinish").hidden&&document.getElementById("guideStep").textContent.includes("第 03 / 12 课")',"manual next course");
  await run('click("guideExit");click("guideOpen")');
  assert.ok(await run('return get("resumeGuide").textContent.includes("第 03 课")&&!get("guideAutoNext").checked'));
  await run('get("guideAutoNext").checked=true;get("guideAutoNext").dispatchEvent(new Event("change"));click("hubClose")');
  await begin("setup","practice");await finish("setup");
  assert.ok(await run('return get("guideAutoToggle").hidden&&!get("guideNextCourse").hidden'));
  await sleep(3300);
  assert.ok(await run('return !get("guideFinish").hidden&&get("guidePlayer").open'));
  await run('click("guideExit")');
  await begin("auto");await finish("auto");await run('click("guideExit")');
  await sleep(3300);
  assert.ok(await run('return !get("guidePlayer").open'));
  await begin("queue");await finish("queue");
  assert.ok(await run('return get("guideNextCourse").hidden&&get("guideAutoToggle").hidden'));
  await sleep(3300);
  assert.ok(await run('return !get("guideFinish").hidden'));
  await run('click("guideExit")');
  assert.equal(await execute("window.smokeErrors?.length||0"),0);
  return {passed:true,steps};
};
