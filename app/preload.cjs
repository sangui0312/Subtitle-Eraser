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
    logs:Object.freeze({
      read:filter=>invoke("logs:read",filter),
      clear:()=>invoke("logs:clear"),
      copy:row=>invoke("logs:copy",row),
      export:filter=>invoke("logs:export",filter)
    }),
    getState: () => invoke("workspace:get"),
    markDrafts: (tool, pending) => ipcRenderer.send("workspace:drafts", tool, Boolean(pending)),
    temporaryMedia: () => invoke("workspace:temporary-media"),
    clearTemporaryMedia: () => invoke("workspace:clear-temporary-media"),
    productVideo:Object.freeze({
      stop:id=>invoke("product:stop",id),
      pick:()=>invoke("product:pick"),
      drop:files=>invoke("product:drop",Array.from(files,file=>webUtils.getPathForFile(file))),
      folder:()=>invoke("product:folder"),
      restore:()=>invoke("product:restore"),
      save:rows=>invoke("product:save",rows),
      preview:input=>invoke("product:preview",input),
      open:id=>invoke("product:open",id),
      export:input=>invoke("product:export",input),
      reveal:id=>invoke("product:reveal",id),
      remove:id=>invoke("product:remove",id),
      onProgress:callback=>{
        const listener=(_event,value)=>callback(value);
        ipcRenderer.on("product:progress",listener);
        return ()=>ipcRenderer.removeListener("product:progress",listener);
      }
    }),
    dubbing: Object.freeze({
      onProgress:callback=>{
        const listener=(_event,value)=>callback(value);
        ipcRenderer.on("dub:progress",listener);
        return ()=>ipcRenderer.removeListener("dub:progress",listener);
      },
      state:()=>invoke("dub:state"),
      list:mode=>invoke("dub:list",mode),
      select:id=>invoke("dub:select",id),
      remove:id=>invoke("dub:remove",id),
      mode:input=>invoke("dub:mode",input),
      script:input=>invoke("dub:script",input),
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
      languageVersion:locale=>invoke("dub:language-version",locale),
      translate:(locale,id)=>invoke("dub:translate",locale,id),
      saveGlossary:text=>invoke("dub:save-glossary",text),
      backTranslate:id=>invoke("dub:back-translate",id),
      review:id=>invoke("dub:review",id),
      correct:id=>invoke("dub:correct",id),
      fit:id=>invoke("dub:fit",id),
      applyFit:id=>invoke("dub:apply-fit",id),
      pickMusic:()=>invoke("dub:pick-music"),
      renderSettings:input=>invoke("dub:render-settings",input),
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
      testSave: input => invoke("tts:test-save", input),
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
    updateOptionsBatch: (ids, patch, kind) => invoke("tasks:options-batch", ids, patch, kind),
    metadata: (id, value) => invoke("tasks:metadata", id, value),
    start: (ids) => invoke("tasks:start", ids),
    retry: (id) => invoke("tasks:retry", id),
    remove: (id) => invoke("tasks:remove", id),
    cancelTask:(id,action)=>invoke("tasks:cancel",id,action),
    unqueueAll:()=>invoke("tasks:unqueue-all"),
    limits:input=>invoke("settings:limits",input),
    unqueue: (id) => invoke("tasks:unqueue", id),
    reveal: (id) => invoke("files:reveal", id),
    chooseFolder: () => invoke("settings:folder"),
    saveSettings: (input) => invoke("settings:save", input),
    testVideoKey: value => invoke("settings:test-video", value),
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
