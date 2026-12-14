'use strict';
const font = require('./dashboard_font.js');
const W=1600,H=480;
const ATLAS=0x45534731;
const C={bg:0x080c12ff, panel:0x101822ff, edge:0x303b4cff, white:0xf3f6faff, muted:0xa7b7c9ff, gold:0x65c5ffff, green:0x69dbaaff, red:0xf34c62ff, blue:0x3487f5ff, navy:0x2356c4ff};
const cards=[
 {name:'esgMode',title:'Drive mode',detail:'Widget color profile'},
 {name:'esgRedline',title:'Redline',detail:'Start of red zone'},
 {name:'esgFlash',title:'Shift flash',detail:'Shift indicator threshold'},
 {name:'esgScale',title:'RPM scale',detail:'Displayed tachometer range'},
 {name:'esgBackdrop',title:'Dark backdrop',detail:'Widget background'},
 {name:'esgDemo',title:'Demo sweep',detail:'Simulated RPM display'},
];
const targets=cards.map((c,i)=>Object.assign({},c,{x:478+(i%3)*366,y:78+Math.floor(i/3)*166,w:350,h:150})).concat([{name:'native',x:1250,y:11,w:314,h:49}]);
class Draw {
 constructor(){this.u=[];}
 words(){return new Uint32Array(this.u);}
 f(x){return new Uint32Array(new Float32Array([x]).buffer)[0];}
 op(n,args,c){this.u.push(n,...args.map(x=>this.f(x)),c>>>0);}
 clear(c){this.u.push(1,c>>>0);}
 rect(x,y,w,h,c){this.op(2,[x,y,w,h],c);}
 box(x,y,w,h,r,c){this.op(4,[x,y,w,h,r],c);}
 border(x,y,w,h,r,l,c){this.op(5,[x,y,w,h,r,l],c);}
 arc(x,y,r0,r1,a,b,c){this.u.push(8,...[x,y,r0,r1,a,b].map(v=>this.f(v)),c>>>0,0,0,this.f(0),this.f(0));}
 center(s,x,y,size,c,max){
   const total=Array.from(String(s)).reduce((a,k)=>a+(font.glyphs[k]||font.glyphs["?"])[6],0);
   const scale=Math.min(size/font.size,max/Math.max(total,1));
   this.text(s,x-total*scale/2,y,size,c,max);
 }
 text(s,x,y,size,c,max){
   const chars=Array.from(String(s)).map(k=>font.glyphs[k]||font.glyphs['?']);
   let scale=size/font.size; const total=chars.reduce((a,g)=>a+g[6],0);
   if(max&&total*scale>max)scale=max/total;
   const glyphs=[];let pen=x;
   chars.forEach(g=>{const [gx,gy,w,h,l,t,advance]=g;if(w&&h)glyphs.push(pen+l*scale,y+t*scale,w*scale,h*scale,gx,gy,gx+w,gy+h);pen+=advance*scale;});
   if(glyphs.length)this.u.push(11,ATLAS,c>>>0,glyphs.length/8,...glyphs.map(v=>this.f(v)));
 }
}
function draw(reply,connected,selected,model){
 const d=new Draw(),settings=reply&&reply.settings,st=reply&&reply.status;
 const live=!!(connected&&st&&st.rpmSource==='hmictl'&&st.rpmLive&&typeof st.rpm==='number'&&Number.isFinite(st.rpm));
 const rpm=live?Math.max(0,Math.round(st.rpm)):null;
 d.clear(C.bg);
 // Subtle carbon weave in header only; never behind labels.
 for(let x=575;x<1225;x+=16)for(let y=12;y<60;y+=12){const odd=((x-575)/16+(y-12)/12)%2;d.rect(x,y,15,11,odd?0x0d141eff:0x101925ff);d.rect(x+(odd?9:1),y+2,5,7,0x131d2aff);}
 d.rect(24,25,5,31,C.gold);d.rect(31,25,5,31,C.navy);d.rect(38,25,5,31,C.red);d.text('ESAGONO',56,49,31,C.white);
 d.text('CLUSTER SETTINGS',263,49,20,C.muted);
 const back=targets[6];d.box(back.x,back.y,back.w,back.h,10,C.panel);d.border(back.x,back.y,back.w,back.h,10,selected===6?3:1,selected===6?C.gold:C.edge);d.text('Native settings',back.x+24,back.y+33,24,C.white);
 d.box(36,78,424,316,18,C.panel); d.border(36,78,424,316,18,1,C.edge);
 d.text(live?'LIVE ENGINE RPM':'ENGINE RPM',62,115,21,C.muted);
 d.arc(248,251,100,109,225,495,C.edge);
 for(let i=0;i<=9;i++){let a=225+i*30;d.arc(248,251,88,96,a-1,a+1,C.muted);}
 if(settings&&Number(settings.rpmMax)>0&&Number.isFinite(Number(settings.redline))){const start=225+270*Math.min(1,Math.max(0,Number(settings.redline)/Number(settings.rpmMax)));if(start<495)d.arc(248,251,100,109,start,495,C.red);}
 if(live&&settings&&Number(settings.rpmMax)>0){let f=Math.min(1,rpm/settings.rpmMax);if(f>0)d.arc(248,251,100,109,225,225+270*f,C.gold);}
 d.center(rpm===null?'--':String(rpm),248,261,62,C.white,172);d.center('rpm',248,294,21,C.muted,100);
 d.text(connected&&st?'Renderer: '+String(st.renderer):'Service disconnected',62,367,21,connected&&st&&st.renderer==='connected'?C.green:C.muted,370);
 targets.slice(0,6).forEach((t,i)=>{
    const selectedHere=i===selected; d.box(t.x,t.y,t.w,t.h,16,C.panel);d.border(t.x,t.y,t.w,t.h,16,selectedHere?3:1,selectedHere?C.gold:C.edge);
    d.text(t.title,t.x+20,t.y+35,24,C.muted,310);
    const row=model.ROWS.find(r=>r.name===t.name);
    let value=settings&&row?String(row.value(settings)):'--';
    if(t.name==='esgBackdrop'||t.name==='esgDemo'){const on=value==='On';d.box(t.x+260,t.y+52,65,31,16,on?C.green:C.edge);d.box(t.x+(on?294:264),t.y+56,23,23,12,C.white);}
    d.text(value,t.x+20,t.y+83,35,t.name==='esgRedline'||t.name==='esgFlash'?C.red:C.white,t.name==='esgBackdrop'||t.name==='esgDemo'?220:310);
    d.text(t.detail,t.x+20,t.y+124,19,C.muted,310);
 });
 d.text('Select a card to change its value. Reset in Native settings.',40,436,22,C.muted,1120);
 d.text('Parked use only',1317,436,19,C.muted,245);
 return d.words();
}
function hit(x,y){return targets.findIndex(t=>x>=t.x&&x<t.x+t.w&&y>=t.y&&y<t.y+t.h);}
module.exports={W,H,ATLAS,font,targets,draw,hit};
