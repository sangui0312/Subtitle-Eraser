"use strict";
(() => {
  const api = window.eraser;
  const get = id => document.getElementById(id);
  const working = new Set(["queued", "uploading", "submitting", "processing", "download_pending", "downloading"]);
  let videos = [], projects = [], activeId = null;
  const names = { subtitle:"字幕擦除", enhance:"画质增强", dubbing:"视频翻译配音", tts:"字幕配音" };
  const icons = {
    subtitle:"M4 5h16v11H4z M7 12h3m3 0h4M6 20h12",
    enhance:"M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M12 6l1.7 4.3L18 12l-4.3 1.7L12 18l-1.7-4.3L6 12l4.3-1.7z",
    tts:"M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4",
    product:"M4 4h16v16H4z M7 16l4-5 3 3 3-4",
    dubbing:"M3 5h11M8 3v2m4 0Q11 12 4 15m2-7q2 4 6 6m0 7 5-12 5 12m-8-4h6"
  };
  for(const card of document.querySelectorAll("[data-open-tool]")){
    card.querySelector(".tool-card-icon").innerHTML='<svg viewBox="0 0 24 24"><path d="'+icons[card.dataset.openTool]+'"/></svg>';
  }
  const folded = new Set();
  function syncPage(){
    const mode=window.toolbox.mode;
    for(const tab of document.querySelectorAll("[data-page]"))tab.setAttribute("aria-current",tab.dataset.page===mode?"page":"false");
    const toggle=get("toggleTasks");
    toggle.hidden=mode==="home";
    toggle.textContent=folded.has(mode)?"展开左栏":"收起左栏";
    toggle.setAttribute("aria-expanded",String(!folded.has(mode)));
    document.body.classList.toggle("studio-folded",folded.has(mode));
    window.dispatchEvent(new Event("resize"));
  }
  for(const tab of document.querySelectorAll("[data-page]"))tab.onclick=()=>window.toolbox.open(tab.dataset.page);
  get("toggleTasks").onclick=()=>{
    const mode=window.toolbox.mode;
    if(folded.has(mode))folded.delete(mode);else folded.add(mode);
    syncPage();
  };
  get("studioTheme").onclick=()=>get("homeTheme").click();
  get("studioSettings").onclick=get("manageKeys").onclick=()=>get("homeSettings").click();
  window.addEventListener("studio-page",syncPage);
  const pageObserver=new MutationObserver(syncPage);
  for(const id of ["toolHome","subtitleView","enhanceView","dubbingView","ttsView","productView"])pageObserver.observe(get(id),{attributes:true,attributeFilter:["hidden"]});
  syncPage();
  let keys={};
  function showKeys(){
    get("studioKeys").replaceChildren(...[["视频擦除与增强",keys.video],["识别、翻译与配音",keys.googleHasKey],["备用配音服务",keys.doubaoHasKey]].map(([label,ready])=>{
      const line=document.createElement("p"),note=document.createElement("span");
      note.textContent=ready?"已配置":"未配置";
      if(ready)note.className="configured";
      line.append(label,note);return line;
    }));
  }
  async function readKeys(){Object.assign(keys,await api.tts.config());showKeys();}
  get("settingsDialog").addEventListener("close",readKeys);
  readKeys();
  let recent={};
  try{recent={...JSON.parse(localStorage.getItem("studioRecent")||"{}")};}catch{}
  function remember(id){
    if(!id)return;
    recent[id]=Date.now();
    recent=Object.fromEntries(Object.entries(recent).sort((left,right)=>right[1]-left[1]).slice(0,100));
    try{localStorage.setItem("studioRecent",JSON.stringify(recent));}catch{}
  }
  document.addEventListener("click",event=>{
    const item=event.target.closest("[data-job],[data-task]");
    if(item)remember(item.dataset.job||item.dataset.task);
  },true);
  const videoTool=task=>["original","custom"].includes(task.mode)?"tts":"dubbing";
  function showRecent(){
    const rows=[...videos,...projects.map(task=>({...task,kind:videoTool(task)}))];
    const stamp=task=>Math.max(recent[task.id]||0,task.createdAt||0,task.finishedAt||0);
    rows.sort((left,right)=>stamp(right)-stamp(left));
    const list=get("studioRecent");
    list.replaceChildren(...rows.slice(0,6).map(task=>{
      const button=document.createElement("button"),title=document.createElement("strong"),note=document.createElement("span");
      const label=task.error||task.over?"需检查":task.id===activeId||working.has(task.state)?"进行中":task.exported||task.state==="completed"?"已完成":"待处理";
      title.textContent=task.name;note.textContent=label;note.dataset.label=label;
      button.title="继续处理 "+task.name;
      button.append(names[task.kind],title,note,"→");
      button.onclick=async()=>{
        remember(task.id);
        await window.toolbox.open(task.kind,task.id,task.mode);
      };
      return button;
    }));
    if(!rows.length)list.textContent="暂无视频任务。添加视频后，可以从这里继续上次的工作。";
  }
  new MutationObserver(()=>{if(!get("toolHome").hidden)showRecent();}).observe(get("toolHome"),{attributes:true,attributeFilter:["hidden"]});

  function counts(states) {
    const totals = { working: 0, error: 0, pending: 0, completed: 0 };
    for (const state of states) totals[state]++;
    const labels = { working: "进行中", error: "需检查", pending: "待处理", completed: "已完成" };
    return Object.keys(totals).filter(key => totals[key]).map(key => labels[key] + " " + totals[key]).join(" · ");
  }

  function refresh() {
    if(!get("toolHome").hidden)showRecent();
    const groups = { subtitle: [], enhance: [], tts: [], dubbing: [] };
    for (const task of videos) {
      const state = working.has(task.state) ? "working" :
        task.state === "draft" ? "pending" : task.state === "completed" ? "completed" : "error";
      groups[task.kind].push(state);
    }
    for (const task of projects) {
      if (task.id === activeId) groups[videoTool(task)].push("working");
      else if (task.error || task.over) groups[videoTool(task)].push("error");
      else groups[videoTool(task)].push(task.exported ? "completed" : "pending");
    }
    const voiceState = get("ttsView").dataset.status;
    if (["working", "error", "completed"].includes(voiceState)) groups.tts.push(voiceState);
    get("homeSummary").textContent = counts(Object.values(groups).flat()) || "选择工具开始处理视频";
    for (const [tool, states] of Object.entries(groups)) {
      const action = document.querySelector('[data-open-tool="' + tool + '"] .tool-card-action');
      action.textContent = (counts(states) || "打开工具") + " →";
      action.classList.toggle("needs-attention", states.includes("error"));
    }
  }
  function updateVideos(state) {
    if(keys.video!==state.hasKey){keys.video=state.hasKey;showKeys();}
    videos = state.tasks;
    refresh();
  }
  api.onState(updateVideos);
  const disabledReasons={
    batchStartBtn:"请先勾选待开始的视频",enhanceBatchStart:"请先勾选待开始的视频",enhanceApplyBatch:"选择未提交的任务并勾选目标视频",
    copyRegionsBtn:"先框选区域，再勾选其他待处理视频",ttsExport:"先生成当前文案的配音，再导出 WAV",ttsSelectAll:"请先导入 SRT 字幕",
    dubRecognize:"请添加带原声的视频。无声视频可识别画面字幕或导入 SRT",
    dubPreview:"请先准备文案、生成全部配音，并处理超时或重叠",dubCorrect:"需完成翻译并审查出疑点后才能修正",
    dubFit:"仅在文案完整且配音超时时可适配",dubReview:"请先完成目标语言的全部翻译",dubGenerate:"请先完成全部配音文案并核对识别结果",
    cueProblem:"当前没有需要定位的问题",cuePrev:"当前列表不足两句",cueNext:"当前列表不足两句",
    enhanceCompare:"原片和成片均可预览时才能对比",enhanceResult:"等待可预览的成片",outputTab:"等待可预览的擦除结果"
  };
  document.addEventListener("pointerdown",event=>{
    const button=event.target.closest("button:disabled");
    if(!button||button.closest("dialog"))return;
    const cue=button.closest(".dub-cue");
    const message=button.hasAttribute("data-dub-export")?get("stageNote").textContent:
      button.hasAttribute("data-dub-correct")?"请先审查本句，有疑点后可修正":
      cue?"请先核对本句原文和目标语言译文":
      button.id==="dubTranslate"&&get("dubCues").querySelector(".dub-cue")?button.title:
      disabledReasons[button.id]||"请先选择可编辑的任务，或等待当前操作完成";
    toast(message);
  },true);
  api.getState().then(updateVideos);
  window.addEventListener("dubbing-activity", event => {
    for(const task of event.detail.tasks)if(projects.length&&!projects.some(old=>old.id===task.id))remember(task.id);
    projects = event.detail.tasks;
    activeId = event.detail.activeId;
    refresh();
  });
  new MutationObserver(refresh).observe(get("ttsView"), { attributes: true, attributeFilter: ["data-status"] });

  const clear = get("clearMediaCache"), status = get("mediaCacheStatus");
  const size = bytes => bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + " MB" : Math.ceil(bytes / 1024) + " KB";
  let clearing = false;
  async function refreshCache(remove = false) {
    if (clearing) return;
    clear.disabled = true;
    status.dataset.kind = "";
    status.textContent = remove ? "清理中…" : "正在统计临时文件…";
    try {
      clearing = remove;
      const removed = remove ? await api.clearTemporaryMedia() : null;
      const info = await api.temporaryMedia();
      const summary = info.count ? info.count + " 个临时文件，共 " + size(info.bytes) : "暂无可清理的临时文件";
      status.textContent = (removed ? "已清理 " + size(removed.bytes) + "。 " : "") + summary;
      if (info.failed || removed?.failed) {
        status.dataset.kind = "error";
        status.textContent += "。部分文件被占用或无法访问，请稍后重试。";
      }
      clear.disabled = !info.count;
    } catch (error) {
      status.dataset.kind = "error";
      status.textContent = error.message;
      clear.disabled = !remove;
    } finally {
      clearing = false;
    }
  }
  const settings = get("settingsDialog");
  new MutationObserver(() => {
    if (settings.open) refreshCache();
  }).observe(settings, { attributes: true, attributeFilter: ["open"] });
  clear.onclick = () => {
    if (confirm("清理翻译配音时提取的临时音轨和中间音频？原片、任务、字幕、配音和导出文件都会保留。"))
      refreshCache(true);
  };
})();
