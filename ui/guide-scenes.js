"use strict";
// Capture only the initial markup, before any profile, key or project is loaded.
window.guideScenes=(()=>{
  const originals=new Map();
  for(const id of ["studioNav","toolHome","voiceModes","ttsView","subtitleView","enhanceView","productView","dubbingView","settingsDialog","queueDialog"]){
    originals.set(id,document.getElementById(id).cloneNode(true));
  }
  const pages={subtitle:"字幕擦除",enhance:"画质增强",tts:"字幕配音",dubbing:"视频翻译配音",product:"商品视频处理",home:"视频工具箱"};
  const lessons=[];
  function add(id,page,name,subtitle,steps,variant){
    if(page!=="home"){
      const start=[[ '[data-open-tool="'+page+'"]',"打开「"+pages[page]+"」",subtitle,{home:true} ]];
      if(variant)start.push(['[data-voice-mode="'+variant+'"]',"选择「"+({srt:"字幕配音",original:"视频配音",custom:"自定义配音"})[variant]+"」",variant==="srt"?"已有字幕文件或文字，只需要声音时选这里。":subtitle,{choose:true}]);
      steps=[...start,...steps];
    }
    lessons.push({id,page,name,subtitle,steps,variant});
  }
  const file=["#addFilesBtn","添加需要去字的视频","选一段能看清字幕的 MP4，也可以把视频拖到左边。"];
  const erase=["#startBtn","开始擦除","确认右侧的保存位置，再开始处理。真实任务会上传视频，完成后自动下载成片。"];
  const saved=["#startBtn","找到成片","完成后，原按钮会变成「打开成片文件夹」。原视频仍在原来的位置。",{result:true}];
  const pick=["#dubPick","添加视频","选择 MP4，最长 10 分钟。视频会出现在中间，左侧可以切换不同视频。"];
  const source=["#dubRecognize","识别说话内容","有清晰人声就用「识别原声」。知道语言时可先指定语种。只有画面文字时请用「识别画面字幕」。"];
  const verify=["#dubCues","核对文字和时间","播放原视频，对照检查商品名、价格和数字。需要修改时点开这一句，改好后保存。",{cue:true}];
  const voice=[
    ["#dubVoice","选择朗读的声音","选择音色后可以点「试听音色」。试听是固定样音，生成后才会读出你的文案。",{stage:3}],
    ["#dubGenerate","生成全片配音","先检查文案，再生成配音。超时表示朗读时间太长，可适配时长或调整语速。",{stage:3}],
    ["#dubPreview","听听配音效果","切到配音视频，检查朗读内容、每句停顿和画面是否对齐。超时或重叠时请先调整。",{stage:3,audio:true}],
    ["#dubOriginalVolume","选择要保留的原声","替换原人声选静音。想保留轻微环境声选 20%。调整后再预览一次。",{stage:4}],
    ['[data-dub-export="mp4"]',"保存配音视频","选「导出 MP4」得到有声音的视频。WAV 只有声音，SRT 只有字幕。记住保存时选择的文件夹。",{stage:4}]
  ];
  const box=[.335,.055,.665,.89],caption=[.215,.806,.785,.97];
  add("setup","home","第一次使用，怎么设置？","只配置要用的服务",[
    ["#studioSettings","打开设置","先确定你要做什么，不用把所有密钥都填一遍。示例中的输入框不会保存内容。"],
    ["#apiKeyInput","擦除字幕或增强画质","这两项共用第一个输入框。只需要配音时，可以跳过这一项。",{settings:true}],
    ["#videoKeyTest","验证并保存","在实际设置里粘贴对应密钥，再点它。看到验证成功后就可以回到任务。",{settings:true}],
    ["#ttsKey","识别、翻译和配音","用原声识别、画面字幕识别、翻译或默认配音时，在这里配置。另一项语音密钥只给对应的配音模型用。",{settings:true}],
    ["#ttsConnect","检查连接结果","验证成功后关闭设置。失败时先检查密钥和网络，按提示处理。商品换色和抠像只需要本机处理组件。",{settings:true}]
  ]);
  add("auto","subtitle","去掉视频底部字幕","底部有一行或两行对白",[
    file,['[data-preset="subtitle"]',"选「底部字幕」","处理画面下半部分的普通字幕。文字在上方时，请看手动框选教程。"],
    erase,["#compareBtn","对比原片和成片","打开对比，检查文字是否清除、商品细节是否完好。",{result:true}],saved
  ]);
  add("region","subtitle","框选要擦掉的文字","只去掉指定区域，保留其他文字",[
    file,['[data-preset="text"]',"选「画面文字」","它会开启手动框选。只框需要去掉的文字，避免把商品上的标志圈进去。"],
    ["#sampleFilm","拖框包住整行字幕","按住左键，从虚线框左上角拖到右下角再松开。框太小会漏字，框太大会影响商品。",{drag:caption,live:"#selectionOverlay"}],
    erase,saved
  ]);
  add("enhance","enhance","让模糊的视频更清晰","适合商品展示和细节镜头",[
    ["#enhanceAdd","添加原视频","尽量选择最初拍摄的文件，多次压缩会丢失细节。"],
    ['[data-preset="general"]',"选择通用清晰","日常商品视频先试 1080P。想快一点选快速增强。老素材可试老片修复。"],
    ["#enhanceFolder","看清保存位置","成片会自动下载到这里。要换文件夹，请在开始前修改。"],
    ["#enhanceStart","开始增强","检查参数后开始。等待处理时可以打开队列查看进度。"],
    ["#enhanceCompare","对比画质","看杯盖边缘和杯身纹理。检查完点「打开成片文件夹」。",{result:true}]
  ]);
  add("tts","tts","把文字或 SRT 读出来","只需要一段音频，导出 WAV",[
    ["#ttsImport","导入字幕文件","选一个 SRT 文件。没有字幕文件，也可以直接在中间输入文案。"],
    ["#ttsSelectAll","选中要读的文字","全选会把字幕合并到中间。也可以只选连续几句。超过 3000 个字符请分段。"],
    ["#ttsText","检查要朗读的文案","在这里改错别字，给句子加上标点，朗读时会更自然。"],
    ["#ttsAudition","试听一种声音","先选择语言和音色。内置试听是固定样音，不会朗读你的文案。",{audio:true}],
    ["#ttsGenerate","生成配音","检查中间的文字和右侧语速。正常语速是 0%，正数更快，负数更慢。"],
    ["#ttsExport","保存声音文件","生成后先播放检查，点「导出 WAV」保存。要导出带画面的视频，请用视频配音。",{result:true}]
  ],"srt");
  add("original","tts","给有人声的视频换个声音","照原文朗读，保留原来的语言",[pick,source,verify,...voice],"original");
  add("ocr","tts","按画面上的字幕配音","没有人声也没有 SRT 文件",[
    pick,["#dubOcrRegion","选择字幕位置","默认识别画面底部 35%。如果字幕在别处，点击「框选区域」。"],
    ["#sampleFilm","拖出识别范围","框住字幕可能出现的范围，不要框到商品广告文字。",{drag:caption,live:"#dubOcrOverlay"}],
    ["#dubOcr","识别画面字幕","字幕变化快时可选择精细识别。识别完成后，先核对标记为存疑的内容。"],verify,...voice
  ],"original");
  add("custom","tts","给无声视频加解说","自己写文案，指定什么时候开始朗读",[
    pick,["#scriptText","输入第一句解说","每个镜头写一句。只介绍画面中的商品，先用一句简短的文案试试。"],
    ["#scriptStart","设置起止时间","单位是秒。本例从第 0 秒读到第 5 秒。多句文案的时间不要重叠。"],
    ["#scriptAdd","把文案加入时间轴","添加后中间会出现这句文案。可以继续添加下一句，也可以直接配音。"],...voice
  ],"custom");
  add("translate","dubbing","把视频翻译成外语","保留商品原意，生成外语解说",[
    pick,source,verify,
    ["#dubLocale","选择目标语言","这里选择观众听到的语言。例如给泰国观众看，就选择泰语。",{stage:1}],
    ["#dubTranslate","翻译字幕","点击翻译，等待每句原文旁边出现译文。翻译本身不会生成声音。",{stage:1}],
    ["#dubReview","检查译文疑点","重点核对规格、单位、价格和促销条件。有疑点可只修正单句，再次核对。",{stage:2}],...voice
  ]);
  const product=[
    ["#productPick","添加商品视频","使用不超过 30 秒、最长边不超过 1920 像素的单镜头视频，首帧要能看清商品。"],
    ["#sampleFilm","框住整个商品","拖动虚线框左上角到右下角。把杯盖和杯底也框进来，四周留一点背景。",{drag:box,live:"#productFrame"}]
  ];
  add("color","product","给商品换颜色","保留背景，把蓝色杯子换成红色",[
    ...product,["#productSample","从首帧取色","确认处理方式是商品换色，然后点「从首帧取色」。"],
    ["#sampleFilm","吸取商品原色","点杯身蓝色的地方，避开反光、阴影和背景。",{point:[.53,.55],live:"#productFrame"}],
    ["#productTo","选一个目标颜色","本例选择红色。漏色就适当提高色差容差，背景也变色就降低容差。"],
    ["#productPreview","先看首帧效果","检查杯盖和背景有没有误变色。效果不理想时，重新取色或调整容差。"],
    ["#productCompare","检查换色前后","杯身变成红色，背景和高光仍然保留。实际效果会受光照和相近颜色影响。",{result:true}],
    ["#productExport","导出换色视频","确认效果后保存为 MP4。播放成片检查商品移动时是否漏色。",{result:true}]
  ]);
  add("cut","product","去掉商品背景","保留商品，导出透明视频",[
    ...product,["#productMode","选择主体抠像","将处理方式改成「主体抠像 · 透明 WebM」。"],
    ["#productPreview","预览抠像边缘","观察杯盖和轮廓是否完整，有缺口就重新框选。"],
    ["#productExport","导出透明视频","方格代表透明区域。导出 WebM 后，在支持透明通道的剪辑软件中叠加背景。",{result:true}]
  ]);
  add("queue","home","查看进度或取消任务","分清取消排队、停止等待和云端取消",[
    ["#queueOpen","打开队列","字幕擦除和画质增强共用队列。这里能看到正在上传、处理中和下载中的视频。"],
    ["#limitUpload","设置同时上传数量","默认同时上传 2 个。网络慢可以调到 1。云端名额还包括正在上传和提交的任务。",{queue:true}],
    ["#mockCancel","取消排队","未开始的任务可以取消排队，已选参数仍会保留。只取消一项就点对应行。",{queue:true,live:"#queueRows"}],
    ["#mockStop","停止等待或申请取消","停止等待只暂停本地查询。要终止云端任务请申请取消，只有收到成功回执才算取消。",{queue:true,live:"#queueRows"}]
  ]);
  return {originals,lessons,pages};
})();
