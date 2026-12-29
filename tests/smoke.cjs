"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function run({ win, engine, store, safeStorage, updates }) {
  const output = path.resolve(__dirname, "../validation");
  const fixture = path.join(output, "fixture.mp4");
  const updateVersion = require("./updater-fixture.cjs").release().version;
  const execute = async (script) => {
    try {
      return await win.webContents.executeJavaScript(script, true);
    } catch (error) {
      throw new Error(`Smoke renderer script failed: ${script}`, {
        cause: error,
      });
    }
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function until(script, description) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if (await execute(script)) return;
      await sleep(100);
    }
    const state=await execute('({tool:window.toolbox?.mode,loading:!document.getElementById("importLoading").hidden,dialog:document.querySelector("dialog[open]")?.id,visible:document.visibilityState,errors:window.smokeErrors?.length||0,toast:document.getElementById("toast").textContent.slice(0,80),product:window.toolbox?.mode==="product"?{preview:document.getElementById("productPreview").textContent,frame:document.getElementById("productEffect").naturalWidth,note:document.getElementById("productImportNote").textContent,status:document.getElementById("productStatus").textContent,count:document.getElementById("productCount").textContent,title:document.getElementById("productFile").textContent}:undefined})');
    throw new Error(`Timed out: ${description} ${JSON.stringify(state)}`);
  }
  async function screenshot(name) {
    await sleep(400);
    try {
      fs.writeFileSync(
        path.join(output, name),
        (await win.webContents.capturePage()).toPNG(),
      );
    } catch (error) {
      // The Windows compositor can lose its surface just after video playback.
      const client=win.webContents.debugger;
      if (!error.message.includes("UnknownVizError") || !client.isAttached())
        throw new Error(`Screenshot ${name}: ${error.message}`);
      if (win.isMinimized()) win.restore();
      win.webContents.invalidate();
      await sleep(350);
      const {data}=await client.sendCommand("Page.captureScreenshot",{format:"png",fromSurface:false});
      const png=Buffer.from(data,"base64");
      assert.ok(png.length>1024 && png.toString("ascii",1,4)==="PNG",name);
      fs.writeFileSync(path.join(output,name),png);
    }
  }
  await until(
    'Boolean(window.eraser) && document.getElementById("keyStatus").textContent.length > 0',
    "preload and renderer",
  );
  win.webContents.setBackgroundThrottling(false);
  win.show();
  await sleep(1200);
  await until(
    `document.getElementById("updateDialog").open && document.getElementById("updateStatus").textContent.includes(${JSON.stringify(updateVersion)})`,
    "automatic startup update popup without clicking check",
  );
  assert.equal(await execute(`(() => {
    const notes = document.getElementById("updateNotes");
    return notes.querySelectorAll("h3").length === 2 && notes.querySelectorAll("li").length === 5 &&
      notes.querySelector("li").textContent === "上传 & 下载" && !notes.querySelector("img,script") &&
      !/[<>]|unsafe/.test(notes.textContent);
  })()`), true);
  await screenshot("09-startup-update.png");
  await execute(
    'document.querySelector("#updateDialog .close-dialog").click();',
  );
  // A dismissed version must stay dismissed across repeated notifications.
  updates.set({ phase: "available" });
  await sleep(100);
  assert.equal(
    await execute('document.getElementById("updateDialog").open'),
    false,
  );
  const checkForUpdates = updates.native.checkForUpdates;
  updates.native.checkForUpdates = async () => ({
    updateInfo: { version: updates.state.currentVersion },
  });
  await updates.check();
  await sleep(100);
  assert.equal(updates.state.phase, "current");
  assert.equal(
    await execute('document.getElementById("updateDialog").open'),
    false,
  );
  updates.native.checkForUpdates = async () => {
    throw new Error("offline");
  };
  await updates.check();
  await sleep(100);
  assert.equal(updates.state.phase, "error");
  assert.equal(
    await execute('document.getElementById("updateDialog").open'),
    false,
  );
  updates.native.checkForUpdates = checkForUpdates;
  assert.equal(
    await execute(
      '!document.getElementById("toolHome").hidden && Array.from(document.querySelectorAll("[data-open-tool]"),x=>x.dataset.openTool).sort().join(",")==="dubbing,enhance,product,subtitle,tts"',
    ),
    true,
  );
  await screenshot("11-tool-home.png");
  if (process.argv.includes("--guide-only")) return require("./guide-smoke.cjs")({execute,until,win,screenshot,sleep,engine,store});
  await execute('if(document.getElementById("updateDialog").open)document.getElementById("updateDialog").close()');
  await execute('document.getElementById("homeSettings").click()');
  await until('document.getElementById("settingsDialog").open && document.getElementById("settingsDialog").contains(document.getElementById("ttsKey"))',"central API settings");
  await screenshot("14-api-settings.png");
  await execute('document.getElementById("settingsDialog").close();document.querySelector("[data-open-tool=dubbing]").click()');
  await until('!document.getElementById("dubbingView").hidden && document.getElementById("dubVoice").options.length===8',"video translation workbench");
  const initialToolTheme=await execute('document.documentElement.dataset.theme');
  await execute('document.getElementById("dubTheme").click()');
  await until(`document.documentElement.dataset.theme!==${JSON.stringify(initialToolTheme)}`,"dubbing theme switch");
  const switchedToolTheme=await execute('document.documentElement.dataset.theme');
  await screenshot("15-video-dubbing.png");
  await execute('document.querySelector("#dubbingView .toolbox-back").click()');
  await execute('document.querySelector("[data-open-tool=tts]").click();');
  await until('!document.getElementById("ttsView").hidden && document.getElementById("ttsLanguage").options.length === 12',"open subtitle TTS tool");
  assert.equal(await execute('document.documentElement.dataset.theme'),switchedToolTheme);
  await execute('document.getElementById("ttsTheme").click()');
  await until(`document.documentElement.dataset.theme===${JSON.stringify(initialToolTheme)}`,"subtitle TTS theme switch");
  await until('document.getElementById("ttsVoice").options.length===8',"offline Google voice list");
  await execute('document.getElementById("ttsModel").value="doubao-seed-tts-3.0";document.getElementById("ttsModel").dispatchEvent(new Event("change"))');
  await until('document.getElementById("ttsVoice").options.length===8 && document.getElementById("ttsVoice").value.startsWith("multi_") && document.getElementById("ttsRate").max==="100"',"Doubao voice list and numeric speed");
  await execute('document.getElementById("ttsAudition").click()');
  await until('document.getElementById("ttsSampleStatus").textContent.includes("豆包 3.0") && document.getElementById("ttsSampleAudio").duration>0',"offline Doubao sample");
  await until('!document.getElementById("ttsModel").disabled',"sample finished loading before model switch");
  await execute('document.getElementById("ttsModel").value="gemini-3.8-flash-tts";document.getElementById("ttsModel").dispatchEvent(new Event("change"))');
  await until('document.getElementById("ttsVoice").value==="Kore" && document.getElementById("ttsRate").max==="30"',"switch back to Google");
  await execute('document.getElementById("ttsLanguage").value="en-US";document.getElementById("ttsLanguage").dispatchEvent(new Event("change"));document.getElementById("ttsAudition").click();');
  await until('!document.getElementById("ttsSampleAudio").hidden && document.getElementById("ttsSampleAudio").duration>0',"offline built-in voice sample");
  await execute('document.getElementById("ttsRate").value="15";document.getElementById("ttsRate").dispatchEvent(new Event("input"));');
  assert.equal(await execute('document.getElementById("ttsRateLabel").textContent'),"+15% · 较快");
  await execute('document.getElementById("ttsRate").value="0";document.getElementById("ttsRate").dispatchEvent(new Event("input"));');
  await sleep(150);
  await screenshot("13-tts-workspace.png");
  if (process.argv.includes("--tts-only")) {
    win.webContents.debugger.attach("1.3");
    const fixture=path.join(output,"拖入字幕.srt");
    fs.writeFileSync(fixture,"1\n00:00:00,000 --> 00:00:04,000\nHello world\n\n2\n00:00:04,000 --> 00:00:08,000\nGoodbye world\n");
    const point=await execute('(()=>{const r=document.getElementById("ttsDropZone").getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()');
    for (const type of ["dragEnter","dragOver","drop"]) await win.webContents.debugger.sendCommand("Input.dispatchDragEvent",{type,...point,data:{items:[],files:[fixture],dragOperationsMask:1}});
    await until('document.getElementById("ttsCues").textContent.includes("Goodbye world")',"native SRT drop");
    await execute('document.getElementById("ttsSelectAll").click()');
    assert.equal(await execute('document.getElementById("ttsText").value'),"Hello world Goodbye world");
    await execute('document.getElementById("ttsSelectAll").click()');
    assert.equal(await execute('document.getElementById("ttsText").value'),"");
    const videoFixture=path.join(output,"video-translation-phase1","source.mp4");
    if(fs.existsSync(videoFixture)){
      await execute('document.querySelector("[data-voice-mode=custom]").click()');
      await until('!document.getElementById("dubbingView").hidden && !document.getElementById("dubScript").hidden && document.getElementById("scriptAdd").disabled',"empty custom mode");
      await execute('document.querySelector("[data-voice-mode=srt]").click()');
      await until('!document.getElementById("ttsView").hidden && document.querySelectorAll("#ttsCues input").length>=2',"return to SRT list");
      for(const type of ["dragEnter","dragOver","drop"])await win.webContents.debugger.sendCommand("Input.dispatchDragEvent",{type,...point,data:{items:[],files:[videoFixture],dragOperationsMask:1}});
      await until('document.querySelector("[data-voice-mode=original]").getAttribute("aria-pressed")==="true" && document.getElementById("dubSource").textContent.includes("source.mp4") && !document.getElementById("dubRecognize").disabled',"MP4 drop on subtitle panel");
      await until('document.getElementById("dubVideo").readyState>=2',"video preview on direct import");
      await screenshot("29-subtitle-video.png");
      await execute('window.toolbox.open("dubbing")');
      const target=await execute('(()=>{const r=document.getElementById("dubDrop").getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()');
      for(const type of ["dragEnter","dragOver","drop"])await win.webContents.debugger.sendCommand("Input.dispatchDragEvent",{type,...target,data:{items:[],files:[videoFixture],dragOperationsMask:1}});
      await until('document.getElementById("dubSource").textContent.includes("source.mp4") && document.getElementById("dubVideo").duration>0',"native MP4 drop and playback metadata");
      const {dialog}=require("electron"),originalOpen=dialog.showOpenDialog;
      dialog.showOpenDialog=async()=>({filePaths:[fixture]});
      try{
        await execute('document.getElementById("dubSrt").click()');
        await until('document.querySelectorAll("#dubCues .dub-cue").length===2',"import source subtitles");
      }finally{dialog.showOpenDialog=originalOpen;}
      await execute('document.querySelector("[data-dub-filter=over]").click()');
      await until('document.querySelector("#dubCues .dub-empty")!==null',"empty filtered subtitle list");
      await execute('document.querySelector("[data-dub-filter=all]").click()');
      await until('document.querySelectorAll("#dubCues .dub-cue").length===2',"restore all subtitles");
      assert.equal(await execute('Array.from(document.querySelectorAll("#dubbingView button")).every(b=>b.title.length>0)'),true);
      await execute('(()=>{const row=document.querySelector("#dubCues .dub-cue");const input=row.querySelectorAll("textarea")[1];input.value="Hello";input.dispatchEvent(new Event("input"));row.querySelector(".dub-actions button").click()})()');
      await until('document.getElementById("dubFeedback").dataset.kind==="success" && document.querySelector("[data-dub-synth]").disabled===false',"saved translated draft");
      await execute('document.querySelector("[data-dub-synth]").click()');
      await until('document.getElementById("dubFeedback").dataset.kind==="error" && document.querySelector(".dub-cue-error")!==null',"visible API failure and cue error");
      await execute('document.querySelector("[data-dub-filter=error]").click()');
      await until('document.querySelectorAll("#dubCues .dub-cue").length===1',"failed cue filter");
      await screenshot("17-dubbing-error.png");
      await execute('document.querySelector("[data-dub-filter=all]").click()');
      await screenshot("16-dubbing-import.png");
      const secondFixture=path.join(output,"second-dubbing-fixture.mp4");
      fs.copyFileSync(videoFixture,secondFixture);
      for(const type of ["dragEnter","dragOver","drop"])await win.webContents.debugger.sendCommand("Input.dispatchDragEvent",{type,...target,data:{items:[],files:[videoFixture,secondFixture],dragOperationsMask:1}});
      await until('document.querySelectorAll("#dubTasks .dub-task").length===2 && document.getElementById("dubSource").textContent.includes("second-dubbing-fixture")',"native multi-video import");
      await execute('Array.from(document.querySelectorAll("#dubTasks button")).find(b=>b.textContent.includes("source.mp4")).click()');
      await until('document.getElementById("dubSource").textContent.includes("source.mp4") && document.querySelectorAll("#dubCues .dub-cue").length===2',"switch task retains subtitles");
      assert.equal(await execute('document.querySelector("#dubBatch,#dubSelectAll,#dubTasks input")'),null);
      const expectCue=(index,start,description)=>until(`(()=>{
        const rows=document.querySelectorAll("#dubCues .dub-cue"),video=document.getElementById("dubVideo");
        return rows[${index}]?.matches(".expanded.current-cue") && document.querySelectorAll("#dubCues .dub-cue.expanded").length===1
          && video.readyState>=2 && !video.seeking && video.currentTime===${start};
      })()`,description);
      await execute('document.getElementById("cueNext").click()');
      await expectCue(1,4,"next cue expands and seeks after switching videos");
      await execute('document.getElementById("cuePrev").click()');
      await expectCue(0,0,"previous cue expands and seeks to the start");
      // Reload and navigate in the same renderer turn, before loadedmetadata can restore 0.
      await execute('document.getElementById("dubOriginal").click();document.getElementById("cueNext").click()');
      await expectCue(1,4,"cue navigation wins over delayed video position restoration");
      await execute('document.querySelectorAll("#dubSteps li")[3].click()');
      await until('document.getElementById("dubGenerate").getBoundingClientRect().height>0 && !document.getElementById("dubOcr").getBoundingClientRect().height',"voice stage isolates actions");
      assert.equal(await execute('(()=>{const [left,middle,right]=document.querySelector(".dub-layout").children;return left.getBoundingClientRect().right<middle.getBoundingClientRect().left && middle.getBoundingClientRect().right<right.getBoundingClientRect().left})()'),true);
      await execute('window.confirm=()=>true;document.querySelector("#dubTasks .dub-task.selected .remove-task").click()');
      await until('document.querySelectorAll("#dubTasks .dub-task").length===1 && document.getElementById("dubSource").textContent.includes("second-dubbing-fixture")',"remove current task switches preview");
      const restoreTarget=await execute('(()=>{const r=document.getElementById("dubDrop").getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()');
      for(const type of ["dragEnter","dragOver","drop"])await win.webContents.debugger.sendCommand("Input.dispatchDragEvent",{type,...restoreTarget,data:{items:[],files:[videoFixture],dragOperationsMask:1}});
      await until('document.querySelectorAll("#dubTasks .dub-task").length===2 && document.getElementById("dubSource").textContent.includes("source.mp4") && document.querySelectorAll("#dubCues .dub-cue").length===2',"reimport restores removed task");
      await until('document.getElementById("dubVideo").readyState>=2',"restored task video ready");
      await execute('document.getElementById("dubModel").value="doubao-seed-tts-3.0";document.getElementById("dubModel").dispatchEvent(new Event("change"))');
      await until('document.getElementById("dubVoice").value.startsWith("multi_") && Array.from(document.getElementById("dubRate").options).some(o=>o.value==="100") && document.getElementById("dubFeedback").dataset.kind==="success"',"video dubbing model setting persisted");
      assert.equal(await execute('window.eraser.dubbing.state().then(p=>p.model)'),"doubao-seed-tts-3.0");
      await execute('document.getElementById("dubModel").value="gemini-3.8-flash-tts";document.getElementById("dubModel").dispatchEvent(new Event("change"))');
      await until('document.getElementById("dubVoice").value==="Kore" && document.getElementById("dubFeedback").dataset.kind==="success"',"restore Google for mock audio preview");
      await execute('document.getElementById("settingsBtn").click();document.getElementById("ttsKey").value="smoke-only-fixture";document.getElementById("ttsConnect").click()');
      await until('document.getElementById("ttsConnectionStatus").dataset.kind==="success" && !document.getElementById("ttsKey").value',"validate then store the language key");
      await execute('document.querySelector("#settingsDialog .close-dialog").click()');
      await execute('document.querySelector("[data-dub-synth]").click()');
      await until('document.querySelector("[data-dub-listen]")!==null && document.getElementById("dubFeedback").dataset.kind==="success"',"generated audio exposes inline audition");
      await execute('document.querySelector("[data-dub-listen]").click()');
      await until('document.querySelector(".dub-cue-player audio")?.duration>0 && document.querySelector(".dub-cue.dub-listening")!==null',"inline audio plays and row highlights");
      await execute('document.querySelector("[data-dub-listen]").click()');
      await until('document.getElementById("dubCueAudio").paused && document.querySelector(".dub-cue.dub-listening")===null',"inline audio pauses");
      await execute('(()=>{const row=document.querySelectorAll("#dubCues .dub-cue")[1];const input=row.querySelectorAll("textarea")[1];input.value="Goodbye world";input.dispatchEvent(new Event("input"));row.querySelector(".dub-actions button").click()})()');
      await until('Array.from(document.querySelectorAll("[data-dub-synth]")).every(b=>!b.disabled)',"second translated cue saved");
      await execute('document.querySelectorAll("[data-dub-synth]")[1].click()');
      await until('document.querySelectorAll("[data-dub-listen]").length===2',"two generated audio entries");
      await execute('document.querySelectorAll("[data-dub-listen]")[1].click()');
      await until('document.querySelectorAll("#dubCues .dub-cue")[1].classList.contains("dub-listening") && document.querySelectorAll("#dubCues audio").length===1',"switch to second inline player");
      assert.equal(await execute('Array.from(document.querySelectorAll(".dub-cue")).every(r=>r.querySelector("[data-dub-translate]")&&r.querySelector("[data-dub-review]")&&r.querySelector("[data-dub-correct]")?.disabled)'),true);
      await execute('document.querySelector("[data-dub-review]").click()');
      await until('document.querySelector("#dubSteps li:nth-child(3) .dub-step-detail").textContent.includes("1/2") && document.querySelector("[data-dub-correct]")!==null',"single cue review updates review stage only");
      assert.equal(await execute('window.eraser.dubbing.state().then(p=>Array.isArray(p.cues[1].review))'),false);
      await execute('document.getElementById("dubReview").click()');
      await until('document.querySelector("[data-dub-correct]")!==null && !document.getElementById("dubCorrect").disabled',"review exposes correction controls");
      await execute('document.getElementById("dubCorrect").click()');
      await until('document.querySelector(".dub-previous")!==null && document.querySelectorAll("[data-dub-listen]").length===1 && document.getElementById("dubFeedback").dataset.kind==="success"',"correction invalidates only changed cue audio");
      assert.equal(await execute('document.querySelector("#dubSteps li:nth-child(3)").dataset.state'),"done");
      await execute('document.querySelector("[data-dub-translate]").click()');
      await until('document.getElementById("dubFeedback").dataset.kind==="success" && document.getElementById("dubStatus").textContent.includes("第 1 句翻译完成")',"single cue translation completes");
      assert.equal(await execute('document.querySelectorAll("[data-dub-listen]").length'),1);
      await execute('document.documentElement.dataset.theme="dark"');
      await execute('document.querySelectorAll("#dubSteps li")[3].click()');
      win.focus();
      await screenshot("19-dubbing-stage.png");
      win.focus();
      await screenshot("18-dubbing-three-columns.png");
      await execute('document.querySelector("[data-page=home]").click()');
      await until('document.querySelectorAll("#studioRecent button").length===2',"home lists both video projects");
      await screenshot("23-recent.png");
      await execute('Array.from(document.querySelectorAll("#studioRecent button")).find(button=>button.textContent.includes("source.mp4")).click()');
      await until('window.toolbox.mode==="dubbing" && document.getElementById("dubSource").textContent.includes("source.mp4")',"resume task from home");
      await execute('document.getElementById("toggleTasks").click()');
      assert.equal(await execute('document.querySelector(".dub-task-panel").getBoundingClientRect().width===0'),true);
      await execute('document.getElementById("toggleTasks").click()');
      await execute('document.getElementById("dubRate").value="15";document.getElementById("dubRate").dispatchEvent(new Event("change"))');
      await until('document.getElementById("dubFeedback").dataset.kind==="warning" && !document.querySelector("[data-dub-listen]") && document.querySelector("[data-dub-export=mp4]").disabled',"changed rate disables outdated audio");
      await execute('document.getElementById("dubRate").value="0";document.getElementById("dubRate").dispatchEvent(new Event("change"))');
      await until('document.querySelectorAll("[data-dub-listen]").length===1',"restored rate reuses matching audio");
      await execute('(()=>{const row=document.querySelector("#dubCues .dub-cue");const input=row.querySelector("textarea");input.value+="!";input.dispatchEvent(new Event("input"));row.querySelector(".dub-actions button").click()})()');
      await until('document.querySelector("textarea.dub-stale") && !document.querySelector("[data-dub-filter=stale]").hidden && document.querySelector("[data-dub-export=srt]").disabled',"edited source blocks outdated subtitles");
      await execute('document.getElementById("dubTranslate").click()');
      await until('!document.querySelector("textarea.dub-stale") && !document.querySelector("[data-dub-export=srt]").disabled && document.querySelectorAll("[data-dub-listen]").length===1',"retranslate keeps unrelated audio");
      await execute('document.getElementById("dubGenerate").click()');
      await until('document.querySelectorAll("[data-dub-listen]").length===2 && !document.querySelector("[data-dub-export=mp4]").disabled',"resume missing voice and unlock export");
      const savedDialog=dialog.showSaveDialog, savedConfirm=dialog.showMessageBox;
      const videoOutput=path.join(output,"smoke-dubbed.mp4");
      let response=0, confirms=0, saves=0;
      dialog.showMessageBox=async(_win,options)=>{confirms++;assert.match(options.message,/重叠/);return {response};};
      dialog.showSaveDialog=async()=>{saves++;return {filePath:videoOutput};};
      try{
        await execute('(()=>{const end=document.querySelectorAll("#dubCues .dub-cue")[0].querySelectorAll("input[type=number]")[1];end.value="4.1";end.dispatchEvent(new Event("input"));document.querySelector("[data-dub-export=mp4]").click()})()');
        await until('document.getElementById("dubStatus").textContent.includes("操作已取消") && !document.querySelector("[data-dub-export=mp4]").disabled',"cancel overlap before save and keep export available");
        assert.equal(confirms,1);assert.equal(saves,0);
        response=1;
        await execute('document.querySelector("[data-dub-export=mp4]").click()');
        await until('document.getElementById("dubStatus").textContent.includes("MP4 已导出") && document.querySelector("[data-open-tool=dubbing] .tool-card-action").classList.contains("needs-attention")',"export MP4 and retain overlap warning on the home card");
        assert.ok(fs.statSync(videoOutput).size>0);
        assert.equal(confirms,2);assert.equal(saves,1);
      }finally{dialog.showSaveDialog=savedDialog;dialog.showMessageBox=savedConfirm;}
      await execute('Array.from(document.querySelectorAll("#dubTasks button")).find(b=>b.textContent.includes("second-dubbing-fixture")).click()');
      await until('document.getElementById("dubSource").textContent.includes("second-dubbing-fixture") && document.getElementById("dubVideo").readyState>=2 && !document.getElementById("dubOcr").disabled',"open second video for visual subtitles");
      await execute('document.querySelector("#dubSteps li").click();document.getElementById("dubOcrRegion").click()');
      await until('!document.getElementById("dubOcrOverlay").hidden && document.getElementById("dubOcrOverlay").classList.contains("drawing")',"visual subtitle region overlay");
      const regionRect=await execute('(()=>{const r=document.getElementById("dubOcrOverlay").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()');
      const start={x:Math.round(regionRect.x+regionRect.width*0.15),y:Math.round(regionRect.y+regionRect.height*0.55)};
      const end={x:Math.round(regionRect.x+regionRect.width*0.85),y:Math.round(regionRect.y+regionRect.height*0.85)};
      for(const [type,point,buttons] of [["mousePressed",start,1],["mouseMoved",end,1],["mouseReleased",end,0]]){
        await win.webContents.debugger.sendCommand("Input.dispatchMouseEvent",{type,...point,button:"left",buttons,clickCount:1});
      }
      await until('document.getElementById("dubOcrHint").textContent.includes("自定义区域") && document.getElementById("dubFeedback").dataset.kind==="success"',"draw and save custom OCR region");
      const savedRegion=await execute('window.eraser.dubbing.state().then(p=>p.ocrSettings.region)');
      assert.ok(Math.abs(savedRegion.x-0.15)<0.02&&Math.abs(savedRegion.width-0.7)<0.02&&Math.abs(savedRegion.y-0.55)<0.02);
      await execute('document.getElementById("dubOcrFps").value="4";document.getElementById("dubOcrFps").dispatchEvent(new Event("change"))');
      await until('window.eraser.dubbing.state().then(p=>p.ocrSettings.fps===4 && document.getElementById("dubFeedback").dataset.kind==="success")',"save precision mode");
      await screenshot("20-visual-subtitle-region.png");
      await execute('document.getElementById("dubOcr").click()');
      await until('document.getElementById("dubStatus").textContent.includes("画面字幕识别完成") && document.querySelectorAll("#dubCues .dub-cue").length===1 && document.querySelector(".dub-badge").textContent==="原文待核对"',"visual subtitles recognition and uncertainty badge");
      assert.equal(await execute('document.getElementById("dubTranslate").disabled'),true);
      await execute('document.querySelector("[data-dub-filter=ocr]").click()');
      assert.equal(await execute('document.querySelectorAll("#dubCues .dub-cue").length'),1);
      await screenshot("21-visual-subtitle-review.png");
      await execute('Array.from(document.querySelectorAll(".dub-ocr-cue button")).find(b=>b.textContent==="确认原文").click()');
      await until('!document.getElementById("dubTranslate").disabled && document.getElementById("dubStatus").textContent.includes("原文已确认")',"OCR confirmation unlocks translation");
      await execute('document.querySelector("[data-dub-filter=all]").click()');
      await execute('document.getElementById("dubTranslate").click()');
      await until('document.querySelectorAll("#dubCues textarea")[1]?.value==="画面测试字幕" && document.getElementById("dubStatus").textContent.includes("翻译完成")',"recognized subtitles enter existing translation pipeline");
      await execute('document.getElementById("dubOcrReset").click()');
      await until('document.getElementById("dubOcrHint").textContent.includes("底部 35%") && document.getElementById("dubFeedback").dataset.kind==="success"',"restore default OCR region");
      assert.equal(await execute('document.getElementById("dubSourceLanguage").value'),"auto");
      assert.equal(await execute('document.getElementById("dubSourceLanguage").disabled'),false);
      await execute('document.getElementById("dubRecognize").click()');
      await until('document.getElementById("dubSpeechLanguageStatus").textContent.includes("英语、越南语") && document.getElementById("dubStatus").textContent.includes("原声识别完成")',"automatic recognition displays detected languages");
      await execute('document.getElementById("dubSourceLanguage").value="th-TH";document.getElementById("dubSourceLanguage").dispatchEvent(new Event("change"))');
      await until('document.getElementById("dubSpeechLanguageStatus").textContent.includes("重新识别后生效") && document.getElementById("dubFeedback").dataset.kind==="success"',"source language hint saved without deleting existing captions");
      await execute('document.getElementById("dubRecognize").click()');
      await until('document.getElementById("dubSpeechLanguageStatus").dataset.kind==="warning" && document.getElementById("dubSpeechLanguageStatus").textContent.includes("检测语种与所选语言提示不同") && document.getElementById("dubFeedback").dataset.kind==="warning" && document.getElementById("dubStatus").textContent.includes("与指定语种不同")',"manual recognition exposes actual language mismatch");
      await screenshot("22-source-language.png");
      await execute('Array.from(document.querySelectorAll("#dubTasks button")).find(b=>b.textContent.includes("source.mp4")).click()');
      await until('document.getElementById("dubSource").textContent.includes("source.mp4") && document.getElementById("dubSourceLanguage").value==="auto"',"switch task restores independent source language");
      await execute('Array.from(document.querySelectorAll("#dubTasks button")).find(b=>b.textContent.includes("second-dubbing-fixture")).click()');
      await until('document.getElementById("dubSourceLanguage").value==="th-TH" && document.getElementById("dubSpeechLanguageStatus").dataset.kind==="warning"',"switch back restores saved source hint and recognition result");
      const mode=async value=>{
        if(value==="translate")await execute('document.querySelector("[data-page=dubbing]").click()');
        else {
          if(await execute('document.getElementById("voiceModes").hidden'))await execute('document.querySelector("[data-page=tts]").click()');
          await execute(`document.querySelector("[data-voice-mode=${value}]").click()`);
        }
        await until(`!document.getElementById("dubbingView").hidden && document.getElementById("voiceModes").hidden===${value==="translate"} && document.querySelector("[data-page=${value==="translate"?"dubbing":"tts"}]").getAttribute("aria-current")==="page" && document.getElementById("dubScript").hidden===${value!=="custom"} && !document.getElementById("dubPick").disabled`,"switch "+value);
      };
      await mode("original");
      assert.equal(await execute('document.querySelectorAll("#dubSteps li:not([hidden])").length===3 && !document.querySelector("[data-dub-review]") && !document.getElementById("dubGenerate").disabled'),true);
      await execute('document.getElementById("dubGenerate").click()');
      await until('document.querySelector("[data-dub-listen]")?.disabled===false && !document.getElementById("dubPick").disabled',"original voice from recognition");
      await mode("custom");
      await screenshot("27-custom-input.png");
      await execute('document.getElementById("scriptText").value="测试商品";document.getElementById("scriptAdd").click()');
      await until('document.querySelector("#dubCues textarea")?.value==="测试商品" && !document.getElementById("dubGenerate").disabled',"custom script");
      await execute('document.getElementById("stageGo").click()');
      assert.equal(await execute('document.getElementById("dubGenerate").hidden'),false);
      await execute('document.getElementById("dubGenerate").click()');
      await until('!document.getElementById("dubPreview").disabled',"custom synthesis");
      await screenshot("26-custom-dubbing.png");
      await execute('document.getElementById("stageGo").click()');
      assert.equal(await execute('document.getElementById("dubOriginalVolume").offsetWidth>0 && !document.getElementById("dubOriginalVolume").disabled'),true);
      await execute('document.getElementById("dubOriginalVolume").value="20";document.getElementById("dubOriginalVolume").dispatchEvent(new Event("change"))');
      await until('document.getElementById("dubStatus").textContent.includes("原声设置已保存")',"original audio volume");
      await screenshot("28-custom-export.png");
      await execute('document.querySelector("[data-page=home]").click()');
      await until('Array.from(document.querySelectorAll("#studioRecent button")).some(b=>b.textContent.includes("second-dubbing-fixture")&&b.textContent.includes("字幕配音"))',"custom recent entry");
      await execute('Array.from(document.querySelectorAll("#studioRecent button")).find(b=>b.textContent.includes("second-dubbing-fixture")).click()');
      await until('window.toolbox.mode==="tts" && !document.getElementById("dubScript").hidden && document.querySelector("#dubCues textarea")?.value==="测试商品"',"recent opens custom");
      await mode("original");
      await until('document.querySelector("[data-dub-listen]")?.disabled===false',"original audio retained");
      await mode("custom");
      await until('document.querySelector("[data-dub-listen]")?.disabled===false && document.getElementById("dubOriginalVolume").value==="20"',"custom audio and volume retained");
      await mode("translate");
      assert.equal(await execute('!document.getElementById("dubMode") && document.querySelectorAll("#dubSteps li:not([hidden])").length===5'),true);
      await execute('document.getElementById("settingsBtn").click()');
      await until('!document.getElementById("clearMediaCache").disabled',"temporary audio is available");
      await execute('document.getElementById("clearMediaCache").click()');
      await until('document.getElementById("mediaCacheStatus").textContent.includes("已清理") && document.getElementById("clearMediaCache").disabled',"remove disposable files only");
      assert.ok(fs.statSync(videoOutput).size>0);
      assert.equal(await execute('window.eraser.dubbing.list().then(result=>result.projects.find(task=>task.name==="source.mp4").generated)'),2);
      await execute('document.getElementById("settingsBtn").click();Array.from(document.querySelectorAll("#dubTasks button")).find(b=>b.textContent.includes("source.mp4")).click()');
      await until('document.getElementById("dubSource").textContent.includes("source.mp4") && document.querySelector("[data-dub-back]")',"open translated source for phase-three controls");
      const languageRoot=await execute('window.eraser.dubbing.state().then(p=>p.id)');
      await execute('document.querySelector("[data-dub-back]").click()');
      await until('document.getElementById("dubCues").textContent.includes("本地模拟回译")',"show reference-only back translation");
      await execute('document.getElementById("dubGlossary").value="Hello=Test";document.getElementById("dubSaveGlossary").click()');
      await until('window.eraser.dubbing.state().then(p=>p.glossary==="Hello=Test")',"persist current-language glossary");
      await execute('document.getElementById("dubLocale").value="vi-VN";document.getElementById("dubLocale").dispatchEvent(new Event("change"));document.getElementById("dubTranslate").click()');
      await until('window.eraser.dubbing.state().then(p=>p.locale==="vi-VN"&&p.cues.length===2&&p.cues.every(c=>!c.translated&&!c.audio)) && document.getElementById("dubStatus").textContent.includes("已切换语言版本")',"reuse source cues in isolated language version");
      assert.equal(await execute('document.getElementById("dubGlossary").value'),"");
      await execute('document.getElementById("dubBurn").checked=true;document.getElementById("dubBurn").dispatchEvent(new Event("change"))');
      await until('window.eraser.dubbing.state().then(p=>p.renderSettings?.burn===true)',"persist optional MP4 caption burn");
      await execute('document.getElementById("dubLocale").value="th-TH";document.getElementById("dubLocale").dispatchEvent(new Event("change"));document.getElementById("dubTranslate").click()');
      await until(`window.eraser.dubbing.state().then(p=>p.id===${JSON.stringify(languageRoot)}&&p.cues.every(c=>c.translated&&c.audio)) && document.getElementById("dubStatus").textContent.includes("已切换语言版本")`,"switch back without overwriting translation or voice");
      assert.equal(await execute('document.getElementById("dubBurn").checked'),false);
    }
    return {passed:true,scope:"central settings, video workbench and native MP4 drop, TTS offline voices and SRT select all"+(fs.existsSync(videoFixture)?", visual subtitles, language recognition, stale translations and voices, original and custom modes, MP4 export, home summary and temporary audio cleanup":"")};
  }
  await execute('document.querySelector("#ttsView .toolbox-back").click();');
  await execute('document.querySelector("[data-open-tool=subtitle]").click();');
  win.focus();
  await until(
    '!document.getElementById("subtitleView").hidden',
    "open subtitle tool from home",
  );
  await execute(
    'window.smokeErrors = []; window.addEventListener("error", event => window.smokeErrors.push(event.message));',
  );
  assert.equal(
    await execute(
      '!/火山|费用|计费|AI MediaKit|¥/.test(document.body.innerText + Array.from(document.querySelectorAll("[placeholder]")).map(element => element.placeholder).join(" "))',
    ),
    true,
  );
  await execute(`window.importLoadingSeen = false; window.previewLoadingSeen = false; new MutationObserver(() => {
    if (!document.getElementById('importLoading').hidden) window.importLoadingSeen = true;
    if (!document.getElementById('previewLoading').hidden) window.previewLoadingSeen = true;
  }).observe(document.getElementById('previewStage'), { attributes: true, subtree: true, attributeFilter: ['hidden'] });`);
  // Never use the network or paid service in this smoke test.
  const submits = [];
  let denyKeyCheck = false;
  let queries = 0;
  engine.client = {
    json: async route => {
      assert.equal(route, "/api/v1/tools-sync/request-media-upload-url");
      if (denyKeyCheck) throw new Error("测试验证失败");
      return { success: true };
    },
    upload: async (_file, progress) => {
      progress(50, 100);
      await sleep(3500);
      return "mediakit://smoke-video";
    },
    submit: async (body) => {
      submits.push(structuredClone(body));
      return { task_id: "smoke-cloud-task" };
    },
    submitEnhance: async (route, body) => {
      submits.push({ route, ...structuredClone(body) });
      return { task_id: "smoke-enhance-task" };
    },
    query: async () => {
      queries++;
      if (queries === 1) return { status: "running" };
      return {
        status: "completed",
        created_at: 100,
        finished_at: 142,
        result: { video_url: "https://example.invalid/smoke-output.mp4" },
      };
    },
    download: async (_url, destination, progress) => {
      fs.copyFileSync(fixture, destination);
      progress(100, 100);
    },
  };
  engine.pollMs = 50;
  store.data.settings.outputDir = path.join(output, "output");
  engine.commit();
  await screenshot("01-empty-light.png");
  await execute('document.getElementById("settingsBtn").click();');
  await until(
    'document.getElementById("settingsDialog").open',
    "settings dialog",
  );
  await execute(
    `document.getElementById('apiKeyInput').value = 'smoke-placeholder-key'; document.getElementById('settingsForm').requestSubmit();`,
  );
  await until(
    'document.getElementById("videoKeyStatus").dataset.kind==="success" && document.getElementById("keyStatus").classList.contains("ready") && !document.getElementById("apiKeyInput").value',
    "encrypted settings save",
  );
  assert.equal(safeStorage.isEncryptionAvailable(), true);
  const credentialFile = path.join(
    path.dirname(store.file),
    "credentials.json",
  );
  assert.equal(
    fs.readFileSync(credentialFile, "utf8").includes("smoke-placeholder-key"),
    false,
  );
  const credentials = JSON.parse(fs.readFileSync(credentialFile, "utf8"));
  assert.equal(
    safeStorage.decryptString(Buffer.from(credentials.encrypted, "base64")),
    "smoke-placeholder-key",
  );
  denyKeyCheck = true;
  await execute('document.getElementById("apiKeyInput").value="invalid-test-setting";document.getElementById("videoKeyTest").click()');
  await until('document.getElementById("videoKeyStatus").dataset.kind==="error" && document.getElementById("mediaCacheStatus").textContent.length>0', "reject failed key and show cache summary");
  assert.ok(JSON.parse(fs.readFileSync(credentialFile, "utf8")).encrypted === credentials.encrypted);
  denyKeyCheck = false;
  await execute('document.querySelector("#settingsDialog .close-dialog").click()');
  await until('!document.getElementById("settingsDialog").open && window.toolbox.mode==="subtitle"', "return to subtitle tool after key check");
  win.focus();
  await execute('new Promise(resolve=>requestAnimationFrame(()=>resolve(true)))');
  const draggedFixture = path.join(output, "拖入测试 video.mp4");
  const invalidFixture = path.join(output, "invalid-input.txt");
  fs.copyFileSync(fixture, draggedFixture);
  fs.writeFileSync(invalidFixture, "unsupported file");
  win.webContents.debugger.attach("1.3");
  async function dropFiles(files, target = "previewStage") {
    const point = await execute(
      `(() => { const rect = document.getElementById(${JSON.stringify(target)}).getBoundingClientRect(); return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }; })()`,
    );
    const data = { items: [], files, dragOperationsMask: 1 };
    for (const type of ["dragEnter", "dragOver", "drop"])
      await win.webContents.debugger.sendCommand("Input.dispatchDragEvent", {
        type,
        ...point,
        data,
      });
  }
  await dropFiles([invalidFixture]);
  await until(
    '!document.getElementById("toast").hidden && document.getElementById("toast").textContent.includes("请选择")',
    "invalid dropped file error",
  );
  assert.equal(engine.tasks.length, 0);
  await dropFiles([draggedFixture]);
  await until(
    'document.getElementById("taskCount").textContent === "1"',
    "native file drag through preload bridge",
  );
  const task = engine.tasks[0];
  assert.equal(task.source.path, draggedFixture);
  await until(
    'document.getElementById("video").videoWidth === 1280',
    "local video metadata",
  );
  await until(
    `document.getElementById('videoMeta').textContent.includes('1280 × 720')`,
    "persisted video metadata",
  );
  assert.equal(task.width, 1280);
  assert.equal(task.height, 720);
  await until(
    'document.getElementById("previewLoading").hidden && document.getElementById("importLoading").hidden',
    "import and preview loading completion",
  );
  assert.equal(
    await execute("window.importLoadingSeen && window.previewLoadingSeen"),
    true,
  );
  await execute(
    'document.getElementById("previewStage").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));',
  );
  await until(
    'document.getElementById("comparisonDialog").open && document.getElementById("compareOriginal").videoWidth === 1280 && document.getElementById("comparisonDivider").hidden',
    "single original large preview",
  );
  await execute('document.getElementById("closeComparisonBtn").click();');
  await until(
    '!document.getElementById("compareOriginal").getAttribute("src")',
    "single preview cleanup",
  );
  await execute('document.getElementById("regionModeBtn").click();');
  await until(
    'document.getElementById("selectionOverlay").classList.contains("drawing-enabled")',
    "manual rectangle mode",
  );
  assert.equal(task.options.mode, "Subtitle");
  await execute(
    `document.getElementById('processingMode').value = 'Text'; document.getElementById('processingMode').dispatchEvent(new Event('change'));`,
  );
  await until(
    'document.getElementById("processingModeHelp").textContent.includes("全画面")',
    "independent full-frame text mode",
  );
  const rect = await execute(`(() => {
    const frame = document.getElementById('videoFrame').getBoundingClientRect();
    const scale = Math.min(frame.width / 1280, frame.height / 720);
    const width = 1280 * scale, height = 720 * scale;
    const left = frame.left + (frame.width - width) / 2;
    const top = frame.top + (frame.height - height) / 2;
    return { x1: Math.round(left + width * .1), y1: Math.round(top + height * .78), x2: Math.round(left + width * .9), y2: Math.round(top + height * .93) };
  })()`);
  function drawRegion(bounds) {
    win.webContents.sendInputEvent({
      type: "mouseDown",
      button: "left",
      x: bounds.x1,
      y: bounds.y1,
      clickCount: 1,
    });
    win.webContents.sendInputEvent({
      type: "mouseMove",
      x: bounds.x2,
      y: bounds.y2,
      movementX: bounds.x2 - bounds.x1,
      movementY: bounds.y2 - bounds.y1,
    });
    win.webContents.sendInputEvent({
      type: "mouseUp",
      button: "left",
      x: bounds.x2,
      y: bounds.y2,
      clickCount: 1,
    });
  }
  drawRegion(rect);
  await until(
    'document.getElementById("clearRectBtn").hidden === false',
    "rectangle persistence",
  );
  assert.ok(Math.abs(task.options.rects[0].top_left_x - 0.1) < 0.01);
  assert.ok(Math.abs(task.options.rects[0].top_left_y - 0.78) < 0.01);
  const secondRect = {
    x1: rect.x1 + 40,
    x2: rect.x2 - 50,
    y1: rect.y1 - Math.round((rect.y2 - rect.y1) * 2.6),
    y2: rect.y1 - Math.round(rect.y2 - rect.y1),
  };
  drawRegion(secondRect);
  await until(
    'document.querySelectorAll("[data-region]").length === 2',
    "multiple regions",
  );
  await execute(`document.querySelector('[data-region="0"]').click();`);
  drawRegion({ ...rect, x1: rect.x1 + 20 });
  await until(
    'document.querySelector(".region-item.active") !== null',
    "selected region redraw",
  );
  await sleep(150);
  assert.equal(task.options.rects.length, 2);
  assert.ok(task.options.rects[0].top_left_x > 0.11);
  await execute(`document.querySelector('[data-delete-region="1"]').click();`);
  await until(
    'document.querySelectorAll("[data-region]").length === 1',
    "delete region",
  );
  await execute('document.getElementById("addRectBtn").click();');
  drawRegion(secondRect);
  await until(
    'document.querySelectorAll("[data-region]").length === 2',
    "add region after removal",
  );
  await execute(
    `document.getElementById('processingMode').value = 'Subtitle'; document.getElementById('processingMode').dispatchEvent(new Event('change'));`,
  );
  await until(
    '!document.getElementById("customFilterEnabled").disabled',
    "subtitle-only controls",
  );
  await until('!document.getElementById("regionWarning").hidden && document.querySelector("#selectionOverlay rect[pointer-events=none]") && document.getElementById("regionList").textContent.includes("仅下半部分有效")', "mask excluded upper area");
  const beforeModeSwitch = structuredClone(task.options.rects);
  await execute('document.getElementById("switchTextMode").click()');
  await until('document.getElementById("processingMode").value==="Text" && document.getElementById("regionWarning").hidden && !document.querySelector("#selectionOverlay rect[pointer-events=none]")', "switch to text without mask");
  assert.deepEqual(task.options.rects, beforeModeSwitch);
  await execute('document.getElementById("processingMode").value="Subtitle";document.getElementById("processingMode").dispatchEvent(new Event("change"))');
  await until('!document.getElementById("customFilterEnabled").disabled', "restore subtitle mode");
  await execute(
    'document.getElementById("advancedOptions").open = true; document.getElementById("customFilterEnabled").click();',
  );
  await until(
    '!document.getElementById("subtitleFilterFields").hidden',
    "custom subtitle filter",
  );
  await execute(
    `document.getElementById('maxTextHeight').value = 15; document.getElementById('maxTextHeight').dispatchEvent(new Event('change'));`,
  );
  await until(
    'document.getElementById("maxTextHeight").value === "15"',
    "custom maximum height",
  );
  await sleep(100);
  assert.equal(task.options.subtitleFilter.max_text_height_ratio, 0.15);
  await execute('document.getElementById("resetFilterBtn").click();');
  await until(
    'document.getElementById("subtitleFilterFields").hidden',
    "restore algorithm defaults",
  );
  await execute('document.getElementById("customFilterEnabled").click();');
  await until(
    '!document.getElementById("subtitleFilterFields").hidden',
    "enable subtitle filter again",
  );
  await execute(
    `document.getElementById('maxTextHeight').value = 15; document.getElementById('maxTextHeight').dispatchEvent(new Event('change'));`,
  );
  await sleep(150);
  await execute('document.getElementById("timeRangesBtn").click();');
  await until(
    'document.getElementById("timeRangesDialog").open && document.getElementById("rangeVideo").videoWidth === 1280',
    "time range editor preview",
  );
  await execute(
    `document.getElementById('timeRangeMode').value = 'selected'; document.getElementById('timeRangeMode').dispatchEvent(new Event('change')); document.getElementById('addTimeRangeBtn').click();`,
  );
  await execute(
    `document.querySelector('[data-time="start"]').value = 1; document.querySelector('[data-time="end"]').value = 0.5; document.getElementById('timeRangesForm').requestSubmit();`,
  );
  await until(
    'document.getElementById("timeRangeError").textContent.includes("有效时间段")',
    "invalid time range feedback",
  );
  await execute('document.getElementById("rangeVideo").currentTime = .25;');
  await until(
    'Math.abs(document.getElementById("rangeVideo").currentTime - .25) < .01 && !document.getElementById("rangeVideo").seeking && document.getElementById("rangeVideo").readyState >= 2',
    "seek time range preview",
  );
  await execute(
    `document.querySelector('.time-range-row .text-button').click(); document.querySelector('[data-time="end"]').value = 1.5;`,
  );
  await screenshot("10-time-ranges.png");
  await execute('document.getElementById("timeRangesForm").requestSubmit();');
  await until(
    '!document.getElementById("timeRangesDialog").open && document.getElementById("timeRangesSummary").textContent.includes("仅处理 1")',
    "save time ranges",
  );
  assert.deepEqual(task.options.timeFilter, {
    mode: "selected",
    segments: [{ start: 0.25, end: 1.5 }],
  });
  await until(
    '!document.getElementById("rangeVideo").getAttribute("src")',
    "time range preview cleanup",
  );
  await execute(
    'document.getElementById("advancedOptions").open = false; document.querySelector(".settings-scroll").scrollTop = 0;',
  );
  await execute(
    `document.getElementById('modelVersion').value = 'v5.6'; document.getElementById('modelVersion').dispatchEvent(new Event('change'));`,
  );
  await until(
    'document.getElementById("modelVersion").value === "v5.6"',
    "algorithm selection",
  );
  await until(
    'document.getElementById("toast").hidden',
    "saved notice dismissal",
  );
  await screenshot("02-region-light.png");
  await execute('document.getElementById("queueOpen").click()');
  await until('document.getElementById("queueDialog").open && document.getElementById("limitUpload").value==="2"',"queue defaults");
  await execute('document.getElementById("limitDownload").value="1";document.getElementById("saveLimits").click()');
  await until('document.getElementById("queueNotice").textContent.includes("已保存")',"queue save");
  await execute('document.getElementById("queueClose").click()');
  const [copyTarget] = engine.addFiles([fixture], "subtitle");
  await until('document.querySelectorAll("[data-check-task]").length===2',"add a destination for copying regions");
  await execute('document.getElementById("subtitleSelectAll").click()');
  await until('!document.getElementById("copyRegionsBtn").disabled && document.getElementById("subtitleBatchCount").textContent.includes("2")',"enable region copy on select all");
  await execute('window.confirm=()=>true;document.getElementById("copyRegionsBtn").click()');
  await until('document.getElementById("toast").textContent.includes("已复制到 1 个视频")',"copy regions to other selected videos");
  assert.deepEqual(copyTarget.options.rects,task.options.rects);
  await execute('document.getElementById("subtitleSelectAll").click();document.querySelectorAll("[data-remove]")[1].click()');
  await until('document.querySelectorAll("[data-check-task]").length===1 && !document.getElementById("startBtn").disabled',"remove the extra fixture");
  await execute('document.getElementById("startBtn").click();');
  await until(
    '/^已耗时 [1-9][0-9]*秒$/.test(document.getElementById("elapsedTime").textContent)',
    "live elapsed time while uploading",
  );
  await execute('document.getElementById("startBtn").click()');
  await until('document.getElementById("queueDialog").open && document.getElementById("queueRows").textContent.includes("停止上传")',"manage current upload");
  await execute('document.querySelector("#queueRows button").click()');
  await until('document.getElementById("queueNotice").textContent.includes("上传已停止")',"stop upload via queue");
  assert.equal(task.state,"draft");
  assert.equal(submits.length,0);
  await execute('document.getElementById("queueClose").click();document.getElementById("startBtn").click()');
  const deadline = Date.now() + 15000;
  while (task.state !== "completed" && Date.now() < deadline) await sleep(100);
  if (task.state !== "completed") {
    await screenshot("failure-after-start.png");
    const details = await execute(
      `({ toast: document.getElementById('toast').textContent, errors: window.smokeErrors })`,
    );
    throw new Error(
      `Start flow failed: ${JSON.stringify({ taskState: task.state, ...details })}`,
    );
  }
  assert.equal(task.state, "completed");
  const elapsed = await execute(
    'document.getElementById("elapsedTime").textContent',
  );
  assert.match(elapsed, /^总耗时 \d+秒$/);
  await sleep(1100);
  assert.equal(
    await execute('document.getElementById("elapsedTime").textContent'),
    elapsed,
  );
  assert.equal(submits.length, 1);
  assert.equal(submits[0].mode, "Subtitle");
  assert.equal(submits[0].erase_ratio_location.length, 2);
  assert.deepEqual(submits[0].time_segment_filter, {
    mode: "selected",
    segments: [{ start_time: 0.25, end_time: 1.5 }],
  });
  assert.equal(submits[0].subtitle_filter.max_text_height_ratio, 0.15);
  await until(
    'document.getElementById("cloudElapsedTime").textContent === "云端任务耗时 42秒"',
    "cloud task duration",
  );
  assert.equal(submits[0].model_version, "v5.6");
  assert.equal(fs.statSync(task.outputPath).size, fs.statSync(fixture).size);
  await execute('document.getElementById("outputTab").click();');
  await until(
    'document.getElementById("video").currentSrc.includes("/output") && document.getElementById("video").videoWidth === 1280',
    "output preview",
  );
  await screenshot("03-result-light.png");
  await execute(
    'document.getElementById("previewStage").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));',
  );
  await until(
    'document.getElementById("comparisonDialog").open && document.getElementById("compareOriginal").videoWidth === 1280 && document.getElementById("compareResult").videoWidth === 1280',
    "double-click video comparison",
  );
  assert.equal(
    await execute(
      'document.getElementById("comparisonDivider").getAttribute("aria-valuenow")',
    ),
    "50",
  );
  assert.equal(
    await execute('document.getElementById("compareResult").muted'),
    true,
  );
  const line = await execute(
    `(() => { const rect = document.getElementById('comparisonStage').getBoundingClientRect(); return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2), target: Math.round(rect.left + rect.width * .7) }; })()`,
  );
  win.webContents.sendInputEvent({
    type: "mouseDown",
    button: "left",
    x: line.x,
    y: line.y,
    clickCount: 1,
  });
  win.webContents.sendInputEvent({
    type: "mouseMove",
    x: line.target,
    y: line.y,
  });
  win.webContents.sendInputEvent({
    type: "mouseUp",
    button: "left",
    x: line.target,
    y: line.y,
    clickCount: 1,
  });
  await until(
    'Number(document.getElementById("comparisonDivider").getAttribute("aria-valuenow")) >= 69',
    "comparison divider drag",
  );
  await screenshot("07-video-comparison.png");
  await execute('document.getElementById("comparePlayBtn").click();');
  await until(
    'document.getElementById("compareOriginal").currentTime > .15 && document.getElementById("compareResult").currentTime > .15',
    "synchronized playback",
  );
  const drift = await execute(
    'Math.abs(document.getElementById("compareOriginal").currentTime - document.getElementById("compareResult").currentTime)',
  );
  assert.ok(drift < 0.15);
  await execute(
    'document.getElementById("comparePlayBtn").click(); document.getElementById("compareSeek").value = 500; document.getElementById("compareSeek").dispatchEvent(new Event("input"));',
  );
  await until(
    'Math.abs(document.getElementById("compareOriginal").currentTime - 1) < .1 && Math.abs(document.getElementById("compareResult").currentTime - 1) < .1',
    "synchronized seek",
  );
  await execute('document.getElementById("closeComparisonBtn").focus();');
  await win.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
  });
  await win.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
  });
  await until(
    '!document.getElementById("comparisonDialog").open && !document.getElementById("compareOriginal").getAttribute("src")',
    "comparison escape cleanup",
  );
  await execute('document.getElementById("playBtn").click();');
  await until(
    'document.getElementById("video").currentTime > .1',
    "video playback",
  );
  await execute(
    'document.getElementById("playBtn").click(); document.getElementById("themeBtn").click();',
  );
  await until(
    'document.documentElement.dataset.theme === "dark"',
    "dark theme",
  );
  await screenshot("04-result-dark.png");
  win.setContentSize(1100, 740);
  await sleep(300);
  const bounds = await execute(`(() => {
    const button = document.getElementById('startBtn').getBoundingClientRect();
    return { horizontalOverflow: document.documentElement.scrollWidth > innerWidth, stageHeight: document.getElementById('previewStage').clientHeight, startVisible: button.bottom <= innerHeight };
  })()`);
  assert.equal(bounds.horizontalOverflow, false);
  assert.ok(bounds.stageHeight > 200);
  assert.equal(bounds.startVisible, true);
  await screenshot("05-compact-dark.png");
  await execute(
    'document.getElementById("settingsBtn").click(); document.getElementById("checkUpdateBtn").click();',
  );
  await until(
    `document.getElementById("updateDialog").open && !document.getElementById("updateActionBtn").hidden && document.getElementById("updateStatus").textContent.includes(${JSON.stringify(updateVersion)})`,
    "update check UI",
  );
  const notesScroll = await execute('const box=document.getElementById("updateNotes");box.scrollTop=30;box.scrollTop');
  assert.ok(notesScroll>0);
  await execute('document.getElementById("updateActionBtn").click();');
  await until(
    'document.getElementById("updateActionBtn").textContent.includes("重启并安装")',
    "verified update download UI",
  );
  assert.equal(updates.getState().phase, "downloaded");
  assert.equal(await execute('document.getElementById("updateNotes").scrollTop'),notesScroll);
  await screenshot("08-update-settings.png");
  await execute('document.getElementById("updateActionBtn").click();');
  await until(
    'document.getElementById("updateStatus").textContent.includes("安装未能启动")',
    "installer failure recovery UI",
  );
  assert.equal(engine.suspended, false);
  await execute(
    'document.querySelector("#updateDialog .close-dialog").click();',
  );
  await execute(
    'document.querySelector("#settingsDialog .close-dialog").click();',
  );
  await execute('document.getElementById("enhanceCompleted").click();');
  await until(
    '!document.getElementById("enhanceView").hidden && document.querySelectorAll("[data-job]").length === 1',
    "enhance completed subtitle result",
  );
  await until(
    'document.getElementById("enhanceVideo").videoWidth === 1280',
    "enhancement source preview",
  );
  await execute(
    `document.getElementById('enhanceVersion').value = 'professional'; document.getElementById('enhanceVersion').dispatchEvent(new Event('change'));`,
  );
  await until(
    'Boolean(document.querySelector("#enhanceFields [name=bit_depth]"))',
    "professional enhancement controls",
  );
  await execute(
    `const resolutionField = document.querySelector('#enhanceFields [name=resolution]'); resolutionField.value = '1080p'; resolutionField.dispatchEvent(new Event('change')); const depthField = document.querySelector('#enhanceFields [name=bit_depth]'); depthField.value = '10'; depthField.dispatchEvent(new Event('change')); const codecField = document.querySelector('#enhanceFields [name=codec]'); codecField.value = 'h265'; codecField.dispatchEvent(new Event('change'));`,
  );
  await screenshot("12-enhance-workspace.png");
  await execute('document.getElementById("enhanceStart").click();');
  const qualityTask = engine.tasks.find((item) => item.kind === "enhance");
  const qualityDeadline = Date.now() + 15000;
  while (qualityTask.state !== "completed" && Date.now() < qualityDeadline)
    await sleep(100);
  assert.equal(qualityTask.state, "completed", qualityTask.error);
  assert.equal(submits[1].route, "enhance-video");
  assert.equal(submits[1].tool_version, "professional");
  assert.equal(submits[1].codec, "h265");
  assert.equal(submits[1].bit_depth, 10);
  await until(
    '!document.getElementById("enhanceCompare").disabled',
    "enhancement comparison available",
  );
  await execute('document.getElementById("enhanceCompare").click();');
  await until(
    'document.getElementById("comparisonDialog").open',
    "enhancement comparison",
  );
  await execute(
    'document.getElementById("closeComparisonBtn").click(); window.toolbox.open("home");',
  );
  assert.equal(
    await execute('!document.getElementById("toolHome").hidden'),
    true,
  );
  await execute(
    'document.querySelector("[data-open-tool=enhance]").click(); document.getElementById("enhanceAddURL").click();',
  );
  await execute(
    `document.getElementById('enhanceURL').value = 'ftp://example.com/file.mp4'; document.getElementById('enhanceURLForm').requestSubmit();`,
  );
  await until(
    'document.getElementById("enhanceURLError").textContent.length > 0',
    "invalid enhancement URL feedback",
  );
  await execute('document.getElementById("cancelEnhanceURL").click();');
  await dropFiles([draggedFixture], "enhanceVideo");
  await until(
    'document.querySelectorAll("[data-job]").length === 2',
    "native file drop into enhancement tool",
  );
  assert.equal(
    engine.tasks.filter((item) => item.kind === "enhance").length,
    2,
  );
  await execute('document.querySelectorAll("[data-job]")[1].click();document.getElementById("enhancePreset").value="quick";document.getElementById("enhancePreset").dispatchEvent(new Event("change"));document.querySelectorAll("[data-job]")[0].click();document.querySelectorAll("[data-job]")[1].click()');
  await until('document.getElementById("enhanceVersion").value==="fast" && document.getElementById("enhanceDraftHint").textContent.includes("尚未保存") && document.getElementById("enhanceSpecs").textContent.includes("1080P")', "restore unsaved enhancement preset after switching tasks");
  await execute('window.confirm=()=>true;document.getElementById("enhanceSelectAll").click();document.getElementById("enhanceApplyBatch").click()');
  await until('!document.getElementById("enhanceApplyBatch").disabled && document.getElementById("enhanceDraftHint").textContent.includes("已保存")', "apply only to selected drafts");
  assert.equal(engine.tasks.find(item=>item.kind==="enhance" && item.state==="draft").options.version,"fast");
  assert.equal(qualityTask.options.version,"professional");
  await execute('document.querySelectorAll("[data-remove-job]")[1].click();');
  await until(
    'document.querySelectorAll("[data-job]").length === 1 && document.getElementById("enhanceVersion").value === "professional" && document.querySelector("[name=bit_depth]").value === "10"',
    "restore remaining task settings after removal",
  );
  const srtFixture = path.join(output, "拖入字幕.srt");
  fs.writeFileSync(srtFixture, "1\n00:00:00,000 --> 00:00:02,000\nHello world\n\n2\n00:00:02,000 --> 00:00:04,000\nGoodbye world\n");
  await execute('window.toolbox.open("tts")');
  await sleep(150);
  await dropFiles([srtFixture], "ttsDropZone");
  await until('document.getElementById("ttsCues").textContent.includes("Hello world")', "native SRT file drop");
  await execute('document.getElementById("ttsSelectAll").click();');
  assert.equal(await execute('document.getElementById("ttsText").value'),"Hello world Goodbye world");
  assert.equal(await execute('document.getElementById("ttsSelectAll").textContent'),"取消全选");
  await execute('document.getElementById("ttsSelectAll").click();');
  assert.equal(await execute('document.getElementById("ttsText").value'),"");
  const errors = await execute("window.smokeErrors");
  assert.deepEqual(errors, []);
  const saved = JSON.parse(fs.readFileSync(store.file, "utf8"));
  assert.equal(
    saved.tasks.find((item) => item.id === task.id).taskId,
    "smoke-cloud-task",
  );
  assert.equal(saved.settings.theme, "dark");
  assert.equal(saved.tasks[0].startedAt, task.startedAt);
  assert.equal(saved.tasks[0].completedAt, task.completedAt);
  assert.deepEqual(saved.tasks[0].options, task.options);
  await win.loadFile(path.resolve(__dirname, "../ui/index.html"));
  await until(
    'document.querySelectorAll("[data-region]").length === 2 && document.getElementById("cloudElapsedTime").textContent.includes("42秒")',
    "restored task options after renderer restart",
  );
  await execute('document.querySelector("[data-page=product]").click()');
  await until('!document.getElementById("productView").hidden && document.getElementById("productExport").disabled',"open video-only product workspace");
  const python=process.env.SUBTITLE_PRODUCT_PYTHON||"python";
  const media=process.env.SUBTITLE_TEST_FFMPEG_DIR||path.resolve(__dirname,"../../Infinite-Canvas-main/tools/ffmpeg");
  const ffmpeg=path.join(media,"ffmpeg.exe");
  const cp=require("node:child_process");
  let productExportVerified=false;
  if(fs.existsSync(ffmpeg)&&cp.spawnSync(python,["-c","import cv2, numpy"],{windowsHide:true}).status===0){
    const {dialog}=require("electron"), openDialog=dialog.showOpenDialog, saveDialog=dialog.showSaveDialog;
    const stamp=Date.now(), productSource=path.join(output,"商品样片-"+stamp+".mp4"), productOut=path.join(output,"商品透明测试-"+stamp+".webm");
    cp.execFileSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i","color=c=tan:s=160x96:r=12,drawbox=x=32:y=25:w=48:h=42:color=red:t=fill","-t","1","-c:v","libx264","-pix_fmt","yuv420p",productSource],{windowsHide:true});
    const productSecond=path.join(output,"另一商品-"+stamp+".mp4");
    fs.copyFileSync(productSource,productSecond);
    fs.utimesSync(productSecond,1700000000,1700000000);
    dialog.showOpenDialog=async()=>({filePaths:[productSource,productSecond]});
    dialog.showSaveDialog=async()=>({filePath:productOut});
    try{
      await execute('document.getElementById("productPick").click()');
      await until('!document.getElementById("productFrameWrap").hidden && document.getElementById("productFile").textContent.includes("商品样片")',"decode and display first video frame");
      await execute('document.getElementById("productMode").value="cutout";document.getElementById("productMode").dispatchEvent(new Event("change"));for(const [name,value] of [["Left",13],["Top",15],["Right",58],["Bottom",82]]){const field=document.getElementById("product"+name);field.value=value;field.dispatchEvent(new Event("input"));}');
      assert.equal(await execute('document.getElementById("productExport").disabled'),false);
      assert.equal(await execute('document.querySelectorAll("[data-product-task]").length'),2);
      assert.equal(await execute('(() => {const [a,b,c]=Array.from(document.querySelector(".product-layout").children).map(node=>node.getBoundingClientRect());return a.right<=b.left&&b.right<=c.left;})()'),true);
      await execute('document.querySelectorAll("[data-product-task]")[1].click()');
      await until('!document.getElementById("productFrameWrap").hidden && document.getElementById("productFile").textContent.includes("另一商品")',"second video frame");
      assert.equal(await execute('document.getElementById("productMode").value==="recolor" && document.getElementById("productLeft").value==="" && document.getElementById("productExport").disabled'),true);
      await execute('document.getElementById("productTo").value="#aabbcc"; document.getElementById("productTo").dispatchEvent(new Event("input")); document.querySelectorAll("[data-product-task]")[0].click()');
      await until('!document.getElementById("productFrameWrap").hidden && !document.getElementById("productExport").disabled',"first task restores its selection");
      assert.equal(await execute('document.getElementById("productMode").value==="cutout" && document.getElementById("productLeft").value==="13" && document.getElementById("productTo").value==="#2460bc"'),true);
      await execute('document.getElementById("productPlay").click()');
      await until('document.getElementById("productVideo").currentTime>0',"play original product video");
      await execute('document.getElementById("productPreview").click()');
      await until('!document.getElementById("productEffect").hidden',"generate local first-frame preview");
      await execute('document.getElementById("productCompare").click()');
      assert.equal(await execute('document.getElementById("productEffect").hasAttribute("data-split")&&!document.getElementById("productSplit").hidden'),true);
      await screenshot("24-product-video.png");
      await execute('document.getElementById("productExport").click()');
      await until('document.getElementById("productStatus").textContent.includes("已导出") && !document.getElementById("productReveal").hidden',"export transparent video from desktop panel");
      assert.ok(fs.statSync(productOut).size>0);
      await execute('document.querySelectorAll("[data-product-task]")[1].click()');
      await until('!document.getElementById("productFrameWrap").hidden && document.getElementById("productFile").textContent.includes("另一商品")',"return to second task");
      assert.equal(await execute('document.getElementById("productReveal").hidden && document.getElementById("productTo").value==="#aabbcc"'),true);
      await execute('document.getElementById("productAll").click();document.getElementById("productBatch").click()');
      await until('document.getElementById("productImportNote").textContent.includes("需要框选")',"block incomplete batch");
      await execute('for(const [name,value] of [["Left",12],["Top",15],["Right",58],["Bottom",82]]){const field=document.getElementById("product"+name);field.value=value;field.dispatchEvent(new Event("input"));}');
      dialog.showOpenDialog=async()=>({filePaths:[output]});
      fs.utimesSync(productSecond,1700000001,1700000001);
      await execute('document.getElementById("productBatch").click()');
      await until('document.getElementById("productImportNote").textContent.includes("成功 1 · 失败 1")',"mixed batch retains successful outputs");
      fs.utimesSync(productSecond,1700000000,1700000000);
      await execute('document.getElementById("productRetry").click()');
      await until('document.getElementById("productImportNote").textContent.includes("成功 1 · 失败 0")',"retry only failed task");
      assert.ok(!fs.existsSync(path.join(output,"商品样片-"+stamp+"-透明 (2).webm")));
      await execute('const originalConfirm=window.confirm;window.confirm=()=>true;document.getElementById("productAll").click();document.getElementById("productApply").click();window.confirm=originalConfirm;document.querySelector("[data-product-task]").click()');
      await until('!document.getElementById("productFrameWrap").hidden && document.getElementById("productLeft").value==="13" && document.getElementById("productMode").value==="recolor" && document.getElementById("productTo").value==="#aabbcc"',"batch applies settings without copying region");
      await execute('document.getElementById("studioTheme").click();document.getElementById("toggleTasks").click()');
      await until('document.querySelector(".product-tasks").offsetWidth===0',"collapse product queue");
      await execute('document.getElementById("toggleTasks").click()');
      await screenshot("25-product-batch.png");
      for(const name of ["商品样片-"+stamp+"-透明.webm","另一商品-"+stamp+"-换色.mp4"])assert.ok(fs.statSync(path.join(output,name)).size>0);
      await execute('document.querySelectorAll(".product-remove")[1].click()');
      await until('document.querySelectorAll("[data-product-task]").length===1 && !document.getElementById("productReveal").hidden',"remove second task without removing first output");
      assert.ok(fs.existsSync(productSecond));
      await execute('document.getElementById("studioLogs").click()');
      await until('document.querySelector("#activityDialog[open] .log-row")!==null',"open activity log");
      await execute('document.getElementById("logTool").value="商品视频处理";document.getElementById("logLevel").value="error";document.getElementById("logLevel").dispatchEvent(new Event("change"))');
      await until('document.querySelectorAll(".log-row").length===1 && document.getElementById("logRows").textContent.includes("已变化")',"find product failure");
      await execute('document.querySelector(".log-row summary").click()');
      await screenshot("26-product-log.png");
      const clip=require("electron").clipboard,originalWrite=clip.writeText;
      let copiedLog="";
      try{
        clip.writeText=text=>{copiedLog=text;};
        await execute('document.querySelector(".log-row button").click()');
        await until('document.getElementById("logNotice").textContent.includes("详情已复制")',"copy sanitized error");
        assert.ok(copiedLog.includes("另一商品")&&!copiedLog.includes(output));
      }finally{clip.writeText=originalWrite;}
      const logFile=path.join(output,"test-log-"+stamp+".txt");
      dialog.showSaveDialog=async()=>({filePath:logFile});
      await execute('document.getElementById("logExport").click()');
      await until('document.getElementById("logNotice").textContent.includes("已导出 1 条")',"export filtered TXT");
      const logText=fs.readFileSync(logFile,"utf8");
      assert.ok(logText.includes("另一商品")&&!logText.includes(output));
      await execute('document.getElementById("logReset").click()');
      await until('document.querySelectorAll(".log-row").length>2',"restore all logs");
      await execute('document.getElementById("logSearch").value="更新商品选区";document.getElementById("logSearch").dispatchEvent(new Event("input"))');
      await until('document.querySelector(".log-row summary span")?.textContent.startsWith("更新商品选区")',"search by operation");
      await execute('document.getElementById("logReset").click()');
      await until('document.querySelectorAll(".log-row").length>2',"reset keyword");
      await execute('document.getElementById("logClose").click();document.getElementById("studioTheme").click();document.getElementById("studioLogs").click()');
      await until('document.querySelectorAll(".log-row").length>2',"dark log panel");
      await screenshot("27-activity-log.png");
      await execute('(()=>{const old=window.confirm;window.confirm=()=>true;document.getElementById("logClear").click();window.confirm=old;})()');
      await until('document.getElementById("logRows").textContent.includes("暂无符合条件")',"clear isolated activity logs");
      await execute('document.getElementById("logClose").click()');
      assert.equal(await execute('document.querySelectorAll("[data-product-task]").length'),1);
      productExportVerified=true;
    }finally{dialog.showOpenDialog=openDialog;dialog.showSaveDialog=saveDialog;}
  }
  return {
    passed: true,
    mode: "simulated upstream, isolated profile, no paid calls",
    checks: [
      ...(productExportVerified?["product playback, preview comparison, mixed MP4/WebM batch, targeted retry, preserved regions, collapsible queue, log filtering, TXT export and isolated clear"]:["video-only product workspace; local engine unavailable"]),
      "preload bridge",
      "Windows encrypted key save and decrypt, rejected replacement preserves the saved key",
      "excluded subtitle region mask, mode switch and copy to selected videos",
      "enhancement presets, switching between unsaved tasks and batch parameter application",
      "local video preview",
      "normalized rectangle via pointer input",
      "v5.6 parameters",
      "company UI without pricing or provider branding",
      "native drag/drop through preload bridge, Chinese paths, invalid input errors",
      "import and preview loading indicators",
      "single submission",
      "cloud query",
      "automatic download",
      "result playback",
      "light and dark themes",
      "1100x740 layout",
      "persisted task and settings",
      "no renderer errors",
      "double-click comparison and draggable split",
      "synchronized playback and seek, muted result, escape cleanup",
      "update check, verified download UI and failed-install recovery",
      "automatic startup update popup, silent current version and offline failure",
      "live elapsed time, fixed completion time and saved timestamps",
      "independent processing modes, multiple regions, selection redraw and removal",
      "subtitle filter editing and reset, time range editor and validation",
      "cloud duration and restored options after renderer restart",
      "tool home and enhancement task created from subtitle result",
      "professional enhancement parameters, simulated submission and comparison",
    ],
    screenshots: [
      "01-empty-light.png",
      "02-region-light.png",
      "03-result-light.png",
      "04-result-dark.png",
      "05-compact-dark.png",
      "07-video-comparison.png",
      "08-update-settings.png",
      "09-startup-update.png",
      "10-time-ranges.png",
      "11-tool-home.png",
      "12-enhance-workspace.png",
    ],
  };
}

module.exports = { run };
