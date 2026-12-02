/* PDF 版面的公共脚本(nz-rates/pdf.html、example.html 共用):预览缩放、页码、读取利率、下载 PDF / 打印。 */
window.Sheet=(function(){
  var W=1123,H=794,$=function(id){return document.getElementById(id);};
  var LOGO={'ANZ':'anz','ASB':'asb','BNZ':'bnz','Westpac':'westpac','Kiwibank':'kiwibank','Heartland Bank':'heartland','Co-operative Bank':'coop','SBS Bank':'sbs','TSB Bank':'tsb',
    'Bank of China':'boc','China Construction Bank':'ccb','ICBC':'icbc','Bank of Baroda':'baroda','Bank of Baroda Freedom 60':'baroda','Rabobank':'rabobank','Revolut':'revolut'};
  var S={W:W,H:H,$:$,LOGO:LOGO,day:''};
  function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;}
  S.el=el;
  S.termLabel=function(m){return m<24?m+' 个月':(m/12)+' 年';};
  S.money=function(n){return '$'+Math.round(n).toLocaleString('en-NZ');};
  S.pc=function(x){return (Math.round(x*1000)/10)+'%';};
  // 银行 logo(没有图标的银行用等宽空位占住,名字才能对齐)
  S.logo=function(name,ph){
    if(LOGO[name]){var im=el('img');im.src='logos/'+LOGO[name]+'.png';im.alt='';return im;}
    return ph===false?document.createTextNode(''):el('span','ph');
  };
  // 文字里的 **粗体** 标记
  S.rich=function(e,text){text.split('**').forEach(function(t,i){e.append(i%2?el('b',null,t):document.createTextNode(t));});return e;};

  // 个人所得税累进税率(2025 年 4 月 1 日起),也是 RWT 各档的收入上限;税率调整时和 index.html 的计算器一起改
  S.BRACKETS=[[15600,0.105],[53500,0.175],[78100,0.30],[180000,0.33],[Infinity,0.39]];
  S.incomeTax=function(x){var tax=0,lo=0;S.BRACKETS.forEach(function(b){if(x>lo)tax+=(Math.min(x,b[0])-lo)*b[1];lo=b[0];});return tax;};
  // 收入从 a 涨到 b,这一段分别落在哪几档
  S.parts=function(a,b){var out=[],lo=0;S.BRACKETS.forEach(function(k){var f=Math.max(a,lo),t=Math.min(b,k[0]);if(t>f)out.push({amt:t-f,rate:k[1],lo:lo,hi:k[0]});lo=k[0];});return out;};
  // PIR:sal 是应税收入,inc 是 PIE 收入
  S.pirOf=function(sal,inc){return sal<=15600&&sal+inc<=53500?0.105:(sal<=53500&&sal+inc<=78100?0.175:0.28);};

  // 屏幕预览:按窗口宽度等比缩小
  S.fit=function(){
    var s=Math.min(1,(document.documentElement.clientWidth-(document.documentElement.className==='embed'?12:24))/W);
    document.querySelectorAll('.frame').forEach(function(f){
      f.style.width=(W*s)+'px';f.style.height=(H*s)+'px';
      f.firstElementChild.style.transform=s<1?'scale('+s+')':'none';
    });
  };
  // 页码:隐藏的版面(数据没读到)不算进总页数
  S.pages=function(){return Array.prototype.filter.call(document.querySelectorAll('.frame'),function(f){return !f.hidden;}).map(function(f){return f.firstElementChild;});};
  S.paginate=function(){var ps=S.pages();ps.forEach(function(s,i){var n=s.querySelector('.pn');if(n)n.textContent='第 '+(i+1)+' 页 / 共 '+ps.length+' 页';});};
  S.refresh=function(){S.fit();S.paginate();};
  function warn(text){$('tip').className='tip warn';$('tip').textContent=text;}

  // 读 rates.json:填好各页的更新日期,数据太旧时提示,然后把数据交给页面自己渲染
  S.loadRates=function(render){
    return fetch('data/rates.json',{cache:'no-cache'}).then(function(r){if(!r.ok)throw new Error(r.status);return r.json();}).then(function(d){
      var u=new Date(d.updated);
      S.day=u.toLocaleDateString('en-CA',{timeZone:'Pacific/Auckland'});  // YYYY-MM-DD
      S.updated='数据更新于 '+u.toLocaleDateString('zh-CN',{timeZone:'Pacific/Auckland',year:'numeric',month:'long',day:'numeric'})+'（新西兰时间）';
      document.querySelectorAll('.upd').forEach(function(e){e.textContent=S.updated;});
      render(d);
      var days=Math.floor((Date.now()-u.getTime())/864e5);
      if(days>=3)warn('注意：利率数据已有 '+days+' 天没有更新，可能与银行当前利率不一致。');
      S.refresh();$('btnPdf').disabled=false;
    }).catch(function(){warn('利率数据加载失败，请刷新页面重试。');});
  };

  // ---- 下载 PDF:每张版面渲染成一张图,各占 A4 横向的一页;库在点击时才加载 ----
  var LIBS=['https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js','https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'];
  function load(src){return new Promise(function(ok,no){var s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=function(){s.remove();no(new Error('load '+src));};document.head.append(s);});}
  var libs=null;
  function ready(){if(!libs)libs=Promise.all(LIBS.map(load)).catch(function(e){libs=null;throw e;});return libs;}
  function shot(sheet){
    // 克隆到离屏容器里按原尺寸渲染,不受预览缩放影响
    var box=el('div');box.id='shot';box.append(sheet.cloneNode(true));document.body.append(box);
    return window.html2canvas(box.firstElementChild,{scale:2,backgroundColor:'#ffffff',width:W,height:H,windowWidth:W+40,logging:false})
      .then(function(c){box.remove();return c;},function(e){box.remove();throw e;});
  }
  // opts.title:PDF 标题;opts.file:文件名(不含日期和扩展名)
  S.init=function(opts){
    window.addEventListener('resize',S.fit);S.refresh();
    if(/MicroMessenger/i.test(navigator.userAgent))$('wx').hidden=false;
    $('btnPrint').addEventListener('click',function(){window.print();});
    $('btnPdf').addEventListener('click',function(){
      var btn=$('btnPdf');btn.disabled=true;btn.textContent='正在生成…';
      ready().then(function(){
        // 一页一页渲染,避免同时开几张大画布
        return S.pages().reduce(function(acc,sh){return acc.then(function(cs){return shot(sh).then(function(c){cs.push(c);return cs;});});},Promise.resolve([]));
      }).then(function(cs){
        var pdf=new window.jspdf.jsPDF({orientation:'landscape',unit:'mm',format:'a4',compress:true});
        pdf.setProperties({title:opts.title+' '+S.day,author:'吴斯 Aaron Wu'});
        cs.forEach(function(c,i){if(i)pdf.addPage();pdf.addImage(c.toDataURL('image/jpeg',0.93),'JPEG',0,0,297,210);});
        pdf.save(opts.file+'-'+S.day+'.pdf');
        btn.disabled=false;btn.textContent='下载 PDF';
      }).catch(function(){
        btn.disabled=false;btn.textContent='下载 PDF';
        warn('PDF 组件没能加载或生成失败。可以改点「打印」，在打印窗口里把目标选成「另存为 PDF」。');
      });
    });
  };
  return S;
})();
