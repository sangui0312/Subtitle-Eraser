"use strict";
const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  safeStorage,
  protocol,
  clipboard,
  net,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { Readable } = require("node:stream");
const { pathToFileURL } = require("node:url");
const { Store, writeJSON } = require("./store.cjs");
const { Client, MIME } = require("./client.cjs");
const { Engine } = require("./engine.cjs");
const { temporaryMedia } = require("./temporary-media.cjs");
const { UpdateController, REPOSITORY } = require("./updater.cjs");

const smoke = !app.isPackaged && process.argv.includes("--smoke");
const ttsTest = !app.isPackaged && process.argv.includes("--tts-test");
if (ttsTest)
  app.setPath("userData", path.resolve(__dirname, "../validation/tts-test-profile"));
else if (smoke)
  app.setPath(
    "userData",
    path.resolve(__dirname, `../validation/profile-${Date.now()}`),
  );
else
  app.setPath("userData", path.join(app.getPath("appData"), "SubtitleEraser"));
app.setAppUserModelId("local.subtitleeraser.desktop");
protocol.registerSchemesAsPrivileged([
  {
    scheme: "media",
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
    },
  },
]);
const locked = app.requestSingleInstanceLock();
let win,
  store,
  engine,
  updates,
  apiKey = "",
  credentialError = "";
const page = path.resolve(__dirname, "../ui/index.html");
const keyFile = path.join(app.getPath("userData"), "credentials.json");
// A lightweight workspace also works on machines with older display drivers.
app.disableHardwareAcceleration();

function snapshot() {
  return {
    settings: {...store.data.settings,concurrency:engine.limits},
    limitedUntil:engine.limitedUntil,
    hasKey: Boolean(apiKey),
    credentialError,
    fatalError: engine.fatalError || "",
    version: app.getVersion(),
    tasks: engine.tasks.map((task) => ({
      id: task.id,
      kind: task.kind || "subtitle",
      name: task.name,
      state: task.state,
      options: task.options,
      duration: task.duration,
      width: task.width,
      height: task.height,
      error: task.error,
      progress: task.progress,
      taskId: task.taskId || "",
      createdAt: task.createdAt,
      startedAt: task.startedAt,
      finishedAt: task.finishedAt,
      completedAt: task.completedAt,
      cloudCreatedAt: task.cloudCreatedAt,
      cloudFinishedAt: task.cloudFinishedAt,
      sourceType: task.source.type,
      size: task.source.size || 0,
      sourcePreview:
        task.source.type === "local"
          ? `media://video/${task.id}/source`
          : /^https?:/i.test(task.source.url)
            ? task.source.url
            : "",
      outputPreview:
        task.state === "completed" && task.outputPath && MIME[path.extname(task.outputPath).toLowerCase()]
          ? `media://video/${task.id}/output`
          : "",
      outputPath: task.state === "completed" ? task.outputPath : "",
      cloudOutput: task.cloudOutput || "",
      canRestoreSubmission:
        task.state === "submission_unknown" &&
        Boolean(task.request) &&
        Date.now() - task.submittedAt <= 23 * 3600000,
      paused:!!task.paused,canceling:engine.canceling.has(task.id),
      canUnqueue: task.state === "queued" && !task.request,
    })),
  };
}

function broadcast() {
  if(engine)events?.tasks(engine.tasks);
  if (win && !win.isDestroyed())
    win.webContents.send("workspace:state", snapshot());
}

function trusted(event) {
  return (
    win &&
    event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame &&
    event.senderFrame.url === pathToFileURL(page).href
  );
}

let activity,events;
const logContext={
  kind:id=>engine?.tasks.find(t=>t.id===(Array.isArray(id)?id[0]:id))?.kind,
  product:id=>productVideo?.name(id),
  dubMode:()=>dubbing?.mode(),
  dub:()=>dubbing?.name()
};
function handle(name, action) {
  ipcMain.handle(name, async (event, ...args) => {
    if (!trusted(event)) throw new Error("请求来源无效。");
    try {
      return { ok: true, value: await events.run(name,args,action,logContext) };
    } catch (error) {
      return { ok: false, error: error.message || "操作未完成。" };
    }
  });
}

let dubbing, tts, productVideo;
let testingVideoKey = false;
const pendingDrafts = new Set();

function activeProcessing() {
  return testingVideoKey || productVideo?.isBusy() || dubbing?.isBusy() || tts?.isBusy() || engine.busy ||
    engine.tasks.some(task => ["queued", "uploading", "submitting", "processing", "download_pending", "downloading"].includes(task.state));
}

async function verifyVideoKey(value) {
  const candidate = String(value || "").trim() || apiKey;
  if (!candidate) throw Error("请填写视频处理 API Key。");
  if (candidate.length > 4096 || /\s/.test(candidate))
    throw Error("API Key 格式无效，请检查是否包含空格或换行。");
  if (testingVideoKey || engine.busy) throw Error("当前有请求正在执行，请稍后再试。");
  testingVideoKey = true;
  try {
    const client = smoke ? engine.client : new Client(() => candidate);
    await client.json("/api/v1/tools-sync/request-media-upload-url", {});
    if (candidate !== apiKey) {
      if (engine.busy) throw Error("任务执行中，请稍后再保存密钥。");
      if (!safeStorage.isEncryptionAvailable()) throw Error("Windows 加密存储暂不可用，无法保存 API Key。");
      writeJSON(keyFile, { encrypted: safeStorage.encryptString(candidate).toString("base64") });
      apiKey = candidate;
      credentialError = "";
    }
  } finally {
    testingVideoKey = false;
  }
}

function installIPC() {
  handle("logs:read",filter=>filter?.revision===activity.revision?null:activity.query(filter));
  handle("logs:clear",()=>activity.clear());
  handle("logs:copy",async({id,time})=>{
    const result=await activity.query({from:time,to:time+1});
    const row=result.rows.find(item=>item.id===id);
    if(!row||row.time!==time)throw Error("记录已更新，请重新选择。");
    clipboard.writeText(require("./activity-log.cjs").format(row));
  });
  handle("logs:export",async filter=>{
    const d=await dialog.showSaveDialog(win,{defaultPath:"视频工具箱-运行日志-"+Date.now()+".txt",filters:[{name:"文本日志",extensions:["txt"]}]});
    if(d.canceled||!d.filePath)return null;
    try{return await activity.export(d.filePath,filter);}
    catch(e){throw Error(e.code==="EEXIST"?"文件已存在，请选择其他名称。":"导出失败，请检查 TXT 文件名及保存目录。");}
  });
  tts = require("./tts.cjs").register({ handle, dialog, win: () => win, safeStorage, directory: app.getPath("userData"), fetcher: smoke?require("../tests/dubbing-fixture.cjs").fetcher:(url, options) => net.fetch(url, options) });
  productVideo = require("./product-video.cjs").register({handle,dialog,shell,log:(level,title,detail)=>activity.write("商品视频处理",level,title,detail),profile:app.getPath("userData"),win:()=>win,report:value=>{if(win&&!win.isDestroyed())win.webContents.send("product:progress",value);}});
  dubbing = require("./video-dubbing.cjs").register({handle,dialog,win:()=>win,directory:app.getPath("userData"),tts,report:value=>{if(win&&!win.isDestroyed())win.webContents.send("dub:progress",value);}});
  handle("updates:get", () => updates.getState());
  handle("updates:check", () => updates.check());
  handle("updates:download", () => updates.download());
  handle("updates:install", () => updates.install());
  handle("updates:releases", () =>
    shell.openExternal(`${REPOSITORY}/releases`),
  );
  handle("workspace:get", snapshot);
  ipcMain.on("workspace:drafts", (event, tool, pending) => {
    if (!trusted(event) || !["enhance", "dubbing"].includes(tool)) return;
    if (pending) pendingDrafts.add(tool);
    else pendingDrafts.delete(tool);
  });
  const mediaRoot = path.join(app.getPath("userData"), "video-dubbing");
  handle("workspace:temporary-media", () => temporaryMedia(mediaRoot));
  handle("workspace:clear-temporary-media", () => {
    if (dubbing.isBusy()) throw Error("请在翻译配音任务结束后清理。");
    return temporaryMedia(mediaRoot, true);
  });
  handle("files:pick", async (kind) => {
    const picked = await dialog.showOpenDialog(win, {
      title: kind === "enhance" ? "添加待增强的视频" : "添加待擦除字幕的视频",
      properties: ["openFile", "multiSelections"],
      filters: [
        {
          name: "视频",
          extensions: Object.keys(MIME).map((item) => item.slice(1)),
        },
      ],
    });
    return picked.canceled
      ? []
      : engine.addFiles(picked.filePaths, kind).map((task) => task.id);
  });
  handle("files:drop", (files, kind) =>
    engine.addFiles(files, kind).map((task) => task.id),
  );
  handle("tasks:add-url", (url, kind) => engine.addURL(url, kind).id);
  handle("tasks:enhance-output", (id) => engine.enhanceOutput(id).id);
  handle("tasks:copy-cloud-output", (id) => {
    const task = engine.task(id);
    if (!task.cloudOutput || task.state !== "completed")
      throw new Error("当前任务没有云端结果地址。");
    clipboard.writeText(task.cloudOutput);
  });
  handle("tasks:options", (id, value) => engine.update(id, value));
  handle("tasks:options-batch", (ids, patch, kind) => engine.updateBatch(ids, patch, kind));
  handle("tasks:metadata", (id, value) => engine.metadata(id, value));
  handle("tasks:start", (ids) => engine.enqueue(ids));
  handle("tasks:retry", (id) => engine.retry(id));
  handle("tasks:remove", (id) => engine.remove(id));
  handle("tasks:cancel",(id,action)=>engine.cancel(id,action));
  handle("tasks:unqueue-all",()=>engine.cancelAllQueued());
  handle("settings:limits",input=>engine.setLimits(input));
  handle("tasks:unqueue", (id) => engine.cancelQueued(id));
  handle("files:reveal", (id) => {
    const task = engine.task(id);
    if (
      !task.outputPath ||
      task.state !== "completed" ||
      !fs.existsSync(task.outputPath)
    )
      throw new Error("成片文件已被移动或删除。");
    shell.showItemInFolder(task.outputPath);
  });
  handle("settings:folder", async () => {
    const result = await dialog.showOpenDialog(win, {
      title: "选择成片保存位置",
      defaultPath: store.data.settings.outputDir,
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled) return null;
    store.data.settings.outputDir = result.filePaths[0];
    engine.commit();
    return result.filePaths[0];
  });
  handle("settings:save", async (input) => {
    if (!input || !["light", "dark"].includes(input.theme))
      throw new Error("设置无效。");
    if (input.clearKey) {
      if (engine.busy || testingVideoKey)
        throw new Error("当前有请求正在执行，请稍后再保存 API Key。");
      if (fs.existsSync(keyFile)) fs.unlinkSync(keyFile);
      apiKey = "";
      credentialError = "";
    } else if (input.newKey) await verifyVideoKey(input.newKey);
    store.data.settings.theme = input.theme;
    engine.commit();
    engine.schedule(0);
  });
  handle("settings:test-video", async value => {
    await verifyVideoKey(value);
    broadcast();
    engine.schedule(0);
    return true;
  });
}

function mediaResponse(request) {
  try {
    const url = new URL(request.url);
    const [id, kind] = url.pathname.split("/").filter(Boolean);
    if (url.hostname !== "video" || !["source", "output"].includes(kind))
      return new Response(null, { status: 404 });
    const product = id?.startsWith("product-");
    const task = product || id === "dubbing" ? null : engine.task(id);
    const file =
      product ? productVideo.media(id.slice(8),kind) : id === "dubbing" ? dubbing?.media(kind) : kind === "output"
        ? task.outputPath
        : task.source.type === "local"
          ? task.source.path
          : null;
    if (!file || (task && kind === "output" && task.state !== "completed"))
      return new Response(null, { status: 404 });
    const size = fs.statSync(file).size;
    let start = 0,
      end = size - 1,
      status = 200;
    const headers = {
      "Content-Type":
        MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
    };
    const range = request.headers.get("range");
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2]))
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${size}` },
        });
      if (!match[1]) start = Math.max(0, size - Number(match[2]));
      else {
        start = Number(match[1]);
        if (match[2]) end = Math.min(end, Number(match[2]));
      }
      if (start > end || start >= size)
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${size}` },
        });
      status = 206;
      headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
    }
    headers["Content-Length"] = String(end - start + 1);
    if (request.method === "HEAD")
      return new Response(null, { status, headers });
    const stream = fs.createReadStream(file, { start, end });
    return new Response(Readable.toWeb(stream), { status, headers });
  } catch {
    return new Response(null, { status: 404 });
  }
}

async function launch() {
  activity=new (require("./activity-log.cjs").ActivityLog)(app.getPath("userData"));
  events=require("./activity-events.cjs").activityEvents(activity);
  activity.write("软件运行","info","启动视频工具箱","版本 "+app.getVersion());
  app.on("render-process-gone",(_e,_wc,details)=>activity.write("软件运行","error","页面进程退出",details.reason));
  app.on("child-process-gone",(_e,details)=>activity.write("软件运行","warn","组件退出",details.type+" · "+details.reason));
  store = new Store(
    app.getPath("userData"),
    path.join(app.getPath("videos"), "字幕擦除"),
  );
  if (fs.existsSync(keyFile)) {
    try {
      apiKey = safeStorage.decryptString(
        Buffer.from(
          JSON.parse(fs.readFileSync(keyFile, "utf8")).encrypted,
          "base64",
        ),
      );
    } catch {
      credentialError = "已保存的 API Key 暂时无法解密，请在设置中重新填写。";
    }
  }
  const client = new Client(() => apiKey);
  engine = new Engine({
    store,
    client,
    hasKey: () => Boolean(apiKey),
    identity: () => createHash("sha256").update(apiKey).digest("hex"),
    onChange: broadcast,
  });
  const nativeUpdater = smoke
    ? require("../tests/updater-fixture.cjs").createUpdater()
    : app.isPackaged
      ? require("electron-updater").autoUpdater
      : null;
  updates = new UpdateController({
    native: nativeUpdater,
    version: app.getVersion(),
    enabled: app.isPackaged || smoke,
    onChange: (value) => {
      if(value.error)activity.write("软件运行","error","更新异常",require("./activity-log.cjs").diagnostic(value.error));
      if (win && !win.isDestroyed())
        win.webContents.send("updates:state", value);
    },
    prepareInstall: () => {
      if (activeProcessing()) throw new Error("请等待视频处理、翻译配音或其他进行中的任务完成后再安装更新。");
      if (pendingDrafts.size) throw new Error("请先保存未完成的字幕或增强参数，再安装更新。");
      engine.suspended = true;
      clearTimeout(engine.timer);
      engine.commit();
      const backup = path.join(
        app.getPath("userData"),
        "backups",
        `workspace-${app.getVersion()}-${Date.now()}.json`,
      );
      fs.mkdirSync(path.dirname(backup), { recursive: true });
      fs.copyFileSync(store.file, backup);
      if (!fs.readFileSync(backup).equals(fs.readFileSync(store.file)))
        throw new Error("任务备份校验失败，请稍后重试更新。");
    },
    recoverInstall: () => {
      engine.suspended = false;
      engine.schedule(0);
    },
  });
  protocol.handle("media", mediaResponse);
  installIPC();
  win = new BrowserWindow({
    title: "视频工具箱",
    width: 1440,
    height: 940,
    minWidth: 1060,
    minHeight: 740,
    backgroundColor:
      store.data.settings.theme === "dark" ? "#0b1020" : "#f8fafc",
    autoHideMenuBar: true,
    show: false,
    icon: path.resolve(__dirname, "../ui/icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.on("close", event => {
    const processing = activeProcessing();
    if ((!processing && !pendingDrafts.size) || smoke) return;
    const unsaved = [];
    if (pendingDrafts.has("enhance")) unsaved.push("画质增强参数");
    if (pendingDrafts.has("dubbing")) unsaved.push("字幕修改");
    const detail = [];
    if (unsaved.length) detail.push("未保存的" + unsaved.join("和") + "将在退出后丢失。");
    if (processing) detail.push("退出将中断本地操作。已提交的云端视频任务会继续运行，重新打开后可查询进度。");
    const choice = dialog.showMessageBoxSync(win, {
      type: "warning",
      title: "退出视频工具箱",
      message: processing ? "有任务正在执行，确定退出吗？" : "有修改尚未保存，确定退出吗？",
      detail: detail.join("\n"),
      buttons: ["返回工具箱", "退出软件"],
      defaultId: 0,
      cancelId: 0,
    });
    if (choice !== 1) event.preventDefault();
  });
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  win.once("ready-to-show", () => win.show());
  await win.loadFile(page);
  if (updates.enabled) void updates.check().catch(() => {});
  if (!smoke) engine.schedule(0);
  if (smoke) {
    try {
      const report = await require("../tests/smoke.cjs").run({
        win,
        engine,
        store,
        app,
        safeStorage,
        updates,
      });
      writeJSON(
        path.resolve(__dirname, "../validation/smoke-report.json"),
        report,
      );
      app.quit();
    } catch (error) {
      fs.writeFileSync(
        path.resolve(__dirname, "../validation/smoke-error.txt"),
        error.stack,
        "utf8",
      );
      app.exit(1);
    }
  }
}

if (!locked) app.quit();
else {
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
  app
    .whenReady()
    .then(launch)
    .catch(async (error) => {
      activity?.write("软件运行","error","启动失败",require("./activity-log.cjs").diagnostic(error));
      if (smoke) {
        process.stderr.write(`${error.stack}\n`);
        app.exit(1);
        return;
      }
      await dialog.showMessageBox({
        type: "error",
        title: "字幕擦除",
        message: "软件未能启动",
        detail: error.message,
      });
      app.quit();
    });
  app.on("will-quit", () => engine?.stop());
  app.on("window-all-closed", () => app.quit());
}
