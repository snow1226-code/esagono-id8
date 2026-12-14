'use strict';
const assert=require('assert'),EventEmitter=require('events');
const {Dashboard,words}=require('../src/dashboard.js'), gfx=require('../src/dashboard_draw.js'), model=require('../src/settings_model.js');
const X={READY:0x4d520101,STATE:0x4d520102,GRAB:0x4d520002,CCU:0x4d520103};
const reply={settings:{mode:'sport',redline:7500,flashRpm:7800,rpmMax:9000,backdrop:true,demo:false},status:{renderer:'connected',rpmSource:'hmictl',rpmLive:true,rpm:656}};
function scenario(caps,front=true){
 let visible=true,pressed=[],sent=[];
 class Socket extends EventEmitter{write(b){sent.push([b.readUInt32LE(0),b.slice(8)]);}destroy(){this.destroyed=true;}}
 const s=new Socket(),d=new Dashboard({visible:()=>visible,press:r=>pressed.push(r.name),connect:()=>s,status:()=>{}});
 d.update(reply,true);d.start();s.emit('connect');
 d.event(X.READY,words([1,1,caps,0,0,0,0,0,76,2880,764,1024,60000]));
 if(caps!==135){assert.ok(!d.sock);assert.deepStrictEqual(sent.map(x=>x[0]),[1]);return;}
 d.event(101,words([4,2880,960,1]));
 assert.ok(d.active);assert.ok(!d.usable());
 const kinds=sent.map(x=>x[0]);assert.ok(kinds.includes(7)&&kinds.includes(3)&&kinds.indexOf(7)<kinds.indexOf(3));
 assert.ok(!kinds.includes(X.GRAB)&&!kinds.includes(9));
 d.event(X.STATE,words([1,0,front?1:0]));
 if(!front){assert.ok(!d.active&&!d.sock);assert.deepStrictEqual(pressed,[]);assert.ok(!sent.some(x=>x[0]===X.GRAB&&x[1].readUInt32LE(0)===1));return;}
 assert.ok(d.active);assert.ok(!d.usable());
 d.event(X.STATE,words([1,1,1]));assert.ok(d.usable());
 const tap=(i,phase)=>{let b=Buffer.alloc(12);b.writeUInt32LE(phase,0);b.writeFloatLE(gfx.targets[i].x+1,4);b.writeFloatLE(gfx.targets[i].y+1,8);d.event(105,b);};
 tap(0,3);assert.deepStrictEqual(pressed,[]);
 tap(0,1);tap(1,2);tap(1,3);assert.deepStrictEqual(pressed,[]);
 tap(0,1);tap(0,3);assert.deepStrictEqual(pressed,['esgMode']);
 assert.ok(sent.some(x=>x[0]===X.GRAB&&x[1].readUInt32LE(0)===1&&x[1].readUInt32LE(4)===3));
 d.event(X.STATE,words([1,0,0]));assert.ok(!d.active&&!d.sock);
 tap(1,1);tap(1,3);assert.deepStrictEqual(pressed,['esgMode']);
 assert.ok(sent.some(x=>x[0]===X.GRAB&&x[1].readUInt32LE(0)===0));
}
scenario(7);scenario(135);scenario(135,false);
const u=gfx.draw(reply,true,0,model);assert.ok(u.length>1000);assert.ok(u[0]===1);
console.log('OK: foreground and capability gate, explicit touch, loss releases controls, no legacy draw');
