"use strict";
const assert=require("node:assert/strict");
module.exports=async({run,gesture,screenshot,until,sleep,win})=>{
  const audit=await run(`
    const nodes=document.querySelectorAll("button,input,textarea,select,summary,canvas,#dubSteps li,[role=slider]");
    const selectors=guideTopics.flatMap(t=>t.selectors).join(",");
    const business=[...nodes].filter(n=>!n.closest("#guideHub,#guidePlayer,#helpOverlay,#helpLibrary")&&!n.matches("#helpOpen,.dialogHelp"));
    return {count:business.length,missing:business.filter(n=>!n.matches(selectors)).map(n=>n.id||n.outerHTML.slice(0,75))};
  `);
  assert.ok(audit.count>=212);
  assert.deepEqual(audit.missing,[]);
  await run('click("helpOpen")');
  assert.equal(await run('return get("helpList").children.length'),await run("return guideTopics.length"));
  await run('get("helpSearch").value="为什么配音超时";get("helpSearch").dispatchEvent(new Event("input"))');
  assert.ok(await run('return get("helpName").textContent.includes("适配")'));
  await screenshot("guide-detail.png");
  await run('click("helpClose");click("guideOpen");click("guideInspect")');
  async function pick(id,expected){
    const pos=await run('const r=get("'+id+'").getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]');
    await gesture(...pos);await sleep(150);
    assert.ok(await run('return get("helpLibrary").open&&get("helpName").textContent.includes("'+expected+'")'),'pick '+id+' '+await run('return get("helpName").textContent'));
  }
  await pick("studioSettings","设置");
  assert.ok(await run('return !get("settingsDialog").open'),"inspection activated real settings");
  await run('click("helpClose");click("studioSettings")');
  await until('document.getElementById("settingsDialog").open',"settings dialog");
  await run('q("#settingsDialog .dialogHelp").click()');
  await pick("videoKeyTest","密钥");
  await run('click("helpClose");q("#settingsDialog .close-dialog").click();q("[data-page=subtitle]").click()');
  await sleep(200);
  await run('click("helpOpen");click("helpPick")');
  await pick("startBtn","擦除");
  await run(`const original=HTMLMediaElement.prototype.play;window.guideRateChecks=[];HTMLMediaElement.prototype.play=function(){if(this.src.includes("guide-voice/"))guideRateChecks.push([this.playbackRate,this.preservesPitch]);return original.call(this);};get("guideSpeed").value="1.25";get("guideSpeed").dispatchEvent(new Event("change"));click("helpClose");q("[data-page=home]").click();click("guideOpen");get("guideSpeech").checked=true;q("[data-lesson=setup]").click()`);
  await until('document.getElementById("guideTime").value>0.005',"narrated progress");
  assert.deepEqual(await run("return guideRateChecks.at(-1)"),[1.25,true],"quick tutorial narration rate/pitch");
  await run('click("guidePause")');
  const progress=await run('return get("guideTime").value');
  await sleep(300);
  assert.equal(await run('return get("guideTime").value'),progress);
  await run('click("guidePause")');
  await until('document.querySelector("#guideStep").textContent.includes("2 / 5")',"spoken step completion");
  await run('click("guideExit");get("guideSpeech").checked=false');
  const missing=await run('return guideTopics.find(t=>!guideVoice["help-"+t.id])?.id||""');
  const narrated=await run('return guideVoice["help-fit"]?"fit":guideTopics.find(t=>guideVoice["help-"+t.id])?.id||""');
  if(missing){
    await run('click("helpOpen");q("[data-topic='+missing+']").click()');
    assert.ok(await run('return get("helpRead").disabled&&get("helpRead").textContent.includes("待补")'),"missing audio must be labelled");
    await run('click("helpClose")');
  }
  assert.ok(narrated,"no detailed narration available");
  await run('click("helpOpen");q("[data-topic='+narrated+']").click();click("helpRead")');
  await until('document.querySelector("#helpProgress").value>0.01',"topic voice");
  assert.deepEqual(await run("return guideRateChecks.at(-1)"),[1.25,true],"detailed narration rate/pitch");
  await run('click("helpRead");click("helpWatch")');
  await until('document.getElementById("guidePlayer").open',"related walkthrough");
  await run('click("guideExit")');
};
