import subprocess,sys,json,tempfile,pathlib
import numpy as np
root=pathlib.Path.cwd()
ff=str((root/"../Infinite-Canvas-main/tools/ffmpeg/ffmpeg.exe").resolve())
def run(args,data=None):
    return subprocess.run([ff,"-hide_banner","-loglevel","error",*args],input=data,capture_output=True,check=True).stdout
with tempfile.TemporaryDirectory() as folder:
    base=pathlib.Path(folder)
    frames=[]
    for i in range(12):
        f=np.full((96,160,3),(191,166,125),dtype=np.uint8); x=28+2*i
        f[25:66,x:x+47]=[182,29,24]
        f[29:63,x+5:x+44]=[211,37,30]
        f[33:40,x+11:x+23]=[250,230,180]
        frames.append(f)
    source=str(base/"source.mp4")
    run(["-f","rawvideo","-pix_fmt","rgb24","-s","160x96","-r","12","-i","pipe:0","-f","lavfi","-i","sine=frequency=330:duration=1",
         "-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac","-t","1",source],b"".join(f.tobytes() for f in frames))
    for mode,ext in (("recolor","mp4"),("cutout","webm")):
        out=str(base/("processed."+ext))
        cfg=dict(ffmpeg=ff,width=160,height=96,fps=12,duration=1,mode=mode,source=source,target=out,box=[.125,.18,.51,.79],tolerance=40)
        cfg.update({"from":"#d3251e","to":"#2051d0"})
        p=subprocess.run([sys.executable,"app/product-video.py"],input=json.dumps(cfg).encode(),capture_output=True)
        if p.returncode: raise RuntimeError(p.stderr.decode("utf-8","replace"))
        opts=["-c:v","libvpx-vp9"] if mode=="cutout" else []
        data=run([*opts,"-i",out,"-an","-f","rawvideo","-pix_fmt","rgba","pipe:1"])
        pixels=np.frombuffer(data,dtype=np.uint8).reshape(-1,96,160,4)
        assert len(pixels)==12
        for i in (0,5,11):
            center=pixels[i,50,28+2*i+26]; bg=pixels[i,5,5]; logo=pixels[i,36,28+2*i+16]
            if mode=="cutout": assert center[3]>225 and bg[3]<5,(mode,i,center,bg)
            else: assert center[2]>center[0] and bg[0]>bg[2] and logo[0]>logo[2],(mode,i,center,bg,logo)
        print(mode,len(pixels),"verified")
