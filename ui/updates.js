"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const api = window.eraser.updates;
  let state;
  const promptedVersions = new Set();
  function openDialog() {
    if (!$("updateDialog").open) $("updateDialog").showModal();
  }
  let displayedNotes;
  function renderNotes(notes = "") {
    if (notes === displayedNotes) return;
    displayedNotes = notes;
    const box = $("updateNotes");
    box.replaceChildren();
    box.scrollTop = 0;
    function append(tag, text) {
      if (!text) return;
      const line = document.createElement(tag);
      line.textContent = text;
      box.append(line);
    }
    // Parse GitHub HTML in an inert template. Only text enters the live document.
    const source = document.createElement("template");
    source.innerHTML = notes || "";
    source.content.querySelectorAll("script,style,iframe,object,embed,svg,math,template,noscript,form").forEach(el => el.remove());
    for (const el of source.content.querySelectorAll("h1,h2,h3,h4,h5,h6,p,div,li,br,ul,ol,pre,blockquote")) {
      const prefix = el.localName === "li" ? "• " : /^h\d$/.test(el.localName) ? "## " : "";
      el.before("\n" + prefix);
      el.after("\n");
    }
    let list;
    for (const raw of source.content.textContent.split(/\r?\n/)) {
      const text = raw.trim().replace(/\*\*([^*]+)\*\*/g, "$1");
      if (!text) continue;
      const heading = text.match(/^(?:#{1,6}\s+(.+)|【(.+)】)$/);
      const item = text.match(/^[-*•]\s+(.+)/);
      if (item) {
        if (!list) {
          list = document.createElement("ul");
          box.append(list);
        }
        const li = document.createElement("li");
        li.textContent = item[1];
        list.append(li);
      } else {
        list = null;
        if (heading) append("h3", heading[1] || heading[2]);
        else append("p", text);
      }
    }
    box.hidden = !box.childElementCount;
  }
  function render(value) {
    state = value;
    $("updateVersion").textContent = `当前版本 ${value.currentVersion}`;
    $("updateDialogVersion").textContent = `当前版本 ${value.currentVersion}`;
    const descriptions = {
      idle: "从 GitHub Releases 获取新版安装包。",
      checking: "正在检查 GitHub 更新…",
      current: "当前已是最新版本。",
      available: `发现新版本 ${value.version}`,
      downloading: `正在下载并校验更新，${Math.round(value.percent)}%`,
      downloaded: "更新已下载并校验，准备好后可重启安装。",
      installing: "正在启动安装程序…",
      error: "更新暂时不可用。",
    };
    $("updateStatus").textContent = value.error || descriptions[value.phase];
    $("checkUpdateBtn").disabled = !value.enabled;
    $("retryUpdateBtn").hidden =
      !value.enabled || !["idle", "current", "error"].includes(value.phase);
    $("updateActionBtn").hidden = !["available", "downloaded"].includes(
      value.phase,
    );
    $("updateActionBtn").textContent =
      value.phase === "downloaded" ? "重启并安装" : "下载更新";
    $("updateProgress").hidden = !["downloading", "downloaded"].includes(
      value.phase,
    );
    $("updateProgress").value = value.percent;
    renderNotes(value.notes);
    if (!value.enabled)
      $("updateStatus").textContent = "在线更新在正式安装版中可用。";
    if (value.phase === "available" && !promptedVersions.has(value.version)) {
      promptedVersions.add(value.version);
      openDialog();
    }
  }
  async function perform(action) {
    try {
      render(await action());
    } catch (error) {
      $("updateStatus").textContent = error.message;
    }
  }
  $("checkUpdateBtn").addEventListener("click", () => {
    openDialog();
    if (["idle", "current", "error"].includes(state?.phase))
      perform(() => api.check());
  });
  $("retryUpdateBtn").addEventListener("click", () => perform(() => api.check()));
  $("updateActionBtn").addEventListener("click", () =>
    perform(() =>
      state.phase === "downloaded" ? api.install() : api.download(),
    ),
  );
  $("releasesBtn").addEventListener("click", () =>
    api.releases().catch(() => {
      $("updateStatus").textContent = "无法打开浏览器，请稍后重试。";
    }),
  );
  api.onState(render);
  perform(() => api.get());
})();
