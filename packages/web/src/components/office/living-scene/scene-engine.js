/* Living Scene engine (ES module)
 * createLivingScene(canvas, {theme:'office'|'dog'|'cat', demo, time:'auto'|'day'|'night', slots, onUpdate})
 * 브라우저 전용: 컴포넌트 마운트 후(useEffect 안)에서만 호출하세요. */
function createLivingScene(cv,opts){
opts=opts||{};
/* ---------- 기본 ---------- */
const ISOG={cols:20,rows:20,wall:0,lw:576,lh:324,iso:{ox:288,oy:100,k:.56}};
const GRIDS={office:Object.assign({bg:'#2c3e50'},ISOG),dog:Object.assign({bg:'#2f5a5c'},ISOG),cat:Object.assign({bg:'#2f5470'},ISOG)};
const GR=GRIDS[opts.theme]||GRIDS.office;
const TILE=16,COLS=GR.cols,ROWS=GR.rows,WALL=GR.wall,LW=GR.lw||COLS*TILE,LH=GR.lh||ROWS*TILE,ISO=GR.iso||null;
const tc=t=>t*TILE+8;
const R=(a,b)=>a+Math.random()*(b-a),RI=(a,b)=>Math.floor(R(a,b+1));
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const pick=arr=>arr[Math.floor(Math.random()*arr.length)];
const lerp=(a,b,k)=>a+(b-a)*k;
const g=cv.getContext('2d');
const ctx=g;
let OUT=null;
const P=(x,y,w,h,c)=>{if(OUT){if(g.globalAlpha<1)return;g.fillStyle=OUT;}else g.fillStyle=c;const m=g.getTransform(),X=Math.round(x),Y=Math.round(y),a=Math.round(m.a*X+m.e),b=Math.round(m.d*Y+m.f);g.setTransform(1,0,0,1,0,0);g.fillRect(a,b,Math.round(m.a*(X+w)+m.e)-a,Math.round(m.d*(Y+h)+m.f)-b);g.setTransform(m);};
const SH={};
function shade(hex,k){const key=hex+k;if(SH[key])return SH[key];const n=parseInt(hex.slice(1),16);let r=n>>16,gg=(n>>8)&255,b=n&255;
  const f=v=>clamp(Math.round(k<0?v*(1+k):v+(255-v)*k),0,255);return SH[key]='#'+((1<<24)+(f(r)<<16)+(f(gg)<<8)+f(b)).toString(16).slice(1);}
let T=0,showSlots=!!opts.slots,demo=false,timeMode={auto:0,day:1,night:2}[opts.time||'auto']||0,theme=opts.theme||'office';
const isNight=()=>timeMode===1?false:timeMode===2?true:(h=>h<6||h>=19)(new Date().getHours());
const ENTER=.4,EXIT=.35;
const hsh=(a,b)=>{let h=(a*374761393+b*668265263)|0;h=(h^(h>>>13))*1274126177|0;return((h^(h>>>16))>>>0)%1000/1000;};

/* ---------- 그리드 / 길찾기 ---------- */
const blocked=[];for(let y=0;y<ROWS;y++)blocked.push(new Array(COLS).fill(y<WALL));
const block=(x,y,w,h)=>{for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)if(blocked[j]&&i>=0&&i<COLS)blocked[j][i]=true;};
const free=(x,y)=>x>=0&&y>=0&&x<COLS&&y<ROWS&&!blocked[y][x];
function nearestFree(tx,ty){
  if(free(tx,ty))return{x:tx,y:ty};
  for(let r=1;r<6;r++)for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++)if(free(tx+dx,ty+dy))return{x:tx+dx,y:ty+dy};
  return{x:4,y:6};
}
function randomFreeNear(tx,ty,minD,maxD){
  for(let i=0;i<60;i++){const x=tx+RI(-maxD,maxD),y=ty+RI(-maxD,maxD);const d=Math.max(Math.abs(x-tx),Math.abs(y-ty));if(d>=minD&&y>=WALL&&free(x,y))return{x,y};}
  return null;
}
function astar(sx,sy,ex,ey){
  if(!free(ex,ey))return null;
  if(sx===ex&&sy===ey)return[];
  const key=(x,y)=>y*COLS+x,sk=key(sx,sy);
  const h=(x,y)=>{const dx=Math.abs(x-ex),dy=Math.abs(y-ey);return Math.max(dx,dy)+.414*Math.min(dx,dy);};
  const open=[{x:sx,y:sy,g:0,f:h(sx,sy)}],came=new Map(),gs=new Map([[sk,0]]),closed=new Set();
  while(open.length){
    let bi=0;for(let i=1;i<open.length;i++)if(open[i].f<open[bi].f)bi=i;
    const cur=open.splice(bi,1)[0],ck=key(cur.x,cur.y);
    if(closed.has(ck))continue;closed.add(ck);
    if(cur.x===ex&&cur.y===ey){const path=[];let k=ck;while(k!==sk){path.unshift({x:k%COLS,y:Math.floor(k/COLS)});k=came.get(k);}return path;}
    for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
      if(!dx&&!dy)continue;const nx=cur.x+dx,ny=cur.y+dy;
      if(!free(nx,ny))continue;
      if(dx&&dy&&(!free(cur.x+dx,cur.y)||!free(cur.x,cur.y+dy)))continue;
      const nk=key(nx,ny);if(closed.has(nk))continue;
      const ng=cur.g+(dx&&dy?1.414:1);
      if(ng<(gs.has(nk)?gs.get(nk):1e9)){gs.set(nk,ng);came.set(nk,ck);open.push({x:nx,y:ny,g:ng,f:ng+h(nx,ny)});}
    }
  }
  return null;
}

/* ---------- 오브젝트 ---------- */
const OBJ=[],O={},DEC=[],AG=[];
function addObj(o){o.st=o.st||{};o.slots=o.slots||[];o.affs=o.affs||[];o.parts=o.parts||[];for(const s of o.slots)s.res=null;OBJ.push(o);O[o.id]=o;
  if(!o.floor&&!o.wall)for(const p of o.parts)if(!p.nb&&Array.isArray(p.b))blockBox(p.b);
  if(o.block)block(...o.block);return o;}
function blockBox(b){for(let j=0;j<ROWS;j++)for(let i=0;i<COLS;i++){const ox=Math.min(b[2],i*16+16)-Math.max(b[0],i*16),oy=Math.min(b[3],j*16+16)-Math.max(b[1],j*16);if(ox>=4&&oy>=4)blocked[j][i]=true;}}
const slotOf=(o,id)=>o.slots.find(s=>s.id===id);
function inUse(o,id,act){if(!o)return null;const s=slotOf(o,id),a=s&&s.res;return a&&a.state==='loop'&&a.obj===o&&(!act||a.aff.act===act)?a:null;}
const pairSlot=(o,s)=>o.slots.find(x=>x!==s);
function shift(o,dx,dy){
  if(o.block)o.block=[o.block[0]+dx/16,o.block[1]+dy/16,o.block[2],o.block[3]];
  for(const s of o.slots){s.ax+=dx/16;s.ay+=dy/16;s.rx+=dx;s.ry+=dy;}
  o.base+=dy;const d=o.draw;o.draw=function(x){g.save();g.translate(dx,dy);d.call(this,x);g.restore();};
  return o;
}
const PJ=(x,y)=>ISO?{x:ISO.ox+(x-y)*ISO.k,y:ISO.oy+(x+y)*ISO.k/2}:{x,y};
const DEPTH=(x,y)=>ISO?x+y:y;
const W=(x,y,h=0)=>{const p=PJ(x,y);return[p.x,p.y-h];};
function poly(pts,c){g.fillStyle=c;g.beginPath();g.moveTo(pts[0][0],pts[0][1]);for(let i=1;i<pts.length;i++)g.lineTo(pts[i][0],pts[i][1]);g.closePath();g.fill();}
function isoBox(x0,y0,w,d,h,top,left,right,z=0){const x1=x0+w,y1=y0+d;
  poly([W(x0,y1,z),W(x1,y1,z),W(x1,y1,z+h),W(x0,y1,z+h)],left);
  poly([W(x1,y0,z),W(x1,y1,z),W(x1,y1,z+h),W(x1,y0,z+h)],right);
  poly([W(x0,y0,z+h),W(x1,y0,z+h),W(x1,y1,z+h),W(x0,y1,z+h)],top);}
function isoEll(x,y,r,z,c){const p=PJ(x,y);g.fillStyle=c;g.beginPath();g.ellipse(p.x,p.y-z,r*ISO.k*1.414,r*ISO.k*.707,0,0,7);g.fill();}
function isoCyl(x,y,r,z,h,side,top){const p=PJ(x,y),rx=r*ISO.k*1.414,ry=r*ISO.k*.707;g.fillStyle=side;g.beginPath();g.ellipse(p.x,p.y-z,rx,ry,0,0,7);g.fill();g.fillRect(p.x-rx,p.y-z-h,rx*2,h);g.fillStyle=top;g.beginPath();g.ellipse(p.x,p.y-z-h,rx,ry,0,0,7);g.fill();}
const shadowAt=(x,y,w)=>{g.globalAlpha=.16;P(x-w/2,y,w,2,'#000');P(x-w/2+2,y+2,w-4,1,'#000');g.globalAlpha=1;};

/* --- 프리팹 --- */
function makeDesk(id,x,mug,variant){
  const x0=x*16,cx=x0+24;
  block(x+1,6,1,1);
  addObj({id,name:'책상',base:76,block:[x,4,3,1],cx,
    slots:[{id:'chair',ax:x+1,ay:5,rx:cx,ry:84,face:'up'}],
    affs:[{act:'work',label:'코딩 중',sp:['human'],slot:'chair',sat:{work:60,energy:-12},dur:[16,30],pose:'type'}],
    draw(o){
      const u=inUse(o,'chair');
      g.globalAlpha=.16;P(x0+1,83,46,2,'#000');g.globalAlpha=1;
      P(x0+3,72,2,12,'#6b4a30');P(x0+43,72,2,12,'#6b4a30');P(x0+3,72,1,12,'#80593a');
      P(x0,58,48,14,'#c08a58');P(x0,58,48,1,'#dcae7f');P(x0,71,48,3,'#8f5f38');P(x0,74,48,1,'#704a2c');
      for(let i=0;i<4;i++)P(x0+4+i*11,62+(i%2)*4,7,1,'#b37f50');
      P(x0+28,74,16,9,'#a8743f');P(x0+28,74,16,1,'#b9844f');P(x0+34,77,4,1,'#6b4a30');P(x0+34,80,4,1,'#6b4a30');
      // 모니터 + 케이블
      P(cx+6,55,1,20,'#2a2a30');
      P(cx-1,54,3,5,'#3a3a40');P(cx-6,58,13,2,'#3a3a40');P(cx-6,58,13,1,'#55555c');
      P(cx-11,40,22,15,'#2b2d35');P(cx-11,40,22,1,'#45474f');
      P(cx-10,41,20,12,u?(o.st.err?'#3a1f24':'#1d2b3a'):'#15161b');
      if(!u){P(cx-9,42,5,1,'#24262e');P(cx-9,43,3,1,'#24262e');}
      if(u){for(let i=0;i<5;i++){const w=((i*7+Math.floor(T*3))%9)+4;P(cx-8+(i%2)*2,43+i*2,w,1,i%2?'#7fd4a8':'#8fb8ff');}if(o.st.err)P(cx-8,51,7,1,'#ff6b6b');P(cx+7,51,1,1,'#7fd4a8');}
      P(cx-8,62,16,4,'#e4e4e0');P(cx-8,65,16,1,'#b9b9b4');for(let i=0;i<5;i++)P(cx-7+i*3,63,2,1,'#c9c9c4');
      if(u&&Math.floor(T*8)%2)P(cx-6+(Math.floor(T*20)%10),63,2,1,'#8a8a8a');
      P(cx+10,63,3,4,'#d9d9d4');P(cx+10,63,3,1,'#f0f0ec');
      P(x0+5,60,5,6,mug);P(x0+5,60,5,1,shade(mug,.3));P(x0+10,62,2,2,mug);
      if(u&&!isNight()){g.globalAlpha=.6;P(x0+7,57-((T*8)%4),1,1,'#fff');g.globalAlpha=1;}
      if(variant===0){P(x0+39,58,6,5,'#c4683f');P(x0+38,52,3,6,'#4f9a52');P(x0+41,50,3,8,'#5aa85c');P(x0+44,53,2,5,'#3f8a46');P(x0+13,66,6,3,'#2a2a30');P(x0+12,64,8,2,'#3a3a40');}
      if(variant===1){P(x0+40,48,2,14,'#3a3a40');P(x0+38,47,7,3,'#e8b75a');P(x0+37,61,8,2,'#3a3a40');P(x0+12,63,9,7,'#f4f4f0');P(x0+13,64,7,1,'#c9c9c4');P(x0+13,66,5,1,'#c9c9c4');}
      if(variant===2){P(x0+37,60,9,6,'#f4f4f0');P(x0+38,58,9,6,'#ffffff');P(x0+39,60,6,1,'#c9c9c4');P(x0+14,60,3,5,'#e05a4a');P(x0+14,59,3,1,'#f2c94c');}
    }});
  DEC.push({base:93,draw(){g.globalAlpha=.16;P(cx-6,93,12,2,'#000');g.globalAlpha=1;
    P(cx-6,80,12,3,'#545b6b');P(cx-6,83,12,8,'#3d4350');P(cx-6,83,12,1,'#5d6576');P(cx-5,85,10,1,'#353a46');P(cx-5,91,2,3,'#2a2e37');P(cx+3,91,2,3,'#2a2e37');P(cx-1,91,2,2,'#2a2e37');}});
}
function makeBed(id,name,dx,dy,c1,c2,sp,label){
  return addObj(shift({id,name,floor:1,base:0,
    slots:[{id:'f',ax:15,ay:12,rx:240,ry:212,face:'right'}],
    affs:[{act:'bed',label,sp,slot:'f',sat:{energy:60,comfort:30},dur:[18,32],pose:'sleep'}],
    draw(){g.globalAlpha=.16;P(226,216,28,3,'#000');g.globalAlpha=1;
      P(228,196,24,22,c1);P(225,199,30,16,c1);P(228,216,24,2,shade(c1,-.25));P(225,213,30,2,shade(c1,-.18));
      P(231,200,18,14,c2);P(229,202,22,10,c2);P(231,200,18,1,shade(c2,-.12));P(228,196,24,1,shade(c1,.3));
      for(let i=0;i<4;i++)P(233+i*4,206+(i%2)*2,2,1,shade(c2,-.08));}},dx,dy));
}
function makeBowl(id,dx,dy,kind,sp){
  const food=kind==='food';
  return addObj(shift({id,name:food?'밥그릇':'물그릇',base:222,block:[18,13,1,1],
    slots:[{id:'f',ax:17,ay:13,rx:288,ry:224,face:'right'}],
    affs:[food?{act:'eat',label:'밥 먹기',sp,slot:'f',sat:{hunger:70},dur:[4,7],pose:'drink'}:{act:'drink',label:'물 마시기',sp,slot:'f',sat:{thirst:70},dur:[3,5],pose:'drink'}],
    draw(){g.globalAlpha=.16;P(288,220,15,2,'#000');g.globalAlpha=1;
      if(food){P(289,215,13,6,'#c4473a');P(289,219,13,2,'#9c3a30');P(290,213,11,3,'#e0614f');P(291,213,9,2,'#8a5a30');P(292,212,2,1,'#7a4a20');P(295,212,2,1,'#a06a3a');P(298,213,2,1,'#7a4a20');P(290,217,3,1,'#f4efe2');}
      else{P(289,215,13,6,'#3f7cc0');P(289,219,13,2,'#2f62a0');P(290,213,11,3,'#5d9ad8');P(291,213,9,2,'#a8d6f5');P(293,213,2,1,'#e6f5ff');}}},dx,dy));
}
function makeSun(id,dx,dy,sp){
  return addObj(shift({id,name:'햇빛 자리',floor:1,base:0,
    slots:[{id:'f',ax:7,ay:8,rx:122,ry:134,face:'down'}],
    affs:[{act:'sun',label:'햇빛 일광욕',sp,slot:'f',sat:{comfort:45,energy:20},dur:[14,24],pose:'sleep',cond:()=>!isNight()}],
    draw(){if(isNight())return;g.save();g.globalAlpha=.28;g.fillStyle='#fff1b8';g.beginPath();g.moveTo(98,108);g.lineTo(146,108);g.lineTo(158,144);g.lineTo(110,144);g.closePath();g.fill();
      g.globalAlpha=.5;for(let i=0;i<5;i++){const k=(T*.05+i*.2)%1;g.fillStyle='#fffbe8';g.fillRect(Math.round(104+i*9+Math.sin(T+i)*3+k*8),Math.round(140-k*34),1,1);}g.restore();}},dx,dy));
}
const TOYDRAW={
  ball:(x,y)=>{P(x-1,y-5,3,1,'#e04a3a');P(x-2,y-4,5,3,'#e04a3a');P(x-1,y-1,3,1,'#b8382c');P(x-2,y-2,5,1,'#b8382c');P(x-1,y-4,1,1,'#ff9a8a');P(x-2,y-3,5,1,'#f4efe2');},
  frisbee:(x,y)=>{P(x-2,y-3,5,1,'#f8dc7a');P(x-4,y-2,9,1,'#f2c94c');P(x-4,y-1,9,1,'#c99a2a');P(x-2,y,5,1,'#c99a2a');P(x-1,y-2,3,1,'#e08a2a');},
  yarn:(x,y)=>{P(x-2,y-4,5,4,'#f0c24a');P(x-2,y-1,5,1,'#c9952a');P(x-1,y-4,1,4,'#d49a2a');P(x+1,y-3,1,2,'#d49a2a');P(x+3,y-1,3,1,'#f0c24a');P(x+5,y,2,1,'#f0c24a');},
  mouse:(x,y)=>{P(x-3,y-3,5,3,'#9aa0a8');P(x-3,y-1,5,1,'#7a8088');P(x+2,y-3,2,2,'#9aa0a8');P(x+1,y-4,1,1,'#e7a0a8');P(x+3,y-2,1,1,'#2a2a2a');P(x-6,y-1,3,1,'#e7a0a8');}
};
const TOYCOL={ball:'#e04a3a',frisbee:'#f2c94c',yarn:'#f0c24a',mouse:'#9aa0a8'};
function makeToy(id,name,kind,x,y,sp,act){
  const fetch=act==='fetch';
  return addObj({id,name,movable:1,pos:{x,y},color:TOYCOL[kind],kind,get base(){return DEPTH(this.pos.x,this.pos.y);},
    slots:[{id:'f',ax:Math.floor(x/16),ay:Math.floor(y/16),rx:x,ry:y+1,face:'right'}],
    affs:[fetch?{act:'fetch',label:`${name} 물어오기`,sp,slot:'f',sat:{play:45,energy:-8,social:5},dur:[1,1],pose:'stand',special:'fetch'}
               :{act:'chase',label:`${name} 쫓기`,sp,slot:'f',sat:{play:45,energy:-6},dur:[8,12],pose:'pounce',special:'chase'}],
    draw(o){if(o.st.carrier)return;const p=PJ(o.pos.x,o.pos.y);g.globalAlpha=.2;P(p.x-3,p.y,6,1,'#000');g.globalAlpha=1;outlined(()=>TOYDRAW[kind](p.x,p.y));}});
}
const mouthOf=a=>{const p=PJ(a.x,a.y);if(a.sp==='dog'){const d=dogSel(a),n=d.nose||[-12,-18];return{x:p.x+(d.flip?-n[0]:n[0])*CUNIT,y:p.y-(a.lift||0)+n[1]*CUNIT};}return{x:p.x+a.dir*10,y:p.y-7-(a.lift||0)};};
function makeRope(id,name,A,B,affA,affB,coil){
  return addObj({id,name,base:ISO?Math.max(DEPTH(A.rx,A.ry),DEPTH(B.rx,B.ry))+1:Math.max(A.ry,B.ry)+1,slots:[A,B],affs:[affA,affB],
    draw(o){const a=inUse(o,A.id),b=inUse(o,B.id);
      if(a&&b){const m1=mouthOf(a),m2=mouthOf(b),n=Math.max(2,Math.round(Math.abs(m2.x-m1.x)));
        for(let i=0;i<=n;i++){const k=i/n;P(lerp(m1.x,m2.x,k),lerp(m1.y,m2.y,k)+Math.sin(k*Math.PI)*2+Math.sin(T*14+k*6)*.6,1,2,i%3?'#d9b26a':'#b58a45');}}
      else{const cp=PJ(coil[0],coil[1]),x=cp.x-6,y=cp.y-2;g.globalAlpha=.16;P(x-2,y+3,16,1,'#000');g.globalAlpha=1;P(x,y,12,3,'#d9b26a');P(x+2,y-1,8,1,'#f0cf8c');for(let i=0;i<4;i++)P(x+1+i*3,y+1,1,1,'#b58a45');P(x-2,y-1,3,5,'#b58a45');P(x+11,y-1,3,5,'#b58a45');}}});
}
function seg(x,y,w,h,c,x0,x1){const a=Math.max(x,x0),b=Math.min(x+w,x1);if(b>a)P(a,y,b-a,h,c);}
function drawPlanks(x0,y0,w,h,base,line,seam){
  P(x0,y0,w,h,base);const lt=shade(base,.06),dk=shade(base,-.06);
  let r=0;
  for(let y=y0;y<y0+h;y+=8,r++){const off=(r%2)*24;
    for(let x=x0-off,i=0;x<x0+w;x+=48,i++){const v=hsh(r,i);
      if(v<.3)seg(x,y,48,8,lt,x0,x0+w);else if(v>.72)seg(x,y,48,8,dk,x0,x0+w);
      if(v>.45&&v<.6)seg(x+12,y+3,14,1,seam,x0,x0+w);
      if(v>.85)seg(x+30,y+5,3,1,seam,x0,x0+w);
      seg(x+40,y,1,8,seam,x0,x0+w);}
    P(x0,y,w,1,line);}
}
function wallAO(x0,w){for(let i=0;i<4;i++){g.globalAlpha=.1-i*.022;P(x0,48+i,w,1,'#000');}g.globalAlpha=1;}
function drawWindow(x0,y0,w,h,birds,curtain){
  const night=isNight();
  P(x0-3,y0-3,w+6,h+6,'#f6f0e4');P(x0-3,y0-3,w+6,1,'#ffffff');P(x0-3,y0+h+2,w+6,1,'#d8cdb9');
  if(night){P(x0,y0,w,h,'#1e2a4d');P(x0,y0,w,Math.floor(h/3),'#18213f');for(let i=0;i<9;i++){const sx=x0+((i*37+11)%w),sy=y0+((i*23+5)%(h-4));if((Math.floor(T*1.5)+i)%5)P(sx,sy,1,1,'#f4f1d0');}
    P(x0+w-12,y0+4,5,5,'#f4ecc4');P(x0+w-10,y0+4,3,4,'#1e2a4d');}
  else{
    P(x0,y0,w,h,'#9fd4f2');P(x0,y0+Math.floor(h*.55),w,h-Math.floor(h*.55),'#c4e6f6');
    for(let i=0;i<2;i++){const cx=x0+((T*2+i*w*.5)%(w-8));P(cx,y0+5+i*9,8,3,'#fff');P(cx+2,y0+4+i*9,4,1,'#fff');P(cx+1,y0+7+i*9,6,1,'#e3f1f8');}
    P(x0,y0+h-6,w,6,'#b9dca6');for(let i=0;i<w;i+=7)P(x0+i,y0+h-8-(i%3),5,3,'#8fc485');
    if(birds){P(x0+w-12,y0+h-11,12,11,'#6aa86a');P(x0+w-16,y0+h-7,6,7,'#5a9a5a');P(x0+w-9,y0+h-14,8,4,'#7aba76');
      for(let i=0;i<2;i++){const k=((T*.1+i*.55+x0*.01)%1.7);if(k<1){const bx=x0+2+k*(w-4),by=y0+7+i*8+Math.sin(T*5+i)*2,wg=Math.floor(T*8+i)%2;P(bx,by,1,1,'#3a3a3a');P(bx-1,by-wg,1,1,'#3a3a3a');P(bx+1,by-wg,1,1,'#3a3a3a');}}}
    g.globalAlpha=.35;P(x0+2,y0+2,1,6,'#ffffff');P(x0+4,y0+2,1,3,'#ffffff');g.globalAlpha=1;
  }
  P(x0+Math.floor(w/2)-1,y0,2,h,'#f6f0e4');P(x0,y0+Math.floor(h/2)-1,w,2,'#f6f0e4');P(x0-5,y0+h+2,w+10,3,'#d8cdb9');P(x0-5,y0+h+2,w+10,1,'#eae2d2');
  if(curtain){const sw=Math.round(Math.sin(T*.8)*1);
    for(const[cx,dir]of[[x0-8,1],[x0+w+2,-1]]){P(cx,y0-6,6,h+12,curtain);P(cx+(dir>0?4:0),y0-6,2,h+12,shade(curtain,-.15));for(let i=0;i<3;i++)P(cx+1+i*2,y0-4,1,h+8,shade(curtain,.12));P(cx+sw,y0+h+2,6,4,curtain);}
    P(x0-10,y0-8,w+20,2,'#7a5a3c');}
}
function drawClock(cx,cy){
  const now=new Date();
  g.fillStyle='#5c3d26';g.beginPath();g.arc(cx,cy,9,0,7);g.fill();
  g.fillStyle='#fffaf0';g.beginPath();g.arc(cx,cy,7.5,0,7);g.fill();
  for(let i=0;i<12;i++){const a=i/12*Math.PI*2;P(cx+Math.sin(a)*6,cy-Math.cos(a)*6,1,1,'#8a7a6c');}
  const hh=(now.getHours()%12+now.getMinutes()/60)/12*Math.PI*2,mm=now.getMinutes()/60*Math.PI*2,ss=now.getSeconds()/60*Math.PI*2;
  g.strokeStyle='#2a2320';g.lineWidth=1.2;g.beginPath();g.moveTo(cx,cy);g.lineTo(cx+Math.sin(hh)*3.6,cy-Math.cos(hh)*3.6);g.moveTo(cx,cy);g.lineTo(cx+Math.sin(mm)*5.6,cy-Math.cos(mm)*5.6);g.stroke();
  g.strokeStyle='#d0423a';g.lineWidth=.6;g.beginPath();g.moveTo(cx,cy);g.lineTo(cx+Math.sin(ss)*6,cy-Math.cos(ss)*6);g.stroke();
}
function wallStripes(x0,w,base){P(x0,0,w,48,base);const l=shade(base,.25);for(let x=x0+4;x<x0+w;x+=8)P(x,3,1,40,l);P(x0,0,w,3,shade(base,-.06));P(x0,3,w,1,shade(base,-.12));}
function baseboard(x0,w,c){P(x0,43,w,5,c);P(x0,43,w,1,shade(c,.3));P(x0,47,w,1,shade(c,-.2));}

/* ---------- 테마 ---------- */
const NAMES_T=['API 서버 빌드','gradle test','DB 마이그레이션','정산 배치','E2E 테스트','린트 수정','스토리북 배포','스크래핑 잡','리포트 생성','도커 이미지 빌드'];
const motes=(x0,y0,w,h,n)=>{if(isNight())return;g.globalAlpha=.55;for(let i=0;i<n;i++){const k=(T*.04+i/n)%1;P(x0+((i*37)%w)+Math.sin(T*.7+i)*3,y0+h-k*h,1,1,'#fffbe8');}g.globalAlpha=1;};
let doorK=0;
/* ---------- 아이소 공용 (v2: 박스 기반 깊이 정렬) ---------- */
const GW=COLS*TILE,WH=60;
const bx=(x0,y0,x1,y1,z0,z1,top,l,r)=>isoBox(x0,y0,x1-x0,y1-y0,z1-z0,top,l,r,z0);
const bxc=(x0,y0,x1,y1,z0,z1,c)=>bx(x0,y0,x1,y1,z0,z1,c,shade(c,-.1),shade(c,-.2));
const LQ=(j1,j2,h1,h2,c)=>poly([W(0,j1,h1),W(0,j2,h1),W(0,j2,h2),W(0,j1,h2)],c);
const RQ=(i1,i2,h1,h2,c)=>poly([W(i1,0,h1),W(i2,0,h1),W(i2,0,h2),W(i1,0,h2)],c);
const FQ=(x0,y0,x1,y1,c,z=0)=>poly([W(x0,y0,z),W(x1,y0,z),W(x1,y1,z),W(x0,y1,z)],c);
const LIVE=a=>a.state==='loop'||a.state==='wait';
const inObj=(...ids)=>(a,o)=>a.obj===o&&a.slot&&LIVE(a)&&(!ids.length||ids.includes(a.slot.id));
function shell(c){const G=GW,H=WH;
  poly([W(-6,G,H),W(-6,-6,H),W(G,-6,H),W(G,0,H),W(0,0,H),W(0,G,H)],c.cap);
  poly([W(-6,G,0),W(0,G,0),W(0,G,H),W(-6,G,H)],shade(c.cap,-.08));poly([W(G,-6,0),W(G,0,0),W(G,0,H),W(G,-6,H)],shade(c.cap,-.15));
  LQ(0,G,0,H,c.L);RQ(0,G,0,H,c.R);LQ(0,G,0,5,c.bL);RQ(0,G,0,5,c.bR);
  poly([W(-6,G,0),W(G,G,0),W(G,G,-8),W(-6,G,-8)],c.edgeL);poly([W(G,-6,0),W(G,G,0),W(G,G,-8),W(G,-6,-8)],c.edgeR);
  FQ(0,0,G,G,c.floor);}
function floorAO(){for(let i=0;i<6;i++){g.globalAlpha=.045;const d=i*2.5+3;poly([W(0,0),W(GW,0),W(GW,d),W(d,d),W(d,GW),W(0,GW)],'#4a3020');}g.globalAlpha=1;}
function plantDraw(x,y,s,pot){isoEll(x+1,y+1,8*s,0,'rgba(0,0,0,.14)');isoCyl(x,y,6.5*s,0,11*s,pot||'#e9e2d6',shade(pot||'#e9e2d6',.3));isoEll(x,y,5*s,11*s,'#4a3a2a');
  const p=W(x,y,11*s),sw=Math.sin(T*1.1+x)*1.1;P(p[0],p[1]-28*s,1,28*s,'#4a3a2a');
  for(const[dx,dy,r,c]of[[0,-6,6,'#2f6e4a'],[-5,-12,6,'#3f8a5a'],[5,-15,6,'#2f7a52'],[-2,-21,6,'#4f9a6a'],[4,-26,5,'#3f8a5a'],[0,-31,5,'#5aa878'],[-6,-27,4,'#2f6e4a']]){g.fillStyle=c;g.beginPath();g.ellipse(p[0]+dx*s+sw*(dy<-18?1:.3),p[1]+dy*s,r*s,r*s*.75,dx<0?-.5:.5,0,7);g.fill();}}
function chairSeat(cx,cy,z,c){isoEll(cx,cy,6,0,'rgba(0,0,0,.12)');isoCyl(cx,cy,1.3,0,z-2,'#2a2e37','#3d4350');isoCyl(cx,cy,5.5,z-2,2,shade(c,-.15),c);}
function bowlDraw(x,y,r,h,side,top,fill){isoEll(x+1,y+1,r+1.5,0,'rgba(0,0,0,.14)');isoCyl(x,y,r,0,h,side,top);isoEll(x,y,r*.72,h,fill);}
function cylFront(x,y,r,z,h,side,rim){const p=PJ(x,y),rx=r*ISO.k*1.414,ry=r*ISO.k*.707;g.fillStyle=side;g.beginPath();g.ellipse(p.x,p.y-z-h,rx,ry,0,0,Math.PI);g.lineTo(p.x-rx,p.y-z);g.ellipse(p.x,p.y-z,rx,ry,0,Math.PI,0,true);g.closePath();g.fill();
  if(rim){g.strokeStyle=rim;g.lineWidth=Math.max(.7,Math.min(2,ry*.22));g.beginPath();g.ellipse(p.x,p.y-z-h,rx-.35,ry-.35,0,.05,Math.PI-.05);g.stroke();}}
function bowlRim(x,y,r,h,side,top){cylFront(x,y,r,0,h,side,top);}
function toy2(id,name,kind,x,y,sp,act,label){
  const fetch=act==='fetch';
  return addObj({id,name,movable:1,pos:{x,y},kind,
    slots:[{id:'f',ax:Math.floor(x/16),ay:Math.floor(y/16),rx:x,ry:y+1,face:'right'}],
    affs:[fetch?{act:'fetch',label:label||`${name} 물어오기`,sp,slot:'f',sat:{play:45,energy:-8,social:5},dur:[1,1],pose:'stand',special:'fetch'}
               :{act:'chase',label:label||`${name} 쫓기`,sp,slot:'f',sat:{play:45,energy:-6},dur:[8,12],pose:'pounce',special:'chase'}],
    parts:[{nb:1,b:o=>o.st.carrier?null:[o.pos.x-3,o.pos.y-3,o.pos.x+3,o.pos.y+3,0,5],d(o){const p=PJ(o.pos.x,o.pos.y);g.globalAlpha=.2;P(p.x-3,p.y,6,1,'#000');g.globalAlpha=1;outlined(()=>TOYDRAW[kind](p.x,p.y));}}]});
}
function rope2(id,A,B,coil,sp){
  const o=addObj({id,name:'터그 로프',slots:[A,B],
    affs:[{act:'tug',label:'터그놀이',sp,slot:A.id,sat:{play:40,social:50},dur:[8,12],pose:'tug',pair:1,emote:'♥'},
          {act:'tug',label:'터그놀이',sp,slot:B.id,sat:{play:40,social:50},dur:[8,12],pose:'tug',pair:1,emote:'♥'}],
    parts:[{nb:1,b:[coil[0]-6,coil[1]-3,coil[0]+6,coil[1]+3,0,2],aft:inObj(),d(o){const a=inUse(o,A.id),b=inUse(o,B.id);
      if(a&&b){const m1=mouthOf(a),m2=mouthOf(b),n=Math.max(2,Math.round(Math.abs(m2.x-m1.x)));const sw=Math.sin(T*7)*1.4;
        for(let i=0;i<=n;i++){const k=i/n,x=lerp(m1.x,m2.x,k),y=lerp(m1.y,m2.y,k)+Math.sin(k*Math.PI)*(2+sw);P(x,y,1,1.4,(i>>1)%2?'#e04a3a':'#f4efe2');}}
      else{const cp=PJ(coil[0],coil[1]);g.globalAlpha=.16;P(cp.x-7,cp.y,14,1,'#000');g.globalAlpha=1;for(let i=0;i<12;i++)P(cp.x-6+i,cp.y-2+Math.round(Math.sin(i*.9)),1,1.6,(i>>1)%2?'#e04a3a':'#f4efe2');}}}]});
  return o;
}
function boxOf(p,o){return typeof p.b==='function'?p.b(o):p.b;}
function behind(A,B){const e=.01;
  if(A.x1<=B.x0+e)return true;if(B.x1<=A.x0+e)return false;
  if(A.y1<=B.y0+e)return true;if(B.y1<=A.y0+e)return false;
  if(A.z1<=B.z0+e)return true;if(B.z1<=A.z0+e)return false;
  return(A.x0+A.x1+A.y0+A.y1)<(B.x0+B.x1+B.y0+B.y1);}
function isoSort(it){
  const n=it.length,dep=Array.from({length:n},()=>[]);
  const k=ISO.k;for(const A of it)if(A.sx0==null){A.sx0=(A.x0-A.y1)*k;A.sx1=(A.x1-A.y0)*k;A.sy0=(A.x0+A.y0)*k/2-A.z1;A.sy1=(A.x1+A.y1)*k/2-A.z0;}
  for(let i=0;i<n;i++){const A=it[i];
    for(let j=i+1;j<n;j++){const B=it[j];let ab;
      if(B.aft&&A.ag&&B.aft(A.ag))ab=1;else if(A.aft&&B.ag&&A.aft(B.ag))ab=0;else if(A.bef&&B.ag&&A.bef(B.ag))ab=1;else if(B.bef&&A.ag&&B.bef(A.ag))ab=0;
      else{if(A.sx1<=B.sx0||B.sx1<=A.sx0||A.sy1<=B.sy0||B.sy1<=A.sy0)continue;ab=behind(A,B)?1:0;}
      if(ab)dep[j].push(i);else dep[i].push(j);}}
  const out=[],st=new Uint8Array(n),ord=[...Array(n).keys()].sort((p,q)=>(it[p].x0+it[p].x1+it[p].y0+it[p].y1)-(it[q].x0+it[q].x1+it[q].y0+it[q].y1));
  const visit=i=>{if(st[i])return;st[i]=1;for(const k of dep[i])visit(k);out.push(it[i]);};
  for(const i of ord)visit(i);return out;}
const THEMES={
office:{label:'사람',
  build(){
    const H=['human'];
    function drawDesk(o,x0,y0,x1,y1,monY,scr,mug){
      const u=inUse(o,'chair'),err=o.st.err;
      for(const[lx,ly]of[[x0+1,y0+1],[x1-4,y0+1],[x0+1,y1-4],[x1-4,y1-4]])bx(lx,ly,lx+3,ly+3,0,14,'#8f5f38','#7a5232','#6b4a30');
      bx(x0,y0,x1,y1,14,17,'#d6a978','#b8875a','#a8784e');
      const mx0=(x0+x1)/2-10,mx1=mx0+20;
      bx(mx0+8,monY,mx0+12,monY+2,17,21,'#3a3a40','#2a2a30','#222228');
      const sc=u?(err?'#5a2028':'#1d3a52'):'#15161b';
      bx(mx0,monY,mx1,monY+2,21,33,'#2b2d35',scr?sc:'#30323a','#1c1e24');
      if(scr&&u)for(let i=0;i<4;i++){const ln=((i*7+Math.floor(T*3+x0))%11)+4;poly([W(mx0+2,monY+2,31-i*2.4),W(mx0+2+ln,monY+2,31-i*2.4),W(mx0+2+ln,monY+2,30-i*2.4),W(mx0+2,monY+2,30-i*2.4)],err?'#ff8a8a':i%2?'#7fd4a8':'#8fb8ff');}
      const ky=scr?monY+7:monY-7;bx(mx0+3,ky,mx1-3,ky+4,17,18,'#e4e4e0','#c9c9c4','#b9b9b4');
      isoCyl(x1-6,scr?y1-6:y0+6,2.2,17,4,mug,shade(mug,.25));
      if(x0%3===0)bx(x0+3,scr?y1-9:y0+3,x0+9,scr?y1-3:y0+9,17,23,'#5aa36b','#468a56','#3a7a4a');
    }
    function desk(id,x0,y0,x1,y1,back,cx,cy,ax,ay,mug){
      const o=addObj({id,name:'책상',slots:[{id:'chair',ax,ay,rx:cx,ry:cy,lift:8,back:back?1:0,face:back?'right':'left'}],
        affs:[{act:'work',label:'코딩 중',sp:H,slot:'chair',sat:{work:60,energy:-12},dur:[16,30],pose:back?'type':'typefront'}],parts:[]});
      const monY=back?y0+3:y1-5;
      o.parts.push({b:[x0,y0,x1,y1,0,33],d(o){drawDesk(o,x0,y0,x1,y1,monY,back,mug);}});
      o.parts.push({b:[cx-6,cy-6,cx+6,cy+6,0,8],d(){chairSeat(cx,cy,8,'#545b6b');}});
      if(back)o.parts.push({nb:1,b:[cx-6,cy+6,cx+6,cy+8,8,16],d(){bxc(cx-6,cy+6,cx+6,cy+8,8,16,'#4a5160');}});
      else o.parts.push({nb:1,b:[cx-6,cy-8,cx+6,cy-6,8,20],d(){bxc(cx-6,cy-8,cx+6,cy-6,8,20,'#4a5160');}});
      return o;
    }
    const MUG=['#e06048','#3f7cc0','#5aa36b','#e8b75a','#9b7ac0','#e86a92','#2f7d78','#c4473a','#f28b3a','#6a9ccc'];
    // 벽쪽 책상 4개 (창문 아래, 뒷모습)
    [84,132,180,228].forEach((x0,i)=>desk('w'+(i+1),x0,2,x0+40,24,1,x0+20,36,Math.floor((x0+20)/16),3,MUG[i]));
    // 아일랜드 책상 6개 (북쪽: 앞모습, 남쪽: 뒷모습)
    [152,200,248].forEach((cx,i)=>{desk('n'+(i+1),cx-20,132,cx+20,149,0,cx,120,Math.floor(cx/16),6,MUG[4+i]);desk('s'+(i+1),cx-20,151,cx+20,168,1,cx,180,Math.floor(cx/16),12,MUG[7+i]);});
    addObj({id:'divider',name:'칸막이',parts:[{nb:1,b:[132,149,268,151,14,27],d(){bx(132,149,268,151,17,27,'#9fb6c8','#8aa2b6','#7a92a6');}}],slots:[],affs:[]});
    // 탕비실
    addObj({id:'coffee',name:'탕비실',slots:[{id:'f',ax:1,ay:2,rx:20,ry:35,back:1,face:'right'},{id:'s',ax:2,ay:2,rx:44,ry:35,back:1,face:'right'}],
      affs:[{act:'coffee',label:'커피 내리기',sp:H,slot:'f',sat:{energy:35,social:6},dur:[5,8],pose:'stand'},
            {act:'snack',label:'간식 데우는 중',sp:H,slot:'s',sat:{energy:20,fun:8},dur:[5,8],pose:'stand'}],
      parts:[{b:[4,2,60,22,0,34],d(o){const u=inUse(o,'f'),v=inUse(o,'s');
        bx(4,2,60,22,0,16,'#f4ede2','#e3d9c8','#d4c8b4');bx(4,2,60,22,16,18,'#7d6a58','#6b5a4a','#5a4a3c');
        for(let x=8;x<56;x+=14)poly([W(x,22,3),W(x+11,22,3),W(x+11,22,13),W(x,22,13)],'#efe6d6');
        bx(12,4,26,14,18,32,'#3a3a40','#2a2a30','#222228');bx(15,12,20,15,18,22,'#f4f4f4','#e0e0e0','#d0d0d0');const p=W(26,9,30);P(p[0],p[1],1,1,u?'#7ce39a':'#e05050');
        if(u)for(let i=0;i<3;i++){const k=(T*1.2+i/3)%1;const s=W(17,14,24+k*10);g.globalAlpha=1-k;P(s[0]+Math.sin(k*6+i),s[1],1,1,'#fff');g.globalAlpha=1;}
        bx(34,4,54,16,18,28,'#e8e8ea','#cfcfd4','#bcbcc2');poly([W(36,16,20),W(48,16,20),W(48,16,26),W(36,16,26)],v?'#ffd27a':'#2a2c34');}}]});
    addObj({id:'fridge',name:'냉장고',slots:[],affs:[],parts:[{b:[62,2,80,20,0,42],d(){bx(62,2,80,20,0,42,'#eef2f5','#d6dde3','#c6ced6');poly([W(62,20,26),W(80,20,26),W(80,20,27),W(62,20,27)],'#b9c2ca');poly([W(64,20,30),W(65,20,30),W(65,20,38),W(64,20,38)],'#9aa4ae');}}]});
    // 정수기
    addObj({id:'cooler',name:'정수기',slots:[{id:'f',ax:1,ay:4,rx:26,ry:71,back:1,face:'left'}],
      affs:[{act:'cooler',label:'물 마시며 쉬기',sp:H,slot:'f',sat:{energy:10,social:15},dur:[4,7],pose:'stand'}],
      parts:[{b:[2,64,16,78,0,34],d(){isoEll(9,71,8,0,'rgba(0,0,0,.12)');bx(2,64,16,78,0,20,'#eef2f5','#d6dde3','#c6ced6');isoCyl(9,71,4.5,20,13,'#8fc8f0','#b4dcf5');isoCyl(9,71,2,33,2,'#5d9ad8','#7fb3e0');}}]});
    // 화이트보드 (왼쪽 벽)
    addObj({id:'board',name:'화이트보드',wall:1,slots:[{id:'f',ax:1,ay:7,rx:20,ry:123,back:1,face:'left'}],
      affs:[{act:'board',label:'아이디어 정리',sp:H,slot:'f',sat:{work:30,fun:12},dur:[6,12],pose:'write'}],st:{marks:[]},
      mark(o){const m=o.st.marks;if(m.length>60)m.length=0;m.push({j:R(102,146),h:R(22,48),w:R(2,8),c:pick(['#2b2d35','#2b2d35','#2f6fd0','#d0423a'])});},
      parts:[{d(o){LQ(96,152,18,52,'#8d939b');LQ(98,150,20,50,'#f8f7f2');for(const m of o.st.marks)LQ(m.j,m.j+m.w,m.h,m.h+.8,m.c);LQ(100,108,42,48,'#f2e27a');LQ(140,148,24,30,'#9fd4f2');LQ(96,152,18,20,'#6f747b');}}]});
    // 책장
    addObj({id:'shelf',name:'책장',slots:[{id:'f',ax:1,ay:11,rx:30,ry:188,face:'right'}],
      affs:[{act:'read',label:'책 읽기',sp:H,slot:'f',sat:{fun:20,work:10},dur:[8,14],pose:'read'}],
      parts:[{b:[2,168,18,208,0,46],d(){bx(2,168,18,208,0,46,'#8a5d3b','#7a5232','#6b4a30');const B=['#c4473a','#3f7cc0','#e8b75a','#2f7d78','#7a5aa8','#e86a92'];
        for(let r=0;r<3;r++)for(let i=0;i<8;i++)poly([W(18,170+i*4.6,4+r*14),W(18,173.5+i*4.6,4+r*14),W(18,173.5+i*4.6,14+r*14-(i%3)),W(18,170+i*4.6,14+r*14-(i%3))],B[(i+r*2)%6]);
        for(let r=1;r<4;r++)poly([W(18,168,r*14+2),W(18,208,r*14+2),W(18,208,r*14+3),W(18,168,r*14+3)],'#6b4a30');}}]});
    // 회의 테이블 + 의자 6
    const mt=addObj({id:'meet',name:'회의 테이블',slots:[],affs:[],parts:[{b:[48,232,104,280,0,15],d(){isoEll(76,256,34,0,'rgba(0,0,0,.08)');bx(72,252,80,260,0,12,'#4a4f5a','#3a3f4a','#30343e');bx(48,232,104,280,12,15,'#f2efe8','#d9d4c8','#c9c3b6');
      bx(60,240,70,248,15,16,'#ffffff','#e8e8e8','#dcdcdc');bx(84,262,94,270,15,16,'#ffffff','#e8e8e8','#dcdcdc');isoCyl(76,250,1.8,15,3,'#3f7cc0','#5d9ad8');}}]});
    for(const[id,rx,ry,ax,ay,side]of[['n1',72,221,4,13,'n'],['n2',88,221,5,13,'n'],['s1',72,291,4,18,'s'],['s2',88,291,5,18,'s'],['w',37,256,2,16,'w'],['e',115,256,7,16,'e']]){
      const back=side==='s'||side==='e';
      mt.slots.push({id,ax,ay,rx,ry,lift:7,back:back?1:0,face:side==='n'||side==='e'?'left':'right'});
      mt.affs.push({act:'meet',label:'회의 중',sp:H,slot:id,sat:{work:25,social:30},dur:[10,18],pose:'meet'});
      mt.parts.push({nb:1,b:[rx-5,ry-5,rx+5,ry+5,0,7],d(){chairSeat(rx,ry,7,'#e06048');}});
      const cb=side==='n'?[rx-5,ry-7,rx+5,ry-5]:side==='s'?[rx-5,ry+5,rx+5,ry+7]:side==='w'?[rx-7,ry-5,rx-5,ry+5]:[rx+5,ry-5,rx+7,ry+5];
      mt.parts.push({nb:1,b:[...cb,7,16],d(){bxc(cb[0],cb[1],cb[2],cb[3],7,16,'#c4473a');}});
    }
    // 러그 + 소파 + 테이블
    addObj({id:'rug',name:'러그',floor:1,slots:[],affs:[],parts:[{d(){FQ(186,232,292,306,'#d99179');const e=[W(190,236),W(288,236),W(288,302),W(190,302)];g.strokeStyle='#f0c4b0';g.lineWidth=.8;g.beginPath();e.forEach((p,i)=>i?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]));g.closePath();g.stroke();}}]});
    const sofa=addObj({id:'sofa',name:'소파',slots:[],affs:[],parts:[
      {b:[196,238,276,244,0,22],d(){isoEll(236,250,44,0,'rgba(0,0,0,.08)');bx(196,238,276,244,0,22,'#3a948c','#2f7d78','#28706b');bx(204,242,214,246,9,17,'#e8b75a','#d9a64a','#c9963a');bx(258,242,268,246,9,17,'#f4b6c2','#e3a0ae','#d38e9e');}},
      {b:[196,244,276,258,0,9],d(){bx(196,244,276,258,0,9,'#4aa39c','#3a948c','#2f7d78');for(const x of[222,250])poly([W(x,244,9),W(x+.6,244,9),W(x+.6,258,9),W(x,258,9)],'#3a948c');}},
      {b:[190,238,196,258,0,15],d(){bx(190,238,196,258,0,15,'#3a948c','#2f7d78','#28706b');}},
      {b:[276,238,282,258,0,15],d(){bx(276,238,282,258,0,15,'#3a948c','#2f7d78','#28706b');}}]});
    [[216,13],[232,14],[248,15]].forEach(([x,t],i)=>{sofa.slots.push({id:'s'+i,ax:t,ay:16,rx:x,ry:251,lift:9,face:'left'});sofa.affs.push({act:'sit',label:'소파에서 쉬는 중',sp:H,slot:'s'+i,sat:{energy:30,fun:20},dur:[10,20],pose:'sitsofa'});});
    addObj({id:'ctable',name:'커피 테이블',slots:[],affs:[],parts:[{b:[208,276,256,292,0,8],d(){bx(208,276,256,292,0,8,'#c08a58','#a8743f','#8f5f38');isoCyl(220,282,1.8,8,3,'#f4f4f4','#ffffff');bx(234,280,248,288,8,9,'#3f7cc0','#2f62a0','#2a5690');}}]});
    // ai-office: bean bags removed (user request)
    // 보드게임 (풋살 테이블)
    addObj({id:'game',name:'보드게임 테이블',slots:[{id:'w',ax:7,ay:18,rx:124,ry:294,face:'right'},{id:'e',ax:12,ay:18,rx:196,ry:294,back:1,face:'left'}],
      affs:[{act:'game',label:'보드게임 한판',sp:H,slot:'w',sat:{fun:45,social:30},dur:[8,12],pose:'game',pair:1,emote:'ㅋㅋ'},{act:'game',label:'보드게임 한판',sp:H,slot:'e',sat:{fun:45,social:30},dur:[8,12],pose:'game',pair:1,emote:'ㅋㅋ'}],
      parts:[{b:[140,286,180,302,0,18],d(o){const u=inUse(o,'w')&&inUse(o,'e');isoEll(160,294,22,0,'rgba(0,0,0,.1)');for(const[x,y]of[[142,288],[175,288],[142,297],[175,297]])bx(x,y,x+3,y+3,0,12,'#3a3f4a','#2e323b','#262a32');
        bx(140,286,180,302,12,18,'#2f7d4a','#c08a58','#a8743f');FQ(143,289,177,299,'#4aa05f',18);for(let x=148;x<176;x+=6){const s=u?Math.sin(T*9+x)*1.5:0;poly([W(x,286,17),W(x+.8,286,17),W(x+.8,302,17),W(x,302,17)],'#c9c9c4');P(W(x,294+s,18)[0]-.5,W(x,294+s,18)[1]-1.5,1.5,1.5,x%12?'#e04a3a':'#3f7cc0');}
        if(u){const p=W(160+Math.sin(T*3)*12,294+Math.cos(T*4.3)*5,18);P(p[0]-.5,p[1]-1,1.5,1.5,'#fff');}}}]});
    // 프린터
    addObj({id:'printer',name:'프린터',slots:[{id:'f',ax:17,ay:9,rx:282,ry:159,face:'right'}],
      affs:[{act:'print',label:'출력물 챙기기',sp:H,slot:'f',sat:{work:10,energy:5},dur:[4,7],pose:'print'}],
      parts:[{b:[292,150,312,168,0,20],d(o){bx(292,150,312,168,0,12,'#c9c9c4','#b4b4ae','#a4a49e');bx(293,151,311,167,12,20,'#e8e8e6','#d0d0cc','#c0c0bc');bx(292,154,296,164,15,16,'#f8f8f8','#e8e8e8','#dcdcdc');const p=W(303,168,17);P(p[0],p[1],1,1,inUse(o,'f')?'#7ce39a':'#3fae5e');}}]});
    // 화분
    addObj({id:'plant',name:'화분',slots:[{id:'f',ax:18,ay:2,rx:300,ry:36,back:1,face:'right'}],
      affs:[{act:'water',label:'화분 물주기',sp:H,slot:'f',sat:{fun:15,energy:-2},dur:[4,6],pose:'stand'}],
      parts:[{b:[290,6,310,26,0,48],d(){plantDraw(300,16,1.25,'#e9e2d6');}}]});
    addObj({id:'plant2',name:'화분',slots:[],affs:[],parts:[{b:[6,294,26,314,0,44],d(){plantDraw(16,304,1.1,'#c9a274');}}]});
    const N=['민준','서연','지호','하은','도윤','수아','예준','지유','시우','하린'];
    const HAIR=['#3a2a22','#6b3b26','#1f1b1a','#2a2024','#8a5a30','#1a1a22','#4a3020','#b07a40','#2a2a2a','#5a2a1a'];
    const SKIN=['#f1c9a5','#f4d0b0','#e8bb94','#f4d0b0','#d9a77e','#f6d6ba','#e8bb94','#f1c9a5','#c98e66','#f4d0b0'];
    const SHIRT=['#4a78c9','#e0745a','#5aa36b','#9b7ac0','#e8b75a','#3a948c','#c4473a','#f4b6c2','#5d6b7e','#f28b3a'];
    const PANTS=['#2e3440','#3b3f4a','#4a4f5a','#2e3440','#3a4a6a','#2a2a30','#4a3a30','#3b3f4a','#2e3440','#30405a'];
    const homes=['w1','w2','w3','w4','n1','n2','n3','s1','s2','s3'];
    const START=[[3,5],[6,4],[8,5],[11,4],[14,5],[16,6],[9,12],[13,12],[6,11],[17,11]];
    N.forEach((n,i)=>{const sh=SHIRT[i];
      addAgent({id:'h'+i,name:n,sp:'human',agentId:'term-'+(i+1),home:homes[i],x:tc(START[i][0]),y:tc(START[i][1]),
        c:{v:i%2?'long':'short',pal:{H:HAIR[i],h:shade(HAIR[i],.2),S:SKIN[i],P:'#f0a0a0',E:'#2a2220',C:sh,c:shade(sh,-.15),N:PANTS[i],O:'#1f1f24',X:pick(['#c4473a','#3f7cc0','#e8b75a']),Y:'#f4efe2',W:'#ffffff',K:'#2a1f1a'}}});});
  },
  room(){
    const G=GW,night=isNight();
    shell({cap:'#f6f2ea',L:'#e4ded2',R:'#f0ebe1',bL:'#b89a78',bR:'#c9a982',edgeL:'#b88a5e',edgeR:'#9c7650',floor:'#d9b48a'});
    const sky=night?'#1e2a4d':'#a9d6ea',sky2=night?'#26315a':'#c9e6f3';
    // ai-office: 4 separate windows -> one floor-to-ceiling window wall (like the dog/cat rooms)
    { const bld=night?'#33406a':'#9fb6cc',bld2=night?'#2b3760':'#b9cbdc';
      RQ(84,270,12,56,'#ffffff');RQ(86,268,14,54,sky);RQ(86,268,36,54,sky2);
      for(let i=88;i<266;i+=9){const h=8+((i*13)%22);RQ(i,i+7,14,14+h,(i/9)%2<1?bld:bld2);if(night)for(let z=16;z<14+h;z+=4)if(hsh(i,z)>.55)RQ(i+1.5,i+3,z,z+1.4,'#f8e08a');}
      if(!night){for(let k=0;k<2;k++){const cx=86+((T*2+k*90)%170);RQ(cx,cx+12,46-k*5,48.5-k*5,'#ffffff');}}
      else for(let k=0;k<6;k++){const p=W(96+k*29,0,50-k%2*4);P(p[0],p[1],1,1,'#f4f1d0');}
      for(let i=86;i<268;i+=36.4)RQ(i,i+1.6,14,54,'#ffffff');RQ(266.4,268,14,54,'#ffffff');
      RQ(82,272,11,12.5,'#e4ded2'); }
    { const c=W(292,0,46);g.fillStyle='#5c3d26';g.beginPath();g.ellipse(c[0],c[1],4.2,5.2,-.45,0,7);g.fill();g.fillStyle='#fffaf0';g.beginPath();g.ellipse(c[0],c[1],3.4,4.3,-.45,0,7);g.fill();
      const now=new Date(),hh=(now.getHours()%12+now.getMinutes()/60)/12*Math.PI*2,mm=now.getMinutes()/60*Math.PI*2;g.strokeStyle='#2a2320';g.lineWidth=.6;g.beginPath();g.moveTo(c[0],c[1]);g.lineTo(c[0]+Math.sin(hh)*1.8,c[1]-Math.cos(hh)*2.2);g.moveTo(c[0],c[1]);g.lineTo(c[0]+Math.sin(mm)*2.8,c[1]-Math.cos(mm)*3.5);g.stroke(); }
    // 왼쪽 벽: 액자, TV, 포스터
    LQ(36,58,30,50,'#7d5a3c');LQ(38,56,32,48,night?'#2b3355':'#bfe0f0');LQ(38,56,32,38,'#5a9a62');
    LQ(232,280,24,50,'#22242a');LQ(234,278,26,48,night?'#2a4a7a':'#3a6a9a');LQ(238,262,30,44,'#8fd0f0');LQ(264,274,30,36,'#f2c94c');LQ(264,274,38,44,'#e86a92');
    LQ(176,200,48,56,'#f4ede2');LQ(178,198,50,54,'#e06048');
    LQ(300,316,26,46,'#f2e6d0');LQ(302,314,28,44,'#3a948c');
    // 바닥 판자
    for(let j=8;j<G;j+=8)FQ(0,j,G,j+.6,'#c9a274');
    for(let j=0;j<G;j+=8)for(let i=(j/8%2)*24;i<G;i+=48)FQ(i,j,i+.6,j+8,'#c49a6c');
    floorAO();
    if(!night){g.save();g.globalAlpha=.08;poly([W(86,0),W(268,0),W(290,70),W(108,70)],'#fff1c4');g.restore();}
  },
  lights(){const L=[];for(const id of['w1','w2','w3','w4','n1','n2','n3','s1','s2','s3'])if(inUse(O[id],'chair')){const s=O[id].slots[0],p=W(s.rx,s.ry,24);L.push([p[0],p[1],24,'rgba(120,170,255,.32)']);}
    for(const[x,y]of[[236,260],[76,256],[30,80]]){const p=W(x,y,30);L.push([p[0],p[1],60,'rgba(255,200,120,.22)']);}return L;}
},
dog:{label:'강아지',
  build(){
    const D=['dog'];
    const DOGC=['#d0423a','#3f7cc0','#f2c94c','#5aa36b','#e86a92','#7a5aa8','#f28b3a','#2f7d78','#8a5d3b','#4a78c9'];
    // 1층 사물함 6칸 (오른쪽 벽)
    const AR=['#f4b6c2','#9fd4f2','#b9e3a8','#f6d26b','#d9c2f0','#f8c8a0'];
    const cub=addObj({id:'cubby',name:'사물함',slots:[],affs:[],parts:[
      {b:[8,2,272,26,0,3],d(){bx(8,2,272,26,0,3,'#e3c59a','#d4b07e','#c9a274');}},
      {b:[8,2,272,4,3,30],d(){bx(8,2,272,4,3,27,'#f0d7b2','#e3c59a','#c9a274');for(let i=0;i<6;i++){const a=8+i*44;poly([W(a+2,4,4),W(a+42,4,4),W(a+42,4,26),W(a+2,4,26)],shade(AR[i],.45));}}},
      {b:[8,2,272,26,27,30],d(){bx(8,2,272,26,27,30,'#f6e2bf','#e3c59a','#c9a274');for(let i=0;i<6;i++){const a=8+i*44;const n=W(a+22,26,24.5);g.fillStyle=DOGC[i];g.fillRect(n[0]-4,n[1]-1,8,2.2);
        const t=W(a+22,12,30);g.fillStyle=AR[i];g.beginPath();g.ellipse(t[0],t[1]-1,7,4,0,Math.PI,0);g.fill();}}}]});
    for(let i=0;i<=6;i++){const x=8+i*44;cub.parts.push({b:[x-1,4,x+1,26,3,27],d(){bx(x-1,4,x+1,26,3,27,'#f0d7b2','#e3c59a','#c9a274');}});}
    for(let i=0;i<6;i++){const a=8+i*44,cx=a+22;
      cub.parts.push({nb:1,b:[a+1,24,a+43,26,3,6],d(){bx(a+1,24,a+43,26,3,6,AR[i],shade(AR[i],-.08),shade(AR[i],-.16));}});
      cub.parts.push({b:[a+4,6,a+40,22,3,5],d(){bx(a+4,6,a+40,22,3,4.4,shade(AR[i],.55),shade(AR[i],.3),shade(AR[i],.2));FQ(a+7,9,a+37,19,shade(AR[i],.7),4.4);
        g.strokeStyle=shade(AR[i],.1);g.lineWidth=.5;g.beginPath();const p1=W(a+5,7,4.4),p2=W(a+39,7,4.4),p3=W(a+39,21,4.4),p4=W(a+5,21,4.4);g.moveTo(p1[0],p1[1]);g.lineTo(p2[0],p2[1]);g.lineTo(p3[0],p3[1]);g.lineTo(p4[0],p4[1]);g.closePath();g.stroke();}});
      cub.slots.push({id:'c'+i,ax:Math.floor(cx/16),ay:2,rx:cx-9,ry:12,lift:5,jump:1,face:'right'});
      cub.affs.push({act:'bed',label:'내 사물함에서 낮잠',sp:D,slot:'c'+i,sat:{energy:55,comfort:30},dur:[16,28],pose:'sleep'});}
    // 장난감 바구니
    addObj({id:'toys',name:'장난감 바구니',slots:[{id:'a',ax:17,ay:2,rx:280,ry:42,face:'right'},{id:'b',ax:19,ay:2,rx:308,ry:44,face:'left'}],
      affs:['a','b'].map(s=>({act:'toy',label:'삑삑이 씹기',sp:D,slot:s,sat:{play:30,comfort:10},dur:[8,14],pose:'chew'})),
      parts:[{b:[286,10,306,30,0,12],d(){isoEll(297,21,11,0,'rgba(0,0,0,.14)');isoCyl(296,20,10,0,11,'#c9a46a','#e0c08a');for(let z=2;z<11;z+=3){const p=W(296,20,z);g.fillStyle='#a88450';g.fillRect(p[0]-7.5,p[1],15,.8);}
        const p=W(296,20,12);P(p[0]-4,p[1]-3,3,2,'#f4efe2');P(p[0]+1,p[1]-5,3,3,'#f2c94c');P(p[0]-1,p[1]-6,1,3,'#7fc4e8');P(p[0]+4,p[1]-3,2,2,'#e04a3a');}}]});
    // 미끄럼틀 (왼쪽 뒤)
    const RAMP=[34,86,30];
    const sl=addObj({id:'slide',name:'미끄럼틀',slots:[{id:'top',ax:1,ay:8,ex:6,ey:4,rx:18,ry:67,lift:30,on:1,climb:[82,118,30,6],enterT:2.2,slide:1,ramp:RAMP,exitT:1.1,face:'right'}],
      affs:[{act:'slide',label:'미끄럼틀 타기',sp:D,slot:'top',sat:{play:50,social:10,energy:-4},dur:[1.2,2.5],pose:'stand'}],
      parts:[{b:[4,52,34,82,0,30],d(){isoEll(20,68,20,0,'rgba(0,0,0,.1)');for(const[x,y]of[[4,52],[31,52],[4,79],[31,79]])bx(x,y,x+3,y+3,0,30,'#c9a274','#b08a5e','#9c7650');
        bx(4,52,34,82,27,30,'#f0d7b2','#e3c59a','#c9a274');bx(4,52,6,82,30,38,'#f6e2bf','#e3c59a','#c9a274');bx(4,52,34,54,30,38,'#f6e2bf','#e3c59a','#c9a274');}}]});
    for(let i=0;i<6;i++){const ya=118-6*(i+1),yb=118-6*i,h=5*(i+1),c=['#f4b6c2','#9fd4f2','#f6d26b','#b9e3a8','#d9c2f0','#f8c8a0'][i];
      sl.parts.push({b:[6,ya,32,yb,0,h],d(){bx(6,ya,32,yb,0,h,c,shade(c,-.1),shade(c,-.2));poly([W(6,yb,h),W(32,yb,h),W(32,yb,h-.8),W(6,yb,h-.8)],shade(c,.35));}});}
    sl.parts.push({nb:1,b:[3,82,6,118,0,30],d(){poly([W(5,82,38),W(5,118,9),W(5,118,5),W(5,82,34)],'#e3c59a');}});
    for(let i=0;i<4;i++){const x0=34+i*13,x1=x0+13,h=x=>RAMP[2]*(1-(x-RAMP[0])/(RAMP[1]-RAMP[0]));
      sl.parts.push({b:[x0,56,x1,78,0,h(x1)],d(){poly([W(x0,57,h(x0)),W(x1,57,h(x1)),W(x1,77,h(x1)),W(x0,77,h(x0))],'#9fd4f2');poly([W(x0,77,h(x0)),W(x1,77,h(x1)),W(x1,78.5,h(x1)-1.5),W(x0,78.5,h(x0)-1.5)],'#7fb3e0');
        poly([W(x0,56,h(x0)),W(x1,56,h(x1)),W(x1,56,h(x1)+3),W(x0,56,h(x0)+3)],'#7fb3e0');poly([W(x0,77,h(x0)),W(x1,77,h(x1)),W(x1,77,h(x1)+3),W(x0,77,h(x0)+3)],'#8fc4ea');}});}
    // 볼풀
    const pc=[72,148],pr=30;
    const pit=addObj({id:'pit',name:'볼풀',slots:[],affs:[],parts:[
      {b:[pc[0]-pr,pc[1]-pr,pc[0]+pr,pc[1]+pr,0,6],d(o){const act=o.slots.some(s=>inUse(o,s.id));isoEll(pc[0]+1,pc[1]+1,pr+2,0,'rgba(0,0,0,.12)');isoCyl(pc[0],pc[1],pr,0,9,'#f4b6c2','#f8cdd6');isoEll(pc[0],pc[1],pr-3,9,'#e9e2f2');
        const B=['#e04a3a','#f2c94c','#5aa36b','#3f7cc0','#e86a92','#f28b3a'];for(let i=0;i<130;i++){const a=hsh(i,3)*Math.PI*2,r=Math.sqrt(hsh(7,i))*(pr-4),jy=act&&i%4===0?Math.sin(T*9+i):0;const p=W(pc[0]+Math.cos(a)*r,pc[1]+Math.sin(a)*r,8+jy);g.fillStyle=B[Math.floor(hsh(i,i+5)*6)];g.beginPath();g.arc(p[0],p[1],1.5,0,7);g.fill();}}},
      {nb:1,b:[pc[0]-pr,pc[1]+pr-2,pc[0]+pr,pc[1]+pr,0,10],aft:inObj(),d(){cylFront(pc[0],pc[1],pr,0,9,'#f4b6c2','#f8cdd6');}}]});
    [[60,136,1,8],[84,136,7,8],[60,160,1,10],[84,160,7,10]].forEach(([x,y,ax,ay],i)=>{pit.slots.push({id:'p'+i,ax,ay,rx:x,ry:y,lift:6,jump:1,face:i%2?'left':'right'});
      pit.affs.push({act:'pit',label:'볼풀 놀이',sp:D,slot:'p'+i,sat:{play:40,energy:-5},dur:[8,14],pose:'pit'});});
    // 긴 터널
    addObj({id:'tunnel',name:'긴 터널',slots:[{id:'a',ax:6,ay:12,rx:110,ry:199,face:'right'},{id:'b',ax:15,ay:12,rx:242,ry:199,face:'left'}],
      affs:[{act:'tunnel',label:'터널 통과하기',sp:D,slot:'a',sat:{play:50,social:10},dur:[1,1],pose:'stand',special:'tunnel'},{act:'tunnel',label:'터널 통과하기',sp:D,slot:'b',sat:{play:50,social:10},dur:[1,1],pose:'stand',special:'tunnel'}],
      parts:[{b:[120,192,232,206,0,16],d(o){poly([W(120,206,0),W(232,206,0),W(232,208,-1),W(120,208,-1)],'rgba(0,0,0,.12)');
        const m0=W(120,199,7);g.fillStyle='#5d8fb8';g.beginPath();g.ellipse(m0[0],m0[1],4.4,7.5,-.45,0,7);g.fill();
        for(let x=120;x<232;x+=1){const bump=AG.some(a=>a.hidden&&a.obj===o&&Math.abs(a.x-x)<8)?1.6+Math.sin(T*16)*.6:0;const c=Math.floor(x/8)%2?'#8fb9d9':'#a8cbe4';
          const top=W(x,199,15+bump),fr=W(x,206,7),bk=W(x,192,7);g.fillStyle=c;g.beginPath();g.moveTo(bk[0],bk[1]);g.quadraticCurveTo(top[0],top[1]-7-bump,fr[0],fr[1]);g.lineTo(fr[0],fr[1]+7);g.lineTo(fr[0]+1,fr[1]+7);g.quadraticCurveTo(top[0]+1,top[1]-7-bump,bk[0]+1,bk[1]);g.fill();}
        const m=W(232,199,7);g.fillStyle='#5d8fb8';g.beginPath();g.ellipse(m[0],m[1],4.4,7.5,-.45,0,7);g.fill();g.fillStyle='#2e3a4a';g.beginPath();g.ellipse(m[0],m[1],3,6,-.45,0,7);g.fill();}}]});
    // 허들 2개 (점프)
    for(const[id,y0,ay]of[['hurdle1',100,7],['hurdle2',222,14]]){const yc=y0+20;
      addObj({id,name:'허들',slots:[{id:'a',ax:15,ay,rx:248,ry:yc,face:'right'},{id:'b',ax:17,ay,rx:282,ry:yc,face:'left'}],
        affs:['a','b'].map(s=>({act:'hop',label:'허들 넘기',sp:D,slot:s,sat:{play:35,energy:-5},dur:[1,1],pose:'stand',special:'hop'})),
        parts:[{b:[266,y0,270,y0+40,0,16],d(){for(const y of[y0,y0+37])bx(266,y,270,y+3,0,16,'#f4f4f4','#e0e0e0','#d0d0d0');for(let y=y0+3;y<y0+37;y+=6)bx(267,y,269,Math.min(y+6,y0+37),12,14,(y/6|0)%2?'#e04a3a':'#f4f4f4','#c4473a','#b03a30');}}]});}
    // 도넛 방석 4
    const donut=(id,cx,cy,c,ax,ay)=>addObj({id,name:'도넛 방석',slots:[{id:'f',ax,ay,rx:cx,ry:cy+1,lift:3,jump:1,face:'right'}],
      affs:[{act:'bed',label:'도넛 방석에서 잠',sp:D,slot:'f',sat:{energy:55,comfort:35},dur:[16,30],pose:'sleep'}],
      parts:[{b:[cx-14,cy-14,cx+14,cy+14,0,3],d(){isoEll(cx+1,cy+1,15,0,'rgba(0,0,0,.12)');isoCyl(cx,cy,14,0,5,shade(c,-.15),c);isoEll(cx,cy,9,5,shade(c,-.2));isoEll(cx,cy,8,3.5,shade(c,.3));}},
        {nb:1,b:[cx-14,cy+12,cx+14,cy+14,0,6],aft:inObj(),d(){cylFront(cx,cy,14,0,5,shade(c,-.15),c);}}]});
    donut('donut1',152,64,'#f4b6c2',9,5);donut('donut2',216,64,'#e9d8bf',13,5);donut('donut3',232,152,'#bfe0f0',13,7);donut('donut4',300,180,'#f6d26b',17,11);
    // 밥·물그릇 4 (머리를 그릇에 넣고 먹도록 앞 테두리를 강아지 위에 그림)
    // 먹기 자세의 3D 코 위치(모델 단위 → 방 단위 1.035배)만큼 강아지를 그릇 뒤(-x)에 세움: 코가 그릇 안, 다리는 그릇 밖
    const NZ=DOG3M.point.eat_f.nose3,NX=NZ[0]*1.035;
    [[72,'food'],[120,'water'],[168,'food'],[216,'water']].forEach(([x,k],i)=>{const y=262,f=k==='food',side=f?'#c4473a':'#3f7cc0',top=f?'#e0614f':'#5d9ad8',fill=f?'#8a5a30':'#a8d6f5';
      addObj({id:'bowl'+i,name:f?'밥그릇':'물그릇',slots:[{id:'f',ax:Math.floor((x-NX)/16),ay:17,rx:x-NX,ry:y,face:'right'}],
        affs:[f?{act:'eat',label:'밥 먹기',sp:D,slot:'f',sat:{hunger:70},dur:[4,7],pose:'drink'}:{act:'drink',label:'물 마시기',sp:D,slot:'f',sat:{thirst:70},dur:[3,5],pose:'drink'}],
        parts:[{b:[x-4.5,y-4.5,x+4.5,y+4.5,0,3],bef:inObj(),d(){bowlDraw(x,y,4.2,3,side,top,fill);}},
          {nb:1,b:[x-4.5,y+4,x+4.5,y+4.5,0,3],aft:inObj(),d(){cylFront(x,y,4.2,0,3,side,top);}}]});});
    addObj({id:'mat',name:'식사 매트',floor:1,slots:[],affs:[],parts:[{d(){FQ(52,250,228,276,'#f6e2bf');for(let x=56;x<228;x+=10)FQ(x,250,x+5,252,'#e9cfa4');}}]});
    // 터그 로프 2
    rope2('tug1',{id:'a',ax:8,ay:6,rx:136,ry:104,face:'right'},{id:'b',ax:12,ay:6,rx:200,ry:104,face:'left'},[168,104],D);
    rope2('tug2',{id:'a',ax:8,ay:9,rx:136,ry:152,face:'right'},{id:'b',ax:12,ay:9,rx:200,ry:152,face:'left'},[168,152],D);
    // 강아지 소파
    const so=addObj({id:'sofa',name:'강아지 소파',slots:[],affs:[],parts:[
      {b:[244,280,312,286,0,18],d(){isoEll(278,294,36,0,'rgba(0,0,0,.08)');bx(244,280,312,286,0,18,'#e86a92','#d45a80','#c04c70');}},
      {b:[244,286,312,306,0,8],d(){bx(244,286,312,306,0,8,'#f48aa8','#e86a92','#d45a80');}},
      {b:[240,280,244,306,0,13],d(){bx(240,280,244,306,0,13,'#e86a92','#d45a80','#c04c70');}},
      {b:[312,280,316,306,0,13],d(){bx(312,280,316,306,0,13,'#e86a92','#d45a80','#c04c70');}}]});
    [[260,16],[294,18]].forEach(([x,t],i)=>{so.slots.push({id:'s'+i,ax:t,ay:19,rx:x,ry:296,lift:8,jump:1,face:i?'left':'right'});so.affs.push({act:'sofa',label:'소파에서 뒹굴기',sp:D,slot:'s'+i,sat:{comfort:35,energy:20},dur:[12,20],pose:'sofa'});});
    // 햇빛 매트 3 (왼쪽 창 아래)
    const sun=addObj({id:'sunmat',name:'햇빛 매트',floor:1,slots:[],affs:[],parts:[{d(){if(!isNight()){g.save();g.globalAlpha=.18;poly([W(0,110),W(0,300),W(70,316),W(70,126)],'#fff6d0');g.restore();}
      for(const y of[196,236,276]){FQ(18,y,52,y+28,'#f6d26b');for(let j=y+4;j<y+28;j+=5)FQ(18,j,52,j+.7,'#e8bf4a');}}}]});
    [[35,210,2,13],[35,250,2,15],[35,290,2,18]].forEach(([x,y,ax,ay],i)=>{sun.slots.push({id:'m'+i,ax,ay,rx:x,ry:y,face:'right'});sun.affs.push({act:'sun',label:'햇빛 일광욕',sp:D,slot:'m'+i,sat:{comfort:40,energy:25},dur:[14,24],pose:'belly',cond:()=>!isNight()});});
    // 개껌 매트
    const chew=addObj({id:'chew',name:'개껌 매트',floor:1,slots:[],affs:[],parts:[{d(){FQ(96,286,168,316,'#b9e3a8');for(let x=100;x<168;x+=8)FQ(x,290,x+4,312,'#a8d696');}}]});
    [[106,296,6,18],[130,306,8,19],[154,296,9,18]].forEach(([x,y,ax,ay],i)=>{chew.slots.push({id:'c'+i,ax,ay,rx:x,ry:y,face:i%2?'left':'right'});chew.affs.push({act:'chew',label:'개껌 씹기',sp:D,slot:'c'+i,sat:{comfort:30,play:15},dur:[10,16],pose:'chew'});});
    toy2('ball','공','ball',104,232,D,'fetch');toy2('frisbee','원반','frisbee',200,244,D,'fetch');toy2('ball2','공','ball',280,200,D,'fetch');
    const BR=(kind,B,L,Dk,Z,M,C,K,spot)=>{const Me=kind==='point'?B:M;return{kind,pal:{B,L,D:Dk,Z,z:shade(Z,-.1),M:Me,m:kind==='point'?Dk:shade(M,-.22),P:'#f4a0a8',E:'#1a1210',C,c:shade(C,-.25),G:'#f2c94c',F:Z,f:shade(Z,-.15),N:'#1a1210',K:K||'#24160e',S:spot||B,s:spot?shade(spot,.1):L,T:spot?shade(spot,-.1):Dk}};};
    const PALS=[BR('point','#e08a3c','#f2a95a','#b8642a','#fbf1e0','#a8582a',DOGC[0]),BR('point','#8a8f9a','#a8adb8','#62666f','#f4f4f2','#4a4e56',DOGC[1],'#1a1a20'),
      BR('flop','#c88a4a','#dca066','#9a6230','#fbf6ec','#7a4a26',DOGC[2]),BR('flop','#f6f4ee','#ffffff','#cfccc4','#ffffff','#2a2a2e',DOGC[3],'#1a1a20','#26262a'),
      BR('flop','#fbfaf6','#ffffff','#e2ded6','#ffffff','#ece6dc',DOGC[4],'#4a4a50'),BR('flop','#e0aa5a','#f0c27a','#b8843a','#f4dcb0','#c8904a',DOGC[5]),
      BR('point','#f4dcb4','#fff0d4','#d8b88a','#fff8ec','#e8c494',DOGC[6]),BR('flop','#2e2e34','#45454c','#1e1e22','#3a3a40','#26262b',DOGC[7],'#0e0e10'),
      BR('point','#f6efe2','#ffffff','#dcd2c0','#ffffff','#e8dcc8',DOGC[8],'#3a3028'),BR('flop','#7a4a30','#94603e','#5a3420','#8a5a3c','#68402a',DOGC[9],'#140e0a')];
    const N=['콩이','잿빛','보리','점박','구름','해피','크림','깜이','백구','초코'];
    const START=[[5,6],[9,4],[12,7],[14,4],[6,13],[10,14],[13,10],[16,9],[3,12],[17,16]];
    N.forEach((n,i)=>addAgent({id:'dog'+i,name:n,sp:'dog',agentId:'term-'+(i+1),x:tc(START[i][0]),y:tc(START[i][1]),c:PALS[i]}));
  },
  room(){
    const G=GW,night=isNight();
    shell({cap:'#fbf6ec',L:'#f2e4c8',R:'#f8eedb',bL:'#d9b47a',bR:'#e3c08a',edgeL:'#e6dccb',edgeR:'#d4c6b0',floor:'#f2ebdf'});
    const sky=night?'#1c2648':'#a9d8f2',sky2=night?'#26315a':'#cbe8f7',bld=night?'#33406a':'#9fb6cc';
    LQ(100,306,8,54,'#ffffff');LQ(102,304,10,52,sky);LQ(102,304,10,28,sky2);
    for(let j=104;j<300;j+=8){const h=10+((j*13)%26);LQ(j,j+6,10,10+h,bld);if(night)for(let z=12;z<10+h;z+=4)if(hsh(j,z)>.5)LQ(j+1,j+2.4,z,z+1.4,'#f8e08a');}
    for(let j=102;j<306;j+=34)LQ(j,j+2,10,52,'#ffffff');
    LQ(26,90,24,52,'#e3c59a');LQ(28,88,26,50,'#fffaf0');{const c=W(0,58,44);g.fillStyle='#e0a05a';g.beginPath();g.ellipse(c[0],c[1],3.6,3,0,0,7);g.fill();g.fillStyle='#a8682c';g.fillRect(c[0]-4.5,c[1]-2,1.6,3.5);g.fillRect(c[0]+3,c[1]-2,1.6,3.5);g.fillStyle='#2a1f1a';g.fillRect(c[0]-1.6,c[1]-.8,.9,.9);g.fillRect(c[0]+.8,c[1]-.8,.9,.9);}
    LQ(36,80,34,35.4,'#8a5d3b');LQ(40,76,30,31.2,'#8a5d3b');
    RQ(282,316,30,54,'#ffffff');RQ(284,314,32,52,sky);RQ(284,314,32,40,sky2);RQ(298,300,32,52,'#ffffff');
    { g.strokeStyle='#d0423a';g.lineWidth=.6;g.beginPath();for(let i=0;i<=10;i++){const p=W(10+i*26,0,i%2?48:53);if(i)g.lineTo(p[0],p[1]);else g.moveTo(p[0],p[1]);}g.stroke();
      for(let i=0;i<10;i++){const p=W(23+i*26,0,49);g.fillStyle=['#f4b6c2','#9fd4f2','#f6d26b','#b9e3a8'][i%4];g.beginPath();g.moveTo(p[0]-2,p[1]-1);g.lineTo(p[0]+2,p[1]+1);g.lineTo(p[0],p[1]+4);g.fill();} }
    for(let j=0;j<G;j+=16)for(let i=0;i<G;i+=16)if((i+j)/16%2)FQ(i,j,i+16,j+16,'#ece3d4');
    floorAO();
    for(const[x,y]of[[120,90],[240,240]]){const p=W(x,y);P(p[0],p[1],3,2,'#ffffff');P(p[0]-1,p[1]-1,1,1,'#ffffff');P(p[0]+3,p[1]-1,1,1,'#ffffff');}
  },
  lights(){const L=[];for(const[x,y,r]of[[0,200,70],[300,0,40],[160,160,90]]){const p=W(x,y,30);L.push([p[0],p[1],r,x===160?'rgba(255,220,160,.26)':'rgba(150,180,255,.2)']);}return L;}
},
cat:{label:'고양이',
  build(){
    const C=['cat'];
    const post=(id,x,y,ax,ay,tall)=>addObj({id,name:'스크래처',slots:[{id:'f',ax:Math.floor((x+20)/16),ay:Math.floor(y/16),rx:x+7,ry:y,back:1,face:'left'}],
      affs:[{act:'scratch',label:'스크래처 긁기',sp:C,slot:'f',sat:{play:20,comfort:15},dur:[5,9],pose:'scratch'}],
      parts:[{b:[x-8,y-8,x+8,y+8,0,tall+4],d(o){const u=inUse(o,'f');isoEll(x+1,y+1,10,0,'rgba(0,0,0,.12)');isoCyl(x,y,8,0,3,'#e3d9c8','#f4ede2');isoCyl(x,y,3.2,3,tall,'#d9b0a6','#e9c6bc');const p=W(x,y,0);for(let h=6;h<tall;h+=4)P(p[0]-3,p[1]-h,6,1,'#c79a90');
        isoCyl(x,y,4.4,tall+1,3,'#e3d9c8','#f4ede2');const sw=u?Math.round(Math.sin(T*8)*2):Math.round(Math.sin(T*1.5+x));P(p[0]+3+sw,p[1]-tall+2,1,7,'#8a8a8a');P(p[0]+2+sw,p[1]-tall+9,3,3,'#e86a92');}}]});
    /* ai-office: post1 sat at x-y=0 like tower A's pole, so on screen it lined up under the tower and read as one tall tower — moved off that line */
    post('post1',64,120,5,7,30);post('post2',220,96,13,7,30);post('post3',240,250,14,16,26);
    // 캣타워 A (안쪽 구석) — ai-office: 기둥은 벽 모서리에 붙이고, 발판은 기둥에서 양쪽 벽을 따라 엇갈려 튀어나옴
    //   중간층: 오른쪽 벽(y=0)을 따라 +x로, 꼭대기: 왼쪽 벽(x=0)을 따라 +y로 → 서로 가리지 않음
    addObj({id:'towerA',name:'캣타워',slots:[{id:'mid',ax:2,ay:1,rx:32,ry:11,lift:29,on:1,jump:1,face:'left'},{id:'top',ax:1,ay:2,rx:11,ry:32,lift:52,on:1,jump:1,face:'right'}],
      affs:[{act:'perch',label:'캣타워 중간층 휴식',sp:C,slot:'mid',sat:{energy:25,comfort:35,curiosity:10},dur:[14,24],pose:'loaf'},{act:'perch',label:'캣타워 꼭대기에서 쉬기',sp:C,slot:'top',sat:{energy:30,comfort:40,curiosity:15},dur:[14,26],pose:'loaf'}],
      parts:[{b:[0,0,10,10,0,60],d(){isoEll(7,7,9,0,'rgba(0,0,0,.12)');bx(0,0,13,13,0,2,'#f1e3d3','#dcc9b4','#cdb8a2');
          isoCyl(5,5,4.2,2,56,'#e9c6bc','#f4dcd4');const p=W(5,5,0);for(let h=6;h<56;h+=4)if(h<26||h>31)P(p[0]-3,p[1]-h,7,2,'#c75a4a');
          isoCyl(5,5,4.8,58,2,'#dcc9b4','#f1e3d3');}},
        {nb:1,b:[10,0,46,22,26,29],d(){bx(10,0,46,22,26,29,'#f1e3d3','#dcc9b4','#cdb8a2');}},
        {nb:1,b:[0,10,22,46,48,52],d(){bx(0,10,22,46,48,52,'#f1e3d3','#dcc9b4','#cdb8a2');const q=W(22,40,48);P(q[0],q[1],1,10,'#8a8a8a');P(q[0]-1,q[1]+10,3,3,'#9fd4f2');}}]});
    // 캣타워 B (앞 오른쪽)
    addObj({id:'towerB',name:'캣타워',slots:[{id:'mid',ax:16,ay:13,rx:272,ry:214,lift:27,on:1,jump:1,face:'left'},{id:'top',ax:16,ay:12,rx:294,ry:214,lift:48,on:1,jump:1,face:'left'}],
      affs:[{act:'perch',label:'캣타워 중간층 휴식',sp:C,slot:'mid',sat:{energy:25,comfort:35},dur:[14,24],pose:'loaf'},{act:'perch',label:'캣타워 꼭대기에서 쉬기',sp:C,slot:'top',sat:{energy:30,comfort:40,curiosity:10},dur:[14,26],pose:'loaf'}],
      parts:[{b:[276,198,308,230,0,3],d(){isoEll(292,214,18,0,'rgba(0,0,0,.12)');bx(276,198,308,230,0,3,'#e3d0e8','#cdb8d6','#bda6c8');}},
        {b:[290,210,298,218,3,44],d(){isoCyl(294,214,3.4,3,41,'#d9c2f0','#e9dcf6');const p=W(294,214,0);for(let h=8;h<44;h+=4)P(p[0]-3,p[1]-h,7,2,'#9b7ac0');}},
        {nb:1,b:[262,204,282,224,24,27],d(){isoCyl(272,214,1.6,3,21,'#d9c2f0','#e9dcf6');bx(262,204,282,224,24,27,'#e3d0e8','#cdb8d6','#bda6c8');}},
        {nb:1,b:[280,200,308,228,44,48],d(){bx(280,200,308,228,44,48,'#e3d0e8','#cdb8d6','#bda6c8');}}]});
    // 창가 선반 (왼쪽 큰 창) — 3자리
    const per=addObj({id:'perch',name:'창가 선반',slots:[],affs:[],parts:[{nb:1,b:[2,100,22,196,18,21],d(){bx(2,100,22,196,18,21,'#f6efe3','#e3d6c2','#d4c4ac');for(const y of[104,192])bx(2,y-1,6,y+1,10,18,'#d4c4ac','#c4b49c','#b4a48c');}}]});
    [[116,7],[148,9],[180,11]].forEach(([y,ay],i)=>{per.slots.push({id:'w'+i,ax:2,ay,rx:12,ry:y,lift:21,on:1,jump:1,back:1,face:'left'});per.affs.push({act:'watch',label:'창밖 새 구경',sp:C,slot:'w'+i,sat:{curiosity:60,comfort:10},dur:[10,20],pose:'watch'});});
    // 벽 캣워크 3단
    const cw=addObj({id:'catwalk',name:'캣워크',slots:[],affs:[],parts:[]});
    [[216,29,14],[250,43,16],[284,57,18]].forEach(([y,z,ay],i)=>{cw.parts.push({nb:1,b:[2,y,18,y+24,z-3,z],d(){bx(2,y,18,y+24,z-3,z,'#d6a978','#b8875a','#a8784e');}});
      cw.slots.push({id:'s'+i,ax:2,ay,rx:10,ry:y+12,lift:z,on:1,jump:1,face:'right'});cw.affs.push({act:'shelf',label:'캣워크에서 내려다보기',sp:C,slot:'s'+i,sat:{comfort:30,curiosity:20},dur:[10,18],pose:'loaf'});});
    // 해먹 2 (오른쪽 벽 창 아래)
    for(const[id,x0,c]of[['ham1',116,'#f4b6c2'],['ham2',168,'#9fd4f2']])
      addObj({id,name:'창문 해먹',slots:[{id:'f',ax:Math.floor((x0+17)/16),ay:2,rx:x0+17,ry:10,lift:22,on:1,jump:1,face:'right'}],
        affs:[{act:'bed',label:'해먹에서 낮잠',sp:C,slot:'f',sat:{energy:55,comfort:40},dur:[16,28],pose:'sleep'}],
        parts:[{nb:1,b:[x0,2,x0+34,18,18,22],d(){for(const x of[x0,x0+34]){const a=W(x,1,30),b=W(x,10,21);g.strokeStyle='#8a8a8a';g.lineWidth=.5;g.beginPath();g.moveTo(a[0],a[1]);g.lineTo(b[0],b[1]);g.stroke();}
          poly([W(x0,2,22),W(x0+34,2,22),W(x0+34,18,22),W(x0,18,22)],c);poly([W(x0,18,22),W(x0+34,18,22),W(x0+34,18,19),W(x0,18,19)],shade(c,-.15));}}]});
    // 둥근 침대 2 + 쿠션 3
    const bed=(id,name,cx,cy,r,c,ax,ay)=>addObj({id,name,slots:[{id:'f',ax,ay,rx:cx,ry:cy+1,lift:4,jump:1,face:'right'}],
      affs:[{act:'bed',label:`${name}에서 낮잠`,sp:C,slot:'f',sat:{energy:55,comfort:35},dur:[16,30],pose:'sleep'}],
      parts:[{b:[cx-r,cy-r,cx+r,cy+r,0,4],d(){isoEll(cx+1,cy+1,r+2,0,'rgba(0,0,0,.12)');isoCyl(cx,cy,r,0,7,shade(c,-.18),c);isoEll(cx,cy,r-4,7,shade(c,-.25));isoEll(cx,cy,r-5,4.5,shade(c,.3));}},
        {nb:1,b:[cx-r,cy+r-2,cx+r,cy+r,0,8],aft:inObj(),d(){cylFront(cx,cy,r,0,7,shade(c,-.18),c);}}]});
    bed('bed1','둥근 방석',160,160,17,'#6683b0',8,8);bed('bed2','둥근 방석',128,232,17,'#c98f78',8,12);bed('bed3','둥근 방석',240,296,17,'#8fb59a',15,16);
    const cush=(id,cx,cy,c,ax,ay)=>addObj({id,name:'쿠션',slots:[{id:'f',ax,ay,rx:cx,ry:cy,lift:5,jump:1,face:'left'}],
      affs:[{act:'bed',label:'쿠션에서 낮잠',sp:C,slot:'f',sat:{energy:50,comfort:40},dur:[16,28],pose:'sleep'}],
      parts:[{b:[cx-15,cy-14,cx+15,cy+14,0,5],d(){isoEll(cx+1,cy+1,17,0,'rgba(0,0,0,.1)');bx(cx-15,cy-14,cx+15,cy+14,0,5,c,shade(c,-.12),shade(c,-.22));const p=W(cx,cy,5);P(p[0]-.5,p[1]-.5,1.5,1.5,shade(c,-.3));}}]});
    cush('cush1',88,292,'#f6d26b',5,16);cush('cush2',136,296,'#b9e3a8',8,16);cush('cush3',184,296,'#d9c2f0',11,16);
    // 숨숨집 박스 2
    const house=(id,cx,cy,ax,ay)=>addObj({id,name:'숨숨집 박스',slots:[{id:'f',ax,ay,rx:cx,ry:cy,lift:3,jump:1,face:'right'}],
      affs:[{act:'bed',label:'박스 안에 쏙',sp:C,slot:'f',sat:{energy:45,comfort:45},dur:[14,24],pose:'loaf'}],
      parts:[{b:[cx-12,cy-12,cx+12,cy+12,0,3],d(){isoEll(cx+1,cy+1,15,0,'rgba(0,0,0,.12)');bx(cx-12,cy-12,cx+12,cy+12,0,3,'#b88a5a','#a8784a','#98683a');bx(cx-12,cy-12,cx+12,cy-10,3,12,'#d9a96a','#c99a5a','#b98a4a');bx(cx-12,cy-12,cx-10,cy+12,3,12,'#d9a96a','#c99a5a','#b98a4a');
          poly([W(cx-12,cy-12,12),W(cx+12,cy-12,12),W(cx+16,cy-17,18),W(cx-8,cy-17,18)],'#c99a5a');}},
        {nb:1,b:[cx+10,cy-12,cx+12,cy+12,3,9],d(){bx(cx+10,cy-12,cx+12,cy+12,3,9,'#d9a96a','#c99a5a','#b98a4a');}},
        {nb:1,b:[cx-12,cy+10,cx+12,cy+12,3,7],d(){bx(cx-12,cy+10,cx+12,cy+12,3,7,'#d9a96a','#c99a5a','#b98a4a');const p=W(cx,cy+12,5);P(p[0]-3,p[1]-1,6,2,'#8a5a30');}}]});
    house('box1',96,176,7,10);house('box2',288,140,16,8);
    // 캣휠
    const wc=[256,46],wr=24;
    /* ai-office: the runner is drawn clipped to the drum (inside both rims), so no paw pokes out
       below the tread; while running it gallops (bounce + speed lines) and the tread spins against it */
    addObj({id:'wheel',name:'캣휠',startPin:1,
      clipAgent(){g.beginPath();const r=wr-1.4;for(let y=41.5;y<=50.5;y+=.75){for(let i=0;i<=36;i++){const an=i/36*Math.PI*2,p=W(wc[0]+Math.cos(an)*r,y,wr+4+Math.sin(an)*r);i?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]);}g.closePath();}g.clip();},
      afterAgent(a){const z=(a.lift||0)-a.jumpY;g.strokeStyle='#6f8fb3';g.lineWidth=.7;
        for(let i=0;i<3;i++){const ph=(T*3+i*.37)%1,len=4+ph*7,x0=wc[0]-5-ph*4,h=z+3+i*3.2;const p=W(x0,wc[1],h),q=W(x0-len,wc[1],h);g.globalAlpha=.75*(1-ph);g.beginPath();g.moveTo(p[0],p[1]);g.lineTo(q[0],q[1]);g.stroke();}
        g.globalAlpha=1;},block:[14,2,4,2],slots:[{id:'f',ax:16,ay:4,rx:wc[0],ry:wc[1],lift:5,jump:1,face:'right'}],
      affs:[{act:'wheel',label:'캣휠 달리기',sp:C,slot:'f',sat:{play:40,energy:-10},dur:[6,12],pose:'wheel'}],
      parts:[{b:[wc[0]-wr-4,40,wc[0]+wr+4,42,0,52],d(o){const u=inUse(o,'f'),ang=u?-T*4.5:0;bx(wc[0]-14,36,wc[0]+14,40,0,3,'#5c5853','#4a4642','#3a3632');bx(wc[0]-2,36,wc[0]+2,40,0,wr+4,'#5c5853','#4a4642','#3a3632');
          const ring=(y,r,c,w)=>{g.strokeStyle=c;g.lineWidth=w;g.beginPath();for(let i=0;i<=40;i++){const a=i/40*Math.PI*2,p=W(wc[0]+Math.cos(a)*r,y,wr+4+Math.sin(a)*r);i?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]);}g.stroke();};
          ring(41,wr,'#3f7cc0',2.4);for(let i=0;i<8;i++){const a=ang+i/8*Math.PI*2,p=W(wc[0],41,wr+4),q=W(wc[0]+Math.cos(a)*wr,41,wr+4+Math.sin(a)*wr);g.strokeStyle='#7fb3e0';g.lineWidth=.5;g.beginPath();g.moveTo(p[0],p[1]);g.lineTo(q[0],q[1]);g.stroke();}
          for(let i=0;i<24;i++){const a=i/24*Math.PI*2+ang,p=W(wc[0]+Math.cos(a)*wr,41,wr+4+Math.sin(a)*wr),q=W(wc[0]+Math.cos(a)*wr,51,wr+4+Math.sin(a)*wr);g.strokeStyle='#a8cbe4';g.lineWidth=.7;g.beginPath();g.moveTo(p[0],p[1]);g.lineTo(q[0],q[1]);g.stroke();}}},
        {nb:1,b:[wc[0]-wr-4,50,wc[0]+wr+4,52,0,52],d(){const ring=(y,r,c,w)=>{g.strokeStyle=c;g.lineWidth=w;g.beginPath();for(let i=0;i<=40;i++){const a=i/40*Math.PI*2,p=W(wc[0]+Math.cos(a)*r,y,wr+4+Math.sin(a)*r);i?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]);}g.stroke();};ring(51,wr,'#5d9ad8',2.4);}}]});
    // 바스락 터널
    addObj({id:'ctunnel',name:'바스락 터널',slots:[{id:'a',ax:9,ay:14,rx:158,ry:233,face:'right'},{id:'b',ax:14,ay:14,rx:234,ry:233,face:'left'}],
      affs:['a','b'].map(s=>({act:'tunnel',label:'터널 통과하기',sp:C,slot:s,sat:{play:35,curiosity:20},dur:[1,1],pose:'stand',special:'tunnel'})),
      parts:[{b:[168,226,224,240,0,12],d(o){poly([W(168,240,0),W(224,240,0),W(224,242,-1),W(168,242,-1)],'rgba(0,0,0,.12)');
        for(let x=168;x<224;x+=1){const bump=AG.some(a=>a.hidden&&a.obj===o&&Math.abs(a.x-x)<7)?1.4+Math.sin(T*16)*.5:0;const c=Math.floor(x/6)%2?'#c9a8e0':'#d9c2f0';
          const top=W(x,233,11+bump),fr=W(x,240,5),bk=W(x,226,5);g.fillStyle=c;g.beginPath();g.moveTo(bk[0],bk[1]);g.quadraticCurveTo(top[0],top[1]-5-bump,fr[0],fr[1]);g.lineTo(fr[0],fr[1]+5);g.lineTo(fr[0]+1,fr[1]+5);g.quadraticCurveTo(top[0]+1,top[1]-5-bump,bk[0]+1,bk[1]);g.fill();}
        const m=W(224,233,5);g.fillStyle='#9b7ac0';g.beginPath();g.ellipse(m[0],m[1],3.2,5.4,-.45,0,7);g.fill();g.fillStyle='#3a2e4a';g.beginPath();g.ellipse(m[0],m[1],2.2,4.4,-.45,0,7);g.fill();}}]});
    // 급식기 + 분수
    addObj({id:'feeder',name:'자동급식기',slots:[{id:'f',ax:3,ay:2,rx:66-CAT3M.drink_f.nose3[0]*1.2,ry:27,face:'right'}],affs:[{act:'eat',label:'밥 먹기',sp:C,slot:'f',sat:{hunger:70},dur:[4,7],pose:'drink'}],
      parts:[{b:[56,4,76,18,0,22],d(){bx(56,4,76,18,0,22,'#f4f4f2','#dcdcd8','#c8c8c4');bx(58,6,74,16,22,24,'#9fd4f2','#7fb3e0','#6a9ccc');const p=W(66,18,16);P(p[0]-1,p[1],2,1,'#3fae5e');}},
        {b:[60,22,72,32,0,3],bef:inObj(),d(){bowlDraw(66,27,5,3,'#7fb3e0','#a8cfee','#b8703a');}},{nb:1,b:[60,31,72,32,0,3],aft:inObj(),d(){bowlRim(66,27,5,3,'#7fb3e0','#a8cfee');}}]});
    addObj({id:'fountain',name:'분수 정수기',slots:[{id:'f',ax:5,ay:2,rx:94-CAT3M.drink_f.nose3[0]*1.2,ry:25,face:'right'}],affs:[{act:'drink',label:'물 마시기',sp:C,slot:'f',sat:{thirst:70},dur:[3,5],pose:'drink'}],
      parts:[{b:[86,18,102,32,0,8],bef:inObj(),d(){isoEll(95,26,9,0,'rgba(0,0,0,.14)');isoCyl(94,25,7,0,6,'#8fb59a','#b5d1bc');isoEll(94,25,5,6,'#5d9ad8');const p=W(94,25,6);const k=(T*2)%1;P(p[0]-.5,p[1]-4+k*3,1,1,'#cfe9fb');isoCyl(94,25,1.4,6,3,'#b5d1bc','#d5e9dc');}},
        {nb:1,b:[86,31,102,32,0,6],aft:inObj(),d(){bowlRim(94,25,7,6,'#8fb59a','#b5d1bc');}}]});
    // 화장실
    addObj({id:'litter',name:'화장실',slots:[{id:'f',ax:18,ay:16,rx:302,ry:296,lift:4,jump:1,face:'left'}],affs:[{act:'litter',label:'화장실 볼일',sp:C,slot:'f',sat:{comfort:20},dur:[4,7],pose:'sit'}],
      parts:[{b:[288,280,316,312,0,4],d(){isoEll(303,297,18,0,'rgba(0,0,0,.1)');bx(288,280,316,312,0,4,'#7fc4b8','#6ab0a4','#5a9e92');FQ(291,283,313,309,'#e8dcc4',4);for(let i=0;i<14;i++){const p=W(292+hsh(i,1)*20,284+hsh(2,i)*24,4);P(p[0],p[1],1,1,'#d6c6a8');}}},
        {nb:1,b:[288,280,290,312,4,12],d(){bx(288,280,290,312,4,12,'#7fc4b8','#6ab0a4','#5a9e92');}},{nb:1,b:[288,280,316,282,4,12],d(){bx(288,280,316,282,4,12,'#7fc4b8','#6ab0a4','#5a9e92');}},
        {nb:1,b:[314,280,316,312,4,10],d(){bx(314,280,316,312,4,10,'#7fc4b8','#6ab0a4','#5a9e92');}},{nb:1,b:[288,310,316,312,4,10],d(){bx(288,310,316,312,4,10,'#8fd4c8','#7fc4b8','#6ab0a4');}}]});
    // 햇빛 자리 2
    const sun=addObj({id:'sun',name:'햇빛 자리',floor:1,slots:[],affs:[],parts:[{d(){if(isNight())return;g.save();g.globalAlpha=.3;poly([W(4,96),W(4,200),W(72,224),W(72,120)],'#fff6d6');g.restore();motes(W(30,150)[0]-20,W(30,150)[1]-40,50,40,10);}}]});
    [[50,130,3,8],[56,176,3,10]].forEach(([x,y,ax,ay],i)=>{sun.slots.push({id:'s'+i,ax,ay,rx:x,ry:y,face:'right'});sun.affs.push({act:'sun',label:'햇빛에 배 보이고 눕기',sp:C,slot:'s'+i,sat:{comfort:45,energy:20},dur:[14,24],pose:'sprawl',cond:()=>!isNight()});});
    addObj({id:'rug',name:'러그',floor:1,slots:[],affs:[],parts:[{d(){const c=W(176,176);g.fillStyle='#e9d6cf';g.beginPath();g.ellipse(c[0],c[1],60*ISO.k*1.414,60*ISO.k*.707,0,0,7);g.fill();g.strokeStyle='#f6e8e2';g.lineWidth=1.2;g.beginPath();g.ellipse(c[0],c[1],52*ISO.k*1.414,52*ISO.k*.707,0,0,7);g.stroke();}}]});
    addObj({id:'plant',name:'화분',slots:[],affs:[],parts:[{b:[300,8,316,24,0,44],d(){plantDraw(308,16,1.1,'#5c5853');}}]});
    toy2('yarn','털실 공','yarn',140,112,C,'chase');toy2('mouse','쥐돌이','mouse',200,136,C,'chase');toy2('mouse2','쥐돌이','mouse',120,264,C,'chase');toy2('yarn2','털실 공','yarn',250,170,C,'chase');
    const PAL=(B,Z,E,K,Cc,M,st,N)=>{const L=shade(B,.18),Dk=shade(B,-.15),Me=M||B;return{B,L,D:Dk,Z,z:shade(Z,-.1),M:Me,m:shade(Me,-.18),P:'#e7a0a8',E,C:Cc,c:shade(Cc,-.25),F:Z,f:shade(Z,-.12),N:N||'#e7a0a8',K,S:st||B,s:st?shade(st,.12):L,T:st?shade(st,-.12):Dk};};
    const CS=[['나비',PAL('#2e2e36','#3a3a44','#f2c94c','#121216','#c4473a',0,0,'#8a5a64')],['치즈',PAL('#e8a04a','#f6e0bf','#3fae5e','#4a2a14','#3f7cc0',0,'#c47a2c')],
      ['우유',PAL('#efe3cf','#f6efe2','#4a8ad8','#3a2a20','#e86a92','#6b4a36')],['까미',PAL('#8a8f99','#c9ccd2','#e8c84a','#2a2a30','#5aa36b',0,'#5e636c')],
      ['흰둥',PAL('#fbfaf6','#ffffff','#4a8ad8','#5a5a60','#e04a3a')],['고등어',PAL('#8a7a64','#d6ccb8','#9ac04a','#2a241c','#f2c94c',0,'#4e4232')],
      ['러블',PAL('#7a8aa0','#8a9ab0','#5ac08a','#2a3040','#e86a92')],['크림',PAL('#f4dcb4','#fff4e0','#e8a04a','#6a4a2a','#5aa36b',0,'#e2c08c')],
      ['턱시',PAL('#26262c','#f4f4f0','#8ad04a','#0e0e12','#3f7cc0',0,0,'#8a5a64')],['삼색',PAL('#f6f2ea','#ffffff','#e8b04a','#3a2a20','#9b7ac0','#2e2e36','#e8a04a')]];
    const START=[[6,9],[11,6],[14,10],[9,13],[4,13],[12,12],[15,5],[7,4],[10,16],[17,10]];
    CS.forEach(([n,pal],i)=>addAgent({id:'cat'+i,name:n,sp:'cat',agentId:'term-'+(i+1),x:tc(START[i][0]),y:tc(START[i][1]),c:{pal}}));
  },
  room(){
    const G=GW,night=isNight();
    shell({cap:'#f6f0e4',L:'#d7bfbb',R:'#ebe0cd',bL:'#eadbd6',bR:'#f6efe3',edgeL:'#ece2d0',edgeR:'#d9cbb3',floor:'#f8f2e5'});
    for(let h=8;h<WH;h+=8){g.globalAlpha=.05;LQ(0,G,h,h+1,'#000');g.globalAlpha=1;}
    const sky=night?'#1e2a4d':'#a9d6ea',sky2=night?'#26315a':'#c9e6f3';
    LQ(94,202,22,54,'#f7f2e8');LQ(97,199,25,51,sky);LQ(97,199,25,34,sky2);LQ(147,149,25,51,'#f7f2e8');LQ(97,199,37,38,'#f7f2e8');
    if(!night){LQ(150,170,27,32,'#8fc485');LQ(104,124,26,30,'#9fcc92');for(let i=0;i<2;i++){const k=((T*.08+i*.5)%1.4);if(k<1){const p=W(0,100+k*96,44-i*6+Math.sin(T*5+i));const wg=Math.floor(T*8+i)%2;P(p[0],p[1],1,1,'#3a3a3a');P(p[0]-1,p[1]-wg,1,1,'#3a3a3a');P(p[0]+1,p[1]-wg,1,1,'#3a3a3a');}}}
    else for(let i=0;i<6;i++){const p=W(0,104+i*16,46-i%2*5);P(p[0],p[1],1,1,'#f4f1d0');}
    LQ(90,206,48,55,'#f4ede1');for(let j=91;j<206;j+=3)LQ(j,j+1,48,55,'#e2d6c3');
    const sw=Math.sin(T*.8)*.8;LQ(92,102+sw,24,48,'#f4ede1');LQ(194-sw,204,24,48,'#f4ede1');
    RQ(110,206,28,54,'#ffffff');RQ(113,203,31,51,sky);RQ(113,203,31,38,sky2);RQ(157,159,31,51,'#ffffff');
    if(!night){RQ(170,190,32,37,'#8fc485');}else{for(let i=0;i<4;i++){const p=W(120+i*20,0,44-i%2*5);P(p[0],p[1],1,1,'#f4f1d0');}}
    RQ(226,250,24,50,'#c9a274');RQ(228,248,26,48,'#f2dcc8');RQ(233,243,28,34,'#e8a0a8');RQ(236,240,34,44,'#5aa878');
    RQ(270,290,30,46,'#f6efe3');RQ(271,289,31,45,'#ffffff');RQ(274,286,33,42,'#e8a04a');RQ(274,280,33,42,'#f4ede2');
    floorAO();
  },
  lights(){const L=[];for(const[x,y,r]of[[0,150,70],[160,0,50],[176,176,90]]){const p=W(x,y,30);L.push([p[0],p[1],r,x===176?'rgba(255,200,130,.22)':'rgba(150,180,255,.22)']);}return L;}
}

};

/* ---------- 캐릭터 ---------- */
const DECAY={human:{energy:.45,fun:.6,work:.9,social:.45},dog:{energy:.5,play:1,social:.6,thirst:.5,hunger:.4,comfort:.3},cat:{energy:.55,play:.6,comfort:.6,thirst:.3,hunger:.35,curiosity:.7}};
const SPEED={human:30,dog:42,cat:26};
const FORCE={
  human:{running:['work'],failed:['work'],queued:['coffee','snack','cooler','print','water','read','sit']},
  dog:{running:['fetch','pit','tug','slide','tunnel','hop'],failed:['bed'],queued:['toy','sun','sofa','chew']},
  cat:{running:['chase','scratch','wheel','tunnel'],failed:['bed'],queued:['watch','perch','shelf']}};
function addAgent(o){
  Object.assign(o,{state:'idle',timer:R(.2,1.5),path:[],goal:null,slot:null,obj:null,aff:null,face:'down',dir:1,animT:R(0,5),recent:[],fail:{},bubble:null,status:null,task:null,pose:'stand',jumpY:0,next:false,carry:null,blink:R(2,5)});
  o.needs={};for(const k in DECAY[o.sp])o.needs[k]=R(30,85);
  AG.push(o);return o;
}
const forcedList=a=>(a.force&&a.force[a.status])||(FORCE[a.sp]||{})[a.status];
const isForced=a=>!!forcedList(a);
const isBusy=b=>!!b.status&&b.status!=='success';
const tileOf=a=>nearestFree(Math.floor(a.x/16),Math.floor(a.y/16));
function applySat(a,sat,f){for(const k in sat)if(k in a.needs)a.needs[k]=clamp(a.needs[k]+sat[k]*f,0,100);}
function refreshMovable(o){if(!o.movable)return;const s=o.slots[0],t=nearestFree(Math.floor(o.pos.x/16),Math.floor(o.pos.y/16));s.ax=t.x;s.ay=t.y;s.rx=o.pos.x;s.ry=o.pos.y+1;}
function dropCarry(a){const o=a.carry;if(o&&o.st.carrier===a){o.st.carrier=null;o.pos.x=clamp(a.x+a.dir*5,8,COLS*16-8);o.pos.y=clamp(a.y-a.dir*5,8,ROWS*16-8);}a.carry=null;}
function release(a){if(a.slot&&a.slot.res===a)a.slot.res=null;dropCarry(a);a.slot=null;a.obj=null;a.aff=null;}
function forcedOk(a,o,af){const L=forcedList(a);if(!L)return true;if(!L.includes(af.act))return false;if(af.act==='work'&&a.home)return o.id===a.home;return true;}
function decide(a){
  release(a);a.goal=null;
  if(a.cheer){a.cheer=false;a.state='cheer';a.timer=2.6;a.pose=a.sp==='human'?'cheer':'stand';a.face='down';return;}
  if(a.status==='waiting_input'){a.state='alert';a.pose=a.sp==='human'?'wave':'stand';a.face='down';return;}
  const forced=isForced(a),t0=tileOf(a),C=[];
  for(const o of OBJ){
    refreshMovable(o);
    if(o.st.carrier||o.st.moving)continue;
    if((a.fail[o.id]||0)>T)continue;
    for(const af of o.affs){
      if(!af.sp.includes(a.sp))continue;
      if(af.cond&&!af.cond())continue;
      if(forced&&!forcedOk(a,o,af))continue;
      const s=slotOf(o,af.slot);
      if(s.res&&s.res!==a){if(forced&&!isForced(s.res)&&!af.pair)interrupt(s.res);continue;}
      let sc;
      if(forced)sc=100+R(0,20);
      else{
        sc=0;
        for(const k in af.sat){if(!(k in a.needs))continue;const v=af.sat[k],d=(100-a.needs[k])/100;sc+=v>0?v*(.25+d*d*1.8):v*.4;}
        sc-=Math.hypot(s.ax-t0.x,s.ay-t0.y)*.5;
        if(a.recent[0]===o.id)sc-=25;else if(a.recent.includes(o.id))sc-=10;
        if(o.id===a.home)sc+=6;
        sc+=R(0,6);
      }
      if(af.pair){
        const p=pairSlot(o,s);
        if(p.res&&p.res.state==='wait')sc+=45;
        else if(p.res)continue;
        else{const psp=o.affs.find(x=>x.slot===p.id).sp;if(!AG.some(b=>b!==a&&psp.includes(b.sp)&&!isBusy(b)))continue;}
      }
      C.push({o,af,s,sc});
    }
  }
  if(!forced)C.push({wander:1,sc:R(6,16)});
  C.sort((p,q)=>q.sc-p.sc);
  const top=C.slice(0,3).filter(c=>c.sc>0);
  if(!top.length){a.state='idle';a.timer=1;return;}
  let ch=top[0];
  if(!forced){let r=Math.random()*top.reduce((s,c)=>s+c.sc,0);for(const c of top){r-=c.sc;if(r<=0){ch=c;break;}}}
  if(ch.wander)return wander(a,t0);
  const path=astar(t0.x,t0.y,ch.s.ax,ch.s.ay);
  if(!path){a.fail[ch.o.id]=T+8;a.state='idle';a.timer=.5;return;}
  ch.s.res=a;a.slot=ch.s;a.obj=ch.o;a.aff=ch.af;a.goal='use';a.path=path;a.state='walk';a.pose='walk';
}
/* ai-office: start already busy — sit each character straight into a free slot
   (a different object each where possible) instead of standing mid-room.
   Runs on the first frame, after the caller has posted terminal statuses. */
function seedAgent(a){
  a.seed=false;a.seedT=T;
  const forced=isForced(a),C=[];
  for(const o of OBJ){
    refreshMovable(o);
    if(o.st.carrier||o.st.moving)continue;
    const taken=o.slots.some(x=>x.res);
    for(const af of o.affs){
      if(!af.sp.includes(a.sp)||af.special||af.pair)continue;
      if(af.cond&&!af.cond())continue;
      if(forced&&!forcedOk(a,o,af))continue;
      const sl=slotOf(o,af.slot);if(sl.res)continue;
      let sc=forced?100:0;
      if(!forced){for(const k in af.sat){if(!(k in a.needs))continue;const v=af.sat[k],d=(100-a.needs[k])/100;sc+=v>0?v*(.25+d*d*1.8):v*.4;}}
      if(o.id===a.home)sc+=6;
      sc+=R(0,12)-(taken?200:0);
      C.push({o,af,sl,sc});
    }
  }
  if(!C.length)return;
  C.sort((p,q)=>q.sc-p.sc);
  const{o,af,sl}=C[0];
  if(a.status==='waiting_input'){a.x=tc(sl.ax);a.y=tc(sl.ay);decide(a);return;}
  seat(a,o,af,sl,true);
}
function seat(a,o,af,sl,shorten){
  a.x=sl.rx;a.y=sl.ry;sl.res=a;a.slot=sl;a.obj=o;a.aff=af;a.goal='use';a.path=[];
  startLoop(a);
  if(shorten&&a.state==='loop'&&a.loopDur<900){a.timer=a.loopDur*R(.3,1);}
}
/* ai-office: objects marked startPin (the cat wheel) always start occupied:
   a working character if one fits, else one without a terminal. Full first turn. */
function seedPinned(){
  for(const o of OBJ){if(!o.startPin)continue;
    for(const af of o.affs){if(af.special||af.pair)continue;const sl=slotOf(o,af.slot);if(sl.res)continue;
      const fits=AG.filter(a=>a.seed&&af.sp.includes(a.sp)&&a.status!=='waiting_input'&&forcedOk(a,o,af));
      const a=fits.find(x=>x.status==='running')||fits.find(x=>!x.status);
      if(!a)continue;
      a.seed=false;a.seedT=T;seat(a,o,af,sl,false);}}
}
function wander(a,t0){
  const t=randomFreeNear(t0.x,t0.y,2,6),p=t&&astar(t0.x,t0.y,t.x,t.y);
  if(!p){a.state='idle';a.timer=1;return;}
  a.goal='wander';a.path=p;a.state='walk';a.pose='walk';
}
function stepPath(a,dt){
  if(!a.path.length)return true;
  const n=a.path[0],gx=tc(n.x),gy=tc(n.y),dx=gx-a.x,dy=gy-a.y,d=Math.hypot(dx,dy);
  const step=SPEED[a.sp]*(a.goal==='carry'||a.goal==='chase'?1.6:1)*dt;
  if(d>.01){if(ISO){const sx=dx-dy;if(Math.abs(dx+dy)>.01)a.up=(dx+dy)<0;if(Math.abs(sx)>.01){a.dir=sx>0?1:-1;a.face=sx>0?'right':'left';}}else if(Math.abs(dx)>Math.abs(dy)*.6){a.face=dx>0?'right':'left';a.dir=dx>0?1:-1;}else a.face=dy>0?'down':'up';}
  if(d<=step){a.x=gx;a.y=gy;a.path.shift();return!a.path.length;}
  a.x+=dx/d*step;a.y+=dy/d*step;return false;
}
function arrive(a){
  if(a.goal==='wander'){a.state='idle';a.pose='stand';a.timer=R(1,3);a.goal=null;return;}
  if(a.goal==='use'){a.state='enter';a.enterDur=a.timer=(a.slot&&a.slot.enterT)||ENTER;a.from={x:a.x,y:a.y};a.pose=a.slot&&a.slot.climb?'walk':'stand';return;}
  if(a.goal==='carry'){applySat(a,a.aff.sat,1);a.bubble={t:2.2,txt:'♥'};finish(a);return;}
  if(a.goal==='chase'){a.goal='use';a.pose='pounce';a.kick=R(.8,1.5);if(a.timer>0)a.state='loop';else finish(a);return;}
}
function startLoop(a){
  a.jumpY=0;const s=a.slot,af=a.aff;a.lift=s.lift||0;
  a.face=s.face;if(s.face==='left')a.dir=-1;if(s.face==='right')a.dir=1;
  a.pose=af.pose;
  if(af.special==='fetch'){
    const toy=a.obj;toy.st.carrier=a;a.carry=toy;
    const t0=tileOf(a),t=randomFreeNear(t0.x,t0.y,3,7),p=t&&astar(t0.x,t0.y,t.x,t.y);
    if(!p){toy.st.carrier=null;a.carry=null;return finish(a);}
    a.path=p;a.goal='carry';a.state='walk';a.pose='walk';return;
  }
  if(af.special==='tunnel'||af.special==='hop'){
    const o2=pairSlot(a.obj,s);a.tun={fx:s.rx,fy:s.ry,tx:o2.rx,ty:o2.ry,ex:tc(o2.ax),ey:tc(o2.ay),hop:af.special==='hop'};
    a.hidden=!a.tun.hop;a.dir=(o2.rx-o2.ry)>(s.rx-s.ry)?1:-1;a.state='loop';a.pose=a.tun.hop?'walk':'stand';a.loopDur=a.timer=Math.max(.6,Math.hypot(o2.rx-s.rx,o2.ry-s.ry)/(a.tun.hop?40:34));return;
  }
  if(af.pair){
    const p=pairSlot(a.obj,s).res;
    if(p&&p.state==='wait'){const d=R(...af.dur);for(const x of[a,p]){x.state='loop';x.timer=d;x.loopDur=d;x.pose=x.aff.pose;}return;}
    a.state='wait';a.timer=14;a.pose='stand';return;
  }
  const forced=isForced(a);
  if(forced&&a.sp==='human'&&a.status==='failed')a.pose='frustrated';
  const d=forced?999:R(...af.dur);
  a.state='loop';a.timer=d;a.loopDur=d;
  if(af.special==='chase')a.kick=R(.4,.9);
}
function kickToy(a){
  const y=a.obj,t0=nearestFree(Math.floor(y.pos.x/16),Math.floor(y.pos.y/16)),t=randomFreeNear(t0.x,t0.y,2,4);
  a.kick=R(.8,1.5);if(!t)return;
  const ct=tileOf(a),p=astar(ct.x,ct.y,t.x,t.y);if(!p)return;
  y.st.moving={fx:y.pos.x,fy:y.pos.y,tx:tc(t.x),ty:tc(t.y)+4,k:0};
  a.path=p;a.goal='chase';a.state='walk';a.pose='walk';
}
function beginExit(a){
  if(!a.slot||(a.aff&&a.aff.special))return finish(a);
  a.exitDur=a.slot.exitT||EXIT;a.state='exit';a.timer=a.exitDur;a.from={x:a.x,y:a.y};a.pose=a.slot.slide?'walk':'stand';
}
function finish(a){
  a.hidden=false;if(a.tun){a.x=a.tun.ex;a.y=a.tun.ey;}a.tun=null;
  const id=a.obj&&a.obj.id;if(id){a.recent.unshift(id);if(a.recent.length>3)a.recent.length=3;}
  release(a);a.jumpY=0;a.lift=0;a.state='idle';a.pose='stand';a.goal=null;a.path=[];
  a.timer=a.next?0:R(.8,2.5);a.next=false;
}
function interrupt(a){
  if(a.state==='loop'||a.state==='enter'||a.state==='wait'){a.next=true;return beginExit(a);}
  if(a.state==='exit'){a.next=true;return;}
  if(a.state==='walk'){release(a);a.path=[];a.goal=null;}
  a.state='idle';a.timer=0;a.pose='stand';a.jumpY=0;a.lift=0;
}
function updateAgent(a,dt){
  if(a.frozen){a.animT+=dt;a.blink-=dt;if(a.blink<-.15)a.blink=R(2,5);return;}
  a.animT+=dt;a.blink-=dt;if(a.blink<-.15)a.blink=R(2,5);
  for(const k in a.needs)a.needs[k]=clamp(a.needs[k]-DECAY[a.sp][k]*dt,0,100);
  if(a.bubble){a.bubble.t-=dt;if(a.bubble.t<=0)a.bubble=null;}
  switch(a.state){
    case'idle':a.timer-=dt;if(a.timer<=0)decide(a);break;
    case'walk':if(a.goal==='chase')a.timer-=dt;if(stepPath(a,dt))arrive(a);break;
    case'enter':{a.timer-=dt;const k=clamp(1-a.timer/(a.enterDur||ENTER),0,1),s=a.slot;
      a.x=lerp(a.from.x,s.rx,k);a.y=lerp(a.from.y,s.ry,k);
      if(s.climb){const[yt,yb,H,n]=s.climb,t=clamp((yb-a.y)/(yb-yt),0,1);a.lift=H*Math.ceil(t*n-1e-6)/n;a.jumpY=-Math.abs(Math.sin(k*Math.PI*n))*1.2;}
      else{a.lift=(s.lift||0)*k;a.jumpY=s.jump&&a.sp!=='human'?-Math.sin(k*Math.PI)*(12+(s.lift||0)*.3):0;}
      {const ddx=ISO?(s.rx-a.from.x)-(s.ry-a.from.y):(s.rx-a.from.x);if(Math.abs(ddx)>1)a.dir=ddx>0?1:-1;}
      if(a.timer<=0)startLoop(a);break;}
    case'wait':{a.timer-=dt;const p=pairSlot(a.obj,a.slot).res;a.face=a.slot.face;if(a.timer<=0||(!p&&a.timer<10))beginExit(a);break;}
    case'loop':{
      a.timer-=dt;const af=a.aff;
      applySat(a,af.sat,dt/(a.loopDur<900?a.loopDur:20));
      if(af.special==='tunnel'||af.special==='hop'){const k=clamp(1-a.timer/a.loopDur,0,1);a.x=lerp(a.tun.fx,a.tun.tx,k);a.y=lerp(a.tun.fy,a.tun.ty,k);a.jumpY=a.tun.hop?-Math.sin(k*Math.PI)*18:0;if(a.timer<=0){a.jumpY=0;finish(a);a.bubble={t:1.4,txt:'♪'};}break;}
      if(af.pose==='wheel')a.jumpY=a.sp==='cat'?-catRunLift(a):-Math.abs(Math.sin(a.animT*Math.PI*4))*2.4;
      if(a.obj&&a.obj.mark){a.mk=(a.mk||0)-dt;if(a.mk<=0){a.mk=.35;a.obj.mark(a.obj);}}
      if(af.special==='chase'){a.kick-=dt;if(a.kick<=0&&a.timer>.5)kickToy(a);}
      if(af.pair){const p=pairSlot(a.obj,a.slot).res;if(!p||p.state!=='loop')a.timer=Math.min(a.timer,0);if(af.emote&&Math.random()<dt*.3)a.bubble={t:1.2,txt:af.emote};}
      if(a.state==='loop'&&a.timer<=0)beginExit(a);
      break;}
    case'exit':{a.timer-=dt;const k=clamp(1-a.timer/(a.exitDur||EXIT),0,1),s=a.slot;
      const exx=tc(s.ex!=null?s.ex:s.ax),exy=tc(s.ey!=null?s.ey:s.ay);a.x=lerp(a.from.x,exx,k);a.y=lerp(a.from.y,exy,k);a.lift=s.ramp?(a.x<s.ramp[0]?s.ramp[2]:s.ramp[2]*clamp(1-(a.x-s.ramp[0])/(s.ramp[1]-s.ramp[0]),0,1)):(s.lift||0)*(1-k);a.jumpY=s.jump&&!s.slide&&a.sp!=='human'?-Math.sin(k*Math.PI)*8:0;if(s.slide)a.dir=1;
      if(a.timer<=0){a.x=exx;a.y=exy;finish(a);}break;}
    case'cheer':a.timer-=dt;a.jumpY=a.sp==='human'?0:-Math.abs(Math.sin(a.animT*8))*4;if(a.timer<=0){a.state='idle';a.timer=.3;a.pose='stand';a.jumpY=0;}break;
    case'alert':break;
  }
}
function updateMovables(dt){
  for(const o of OBJ){const m=o.st.moving;if(!m)continue;
    m.k=Math.min(1,m.k+dt*2.2);const e=1-(1-m.k)**3;
    o.pos.x=lerp(m.fx,m.tx,e);o.pos.y=lerp(m.fy,m.ty,e);if(m.k>=1)o.st.moving=null;}
}

/* ---------- 터미널 상태 ---------- */
const STLBL={queued:'대기',running:'실행 중',waiting_input:'입력 필요',success:'완료',failed:'실패'};
/* ai-office: same meaning as the app's status dots — working amber, waiting red, done green */
const STCOL={queued:'#8a7a6c',running:'#f59e0b',waiting_input:'#ef4444',success:'#10b981',failed:'#c4473a'};
function setStatus(a,st,task){
  const prev=a.status;a.status=st||null;
  if(task)a.task=Object.assign(a.task||{},task);
  if(!a.status)a.task=null;
  if(a.home&&O[a.home])O[a.home].st.err=a.status==='failed';
  if(a.status==='success')a.cheer=true;
  if(a.status==='failed')a.bubble={t:4,txt:'✕',bad:1};
  if(a.status===prev)return;
  /* ai-office: statuses can arrive just after the start placement — re-seat
     instead of making a character get up and walk on the first second */
  if(a.seed)return;
  if(a.seedT!=null&&T-a.seedT<1.5){a.seedT=null;release(a);a.hidden=false;a.lift=0;a.jumpY=0;a.state='idle';a.pose='stand';a.path=[];a.seed=true;return;}
  interrupt(a);
}
function demoTick(a,dt){
  a.dT-=dt;
  if(a.status==='running'&&a.task){const t=a.task;t.progress=clamp(t.base+(1-t.base)*(1-a.dT/t.total),0,1);}
  if(a.dT>0)return;
  switch(a.status){
    case null:setStatus(a,'queued',{title:pick(NAMES_T),progress:0,base:0});a.dT=R(3,5);break;
    case'queued':a.task.total=R(14,22);a.task.base=0;setStatus(a,'running');a.dT=a.task.total;break;
    case'running':{const r=Math.random();
      if(r<.62){a.task.progress=1;setStatus(a,'success');a.dT=5;}
      else if(r<.82){setStatus(a,'failed');a.dT=7;}
      else{setStatus(a,'waiting_input');a.dT=6;}break;}
    case'waiting_input':a.task.base=a.task.progress;a.task.total=R(5,9);setStatus(a,'running');a.dT=a.task.total;break;
    default:setStatus(a,null);a.dT=R(6,12);
  }
}

/* ---------- 스프라이트 ---------- */
function outlined(fn){OUT='#2a1f1a';g.save();for(const[dx,dy]of[[1,0],[-1,0],[0,1],[0,-1]]){g.translate(dx,dy);fn();g.translate(-dx,-dy);}g.restore();OUT=null;fn();}
function drawHuman(a){
  const c=a.c,x=Math.round(a.x),y=Math.round(a.y+a.jumpY),ph=Math.floor(a.animT*7)%2,ps=a.pose,f=a.face;
  const sk=c.skin,hr=c.hair,sh=c.shirt,pn=c.pants,shD=shade(sh,-.2),shL=shade(sh,.2),hrL=shade(hr,.3),skD=shade(sk,-.12),eye=a.blink<0?skD:'#2a2220';
  const head=(hx,hy,face)=>{P(hx-3,hy,7,6,sk);P(hx-3,hy+5,7,1,skD);
    if(face==='up'){P(hx-3,hy-1,7,6,hr);P(hx-2,hy-1,3,1,hrL);if(c.long)P(hx-3,hy+5,7,4,hr);}
    else if(face==='left'){P(hx-3,hy-1,7,3,hr);P(hx+1,hy,3,4,hr);P(hx-2,hy-1,3,1,hrL);if(c.long)P(hx+1,hy+3,3,5,hr);P(hx-2,hy+3,1,1,eye);P(hx-3,hy+4,1,1,'#f0a8a0');if(c.glasses)P(hx-3,hy+3,3,1,'#2a2a30');}
    else if(face==='right'){P(hx-3,hy-1,7,3,hr);P(hx-3,hy,3,4,hr);P(hx,hy-1,3,1,hrL);if(c.long)P(hx-3,hy+3,3,5,hr);P(hx+2,hy+3,1,1,eye);P(hx+3,hy+4,1,1,'#f0a8a0');if(c.glasses)P(hx+1,hy+3,3,1,'#2a2a30');}
    else{P(hx-3,hy-1,7,3,hr);P(hx-2,hy-1,3,1,hrL);if(c.long){P(hx-4,hy,2,8,hr);P(hx+3,hy,2,8,hr);}P(hx-2,hy+3,1,1,eye);P(hx+2,hy+3,1,1,eye);P(hx-3,hy+4,1,1,'#f0a8a0');P(hx+3,hy+4,1,1,'#f0a8a0');
      if(c.glasses){P(hx-3,hy+3,3,1,'#2a2a30');P(hx+1,hy+3,3,1,'#2a2a30');}}};
  if(ps==='type'||ps==='frustrated'){
    P(x-4,y-14,9,9,sh);P(x-4,y-14,9,1,shL);P(x-4,y-7,9,2,shD);
    if(ps==='type'){const a1=ph?1:0,a2=ph?0:1;P(x-6,y-19+a1,2,8,shD);P(x+5,y-19+a2,2,8,shD);P(x-6,y-20+a1,2,1,sk);P(x+5,y-20+a2,2,1,sk);}
    else{P(x-6,y-22,2,8,shD);P(x+5,y-22,2,8,shD);}
    head(x,y-20,'up');return;
  }
  if(ps==='sitsofa'){
    P(x-4,y-14,9,8,sh);P(x-4,y-14,9,1,shL);P(x-4,y-8,9,1,shD);P(x-1,y-14,3,1,sk);P(x-6,y-13,2,5,shD);P(x+5,y-13,2,5,shD);P(x-6,y-8,2,1,sk);P(x+5,y-8,2,1,sk);
    P(x-3,y-6,3,4,pn);P(x+1,y-6,3,4,pn);P(x-3,y-2,3,1,'#2a2a2a');P(x+1,y-2,3,1,'#2a2a2a');
    head(x,y-20,'down');return;
  }
  const walk=ps==='walk',X=x,l1=walk&&ph?1:0,l2=walk&&!ph?1:0;
  P(x-3,y-5,3,4-l1,pn);P(x-3,y-1-l1,3,1,'#2a2422');P(x+1,y-5,3,4-l2,pn);P(x+1,y-1-l2,3,1,'#2a2422');P(x-3,y-5,7,1,shade(pn,-.2));
  P(X-4,y-12,9,7,sh);P(X-4,y-12,9,1,shL);P(X-4,y-6,9,1,shD);if(f==='down')P(X-1,y-12,3,1,sk);
  const la=walk?(ph?1:-1):0,ra=-la;
  if(ps==='cheer'){P(X-6,y-19,2,7,shD);P(X+5,y-19,2,7,shD);P(X-6,y-20,2,1,sk);P(X+5,y-20,2,1,sk);}
  else if(ps==='wave'){P(X-6,y-11,2,5,shD);P(X+5,y-19+(ph?1:0),2,7,shD);P(X+5,y-20+(ph?1:0),2,1,sk);}
  else if(ps==='write'){P(X-6,y-11,2,5,shD);P(X+5,y-17+(ph?1:0),2,6,shD);P(X+5,y-18+(ph?1:0),2,1,sk);}
  else if(ps==='water'){P(X-6,y-11,2,5,shD);P(X+5,y-12,2,4,shD);P(X+6,y-15,4,3,'#6aa0c8');P(X+9,y-16,2,1,'#6aa0c8');if(ph){P(X+11,y-13,1,1,'#8fc8f0');P(X+12,y-11,1,1,'#8fc8f0');}}
  else if(ps==='read'){P(X-6,y-11,2,4,shD);P(X+5,y-11,2,4,shD);P(X-4,y-10,9,4,'#c4473a');P(X-3,y-10,7,1,'#f4efe2');P(X,y-10,1,4,'#9c3028');}
  else if(ps==='chat'){P(X-6,y-11,2,5,shD);const up=Math.floor(a.animT*2.5)%3===0;P(X+5,y-(up?15:11),2,5,shD);P(X+5,y-(up?16:6),2,1,sk);}
  else{P(X-6,y-11+la,2,5,shD);P(X+5,y-11+ra,2,5,shD);P(X-6,y-6+la,2,1,sk);P(X+5,y-6+ra,2,1,sk);}
  head(X,y-18,f);
}
function drawDog(a){
  const c=a.c,x=Math.round(a.x),y=Math.round(a.y+a.jumpY),s=a.dir,t=a.animT,ph=Math.floor(t*9)%2,ps=a.pose,ear=c.ear||c.dark,bD=shade(c.body,-.12),eye=a.blink<0?c.dark:'#2a1f1a';
  const Q=(dx,dy,w,h,col)=>P(s>0?x+dx:x-dx-w,y+dy,w,h,col);
  if(ps==='sleep'){const br=Math.floor(t*1.2)%2;Q(-5,-6+br,10,6-br,c.body);Q(-5,-1,10,1,bD);Q(-4,-7+br,8,1,c.body);if(c.spot)Q(-3,-5+br,3,2,c.spot);if(c.chest)Q(1,-3,2,2,c.chest);Q(1,-8,5,5,c.body);Q(1,-8,2,4,ear);Q(4,-6,2,1,'#3a2a20');Q(5,-5,1,1,'#2a1f1a');Q(-6,-3,2,2,c.body);Q(-5,-2,3,1,shade(c.body,-.2));if(c.collar)Q(0,-5,1,3,c.collar);return;}
  const wag=Math.floor(t*(ps==='tug'||ps==='walk'||ps==='chew'||a.carry||a.state==='cheer'?14:5))%2;
  if(ps==='chew'){Q(-6,-5,12,5,c.body);Q(-6,-1,12,1,c.dark);if(c.spot)Q(-3,-5,3,2,c.spot);Q(3,-10,6,5,c.body);Q(3,-10,2,5,ear);Q(8,-8,2,3,c.body);Q(9,-8,1,1,'#2a1f1a');Q(6,-9,1,1,eye);Q(8,-5+ph,5,2,'#f4efe2');Q(9,-5+ph,1,1,'#d9cfbd');if(c.collar)Q(2,-8,1,4,c.collar);Q(-9,-4+wag,3,2,c.body);return;}
  const walk=ps==='walk',L=on=>walk&&on?2:3,b=ps==='pit'?(ph?-2:0):0;
  if(ps!=='pit'){Q(-5,-3,2,L(ph),c.dark);Q(-2,-3,2,L(!ph),c.dark);Q(2,-3,2,ps==='dig'?(ph?1:3):L(!ph),c.dark);Q(4,-3,2,ps==='dig'?(ph?3:1):L(ph),c.dark);}
  Q(-5,-8+b,11,5,c.body);Q(-5,-8+b,11,1,shade(c.body,.15));Q(-5,-4+b,11,1,c.dark);if(c.spot){Q(-3,-7+b,3,2,c.spot);Q(1,-6+b,2,2,c.spot);}if(c.chest)Q(3,-6+b,3,2,c.chest);
  Q(-8,-10+wag+b,3,2,c.body);Q(-7,-9+wag+b,2,2,c.body);Q(-9,-11+wag+b,1,1,c.body);
  const hy=(ps==='drink'||ps==='dig'?-7:-12)+b,pull=ps==='tug'&&ph?-1:0;
  Q(4+pull,hy,6,5,c.body);Q(4+pull,hy,6,1,shade(c.body,.15));Q(9+pull,hy+2,2,3,c.body);Q(10+pull,hy+2,1,1,'#2a1f1a');Q(7+pull,hy+1,1,1,eye);Q(4+pull,hy,2,5,ear);Q(4+pull,hy+4,1,2,ear);
  if(c.collar){Q(3+pull,hy+3,1,4,c.collar);Q(3+pull,hy+6,1,1,'#f2c94c');}
  if((walk||a.state==='cheer'||ps==='tug')&&!a.carry)Q(9+pull,hy+5,1,1,'#e86a7a');
  if(a.carry)Q(10,hy+3,3,3,a.carry.color);
  if(ps==='dig'){const k=(t*3)%1;Q(-9-k*6,-6-Math.sin(k*Math.PI)*6,1,1,'#c9a86a');Q(-7-k*4,-4-Math.sin(k*Math.PI)*4,1,1,'#b08850');}
}
function drawCat(a){
  const c=a.c,x=Math.round(a.x),y=Math.round(a.y+a.jumpY),s=a.dir,t=a.animT,ph=Math.floor(t*8)%2,ps=a.pose,eye=a.blink<0?c.dark:(c.eye||'#3fae5e'),sock=c.sock||c.dark,tip=c.patch||c.body;
  const Q=(dx,dy,w,h,col)=>P(s>0?x+dx:x-dx-w,y+dy,w,h,col);
  if(ps==='watch'){
    const sw=Math.round(Math.sin(t*2.5)*1.5);
    P(x-4,y-8,8,8,c.body);P(x-3,y-9,6,1,c.body);P(x-3,y-14,7,5,c.body);P(x-3,y-15,1,1,c.body);P(x+3,y-15,1,1,c.body);P(x-2,y-14,1,1,'#e7a0a8');P(x+2,y-14,1,1,'#e7a0a8');
    if(c.stripe){P(x-1,y-13,1,2,c.dark);P(x+1,y-13,1,2,c.dark);P(x-3,y-6,6,1,c.dark);P(x-3,y-3,6,1,c.dark);}
    if(c.patch)P(x-3,y-14,3,3,c.patch);
    P(x+3,y-1,4,1,c.body);P(x+6+(sw>0?1:0),y-4+sw,1,3,c.body);P(x+6+(sw>0?1:0),y-5+sw,1,1,tip);return;
  }
  if(ps==='sleep'||ps==='loaf'){
    const br=ps==='sleep'?Math.floor(t*1.1)%2:0;
    Q(-4,-5+br,9,5-br,c.body);Q(-3,-6+br,7,1,c.body);Q(-4,-1,9,1,shade(c.body,-.12));if(c.stripe){Q(-1,-5+br,1,2,c.dark);Q(1,-5+br,1,2,c.dark);}if(c.patch)Q(-2,-5+br,3,2,c.patch);
    Q(3,-8,5,4,c.body);Q(3,-9,1,1,c.body);Q(7,-9,1,1,c.body);if(c.stripe)Q(4,-8,3,1,c.dark);
    if(ps==='loaf'){Q(6,-7,1,1,eye);Q(4,-7,1,1,eye);Q(5,-5,1,1,'#e7a0a8');}else{Q(5,-6,2,1,c.dark);Q(4,-6,1,1,c.dark);}
    Q(-5,-1,9,1,c.dark);Q(4,-1,1,1,tip);if(ps==='loaf'){Q(3,-1,2,1,sock);}return;
  }
  if(ps==='sprawl'){const br=Math.floor(t*1.1)%2,lt=c.chest||shade(c.body,.35);
    Q(-6,-4,12,4,c.body);Q(-5,-5+br,10,1,c.body);Q(-4,-2,8,2,lt);Q(-4,-7,1,3,sock);Q(-1,-6,1,2,sock);Q(2,-6,1,2,sock);Q(4,-7,1,3,sock);
    Q(6,-6,5,5,c.body);Q(6,-7,1,1,c.body);Q(10,-7,1,1,c.body);Q(8,-4,2,1,c.dark);Q(10,-3,1,1,'#e7a0a8');if(c.stripe){Q(-2,-4,1,2,c.dark);Q(1,-4,1,2,c.dark);}if(c.patch)Q(-5,-4,3,2,c.patch);
    Q(-9,-2,3,1,c.body);Q(-10,-3,1,1,tip);return;}
  if(ps==='scratch'){
    Q(-2,-11,5,9,c.body);if(c.stripe){Q(-1,-9,3,1,c.dark);Q(-1,-6,3,1,c.dark);}Q(-2,-2,1,2,sock);Q(1,-2,1,2,sock);
    Q(-1,-16,5,5,c.body);Q(-1,-17,1,1,c.body);Q(3,-17,1,1,c.body);Q(2,-14,1,1,eye);Q(4,-13,1,1,'#e7a0a8');
    Q(3,-13+(ph?0:2),3,1,sock);Q(3,-9+(ph?2:0),3,1,sock);Q(-4,-4,2,1,c.body);Q(-5,-7,1,3,c.body);Q(-5,-8,1,1,tip);return;
  }
  if(ps==='drink'){Q(-4,-5,8,4,c.body);Q(-4,-2,8,1,shade(c.body,-.12));Q(4,-5,5,4,c.body);Q(4,-6,1,1,c.body);Q(8,-6,1,1,c.body);Q(-6,-8,1,4,c.body);Q(-6,-9,1,1,tip);Q(-3,-2,1,2,sock);Q(2,-2,1,2,sock);return;}
  const walk=ps==='walk',bob=ps==='pounce'&&ph?1:0,L=on=>walk&&on?1:2;
  Q(-3,-2,1,L(ph),sock);Q(-1,-2,1,L(!ph),sock);Q(2,-2,1,L(!ph),sock);Q(4,-2,1,L(ph),sock);
  Q(-4,-6+bob,9,4,c.body);Q(-4,-6+bob,9,1,shade(c.body,.15));Q(-4,-3+bob,9,1,shade(c.body,-.12));
  if(c.stripe){Q(-2,-6+bob,1,2,c.dark);Q(0,-6+bob,1,2,c.dark);Q(2,-6+bob,1,2,c.dark);}if(c.patch)Q(-3,-6+bob,3,2,c.patch);
  const sw=Math.round(Math.sin(t*3));
  Q(-5,-7,1,2,c.body);Q(-6,-11+sw,1,5,c.body);Q(-7,-12+sw,1,2,c.body);Q(-7,-13+sw,1,1,tip);
  Q(4,-10+bob,5,4,c.body);Q(4,-11+bob,1,1,c.body);Q(8,-11+bob,1,1,c.body);Q(7,-9+bob,1,1,eye);Q(9,-8+bob,1,1,'#e7a0a8');Q(9,-7+bob,1,1,'#f4f1ea');if(c.stripe)Q(5,-10+bob,2,1,c.dark);
  if(ps==='pounce'&&ph)Q(8,-4,3,1,sock);
}
const CATSPR={"sit":["........K.....K...",".......KMK...KMK..","......KMPMKKKMPMK.","......KMPMBBBMPMK.",".....KBBBBBBBBBBBK",".....KBBBDBBBDBBBK",".....KBEWBBBBBEWBK",".....KBeeBBBBBeeBK",".....KBZZBBPBBZZBK","......KZZZZKZZZZK.",".......KKKKKKKKK..",".......KCCCGCCCK..",".......KBBBBZZBK..","..K...KBBBBBZZBK..",".KTK.KBDBBBBZZBK..","KTTK.KBBDBBBZZBK..","KTK..KBBBBBBZZBK..","KTK..KBDBBBBBZBK..","KTTKKKBBBBBBFBFK..",".KTTTTTBBBBBFBFK..","..KKKKKKKKKKKKK..."],"walkA":["................K.....K...","..K............KMK...KMK..",".KTK..........KMPMKKKMPMK.","KTTK..........KMPMBBBMPMK.","KTK..........KBBBBBBBBBBBK","KTK..........KBBBDBBBDBBBK","KTTK.........KBEWBBBBBEWBK",".KTKKKKKKKKKKKBeeBBBBBeeBK",".KTBBBBBBBBBBBBZZBBPBBZZBK","..KBDBBDBBDBBBBZZZZKZZZZK.","..KBDBBDBBDBBBCCCGCCCKKK..","..KBDBBDBBDBBBBKKKKKK.....","..KBBBBBBBBBBBBK..........","..KZZZZZZZZZZZBK.KK.......","...KFFKFFKKKKKFFKFFK......","...KFFKFFK...KFFKFFK......","...KFFKKFFK.KFFKKFFK......","....KK..KK...KK..KK......."],"walkB":["................K.....K...","..K............KMK...KMK..",".KTK..........KMPMKKKMPMK.","KTTK..........KMPMBBBMPMK.","KTK..........KBBBBBBBBBBBK","KTK..........KBBBDBBBDBBBK","KTTK.........KBEWBBBBBEWBK",".KTKKKKKKKKKKKBeeBBBBBeeBK",".KTBBBBBBBBBBBBZZBBPBBZZBK","..KBDBBDBBDBBBBZZZZKZZZZK.","..KBDBBDBBDBBBCCCGCCCKKK..","..KBDBBDBBDBBBBKKKKKK.....","..KBBBBBBBBBBBBK..........","..KZZZZZZZZZZZBKKK........","...KKFFKFFKKKFFKFFK.......","...KFFK.KFFKFFK.KFFK......","...KFFK.KFFKFFK..KFFK.....","....KK...KK.KK....KK......"],"loaf":["..............K.....K...",".............KMK...KMK..","............KMPMKKKMPMK.","............KMPMBBBMPMK.","..KKKKKKKKKKBBBBBBBBBBBK",".KBBBBBBBBBBBBBDBBBDBBBK",".KBDBBDBBDBBBEWBBBBBEWBK",".KBDBBDBBDBBBeeBBBBBeeBK",".KBDBBDBBDBBBZZBBPBBZZBK",".KBBBBBBBBBBBZZZZKZZZZK.","KTTTTTTTTTTTCCCGCCCKKK..",".KKKKKKKKKKKKKFFKKFFK...","..............KK..KK...."],"sleep":[".............K.....K...",".....KKKKKKKKMK...KMK..","....KBBBBBBBMPMKKKMPMK.","...KBBDBBDBBMPMBBBMPMK.","..KBBBBBBBBBBBBBBBBBBBK","..KBDBBDBBDBBBDBBBDBBBK","..KBBBBBBBBBBBBBBBBBBBK",".KKBBBBBBBBBYYBBBBBYYBK","KTTTTTTTTTTTTZBBPBBZZBK",".KKKKKKKKKKKZZZZKZZZZK.","............KKKKKKKKK.."],"sprawl":[".................K.....K...","....K.K......K.KKMK...KMK..","...KFKFK....KFKFMPMKKKMPMK.","...KFKFK....KFKFMPMBBBMPMK.","...KFKFKKKKKKFKBBBBBBBBBBBK",".KKBBBBBBBBBBBBBBBDBBBDBBBK","KTTBZZZZZZZZZZZBBBBBBBBBBBK","KTKBBBBBBBBBBBBBYYBBBBBYYBK",".K.KKKKKKKKKKKKBZZBBPBBZZBK","...............KZZZZKZZZZK.","................KKKKKKKKK.."],"crouch":[".K.......................","KTK......................","KTTK.....................",".KTKKKKKKKKKKK...........",".KBBBBBBBBBBBBKK.....K...",".KBDBBDBBDBBBBKMK...KMK..",".KBDBBDBBDBBBBMPMKKKMPMK.",".KBDBBDBBDBBBBMPMBBBMPMK.",".KZZZZZZZZZZZBBBBBBBBBBBK",".KFFKFFKKKKFFBBBDBBBDBBBK","..KK.KK....KKBEWBBBBBEWBK","............KBeeBBBBBeeBK","............KBZZBBPBBZZBK",".............KZZZZKZZZZK.","..............KKKKKKKKK.."],"swat":["..............K.....K....",".K...........KMK...KMK...","KTK.........KMPMKKKMPMK..","KTTK........KMPMBBBMPMK..",".KTKKKKKKKKKBBBBBBBBBBBK.",".KBBBBBBBBBBBBBDBBBDBBBK.",".KBDBBDBBDBBBEWBBBBBEWBK.",".KBDBBDBBDBBBeeBBBBBeeFFK",".KBDBBDBBDBBBZZBBPBBZZBK.",".KZZZZZZZZZZBZZZZKZZZFFK.",".KFFKFFKKKFKCCCGCCCKKFFK.","..KK.KK...K.KKKKKKK..KK.."],"scratch":[".....K.....K...","....KMK...KMK..","...KMPMKKKMPMK.","...KMPMBBBMPMK.","..KBBBBBBBBBBBK","..KBBBDBBBDBBBK","..KBEWBBBBBEWBK","..KBeeBBBBBeeBK","..KBZZBBPBBZZBK","...KZZZZKZZZZK.","....KCCCGCCCK..","....KBBBBZZBKK.","....KBBBBZZBFFK","....KBDBBZZBKFK","....KBBDBZZBFFK","....KBBBBZZBKK.",".K..KBDBBZZBK..","KTK.KBBBBBBBK..","KTK.KBBBBBBBK..","KTTKKBBBBBBBK..",".KTK.KFFKFFK...","..K..KFFKFFK...","......KK.KK...."],"back":["...K.....K.....","..KMK...KMK....",".KMBMKKKMBMK...",".KMBMBBBMBMK...","KBBBBBBBBBBBK..","KBBBDBDBDBBBK..","KBBBBDBDBBBBK..","KBBBBBBBBBBBK..","KBBBBBBBBBBBK..",".KBBBBBBBBBK...","..KCCCCCCCK....","..KBBBBBBBK....",".KBBBDBDBBBK...",".KBBDBBBDBBK...",".KBBBBBBBBBKKK.",".KBBBDBDBBBKTTK",".KBBBBBBBBBKTK.",".KBBBBBBBBBKTK.",".KFFKKKKKFTTTK.","..KK.....KKKK.."]};
const CUNIT=.75;
const HUMSPR={"short":{"stand":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHSSSHHHHK.",".KHSSSSSSSHK.",".KHSSESSSESK.",".KHSSESSSESK.",".KHSPSSSSPSK.","..KSSSSSSSK..","...KKSSSKK...","..KCCCCCCCK..",".KCCCCCCCCCK.","KcCCCCCCCCCcK","KcCCCCCCCCCcK","KCCCCCCCCCCCK","KSCCCCCCCCCSK",".KKNNNNNNNKK.","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KOOOKOOOOK.","...KKK.KKKK.."],"walkA":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHSSSHHHHK.",".KHSSSSSSSHK.",".KHSSESSSESK.",".KHSSESSSESK.",".KHSPSSSSPSK.","..KSSSSSSSK..","...KKSSSKK...","..KCCCCCCCK..",".KCCCCCCCCCK.","KcCCCCCCCCCcK","KcCCCCCCCCCcK","KCCCCCCCCCCCK","KSCCCCCCCCCSK",".KKNNNNNNNKK.","..KNNNKNNNK..","..KNNNKKNNNK.",".KNNNK.KNNNK.",".KNNNK..KNNNK",".KOOOK..KOOOK","..KKK....KKK."],"walkB":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHSSSHHHHK.",".KHSSSSSSSHK.",".KHSSESSSESK.",".KHSSESSSESK.",".KHSPSSSSPSK.","..KSSSSSSSK..","...KKSSSKK...","..KCCCCCCCK..",".KCCCCCCCCCK.","KcCCCCCCCCCcK","KcCCCCCCCCCcK","KCCCCCCCCCCCK","KSCCCCCCCCCSK",".KKNNNNNNNKK.","..KNNNKNNNK..",".KNNNKKNNNK..",".KNNNK.KNNNK.","KNNNK..KNNNK.","KOOOK..KOOOK.",".KKK....KKK.."],"cheer":[".....KKKKK.....","....KHHHHHK....",".K.KHHHHHHHK.K.","KSKHHHhhHHHHKSK","KSKHHSSSHHHHKSK","KCKHSSSSSSSHKCK","KCKHSSESSSESKCK","KCKHSSESSSESKCK","KCKHSPSSSSPSKCK","KCCKSSSSSSSKCCK",".KCKKKSSSKKKCK.",".KCCCCCCCCCCCK.","..KCCCCCCCCCK..",".KcCCCCCCCCCcK.",".KcCCCCCCCCCcK.",".KCCCCCCCCCCCK.",".KSCCCCCCCCCSK.","..KKNNNNNNNKK..","...KNNNKNNNK...","...KNNNKNNNK...","...KNNNKNNNK...","...KNNNKNNNK...","...KOOOKOOOOK..","....KKK.KKKK..."],"wave":["....KKKKK.....","...KHHHHHK....","..KHHHHHHHK.K.",".KHHHhhHHHHKSK",".KHHSSSHHHHSSK",".KHSSSSSSSHKCK",".KHSSESSSESKCK",".KHSSESSSESKCK",".KHSPSSSSPSCCK","..KSSSSSSSKCCK","...KKSSSKKKCK.","..KCCCCCCCKK..",".KCCCCCCCCCK..","KcCCCCCCCCCcK.","KcCCCCCCCCCcK.","KCCCCCCCCCCCK.","KSCCCCCCCCCSK.",".KKNNNNNNNKK..","..KNNNKNNNK...","..KNNNKNNNK...","..KNNNKNNNK...","..KNNNKNNNK...","..KOOOKOOOOK..","...KKK.KKKK..."],"hold":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHSSSHHHHK.",".KHSSSSSSSHK.",".KHSSESSSESK.",".KHSSESSSESK.",".KHSPSSSSPSK.","..KSSSSSSSK..","...KKSSSKK...","..KCCCCCCCK..",".KCCCCCCCCCK.","KcCCCCCCCCCcK","KcCXXXXXXXCcK","KCCXYYYYYXCCK","KSCXXXXXXXCSK",".KKNNNNNNNKK.","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KOOOKOOOOK.","...KKK.KKKK.."],"cup":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHSSSHHHHK.",".KHSSSSSSSHK.",".KHSSESSSESK.",".KHSSESSSESK.",".KHSPSSSSPSK.","..KSSSSSSSK..","...KKSSSKK...","..KCCCCCCCK..",".KCCCCCCCCCK.","KcCCCCCCWWWcK","KcCCCCCCWWWWK","KCCCCCCCWWWCK","KSCCCCCCCCCSK",".KKNNNNNNNKK.","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KOOOKOOOOK.","...KKK.KKKK.."],"sitfront":["....KKKKK......","...KHHHHHK.....","..KHHHHHHHK....",".KHHHhhHHHHK...",".KHHSSSHHHHK...",".KHSSSSSSSHK...",".KHSSESSSESK...",".KHSSESSSESK...",".KHSPSSSSPSK...","..KSSSSSSSK....","...KKSSSKK.....","..KCCCCCCCK....",".KCCCCCCCCCK...","KcCCCCCCCCCcK..","KcCCCCCCCCCcK..","KCCCCCCCCCCCK..","KSCCCCCCCCCSK..",".KKNNNNNNNNNNK.","..KNNNNNNNNNNNK","...KKKKKKNNKNNK","........KNNKNNK","........KOOKOOK",".........KK.KK."],"back":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHHHHHHHHK.",".KHHHHHHHHHK.",".KHHHHHHHHHK.",".KHHHHHHHHHK.","KSKHHHHHHHKSK",".KKSHHHHHSKK.","...KKSSSKK...","..KCCCCCCCK..",".KCCCCCCCCCK.","KCCCCCCCCCCCK","KCCCCcCcCCCCK","KCCCCCCCCCCCK","KSCCCCCCCCCSK",".KKNNNNNNNKK.","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KOOOKOOOOK.","...KKK.KKKK.."],"write":["....KKKKK.....","...KHHHHHK....","..KHHHHHHHK...",".KHHHhhHHHHK..",".KHHHHHHHHHSK.",".KHHHHHHHHHCCK",".KHHHHHHHHHCCK",".KHHHHHHHHHCCK","KSKHHHHHHHKCCK",".KKSHHHHHSKCCK","...KKSSSKKKCK.","..KCCCCCCCKK..",".KCCCCCCCCCK..","KCCCCCCCCCCCK.","KCCCCcCcCCCCK.","KCCCCCCCCCCCK.","KSCCCCCCCCCK..",".KKNNNNNNNK...","..KNNNKNNNK...","..KNNNKNNNK...","..KNNNKNNNK...","..KNNNKNNNK...","..KOOOKOOOOK..","...KKK.KKKK..."],"type0":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHHHHHHHHK.",".KHHHHHHHHHK.",".KHHHHHHHHHK.",".KHHHHHHHHHK.","KSKHHHHHHHKSK",".KKSHHHHHSKK.",".K.KKSSSKK...","KSKCCCCCCCKK.",".KCCCCCCCCCSK","KCCCCCCCCCCCK","KCCCCcCcCCCCK","KCCCCCCCCCCCK","KCCCCCCCCCCCK","KCCCCCCCCCCCK",".KKKKKKKKKKK."],"type1":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHHHHHHHHK.",".KHHHHHHHHHK.",".KHHHHHHHHHK.",".KHHHHHHHHHK.","KSKHHHHHHHKSK",".KKSHHHHHSKK.","...KKSSSKK.K.",".KKCCCCCCCKSK","KSCCCCCCCCCK.","KCCCCCCCCCCCK","KCCCCcCcCCCCK","KCCCCCCCCCCCK","KCCCCCCCCCCCK","KCCCCCCCCCCCK",".KKKKKKKKKKK."],"facepalm":[".K...........K.","KSK..KKKKK..KSK","KCK.KHHHHHK.KCK","KCKKHHHHHHHKKCK","KCCHHHhhHHHHCCK",".KCCHHHHHHHCCK.","..KHHHHHHHHHK..","..KHHHHHHHHHK..","..KHHHHHHHHHK..",".KSKHHHHHHHKSK.","..KKSHHHHHSKK..","....KKSSSKK....","...KCCCCCCCK...","..KCCCCCCCCCK..",".KCCCCCCCCCCCK.",".KCCCCcCcCCCCK.",".KCCCCCCCCCCCK.",".KCCCCCCCCCCCK.",".KCCCCCCCCCCCK.","..KKKKKKKKKKK.."]},"long":{"stand":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHSSSHHHHK.","KHHSSSSSSSHHK","KHHSSESSSESHK","KHHSSESSSESHK","KHHSPSSSSPSHK","KHHKSSSSSSKHK","KHHKKSSSKKKHK",".KKCCCCCCCKK.",".KCCCCCCCCCK.","KcCCCCCCCCCcK","KcCCCCCCCCCcK","KCCCCCCCCCCCK","KSCCCCCCCCCSK",".KKNNNNNNNKK.","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KOOOKOOOOK.","...KKK.KKKK.."],"walkA":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHSSSHHHHK.","KHHSSSSSSSHHK","KHHSSESSSESHK","KHHSSESSSESHK","KHHSPSSSSPSHK","KHHKSSSSSSKHK","KHHKKSSSKKKHK",".KKCCCCCCCKK.",".KCCCCCCCCCK.","KcCCCCCCCCCcK","KcCCCCCCCCCcK","KCCCCCCCCCCCK","KSCCCCCCCCCSK",".KKNNNNNNNKK.","..KNNNKNNNK..","..KNNNKKNNNK.",".KNNNK.KNNNK.",".KNNNK..KNNNK",".KOOOK..KOOOK","..KKK....KKK."],"walkB":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHSSSHHHHK.","KHHSSSSSSSHHK","KHHSSESSSESHK","KHHSSESSSESHK","KHHSPSSSSPSHK","KHHKSSSSSSKHK","KHHKKSSSKKKHK",".KKCCCCCCCKK.",".KCCCCCCCCCK.","KcCCCCCCCCCcK","KcCCCCCCCCCcK","KCCCCCCCCCCCK","KSCCCCCCCCCSK",".KKNNNNNNNKK.","..KNNNKNNNK..",".KNNNKKNNNK..",".KNNNK.KNNNK.","KNNNK..KNNNK.","KOOOK..KOOOK.",".KKK....KKK.."],"cheer":[".....KKKKK.....","....KHHHHHK....",".K.KHHHHHHHK.K.","KSKHHHhhHHHHKSK","KSKHHSSSHHHHKSK","KCHHSSSSSSSHHCK","KCHHSSESSSESHCK","KCHHSSESSSESHCK","KCHHSPSSSSPSHCK","KCCHKSSSSSSKCCK",".KCHKKSSSKKKCK.",".KCCCCCCCCCCCK.","..KCCCCCCCCCK..",".KcCCCCCCCCCcK.",".KcCCCCCCCCCcK.",".KCCCCCCCCCCCK.",".KSCCCCCCCCCSK.","..KKNNNNNNNKK..","...KNNNKNNNK...","...KNNNKNNNK...","...KNNNKNNNK...","...KNNNKNNNK...","...KOOOKOOOOK..","....KKK.KKKK..."],"wave":["....KKKKK.....","...KHHHHHK....","..KHHHHHHHK.K.",".KHHHhhHHHHKSK",".KHHSSSHHHHSSK","KHHSSSSSSSHHCK","KHHSSESSSESHCK","KHHSSESSSESHCK","KHHSPSSSSPSCCK","KHHKSSSSSSKCCK","KHHKKSSSKKKCK.",".KKCCCCCCCKK..",".KCCCCCCCCCK..","KcCCCCCCCCCcK.","KcCCCCCCCCCcK.","KCCCCCCCCCCCK.","KSCCCCCCCCCSK.",".KKNNNNNNNKK..","..KNNNKNNNK...","..KNNNKNNNK...","..KNNNKNNNK...","..KNNNKNNNK...","..KOOOKOOOOK..","...KKK.KKKK..."],"hold":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHSSSHHHHK.","KHHSSSSSSSHHK","KHHSSESSSESHK","KHHSSESSSESHK","KHHSPSSSSPSHK","KHHKSSSSSSKHK","KHHKKSSSKKKHK",".KKCCCCCCCKK.",".KCCCCCCCCCK.","KcCCCCCCCCCcK","KcCXXXXXXXCcK","KCCXYYYYYXCCK","KSCXXXXXXXCSK",".KKNNNNNNNKK.","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KOOOKOOOOK.","...KKK.KKKK.."],"cup":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHSSSHHHHK.","KHHSSSSSSSHHK","KHHSSESSSESHK","KHHSSESSSESHK","KHHSPSSSSPSHK","KHHKSSSSSSKHK","KHHKKSSSKKKHK",".KKCCCCCCCKK.",".KCCCCCCCCCK.","KcCCCCCCWWWcK","KcCCCCCCWWWWK","KCCCCCCCWWWCK","KSCCCCCCCCCSK",".KKNNNNNNNKK.","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KOOOKOOOOK.","...KKK.KKKK.."],"sitfront":["....KKKKK......","...KHHHHHK.....","..KHHHHHHHK....",".KHHHhhHHHHK...",".KHHSSSHHHHK...","KHHSSSSSSSHHK..","KHHSSESSSESHK..","KHHSSESSSESHK..","KHHSPSSSSPSHK..","KHHKSSSSSSKHK..","KHHKKSSSKKKHK..",".KKCCCCCCCKK...",".KCCCCCCCCCK...","KcCCCCCCCCCcK..","KcCCCCCCCCCcK..","KCCCCCCCCCCCK..","KSCCCCCCCCCSK..",".KKNNNNNNNNNNK.","..KNNNNNNNNNNNK","...KKKKKKNNKNNK","........KNNKNNK","........KOOKOOK",".........KK.KK."],"back":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHHHHHHHHK.","KHHHHHHHHHHHK","KHHHHHHHHHHHK","KHHHHHHHHHHHK","KHHHHHHHHHHHK","KHHHHHHHHHHHK",".KKHHHSHHHKK.","..KCCCCCCCK..",".KCCCCCCCCCK.","KCCCCCCCCCCCK","KCCCCcCcCCCCK","KCCCCCCCCCCCK","KSCCCCCCCCCSK",".KKNNNNNNNKK.","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KNNNKNNNK..","..KOOOKOOOOK.","...KKK.KKKK.."],"write":["....KKKKK.....","...KHHHHHK....","..KHHHHHHHK...",".KHHHhhHHHHK..",".KHHHHHHHHHSK.","KHHHHHHHHHHCCK","KHHHHHHHHHHCCK","KHHHHHHHHHHCCK","KHHHHHHHHHHCCK","KHHHHHHHHHHCCK",".KKHHHSHHHKCK.","..KCCCCCCCKK..",".KCCCCCCCCCK..","KCCCCCCCCCCCK.","KCCCCcCcCCCCK.","KCCCCCCCCCCCK.","KSCCCCCCCCCK..",".KKNNNNNNNK...","..KNNNKNNNK...","..KNNNKNNNK...","..KNNNKNNNK...","..KNNNKNNNK...","..KOOOKOOOOK..","...KKK.KKKK..."],"type0":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHHHHHHHHK.","KHHHHHHHHHHHK","KHHHHHHHHHHHK","KHHHHHHHHHHHK","KHHHHHHHHHHHK","KHHHHHHHHHHHK",".KKHHHSHHHKK.","KSKCCCCCCCKK.",".KCCCCCCCCCSK","KCCCCCCCCCCCK","KCCCCcCcCCCCK","KCCCCCCCCCCCK","KCCCCCCCCCCCK","KCCCCCCCCCCCK",".KKKKKKKKKKK."],"type1":["....KKKKK....","...KHHHHHK...","..KHHHHHHHK..",".KHHHhhHHHHK.",".KHHHHHHHHHK.","KHHHHHHHHHHHK","KHHHHHHHHHHHK","KHHHHHHHHHHHK","KHHHHHHHHHHHK","KHHHHHHHHHHHK",".KKHHHSHHHKK.",".KKCCCCCCCKSK","KSCCCCCCCCCK.","KCCCCCCCCCCCK","KCCCCcCcCCCCK","KCCCCCCCCCCCK","KCCCCCCCCCCCK","KCCCCCCCCCCCK",".KKKKKKKKKKK."],"facepalm":[".K...........K.","KSK..KKKKK..KSK","KCK.KHHHHHK.KCK","KCKKHHHHHHHKKCK","KCCHHHhhHHHHCCK",".KCCHHHHHHHCCK.",".KHHHHHHHHHHHK.",".KHHHHHHHHHHHK.",".KHHHHHHHHHHHK.",".KHHHHHHHHHHHK.",".KHHHHHHHHHHHK.","..KKHHHSHHHKK..","...KCCCCCCCK...","..KCCCCCCCCCK..",".KCCCCCCCCCCCK.",".KCCCCcCcCCCCK.",".KCCCCCCCCCCCK.",".KCCCCCCCCCCCK.",".KCCCCCCCCCCCK.","..KKKKKKKKKKK.."]}};
const DOG3={"point": {"stand_f": [["....KK..........K..", "...KMMKK......KKSK.", "...KMMMMK....KBLSBK", "..KMmKMMK....KSSBBK", "..KMMKMMK.....KDDDK", "..KLLLMMmK..KKKKDTK", "..KLLsMMmKKKKLLSKBK", ".KBLLLLBmKKKLSLLBKK", ".KBLLEBBTKLLLLBLBBK", ".KZSBESSDKLLLBBSSBK", "KNNZSBBBDKLsBBSBBDK", "KNNZZBDDDKLBBBSBBDK", "KzZZzDDTCcZSBBBDBTK", ".KzzzDDCcZZBSBDTDDK", "..KKKKccZZZBBDDDBK.", "...KZZZZZZzDDDDKBK.", "...KzZZZZZzDDTKBSK.", "....KzZZZzzTDKSBBK.", "....KzzzzTDKKKBBBK.", "....KKzzBBDKBKSBBK.", "....KBKKBBTKSKBBDK.", "....KBBKBBTKBKBBDK.", "....KSBKBSKFKFBSK..", "....KBSKBBKDKFFfK..", "....KBBKSBKKKfFDK..", "....KFFKBBK..KKK...", "....KfKFFFK........", ".....KKfFfK........", ".......KKK........."], ["....KK.........KK..", "...KMMKK......KLsK.", "...KMMMMK....KLLSDK", "..KMmKMMK....KssDDK", "..KMMKMMK.....KDDDK", "..KLLLMMmK..KKKBBTK", "..KLLsMMmKKKKLLSKDK", ".KBLLLLBmKKKLSLLBKK", ".KBLLEBBTKLLLLBLBBK", ".KZSBESSDKLLLBBSSBK", "KNNZSBBBDKLsBBSBBDK", "KNNZZBDDDKLBBBSBBDK", "KzZZzDDTCcZSBBBDBTK", ".KzzzDDCcZZBSBDTDDK", "..KKKKccZZZBBDDDBK.", "...KZZZZZZzDDDDKBK.", "...KzZZZZZzDDTKBSK.", "....KzZZZzzTDKSBDK.", "....KzzzzTDKKKBBBK.", "....KKzzBBDKBKSBBK.", "....KBKKBBTKSKBBDK.", "....KBBKBBTKBKBBDK.", "....KSBKBSKFKFBSK..", "....KBSKBBKDKFFfK..", "....KBBKSBKKKfFDK..", "....KFFKBBK..KKK...", "....KfKFFFK........", ".....KKfFfK........", ".......KKK........."], ["....KK........KKK..", "...KMMKK.....KBLSK.", "...KMMMMK...KBLBSK.", "..KMmKMMK...KDSTBDK", "..KMMKMMK....KKBBBK", "..KLLLMMmK..KKKBLSK", "..KLLsMMmKKKKLLSKDK", ".KBLLLLBmKKKLSLLBKK", ".KBLLEBBTKLLLLBLBBK", ".KZSBESSDKLLLBBSSBK", "KNNZSBBBDKLsBBSBBDK", "KNNZZBDDDKLBBBSBBDK", "KzZZzDDTCcZSBBBDBTK", ".KzzzDDCcZZBSBDTDDK", "..KKKKccZZZBBDDDBK.", "...KZZZZZZzDDDDKBK.", "...KzZZZZZzDDTKBSK.", "....KzZZZzzTDKSBDK.", "....KzzzzTDKKKBBBK.", "....KKzzBBDKBKSBBK.", "....KBKKBBTKSKBBDK.", "....KBBKBBTKBKBBDK.", "....KSBKBSKFKFBSK..", "....KBSKBBKDKFFfK..", "....KBBKSBKKKfFDK..", "....KFFKBBK..KKK...", "....KfKFFFK........", ".....KKfFfK........", ".......KKK........."]], "stand_b": [["......KK...........", "....KKMmK..........", "...KMMMMK..........", "..KmMMKMK..........", "..KMMMKmmK.........", "..KMMMLBmK.........", ".KEmMMLBSK.........", "KKELMmsBBK.........", "KKBBsLBBBK.........", "KKBBSBBBDK.........", ".KDBBBBSDK....KK...", "..KDDTBCCKKKKKLSK..", "..KDDCCCsLKKKSLLLK.", "...KCCZLsLLLLKBBBK.", "...KcZssLLLLLKDSSDK", "...KZZBLLLLsLLKBBBK", "...KZZBBLsLLLLsBBBK", "...KZZBSBLLsLLLDDTK", "...KzZBBBBBLsLLTDKK", "....KzDBBBSBBBBBDDK", "....KSzTTBBBBBBBDDK", "....KBBKDDDBBSBBTTK", "....KBSDKDDSBDTDDK.", "....KBSDKKKDBBDDKK.", "....KBBDKBKDBSTKBK.", "....KBBDKBKDSBDKDK.", "....KBBTKBKKBDKDDK.", "....KSBDKSKBBDKSDK.", "....KBSDKDKBBTKDDK.", "....KDDDKKKSDDKDK..", ".....KKK.KFBDTKDK..", "..........KBDKKK...", "...........KK......"], ["......KK...........", "....KKMmK..........", "...KMMMMK..........", "..KmMMKMK..........", "..KMMMKMmK.........", "..KMMMLBmK.........", ".KEmMMLBSK.........", "KKELMmsBBK.........", "KKBBsLBBBK.........", "KKBBSBBBDK.........", ".KDBBBBSDK....KKK..", "..KDDTBCCKKKKKLsBK.", "..KDDCCCsLKKKKLLLDK", "...KCCZLsLLLLKDBLBK", "...KcZssLLLLLLKSSBK", "...KZZBLLLLsLLKBBBK", "...KZZBBLsLLLLsBBBK", "...KZZBSBLLsLLLBDTK", "...KzZBBBBBLsLLSDDK", "....KzDBBBSBBBBBDDK", "....KSzTTBBBBBBBDDK", "....KBBKDDDBBSBBTTK", "....KBSDKDDSBDTDDK.", "....KBSDKKKDBBDDKK.", "....KBBDKBKDBSTKBK.", "....KBBDKBKDSBDKDK.", "....KBBTKBKKBDKDDK.", "....KSBDKSKBBDKSDK.", "....KBSDKDKBBTKDDK.", "....KDDDKKKSDDKDK..", ".....KKK.KFBDTKDK..", "..........KBDKKK...", "...........KK......"], ["......KK...........", "....KKMmK..........", "...KMMMMK..........", "..KmMMKMK..........", "..KMMMKmmK.........", "..KMMMLBmK.........", ".KEmMMLBSK.........", "KKELMmsBBK.........", "KKBBsBBBBK.........", "KKBBSBBBDK.....K...", ".KDBBBBSDK....KDKK.", "..KDDTBCCKKKKKBsLLK", "..KDDCCCsLKKKKDBLLK", "...KCCZLsLLLLKKBLBK", "...KcZssLLLLLLKSsBK", "...KZZBLLLLsLLsBLBK", "...KZZBBLsLLLLsBBDK", "...KZZBSBLLsLLLBDTK", "...KzZBBBBBLsLLSBDK", "....KzDBBBSBBBBBDDK", "....KSzTTBBBBBBBDDK", "....KBBKDDDBBSBBTTK", "....KBSDKDDSBDTDDK.", "....KBSDKKKDBBDDKK.", "....KBBDKBKDBSTKBK.", "....KBBDKBKDSBDKDK.", "....KBBTKBKKBDKDDK.", "....KSBDKSKBBDKSDK.", "....KBSDKDKBBTKDDK.", "....KDBDKKKSDDKDK..", ".....KKK.KFBDTKDK..", "..........KBDKKK...", "...........KK......"]], "walk_f": [["....KK........KKK..", "...KMMKK.....KBLsK.", "...KMMMMK....KLBSK.", "..KMmKMMK....KSSDDK", "..KMMKMMK.....KBBBK", "..KLLLMMmK..KKKBBSK", "..KLLsMMmKKKKLLSKDK", ".KBLLLLBmKKKLSLLBKK", ".KBLLEBBTKLLLLBLBBK", ".KZSBESSDKLLLBBSSBK", "KNNZSBBBDKLsBBSBBDK", "KNNZZBDDDKLBBBSBBDK", "KzZZzDDTCcZSBBBDBTK", ".KzzzDDCcZZBSBDTDDK", "..KKKKccZZZBBDDDBK.", "...KZZZZZZzDDDDKBK.", "...KzZZZZZzDDTKBTK.", "...KKzZZZzzTDKSBDK.", "...KKzzzzTDKKBBBK..", "...KSBzzDDDKKssBK..", "...KBBBKDDTDKLLDK..", "...KBBDKDDTDKLBK...", "...KBSDKKTDDDFBK...", "...KBBTK.KDDDfDK...", "...KBBK..KfFfDK....", "..KFFSK...KKKK.....", "..KFFfK............", "...KKK............."], ["....KK........KKKK.", "...KMMKK.....KBLsDK", "...KMmMMK....KLLSDK", "..KMMKMMK....KSSDDK", "..KMMKMMmK...KKDDDK", "..KLLLMMmK..KLBKBSK", ".KSLLsMMmKKKKLLsBDK", ".KELLLLBSKsLLSLLBKK", ".KBLLEBBSKLLLBBLBBK", ".KZSBESSDKLLLBBSSBK", "KNNZZBBDDKLsBBSBBDK", "KNNZZDDDDcBBBBSBBDK", "KzZZzDDTCZZSBBBDDTK", ".KKzKKKCcZZBSDDTDDK", "...KZccZZZZBDDDDBK.", "...KzZZZZZzDDDDKBK.", "...KzZZZZzzDDTKBTK.", "....KzZzzzDKKKSBDK.", "....KzzzzSDKKKBBDK.", "....KKzzBBDKBKsBDK.", "....KBBKBDTKKBBBK..", "....KBBKBDTKKLBBK..", "....KSBKBSDKKFBSK..", "....KBSKDDDKKFFDK..", "....KBBKKDDTKfDK...", "...KFFFKfDDDKKK....", "....KffKKFfDK......", ".....KK..KKK......."], ["....KK..........K..", "...KMMKK......KKSK.", "...KMMMMK....KLLSBK", "..KMMKMMK....KsSBBK", "..KMMKMMK....KDDDDK", "..KLLLMMmK..KKKKDTK", "..KLLsMMmKKKKLLSKBK", ".KBLLLLBmKKKLSLLBKK", ".KBLLEBBTKLLLLBLBBK", ".KZSBESSDKLLLBBSSBK", "KNNZSBBBDKLsBBSBBDK", "KNNZZBDDDKLBBBSBBDK", "KzZZzDDTCcZSBBBDBTK", ".KzzzDDCcZZBSBDTDDK", "..KKKKccZZZBBDDDBDK", "...KZZZZZZzDDDDKDDK", "...KzZZZZZzDDTKDTTK", "....KzZZZzzTDKKDDDK", "....KzzzzSDKKKKBDDK", ".....KzBBBKLDKKBBTK", ".....KKBBBKBK.KBBDK", ".....KKSBDKBK.KBBK.", "......KBBTKDKKFFDK.", "......KBBKKK.KFFfK.", ".....KDBSK....KKK..", ".....KSBBK.........", ".....KFBDK.........", ".....KFFDK.........", ".....KffK..........", "......KK..........."], ["....KK........KKKK.", "...KMMKK.....KBLsDK", "...KMmMMK....KLLSDK", "..KMMKMMK....KSSDDK", "..KMMKMMmK...KKDDDK", "..KLLLMMmK..KLLKBSK", ".KSLLsMMmKKKKLLsBDK", ".KELLLLBSKsLLSLLBKK", ".KBLLEBBSKLLLBBLBBK", ".KZSBESSDKLLLBBSSBK", "KNNZZBBDDKLsBBSBBDK", "KNNZZDDDDcBBBBSBBDK", "KzZZzDDTCZZSBBBDDTK", ".KKzKKKCcZZBSDDTDDK", "...KZccZZZZBDDDDBDK", "...KzZZZZZzDDDDKDDK", "...KzZZZZzzDDTKBTTK", "....KzZzzzDKKKKBBDK", "....KzzzzSDKKDKBBDK", "....KKzDBBDKBKSBBK.", "....KDKBBBKBSKBBBK.", "....KDKSBBKFBKBBDK.", ".....KKBBTKfKFFFDK.", ".....KKBBDKKKfFfK..", ".....KKDSDK..KDDK..", ".....KKDBDK...KK...", "......KFFDK........", "......KFfTK........", ".......KKK........."]], "walk_b": [["......KK...........", "....KKMmK..........", "...KMMMMK..........", "..KmMMKMK..........", "..KMMMKMmK.........", "..KMMMLBmK.........", ".KEmMMLBSK.........", "KKELMmsBBK.........", "KKBBsBBBBK.........", "KKBBSBBBDK.........", ".KDBBBBSDK....KKKK.", "..KDDTBCCKKKKKLsLBK", "..KDDCCCsLKKKKBLLBK", "...KCCZLsLLLLKKBLBK", "...KcZssLLLLLLKSsBK", "...KZZBLLLLsLLsBLBK", "...KZZBBLsLLLLsBBDK", "...KZZBSBLLsLLLBDTK", "...KzZBBBBBLsLLSDDK", "....KzDBBBSBBBBBDDK", "....KSzTTBBBBBBBDDK", "....KBBKDDDBBSBBTTK", "....KDSBKDDSBDTDDKK", ".....KSBDKKBDDDDKBK", ".....KBLLKKBDTKKBSK", ".....KDLLDKBTDKBBBK", ".....KKSLKSBDDKBDDK", "......KBLSBDDKKSDTK", ".......KBBDDKKFBDK.", ".......KTBDTKKFDTK.", "........KKDK..KDTK.", "..........K....KK.."], ["....K.KK...........", "...KMKMMK..........", "...KMMMMK..........", "..KmMMKMK..........", "..KMMMKMmK.........", ".KKMMMLBmK.........", "KNELMmLLSK.........", "KKELMmsBBK.........", "KKBBsLBBBK.........", "KKBBSBBBDK....KK...", ".KDBBBBTDcK..KBDK..", "..KDDSCCCKKKKKLsLK.", "...KBCCLsLsLBKBLBDK", "...KCCZLsLLLLKKBBBK", "...KZZssLLLLLLKSSBK", "...KZZBLLLLsLLsBBBK", "...KZZBBLsLLLLsBBDK", "...KZZBSLLLsLLLBDTK", "...KzZBBBBBBSLLSDKK", "....KZDBBBSBBBBBBDK", "....KSKTTBBBBBBBDDK", "....KBBKDDDDBSBDTKK", "....KBSBKKKSBDTDDKK", "....KBSBKKKBBDDDKDK", "....KBBBKDKBBTKKBTK", ".....KBBKDKBSDKBBDK", ".....KBSDKKBBDKDDK.", ".....KBBDKKBBDKTDK.", ".....KSBBKKBDTKBDK.", ".....KDBTKBTDKBDTK.", "......KKKKBDDKDDK..", "..........KDK.KK...", "...........K......."], ["......KK...........", "....KKMmK..........", "...KMMMMK..........", "..KmMMKMK..........", "..KMMMKmmK.........", "..KMMMLBmK.........", ".KEmMMLBSK.........", "KKELMmsBBK.........", "KKBBsBBBBK.........", "KKBBSBBBDK.........", ".KDBBBBSDK....KK...", "..KDDTBCCKKKKKLSK..", "..KDDCCCsLKKKKBLBK.", "...KCCZLsLLLLKBBBK.", "...KcZssLLLLLLKSSDK", "...KZZBLLLLsLLKBBBK", "...KZZBBLsLLLLsBBBK", "...KZZBSBLLsLLLDDTK", "...KzZBBBBBLsLLTDKK", "....KzDBBBSBBBBBDDK", "...KBSzTTBBBBBBBDDK", "...KBDDKDDDBBSBBTTK", "...KBBTKKDDSBDTDDK.", "...KBBTKKKKKBBDDKK.", "...KSDDKKBLKBSSKDK.", "...KBDK..KSKSBBKK..", "..KFBDK..KTKBBBKK..", "..KFBTK..KfKBBBK...", "...KDDK...KKBTDK...", "....KK.....KBDDK...", "..........KFBTDK...", "..........KFBDK....", "...........KTDK....", "............KK....."], ["....K.KK...........", "...KMKMMK..........", "...KMMMMK..........", "..KmMMKMK..........", "..KMMMKmmK.........", ".KKMMMLBmK.........", "KNELMmLLSK.........", "KKELMmsBBK.........", "KKBBsBBBBK.........", "KKBBSBBBDK....KK...", ".KDBBBBTDcK..KBDK..", "..KDDSCCCKKKKKLsLK.", "...KBCCLsLsBBKBLLDK", "...KCCZLsLLLLKKBBBK", "...KZZssLLLLLLKSSBK", "...KZZBLLLLsLLsBBBK", "...KZZBBLsLLLLsBBDK", "...KZZBSLLLsLLLBDTK", "...KzZBBBBBBSLLSDKK", "....KZDBBBSBBBBBBDK", "....KSKTTBBBBBBBDDK", "....KBBKDDDDBSBDTKK", "....KBSDKKKSBDTDDK.", "....KBSDBKKDBBDDKK.", "....KBBKBBBKBSTKDK.", "....KBBKKBSKSBDKDK.", "....KBBKKBSKBBDKDK.", "...KFSBKKSBKDBDKK..", "...KfBSKKDKBBTKDK..", "....KDDK.KKSDDKK...", ".....KK...KBDTK....", "..........KBDDK....", "...........KKK....."]], "run_f": [["....KK........KKK..", "...KMMKK.....KLBSK.", "...KMmMMK....KBBTDK", "...KMKMMK....KTTBBK", "..KmsKMMmK...KKBBBK", "..KLLLMMmK..KLBBBTK", ".KSLLsLMmKKKKLLsBDK", ".KELLLLBSKsLLSLLBKK", ".KBLLEBBTKLLLBBLBDK", "KKZZBESSDKLLLBBSSDK", "KNNZZBBDDKLsBBSBBDK", "KNNZZDDDKCZBBBSBBDK", "KzzzzDDTCZZSBBBDDTK", ".KKKKKKCCZZBSDDTDDK", "...KZccZZZZBDDDDBK.", "...KzZZZZZzDDDDKBK.", "...KzZZZZzzDDTKBTK.", "...KKzzzzzDKKKSBDK.", "...KLzzzzTDDKBBBDK.", "...KsBKzDDDDKssBK..", "...KLBDKKDTDSBLDK..", "..KDBBK.KDTDDBBK...", "..KBBTK..KKDDDBK...", "..KSBDK....KFFDK...", "..KFBDK.....KKK....", ".KFFFTK............", "..KffK.............", "...KK.............."], ["....KK........KKK..", "...KMMKK.....KBLLK.", "...KMmMMK....KLBSK.", "...KMKMMK....KBDTDK", "..KmmKMMmK....KSBBK", "..KLsLMMmK..KKKKBBK", "..KLLLMMmKKKKLLLBTK", ".KELLsLBmKLsLBLsBKK", ".KBLLEBBSKsLLsBLBDK", ".KZZBEBBTKLLLBBLBBK", "KNNZZBSSDKLLBBBSSDK", "KNNZZDDDDcLSBBSBBDK", "KzZZzDDDCCZBBBSDBDK", ".KzzKDKCCZZSBDDDDTK", "..KKKKccZZZBTDDTBK.", "...KZZZZZZZDDDDKBK.", "...KzZZZZZzDDDKBBK.", "....KzZZzzzDDKBBTK.", "....KzzzzDDKKKSBDK.", "...KDKzzBTDKBKLBDK.", "...KSBBKDDDKBKSBK..", "...KDBBKDBTKKBBBK..", "...KDBBKDBTDKFFBK..", "....KSBKKTDDKFFTK..", "...KDBSKKDDDKfDK...", "...KFFBKKFFFKKK....", "...KffTK.KDDK......", "....KKK...KK......."], ["....KK........KKK..", "...KMMKK.....KLBSK.", "...KMmMMK....KBBTDK", "...KMKMMK....KTTBBK", "..KmsKMMmK...KKBBBK", "..KLLLMMmK..KLLBLTK", ".KSLLsLMmKKKKLLsBDK", ".KELLLLBSKsLLSLLBKK", ".KBLLEBBTKLLLBBLBDK", "KKZZBESSDKLLLBBSSDK", "KNNZZBBDDKLsBBSBBDK", "KNNZZDDDKCZBBBSBBDK", "KzzzzDDTCZZSBBBDDTK", ".KKKKKKCCZZBSDDTDDK", "...KZccZZZZBDDDDBDK", "...KzZZZZZzDDDDKDDK", "...KzZZZZzzDDTKDTTK", "....KzzzzzDKKKKDDDK", "....KzzzBSKKBKKBBDK", ".....KKLBBKLDKKBBTK", ".....KKLBDKLTKKBBK.", ".....KBsBDKFKKFBBK.", ".....KBBBKfDKKFFDK.", ".....KSBBKKK.KfFDK.", ".....KBBTK....KKK..", ".....KSBDK.........", "....KFFFK..........", "....KfFfK..........", ".....KKK..........."], ["....KK........KKK..", "...KMMKK.....KBLBK.", "...KMmMMK....KLBSK.", "...KMKMMK....KBDTDK", "..KmmKMMmK....KSBBK", "..KLsLMMmK..KKKKBBK", "..KLLLMMmKKKKLLLBTK", ".KELLsLBmKLsLBLsBKK", ".KBLLEBBSKsLLsBLBDK", ".KZZBEBBTKLLLBBLBBK", "KNNZZBSSDKLLBBBSSDK", "KNNZZDDDDcLSBBSBBDK", "KzZZzDDDCCZBBBSDBDK", ".KzzKDKCCZZSBDDDDTK", "..KKKKccZZZBTDDTBDK", "...KZZZZZZZDDDDKDDK", "...KzZZZZZzDDDKBBK.", "....KzZZzzzDDKKBSK.", "....KzzzzBDKKDKBBK.", "....KKzzBSDKBKBBBK.", "....KDKBBBKBBKSBBK.", ".....KKBBBKFSKBBDK.", ".....KKSBBKFDFFBDK.", ".....KKBBTKDKFFfK..", ".....KKBBDKK.KfDK..", "......KBSDK...KK...", "......KFFDK........", "......KFFDK........", ".......KDK.........", "........K.........."]], "run_b": [["....K.KK...........", "...KMKMMK..........", "...KMMMMK..........", "...KMMKMmK.........", "..KmMMLMMK.........", ".KKsMMLLBK.........", "KNELMMLLSK.........", "KKELMmsBBK.........", "KKBBsBBBDK.........", "KKBBSBBBDK....KKK..", ".KDBBBBTCcK..KBLDK.", "..KDDCCCCKKKKKLsLBK", "...KBCCLsLsLKKDBLBK", "...KCCZLsLLLLKKBBBK", "...KZZssLLLLLLKSsBK", "...KZZBLLLLsLLsBBBK", "...KZZBBLsLLLLsBBDK", "...KZZBSBBLSLLLBDTK", "...KzZBBBBBBSBBSDKK", "....KBDDBBSBBBBBBDK", "....KSBTTBBBBBBBDDK", "....KDBKDDDDBSBDTKK", ".....KSBKKKSBBTDDKK", "....KKSBLTKBDDDDBDK", "....KKDLLLKBDTKBBSK", ".....KKDLLKBTDKBBBK", "......KKBLSBDDKBDDK", ".......KDSBDDKKSDTK", "........KBBDDKFDDK.", "........KBDTKKFBTK.", ".........KKK..KDTK.", "...............KK.."], ["......KK...........", "....KKMMK..........", "...KMMMMK..........", "...KMMKMmK.........", "...KMMKMmK.........", ".KKmMMLBmK.........", "KNEsMMLLBK.........", "KKELMmLBSK.........", "KKBBLssBBK.........", "KKBBSBBBDK....KK...", ".KDBSBBBDK...KBBKK.", "..KDDDBCCKKKKKLLLSK", "...KBCCCLLLsKKBSLBK", "...KCCZLsLsLLKKBBBK", "...KZZLLsLLLBLKBLBK", "...KZZssLLLLLLLSsBK", "...KZZBLLLLsLLsBBBK", "...KZZBBBsLLLLsBDDK", "...KzZBSBBLSLLLBDKK", "....KzDBBBBBsBBSDDK", "....KBKDDBSBBBBBDDK", "....KSBKTDDDBBBDDDK", "....KBBBKDKBBTDDTKK", "....KDSBKKKSBDTDKDK", ".....KSBDKKBBDKKBDK", ".....KBBBKKBBTKBBTK", ".....KBBBKKBSDKDDK.", ".....KDSBKKBBDKDDK.", ".....KfBBKKBDDKSDK.", "......KBDKBDDKBDDK.", ".......KKKBTDKDDK..", ".........KDDK.KK...", "..........KK......."], ["....K.KK...........", "...KMKMMK..........", "...KMMMMK..........", "...KMMKMmK.........", "..KmMMLMMK.........", ".KKsMMLLBK.........", "KNELMMLLSK.........", "KKELMmsBBK.........", "KKBBsBBBDK.........", "KKBBSBBBDK....KKK..", ".KDBBBBTCcK..KBLDK.", "..KDDCCCCKKKKKLsLBK", "...KBCCZsLsLKKDBLBK", "...KCCZLsLLLLKKBBBK", "...KZZssLLLLLLKSsBK", "...KZZBLLLLsLLsBBBK", "...KZZBBLsLLLLsBBDK", "...KZZBSBBLSLLLBDTK", "...KzZBBBBBBSBBSDKK", "...KBBDDBBSBBBBBBDK", "...KBTKTTBBBBBBBDDK", "...KBDDKDDDDBSBDTKK", "...KBDTKKKKTBBTDDK.", "...KDDTKKSKKBBDDKK.", "..KBSDK..KBKBSSKDK.", "..KBDDK..KTKSBBKK..", "..KBBDK...KKBBBKK..", "..KDDTK....KBDDK...", "...KKK.....KBTDK...", "..........KFBDK....", "..........KFBTK....", "...........KDDK....", "............KK....."], ["......KK...........", "....KKMMK..........", "...KMMMMK..........", "...KMMKMmK.........", "...KMMKMmK.........", ".KKmMMLBmK.........", "KNEsMMLLBK.........", "KKELMmLBSK.........", "KKBBLssBBK.........", "KKBBSBBBDK....KK...", ".KDBSBBBDK...KBBKK.", "..KDDDDCCKKKKKLLLSK", "...KBCCCLLLSKKBSLBK", "...KCCZLsLsLLKKBBBK", "...KZZLLsLLLBLKBLBK", "...KZZssLLLLLLLSsBK", "...KZZBLLLLsLLsBBBK", "...KZZBBBsLLLLsBDDK", "...KzZBSBBLSLLLBDKK", "....KzDBBBBBsBBSDDK", "....KBKDDBSBBBBBDDK", "....KSDKTDDDBBBDDDK", "....KBDDKDKBBTDDTK.", "....KBSKBKKTBBTDKK.", "....KBTKDSBKBBDKDK.", "....KBDKKBBKBSTKDK.", "....KBDKKBSKSBDKDK.", "...KFBDKKBSKBBDKK..", "...KFSBKKTKBBDKTK..", "....KDTK.KKBDTKDK..", ".....KK...KSDDKK...", "..........KBDTK....", "...........KDK.....", "............K......"]], "lie_f": [["......KK.............", ".....KMMKK...........", ".....KMmMMK..........", ".....KmKMMmK.........", ".....KsLMMMK..KKKK...", "....KLLLMMmK.KSLBSK..", "...KBLLLLMmKKKKLLLBK.", "...KELLELSSKLLLBLLBDK", "...KZsLEBBDKLLLSBLSTK", "..KNNZBBSBDKLsBBSBBDK", "..KNNZZBSDDKLLBBBBBDK", "..KZZZZDDDBcZBBSSDBTK", "...KzzzDDDCZZBSBBDDDK", "....KKKKCcCZZBBDDDDDK", ".....KZcCZZZZBDDDSDK.", "....KsLZZZZZzDDTDBK..", "..KKLLLKLLszzTDDBK...", ".KBLLBKssLBBDKKTK....", "KFFFKKsLBBDDKKKK.....", "KFFFFFLBBDKK.........", ".KDKFFFDDKK..........", "..KKffDKK............", "....KKK.............."]], "sleep_f": [["......K..............", ".....KMK.......KK....", "....KMKK......KBBKK..", "....KKMMK..KKKKLLBBK.", "...KMKMMKKKKLLLBLLBK.", "...KMKMMLBKLLLLsBLSTK", "...KmKMMsBDKLsLBSBBDK", "...KBsMmSBDKLLBBBBBDK", "...KBLMLBBDKZBBSSBBTK", "...KSBBBBBDZZBSBBDBDK", "...KZBBBBTDZZBBDDDDDK", "...KZZKKDDDZZBDDDTDK.", "..KNZZZDTDZZZDDTDBDK.", "..KNNzzzKZZZzTDDBDK..", "...KNzzSsLBBDKKTDK...", "..KssLKLLBBDDKKKK....", ".KLLBKLLBBDKK........", "KFFFBKLBBTK..........", "KfffKFFSDK...........", ".KKKFFFDK............", "....KKKK............."], ["......K..............", ".....KMK......KKKK...", "....KMKMK....KKLLSK..", "....KKMMKK.KKKBLLLBK.", "...KMKMMKSKLLLLLLLBDK", "...KMKMMLBKLLLLSBLSSK", "...KBLMmsBBKLsBBSBBDK", "...KBsMmSBDKLLBBBBBDK", "...KBBmBBBDKZBBSSDBTK", "...KTBBBBBDZZBSBDDDDK", "...KZBKKBTDZZBBDDDDDK", "...KZZDTDDZZZBDDDSDK.", "..KNzZzDTZZZzDDTDDK..", "..KNNzzzBLZzzTDBDK...", "..KKKKKssLBBDKKTK....", "..KssLKLLBBDKKKK.....", ".KFFBKLLBDDK.........", "KFFFKLLBDKK..........", ".KfKFFFSK............", "..KKFFFDK............", "....KKKK............."]], "eat_f": [["................KKK..", "...............KBBsK.", "...............KLBSK.", "...............KSSDDK", "................KBBBK", "..............KKKBBSK", "...........KKKKLLSKDK", "..........KKKKLSLLBKK", "........KKKLLLLLBLBBK", ".......KssBLLLLBBSSBK", "......KLLLLBLsBBSBBDK", ".....KCCCLBZLBBBSBBDK", "....KKKCCCBZZSBBBDBTK", "..KKsLLBCCCZZBSBDTDDK", ".KMMLLLLBCCZZBBDDDBK.", "KMMKMMMSBSZZzDDDDKBK.", "KMKMMMMBBBZZzDDTKBSK.", "KmKMMMmBSKZzzTDKSBBK.", "KmKmMMDBTKzTDKKKBBBK.", ".KKKmmSDDKBBDKBKSBBK.", "..KDKDEDDKBBTKSKBBDK.", "...KDDEDKKBBTKBKBBDK.", "....KzzzKKBTDKKFBSK..", "....KNzzKKBBDKKFFfK..", "....KNNKBKSBDKKfFDK..", ".....KKFFKBBDK.KKK...", ".......KDKFFDK.......", "........KKffDK.......", "..........KKK........"], ["................KKK..", "...............KBBsK.", "...............KLBSK.", "...............KSSDDK", "................KBBBK", "..............KKKBBSK", "...........KKKKLLSKDK", "..........KKKKLSLLBKK", "........KKKLLLLLBLBBK", ".......KssBLLLLBBSSBK", "......KLLLLBLsBBSBBDK", ".....KKCCLBZLBBBSBBDK", "....KSSCCCBZZSBBBDBTK", "...KsLLBCCCZZBSBDTDDK", "..KLLLLLBCCZZBBDDDBK.", ".KMLLMLSBSZZzDDDDKBK.", "KMMKMMMBBBZZzDDTKBSK.", "KmKMMMmBSKZzzTDKSBBK.", "KmKmMMmBTKzTDKKKBBBK.", ".KKmMmSDDKBBDKBKSBBK.", "..KKKDEDDKBBTKSKBBDK.", "...KDDEDKKBBTKBKBBDK.", "....KzZzKKBTDKKFBSK..", "....KNzzKKBBDKKFFfK..", "....KNNKBKSBDKKfFDK..", ".....KKFFKBBDK.KKK...", ".......KDKFFDK.......", "........KKffDK.......", "..........KKK........"]], "bark_f": [["..............KKK..", "....KKKK.....KBLsK.", "...KMMKMK....KBBSK.", "...KMKMMMK...KSSDDK", "...KmBMMMK....KBBBK", "..KLLLMMMmK.KKKBBSK", "..KLLsLMMmKKKLLSKDK", ".KELLELBSmKKLSLLBKK", "KNNZLEBBTKLLLLBLBBK", "KNNZZBSSDKLLLBBSSBK", "KZZZZBBBDKLsBBSBBDK", "KZZZzBDDDKLBBBSBBDK", ".KzzTDDTCcZSBBBDBTK", "..KKDDDCcZZBSBDTDDK", "...KKKccZZZBBDDDBK.", "...KZZZZZZzDDDDKBK.", "...KzZZZZZzDDTKBSK.", "....KzZZZzzTDKSBBK.", "....KzzzzTDKKKBBBK.", "....KKzzBBDKBKSBBK.", "....KBKKBBTKSKBBDK.", "....KBBKBBTKBKBBDK.", "....KSBKBSKFKFBSK..", "....KBSKBBKDKFFfK..", "....KBBKSBKKKfFDK..", "....KFFKBBK..KKK...", "....KfKFFFK........", ".....KKfFfK........", ".......KKK........."], [".....K..........K..", "....KMKK......KKSK.", "...KMMMMK....KLLSBK", "...KMKMMK....KsSBBK", "...KmKMMMK...KDDDDK", "..KLLLMMMK..KKKKDTK", "..KLLsLMMKKKKLLSKBK", ".KELLLLBmKKKLSLLBKK", ".KBLLEBBTKLLLLBLBBK", "KNNZBESSDKLLLBBSSBK", "KNNZZBBBDKLsBBSBBDK", "KNZZZBDDDKLBBBSBBDK", "KzZZzDDTCcZSBBBDBTK", ".KKKDDDCcZZBSBDTDDK", "...KKKccZZZBBDDDBK.", "...KZZZZZZzDDDDKBK.", "...KzZZZZZzDDTKBSK.", "....KzZZZzzTDKSBBK.", "....KzzzzTDKKKBBBK.", "....KKzzBBDKBKSBBK.", "....KBKKBBTKSKBBDK.", "....KBBKBBTKBKBBDK.", "....KSBKBSKFKFBSK..", "....KBSKBBKDKFFfK..", "....KBBKSBKKKfFDK..", "....KFFKBBK..KKK...", "....KfKFFFK........", ".....KKfFfK........", ".......KKK........."]], "jump_f": [["....KKK..............", "...KMmKKK.....KKK....", "...KMmMMMK...KSBLK...", "...KBLMMMK...KLBBDK..", "..KLLLMMMK...KBBDDK..", "..KLLsLBMK.KKKKSBBK..", ".KEsLELBBKKKKSBKBBK..", ".KZZLELBSKLsLLBBSBK..", "KNNZZSSBDKKLLLBBSKK..", "KNNZZBBBDKKLLBSSBDK..", "KZZZzBDDDcZLsBBBBDK..", ".KzzzDDTCcZLBBBDBTK..", "..KKKKKCcZZSBBBTBDK..", "...KZZCZZZZzBTDDDDK..", "...KZZZZZZzBBDDDDDK..", "...KzZZZZZzBDDDKTDDK.", "..KBszZzzzzTDDKDDDDK.", "..KLLzzLLSDDDKKKDDDTK", "..KssKLsBDKKK...KTDDK", ".KTBBKLLBKK.....KDDDK", ".KBBBKLBDK......KFFfK", ".KBBBKBTK........KTDK", ".KFSDKBBK.........KK.", ".KFFDKSBK............", ".KffDKSBK............", "..KKKfFFK............", ".....KDDK............", "......KK............."]], "belly_f": [["......KK..................", ".....KMMK.................", "....KMMKMK.....KK.........", "....KMMMMMK...KBBKK.......", "....KMKMMMKKKKKLLLBK......", "....KBLMMMKKKKLBLLBKK.....", "...KBsLmMMKKLLLSBLSSKK....", "...KBLLLMmBKLsLBSBBBKKKK..", "...KBsLLsBDKLLBBBBBDKSLBK.", "...KBBSBBBDKLBBSSBBTKBBTDK", "..KZZZBKKDDKZBSBBDBDBBBDK.", "..KNZZZDDTDZZBBDDDDBDDTK..", "..KNNZZTDDZZZBBDDTBTTKK...", "...KzzzDKZZZzDDTDKDKK.....", "..KKKKKKLZZZzTDDKKK.......", ".KBLLBKssLBBDDDK..........", "KFFFKKsLBBBDDKK...........", "KFFKFFLBBDDKK.............", ".KDKFFFDDKKK..............", "..KKffDKK.................", "....KKK..................."]], "tug_f": [["....KKK............", "...KMKMK........KK.", "..KMMMMMK.....KKSDK", "..KMKMMMK....KSsBBK", "..KmsMMMK....KBBDDK", "..KLLMMMKK..KKKDDTK", ".KSLLmMmBKKKKKKKDDK", ".KBLLLLBSKKLLsBBBBK", ".KBLLEBBTKLLLLBBBKK", ".KZSBESSDKKLLBBSSDK", ".KZZSBBDDKZsLBSBBDK", "KNZZZDDDDcZLBBSBBDK", ".KNzzzDSCZZSBBBDBTK", "..KzzKcCZZZBSBDTDDK", "...KKZZZZZZBBDDDDDK", "...KzZZZZZzBDDDKBK.", "...KKzZZZzzDDTKBSK.", "...KBzzzzBDTDKSBBK.", "...KLLzBBSKKKKBBDK.", "...KsBKBBDKBBKSBDK.", "...KLBKBBDKLSKLBDK.", "..KBBBKSBDKLKBLBK..", "..KLBTBBBKFFKLBSK..", "..KsBKSBBKfKFFFDK..", ".KFFFKBBTKKKfFfK...", ".KFFfKFBDK..KTDK...", "..KDKFFFK....KK....", "...KKKffK..........", "......KK..........."], ["....KKK............", "...KMKMK......KKK..", "..KMMMMMK....KBLSK.", "..KMKMMMK....KsSBK.", "..KmsMMMK....KBDBDK", "..KLLMMMKK..KKKBBSK", ".KSLLmMmBKKKKKKKBBK", ".KBLLLLBSKKLLsBBBDK", ".KBLLEBBTKLLLLBBBKK", ".KZSBESSDKKLLBBSSDK", ".KZZSBBDDKZsLBSBBDK", "KNZZZDDDDcZLBBSBBDK", ".KNzzzDSCZZSBBBDBTK", "..KzzKcCZZZBSBDTDDK", "...KKZZZZZZBBDDDDDK", "...KzZZZZZzBDDDKBK.", "...KKzZZZzzDDTKBSK.", "...KBzzzzBDTDKSBBK.", "...KLLzBBSKKKKBBDK.", "...KsBKBBDKBLKSBDK.", "...KLBKBBDKLSKLBDK.", "..KBBBKSBDKLKBLBK..", "..KLBTBBBKFFKLBSK..", "..KsBKSBBKfKFFFDK..", ".KFFFKBBTKKKfFfK...", ".KFFfKFBDK..KTDK...", "..KDKFFFK....KK....", "...KKKffK..........", "......KK..........."]]}, "flop": {"stand_f": [[".................KK.", "................KBLK", ".....KK.........KLBK", "...KKBKK.......KBLDK", "..KLLLLSK...KKKKLsDK", "..KLLsLBBKKKKLLSKLK.", ".KBLLLLMMKKKLSLLBKK.", ".KBLLEBMMKLLLLBLBBK.", ".KZSBESSmKLLLBBSSBK.", "KNNZSBBBmKLsBBSBBDK.", "KNNZZBDDmKLBBBSBBDK.", "KzZZzDDTmcZSBBBDBTK.", ".KzzzDDCcZZBSBDTDDK.", "..KKKKccZZZBBDDDBK..", "...KZZZZZZzDDDDKBK..", "...KzZZZZZzDDTKBSK..", "....KzZZZzzTDKSBBK..", "....KzzzzTDKKKBBBK..", "....KKzzBBDKBKSBBK..", "....KBKKBBTKSKBBDK..", "....KBBKBBTKBKBBDK..", "....KSBKBSKFKFBSK...", "....KBSKBBKDKFFfK...", "....KBBKSBKKKfFDK...", "....KFFKBBK..KKK....", "....KfKFFFK.........", ".....KKfFfK.........", ".......KKK.........."], [".................KK.", "................KLBK", ".....KK........KBLDK", "...KKBKK.......KLLK.", "..KLLLLSK...KKKKLsK.", "..KLLsLBBKKKKLLSKBK.", ".KBLLLLMMKKKLSLLBKK.", ".KBLLEBMMKLLLLBLBBK.", ".KZSBESSmKLLLBBSSBK.", "KNNZSBBBmKLsBBSBBDK.", "KNNZZBDDmKLBBBSBBDK.", "KzZZzDDTmcZSBBBDBTK.", ".KzzzDDCcZZBSBDTDDK.", "..KKKKccZZZBBDDDBK..", "...KZZZZZZzDDDDKBK..", "...KzZZZZZzDDTKBSK..", "....KzZZZzzTDKSBDK..", "....KzzzzTDKKKBBBK..", "....KKzzBBDKBKSBBK..", "....KBKKBBTKSKBBDK..", "....KBBKBBTKBKBBDK..", "....KSBKBSKFKFBSK...", "....KBSKBBKDKFFfK...", "....KBBKSBKKKfFDK...", "....KFFKBBK..KKK....", "....KfKFFFK.........", ".....KKfFfK.........", ".......KKK.........."], ["................KK.", "...............KsBK", "...............KsLK", ".....KK........KLBK", "...KKBKK.......KBBK", "..KLLLLSK...KKKKBSK", "..KLLsLBBKKKKLLSKDK", ".KBLLLLMMKKKLSLLBK.", ".KBLLEBMMKLLLLBLBBK", ".KZSBESSmKLLLBBSSBK", "KNNZSBBBmKLsBBSBBDK", "KNNZZBDDmKLBBBSBBDK", "KzZZzDDTmcZSBBBDBTK", ".KzzzDDCcZZBSBDTDDK", "..KKKKccZZZBBDDDBK.", "...KZZZZZZzDDDDKBK.", "...KzZZZZZzDDTKBSK.", "....KzZZZzzTDKSBBK.", "....KzzzzTDKKKBBBK.", "....KKzzBBDKBKSBBK.", "....KBKKBBTKSKBBDK.", "....KBBKBBTKBKBBDK.", "....KSBKBSKFKFBSK..", "....KBSKBBKDKFFfK..", "....KBBKSBKKKfFDK..", "....KFFKBBK..KKK...", "....KfKFFFK........", ".....KKfFfK........", ".......KKK........."]], "stand_b": [["....KKK............", "...KLsLKK..........", "..KsLLLBKK.........", ".KELLLLBSK.........", "KKEMMssBBK.........", "KKBMMLBBBK.........", "KKBMMBBBDK.........", ".KDmMMBSDK.........", "..KDmTBCCKKKK......", "..KDmCCCsLKKKK.....", "...KCCZLsLLLLKKKKK.", "...KcZssLLLLLLLKsBK", "...KZZBLLLLsLLsKBDK", "...KZZBBLsLLLLsBDDK", "...KZZBSBLLsLLLBDTK", "...KzZBBBBBLsLLTDKK", "....KzDBBBSBBBBBBDK", "....KSzTTBBBBBBBDDK", "....KBBKDDDBBSBBTTK", "....KBSDKDDSBDTDDK.", "....KBSDKKKDBBDDKK.", "....KBBDKBKDBSTKBK.", "....KBBDKBKDSBDKDK.", "....KBBTKBKKBDKDDK.", "....KSBDKSKBBDKSDK.", "....KBSDKDKBBTKDDK.", "....KDDDKKKSDDKDK..", ".....KKK.KFBDTKDK..", "..........KBDKKK...", "...........KK......"], ["....KKK.............", "...KLsBKK...........", "..KsLLLBKK..........", ".KELLLLBSK..........", "KKEMMssBBK..........", "KKBMMLBBBK..........", "KKBMMBBBDK..........", ".KDmMMBSDK..........", "..KDmTBCCKKKK.......", "..KDmCCCsLKKKK...K..", "...KCCZLsLLLLKKKKBK.", "...KcZssLLLLLLLKSBBK", "...KZZBLLLLsLLsKBDDK", "...KZZBBLsLLLLsBBDK.", "...KZZBSBLLsLLLBBTK.", "...KzZBBBBBLsLLSDDK.", "....KzDBBBSBBBBBBDK.", "....KSzTTBBBBBBBDDK.", "....KBBKDDDBBSBBTTK.", "....KBSDKDDSBDTDDK..", "....KBSDKKKDBBDDKK..", "....KBBDKBKDBSTKBK..", "....KBBDKBKDSBDKDK..", "....KBBTKBKKBDKDDK..", "....KSBDKSKBBDKSDK..", "....KBSDKDKBBTKDDK..", "....KDDDKKKSDDKDK...", ".....KKK.KFBDTKDK...", "..........KBDKKK....", "...........KK......."], ["....KKK.............", "...KLsBKK...........", "..KsLLLBKK..........", ".KELLLLBSK..........", "KKEMMssBBK..........", "KKBMMLBBBK..........", "KKBMMBBBDK..........", ".KDmMBBSDK..........", "..KDmTBCCKKKK.......", "..KDmCCCsLKKKK...KK.", "...KCCZLsLLLLKKKKBsK", "...KcZssLLLLLLLSKLBK", "...KZZBLLLLsLLsLBBBK", "...KZZBBLsLLLLsLBBDK", "...KZZBSBLLsLLLLBTK.", "...KzZBBBBBLsLLSDDK.", "....KzDBBBSBBBBBBDK.", "....KSzTTBBBBBBBDDK.", "....KBBKDDDBBSBBTTK.", "....KBSDKDDSBDTDDK..", "....KBSDKKKDBBDDKK..", "....KBBDKBKDBSTKBK..", "....KBBDKBKDSBDKDK..", "....KBBTKBKKBDKDDK..", "....KSBDKSKBBDKSDK..", "....KBSDKDKBBTKDDK..", "....KDBDKKKSDDKDK...", ".....KKK.KFBDTKDK...", "..........KBDKKK....", "...........KK......."]], "walk_f": [["................KK.", "...............KsLK", "...............KsLK", ".....KK........KLLK", "...KKBKK.......KLBK", "..KLLLLSK...KKKKLSK", "..KLLsLBBKKKKLLSKDK", ".KBLLLLMMKKKLSLLBK.", ".KBLLEBMMKLLLLBLBBK", ".KZSBESSmKLLLBBSSBK", "KNNZSBBBmKLsBBSBBDK", "KNNZZBDDmKLBBBSBBDK", "KzZZzDDTmcZSBBBDBTK", ".KzzzDDCcZZBSBDTDDK", "..KKKKccZZZBBDDDBK.", "...KZZZZZZzDDDDKBK.", "...KzZZZZZzDDTKBTK.", "...KKzZZZzzTDKSBDK.", "...KKzzzzTDKKBBBK..", "...KSBzzDDDKKssBK..", "...KBBBKDDTDKLLDK..", "...KBBDKDDTDKLBK...", "...KBSDKKTDDDLBK...", "...KBBTK.KDDDfDK...", "...KBBK..KfFfDK....", "..KFFSK...KKKK.....", "..KFFfK............", "...KKK............."], [".................KK.", "................KBBK", "................KLBK", "....KKK........KLBDK", "...KSLBK.....KKKLLK.", "..KLLLLSK...KLBKLSK.", ".KSLLsLBBKKKKLLsBBK.", ".KELLLLMMKsLLSLLBKK.", ".KBLLEBMmKLLLBBLBBK.", ".KZSBESSmKLLLBBSSBK.", "KNNZZBBDmKLsBBSBBDK.", "KNNZZDDDmcBBBBSBBDK.", "KzZZzDDTCZZSBBBDDTK.", ".KKzKKKCcZZBSDDTDDK.", "...KZccZZZZBDDDDBK..", "...KzZZZZZzDDDDKBK..", "...KzZZZZzzDDTKBTK..", "....KzZzzzDKKKSBDK..", "....KzzzzSDKKKBBDK..", "....KKzzBBDKBKsBDK..", "....KBBKBDTKKBBBK...", "....KBBKBDTKKLBBK...", "....KSBKBSDKKFBSK...", "....KBSKDDDKKFFDK...", "....KBBKKDDTKfDK....", "...KFFFKfDDDKKK.....", "....KffKKFfDK.......", ".....KK..KKK........"], [".................KK.", "................KLLK", ".....KK.........KLBK", "...KKBKK.......KLLBK", "..KLLLLSK...KKKKLSDK", "..KLLsLBBKKKKLLSKBK.", ".KBLLLLMMKKKLSLLBKK.", ".KBLLEBMMKLLLLBLBBK.", ".KZSBESSmKLLLBBSSBK.", "KNNZSBBBmKLsBBSBBDK.", "KNNZZBDDmKLBBBSBBDK.", "KzZZzDDTmcZSBBBDBTK.", ".KzzzDDCcZZBSBDTDDK.", "..KKKKccZZZBBDDDBDK.", "...KZZZZZZzDDDDKDDK.", "...KzZZZZZzDDTKDTTK.", "....KzZZZzzTDKKDDDK.", "....KzzzzSDKKKKBDDK.", ".....KzBBBKLDKKBBTK.", ".....KKBBBKBK.KBBDK.", ".....KKSBDKBK.KBBK..", "......KBBTKDKKFFBK..", "......KBBKKK.KFffK..", ".....KDBSK....KKK...", ".....KSBBK..........", ".....KFBDK..........", ".....KFFDK..........", ".....KffK...........", "......KK............"], [".................KK.", "................KLBK", "................KBBK", "....KKK........KLLDK", "...KSLBK.....KKKLLK.", "..KLLLLSK...KLLKLSK.", ".KSLLsLBBKKKKLLsBBK.", ".KELLLLMMKsLLSLLBKK.", ".KBLLEBMmKLLLBBLBBK.", ".KZSBESSmKLLLBBSSBK.", "KNNZZBBDmKLsBBSBBDK.", "KNNZZDDDmcBBBBSBBDK.", "KzZZzDDTCZZSBBBDDTK.", ".KKzKKKCcZZBSDDTDDK.", "...KZccZZZZBDDDDBDK.", "...KzZZZZZzDDDDKDDK.", "...KzZZZZzzDDTKBTTK.", "....KzZzzzDKKKKBBDK.", "....KzzzzSDKKDKBBDK.", "....KKzDBBDKBKSBBK..", "....KDKBBBKBSKBBBK..", "....KDKSBBKFBKBBDK..", ".....KKBBTKFKFFFDK..", ".....KKBBDKKKfFfK...", ".....KKDSDK..KDDK...", ".....KKDBDK...KK....", "......KFFDK.........", "......KFfTK.........", ".......KKK.........."]], "walk_b": [["....KKK.............", "...KLsLKK...........", "..KsLLLBKK..........", ".KELLLLBSK..........", "KKEMMssBBK..........", "KKBMMBBBBK..........", "KKBMMBBBDK..........", ".KDmMBBSDK..........", "..KDmTBCCKKKK.......", "..KDmCCCsLKKKK...KK.", "...KCCZLsLLLLKKKKBsK", "...KcZssLLLLLLLSKBBK", "...KZZBLLLLsLLsLBBDK", "...KZZBBLsLLLLsLBBDK", "...KZZBSBLLsLLLLBTK.", "...KzZBBBBBLsLLSDDK.", "....KzDBBBSBBBBBBDK.", "....KSzTTBBBBBBBDDK.", "....KBBKDDDBBSBBTTK.", "....KDSBKDDSBDTDDKK.", ".....KSBDKKBDDDDKBK.", ".....KBLLKKBDTKKBSK.", ".....KDLLDKBTDKBBBK.", ".....KKSLKSBDDKBDDK.", "......KBLSBDDKKSDTK.", ".......KBBDDKKFBDK..", ".......KTBDTKKFDTK..", "........KKDK..KDTK..", "..........K....KK..."], ["...KKKKK............", "..KBLsLBK...........", ".KKsLLLBKK..........", "KNELLLLLSK..........", "KKEMMssBBK..........", "KKBmMLBBBK..........", "KKBMMBBBDK..........", ".KDMMMBTDcK.........", "..KDmSCCCKKKK.......", "...KmCCLsLsBBK...KK.", "...KCCZLsLLLLKKKKLSK", "...KZZssLLLLLLLKSBBK", "...KZZBLLLLsLLsKBBK.", "...KZZBBLsLLLLsBBDK.", "...KZZBSLLLsLLLBDTK.", "...KzZBBBBBBSLLSDKK.", "....KZDBBBSBBBBBBDK.", "....KSKTTBBBBBBBDDK.", "....KBBKDDDDBSBDTKK.", "....KBSBKKKSBDTDDKK.", "....KBSBKKKBBDDDKDK.", "....KBBBKDKBBTKKBTK.", ".....KBBKDKBSDKBBDK.", ".....KBSDKKBBDKDDK..", ".....KBBDKKBBDKTDK..", ".....KSBBKKBDTKBDK..", ".....KDDTKBTDKBDTK..", "......KKKKBDDKDDK...", "..........KDK.KK....", "...........K........"], ["....KKK............", "...KLsLKK..........", "..KsLLLBKK.........", ".KELLLLBSK.........", "KKEMMssBBK.........", "KKBMMLBBBK.........", "KKBMMBBBDK.........", ".KDmMBBSDK.........", "..KDmTBCCKKKK......", "..KDmCCCsLKKKK.....", "...KCCZLsLLLLKKKKK.", "...KcZssLLLLLLLKsLK", "...KZZBLLLLsLLsKBDK", "...KZZBBLsLLLLsBDDK", "...KZZBSBLLsLLLBDTK", "...KzZBBBBBLsLLTDKK", "....KzDBBBSBBBBBBDK", "...KBSzTTBBBBBBBDDK", "...KBDDKDDDBBSBBTTK", "...KBBTKKDDSBDTDDK.", "...KBDTKKKKKBBDDKK.", "...KSDDKKBLKBSSKDK.", "...KBDK..KSKSBBKK..", "..KFBDK..KTKBBBKK..", "..KFBTK..KfKBBBK...", "...KDDK...KKBTDK...", "....KK.....KBDDK...", "..........KFBTDK...", "..........KFBDK....", "...........KTDK....", "............KK....."], ["...KKKKK............", "..KBLsLBK...........", ".KKsLLLBKK..........", "KNELLLLLSK..........", "KKEMMssBBK..........", "KKBmMLBBBK..........", "KKBMMBBBDK..........", ".KDMMBBTDcK.........", "..KDmSCCCKKKK.......", "...KmCCLsLsBBK...KK.", "...KCCZLsLLLLKKKKLSK", "...KZZssLLLLLLLKSBBK", "...KZZBLLLLsLLsKBDK.", "...KZZBBLsLLLLsBBDK.", "...KZZBSLLLsLLLBDTK.", "...KzZBBBBBBSLLSDKK.", "....KZDBBBSBBBBBBDK.", "....KSKTTBBBBBBBDDK.", "....KBBKDDDDBSBDTKK.", "....KBTDKKKSBDTDDK..", "....KBTDBKKDBBDDKK..", "....KBBKBBBKBSTKDK..", "....KBBKKBSKSBDKDK..", "....KBBKKBSKBBDKDK..", "...KFSDKKSBKDBDKK...", "...KfBSKKDKBBTKDK...", "....KDDK.KKSDDKK....", ".....KK...KBDTK.....", "..........KBDDK.....", "...........KKK......"]], "run_f": [["................KK.", "...............KsLK", "...............KsLK", "...KKKKK.......KLLK", "..KKsLBBK....KKKLBK", "..KLLLLSBK..KLBBKSK", ".KSLLsLBBKKKKLLsBKK", ".KELLLLMMKsLLSLLBK.", ".KBLLEBMmKLLLBBLBDK", "KKZZBESSmKLLLBBSSDK", "KNNZZBBDmKLsBBSBBDK", "KNNZZDDDmCZBBBSBBDK", "KzzzzDDmCZZSBBBDDTK", ".KKKKKKCCZZBSDDTDDK", "...KZccZZZZBDDDDBK.", "...KzZZZZZzDDDDKBK.", "...KzZZZZzzDDTKBTK.", "...KKzzzzzDKKKSBDK.", "...KLzzzzTDDKBBBDK.", "...KsBKzDDDDKssBK..", "...KLBDKKDTDSBLDK..", "..KDBBK.KDTDDBBK...", "..KBBTK..KKDDDBK...", "..KSBDK....KFFDK...", "..KFBDK.....KKK....", ".KFFFTK............", "..KffK.............", "...KK.............."], [".................K.", "................KLK", "...............KsLK", "....KKK........KsLK", "...KSLBK......KKLBK", "..KLsLLBK...KKKKLBK", "..KLLLLSBKKKKLLLBSK", ".KELLsLMMKBsLBLsBK.", ".KBLLEBMmKsLLsBLBDK", ".KZZBEBBmKLLLBBLBBK", "KNNZZBSSmKLLBBBSSDK", "KNNZZDDDmKLSBBSBBDK", "KzZZzDDDcCZBBBSDBDK", ".KzzKDKCCZZSBDDDDTK", "..KKKKccZZZBTDDTBK.", "...KZZZZZZZDDDDKBK.", "...KzZZZZZzDDDKBBK.", "....KzZZZzzDDKBBTK.", "....KzzzzDDKKKSBDK.", "...KDKzzBTDKBKLBDK.", "...KSBBKDDDKBKSBK..", "...KDBBKDBTKKBBBK..", "...KDBBKDBTDKFFBK..", "....KSBKKTDDKFFTK..", "...KDBSKKDDDKfDK...", "...KFFBKKFFFKKK....", "...KffTK.KDDK......", "....KKK...KK......."], ["................KK.", "...............KsLK", "...............KsLK", "...KKKKK.......KLLK", "..KKsLBBK....KKKLBK", "..KLLLLSBK..KLLBKSK", ".KSLLsLBBKKKKLLsBKK", ".KELLLLMMKsLLSLLBK.", ".KBLLEBMmKLLLBBLBDK", "KKZZBESSmKLLLBBSSDK", "KNNZZBBDmKLsBBSBBDK", "KNNZZDDDmCZBBBSBBDK", "KzzzzDDmCZZSBBBDDTK", ".KKKKKKCCZZBSDDTDDK", "...KZccZZZZBDDDDBDK", "...KzZZZZZzDDDDKDDK", "...KzZZZZzzDDTKDTTK", "....KzzzzzDKKKKDDDK", "....KzzzBSKKBKKBBDK", ".....KKLBBKLDKKBBTK", ".....KKLBDKLTKKBBK.", ".....KBsBDKFKKFBBK.", ".....KBBBKfDKKFFDK.", ".....KSBBKKK.KfFDK.", ".....KBBTK....KKK..", ".....KSBDK.........", "....KFFFK..........", "....KfFfK..........", ".....KKK..........."], [".................K.", "................KLK", "...............KsLK", "....KKK........KsLK", "...KSLBK......KKLBK", "..KLsLLBK...KKKKLBK", "..KLLLLSBKKKKLLLBSK", ".KELLsLMMKBsLBLsBK.", ".KBLLEBMmKsLLsBLBDK", ".KZZBEBBmKLLLBBLBBK", "KNNZZBSSmKLLBBBSSDK", "KNNZZDDDmKLSBBSBBDK", "KzZZzDDDcCZBBBSDBDK", ".KzzKDKCCZZSBDDDDTK", "..KKKKccZZZBTDDTBDK", "...KZZZZZZZDDDDKDDK", "...KzZZZZZzDDDKBDK.", "....KzZZZzzDDKKBSK.", "....KzzzzBDKKDKBBK.", "....KKzzBSDKBKBBBK.", "....KDKBBBKBBKSBBK.", ".....KKBBBKFSKBBDK.", ".....KKSBBKFDFFBDK.", ".....KKBBTKDKFFfK..", ".....KKBBDKK.KfDK..", "......KBSDK...KK...", "......KFFDK........", "......KFFDK........", ".......KDK.........", "........K.........."]], "run_b": [["...KKKKKK...........", "..KBLsLBKK..........", ".KKsLLLLBK..........", "KNELLLLLSK..........", "KKEMMssBBK..........", "KKBMMBBBDK..........", "KKBMMBBBDK..........", ".KDmMBBTCcK.........", "..KmmCCCCKKKK.......", "...KmCCLsLsLKKK..KK.", "...KCCZLsLLLLKBKKLsK", "...KZZssLLLLLLLKSBBK", "...KZZBLLLLsLLsLBDDK", "...KZZBBLsLLLLsBBDK.", "...KZZBSBBLSLLLBDTK.", "...KzZBBBBBBSBBSDKK.", "....KBDDBBSBBBBBBDK.", "....KSBTTBBBBBBBDDK.", "....KDBKDDDDBSBDTKK.", ".....KSBKKKSBBTDDKK.", "....KKSBLTKBDDDDBDK.", "....KKDLLLKBDTKBBSK.", ".....KKDLLKBTDKBBBK.", "......KKBLSBDDKBDDK.", ".......KDSBDDKKSDTK.", "........KBBDDKFDDK..", "........KBDTKKFBTK..", ".........KKK..KDTK..", "...............KK..."], ["....KKKK............", "...KLLBKK...........", ".KKLLsLBKK..........", "KNEsLLLLBK..........", "KKEMMLLBSK..........", "KKBMMssBBK..........", "KKBMMBBBDK..........", ".KDMMBBBDK..........", "..KmmDDCCKKKK.......", "...KmCCCLLLSKK...KK.", "...KCCZLsLsLLKKKKBLK", "...KZZLLsLLLBLLBKLsK", "...KZZssLLLLLLLsSBDK", "...KZZBLLLLsLLsBBDK.", "...KZZBBBsLLLLsBBDK.", "...KzZBSBBLSLLLBDKK.", "....KzDBBBBBsBBSBDK.", "....KBKDDBSBBBBBDDK.", "....KSBKTDDDBBBDDDK.", "....KBBBKDKBBTDDTKK.", "....KDSBKKKSBDTDKDK.", ".....KSBDKKBBDKKBDK.", ".....KBBBKKBBTKBBTK.", ".....KBBBKKBSDKDDK..", ".....KDSBKKBBDKDDK..", ".....KfBBKKBDDKSDK..", "......KBDKBDDKBDDK..", ".......KKKBTDKDDK...", ".........KDDK.KK....", "..........KK........"], ["...KKKKKK...........", "..KBLsLBKK..........", ".KKsLLLLBK..........", "KNELLLLLSK..........", "KKEMMssBBK..........", "KKBMMBBBDK..........", "KKBMMBBBDK..........", ".KDmMBBTCcK.........", "..KmmCCCCKKKK.......", "...KmCCZsLsLKKK..KK.", "...KCCZLsLLLLKBKKLsK", "...KZZssLLLLLLLKSBBK", "...KZZBLLLLsLLsLBDDK", "...KZZBBLsLLLLsBBDK.", "...KZZBSBBLSLLLBDTK.", "...KzZBBBBBBSBBSDKK.", "...KBBDDBBSBBBBBBDK.", "...KBTKTTBBBBBBBDDK.", "...KBDDKDDDDBSBDTKK.", "...KBDTKKKKTBBTDDK..", "...KDDTKKSKKBBDDKK..", "..KBSDK..KBKBSSKDK..", "..KBBDK..KTKSBBKK...", "..KBDDK...KKBBBKK...", "..KDBTK....KBDDK....", "...KKK.....KBTDK....", "..........KFBDK.....", "..........KFBTK.....", "...........KDDK.....", "............KK......"], ["....KKKK............", "...KLLBKK...........", ".KKLLsLBKK..........", "KNEsLLLLBK..........", "KKEMMLLBSK..........", "KKBMMssBBK..........", "KKBMMBBBDK..........", ".KDMMBBBDK..........", "..KmmDBCCKKKK.......", "...KmCCCLLLSKK...KK.", "...KCCZLsLsLLKKKKBLK", "...KZZLLsLLLBLLBKLsK", "...KZZssLLLLLLLsSBDK", "...KZZBLLLLsLLsBBDK.", "...KZZBBBsLLLLsBDDK.", "...KzZBSBBLSLLLBDKK.", "....KzDBBBBBsBBSBDK.", "....KBKDDBSBBBBBDDK.", "....KSDKTDDDBBBDDDK.", "....KBDDKDKBBTDDTK..", "....KBSKBKKTBBTDKK..", "....KBTKDSBKBBDKDK..", "....KBDKKBBKBSTKDK..", "....KBBKKBSKSBDKDK..", "...KFBBKKBSKBBDKK...", "...KFSBKKTKBBDKTK...", "....KDTK.KKBDTKDK...", ".....KK...KSDDKK....", "..........KBDTK.....", "...........KDK......", "............K......."]], "lie_f": [[".....KKKKK...........", "....KKsLLSK...KKKK...", "....KLLLLBKK.KSLLSK..", "...KBLLLLBMKKKKLLLBK.", "...KELLELMMKLLLBLLBDK", "...KZsLEBMmKLLLSBLSTK", "..KNNZBBSBmKLsBBSBBDK", "..KNNZZBSDmKLLBBBBBDK", "..KZZZZDDDmcZBBSSDBTK", "...KzzzDDmCZZBSBBDDDK", "....KKKKCcCZZBBDDDDDK", ".....KZcCZZZZBDDDSDK.", "....KsLZZZZZzDDTDBK..", "..KKLLLKLLszzTDDBK...", ".KBLLBKssLBBDKKTK....", "KFFFKKsLBBDDKKKK.....", "KFFFFFLBBDKK.........", ".KDKFFFDDKK..........", "..KKffDKK............", "....KKK.............."]], "sleep_f": [["...............KK....", "..............KBBKK..", "......KKK..KKKKLLBBK.", ".....KLsBKKKLLLBLLBK.", "....KsLLLBKLLLLsBLSTK", "...KKLLLsBKKLsLBSBBDK", "...KBsLLSMMKLLBBBBBDK", "...KBLSLBMmKZBBSSBBTK", "...KSBBBBMmKZBSBBDBDK", "...KZBBBMmDZZBBDDDDDK", "...KZZKKMmDZZBDDDTDK.", "..KNZZZDMDZZZDDTDBDK.", "..KNNzzzKZZZzTDDBDK..", "...KNzzSsLBBDKKTDK...", "..KssLKLLBBDDKKKK....", ".KLLBKLLBBDKK........", "KFFFBKLBBTK..........", "KfffKFFSDK...........", ".KKKFFFDK............", "....KKKK............."], ["..............KKKK...", ".......K.....KKLLSK..", "......KKKK.KKKBBLLBK.", ".....KLsLSKLLLLLLLBDK", "....KsLLLBKLLLLSBLSSK", "...KBLLLsBMKLsBBSBBDK", "...KBsLLSMMKLLBBBBBDK", "...KBBSBBMmKZBBSSDBTK", "...KTBBBBMDZZBSBDDDDK", "...KZBKKMmDZZBBDDDDDK", "...KZZDTMDZZZBDDDSDK.", "..KNzZzDmKZZzDDTDDK..", "..KNNzzzKLZzzTDBDK...", "..KKKKKssLBBDKKTK....", "..KssLKLLBBDKKKK.....", ".KFFBKLLBDDK.........", "KFFFKLLBDKK..........", ".KfKFFFSK............", "..KKFFFDK............", "....KKKK............."]], "eat_f": [[".................KK.", "................KSBK", "................KsLK", "................KLBK", "................KLBK", ".............KKKKLSK", "..........KKKKLLSKDK", ".........KKKKLSLLBKK", ".......KKKLLLLLBLBBK", "......KssBLLLLBBSSBK", ".....KLLLLBLsBBSBBDK", "....KCCCLBZLBBBSBBDK", "...KKKCCCBZZSBBBDBTK", "..KsLLBCCCZZBSBDTDDK", ".KLLLLLBCCZZBBDDDBK.", ".KLLLLSMMZZzDDDDKBK.", "KKBLsBBMMKZzDDTKBSK.", ".KSLBBMmmKzzTDKSBDK.", ".KBBSMmTKzTDKKKBBBK.", ".KDBBSDDKBBDKBKSBBK.", ".KDTDEDDKBBTKSKBBDK.", "..KDDEDKKBBTKBKBBDK.", "...KzzzKKBTDKKFBSK..", "...KNzzKKBBDKKFFfK..", "...KNNKBKSBDKKfFDK..", "....KKFFKBBDK.KKK...", "......KDKFFDK.......", ".......KKffDK.......", ".........KKK........"], [".................KK.", "................KSBK", "................KsLK", "................KLBK", "................KLBK", ".............KKKKLSK", "..........KKKKLLSKDK", ".........KKKKLSLLBKK", ".......KKKLLLLLBLBBK", "......KssBLLLLBBSSBK", ".....KLLLLBLsBBSBBDK", "....KKCCLBZLBBBSBBDK", "...KSSCCCBZZSBBBDBTK", "..KsLLBCCCZZBSBDTDDK", ".KLLLLLBCCZZBBDDDBK.", ".KLLLLSMMZZzDDDDKBK.", "KKLLsBMMmKZzDDTKBSK.", ".KSLBMMmmZzzTDKSBBK.", ".KBBSMmTKzTDKKKBBBK.", ".KBBBSDDKBBDKBKSBBK.", ".KDTDEDDKBBTKSKBBDK.", "..KDDEDKKBBTKBKBBDK.", "...KzZzKKBTDKKFBSK..", "...KNzzKKBBDKKFFfK..", "...KNNKBKSBDKKfFDK..", "....KKFFKBBDK.KKK...", "......KDKFFDK.......", ".......KKffDK.......", ".........KKK........"]], "bark_f": [["................KK.", "...............KsLK", "...............KsLK", "....KKK........KLLK", "...KKBBK.......KLBK", "..KLLLLSK...KKKKLSK", "..KLLsLBBKKKKLLSKDK", ".KELLELBSKKKLSLLBK.", "KNNZLEBMMKLLLLBLBBK", "KNNZZBSMmKLLLBBSSBK", "KZZZZBBBmKLsBBSBBDK", "KZZZzBDDmKLBBBSBBDK", ".KzzTDDmmcZSBBBDBTK", "..KKDDDCcZZBSBDTDDK", "...KKKccZZZBBDDDBK.", "...KZZZZZZzDDDDKBK.", "...KzZZZZZzDDTKBSK.", "....KzZZZzzTDKSBBK.", "....KzzzzTDKKKBBBK.", "....KKzzBBDKBKSBBK.", "....KBKKBBTKSKBBDK.", "....KBBKBBTKBKBBDK.", "....KSBKBSKFKFBSK..", "....KBSKBBKDKFFfK..", "....KBBKSBKKKfFDK..", "....KFFKBBK..KKK...", "....KfKFFFK........", ".....KKfFfK........", ".......KKK........."], [".................KK.", "................KLLK", ".....KK.........KLBK", "...KKBBK.......KLLBK", "..KLLLLSK...KKKKLSDK", "..KLLsLBBKKKKLLSKBK.", ".KELLLLMMKKKLSLLBKK.", ".KBLLEBMMKLLLLBLBBK.", "KNNZBESSmKLLLBBSSBK.", "KNNZZBBBmKLsBBSBBDK.", "KNZZZBDDmKLBBBSBBDK.", "KzZZzDDTmcZSBBBDBTK.", ".KKKDDDCcZZBSBDTDDK.", "...KKKccZZZBBDDDBK..", "...KZZZZZZzDDDDKBK..", "...KzZZZZZzDDTKBSK..", "....KzZZZzzTDKSBBK..", "....KzzzzTDKKKBBBK..", "....KKzzBBDKBKSBBK..", "....KBKKBBTKSKBBDK..", "....KBBKBBTKBKBBDK..", "....KSBKBSKFKFBSK...", "....KBSKBBKDKFFfK...", "....KBBKSBKKKfFDK...", "....KFFKBBK..KKK....", "....KfKFFFK.........", ".....KKfFfK.........", ".......KKK.........."]], "jump_f": [[".................K...", "....KKKK........KsK..", "...KBLBBK......KLLK..", "..KLLLLSBK.....KLLK..", "..KLLsLBBK.KKKKKLLK..", ".KEsLELMMKKKKSBKKBK..", ".KZZLELMMKLsLLBBSKK..", "KNNZZSSBmKKLLLBBSKK..", "KNNZZBBBmKKLLBSSBDK..", "KZZZzBDDmcZLsBBBBDK..", ".KzzzDDTmcZLBBBDBTK..", "..KKKKKCcZZSBBBTBDK..", "...KZZCZZZZzBTDDDDK..", "...KZZZZZZzBBDDDDDK..", "...KzZZZZZzBDDDKTDDK.", "..KBszZzzzzTDDKDDDDK.", "..KLLzzLLSDDDKKKDDDTK", "..KssKLsBDKKK...KTDDK", ".KTBBKLLBKK.....KDDDK", ".KBBDKLBDK......KFFfK", ".KBBBKBTK........KTDK", ".KFSDKBBK.........KK.", ".KFFDKSBK............", ".KffDKSBK............", "..KKKfFFK............", ".....KDDK............", "......KK............."]], "belly_f": [["...............KK.........", "......KKK.....KBBKK.......", ".....KBBBK.KKKKLLLBK......", "....KBLsLSKKKKLBLLBKK.....", "...KBsLLLBBKLLLSBLSSKK....", "...KBLLLsBMKLsLBSBBBKKKK..", "...KBsLLsBMKLLBBBBBDKSLBK.", "...KBBSBBBmKLBBSSBBTKBBTDK", "..KZZZBKKDmKZBSBBDBDBBBDK.", "..KNZZZDDTmZZBBDDDDBDDTK..", "..KNNZZTDDZZZBBDDTBTTKK...", "...KzzzDKZZZzDDTDKDKK.....", "..KKKKKKLZZZzTDDKKK.......", ".KBLLBKssLBBDDDK..........", "KFFFKKsLBBBDDKK...........", "KFFKFFLBBDDKK.............", ".KDKFFFDDKKK..............", "..KKffDKK.................", "....KKK..................."]], "tug_f": [["..................K..", "...KKKKK.........KLK.", "..KBsLLBK.......KLLDK", "..KLLLLSBK..KKKKBsLK.", ".KSLLsLBMmKKKKKKLLDK.", ".KBLLLLBMmKLLsBBBBDK.", ".KBLLEBBmKLLLLBBBKK..", ".KZSBESSmKKLLBBSSDK..", ".KZZSBBDDKZsLBSBBDK..", "KNZZZDDDDcZLBBSBBDK..", ".KNzzzDSCZZSBBBDBTK..", "..KzzKcCZZZBSBDTDDK..", "...KKZZZZZZBBDDDDDK..", "...KzZZZZZzBDDDKBK...", "...KKzZZZzzDDTKBSK...", "...KBzzzzBDTDKSBBK...", "...KLLzBBSKKKKBBDK...", "...KsBKBBDKBLKSBDK...", "...KLBKBBDKLSKLBDK...", "..KBBBKSBDKLKBLBK....", "..KLBTBBBKFFKLBSK....", "..KsBKSBBKfKFFFDK....", ".KFFFKBBTKKKfFfK.....", ".KFFfKFBDK..KTDK.....", "..KDKFFFK....KK......", "...KKKffK............", "......KK............."], ["................KK.", "...............KsLK", "...KKKKK.......KLBK", "..KBsLLBK......KLBK", "..KLLLLSBK..KKKKLSK", ".KSLLsLBMmKKKKKKKBK", ".KBLLLLBMmKLLsBBBKK", ".KBLLEBBmKLLLLBBBKK", ".KZSBESSmKKLLBBSSDK", ".KZZSBBDDKZsLBSBBDK", "KNZZZDDDDcZLBBSBBDK", ".KNzzzDSCZZSBBBDBTK", "..KzzKcCZZZBSBDTDDK", "...KKZZZZZZBBDDDDDK", "...KzZZZZZzBDDDKBK.", "...KKzZZZzzDDTKBSK.", "...KBzzzzBDTDKSBBK.", "...KLLzBBSKKKKBBDK.", "...KsBKBBDKBBKSBDK.", "...KLBKBBDKLSKLBDK.", "..KBBBKSBDKLKBLBK..", "..KLBTBBBKFFKLBSK..", "..KsBKSBBKfKFFFDK..", ".KFFFKBBTKKKfFfK...", ".KFFfKFBDK..KTDK...", "..KDKFFFK....KK....", "...KKKffK..........", "......KK..........."]]}};
const DOG3M={"point": {"stand_f": {"nose3": [11.4, 0.0, 12.249999999999998], "anchor": [[11, 24], [11, 24], [11, 24]], "nose": [-10, -14]}, "stand_b": {"nose3": [11.4, 0.0, 12.249999999999998], "anchor": [[11, 29], [11, 29], [11, 29]], "nose": null}, "walk_f": {"nose3": [11.4, 0.0, 12.249999999999998], "anchor": [[11, 24], [11, 24], [11, 24], [11, 24]], "nose": [-10, -14]}, "walk_b": {"nose3": [11.4, 0.0, 12.249999999999998], "anchor": [[11, 29], [11, 29], [11, 29], [11, 29]], "nose": null}, "run_f": {"nose3": [11.421989688836724, 0.0, 12.770595701573752], "anchor": [[11, 24], [11, 25], [11, 24], [11, 25]], "nose": [-10, -14]}, "run_b": {"nose3": [11.421989688836724, 0.0, 12.770595701573752], "anchor": [[11, 29], [11, 30], [11, 29], [11, 30]], "nose": [-10, -23]}, "lie_f": {"nose3": [11.432926706379071, 0.0, 7.292014742343128], "anchor": [[13, 16]], "nose": [-10, -7]}, "sleep_f": {"nose3": [10.253639435329994, 1.18767110579942, 2.231287705572371], "anchor": [[13, 13], [13, 13]], "nose": [-10, -1]}, "eat_f": {"nose3": [9.647037843968729, 0.0, 2.9132196284208263], "anchor": [[13, 24], [13, 24]], "nose": [-8, -1]}, "bark_f": {"nose3": [11.321833730628967, 0.0, 13.792095360737926], "anchor": [[11, 24], [11, 24]], "nose": [-10, -16]}, "jump_f": {"nose3": [11.190582273976222, 0.0, 18.309049140587394], "anchor": [[11, 30]], "nose": [-10, -22]}, "belly_f": {"nose3": [11.268401770058105, 0.0, 4.3986481242513396], "anchor": [[13, 14]], "nose": [-10, -3]}, "tug_f": {"nose3": [10.95040755411793, 0.0, 11.720567263892912], "anchor": [[11, 24], [11, 24]], "nose": [-10, -13]}}, "flop": {"stand_f": {"nose3": [11.4, 0.0, 12.249999999999998], "anchor": [[11, 23], [11, 23], [11, 24]], "nose": [-10, -14]}, "stand_b": {"nose3": [11.4, 0.0, 12.249999999999998], "anchor": [[11, 26], [11, 26], [11, 26]], "nose": null}, "walk_f": {"nose3": [11.4, 0.0, 12.249999999999998], "anchor": [[11, 24], [11, 24], [11, 23], [11, 24]], "nose": [-10, -14]}, "walk_b": {"nose3": [11.4, 0.0, 12.249999999999998], "anchor": [[11, 26], [11, 26], [11, 26], [11, 26]], "nose": null}, "run_f": {"nose3": [11.421989688836724, 0.0, 12.770595701573752], "anchor": [[11, 24], [11, 25], [11, 24], [11, 25]], "nose": [-10, -14]}, "run_b": {"nose3": [11.421989688836724, 0.0, 12.770595701573752], "anchor": [[11, 26], [11, 27], [11, 26], [11, 27]], "nose": [-10, -23]}, "lie_f": {"nose3": [11.432926706379071, 0.0, 7.292014742343128], "anchor": [[13, 13]], "nose": [-10, -7]}, "sleep_f": {"nose3": [10.253639435329994, 1.18767110579942, 2.231287705572371], "anchor": [[13, 12], [13, 12]], "nose": [-10, -1]}, "eat_f": {"nose3": [9.647037843968729, 0.0, 2.9132196284208263], "anchor": [[12, 24], [12, 24]], "nose": [-8, -1]}, "bark_f": {"nose3": [11.321833730628967, 0.0, 13.792095360737926], "anchor": [[11, 24], [11, 23]], "nose": [-10, -16]}, "jump_f": {"nose3": [11.190582273976222, 0.0, 18.309049140587394], "anchor": [[11, 29]], "nose": [-10, -22]}, "belly_f": {"nose3": [11.268401770058105, 0.0, 4.3986481242513396], "anchor": [[13, 12]], "nose": [-10, -3]}, "tug_f": {"nose3": [10.95040755411793, 0.0, 11.720567263892912], "anchor": [[11, 22], [11, 23]], "nose": [-10, -13]}}};
function dogSel(a){const ps=a.pose,st=a.state,kind=a.c.kind||'point',fi=(n,fps)=>Math.floor(a.animT*fps)%n;let nm='stand',v='f',fps=2.5;
  if(st==='loop'&&a.tun&&a.tun.hop)nm='jump';else if(st==='exit'&&a.slot&&a.slot.slide)nm='lie';
  else if(ps==='walk'){nm=(a.goal==='carry'||a.goal==='chase')?'run':'walk';fps=nm==='run'?10:7;v=a.up?'b':'f';}
  else if(ps==='sleep'){nm='sleep';fps=1.2;}else if(ps==='drink'){nm='eat';fps=3;}else if(ps==='tug'){nm='tug';fps=4;}
  else if(ps==='chew'||ps==='sofa')nm='lie';else if(ps==='belly')nm='belly';
  else if(st==='cheer'){nm='bark';fps=4;}else if(st==='alert'){nm='bark';fps=3;}
  
  const key=nm+'_'+v,arr=DOG3[kind][key],i=fi(arr.length,fps);
  return{key,nm,spr:arr[i],an:DOG3M[kind][key].anchor[i],nose:DOG3M[kind][key].nose,flip:a.dir>0};}
const CAT3={"stand_f": [[".............KKK.", "............KBLBK", "............KDDDK", ".............KDDK", "...KK........KDTK", "..KMMKK......KDTK", "..KMmMMK....KBBTK", "..KMsMMMK...KBSDK", ".KBLsMMMKKKKKLSDK", ".KLLsMMMDKLLLKSDK", "KBssLLBBTKLLLSKK.", "KDEsELBBTKLBLSDK.", ".KBSESBDTKBBLSDK.", ".KNZBBDTKLBBSBDK.", ".KzZDDDTcBBBTDDK.", "..KKDDCCZBBDTDDK.", "...KccZZZBDTDDK..", "...KZZZZzDDTDDK..", "...KzZZzzDDKBDK..", "...KzzzzDKKLBDK..", "...KBzzBDKKLBK...", "....KTDBDKFFFK...", "...KFBKDDKfFDK...", "...KFFfBDKKKK....", "....KKFFfK.......", "......KKK........"], ["............KK...", "...........KsLK..", "...........KBBBK.", "...........KTDDK.", "............KDDK.", "...KK.......KDBTK", "..KMMKK.....KBBTK", "..KMmMMK....KBBTK", "..KMsMMMK...KBSDK", ".KBLsMMMKKKKKLSK.", ".KLLsMMMDKLLLKSK.", "KBssLLBBTKLLLSKK.", "KDEsELBBTKLBLSDK.", ".KBSESBDTKBBBSDK.", ".KNZBBDTKLBBSBDK.", ".KzZDDDTcBBBTDDK.", "..KKDDCCZBBDTDDK.", "...KccZZZBDTDDK..", "...KZZZZzDDTDDK..", "...KzZZzzDDKBDK..", "...KzzzzDKKLBDK..", "...KBzzBDKKLLK...", "....KTDBDKFFFK...", "...KFBKDDKfFDK...", "...KFFfBDKKKK....", "....KKFFfK.......", "......KKK........"], ["...........KKK..", "..........KLSBK.", "..........KTDBK.", "...........KTBDK", "...........KDBDK", "...KK.......KBBK", "..KMMKK.....KBBK", "..KMmMMK....KBBK", "..KMsMMMK...KBSK", ".KBLsMMMKKKKKLSK", ".KLLsMMMDKLLLKSK", "KBssLLBBTKLLLSKK", "KDEsELBBTKLBLSDK", ".KBSESBDTKBBLSDK", ".KNZBBDTKLBBSBDK", ".KzZDDDTcBBBTDDK", "..KKDDCCZBBDTDDK", "...KccZZZBDTDDK.", "...KZZZZzDDTDDK.", "...KzZZzzDDKBDK.", "...KzzzzDKKLBDK.", "...KBzzBDKKLLK..", "....KTDBDKFFFK..", "...KFBKDDKfFDK..", "...KFFfBDKKKK...", "....KKFFfK......", "......KKK......."]], "stand_b": [[".....KK.........", "...KKMMK........", "..KMMKMmK.......", "..KMMKMMK.......", ".KKMMsLBK..KK...", ".KLMMsLBK.KLLK..", "KBLLLsLSDKKBLLK.", "KBBLsBBBDK.KLBK.", ".KBBSBBBDK.KBBTK", ".KDBSBBDKK.KBBSK", ".KTTDDCLsBKKKSBK", "..KKCCLLsLLBKSDK", "...KZsLLsLLLKSDK", "...KZBLsLLLLSDDK", "...KZBBssLLLSBDK", "...KZBBSBBLBSDDK", "...KzDSBBBBSBDKK", "...KBBTDDBBSBDDK", "...KBBKDDDBTDDK.", "...KDSDKKBTDDDK.", "...KFSTBKBSDKKK.", "...KFSDBKBSDDK..", "....KDDKFSDKDK..", ".....KKKFSDKK...", "........KTKK....", ".........K......"], [".....KK..........", "...KKMMK.........", "..KMMKMmK........", "..KMMKMMK...KK...", ".KKMMsLBK..KLLK..", ".KLMMsLBK..KBLK..", "KBLLLsLSDK.KBLBK.", "KBBLsBBBDK..KBSK.", ".KBBSBBBDK..KBSK.", ".KDBSBBDKK..KBSDK", ".KTTDDCLsBKKKTBDK", "..KKCCLLsLLBKSBDK", "...KZsLLsLLLKSBDK", "...KZBLsLLLLSBBK.", "...KZBBssLLLSBBK.", "...KZBBSBBLBSBDK.", "...KzDSBBBBSBDKK.", "...KBzTDDBBSBDDK.", "...KBBKDDDBTDDK..", "...KDSDKKBTDDDK..", "...KFSTBKBSDKKK..", "...KFSDBKBSDDK...", "....KDDKFSDKDK...", ".....KKKFTDKK....", "........KTKK.....", ".........K......."], [".....KK..........", "...KKMMK.........", "..KMMKMmK........", "..KMMKMMK....KK..", ".KKMMsLBK...KLLK.", ".KLMMsLBK...KBLSK", "KBLLLsLSDK..KBBSK", "KBBLsBBBDK...KSBK", ".KBBSBBBDK...KsBK", ".KDBSBBDKK...KsBK", ".KTTDDCLsBKKKKBBK", "..KKCCLLsLLLKSBBK", "...KZsLLsLLLKSBDK", "...KZBLsLLLLsBBDK", "...KZBBssLLLSBDDK", "...KZBBSBBLBSDDK.", "...KzDSBBBBSBDDK.", "...KBBTDDBBSBDDK.", "...KBBKDDDBTDDK..", "...KDSDKKBTDDDK..", "...KFSTBKBSDKKK..", "...KFSDBKBSDDK...", "....KDDKFSDKDK...", ".....KKKFSDKK....", "........KTKK.....", ".........K......."]], "walk_f": [["...........KKK..", "..........KLSBK.", "..........KTDBK.", "...........KTBDK", "...........KDBBK", "...KK.......KBBK", "..KMMKK.....KBBK", "..KMmMMK....KBBK", "..KMsMMMK...KBSK", ".KBLsMMMKKKKKBSK", ".KLLsMMMDKLLLKSK", "KBssLLBBTKLLLSKK", "KDEsELBBTKLBLSDK", ".KBSESBDTKBBBSDK", ".KNZBBDTKLBBSBDK", ".KzZDDDTcBBBTDDK", "..KKDDCCZBBDTDDK", "...KccZZZBDTDDK.", "...KZZZZzDDTBDK.", "...KzZZzzDDSBK..", "...KzzzzDKsLBK..", "...KBzzzDDFBDK..", "...KBSKDDDFFK...", "..KFSDKKDTKK....", "..KFFDK.KKK.....", "...KfK..........", "....K..........."], ["............KKK..", "...........KSLBK.", "...........KLBBK.", "............KDDK.", "....K.......KDDDK", "...KMKK.....KDBTK", "..KMMMMK....KBBTK", "..KMmMMmK...KBBTK", "..KLsMMMK..KKBSDK", ".KLLsMMMKKKBKLSK.", ".KLLsLMBDKLLLBSK.", "KBEsELLBTKLLLSKK.", "KDBsELBBTKLBLSDK.", ".KNSBSBDTKBBLSDK.", ".KNZBBDTKLBBSBDK.", ".KzZzDDCZBBBTDDK.", "..KKKcccZBBDTDK..", "...KZZZZZDDTDDK..", "...KZZZZzzDTBDK..", "...KzZZzzDDKBDK..", "...KzzzzDKKLBK...", "...KBKzBDKFFBK...", "...KBSKBDKFfDK...", "...KFBKDDKffK....", "...KFFKFFKKK.....", "....KKKffK.......", ".......KK........"], [".............KKK.", "............KBBDK", "............KDDDK", ".............KDDK", "...KK........KDTK", "..KMMKK......KDTK", "..KMmMMK....KBBSK", "..KMsMMMK...KBSDK", ".KBLsMMMKKKKKLSDK", ".KLLsMMMDKLLLKsDK", "KBssLLBBTKLLLSKK.", "KDEsELBBTKLBLSDK.", ".KBSESBDTKBBBSDK.", ".KNZBBDTKLBBSBDK.", ".KzZDDDTcBBBTDDK.", "..KKDDCCZBBDTDDK.", "...KccZZZBDTDDK..", "...KZZZZzDDTDDK..", "...KzZZzzDDKDDK..", "...KzzzzDKKKLBK..", "....KzSBDKKFFDK..", ".....KBBKKKFFK...", ".....KBDK..KK....", "....KFBBK........", "....KFFDK........", ".....KfK.........", "......K.........."], ["............KKK..", "...........KSLBK.", "...........KLBBK.", "............KDDK.", "....K.......KDDDK", "...KMKK.....KDBTK", "..KMMMMK....KBBTK", "..KMmMMmK...KBBTK", "..KLsMMMK..KKBSDK", ".KLLsMMMKKKBKLSK.", ".KLLsLMBDKLLLBSK.", "KBEsELLBTKLLLSKK.", "KDBsELBBTKLBLSDK.", ".KNSBSBDTKBBLSDK.", ".KNZBBDTKLBBSBDK.", ".KzZzDDCZBBBTDDK.", "..KKKcccZBBDTDK..", "...KZZZZZDDTDDK..", "...KZZZZzzDTBDK..", "...KzZZzzDDKBDK..", "...KzzzzDKKBLDK..", "....KKSBDKKLLK...", "....KKBBDKfFFK...", "....KKDBDKKKK....", ".....KFBDK.......", ".....KFFDK.......", "......KKK........"]], "walk_b": [[".....KK..........", "...KKMMK.........", "..KMMKMmK........", "..KMMKMMK....KK..", ".KKMMsLBK...KLBK.", ".KLMMsLBK...KLLK.", "KBLLLsLSDK..KBBSK", "KBBLsLBBDK..KDSBK", ".KBBSBBBDK...KsBK", ".KDBSBBDKK...KSBK", ".KTTDDCLsBKKKKBBK", "..KKCCLLsLLLKSBDK", "...KZsLLsLLLKSBDK", "...KZBLsLLLLsBBDK", "...KZBBssLLLSBBDK", "...KZBBSBBLBSDDK.", "...KzDSBBBBSBDKK.", "...KDBTDDBBSBDDK.", "....KBSDDDBTDDK..", "....KSBKKDTDDDK..", "....KKsLBDTDKBK..", ".....KFFBDTKDDK..", "......KfDTKFDDK..", ".......KKK.KDK...", "............K...."], ["....KKK..........", "...KMMMK.........", "..KMMKMMK........", "..KMMLMmK...KK...", ".KLMMsBBK..KLBK..", ".KLMmsLBKK.KBLBK.", "KDLLLsLSDK.KDLBK.", "KBBLsLBBDK..KBSK.", ".KBBSBBBDK..KBSK.", ".KDBSBDDKKK.KBSDK", "..KTDCLLsBKKKSBDK", "...KCCLLsBLLKSBDK", "...KZsLLsLLLKSBDK", "...KZBLsLLLLSBBK.", "...KZBBsSLLLSBDK.", "...KZBBSBBLLSDDK.", "...KzDSBBBBSBDDK.", "...KDBTDDBBSBDDK.", "...KDBKDDDDTDDK..", "....KSBKKBTDDKK..", "....KSSKKBTKKDK..", "....KSBKKBTKDK...", "....KDBKFSDKDK...", ".....KKKDTKKK....", "........KK......."], [".....KK.........", "...KKMMK........", "..KMMKMmK.......", "..KMMKMMK.......", ".KKMMsLBK..KKK..", ".KLMMsLBK.KLLDK.", "KBLLLsLSDK.KLLK.", "KBBLsLBBDK.KBBK.", ".KBBSBBBDK.KDBTK", ".KDBSBBDKK..KBSK", ".KTTDDCLSBKKKSBK", "..KKCCLLsLLBKSBK", "...KZsLLsLLLKSDK", "...KZBLsLLLLSBDK", "...KZBBssLLLSBDK", "...KZBBSBBLBSDDK", "...KzDSBBBBSBDKK", "...KBzTDDBBSBDDK", "...KBDKDDDBTDDK.", "...KDTKKKBTDDDK.", "..KFDTKKKBSBKK..", "..KfDTK.KBSBK...", "...KKK..KSDDK...", "........KSDK....", "........KTDK....", ".........KK....."], ["....KKK..........", "...KMMMK.........", "..KMMKMMK........", "..KMMLMmK...KK...", ".KLMMsBBK..KLBK..", ".KLMMsLBKK.KBLBK.", "KDLLLsLSDK.KDLBK.", "KBBLsLBBDK..KBSK.", ".KBBSBBBDK..KBSK.", ".KDBSBDDKKK.KBSDK", "..KTDCLLsLKKKSBDK", "...KCCLLsBLLKSBDK", "...KZsLLsLLLKSBDK", "...KZBLsLLLLSBBK.", "...KZBBsSLLLSBDK.", "...KZBBSBBLLSDDK.", "...KzDSBBBBSBDDK.", "...KBzTDDBBSBDDK.", "...KBDKDDDDTDDK..", "...KBTDKKBTDDKK..", "...KBSKBKBSDKDK..", "...KFTKDKDTDKK...", "....KDKKFSDKK....", ".....K.KfTDK.....", "........KKK......"]], "sit_f": [["....KK.......", "...KMKKK.....", "..KMMMMMK....", "..KsLMMMK....", ".KLsLMMMK....", "KBLsLsLMK....", "KBELELLSKK...", "KZNLEBBSKLK..", "KZZZBBBTKLBK.", "KzZZBBTDKBBK.", ".KDDDDTKKBBK.", ".KKTDDZZKBBK.", ".KZZZZZZLBTK.", ".KzZZZZzBBTK.", ".KKzZzzzBBTKK", "..KzzDDzBTBBK", "..KBsDDBBTBDK", "..KBsBDBDTBDK", "..KSBBBBTBBDK", "..KSSBBDSBDDK", ".KKSBBDDSDDK.", ".KSKDDDTKKK..", ".KTDKKKKKK...", "..KK........."], ["....KK.......", "...KMKKK.....", "..KMMMMMK....", "..KsLMMMK....", ".KLsLMMMK....", "KBLsLsLMK....", "KBELELLSKK...", "KZNLEBBSKLK..", "KZZZBBBTKLBK.", "KzZZBBTDKBBK.", ".KDDDDTKKBBK.", ".KKTDDZZKBBK.", ".KZZZZZZLBTK.", ".KzZZZZzBBTK.", ".KKzZzzzBBTKK", "..KzzDDzBTBBK", "..KBsDDBBTBDK", "..KBsBDBDTBDK", "..KSBBBBTBBDK", "..KSSBBDSBDDK", ".KKSBBDDSDDK.", ".KSKDDDTKKK..", ".KTDKKKKKK...", "..KK........."], ["....KK.......", "...KMKKK.....", "..KMMMMMK....", "..KsLMMMK....", ".KLsLMMMK....", "KBLsLsLMK....", "KBELELLSKK...", "KZNLEBBSKLK..", "KZZZBBBTKLBK.", "KzZZBBTDKBBK.", ".KDDDDTKKBBK.", ".KKTDDZZKBBK.", ".KZZZZZZLBTK.", ".KzZZZZzBBTK.", ".KKzZzzzBBTKK", "..KzzDDzBTBBK", "..KBsDDBBTBDK", "..KBsBDBDTBDK", "..KSBBBBTBBDK", "..KSSBBDSBDDK", ".KKSBBDDSDDK.", ".KSKDDDTKKK..", ".KTDKKKKKK...", "..KK........."]], "sit_b": [[".....KK.......", "...KKMMK......", "..KMMKMMK.....", "..KMMMMMK.....", ".KLMMMLmK.....", "KBsMMMLBK.....", "KBLsMmBBK.....", "KBBSmSBDK.....", "KDSBBBDTK.....", "KDTBBDDCK.....", ".KTDCCCCKK....", ".KZZCCSLLLK...", ".KZZBBsLLLBK..", ".KZZZLsLLLBK..", ".KzZZsLBLBTK..", ".KDzBSSBBBTK..", "..KBBSBBBDTK..", "..KBSBBBDTDK..", "..KBSBBDLsBDK.", "..KBSDLLLsBBK.", "..KTDBLLsBBDK.", "..KTSBBBSBBDK.", "...KDBBBSBBDK.", "....KDDTDDDBSK", ".....KKTDDDBSK", ".......KKKTDTK", "..........KKK."], [".....KK.......", "...KKMMK......", "..KMMKMMK.....", "..KMMMMMK.....", ".KLMMMLmK.....", "KBsMMMLBK.....", "KBLsMmBBK.....", "KBBSmSBDK.....", "KDSBBBDTK.....", "KDTBBDDCK.....", ".KTDCCCCKK....", ".KZZCCSLLLK...", ".KZZBBsLLLBK..", ".KZZZLsLLLBK..", ".KzZZsLBLBTK..", ".KDzBSSBBBTK..", "..KBBSBBBDTK..", "..KBSBBBDTDK..", "..KBSBBDLsBDK.", "..KBSDLLLsBBK.", "..KTDBLLsBBDK.", "..KTSBBBSBBDK.", "...KDBBBSBBDK.", "....KDDTDDDBSK", ".....KKTDDDBSK", ".......KKKTDTK", "..........KKK."], [".....KK.......", "...KKMMK......", "..KMMKMMK.....", "..KMMMMMK.....", ".KLMMMLmK.....", "KBsMMMLBK.....", "KBLsMmBBK.....", "KBBSmSBDK.....", "KDSBBBDTK.....", "KDTBBDDCK.....", ".KTDCCCCKK....", ".KZZCCSLLLK...", ".KZZBBsLLLBK..", ".KZZZLsLLLBK..", ".KzZZsLBLBTK..", ".KDzBSSBBBTK..", "..KBBSBBBDTK..", "..KBSBBBDTDK..", "..KBSBBDLsBDK.", "..KBSDLLLsBBK.", "..KTDBLLsBBDK.", "..KTSBBBSBBDK.", "...KDBBBSBBDK.", "....KDDTDDDBSK", ".....KKTDDDBSK", ".......KKKTDTK", "..........KKK."]], "loaf_f": [["....K...........", "...KMKK.........", "..KMMMMK........", "..KMmMMMK.......", "..KLLMMMKKKKK...", ".KsLLMMMKKLLSK..", ".KsLLLLSDKLLsBK.", "KSELELsBDKLSLBDK", "KTBLEBSBDKBSLBDK", ".KNSBBSDDLBSBBTK", ".KZZBSDDKBSBBBDK", "..KzDTTDZBSDDDDK", "...KKKcZZBTDDDK.", "..KLZZZZzTDDDDK.", "..KBZLLzzTDDKK..", "..KBzBLBzKKK....", "...KKBDDKK......", ".....KKK........"]], "sleep_f": [["...KK...........", "..KMKK....KKK...", "..KKMK...KBBSK..", "..KMMKKKKKLLsBK.", ".KKMMLSBKLLsLBK.", ".KLMMLsBKLLSLBDK", ".KLMMLsBDLBSBBTK", ".KBLmsBBDBSBBBDK", ".KBBBSSBDBSBDDDK", "KZDKKSBDZBSDDDK.", ".KZDTDDDZTDDDDK.", ".KzzTDDZzzDDDK..", "..KLKLLBzTKKK...", "..KTKBBDTK......", "...K.KKKK......."], ["...KK...........", "..KMKK....KKK...", "..KKMKK..KLLSK..", "..KMMLBKKBLLsBK.", ".KKMMLSBKLLsBBK.", ".KLMMLsBKLLSLBDK", ".KLmmLSBDLBSBBTK", ".KBLLSBBDBSBBBDK", ".KBBBSSDDBSBDDDK", "KZDKKSDDZBSDDDK.", ".KZDTDDDzTDDDDK.", "..KzKKZZzTDDKK..", "..KBzLBBzKKK....", "...KKBBDKK......", ".....KKKK......."]], "sprawl_f": [["...KK.............", "..KMKK............", "..KMMMK..KKKKK.KK.", "..KKMMmKKLLLSDKKLK", ".KLLMMmBKLLsLBKKSK", ".KLLmMmBKLLSLBDKKK", "KTLsLmsBDKBSLBTKKK", "KDBLLsBBDKSBBBDKK.", "KZBKKSSBDBSBDDDKFK", "KNDDBSDDZBSDDDDSDK", "KzZDTDDDZTDDDDTKK.", ".KKKTDZZzTDDDKK...", "KFFBKLLzzTDKK.....", "KFFKFLLBTKK.......", ".KKFFBDKK.........", "..KFFKK...........", "...KK............."]], "drink_f": [[".................KK.", "................KLLK", "................KLLK", "................KLBK", "...............KLBBK", "...............KLBDK", "...........KKKKLLBK.", "..........KLBBKLBDK.", "........KKKLLLSKDK..", "..KKKKKKKLLBLsBKDK..", ".KMMLLBLssLBBsBDK...", "KMMsMMLBsDLBBsBDK...", "KMMLMMLSKBBBSBBDK...", "KmKMMMBSDZBBSDDDK...", "KmKMMMBSDZBBTDDK....", ".KKMMmSBDZDTDDDK....", ".KDBBESTDzzTDDK.....", "..KDDETDzzDTDK......", "..KZDTDKzDKKK.......", "...KzzKBBDK.........", "....KKKBBDK.........", "......KKDTK.........", "........KK.........."], ["..................KK.", ".................KLLK", ".................KLLK", ".................KLBK", "................KLBBK", "................KLBDK", "............KKKKLLBK.", "...........KLBBKLBDK.", ".........KKKLLLSKDK..", "....KKKKKKLLLLsBKDK..", "...KSLBBLssLBBsBDK...", "..KMsLLLBsDLBBsBDK...", ".KMMLMMLSKBBBSBBDK...", "KMMKMMMBSDZBBSDDDK...", "KMMKMMMBSDZBBTDDK....", ".KKKMMmSBDZDTDDDK....", "..KDBmESTDzzTDDK.....", "...KDKETDzzDTDK......", "...KDDTDKzDKKK.......", "....KzzKBBDK.........", ".....KKKBBDK.........", ".......KKDTK.........", ".........KK.........."]], "pounce_f": [["...............K.", "..............KLK", ".............KBsK", ".............KLsK", ".............KLsK", "...KK........KsBK", "..KMMKK.....KLsBK", "..KMMMMK.KKKKLsDK", ".KmMKMMKKBLLBKBK.", ".KMsLMMmKLLLLSKK.", ".KLsLMMmKLLLLSK..", "KBsLLLMSKBBLsBDK.", "KBsLELLSTKBBSBDK.", "KBSBEBBSDBBBSBDK.", "KZNBBBSDKBBSBDK..", ".KZZDDTDBBBSDDK..", ".KzzDDTCBDDTDDK..", "..KKKcCDZDTDDK...", "...KDZZZZzTDDK...", "...KZZZZzzKKK....", "...KzzZzzK.......", "...KSzzBBK.......", "...KTDBBDK.......", "....KKDBTK.......", "......KKK........"], ["....KK...............", "...KMMKK.............", "...KMmMMK.........KK.", "..KMMKMMMK.......KSDK", "..KLsLMMMK......KBBK.", ".KBLsLLMmK......KLBK.", ".KELELLBmKKKK..KLLBK.", ".KSsELBBTKLLBKKLLBK..", ".KNsBBBBTKLLBTKLBDK..", ".KZZBSBDTKLBBSKLTK...", ".KPzDDDTKLBBSBDDK....", "..KDDDDCZzBBSBDK.....", "...KKZZZZzBBTBDK.....", "...KZZZZZzBTDDDK.....", "..KLZZZZzDDTDDK......", ".KLsZzzzzDDTDDK......", ".KLBDSBBDDFBDK.......", "KFFBKTSBDfTDDK.......", "KFFK.KBBKKTDK........", ".KK..KDDK.KK.........", ".....KFFDK...........", ".....KfDK............", "......KK............."]], "scratch_f": [[".......K.........", "......KMK........", ".....KMMMK.......", ".....KMKMMK......", "....KmLsMMmK.....", "....KLsLMMmK.....", "...KBLsLLMDK.....", "...KELsELBBK.....", "...KZsLEBBTK.....", "...KNZBBBBTKK....", "...KzZZSDDKBK....", "..KKKDDDDTcBDKKK.", ".KBLSZZZZZZBDKSLK", "KFFfSKBLZZzBDKsBK", ".KffKLLBSzzBDKLBK", "..KfFFBBTzBBDKBBK", "..KFFFDKzBBDKKBDK", "...KKKKSBBBDKKBK.", "....KBBSSBBDSKDK.", "....KBBSBBDBSDK..", "....KBSBBBDSDDK..", "....KKSBBDDSDK...", "...KFFSBDDBTDK...", "...KFFDFBBTDK....", "...KfKFFFBKK.....", "....KKffDDK......", "......KKKK......."], [".......K.........", "......KMK........", ".....KMMMK.......", ".....KMKMMK......", "....KmLsMMmK.....", "....KLsLMMmK.....", "...KBLsLLMDK.....", "...KELsELBBK.....", "...KZsLEBBTK.....", "...KNZBBBBTKK....", "...KzZBSDDKBK....", "...KKDDDDTcBDKKK.", "..KLsZZZZZZBDKSLK", ".KFLKKBLZZzBDKsLK", "KFFFFFBBSzzBDKLBK", ".KfFFfDBTzBBDKBBK", "..KKDTKKzBBDKKBDK", "....KKBSBBBDKKBK.", "....KBBSSBBDSKDK.", "....KBBSBBDBSDK..", "....KBSBBBDSDDK..", "....KKSBBDBSDK...", "...KFFSBDDBTDK...", "...KFFDFBBTDK....", "...KfKFFFBKK.....", "....KKffDDK......", "......KKKK......."]], "scratch_b": [["........K........", "......KKMK.......", ".....KMMMMK......", ".....KMMKMK......", "....KmMMLBmK.....", "...KBmMMLsBK.....", "...KBLMMLBBK.....", "...KBLsBBBDK.....", "...KBBSBBBDK.....", "..KKTSBBBDCK.....", ".KFKKTDDDCSK.....", "KFLLLZCCCLsBK....", ".KBBsZZCLsLBK....", "..KDSZZBLsSBDK...", "...KTZZBBSBBDK...", "....KzZBSBBDDK...", ".....KBBSBBDDK...", "....KKBBSBBDK....", "....KBBSBBDDTKKK.", "....KBBSSDDLSKBLK", "....KDBSLLLLSKBBK", "....KKTBLLLSBKBDK", "...KFLTBBBBSLBBDK", "...KFBSDBBBSBBTK.", "....KSBDDDTBBDDK.", ".....KTDDDTDDKK..", "......KKKKKKK...."], ["........K........", "......KKMK.......", ".....KMMMMK......", ".....KMMKMK......", "....KmMMLBmK.....", "...KBmMMLsBK.....", "...KBLMMLBBK.....", "...KBLsBBBDK.....", "...KBBSBBBDK.....", ".KKKTSBBBDCK.....", "KFLBKTDDDCSK.....", ".KLLLZCCCLsBK....", ".KDBsZZCLsLBK....", "..KKSZZBLssBDK...", "...KTZZBBSBBDK...", "....KzZBSBBDDK...", ".....KBBSBBDDK...", "....KKBBSBBDK....", "....KBBSBBDDTKKK.", "....KBBSSDDLSKBLK", "....KDBSLLLLSKBBK", "....KKTBLLLSBKBDK", "...KFLTBBBBSLBBDK", "...KFBSDBBBSBBTK.", "....KSBDDDTBBDDK.", ".....KTDDDTDDKK..", "......KKKKKKK...."]]};
const CAT3M={"stand_f": {"nose3": [7.050000000000001, 0.0, 7.5], "anchor": [[9, 22], [9, 23], [9, 23]], "nose": [-7, -9]}, "stand_b": {"nose3": [7.050000000000001, 0.0, 7.5], "anchor": [[9, 22], [9, 22], [9, 22]], "nose": null}, "walk_f": {"nose3": [7.050000000000001, 0.0, 7.5], "anchor": [[9, 23], [9, 23], [9, 22], [9, 23]], "nose": [-7, -9]}, "walk_b": {"nose3": [7.050000000000001, 0.0, 7.5], "anchor": [[9, 22], [9, 22], [9, 22], [9, 22]], "nose": null}, "sit_f": {"nose3": [5.255165844542388, 0.0, 9.746754465923855], "anchor": [[7, 21], [7, 21], [7, 21]], "nose": [-5, -14]}, "sit_b": {"nose3": [5.255165844542388, 0.0, 9.746754465923855], "anchor": [[7, 23], [7, 23], [7, 23]], "nose": null}, "loaf_f": {"nose3": [7.0766944046455, 0.0, 4.1665568880028845], "anchor": [[9, 13]], "nose": [-7, -4]}, "sleep_f": {"nose3": [6.225806298097711, 1.2491012934307282, 1.287162493664169], "anchor": [[9, 10], [9, 10]], "nose": null}, "sprawl_f": {"nose3": [6.805258989106653, 0.7440337950300856, 1.9814996422565905], "anchor": [[9, 10]], "nose": [-8, -1]}, "drink_f": {"nose3": [6.495212716627412, 0.0, 1.2539809679118181], "anchor": [[10, 18], [11, 18]], "nose": null}, "pounce_f": {"nose3": [7.180837746724847, 0.0, 5.194755641221792], "anchor": [[9, 20], [9, 19]], "nose": [-7, -6]}, "scratch_f": {"nose3": [4.389342545989265, 0.0, 11.781226357136136], "anchor": [[9, 26], [9, 26]], "nose": [-5, -17]}, "scratch_b": {"nose3": [4.389342545989265, 0.0, 11.781226357136136], "anchor": [[9, 27], [9, 27]], "nose": null}};
/* ai-office: gallop on the wheel — gather (crouch) → stretch in the air (leap) → land, with the
   body rising on the leap (catRunLift) */
const CAT_RUN=[['pounce_f',0],['pounce_f',1],['walk_f',2]],CAT_RUN_FPS=7;
/* ai-office: smooth rise/fall over one stride (peaks on the leap frame) instead of a per-frame step */
const catRunLift=a=>{const ph=(a.animT*CAT_RUN_FPS/CAT_RUN.length)%1,s=Math.sin(Math.PI*ph);return 3.4*s*s;};
const catRunFrame=a=>Math.floor(a.animT*CAT_RUN_FPS)%CAT_RUN.length;
function catSel(a){const ps=a.pose,st=a.state,sl=a.slot,live=st==='loop'||st==='wait';let nm='sit',v='f',fps=1.5;
  if(ps==='wheel'&&st==='loop'){const[k,j]=CAT_RUN[catRunFrame(a)];return{key:k,nm:'run',spr:CAT3[k][j],an:CAT3M[k].anchor[j],flip:a.dir>0};}
  if(ps==='walk'||ps==='wheel'){nm='walk';fps=ps==='wheel'?8:7;v=a.up?'b':'f';}
  else if(st==='enter'||st==='exit'){nm='stand';fps=2;}
  else if(ps==='sleep'){nm='sleep';fps=1.2;}else if(ps==='loaf')nm='loaf';else if(ps==='sprawl')nm='sprawl';
  else if(ps==='drink'){nm='drink';fps=3;}else if(ps==='pounce'){nm='pounce';fps=3;}
  else if(ps==='scratch'){nm='scratch';fps=4;}else if(ps==='watch'){nm='sit';v='b';}
  if(live&&sl&&sl.back&&CAT3[nm+'_b'])v='b';
  const key=nm+'_'+v,arr=CAT3[key]||CAT3[nm+'_f'],k2=CAT3[key]?key:nm+'_f',i=Math.floor(a.animT*fps)%arr.length;
  return{key:k2,nm,spr:arr[i],an:CAT3M[k2].anchor[i],flip:a.dir>0};}
function dogKey(a){const d=dogSel(a);return[d.key,d.spr];}
function drawSpriteA(spr,pal,x,y,flip,an,blink){
  const m=g.getTransform(),fp=Math.max(1,Math.round(m.a*CUNIT)),h=spr.length,w=spr[0].length;
  const ax=flip?w-1-an[0]:an[0],x0=Math.round(m.a*x+m.e)-ax*fp,y0=Math.round(m.d*y+m.f)-an[1]*fp;
  g.setTransform(1,0,0,1,0,0);
  for(let r=0;r<h;r++){const row=spr[r];let i=0;
    while(i<w){const c=row[flip?w-1-i:i];if(c==='.'){i++;continue;}let j=i+1;while(j<w&&row[flip?w-1-j:j]===c)j++;
      let col=pal[c];if(blink&&c==='E')col=pal.D;g.fillStyle=col;g.fillRect(x0+i*fp,y0+r*fp,(j-i)*fp,fp);i=j;}}
  g.setTransform(m);}
function spriteKey(a){if(a.sp==='dog')return dogKey(a)[1];if(a.sp==='cat')return catSel(a).spr;const ps=a.pose,f=Math.floor(a.animT*6)%2,st=a.state;
  if(a.sp==='cat')return CATSPR[catKey(a)];
  if(false){const D={};
    if(ps==='walk')return f?D.walkA:D.walkB;if(ps==='sleep')return D.sleep;if(ps==='sofa')return D.lie;if(ps==='drink')return D.eat;if(ps==='tug')return D.tug;if(ps==='chew')return D.lie;if(ps==='belly')return D.belly;
    if(st==='cheer')return D.wag;if(ps==='pit')return D.stand;if(st==='idle'||st==='wait'||st==='alert')return D.sit;return D.stand;}
  const H=HUMSPR[a.c.v||'short'];
  if(ps==='walk')return f?H.walkA:H.walkB;if(ps==='type')return Math.floor(a.animT*8)%2?H.type0:H.type1;if(ps==='frustrated')return a.slot&&a.slot.back?H.facepalm:H.sitfront;
  if(ps==='sitsofa'||ps==='bean'||ps==='typefront')return H.sitfront;if(ps==='meet')return a.slot&&a.slot.back?H.type0:H.sitfront;if(ps==='game')return Math.floor(a.animT*3)%2?(a.slot&&a.slot.back?H.back:H.wave):(a.slot&&a.slot.back?H.back:H.stand);if(ps==='write')return H.write;if(ps==='cheer'||st==='cheer')return H.cheer;if(ps==='wave'||st==='alert')return H.wave;
  if(ps==='chat')return Math.floor(a.animT*2.5)%3===0?H.wave:H.stand;if(ps==='read')return H.hold;
  if(a.slot&&a.slot.back&&(st==='loop'||st==='enter'||st==='wait'))return H.back;return H.stand;}

function catKey(a){const ps=a.pose,f=Math.floor(a.animT*(ps==='wheel'?5:6))%2;
  if(ps==='walk'||ps==='wheel')return f?'walkA':'walkB';if(ps==='sleep')return'sleep';if(ps==='loaf')return'loaf';if(ps==='sprawl')return'sprawl';
  if(ps==='drink')return'crouch';if(ps==='pounce')return Math.floor(a.animT*4)%2?'swat':'crouch';if(ps==='scratch')return'scratch';if(ps==='watch')return'back';return'sit';}
function drawSprite(spr,pal,x,y,dir,blink,bob){
  const m=g.getTransform(),fp=Math.max(1,Math.round(m.a*CUNIT)),h=spr.length,w=spr[0].length;
  const x0=Math.round(m.a*x+m.e)-Math.round(w*fp/2),y0=Math.round(m.d*y+m.f)-(h-1)*fp+(bob||0)*fp;
  g.setTransform(1,0,0,1,0,0);
  for(let r=0;r<h;r++){const row=spr[r];let i=0;
    while(i<w){const c=row[dir>0?i:w-1-i];if(c==='.'){i++;continue;}let j=i+1;while(j<w&&row[dir>0?j:w-1-j]===c)j++;
      let col=pal[c];if(blink){if(c==='E'||c==='W')col=pal.B;else if(c==='e')col=pal.K;}
      g.fillStyle=col;g.fillRect(x0+i*fp,y0+r*fp,(j-i)*fp,fp);i=j;}}
  g.setTransform(m);
}
function drawSpriteAgent(a){
  if(a.sp==='cat'){const d=catSel(a);drawSpriteA(d.spr,a.c.pal,a.x,a.y+a.jumpY,d.flip,d.an,a.blink<0&&d.nm!=='sleep'&&d.nm!=='sprawl');return;}
  if(a.sp==='dog'){const d=dogSel(a),bob=a.pose==='pit'?(Math.floor(a.animT*5)%2)*.75:0;drawSpriteA(d.spr,a.c.pal,a.x,a.y+a.jumpY+bob,d.flip,d.an,a.blink<0&&d.nm!=='sleep');return;}
  const spr=spriteKey(a),bob=(a.pose==='pit'?(Math.floor(a.animT*5)%2):0)+(a.sp==='dog'&&a.pose==='sleep'?Math.floor(a.animT*1.2)%2:0);
  drawSprite(spr,a.c.pal,a.x,a.y+a.jumpY,a.dir,a.blink<0&&a.pose!=='sleep',bob+(a.pose==='typefront'?Math.floor(a.animT*6)%2*0:0));
}
function drawCatSprite(a){
  const k=catKey(a),bob=a.pose==='scratch'?(Math.floor(a.animT*6)%2):a.pose==='sleep'?(Math.floor(a.animT*1.2)%2):0;
  drawSprite(CATSPR[k],a.c.pal,a.x,a.y+a.jumpY,a.dir,a.blink<0&&k!=='sleep'&&k!=='sprawl',bob);
}
const DRAW={human:drawSpriteAgent,dog:drawSpriteAgent,cat:drawSpriteAgent};
function drawAgent(a){
  if(a.hidden)return;
  if(ISO){if(!(a.lift>0&&a.state!=='walk')&&!['watch','type','typefront','sitsofa','meet','bean','pit'].includes(a.pose)){const r=a.sp==='dog'?9:a.sp==='cat'?7:5.5;g.fillStyle='rgba(0,0,0,.16)';g.beginPath();g.ellipse(a.x,a.y,r,r*.3,0,0,7);g.fill();}DRAW[a.sp](a);return;}
  if(a.sp!=='cat'||a.pose!=='watch'){const sx=Math.round(a.x),sy=Math.round(a.y);const w=a.sp==='dog'?12:a.sp==='cat'?10:9;
    if(!(a.pose==='type'||a.pose==='frustrated'||a.pose==='sitsofa'||a.pose==='pit'||(a.slot&&a.slot.on&&a.state==='loop'))){g.globalAlpha=.2-(a.jumpY?Math.min(.1,-a.jumpY*.01):0);P(sx-w/2,sy-1,w,2,'#000');g.globalAlpha=1;}}
  outlined(()=>DRAW[a.sp](a));
}
function agentDepth(a){
  if(a.slot&&a.slot.on&&(a.state==='loop'||a.state==='enter'||a.state==='exit'||a.state==='wait'))return a.obj.base+.5;
  return DEPTH(a.x,a.y);
}
function drawWorld(){
  g.setTransform(1,0,0,1,0,0);g.fillStyle=GR.bg||'#231d1a';g.fillRect(0,0,cv.width,cv.height);
  g.setTransform(sc,0,0,sc,ox,oy);
  const th=THEMES[theme];th.room();
  for(const o of OBJ)if(o.wall)for(const p of o.parts)p.d(o);
  for(const o of OBJ)if(o.floor)for(const p of o.parts)p.d(o);
  const it=[];
  for(const o of OBJ){if(o.wall||o.floor)continue;for(const p of o.parts){const b=boxOf(p,o);if(!b)continue;
    it.push({x0:b[0],y0:b[1],x1:b[2],y1:b[3],z0:b[4]||0,z1:b[5]==null?60:b[5],f:()=>p.d(o),aft:p.aft?(a=>p.aft(a,o)):null,bef:p.bef?(a=>p.bef(a,o)):null});}}
  for(const a of AG){if(a.hidden)continue;const z0=a.lift||0,sp=spriteKey(a),h=sp.length*CUNIT,hw=sp[0].length*CUNIT/2+1,q=PJ(a.x,a.y),fy=q.y-z0+a.jumpY;
    it.push({x0:a.x-3.5,y0:a.y-3.5,x1:a.x+3.5,y1:a.y+3.5,z0,z1:z0+h,sx0:q.x-ISO.ox-hw,sx1:q.x-ISO.ox+hw,sy0:fy-ISO.oy-h-1,sy1:fy-ISO.oy+1,ag:a,f:()=>{const x0=a.x,y0=a.y,p=PJ(a.x,a.y),run=a.state==='loop'&&a.obj&&a.obj.clipAgent;if(run){g.save();a.obj.clipAgent(a);}a.x=p.x;a.y=p.y-(a.lift||0);drawAgent(a);a.x=x0;a.y=y0;if(run){a.obj.afterAgent(a);g.restore();}}});}
  for(const x of isoSort(it))x.f();
  if(isNight()){
    g.fillStyle='rgba(16,22,58,.45)';g.fillRect(-LW,-LH,LW*3,LH*3);
    g.save();g.globalCompositeOperation='lighter';
    for(const[x,y,r,col]of th.lights()){const gr=g.createRadialGradient(x,y,0,x,y,r);gr.addColorStop(0,col);gr.addColorStop(1,'rgba(0,0,0,0)');g.fillStyle=gr;g.fillRect(x-r,y-r,r*2,r*2);}
    g.restore();
  }
}

/* ---------- 화면 출력 ---------- */
let dpr=1,sc=1,ox=0,oy=0,cw=0,ch=0;
const fitCover=opts.fit!=='contain'&&opts.fit!=='room';
/* ai-office: 'room' zooms past the empty margin around the room (it spans ~64% x 77% of LW x LH) */
const fitRoom=opts.fit==='room';
function resize(){
  dpr=Math.min(2,window.devicePixelRatio||1);
  const w=cv.clientWidth||1280,h=cv.clientHeight||720;
  if(w===cw&&h===ch&&cv.width===Math.round(w*dpr))return;cw=w;ch=h;
  cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);
  sc=fitRoom?Math.min(cv.width/(LW*.66),cv.height/(LH*.8)):(fitCover?Math.max:Math.min)(cv.width/LW,cv.height/LH);
  ox=(cv.width-LW*sc)/2;oy=(cv.height-LH*sc)/2;
}
const SX=x=>ox+x*sc,SY=y=>oy+y*sc;
function rr(x,y,w,h,r){ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();}
const U=()=>Math.max(1,cv.height/720)*dpr/dpr;
/* ai-office: overlay size follows the room's scale (not the canvas height), so a
   narrow panel that shrinks the room shrinks the tags too; never below ~9px */
const KS=()=>Math.max(1*dpr,Math.min(1.5*dpr,sc*LH*.84/720*.88));
/* ai-office: comic-style bubble beside the head (right, or left near the canvas edge) — the space above is
   the project tag's. White box, dark outline, tail from the bottom corner toward the face; the text takes
   the state's color (col). */
function bubble(lx,ly,txt,col){
  const k=KS(),fs=Math.round(13*k);ctx.font=`800 ${fs}px 'IBM Plex Sans KR',system-ui,sans-serif`;
  const w=Math.max(fs*1.6,ctx.measureText(txt).width+fs*.9),h=fs*1.6,hx=SX(lx),face=SY(ly)+8*sc,gap=7*sc+6*k;
  const right=hx+gap+w<=cv.width-4*k,x=right?hx+gap:hx-gap-w,y=face-h-1*k,r=Math.min(5*k,h*.3);
  const bx0=right?x+r+1*k:x+w-r-1*k,tw=5*k,tip=[right?x-4*k:x+w+4*k,face+4*k];
  ctx.save();ctx.shadowColor='rgba(0,0,0,.2)';ctx.shadowBlur=4*k;ctx.shadowOffsetY=1.5*k;
  ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);
  if(right){ctx.lineTo(bx0+tw,y+h);ctx.lineTo(tip[0],tip[1]);ctx.lineTo(bx0,y+h);ctx.arcTo(x,y+h,x,y,r);}
  else{ctx.lineTo(bx0,y+h);ctx.lineTo(tip[0],tip[1]);ctx.lineTo(bx0-tw,y+h);ctx.arcTo(x,y+h,x,y,r);}
  ctx.arcTo(x,y,x+w,y,r);ctx.closePath();
  ctx.fillStyle='#fffdf8';ctx.fill();ctx.restore();
  ctx.strokeStyle='#2a2320';ctx.lineWidth=Math.max(1,1.3*k);ctx.lineJoin='round';ctx.stroke();
  ctx.fillStyle=col;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(txt,x+w/2,y+h/2+k*.5);
}
let placed=[];
function fitText(txt,max){if(ctx.measureText(txt).width<=max)return txt;let t=txt;while(t.length>1&&ctx.measureText(t+'…').width>max)t=t.slice(0,-1);return t+'…';}
/* ai-office: one-line pill — status dot + short title; running adds a thin progress bar */
function card(lx,ly,a){
  const t=a.task;if(!t||!a.status)return;
  const k=KS(),fs=Math.round(13*k),pad=7*k,dot=5*k,col=STCOL[a.status],run=a.status==='running';
  ctx.font=`600 ${fs}px 'IBM Plex Sans KR',system-ui,sans-serif`;
  const title=fitText(t.title,150*k);
  const w=Math.max(ctx.measureText(title).width+pad*2+dot*2+5*k,run?64*k:0),h=Math.round(fs*1.7)+(run?7*k:0);
  const x=clamp(SX(lx)-w/2,4*k,cv.width-w-4*k);let y=Math.max(4*k,SY(ly)-h);
  for(let n=0;n<8;n++){const hit=placed.find(r=>x<r.x+r.w&&r.x<x+w&&y<r.y+r.h+2*k&&r.y<y+h+2*k);if(!hit)break;y=Math.max(4*k,hit.y-h-2*k);if(y===4*k)break;}
  placed.push({x,y,w,h,id:a.agentId});
  ctx.save();ctx.shadowColor='rgba(0,0,0,.22)';ctx.shadowBlur=5*k;ctx.shadowOffsetY=1.5*k;ctx.fillStyle='rgba(255,250,241,.95)';rr(x,y,w,h,Math.min(h/2,8*k));ctx.fill();ctx.restore();
  const cy=y+fs*.85;
  ctx.fillStyle=col;ctx.beginPath();ctx.arc(x+pad+dot,cy,dot,0,7);ctx.fill();
  ctx.textAlign='left';ctx.textBaseline='middle';ctx.fillStyle='#2a2320';ctx.fillText(title,x+pad+dot*2+5*k,cy+k*.5);
  if(run){const bx=x+pad,bw=w-pad*2,by=y+h-7*k,bh=4*k;ctx.fillStyle='#e8ddcb';rr(bx,by,bw,bh,bh/2);ctx.fill();ctx.fillStyle=col;
    const p=t.progress||0;
    if(p>0)rr(bx,by,Math.max(bh,bw*p),bh,bh/2);else{const sw=bw*.35,ph=(T*.7)%1;rr(bx+(bw-sw)*ph,by,sw,bh,bh/2);}
    ctx.fill();}
}
const scr=a=>{const p=PJ(a.x,a.y);return{x:p.x,y:p.y-(a.lift||0)};};
const headTop=a=>scr(a).y+a.jumpY-(ISO?spriteKey(a).length*CUNIT+1:(a.sp==='human'?22:14));
/* ai-office: the project tag ignores hops and per-frame sprite heights, so it stays put while a character runs or jumps */
const CAT_RUN_H=Math.max(...CAT_RUN.map(([k,j])=>CAT3[k][j].length));
const tagTop=a=>scr(a).y-(ISO?(a.sp==='cat'&&a.pose==='wheel'?CAT_RUN_H:spriteKey(a).length)*CUNIT+1:(a.sp==='human'?22:14));
function render(){
  ctx.setTransform(1,0,0,1,0,0);
  const vg=ctx.createRadialGradient(cv.width/2,cv.height/2,cv.height*.45,cv.width/2,cv.height/2,cv.width*.72);vg.addColorStop(0,'rgba(0,0,0,0)');vg.addColorStop(1,'rgba(20,12,8,.28)');ctx.fillStyle=vg;ctx.fillRect(0,0,cv.width,cv.height);
  placed=[];
  // tags nearest the viewer first; ones behind get pushed up on overlap
  for(const a of [...AG].filter(a=>a.task&&a.status).sort((p,q)=>tagTop(q)-tagTop(p))){
    const top=tagTop(a);card(scr(a).x,top-5,a);}
  for(const a of AG){
    const top=headTop(a),hx=scr(a).x;
    if(a.state==='alert')bubble(hx,top,a.sp==='dog'?'멍!':a.sp==='cat'?'야옹!':'!','#ef4444');
    else if(a.state==='cheer')bubble(hx,top,'✓','#10b981');
    else if(a.bubble)bubble(hx,top,a.bubble.txt,a.bubble.bad?'#dc2626':'#e05a7a');
    else if(a.state==='loop'&&a.pose==='sleep'){
      const k=(T*.6)%1,s=KS()/.88;ctx.globalAlpha=1-k;ctx.fillStyle='#fffaf1';ctx.font=`600 ${Math.round((11+k*7)*s)}px system-ui,sans-serif`;ctx.textAlign='left';ctx.textBaseline='alphabetic';
      ctx.fillText('z',SX(hx+4+k*6),SY(top+2-k*10));ctx.globalAlpha=1;}
  }
  if(showSlots)drawSlots();
}
function drawSlots(){
  ctx.lineWidth=Math.max(1,dpr);
  for(const o of OBJ){for(const s of o.slots){
    const c=s.res?'#ff5a5a':'#41d1ff';ctx.strokeStyle=c;ctx.fillStyle=c;
    {const q=PJ(tc(s.ax),tc(s.ay));ctx.strokeRect(SX(q.x)-6*sc,SY(q.y)-6*sc,12*sc,12*sc);const r=PJ(s.rx,s.ry);ctx.beginPath();ctx.arc(SX(r.x),SY(r.y-(s.lift||0)),2.5*dpr,0,7);ctx.fill();}
  }}
  ctx.fillStyle='rgba(255,90,90,.18)';
  for(let y=WALL;y<ROWS;y++)for(let x=0;x<COLS;x++)if(blocked[y][x]){const q=PJ(tc(x),tc(y));ctx.fillRect(SX(q.x)-5*sc,SY(q.y)-3*sc,10*sc,6*sc);}
  ctx.strokeStyle='rgba(255,255,255,.7)';
  for(const a of AG){if(!a.path.length)continue;ctx.beginPath();const p0=PJ(a.x,a.y);ctx.moveTo(SX(p0.x),SY(p0.y));for(const n of a.path){const q=PJ(tc(n.x),tc(n.y));ctx.lineTo(SX(q.x),SY(q.y));}ctx.stroke();}
}
function actionLabel(a){
  switch(a.state){
    case'idle':return'쉬는 중';
    case'walk':return a.goal==='wander'?'어슬렁':a.goal==='carry'?`${a.carry?a.carry.name:''} 물고 달리는 중`:a.goal==='chase'?`${a.obj?a.obj.name:''} 쫓는 중`:a.obj?`→ ${a.obj.name}`:'이동';
    case'enter':case'loop':return a.hidden?'터널 속을 지나는 중':a.pose==='frustrated'?'머리 감싸는 중':a.aff?a.aff.label:'';
    case'wait':return'같이 놀 친구 기다림';
    case'exit':return'정리 중';
    case'alert':return'입력을 기다려요!';
    case'cheer':return'완료!';
  }
  return'';
}
function summary(){return AG.map(a=>({name:a.name,species:a.sp,agentId:a.agentId,action:actionLabel(a),status:a.status,statusLabel:a.status?STLBL[a.status]:'',color:a.status?STCOL[a.status]:'#b9ab9a',task:a.task?a.task.title:''}));}

/* ---------- 시작 / 루프 ---------- */
THEMES[theme].build();
for(const a of AG)a.seed=true;
let raf=0,last=performance.now(),acc=1,upd=0,dead=false,paused=false;
function tick(now){
  if(dead||paused){raf=0;return;}
  const dt=Math.min(.1,(now-last)/1000);last=now;T+=dt;
  if(AG.some(a=>a.seed)){seedPinned();for(const a of AG)if(a.seed)seedAgent(a);}
  for(const a of AG)updateAgent(a,dt);
  updateMovables(dt);
  if(demo)for(const a of AG)if(a.agentId)demoTick(a,dt);
  acc+=dt;if(acc>=1/60-.003){acc=Math.max(0,acc-1/60);resize();drawWorld();render();}
  upd-=dt;if(upd<=0){upd=.5;if(opts.onUpdate)try{opts.onUpdate(summary());}catch(e){}}
  raf=requestAnimationFrame(tick);
}
raf=requestAnimationFrame(tick);
const api={
  set(o){
    if(o.time!=null){timeMode={auto:0,day:1,night:2}[o.time]||0;for(const a of AG)if(a.aff&&a.aff.cond&&!a.aff.cond())interrupt(a);}
    if(o.slots!=null)showSlots=!!o.slots;
    if(o.paused!=null&&!!o.paused!==paused){paused=!!o.paused;if(!paused&&!dead&&!raf){last=performance.now();raf=requestAnimationFrame(tick);}}
    if(o.demo!=null&&!!o.demo!==demo){demo=!!o.demo;for(const a of AG){if(demo)a.dT=R(.5,4);else setStatus(a,null);}}
  },
  postEvent(e){const a=AG.find(x=>x.agentId&&x.agentId===e.agentId);if(!a)return false;
    if(demo)api.set({demo:false});
    const st=e.status==='idle'?null:e.status;
    setStatus(a,st,{title:e.title||(a.task&&a.task.title)||e.agentId,progress:e.progress!=null?e.progress:(a.task?a.task.progress:0),base:0});
    return true;},
  agents:summary,
  /* ai-office: one character per terminal. Beyond the built-in ten, clone a
     built-in look and spawn it on a free tile; with no free slot it just stands. */
  ensureAgent(id){if(AG.some(x=>x.agentId===id))return true;
    const base=AG.filter(x=>x.agentId&&!x.extra);if(!base.length)return false;
    const n=AG.filter(x=>x.extra).length,tpl=base[n%base.length];
    let t=null;for(let k=0;k<200&&!t;k++){const x=RI(0,COLS-1),y=RI(WALL,ROWS-1);if(!blocked[y][x])t={x,y};}
    if(!t)t=tileOf(tpl);
    addAgent({id:'x'+n+'_'+id,name:tpl.name+' '+(Math.floor(n/base.length)+2),sp:tpl.sp,agentId:id,extra:true,x:tc(t.x),y:tc(t.y),c:tpl.c}).seed=true;
    return true;},
  /* ai-office: which terminal character (or its name tag) is under a canvas-relative CSS point.
     Only characters that have a terminal (a status) count; empty seats are not clickable. */
  pick(px,py){const X=px*dpr,Y=py*dpr,pad=3*dpr;
    for(let i=placed.length-1;i>=0;i--){const r=placed[i];if(r.id&&X>=r.x-pad&&X<=r.x+r.w+pad&&Y>=r.y-pad&&Y<=r.y+r.h+pad)return r.id;}
    let best=null,bd=-1e9;
    for(const a of AG){if(!a.agentId||!a.status||a.hidden)continue;const p=scr(a),hw=Math.max(6,spriteKey(a)[0].length*CUNIT/2)+2;
      const x0=SX(p.x-hw),x1=SX(p.x+hw),y0=SY(headTop(a)-2),y1=SY(p.y+a.jumpY+3);
      if(X>=x0&&X<=x1&&Y>=y0&&Y<=y1&&p.y>bd){bd=p.y;best=a.agentId;}}
    return best;},
  removeAgent(id){const i=AG.findIndex(x=>x.agentId===id&&x.extra);if(i<0)return false;release(AG[i]);AG.splice(i,1);return true;},
  _goto(i,oid,sid){const a=AG[i],o=O[oid],sl=slotOf(o,sid),af=o.affs.find(x=>x.slot===sid);release(a);const t=tileOf(a),pa=astar(t.x,t.y,sl.ax,sl.ay);if(!pa)return false;if(sl.res&&sl.res!==a)interrupt(sl.res);sl.res=a;a.slot=sl;a.obj=o;a.aff=af;a.goal='use';a.path=pa;a.state='walk';a.pose='walk';return pa.length;},
  _check(){const bad=[],seen=new Set(),q=[tileOf(AG[0])];seen.add(q[0].y*COLS+q[0].x);
    while(q.length){const c=q.shift();for(const[dx,dy]of[[1,0],[-1,0],[0,1],[0,-1]]){const x=c.x+dx,y=c.y+dy;if(free(x,y)&&!seen.has(y*COLS+x)){seen.add(y*COLS+x);q.push({x,y});}}}
    for(const o of OBJ)for(const sl of o.slots){if(o.movable)continue;if(!free(sl.ax,sl.ay))bad.push(o.id+'.'+sl.id+' blocked');else if(!seen.has(sl.ay*COLS+sl.ax))bad.push(o.id+'.'+sl.id+' unreachable');
      if(sl.ex!=null&&!seen.has(sl.ey*COLS+sl.ex))bad.push(o.id+'.'+sl.id+' exit');}
    for(const a of AG){const t=tileOf(a);if(!seen.has(t.y*COLS+t.x))bad.push('agent '+a.name+' stuck');}
    const cap={};const sp=AG[0].sp;for(const st in FORCE[sp]){cap[st]=0;for(const o of OBJ)for(const af of o.affs)if(af.sp.includes(sp)&&FORCE[sp][st].includes(af.act))cap[st]++;}
    return{bad,cap,free:seen.size};},
  _debugSlots(){
    const proto={};for(const a of AG)if(!proto[a.sp])proto[a.sp]=a;
    AG.length=0;let n=0;for(const o of OBJ)for(const s of o.slots)s.res=null;
    for(const o of OBJ){refreshMovable(o);for(const af of o.affs){const s=slotOf(o,af.slot);if(s.res)continue;const sp=af.sp[0],pr=proto[sp];if(!pr)continue;
      const a=addAgent({id:'dbg'+(n++),name:af.label,sp,c:pr.c,x:s.rx,y:s.ry});
      Object.assign(a,{frozen:1,lift:s.lift||0,state:'loop',slot:s,obj:o,aff:af,face:s.face,dir:s.face==='left'?-1:1,pose:af.special==='fetch'?'stand':af.pose});s.res=a;}}
    return n;},
  destroy(){dead=true;cancelAnimationFrame(raf);}
};
api.set({demo:!!opts.demo});
return api;
}
export const LivingScene={create:createLivingScene};
export {createLivingScene};
export default LivingScene;

