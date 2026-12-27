// The virtual tour that clients open (/tour/<property>). Each room is one picture on a WebGL canvas.
// With a depth map (made by tour-depth.mjs) the viewer can step into the photo; without one, only look around.
const $=i=>document.getElementById(i),stage=$('stage'),cv=$('cv'),D=Math.PI/180;
const still=matchMedia('(prefers-reduced-motion:reduce)').matches;
const rooms=JSON.parse($('tour-data').textContent);
// Rooms whose picture stays in the graphics memory: a phone can't hold a whole house.
const KEEP=4, recent=[];
const gl=cv.getContext('webgl',{alpha:false});
const VS='attribute vec2 p;varying vec2 q;void main(){q=p;gl_Position=vec4(p,0.,1.);}';
// k: 0 a regular photo, 1 a panorama (cylinder), 2 a full 360 photo (sphere).
// o: where the viewer stands, in metres. w: inverse depth (near, far). e: there is a depth map.
const FS=`precision highp float;varying vec2 q;uniform sampler2D t,m;uniform vec2 f,s,w;uniform vec2 r;uniform vec3 o;uniform float k,a,e;
float D(vec2 g){return mix(w.y,w.x,texture2D(m,vec2(.5+g.x/s.x*.5,.5-g.y/s.y*.5)).r);}
void main(){vec3 d=vec3(q.x*f.x,q.y*f.y,1.);
float c=cos(r.y),n=sin(r.y);d=vec3(d.x,d.y*c+d.z*n,d.z*c-d.y*n);
c=cos(r.x);n=sin(r.x);d=vec3(d.x*c+d.z*n,d.y,d.z*c-d.x*n);
vec2 u;if(k<.5){vec2 g=d.xy/d.z;
if(e>.5){float hi=min(w.x*1.02,1./(o.z+.12)),lo=w.y,pw=hi;bool out_=false;vec2 l=g,b=o.xy-g*o.z;
for(int i=0;i<=32;i++){float v=mix(hi,lo,float(i)/32.);vec2 h=g+b*v;float x=D(h)-v;
if(x<0.){out_=true;pw=v;l=h;}else if(out_){for(int j=0;j<5;j++){float c=(pw+v)*.5;if(D(g+b*c)-c<0.)pw=c;else v=c;}l=g+b*v;break;}
if(i==32)l=h;}
g=l;}
u=g/s;}else{float y=atan(d.x,d.z);u=k<1.5?vec2(y/s.x,d.y/length(d.xz)/s.y):vec2(y/s.x,asin(d.y/length(d))/s.y);}
gl_FragColor=vec4(texture2D(t,vec2(.5+u.x*.5,.5-u.y*.5)).rgb,a);}`;
let U={},cur=0,yaw=0,pitch=0,zoom=1,pos=[0,0,0],goal=null,old=null,t0=0,auto=false,autoT=0,vel=0,dirty=true;
if(!gl)$('hint').textContent='הדפדפן הזה לא תומך בסיור. אפשר לראות את התמונות בדף הנכס.';
else{
 const pr=gl.createProgram();for(const[a,b]of[[gl.VERTEX_SHADER,VS],[gl.FRAGMENT_SHADER,FS]]){const s=gl.createShader(a);gl.shaderSource(s,b);gl.compileShader(s);gl.attachShader(pr,s);}
 gl.linkProgram(pr);gl.useProgram(pr);
 gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
 gl.enableVertexAttribArray(0);gl.bindAttribLocation(pr,0,'p');gl.linkProgram(pr);gl.useProgram(pr);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
 for(const n of['f','s','r','k','a','o','w','e','t','m'])U[n]=gl.getUniformLocation(pr,n);
 gl.uniform1i(U.t,0);gl.uniform1i(U.m,1);
 gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
}
// half: half the size of the picture. A tangent for a photo; radians across for a panorama.
function shape(r,w,h){
 const a=w/h;
 if(r.pano&&a>1.95&&a<2.05){r.kind=2;r.half=[Math.PI,Math.PI/2];}
 else if(r.pano){r.kind=1;const v=Math.tan(31*D);r.half=[Math.min(Math.PI,a*v),v];}
 else{r.kind=0;const x=a>=1?Math.tan(33*D):Math.tan(33*D)*a;r.half=[x,x/a];}
 r.full=r.kind&&r.half[0]>Math.PI-.02;
}
async function load(r){
 if(r.tex)return;
 return r.wait??=(async()=>{
 const im=new Image();im.src=r.src;await im.decode();
 const m=Math.min(4096,gl.getParameter(gl.MAX_TEXTURE_SIZE)),k=Math.min(1,m/Math.max(im.naturalWidth,im.naturalHeight));
 const c=document.createElement('canvas');c.width=Math.round(im.naturalWidth*k);c.height=Math.round(im.naturalHeight*k);c.getContext('2d').drawImage(im,0,0,c.width,c.height);
 shape(r,c.width,c.height);
 const up=(c,u)=>{const x=gl.createTexture();gl.activeTexture(gl.TEXTURE0+u);gl.bindTexture(gl.TEXTURE_2D,x);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,c);
 for(const[a,b]of[[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE],[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR]])gl.texParameteri(gl.TEXTURE_2D,a,b);return x};
 if(r.depth){const di=new Image();di.src=r.depth.map;if(await di.decode().then(()=>true,()=>false)){const q=document.createElement('canvas');q.width=di.width;q.height=di.height;const x=q.getContext('2d',{willReadFrequently:true});x.drawImage(di,0,0);
  r.dw=q.width;r.dh=q.height;const p=x.getImageData(0,0,q.width,q.height).data;r.map=Float32Array.from({length:q.width*q.height},(_,i)=>r.depth.far+(r.depth.near-r.depth.far)*p[i*4]/255);r.dtex=up(q,1);}}
 const tex=up(c,0);
 r.tex=tex;})().catch(error=>{r.wait=null;throw error;});
}
const asp=()=>cv.clientWidth/Math.max(1,cv.clientHeight);
// Where a point of the screen falls in the picture; 1 is the picture's edge.
function hit(r,x,y,f,yw,pt){
 let d=[x*f*asp(),y*f,1],c=Math.cos(pt),n=Math.sin(pt);d=[d[0],d[1]*c+d[2]*n,d[2]*c-d[1]*n];
 c=Math.cos(yw);n=Math.sin(yw);d=[d[0]*c+d[2]*n,d[1],d[2]*c-d[0]*n];
 if(r.kind===0)return d[2]<.05?[9,9]:[d[0]/d[2]/r.half[0],d[1]/d[2]/r.half[1]];
 const a=Math.atan2(d[0],d[2]),h=Math.hypot(d[0],d[2]);
 return[r.full?0:a/r.half[0],r.kind===2?0:d[1]/h/r.half[1]];
}
const EDGE=[[-1,-1],[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0]];
const fits=(r,f,y,p)=>EDGE.every(e=>{const h=hit(r,e[0],e[1],f,y,p);return Math.abs(h[0])<=1&&Math.abs(h[1])<=1});
function maxFov(r,y,p){let a=.02,b=r.kind===2?Math.tan(38*D):1.2;if(fits(r,b,y,p))return b;for(let i=0;i<16;i++){const m=(a+b)/2;fits(r,m,y,p)?a=m:b=m}return a}
function base(r){return maxFov(r,0,0)*(asp()>1.2&&r.kind===0?.84:.94)}
// Limits the turn so the edges of the picture never show.
function clamp(r,y,p,z){
 const f=base(r)/z;
 if(r.full)y=((y+Math.PI)%(2*Math.PI)+2*Math.PI)%(2*Math.PI)-Math.PI;
 if(r.kind===2)return[y,Math.max(-1.1,Math.min(1.1,p)),f];
 if(fits(r,f,y,p))return[y,p,f];
 const back=(g)=>{let a=0,b=1;for(let i=0;i<16;i++){const m=(a+b)/2;g(m)?a=m:b=m}return a};
 if(!fits(r,f,y,0)){const k=back(m=>fits(r,f,y*m,0));y*=k}
 p*=back(m=>fits(r,f,y,p*m));
 return[y,p,f];
}
const dir=(r,u,v)=>{const x=(u*2-1)*r.half[0],y=(1-v*2)*r.half[1];return r.kind===0?[Math.atan(x),Math.atan(y*Math.cos(Math.atan(x)))]:[x,r.kind===1?Math.atan(y):y]};
const inv=(r,x,y)=>r.map[Math.max(0,Math.min(r.dh-1,Math.round((.5-y/r.half[1]*.5)*(r.dh-1))))*r.dw+Math.max(0,Math.min(r.dw-1,Math.round((.5+x/r.half[0]*.5)*(r.dw-1))))];
const ray=(x,y)=>{const f=base(rooms[cur])/zoom;let d=[x*f*asp(),y*f,1],c=Math.cos(pitch),n=Math.sin(pitch);d=[d[0],d[1]*c+d[2]*n,d[2]*c-d[1]*n];c=Math.cos(yaw);n=Math.sin(yaw);return[d[0]*c+d[2]*n,d[1],d[2]*c-d[0]*n]};
// The point of the room seen from o in direction d, in metres. The same search as in the shader.
function march(r,o,d){const g=[d[0]/d[2],d[1]/d[2]],b=[o[0]-g[0]*o[2],o[1]-g[1]*o[2]],hi=Math.min(r.depth.near*1.02,1/(o[2]+.12)),lo=r.depth.far;let out=false,v=lo;
 for(let i=0;i<=96;i++){v=hi+(lo-hi)*i/96;const x=inv(r,g[0]+b[0]*v,g[1]+b[1]*v)-v;if(x<0)out=true;else if(out)break}
 return[(g[0]+b[0]*v)/v,(g[1]+b[1]*v)/v,1/v]}
// A small step against the turn, so depth is felt while dragging and the edges stay out of sight.
function eye(r,y,p){if(!r.map)return[0,0,0];const m=Math.max(.02,clamp(r,1.4,0,zoom)[0]);return[p[0]-.16*Math.max(-1,Math.min(1,y/m)),p[1],p[2]]}
function paint(r,y,p,f,a,o){gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,r.dtex||r.tex);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,r.tex);
 gl.uniform1f(U.e,r.map?1:0);if(r.map)gl.uniform2f(U.w,r.depth.near,r.depth.far);gl.uniform3f(U.o,...o);
 gl.uniform2f(U.f,f*asp(),f);gl.uniform2f(U.s,...r.half);gl.uniform2f(U.r,y,p);gl.uniform1f(U.k,r.kind);gl.uniform1f(U.a,a);gl.drawArrays(gl.TRIANGLES,0,3)}
const spotAt=(r,s)=>{const x=(s.u*2-1)*r.half[0],y=(1-s.v*2)*r.half[1],z=1/inv(r,x,y);return[x*z,y*z,z]};
function place(r,f){
 const w=cv.clientWidth,h=cv.clientHeight;
 r.spots.forEach((s,i)=>{const b=$('spots').children[i];if(!b)return;
  const[az,el]=dir(r,s.u,s.v);let d=[Math.sin(az)*Math.cos(el),Math.sin(el),Math.cos(az)*Math.cos(el)];if(r.map){const P=spotAt(r,s),o=eye(r,yaw,pos);d=P.map((v,j)=>v-o[j])}
  let c=Math.cos(yaw),n=Math.sin(yaw);d=[d[0]*c-d[2]*n,d[1],d[2]*c+d[0]*n];c=Math.cos(pitch);n=Math.sin(pitch);d=[d[0],d[1]*c-d[2]*n,d[2]*c+d[1]*n];
  let x=(d[0]/d[2]/f/asp()*.5+.5)*w,yy=(.5-d[1]/d[2]/f*.5)*h;const bw=b.offsetWidth/2+10;
  // An arrow outside the screen waits at its edge, so the way out is always visible.
  if(d[2]<=0)x=d[0]>0?w:0;
  x=Math.max(bw,Math.min(w-bw,x));yy=Math.max(100,Math.min(h-92,yy));
  b.style.transform=`translate(${x}px,${yy}px) translate(-50%,-50%)`;});
}
function draw(now){
 const r=rooms[cur];if(!gl||!r.tex)return;
 const dpr=Math.min(1.75,devicePixelRatio||1)*(moving?quality:1),w=Math.round(cv.clientWidth*dpr),h=Math.round(cv.clientHeight*dpr);
 if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h}
 gl.viewport(0,0,w,h);
 let f;[yaw,pitch,f]=clamp(r,yaw,pitch,zoom);
 const k=old?Math.min(1,(now-t0)/old.ms):1,S=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x)};
 $('spots').style.visibility=k<1?'hidden':'';
 if(old&&k<1){const e=S(k),L=(a,b)=>a+(b-a)*e,y=L(old.y0,old.y),o=old.o0.map((v,i)=>L(v,old.o[i])),a=S((k-old.cut)/(1-old.cut));
  paint(old.r,y,L(old.p0,old.p),old.r.map?old.f:old.f*(1-.4*e),1,o);if(a>0)paint(r,yaw,pitch,f,a,eye(r,yaw,pos))}
 else{old=null;paint(r,yaw,pitch,f,1,eye(r,yaw,pos))}
 $('back').hidden=!(pos[2]>.15||zoom>1.1);
 place(r,f);
}
let asked=0,started=false;
async function go(i,from){
 if(from)$("hint").classList.add("off");
 const r=rooms[i],prev=rooms[cur];
 if(!gl)return;
 const ask=++asked;
 try{await load(r)}catch{if(ask===asked){$('hint').textContent='התמונה לא נטענה. בדקו את החיבור ונסו שוב.';$('hint').classList.remove('off')}return}
 if(ask!==asked)return; // another room was chosen meanwhile
 if(prev.tex&&prev!==r&&!still){
  const o0=eye(prev,yaw,pos),f=base(prev)/zoom,s=from?dir(prev,from.u,from.v):[yaw,pitch],[y,p]=clamp(prev,s[0],s[1],zoom);
  let o=o0;if(from&&prev.map){const P=spotAt(prev,from);o=[P[0]*.5,P[1]*.2,P[2]*.5]}
  old={r:prev,f,y0:yaw,p0:pitch,y,p,o0,o,ms:from&&prev.map?1300:600,cut:from&&prev.map?.62:0};t0=performance.now()}
 cur=i;zoom=1;vel=0;pitch=0;goal=null;pos=[0,0,0];yaw=clamp(r,dir(r,r.look??.5,.5)[0],0,1)[0];autoT=performance.now();
 if(!started){started=true;$('hint').textContent=rooms.some(x=>x.depth)?'לחיצה על מקום בחדר: מתקרבים אליו. גרירה: מסתכלים מסביב':'גררו את התמונה כדי להסתכל מסביב'}
 $('room').textContent=r.name;
 $('spots').innerHTML='';
 for(const s of r.spots){const b=document.createElement('button');b.className='spot';b.innerHTML='<i><svg viewBox="0 0 16 16" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5"/></svg></i>';b.append(rooms.find(x=>x.id===s.to).name);b.onclick=()=>{stop();go(rooms.findIndex(x=>x.id===s.to),s)};$('spots').append(b)}
 [...$('rooms').children].forEach((b,n)=>b.setAttribute('aria-current',n===i));
 const n=$('rooms').children[i];n&&$('rooms').scrollBy({left:n.getBoundingClientRect().left+n.offsetWidth/2-innerWidth/2,behavior:still?'auto':'smooth'});
 dirty=true;
 const next=rooms[(i+1)%rooms.length];
 load(next).catch(()=>{}).then(()=>{for(const x of [next,r]){const n=recent.indexOf(x);if(n>=0)recent.splice(n,1);recent.push(x)}
  while(recent.length>KEEP){const x=recent.shift();if(old?.r===x||x===rooms[cur]){recent.push(x);break}for(const k of['tex','dtex'])if(x[k])gl.deleteTexture(x[k]);x.tex=x.dtex=x.wait=null}});
}
function strip(){$('rooms').innerHTML='';rooms.forEach((r,i)=>{const b=document.createElement('button'),m=document.createElement('img');m.src=r.src;m.alt='';m.loading='lazy';b.append(m,r.name);b.onclick=()=>{stop();go(i)};$('rooms').append(b)})}
function stop(){auto=false;$('play').textContent='סיור אוטומטי';$('play').setAttribute('aria-pressed','false')}
$('play').onclick=()=>{if(auto)return stop();auto=true;$('hint').classList.add('off');$('play').textContent='עצירה';$('play').setAttribute('aria-pressed','true');autoT=performance.now()};
// Drag, pinch, wheel and keyboard.
const pts=new Map();let gap=0;
const turn=(dx,dy)=>{const f=base(rooms[cur])/zoom,h=cv.clientHeight;yaw-=dx/h*2*f;pitch+=dy/h*2*f;dirty=true};
stage.addEventListener('pointerdown',e=>{if(e.target.closest('button'))return;stop();vel=0;down=pts.size?null:[e.clientX,e.clientY,performance.now()];pts.set(e.pointerId,[e.clientX,e.clientY]);stage.setPointerCapture(e.pointerId);stage.classList.add('drag');gap=0});
stage.addEventListener('pointermove',e=>{const p=pts.get(e.pointerId);if(!p)return;const dx=e.clientX-p[0],dy=e.clientY-p[1];pts.set(e.pointerId,[e.clientX,e.clientY]);
 if(pts.size===2){const[a,b]=[...pts.values()],g=Math.hypot(a[0]-b[0],a[1]-b[1]);if(gap)step(Math.log(g/gap)*1.6);gap=g;dirty=true}
 else{turn(dx,dy);vel=dx;$('hint').classList.add('off')}});
// A step forward or back. Without a depth map: zoom.
function step(m){const r=rooms[cur];if(!r.map){zoom=Math.max(1,Math.min(3,zoom*Math.exp(m)));dirty=true;return}
 const o=goal||pos;if(m<0){const k=Math.max(0,1+m/Math.max(.3,o[2]));goal=o.map(v=>v*k)}else walk(ray(0,0),m)}
function walk(d,m){const r=rooms[cur],o=goal||pos,P=march(r,pos,d),z=Math.min(P[2]*.36,m?o[2]+m:pos[2]+(P[2]-pos[2])*.3,3);if(z<=o[2]+.01)return;const k=(z-o[2])/(P[2]-o[2]);goal=[o[0]+(P[0]-o[0])*k,o[1]+(P[1]-o[1])*k*.35,z];dirty=true}
function tap(e){const r=rooms[cur];if(!r.map||old)return;$('hint').classList.add('off');const b=cv.getBoundingClientRect();walk(ray((e.clientX-b.left)/b.width*2-1,1-(e.clientY-b.top)/b.height*2))}
let down=null;
const up=e=>{if(e.type==='pointerup'&&pts.size===1&&down&&Math.hypot(e.clientX-down[0],e.clientY-down[1])<8&&performance.now()-down[2]<400)tap(e);pts.delete(e.pointerId);gap=0;if(!pts.size)stage.classList.remove('drag');dirty=true};
stage.addEventListener('pointerup',up);stage.addEventListener('pointercancel',e=>{vel=0;up(e)});
stage.addEventListener('wheel',e=>{e.preventDefault();stop();step(-e.deltaY*.0025);dirty=true},{passive:false});
stage.addEventListener('keydown',e=>{if(e.target!==stage)return;const k={ArrowLeft:[40,0],ArrowRight:[-40,0]}[e.key],w={ArrowUp:.4,ArrowDown:-.4,'+':.4,'-':-.4}[e.key];if(k||w){e.preventDefault();stop();$('hint').classList.add('off')}if(k)turn(...k);if(w)step(w)});
$('back').onclick=()=>{stop();zoom=1;goal=[0,0,0];dirty=true};
$('more').onclick=()=>{stop();$('info').showModal()};$('close').onclick=()=>$('info').close();
$('info').addEventListener('click',e=>{if(e.target===$('info'))$('info').close()});
new ResizeObserver(()=>{dirty=true}).observe(stage);
// A slow device draws fewer pixels while moving and returns to full sharpness when it stops.
let last=0,quality=1,slow=0,moving=false;
function loop(now){
 const gapMs=now-last,dt=Math.min(50,gapMs);last=now;
 if(moving&&gapMs<1000){slow=slow*.8+gapMs*.2;if(slow>34&&quality>.4){quality*=.8;slow=20}}
 if(auto&&!old&&!still){const r=rooms[cur],y=yaw;yaw+=dt*.00006*(r.dir||1);const c=clamp(r,yaw,pitch,zoom)[0];if(Math.abs(c-yaw)>1e-4&&!r.full)r.dir=-(r.dir||1);dirty=true}
 if(auto&&!old&&!still&&rooms[cur].map&&!goal){const r=rooms[cur],P=march(r,pos,ray(0,0));if(pos[2]<P[2]*.25)pos=pos.map((v,i)=>v+(P[i]-v)/P[2]*dt*.00022*(i===1?.35:1));dirty=true}
 if(goal&&!old){const k=still?1:1-Math.pow(.005,dt/1000);pos=pos.map((v,i)=>v+(goal[i]-v)*k);if(Math.hypot(...pos.map((v,i)=>v-goal[i]))<.004){pos=goal;goal=null}dirty=true}
 if(auto&&now-autoT>7000){autoT=now;go((cur+1)%rooms.length)}
 if(!pts.size&&Math.abs(vel)>.3&&!still){turn(vel*dt/16,0);vel*=Math.pow(.93,dt/16)}
 if(dirty||old){dirty=false;moving=true;draw(now)}else if(moving){moving=false;if(quality<1)draw(now)}
 requestAnimationFrame(loop);
}
for(const r of rooms)r.pano=r.kind==='pano';
strip();go(0).then(()=>requestAnimationFrame(loop));
cv.addEventListener('webglcontextlost',event=>{event.preventDefault();location.reload()});
