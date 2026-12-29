"use strict";
const { EventEmitter } = require("node:events");
const { createHash } = require("node:crypto");
const versionParts = require("../package.json").version.split(".").map(Number);
versionParts[2]++;

function release(version = versionParts.join(".")) {
  return {
    version,
    files: [
      {
        url: `SubtitleEraser-Setup-${version}-x64.exe`,
        sha512: createHash("sha512")
          .update("simulated installer")
          .digest("base64"),
      },
    ],
    releaseNotes: "<h3>视频处理队列</h3><ul><li>上传 &amp; 下载</li><li>可取消单个或全部排队任务，停止上传或下载，并重新下载成片。仅排队或准备中的云端任务可申请取消，请以平台回执为准。「停止等待」只暂停本地查询，云端仍可能运行并计费。</li><li>默认同时上传 2 个视频，使用 3 个云端名额，同时下载 2 个成片。各项可设为 1–6，上传和提交也占用云端名额。</li><li>已经提交的任务可以暂停查询。恢复后使用原来的任务编号继续查询。</li></ul><script>unsafe()</script><img src=x onerror=unsafe()><p>【商品视频处理】</p><p>• 保留成片，停止当前导出和本批后续任务。已完成的文件和原片都将保留。</p><p>使用本地商品处理功能仍需安装 Python 3、OpenCV 和 NumPy。视频翻译配音的批量操作仍逐个处理。</p>",
  };
}
function createUpdater() {
  const updater = new EventEmitter();
  updater.checkForUpdates = async () => {
    const info = release();
    updater.emit("update-available", info);
    return { updateInfo: info };
  };
  updater.downloadUpdate = async () => {
    updater.emit("download-progress", { percent: 50 });
    updater.emit("update-downloaded", release());
  };
  updater.quitAndInstall = () => false;
  return updater;
}
module.exports = { createUpdater, release };
