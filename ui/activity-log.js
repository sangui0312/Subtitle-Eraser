"use strict";
(()=>{
  const $=id=>document.getElementById(id),api=window.eraser.logs;
  const dialog=$("activityDialog"),list=$("logRows"),labels={error:"错误",warn:"警告",success:"成功",info:"信息"};
  let offset=0,revision,serial=0,timer,search,loading=false;
  function notice(text="",error=false){
    $("logNotice").textContent=text;$("logNotice").toggleAttribute("data-error",error);
  }
  function filters(){
    return {tool:$("logTool").value,level:$("logLevel").value,keyword:$("logSearch").value.trim(),
      from:$("logTime").value?Date.now()-Number($("logTime").value)*3600000:0};
  }
  function element(name,text){
    const node=document.createElement(name);node.textContent=text;return node;
  }
  async function read(auto=false){
    if(!dialog.open||auto&&(loading||offset||!$("logLive").checked||list.scrollTop>0||list.querySelector("details[open]")))return;
    const id=++serial,filter=filters();
    loading=true;
    try{
      const data=await api.read({...filter,offset,revision:auto?revision:undefined});
      if(!data||id!==serial)return;
      revision=data.revision;
      if(data.problem)notice(data.problem,true);
      const fragment=document.createDocumentFragment();
      data.rows.forEach((row,i)=>{
        const item=document.createElement("details"),header=document.createElement("summary");
        item.className="log-row";item.dataset.level=row.level;
        const stamp=new Date(row.time).toLocaleString("sv-SE").slice(5);
        header.append(element("time",stamp),element("b",labels[row.level]),element("strong",row.tool),element("span",row.title+(row.detail?" · "+row.detail:"")));
        const copy=element("button","复制详情");copy.className="text-button";
        copy.onclick=async()=>{
          try{await api.copy({filter,id:row.id,time:row.time});notice("详情已复制");}
          catch(e){notice(e.message,true);}
        };
        item.append(header,element("p",row.title+" · "+(row.detail||"无附加信息")),copy);fragment.append(item);
      });
      if(!data.count)fragment.append(element("p","暂无符合条件的记录"));
      list.replaceChildren(fragment);list.scrollTop=0;
      $("logCount").textContent=data.count?"第 "+(offset+1)+"–"+(offset+data.rows.length)+" 条，共 "+data.count+" 条":"共 0 条";
      $("logPrev").disabled=offset===0;$("logNext").disabled=offset+100>=data.count;
      $("logExport").disabled=!data.count;
    }catch(e){if(id===serial)notice("读取失败，请检查本地日志目录。",true);}
    finally{if(id===serial)loading=false;}
  }
  function reset(){offset=0;notice();void read();}
  $("studioLogs").onclick=()=>{
    dialog.showModal();reset();timer=setInterval(()=>read(true),1500);
  };
  $("logClose").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{clearInterval(timer);clearTimeout(search);serial++;loading=false;});
  for(const name of ["logTool","logLevel","logTime"])$(name).onchange=reset;
  $("logSearch").oninput=()=>{clearTimeout(search);search=setTimeout(reset,180);};
  $("logReset").onclick=()=>{for(const id of ["logTool","logLevel","logTime","logSearch"])$(id).value="";reset();};
  $("logPrev").onclick=()=>{offset=Math.max(0,offset-100);void read();};
  $("logNext").onclick=()=>{offset+=100;void read();};
  $("logClear").onclick=async()=>{
    if(!confirm("清空全部工具的本地运行日志？此操作无法撤销，视频、任务和已导出的文件会保留。"))return;
    try{await api.clear();reset();notice("已清空全部日志");}catch{notice("清空失败，请检查日志目录权限。",true);}
  };
  $("logExport").onclick=async()=>{
    try{
      $("logExport").disabled=true;
      const count=await api.export(filters());notice(count===null?"已取消导出":"已导出 "+count+" 条记录");
    }catch(e){notice(e.message,true);}
    finally{$("logExport").disabled=false;}
  };
})();
