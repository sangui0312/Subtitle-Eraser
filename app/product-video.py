"""Offline, first-frame-guided product segmentation for one continuous shot."""
import json
import math
import os
import subprocess
import sys

import cv2
import numpy as np


def rgb(value):
    return np.frombuffer(bytes.fromhex(value[1:]), dtype=np.uint8).copy()


def read_frame(stream, count):
    data = stream.read(count)
    if not data:
        return None
    if len(data) != count:
        raise RuntimeError("解码未能读完一帧。")
    return data


def segment(frame, first_rect, previous_gray, previous):
    gray = cv2.cvtColor(frame, cv2.COLOR_RGB2GRAY)
    seeds = np.zeros(gray.shape, dtype=np.uint8)
    bg, fg = (np.zeros((1, 65), np.float64) for _ in range(2))
    if previous is None:
        cv2.grabCut(cv2.cvtColor(frame, cv2.COLOR_RGB2BGR), seeds, first_rect, bg, fg, 4, cv2.GC_INIT_WITH_RECT)
    else:
        points = cv2.goodFeaturesToTrack(previous_gray, maxCorners=100, qualityLevel=0.02, minDistance=4, mask=previous)
        dx = dy = 0.0
        if points is not None:
            moved, valid, _ = cv2.calcOpticalFlowPyrLK(previous_gray, gray, points, None)
            if moved is not None and valid is not None and np.count_nonzero(valid) >= 3:
                delta = (moved - points)[valid.reshape(-1) == 1].reshape(-1, 2)
                dx, dy = np.median(delta, axis=0)
        if not np.isfinite([dx, dy]).all() or max(abs(dx), abs(dy)) > min(gray.shape) / 6:
            raise RuntimeError("商品位移过快，已停止。请分段并在首帧重新框选。")
        moved_mask = cv2.warpAffine(previous, np.float32([[1, 0, dx], [0, 1, dy]]), (gray.shape[1], gray.shape[0]), flags=cv2.INTER_NEAREST)
        outer = cv2.dilate(moved_mask, np.ones((15, 15), np.uint8))
        inner = cv2.erode(moved_mask, np.ones((5, 5), np.uint8))
        seeds[outer != 0] = cv2.GC_PR_BGD
        seeds[moved_mask != 0] = cv2.GC_PR_FGD
        seeds[inner != 0] = cv2.GC_FGD
        if not np.any(inner):
            raise RuntimeError("商品轮廓过小，已停止。请用主体更清楚的短片。")
        cv2.grabCut(cv2.cvtColor(frame, cv2.COLOR_RGB2BGR), seeds, None, bg, fg, 1, cv2.GC_INIT_WITH_MASK)
    mask = ((seeds == cv2.GC_FGD) | (seeds == cv2.GC_PR_FGD)).astype(np.uint8) * 255
    area = cv2.countNonZero(mask)
    if area < 24 or (previous is not None and not 0.40 <= area / max(1, cv2.countNonZero(previous)) <= 2.5):
        raise RuntimeError("未能稳定跟住商品。请缩短片段、避免镜头切换，并重新框选。")
    return gray, mask


def colorize(frame, alpha, src_color, dst_color, tolerance):
    # Restrict color correction inside the tracked silhouette and preserve source lightness.
    lab = cv2.cvtColor(frame, cv2.COLOR_RGB2LAB)
    src = cv2.cvtColor(src_color.reshape(1, 1, 3), cv2.COLOR_RGB2LAB)[0, 0].astype(np.float32)
    dst = cv2.cvtColor(dst_color.reshape(1, 1, 3), cv2.COLOR_RGB2LAB)[0, 0].astype(np.float32)
    chroma = lab[:, :, 1:].astype(np.float32)
    distance = np.linalg.norm(chroma - src[1:], axis=2)
    weight = np.clip(1.0 - (distance - tolerance * 0.55) / max(1, tolerance * 0.45), 0, 1) * (alpha / 255.0)
    adjusted = lab.copy()
    adjusted[:, :, 1:] = np.clip(chroma + (dst[1:] - src[1:]) * weight[:, :, None], 0, 255).astype(np.uint8)
    changed = cv2.cvtColor(adjusted, cv2.COLOR_LAB2RGB)
    frame[weight > 0] = changed[weight > 0]
    return frame


def render(cfg):
    ff = cfg["ffmpeg"]
    w, h = cfg["width"], cfg["height"]
    rate, duration, mode = cfg["fps"], cfg["duration"], cfg["mode"]
    if not (w % 2 == h % 2 == 0 and 16 <= min(w, h) and max(w, h) <= 1920 and 0 < duration <= 30 and 1 <= rate <= 30):
        raise RuntimeError("当前支持不超过 30 秒、最长边 1920 的视频。")
    sw, sh = [max(16, round(n * min(1, 448 / max(w, h)))) for n in (w, h)]
    x0, y0, x1, y1 = cfg["box"]
    sx, sy = max(1, round(x0 * sw)), max(1, round(y0 * sh))
    ex, ey = min(sw - 1, round(x1 * sw)), min(sh - 1, round(y1 * sh))
    if ex - sx < 12 or ey - sy < 12:
        raise RuntimeError("请选择更大的商品区域，并在框内留一点背景。")
    options = [ff, "-hide_banner", "-loglevel", "error", "-nostdin"]
    decoder = options + ["-i", cfg["source"], "-map", "0:V:0", "-an", "-vf", f"fps={rate},scale={w}:{h},setsar=1", "-t", str(duration),
                         "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"]
    transparent = mode == "cutout"
    if cfg.get("preview"):
        data = subprocess.check_output(decoder[:-1] + ["-frames:v", "1", "pipe:1"], timeout=30,
                                       creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0)
        frame = np.frombuffer(data, dtype=np.uint8).reshape(h, w, 3).copy()
        small = cv2.resize(frame, (sw, sh), interpolation=cv2.INTER_AREA)
        _, mask = segment(small, (sx, sy, ex - sx, ey - sy), None, None)
        alpha = cv2.resize(cv2.GaussianBlur(mask, (3, 3), 0), (w, h), interpolation=cv2.INTER_LINEAR)
        if transparent:
            image = np.dstack((frame[:, :, ::-1], alpha))
        else:
            image = colorize(frame, alpha, rgb(cfg["from"]), rgb(cfg["to"]), cfg["tolerance"])[:, :, ::-1]
        ok, png = cv2.imencode(".png", image)
        if not ok:
            raise RuntimeError("首帧预览生成失败。")
        with open(cfg["target"], "xb") as output:
            output.write(png)
        return
    encoder = options + ["-y", "-f", "rawvideo", "-pix_fmt", "rgba" if transparent else "rgb24",
                         "-s", f"{w}x{h}", "-r", str(rate), "-i", "pipe:0", "-i", cfg["source"],
                         "-map", "0:v:0", "-map", "1:a:0?", "-t", str(duration),
                         "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0",
                         "-b:v", "0", "-crf", "25", "-deadline", "good", "-cpu-used", "4", "-c:a", "libopus"] if transparent else \
              options + ["-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(rate), "-i", "pipe:0",
                         "-i", cfg["source"], "-map", "0:v:0", "-map", "1:a:0?", "-t", str(duration), "-c:v", "libx264",
                         "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart"]
    try:
        flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        with subprocess.Popen(decoder, stdout=subprocess.PIPE, creationflags=flags) as dec:
            with subprocess.Popen(encoder + [cfg["target"]], stdin=subprocess.PIPE, creationflags=flags) as enc:
                previous = previous_gray = None
                count = 0
                try:
                    while True:
                        if cfg.get("stopFile") and os.path.isfile(cfg["stopFile"]):
                            raise RuntimeError("已取消本机处理。")
                        data = read_frame(dec.stdout, w * h * 3)
                        if data is None:
                            break
                        frame = np.frombuffer(data, dtype=np.uint8).reshape(h, w, 3).copy()
                        small = cv2.resize(frame, (sw, sh), interpolation=cv2.INTER_AREA)
                        previous_gray, previous = segment(small, (sx, sy, ex - sx, ey - sy), previous_gray, previous)
                        alpha = cv2.resize(cv2.GaussianBlur(previous, (3, 3), 0), (w, h), interpolation=cv2.INTER_LINEAR)
                        if transparent:
                            clean = frame.copy()
                            clean[alpha == 0] = 0
                            output = np.dstack((clean, alpha))
                        else:
                            output = colorize(frame, alpha, rgb(cfg["from"]), rgb(cfg["to"]), cfg["tolerance"])
                        enc.stdin.write(output.tobytes())
                        count += 1
                        if count == 1 or count % 10 == 0:
                            print(json.dumps({"frame": count, "total": max(1, math.ceil(rate * duration))}), flush=True)
                    enc.stdin.close()
                    if dec.wait() != 0 or enc.wait() != 0 or not count:
                        raise RuntimeError("媒体编码失败，未生成成片。")
                except BaseException:
                    if enc.poll() is None:
                        enc.kill()
                    if dec.poll() is None:
                        dec.kill()
                    raise
    except BrokenPipeError as exc:
        raise RuntimeError("媒体处理器提前退出，未生成成片。") from exc


if __name__ == "__main__":
    try:
        cv2.setNumThreads(2)
        render(json.loads(sys.stdin.buffer.read().decode("utf-8")))
    except Exception as exc:
        sys.stderr.buffer.write((str(exc) + "\n").encode("utf-8", "replace"))
        sys.exit(1)
