"use strict";
const fs=require("node:fs"),path=require("node:path");
const {randomUUID}=require("node:crypto");
const labels={info:"信息",success:"成功",warn:"警告",error:"错误"};
const owned=/^\d{13}-[a-f0-9-]{36}\.jsonl$/;
function clean(value){
  return String(value??"").slice(0,3000)
    .replace(/https?:\/\/\S+|(?:[A-Za-z]:[\\/]|\\\\|\/(?:home|users|tmp)\/)[^\r\n]*/gi,"[路径已隐藏]")
    .replace(/(?:authorization|bearer|cookie|api[ _-]?key|access[ _-]?key|token|password|secret|密钥|密码)\b.*|(?:密钥|密码)\s*[:=：].*/gi,"[凭据已隐藏]")
    .replace(/(?:sk-|AIza|eyJ)[\w.-]+|[\w-]{32,}/g,"[已隐藏]")
    .replace(/[\x00-\x1f]+/g," ").slice(0,600);
}
function diagnostic(error){
  const text=String(error?.message||error||"");
  // Never store raw service responses, user text, shell output or request bodies.
  const rules=[
    [/401|403|鉴权|API.?Key|密钥|认证/i,"服务鉴权失败","在设置中检查对应功能的密钥和权限。"],
    [/429|限流|配额/,"请求受限","检查服务额度，稍后再试。"],
    [/timeout|超时|网络|fetch failed|ECONN/i,"网络连接失败或超时","检查网络连接后重试。"],
    [/ENOSPC|磁盘空间/,"磁盘空间不足","清理空间或选择其他输出目录。"],
    [/EACCES|EPERM|权限|只读/,"无法读写文件","检查文件占用和目录权限。"],
    [/变化|已移动|重新添加|ENOENT|不存在|删除/,"文件缺失或已变化","重新添加原视频并检查输出目录。"],
    [/框选|选区|背景|区域|主体|商品识别/,"商品或选区识别失败","重新框选完整商品，四周留少量背景。"],
    [/OpenCV|cv2|NumPy/i,"OpenCV 或 NumPy 处理异常","检查 Python 依赖和首帧选区。"],
    [/Python/i,"Python 运行环境异常","检查 Python 安装与环境变量。"],
    [/FFmpeg|ffprobe|编码|解码|读取视频|首帧|媒体处理器/i,"视频读取或编码失败","检查 FFmpeg、FFprobe 和视频编码。"],
    [/30 秒|1920|时长|分辨率/,"视频规格超出限制","检查时长及分辨率。"],
    [/格式|参数|无效|选项/,"输入或参数无效","检查文件格式与当前参数。"]
  ];
  const [,reason,fix]=rules.find(([re])=>re.test(text))||[null,"操作未完成","检查当前页面的错误提示和上一步操作后重试。"];
  const code=text.match(/\b(?:E[A-Z]{3,14}|HTTP\s*[45]\d\d|[45]\d\d)\b/)?.[0];
  return reason+(code?" ("+code+")":"")+"。建议："+fix;
}
function format(row){
  return [new Date(row.time).toLocaleString("zh-CN",{hour12:false}),labels[row.level],row.tool,row.title,row.detail].filter(Boolean).join("  ");
}
class ActivityLog{
  constructor(profile,limit=50*1024*1024){
    this.dir=path.join(profile,"activity-logs");this.limit=limit;this.revision=0;this.problem="";
    try{fs.mkdirSync(this.dir,{recursive:true});this.prune();}catch{this.problem="日志目录不可用，请检查磁盘权限。";}
  }
  files(){
    return fs.readdirSync(this.dir,{withFileTypes:true}).filter(f=>f.isFile()&&owned.test(f.name)).map(f=>f.name).sort().reverse();
  }
  prune(){
    const cutoff=Date.now()-14*86400000;
    let total=0;
    for(const name of this.files()){
      const file=path.join(this.dir,name),size=fs.statSync(file).size;
      if(Number(name.slice(0,13))<cutoff||total+size>this.limit)fs.unlinkSync(file);
      else total+=size;
    }
    this.total=total;
  }
  write(tool,level,title,detail=""){
    try{
      const time=Date.now(),line=JSON.stringify({id:randomUUID(),time,tool:clean(tool),level,title:clean(title),detail:clean(detail)})+"\n";
      const bytes=Buffer.byteLength(line);
      if(!this.file||time-this.start>=3600000||this.size+bytes>Math.min(512*1024,this.limit/4)){
        this.prune();this.start=time;this.size=0;
        this.sequence=Math.max(time,(this.sequence||0)+1);
        this.file=path.join(this.dir,this.sequence+"-"+randomUUID()+".jsonl");
      }
      fs.appendFileSync(this.file,line,{mode:0o600});this.total+=bytes;this.size+=bytes;
      if(this.total>this.limit)this.prune();
      this.problem="";
    }catch{this.problem="日志写入失败，请检查磁盘空间和权限。";this.file=null;}
    this.revision++;
  }
  async query(filter={},output){
    const {tool,level,from,to,keyword="",offset=0}=filter;
    const revision=this.revision,rows=[],needle=String(keyword).toLowerCase().slice(0,120);
    let count=0;
    for(const name of this.files()){
      const file=path.join(this.dir,name);
      let data;
      try{data=await fs.promises.readFile(file,"utf8");}catch(e){if(e.code==="ENOENT")continue;throw e;}
      let block="";
      for(const line of data.trim().split("\n").reverse()){
        let r;try{r=JSON.parse(line);}catch{continue;}
        if(!r||!Number.isFinite(r.time)||r.time<Date.now()-14*86400000||tool&&tool!==r.tool||level&&level!==r.level||from&&r.time<from||to&&r.time>=to)continue;
        if(needle&&!format(r).toLowerCase().includes(needle))continue;
        if(output)block+=format(r)+"\r\n";
        else if(count>=offset&&rows.length<100)rows.push(r);
        count++;
      }
      if(block)await output.writeFile(block);
    }
    return {rows,count,revision,problem:this.problem};
  }
  async export(file,filter){
    if(path.extname(file).toLowerCase()!==".txt")throw Error("请选择 TXT 文件。");
    const out=await fs.promises.open(file,"wx");
    try{await out.writeFile("\uFEFF视频工具箱 · 运行日志（最新在前）\r\n");return (await this.query(filter,out)).count;}
    finally{await out.close();}
  }
  clear(){
    this.file=null;this.revision++;
    for(const name of this.files())fs.unlinkSync(path.join(this.dir,name));
    this.total=0;this.problem="";
  }
}
module.exports={ActivityLog,diagnostic,format,clean};
