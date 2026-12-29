"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const api = window.eraser;
  let mode = "home";
  let snapshot = { tasks: [], settings: {} };
  let selectedId = null;
  let previewKey = "";
  let draft = {};
  let draftId = null;
  let version = "standard";
  let pending = false;
  let errorMessage = "";
  let messageKind = "";
  const drafts = new Map();
  const checkedJobs = new Set();
  let reportedDrafts = null;
  function reportDrafts() {
    const value = drafts.size > 0;
    if (reportedDrafts !== value) {
      reportedDrafts = value;
      api.markDrafts?.("enhance", value);
    }
  }
  const presets = {
    general: { version: "standard", settings: { scene: "common", enhance_style: "balanced", resolution: "1080p" } },
    quick: { version: "fast", settings: { resolution: "1080p" } },
    old: { version: "standard", settings: { scene: "old_film", resolution: "1080p" } },
    professional: { version: "professional", settings: { resolution: "4k", bit_depth: 10, codec: "h265" } },
  };
  function unsubmitted(item) {
    return item && item.kind === "enhance" && ["draft", "error"].includes(item.state) && !item.taskId && !item.resultURL && !item.cloudOutput && !item.outputPath;
  }
  function cacheDraft() {
    const current = task();
    if (!unsubmitted(current) || draftId !== selectedId) return;
    const config = { version, settings: { ...draft } };
    const same = version === current.options.version && JSON.stringify(Object.entries(draft).sort()) === JSON.stringify(Object.entries(current.options.settings).sort());
    if (same) drafts.delete(selectedId);
    else drafts.set(selectedId, config);
    reportDrafts();
  }
  function setupControls() {
    const toolbar = document.createElement("div");
    toolbar.className = "batch-toolbar";
    toolbar.innerHTML = '<label><input id="enhanceSelectAll" type="checkbox"> 全选待开始</label><span id="enhanceBatchCount" class="batch-count"></span><button id="enhanceBatchStart" type="button" class="button subtle" aria-describedby="enhanceBatchCount">批量开始</button>';
    $("enhanceList").before(toolbar);
    const controls = document.createElement("div");
    controls.className = "preset-control";
    controls.innerHTML = '<label for="enhancePreset">常用预设</label><select id="enhancePreset"><option value="">选择预设</option><option value="general">通用清晰 · 1080P</option><option value="quick">快速增强 · 1080P</option><option value="old">老片修复 · 1080P</option><option value="professional">专业输出 · 4K / 10 bit</option></select><button id="enhanceApplyBatch" type="button" class="button subtle">参数应用到勾选视频</button><p id="enhanceDraftHint" class="help-text"></p>';
    $("enhanceFields").before(controls);
    installPresetCards("enhancePreset", [["general", "✧", "通用清晰"], ["quick", "ϟ", "快速增强"], ["old", "▤", "老片修复"], ["professional", "◈", "专业输出"]]);
    $("enhanceCompare").textContent = "原片 / 成片对比";
    const specs = document.createElement("p");
    specs.id = "enhanceSpecs";
    specs.className = "enhance-specs help-text";
    $("enhanceMessage").before(specs);
    const progress = document.createElement("progress");
    progress.id = "enhanceProgress";
    progress.className = "enhance-progress";
    progress.max = 100;
    progress.setAttribute("aria-label", "画质增强任务进度");
    $("enhanceMessage").after(progress);
    $("enhanceSelectAll").addEventListener("change", (event) => {
      for (const item of snapshot.tasks.filter(unsubmitted)) {
        if (event.target.checked) checkedJobs.add(item.id);
        else checkedJobs.delete(item.id);
      }
      render();
    });
    $("enhancePreset").addEventListener("change", (event) => {
      const preset = presets[event.target.value];
      if (!preset || !unsubmitted(task()) || pending) return;
      version = preset.version;
      draft = { ...preset.settings };
      $("enhanceVersion").value = version;
      cacheDraft();
      renderFields();
      render();
      event.target.value = "";
    });
    $("enhanceApplyBatch").addEventListener("click", () => action(async () => {
      const ids = snapshot.tasks.filter((item) => checkedJobs.has(item.id) && unsubmitted(item)).map((item) => item.id);
      if (!ids.length || !unsubmitted(task()) || pending) return;
      if (!$("enhanceForm").reportValidity()) return;
      if (!window.confirm(`将当前增强版本和全部参数应用到勾选的 ${ids.length} 个视频？会替换它们原有的增强设置。`)) return;
      cacheDraft();
      const config = { version, settings: { ...draft } };
      pending = true;
      render();
      try {
        await api.updateOptionsBatch(ids, config, "enhance");
        for (const id of ids) drafts.delete(id);
        snapshot = await api.getState();
        select(selectedId);
        errorMessage = `已将参数应用到 ${ids.length} 个视频。`;
        messageKind = "success";
      } finally { pending = false; render(); }
    }));
    $("enhanceBatchStart").addEventListener("click", () => startBatch());
  }
  const statuses = {
    draft: "待开始",
    queued: "排队中",
    uploading: "上传中",
    submitting: "提交中",
    processing: "处理中",
    query_error: "等待恢复查询",
    submission_unknown: "提交待核对",
    downloading: "下载中",
    download_pending: "等待下载",
    download_error: "下载待重试",
    completed: "已完成",
    canceled:"云端已取消",
    cloud_failed: "处理失败",
    error: "待调整",
  };
  const definitions = [
    {
      key: "scene",
      label: "增强场景",
      group: "画面",
      versions: ["standard", "professional"],
      choices: [
        ["common", "通用"],
        ["ugc", "短视频"],
        ["short_series", "短剧"],
        ["aigc", "AI 生成"],
        ["old_film", "老片修复"],
      ],
    },
    {
      key: "enhance_style",
      label: "增强风格",
      group: "画面",
      versions: ["standard", "professional"],
      choices: [
        ["natural", "自然"],
        ["soft", "柔和"],
        ["balanced", "均衡"],
        ["clear", "清晰"],
        ["hd", "高清"],
      ],
    },
    {
      key: "color_style",
      label: "色彩风格",
      group: "画面",
      versions: ["professional"],
      choices: [
        ["original", "原色"],
        ["natural", "自然"],
        ["vivid", "鲜艳"],
      ],
    },
    {
      key: "skin_smoothing",
      label: "人像磨皮 0–100",
      group: "画面",
      versions: ["professional"],
      min: 0,
      max: 100,
    },
    {
      key: "face_sharpness",
      label: "人脸清晰度 0–100",
      group: "画面",
      versions: ["professional"],
      min: 0,
      max: 100,
    },
    {
      key: "glare_suppression",
      label: "眩光抑制",
      group: "画面",
      versions: ["professional"],
      choices: [
        ["close", "关闭"],
        ["generic", "通用"],
        ["face_safe", "保护人像"],
      ],
    },
    {
      key: "resolution",
      label: "目标分辨率",
      group: "输出",
      choices: [
        ["240p", "240P"],
        ["360p", "360P"],
        ["480p", "480P"],
        ["540p", "540P"],
        ["720p", "720P"],
        ["1080p", "1080P"],
        ["2k", "2K"],
        ["4k", "4K"],
        ["6k", "6K"],
        ["8k", "8K"],
      ],
    },
    {
      key: "resolution_limit",
      label: "短边像素",
      group: "输出",
      versions: ["standard", "professional", "fast"],
      min: 128,
      max: 4320,
    },
    {
      key: "bitrate_level",
      label: "码率档位",
      group: "输出",
      choices: [
        ["low", "低"],
        ["medium", "中"],
        ["high", "高"],
      ],
    },
    {
      key: "bitrate",
      label: "精确码率 kbps",
      group: "输出",
      min: 10,
      max: 150000,
    },
    {
      key: "fps",
      label: "目标帧率 fps",
      group: "输出",
      min: 15,
      max: 120,
      step: "0.01",
    },
    {
      key: "bit_depth",
      label: "色深",
      group: "专业输出",
      versions: ["professional"],
      numeric: true,
      choices: [
        [8, "8 bit"],
        [10, "10 bit"],
        [12, "12 bit"],
        [16, "16 bit"],
      ],
    },
    {
      key: "codec",
      label: "编码",
      group: "专业输出",
      versions: ["professional"],
      choices: [
        ["h264", "H.264"],
        ["h265", "H.265"],
        ["prores", "ProRes"],
        ["ffv1", "FFV1"],
        ["exr", "EXR"],
      ],
    },
    {
      key: "pix_fmt",
      label: "像素格式",
      group: "专业输出",
      versions: ["professional"],
      choices: [["gbrp16le", "GBR 16 bit"]],
    },
    {
      key: "dynamic_range",
      label: "动态范围",
      group: "专业输出",
      versions: ["professional"],
      choices: [
        ["sdr", "SDR"],
        ["hdr", "HDR"],
      ],
    },
    {
      key: "media_output_destination",
      label: "云端保存地址",
      group: "任务高级设置",
      text: true,
      placeholder: "vod:// 或 tos://",
    },
    {
      key: "queue_id",
      label: "任务队列 ID",
      group: "任务高级设置",
      text: true,
    },
    {
      key: "callback_url",
      label: "回调地址",
      group: "任务高级设置",
      text: true,
      placeholder: "https://",
    },
    {
      key: "callback_args",
      label: "回调参数",
      group: "任务高级设置",
      text: true,
    },
  ];
  function task() {
    return snapshot.tasks.find(
      (item) => item.id === selectedId && item.kind === "enhance",
    );
  }
  function escape(value) {
    return String(value).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  }
  function showError(error) {
    errorMessage = error?.message || String(error);
    messageKind = "error";
    $("enhanceMessage").textContent = errorMessage;
    $("enhanceMessage").dataset.kind = "error";
  }
  async function action(fn) {
    try {
      return await fn();
    } catch (error) {
      showError(error);
      return null;
    }
  }
  function available(field) {
    return !field.versions || field.versions.includes(version);
  }
  function fieldChoices(field) {
    if (field.key === "resolution") {
      if (version === "generative")
        return field.choices.filter(([value]) =>
          ["720p", "1080p", "2k", "4k"].includes(value),
        );
      if (version === "fast")
        return field.choices.filter(([value]) => !["6k", "8k"].includes(value));
    }
    if (field.key === "enhance_style" && version === "standard")
      return field.choices.filter(([value]) =>
        ["balanced", "clear"].includes(value),
      );
    return field.choices;
  }
  function renderFields() {
    const element = $("enhanceFields");
    element.replaceChildren();
    for (const group of ["输出", "画面", "专业输出", "任务高级设置"]) {
      const fields = definitions.filter(
        (field) => field.group === group && available(field),
      );
      if (!fields.length) continue;
      const details = document.createElement("details");
      details.open = group === "输出";
      if (details.open && document.body.classList.contains("guided")) {
        details.dataset.guideClosed = "true";
        details.open = false;
      }
      const summary = document.createElement("summary");
      summary.textContent = group;
      details.append(summary);
      for (const field of fields) {
        const label = document.createElement("label");
        label.className = "enhance-field";
        label.textContent = field.label;
        const input = document.createElement(
          field.choices ? "select" : "input",
        );
        input.name = field.key;
        if (field.choices) {
          input.add(new Option("使用默认设置", ""));
          for (const [value, title] of fieldChoices(field))
            input.add(new Option(title, String(value)));
        } else {
          input.type = field.text ? "text" : "number";
          if (field.min !== undefined) input.min = field.min;
          if (field.max !== undefined)
            input.max =
              field.key === "resolution_limit" && version === "fast"
                ? 2160
                : field.max;
          if (!field.text) input.step = field.step || "1";
          input.placeholder = field.placeholder || "使用默认设置";
        }
        input.value = draft[field.key] ?? "";
        input.disabled = !task() || !["draft", "error"].includes(task().state);
        input.addEventListener("change", () => {
          if (!input.value) delete draft[field.key];
          else
            draft[field.key] =
              field.text || (field.choices && !field.numeric)
                ? input.value
                : Number(input.value);
          const opposites = {
            resolution: "resolution_limit",
            resolution_limit: "resolution",
            bitrate: "bitrate_level",
            bitrate_level: "bitrate",
          };
          if (input.value && opposites[field.key]) {
            delete draft[opposites[field.key]];
            const other = element.querySelector(
              `[name="${opposites[field.key]}"]`,
            );
            if (other) other.value = "";
          }
          if (field.key === "scene" && input.value === "old_film") {
            for (const key of [
              "enhance_style",
              "color_style",
              "skin_smoothing",
              "face_sharpness",
              "glare_suppression",
            ])
              delete draft[key];
            renderFields();
          }
          cacheDraft();
          renderSpecs();
        });
        if (
          draft.scene === "old_film" &&
          [
            "enhance_style",
            "color_style",
            "skin_smoothing",
            "face_sharpness",
            "glare_suppression",
          ].includes(field.key)
        )
          input.disabled = true;
        label.append(input);
        details.append(label);
      }
      element.append(details);
    }
  }
  function render() {
    const jobs = snapshot.tasks.filter((item) => item.kind === "enhance");
    for (const id of checkedJobs)
      if (!jobs.some((item) => item.id === id && unsubmitted(item))) checkedJobs.delete(id);
    for (const id of drafts.keys())
      if (!jobs.some((item) => item.id === id && unsubmitted(item))) drafts.delete(id);
    reportDrafts();
    if (!jobs.some((item) => item.id === selectedId))
      selectedId = jobs[0]?.id || null;
    const current = task();
    $("enhanceAdd").disabled = pending;
    $("enhanceAddURL").disabled = pending;
    $("enhanceList").innerHTML = jobs.length
      ? jobs
          .map(
            (item) =>
              `<div class="enhance-task ${item.id === selectedId ? "selected" : ""}">${unsubmitted(item) ? `<input class="task-check" type="checkbox" data-check-job="${escape(item.id)}" aria-label="勾选 ${escape(item.name)}" ${checkedJobs.has(item.id) ? "checked" : ""} ${pending ? "disabled" : ""}>` : ""}<button data-job="${escape(item.id)}" title="${escape(item.name)}" ${pending ? "disabled" : ""}><span class="enhance-task-name">${escape(item.name)}</span><small>${escape(item.paused?"已暂停查询":statuses[item.state] || item.state)}${drafts.has(item.id) ? " · 参数待保存" : ""}</small></button>${["draft", "error", "completed", "canceled", "cloud_failed", "download_error"].includes(item.state) ? `<button data-remove-job="${escape(item.id)}" aria-label="移除任务" ${pending ? "disabled" : ""}>×</button>` : ""}</div>`,
          )
          .join("")
      : '<p class="help-text">添加视频后，任务显示在这里。</p>';
    const waiting = jobs.filter(unsubmitted).length;
    const batchHint = pending ? "处理中，请稍候" : !waiting ? "暂无可选视频" : !checkedJobs.size ? "请先勾选视频" : "";
    $("enhanceBatchCount").textContent = batchHint || `已选 ${checkedJobs.size} / ${waiting}`;
    $("enhanceSelectAll").checked = Boolean(waiting && waiting === checkedJobs.size);
    $("enhanceSelectAll").indeterminate = checkedJobs.size > 0 && checkedJobs.size < waiting;
    $("enhanceSelectAll").disabled = pending || !waiting;
    $("enhanceBatchStart").disabled = pending || !checkedJobs.size;
    $("enhanceBatchStart").title = batchHint || "仅开始已勾选的视频";
    $("enhanceApplyBatch").disabled = pending || !unsubmitted(current) || !checkedJobs.size;
    $("enhancePreset").disabled = pending || !unsubmitted(current);
    syncPresetCards("enhancePreset", Object.keys(presets).find((key) => presets[key].version === version && Object.entries(presets[key].settings).every(([name, value]) => draft[name] === value)) || "");
    $("enhanceApplyBatch").title = batchHint || (!unsubmitted(current) ? "请先选择可编辑任务" : "将当前参数应用到勾选视频");
    $("enhanceTitle").textContent = current?.name || "视频预览";
    $("enhanceTitle").title = current?.name || "";
    const hasPreview = Boolean(
      current?.sourcePreview || current?.outputPreview,
    );
    $("enhanceEmpty").hidden = hasPreview;
    $("enhanceEmpty").textContent = current
      ? "当前素材地址无法直接预览"
      : "添加视频，开始画质增强";
    $("enhanceVideo").hidden = !hasPreview;
    $("enhanceResult").disabled = !current?.outputPreview;
    $("enhanceSource").disabled = !current?.sourcePreview;
    $("enhanceCompare").disabled =
      !current?.sourcePreview || !current?.outputPreview;
    $("enhanceReveal").hidden = !current?.outputPath;
    $("enhanceCopyCloud").hidden = !current?.cloudOutput;
    $("enhanceFolderLabel").textContent = snapshot.settings.outputDir || "";
    $("enhanceVersion").disabled =
      pending || !unsubmitted(current);
    const label =
      current?.state === "completed"
        ? "已完成"
        : current?.state === "download_error"
          ? "重试下载"
          : current?.state === "query_error"
            ? "恢复查询"
            : current?.state === "submission_unknown"
              ? "恢复原请求"
              : current?.canUnqueue
                ? "取消排队"
                : ["draft", "error"].includes(current?.state)
                  ? "增强当前视频"
                  : statuses[current?.state] || "增强当前视频";
    $("enhanceStart").textContent = canManageQueue(current)?"管理任务":label;
    $("enhanceStart").disabled =
      pending ||
      !current ||
      !(
        [
          "draft",
          "error",
          "download_error",
          "query_error",
          "submission_unknown",
        ].includes(current.state) || current.canUnqueue || canManageQueue(current)
      ) ||
      (current.state === "submission_unknown" && !current.canRestoreSubmission);
    $("enhanceSave").disabled =
      pending || !unsubmitted(current);
    const progress = Number.isFinite(current?.progress)
      ? ` ${current.progress}%`
      : "";
    $("enhanceMessage").textContent =
      errorMessage ||
      current?.error ||
      current?.cloudOutput ||
      (current ? `${statuses[current.state] || ""}${progress}` : "");
    $("enhanceMessage").dataset.kind = errorMessage ? messageKind : current?.error && !current.paused && !["draft","canceled"].includes(current.state) ? "error" : "";
    const moving = !current?.paused && ["queued", "uploading", "submitting", "processing", "query_error", "download_pending", "downloading"].includes(current?.state);
    $("enhanceProgress").hidden = !moving;
    if (["uploading", "downloading"].includes(current?.state) && Number.isFinite(current?.progress)) $("enhanceProgress").value = current.progress;
    else $("enhanceProgress").removeAttribute("value");
    renderSpecs();
    for (const input of $("enhanceFields").querySelectorAll("input, select"))
      input.disabled =
        pending || !current ||
        !["draft", "error"].includes(current.state) ||
        (draft.scene === "old_film" &&
          [
            "enhance_style",
            "color_style",
            "skin_smoothing",
            "face_sharpness",
            "glare_suppression",
          ].includes(input.name));
    const end = current?.completedAt || current?.finishedAt || Date.now();
    let elapsed = current?.startedAt
      ? `${current.state === "completed" ? "总耗时" : "已耗时"} ${Math.max(0, Math.floor((end - current.startedAt) / 1000))} 秒`
      : "";
    if (
      current?.cloudCreatedAt > 0 &&
      current.cloudFinishedAt >= current.cloudCreatedAt
    )
      elapsed += ` · 云端任务耗时 ${Math.floor((current.cloudFinishedAt - current.cloudCreatedAt) / 1000)} 秒`;
    $("enhanceElapsed").textContent = elapsed;
    if (
      current &&
      previewKey !== `${current.id}/source` &&
      !previewKey.startsWith(`${current.id}/`)
    )
      setPreview(current.sourcePreview ? "source" : "output");
    if (!current && previewKey) {
      previewKey = "";
      $("enhanceVideo").removeAttribute("src");
      $("enhanceVideo").load();
    }
  }
  function select(id) {
    cacheDraft();
    errorMessage = "";
    selectedId = id;
    const current = task();
    const config = drafts.get(id) || current?.options;
    version = config?.version || "standard";
    draft = { ...(config?.settings || {}) };
    draftId = id;
    $("enhanceVersion").value = version;
    previewKey = "";
    renderFields();
    render();
  }
  function renderSpecs() {
    const current = task();
    const input = current?.width && current?.height ? `${current.width} × ${current.height}` : "尺寸待读取";
    const duration = current?.duration ? ` · ${Math.round(current.duration * 10) / 10} 秒` : "";
    const config = unsubmitted(current) ? { version, settings: draft } : current?.options || { version, settings: draft };
    const settings = config.settings;
    const output = [settings.resolution ? settings.resolution.toUpperCase() : settings.resolution_limit ? `短边 ${settings.resolution_limit} px` : "默认分辨率", settings.fps ? `${settings.fps} fps` : "默认帧率", settings.codec?.toUpperCase() || "默认编码", settings.bit_depth ? `${settings.bit_depth} bit` : settings.pix_fmt ? "16 bit" : "默认色深"];
    const max = config.version === "generative" ? "1080 × 1920" : "1440 × 2560";
    $("enhanceSpecs").textContent = current ? `输入：${input}${duration}；输出设置：${output.join(" · ")}。输入短边至少 360 px，最大 ${max}（支持横竖屏）；16 位输入最长 40 秒。${settings.codec === "exr" ? " EXR / ZIP 结果请在成片文件夹查看。" : ""}` : "添加视频后查看输入与输出规格。";
    $("enhanceDraftHint").textContent = drafts.has(selectedId) ? "参数尚未保存，切换视频会保留；开始处理时自动保存。" : "参数已保存，开始前可继续调整。";
  }
  function setPreview(which) {
    const current = task();
    if (!current) return;
    const src =
      which === "output" ? current.outputPreview : current.sourcePreview;
    if (!src) return;
    previewKey = `${current.id}/${which}`;
    $("enhanceEmpty").hidden = true;
    $("enhanceVideo").hidden = false;
    $("enhanceVideo").src = src;
    $("enhanceVideo").load();
  }
  let navigation=0;
  const modes=$("voiceModes");
  const hints={srt:"导入 SRT 或输入文案，生成音频",original:"导入 MP4，识别原声或画面字幕，无需翻译",custom:"导入 MP4，添加文案并设置起止时间"};
  for(const button of modes.querySelectorAll("button")){
    button.onclick=()=>open("tts",null,button.dataset.voiceMode);
  }
  async function open(next, id, variant="srt", files) {
    const request=++navigation;
    const videoVoice=next==="tts"&&["original","custom"].includes(variant);
    const videoPage=next==="dubbing"||videoVoice;
    if(videoPage){
      const ok=await window.videoVoice.open(videoVoice?variant:"translate",id,files);
      if(request!==navigation||!ok)return;
    }
    modes.hidden=next!=="tts";
    for(const button of modes.querySelectorAll("button"))button.setAttribute("aria-pressed",String(button.dataset.voiceMode===variant));
    $("voiceModeHint").textContent=hints[variant]||"";
    $("dubbingView").querySelector("h1").textContent=videoVoice?"字幕配音":"视频翻译配音";
    mode = next;
    $("toolHome").hidden = next !== "home";
    $("subtitleView").hidden = next !== "subtitle";
    $("enhanceView").hidden = next !== "enhance";
    $("ttsView").hidden = next !== "tts" || videoVoice;
    $("dubbingView").hidden = !videoPage;
    window.dispatchEvent(new Event("studio-page"));
    $("productView").hidden = next !== "product";
    if(!videoPage) { $("dubVideo").pause(); $("dubAudio").pause(); $("dubCueAudio")?.pause(); }
    if (next !== "tts" || videoVoice) { $("ttsAudio").pause(); $("ttsSampleAudio").pause(); }
    if (next !== "subtitle") $("video").pause();
    if (next !== "enhance") $("enhanceVideo").pause();
    if (next === "subtitle" && id) window.dispatchEvent(new CustomEvent("subtitle-select-task", { detail: id }));
    if (next === "enhance") {
      if (id) {
        snapshot = await api.getState();
      }
      select(id || selectedId);
    }
  }
  window.toolbox = Object.freeze({
    open,
    get mode() {
      return mode;
    },
  });
  for (const button of document.querySelectorAll("[data-open-tool]"))
    button.addEventListener("click", () => open(button.dataset.openTool));
  for (const button of document.querySelectorAll(".toolbox-back"))
    button.addEventListener("click", () => open("home"));
  for (const id of ["homeSettings", "enhanceSettings", "ttsSettings", "dubSettings"])
    $(id).addEventListener("click", () => $("settingsBtn").click());
  for (const id of ["homeTheme", "enhanceTheme", "ttsTheme", "dubTheme"])
    $(id).addEventListener("click", () => $("themeBtn").click());
  $("enhanceVersion").addEventListener("change", (event) => {
    version = event.target.value;
    draft =
      version === task()?.options.version ? { ...task().options.settings } : {};
    cacheDraft();
    renderFields();
    renderSpecs();
  });
  $("enhanceList").addEventListener("click", async (event) => {
    if (pending) return;
    const checkbox = event.target.closest("[data-check-job]");
    if (checkbox) {
      if (checkbox.checked) checkedJobs.add(checkbox.dataset.checkJob);
      else checkedJobs.delete(checkbox.dataset.checkJob);
      render();
      return;
    }
    const remove = event.target.closest("[data-remove-job]");
    if (remove) {
      await action(() => api.remove(remove.dataset.removeJob));
      return;
    }
    const item = event.target.closest("[data-job]");
    if (item) select(item.dataset.job);
  });
  async function importVideos(request) {
    if (pending) return;
    pending = true;
    $("enhanceAdd").disabled = true;
    errorMessage = "正在导入视频…";
    messageKind = "";
    render();
    await new Promise(requestAnimationFrame);
    try {
      const ids = await request();
      errorMessage = "";
      if (ids?.length) {
        await refresh();
        select(ids[0]);
        errorMessage = `已导入 ${ids.length} 个视频。`;
        messageKind = "success";
      }
    } catch (error) {
      showError(error);
    } finally {
      pending = false;
      $("enhanceAdd").disabled = false;
      render();
    }
  }
  $("enhanceAdd").addEventListener("click", () =>
    importVideos(() => api.pickFiles("enhance")),
  );
  $("enhanceAddURL").addEventListener("click", () => {
    if (pending) return;
    $("enhanceURL").value = "";
    $("enhanceURLError").textContent = "";
    $("enhanceURLDialog").showModal();
  });
  for (const id of ["closeEnhanceURL", "cancelEnhanceURL"])
    $(id).addEventListener("click", () => $("enhanceURLDialog").close());
  $("enhanceURLForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const id = await api.addURL($("enhanceURL").value, "enhance");
      $("enhanceURLDialog").close();
      await refresh();
      select(id);
    } catch (error) {
      $("enhanceURLError").textContent = error.message;
    }
  });
  $("enhanceFolder").addEventListener("click", () =>
    action(() => api.chooseFolder()),
  );
  $("enhanceSource").addEventListener("click", () => setPreview("source"));
  $("enhanceResult").addEventListener("click", () => setPreview("output"));
  function compare() {
    const current = task();
    if (current?.sourcePreview && current.outputPreview) {
      $("enhanceVideo").pause();
      window.videoComparison.open(current, $("enhanceVideo").currentTime);
    }
  }
  $("enhanceCompare").addEventListener("click", compare);
  $("enhanceVideo").addEventListener("dblclick", compare);
  $("enhanceVideo").addEventListener("loadedmetadata", () => {
    const video = $("enhanceVideo");
    if (previewKey.endsWith("/source") && task())
      action(() =>
        api.metadata(selectedId, {
          duration: video.duration,
          width: video.videoWidth,
          height: video.videoHeight,
        }),
      );
  });
  $("enhanceVideo").addEventListener("error", () => {
    if (task())
      $("enhanceMessage").textContent =
        "当前视频格式无法预览，文件可在成片文件夹中查看。";
  });
  $("enhanceReveal").addEventListener("click", () =>
    action(() => api.reveal(selectedId)),
  );
  $("enhanceCopyCloud").addEventListener("click", () =>
    action(async () => {
      await api.copyCloudOutput(selectedId);
      $("enhanceMessage").textContent = "云端结果地址已复制";
    }),
  );
  async function save() {
    const current = task();
    if (!unsubmitted(current)) return false;
    const config = { version, settings: { ...draft } };
    await api.updateOptions(current.id, config);
    const saved = snapshot.tasks.find((item) => item.id === current.id);
    if (saved) saved.options = config;
    cacheDraft();
    return true;
  }
  $("enhanceForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (pending) return;
    pending = true;
    render();
    try {
      await save();
      errorMessage = "参数已保存";
      messageKind = "success";
    } catch (error) { showError(error); }
    finally { pending = false; render(); }
  });
  $("enhanceStart").addEventListener("click", async () => {
    const current = task();
    if (!current || pending) return;
    if (canManageQueue(current)) return openQueue(current.id);
    if (unsubmitted(current) && !$("enhanceForm").reportValidity()) return;
    errorMessage = "";
    pending = true;
    render();
    try {
      if (["draft", "error"].includes(current.state)) {
        await save();
        await api.start([current.id]);
      } else if (current.canUnqueue) await api.unqueue(current.id);
      else await api.retry(current.id);
    } catch (error) {
      showError(error);
    } finally {
      pending = false;
      render();
    }
  });
  async function startBatch() {
    if (pending) return;
    cacheDraft();
    const jobs = snapshot.tasks.filter((item) => unsubmitted(item) && checkedJobs.has(item.id));
    if (!jobs.length) return;
    if (!snapshot.hasKey) {
      $("settingsBtn").click();
      return;
    }
    if (!$("enhanceForm").reportValidity()) return;
    if (!window.confirm(`即将开始画质增强，共 ${jobs.length} 个视频。将保存各视频待存的参数并按并发设置处理，是否继续？`)) return;
    pending = true;
    errorMessage = "正在保存参数并加入增强队列…";
    messageKind = "";
    render();
    try {
      for (const item of jobs) {
        const config = drafts.get(item.id);
        if (config) {
          await api.updateOptions(item.id, structuredClone(config));
          const saved = snapshot.tasks.find((entry) => entry.id === item.id);
          if (saved) saved.options = structuredClone(config);
          drafts.delete(item.id);
        }
      }
      await api.start(jobs.map((item) => item.id));
      errorMessage = `已将 ${jobs.length} 个视频加入增强队列。`;
      messageKind = "success";
    } catch (error) { showError(error); }
    finally { pending = false; render(); }
  }
  async function refresh() {
    snapshot = await api.getState();
    render();
  }
  api.onState((value) => {
    snapshot = value;
    if (!task()) {
      select(snapshot.tasks.find((item) => item.kind === "enhance")?.id || null);
    } else render();
  });
  setupControls();
  refresh();
  setInterval(() => {
    if (mode === "enhance") render();
  }, 1000);
  document.addEventListener("dragover", (event) => {
    if (mode === "enhance") event.preventDefault();
  });
  document.addEventListener("drop", async (event) => {
    if (mode !== "enhance") return;
    event.preventDefault();
    const files = Array.from(event.dataTransfer?.files || []);
    await importVideos(() => api.dropFiles(files, "enhance"));
  });
})();
