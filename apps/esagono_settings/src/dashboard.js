'use strict';
const net=require('net'), zlib=require('zlib');
const gfx=require('./dashboard_draw.js');
const model=require('./settings_model.js');
const X={MODE:0x4d520001,GRAB:0x4d520002,READY:0x4d520101,STATE:0x4d520102,CCU:0x4d520103};
function words(a){const b=Buffer.alloc(a.length*4);a.forEach((v,i)=>b.writeUInt32LE(v>>>0,i*4));return b;}
function floats(a){const b=Buffer.alloc(a.length*4);a.forEach((v,i)=>b.writeFloatLE(v,i*4));return b;}
function frame(type,p){const n=p.length, out=Buffer.alloc(8+((n+3)&~3));out.writeUInt32LE(type,0);out.writeUInt32LE(out.length-8,4);p.copy(out,8);return out;}
class Dashboard{
 constructor(opts){this.opts=opts;this.sock=null;this.active=false;this.front=false;this.selected=0;this.reply=null;this.connected=false;}
 start(){
   if(this.sock||!this.opts.visible())return;
   // The renderer bypasses its foreground gate for root clients. Never use it as root.
   if(typeof process.getuid!=='function'||process.getuid()===0){if(this.opts.status)this.opts.status('Native view: foreground isolation unavailable');return;}
   this.front=false;this.active=false;this.info=null;this.ready=false;this.onScreen=false;this.selected=0;this.prev=null;this.down=-1;this.buf=Buffer.alloc(0);
   let s;
   try{s=(this.opts.connect||net.createConnection)('/run/mgu-render/render.sock');}catch(e){this.stop('Renderer unavailable');return;}
   this.sock=s;
   s.on('connect',()=>{if(this.sock===s)this.send(1,Buffer.from('esagono_settings\0proto=mgu-render/1'));});
   s.on('data',b=>{if(this.sock!==s)return;try{this.data(b);}catch(e){this.stop('Graphics unavailable');}});
   s.on('error',()=>{if(this.sock===s)this.stop('Renderer unavailable');});
   s.on('close',()=>{if(this.sock===s)this.stop('Renderer disconnected');});
   this.timeout=setTimeout(()=>{if(!this.onScreen)this.stop(this.ready?'Native view: no visible frame':'Native view: renderer handshake timeout');},5000);
 }
 send(t,p){if(this.sock&&!this.sock.destroyed)this.sock.write(frame(t,p));}
 data(b){this.buf=Buffer.concat([this.buf,b]);while(this.buf.length>=8){const t=this.buf.readUInt32LE(0),n=this.buf.readUInt32LE(4);if(n>1024*1024)throw Error('frame too large');if(this.buf.length<8+n)return;const p=this.buf.slice(8,8+n);this.buf=this.buf.slice(8+n);this.event(t,p);if(!this.sock)return;}}
 event(t,p){
   if(t===X.READY&&p.length>=52){const modes=p.readUInt32LE(4),caps=p.readUInt32LE(8);
     // Require foreground gate, touch, controller and partial controller hold.
     if(!(modes&1)||(caps&135)!==135){this.stop('Native view: graphics controls unavailable');return;}
     this.info={x:p.readInt32LE(28),y:p.readInt32LE(32),w:p.readInt32LE(36),h:p.readInt32LE(40)};
   }else if(t===101&&p.length>=16){
     const w=p.readUInt32LE(4),h=p.readUInt32LE(8),a=this.info;
     // Only the renderer-advertised app rectangle, never the whole vehicle display.
     if(!a||a.x<0||a.y<0||a.w<1000||a.h<350||a.x+a.w>w||a.y+a.h>h||a.h>=h||a.w>4096){this.stop('Native view: invalid app area');return;}
     const inset=Math.round(a.w*.055),pw=a.w-inset,scale=Math.min(pw/gfx.W,a.h/gfx.H);
     const place=Buffer.alloc(28);[a.x+inset,a.y,pw,a.h].forEach((v,i)=>place.writeInt32LE(v,i*4));
     [scale,(pw-gfx.W*scale)/2,(a.h-gfx.H*scale)/2].forEach((v,i)=>place.writeFloatLE(v,16+i*4));
     this.ready=true;this.send(X.MODE,words([1]));this.send(2,place);this.send(4,Buffer.concat([words([gfx.ATLAS,gfx.font.width,gfx.font.height]),zlib.inflateSync(Buffer.from(gfx.font.alpha,'base64'))]));
     this.send(12,words([5]));
     // Renderer 0.6.34 emits its initial X_STATE on SHOW or a drawn frame, not PLACE.
     // Its required non-root foreground gate independently hides our layer until our uid is in front.
     this.show();
   }else if(t===X.STATE&&p.length>=12){
     this.front=!!p.readUInt32LE(8);this.onScreen=!!p.readUInt32LE(4);
     if(!this.front&&this.active){this.stop('Native settings');return;}
     if(p.readUInt32LE(0)!==1&&this.active){this.stop('Native view: unexpected renderer mode');return;}
     if(this.active&&this.onScreen&&!this.grabbed){
       clearTimeout(this.timeout);this.grabbed=true;
       // Only knob and press; tilt/back remain native. Touch claims only on visible app controls.
       let claims=[words([gfx.targets.length])];gfx.targets.forEach(r=>claims.push(floats([r.x,r.y,r.w,r.h])));this.send(9,Buffer.concat(claims));this.send(X.GRAB,words([1,3]));
     }else if(this.active&&!this.onScreen&&this.grabbed){this.stop('Native settings');}
   }else if(t===102){if(this.active&&this.front&&this.opts.visible())this.paint();}
   else if(t===103){const reason=p.toString('utf8').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,100);this.stop('Graphics error: '+reason);}
   else if(t===106){this.stop('Native settings');}
   else if(t===105&&p.length>=12&&this.usable()){
     const phase=p.readUInt32LE(0),i=gfx.hit(p.readFloatLE(4),p.readFloatLE(8));
     if(phase===1)this.down=i;
     else if(phase===2&&i!==this.down)this.down=-1;
     else if(phase===3){const start=this.down;this.down=-1;if(i>=0&&i===start){this.selected=i;this.activate(i);}}
     else this.down=-1;
   }else if(t===X.CCU&&p.length>=5&&this.usable()){
     const k=p.readUInt16BE(1),pb=p[3],prev=this.prev;this.prev={k,pb};
     if(!prev||pb===15)return;
     const d=((k-prev.k+32768)&65535)-32768;
     if(d&&Math.abs(d)<=16)this.selected=(this.selected+d%7+7)%7;
     if((pb===1||pb===2)&&prev.pb===0)this.activate(this.selected);
   }
 }
 usable(){return this.active&&this.front&&this.onScreen&&this.grabbed&&this.opts.visible();}
 show(){
   if(!this.sock||!this.ready||this.active||!this.opts.visible())return;
   this.active=true;this.paint(true);this.send(3,words([1]));
   this.heartbeat=setInterval(()=>{if(!this.opts.visible()){this.stop('Native settings');return;}if(this.grabbed&&this.front)this.send(X.GRAB,words([1,3]));this.paint();},500);
 }
 paint(initial=false){if(!this.active||(!initial&&!this.front)||!this.opts.visible())return;const u=gfx.draw(this.reply,this.connected,this.selected,model);this.send(7,Buffer.from(u.buffer,u.byteOffset,u.byteLength));}
 update(reply,connected){this.reply=reply;this.connected=connected;}
 activate(i){if(!this.usable())return;const t=gfx.targets[i];if(!t)return;if(t.name==='native'){this.stop('Native settings');return;}
   const row=model.ROWS.find(r=>r.name===t.name);
   if(row&&this.connected&&this.reply&&this.reply.settings)this.opts.press(row);
 }
 stop(message){
   clearTimeout(this.timeout);clearInterval(this.heartbeat);const s=this.sock;
   if(s){if(this.ready){try{this.send(X.GRAB,words([0]));this.send(9,words([0]));this.send(3,words([0]));}catch(e){}}this.sock=null;s.destroy();}
   this.active=this.front=this.onScreen=this.grabbed=this.ready=false;this.prev=null;this.down=-1;
   if(message&&this.opts.status)this.opts.status(message);
 }
}
module.exports={Dashboard,frame,words};
