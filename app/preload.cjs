"use strict";
const { contextBridge, ipcRenderer, webUtils } = require("electron");
async function invoke(channel, ...args) {
  const response = await ipcRenderer.invoke(channel, ...args);
  if (!response.ok) throw new Error(response.error);
  return response.value;
}
contextBridge.exposeInMainWorld(
  "eraser",
  Object.freeze({
    getState: () => invoke("workspace:get"),
    dubbing: Object.freeze({
      onProgress:callback=>{
        const listener=(_event,value)=>callback(value);
        ipcRenderer.on("dub:progress",listener);
        return ()=>ipcRenderer.removeListener("dub:progress",listener);
      },
      state:()=>invoke("dub:state"),
      list:()=>invoke("dub:list"),
      select:id=>invoke("dub:select",id),
      remove:id=>invoke("dub:remove",id),
      batch:input=>invoke("dub:batch",input),
      pick:()=>invoke("dub:pick"),
      drop:file=>invoke("dub:drop",webUtils.getPathForFile(file)),
      dropMany:files=>invoke("dub:drop-many",Array.from(files,file=>webUtils.getPathForFile(file))),
      subtitles:()=>invoke("dub:subtitles"),
      sourceLanguages:()=>invoke("dub:source-languages"),
      sourceLanguage:language=>invoke("dub:source-language",language),
      recognize:()=>invoke("dub:recognize"),
      recognizeVisual:()=>invoke("dub:ocr"),
      ocrSettings:input=>invoke("dub:ocr-settings",input),
      confirmOcr:id=>invoke("dub:ocr-confirm",id),
      removeOcr:id=>invoke("dub:ocr-remove",id),
      translate:(locale,id)=>invoke("dub:translate",locale,id),
      review:id=>invoke("dub:review",id),
      correct:id=>invoke("dub:correct",id),
      fit:id=>invoke("dub:fit",id),
      applyFit:id=>invoke("dub:apply-fit",id),
      mixPreview:()=>invoke("dub:mix-preview"),
      edit:input=>invoke("dub:edit",input),
      synth:input=>invoke("dub:synth",input),
      settings:input=>invoke("dub:settings",input),
      preview:id=>invoke("dub:preview",id),
      export:kind=>invoke("dub:export",kind),
    }),
    tts: Object.freeze({
      config: () => invoke("tts:config"),
      check: provider => invoke("tts:check",provider),
      save: (input) => invoke("tts:save", input),
      voices: (provider,model) => invoke("tts:voices",provider,model),
      googleVoices: () => invoke("tts:google-voices"),
      doubaoVoices: () => invoke("tts:doubao-voices"),
      sample: (locale,voice,provider) => invoke("tts:sample",locale,voice,provider),
      import: () => invoke("tts:import"),
      drop: (file) => invoke("tts:drop",webUtils.getPathForFile(file)),
      generate: (input) => invoke("tts:generate", input),
      export: (id) => invoke("tts:export", id),
    }),
    pickFiles: (kind) => invoke("files:pick", kind),
    dropFiles: (files, kind) => {
      if (!Array.isArray(files) || !files.length)
        throw new Error("没有读取到视频文件，请重新拖入或使用添加视频。");
      const paths = files.map((file) => webUtils.getPathForFile(file));
      if (paths.some((file) => !file))
        throw new Error("无法读取拖入文件的本地路径，请使用添加视频。");
      return invoke("files:drop", paths, kind);
    },
    addURL: (url, kind) => invoke("tasks:add-url", url, kind),
    enhanceOutput: (id) => invoke("tasks:enhance-output", id),
    copyCloudOutput: (id) => invoke("tasks:copy-cloud-output", id),
    updateOptions: (id, value) => invoke("tasks:options", id, value),
    metadata: (id, value) => invoke("tasks:metadata", id, value),
    start: (ids) => invoke("tasks:start", ids),
    retry: (id) => invoke("tasks:retry", id),
    remove: (id) => invoke("tasks:remove", id),
    unqueue: (id) => invoke("tasks:unqueue", id),
    reveal: (id) => invoke("files:reveal", id),
    chooseFolder: () => invoke("settings:folder"),
    saveSettings: (input) => invoke("settings:save", input),
    testVideoKey: () => invoke("settings:test-video"),
    updates: Object.freeze({
      get: () => invoke("updates:get"),
      check: () => invoke("updates:check"),
      download: () => invoke("updates:download"),
      install: () => invoke("updates:install"),
      releases: () => invoke("updates:releases"),
      onState: (callback) => {
        const listener = (_event, value) => callback(value);
        ipcRenderer.on("updates:state", listener);
        return () => ipcRenderer.removeListener("updates:state", listener);
      },
    }),
    onState: (callback) => {
      const listener = (_event, value) => callback(value);
      ipcRenderer.on("workspace:state", listener);
      return () => ipcRenderer.removeListener("workspace:state", listener);
    },
  }),
);
