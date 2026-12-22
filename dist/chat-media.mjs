// Designs and short vertical videos from a property's photos, made in the browser with the office's branding.
// Nothing is uploaded: photos the person adds here stay on their device.
import {brandContacts,brandLogo} from "./brand.mjs";

export const FORMATS={story:{label:"סטורי 9:16",width:1080,height:1920},post:{label:"פוסט 4:5",width:1080,height:1350},square:{label:"ריבוע",width:1080,height:1080}};
const NAVY="#102951",GOLD="#efc768",FONT='"Shefa Chat", Arial, sans-serif';
const nis=value=>new Intl.NumberFormat("he-IL").format(value);
export const priceText=m=>`${nis(m.price)} ₪${m.deal==="rent"?" לחודש":""}`;

let fonts;
const loadFonts=()=>fonts??=new FontFace("Shefa Chat","url(/media/hebrew-bold.ttf)",{weight:"700"}).load().then(f=>document.fonts.add(f)).catch(()=>{});
export async function loadPicture(source) {
  const image=new Image();
  image.src=typeof source==="string"?source:URL.createObjectURL(source);
  await image.decode();
  return image;
}
let logo;
const getLogo=()=>logo??=loadPicture(brandLogo);

// Largest crop of the photo that fills the box; zoom and drift (−1..1) move it slowly in a video.
export function cover(iw,ih,w,h,zoom=1,drift=0) {
  const scale=Math.max(w/iw,h/ih)*zoom, sw=w/scale, sh=h/scale;
  return {sx:(iw-sw)/2*(1+drift),sy:(ih-sh)/2,sw,sh};
}
function photo(ctx,image,x,y,w,h,zoom,drift) {
  const c=cover(image.naturalWidth,image.naturalHeight,w,h,zoom,drift);
  ctx.drawImage(image,c.sx,c.sy,c.sw,c.sh,x,y,w,h);
}
export function wrap(measure,textValue,width,max=3) {
  const lines=[];
  for (const word of String(textValue).split(/\s+/).filter(Boolean)) {
    const next=lines.length?`${lines.at(-1)} ${word}`:word;
    if (lines.length&&measure(next)<=width) lines[lines.length-1]=next; else lines.push(word);
  }
  if (lines.length>max) { lines.length=max; lines[max-1]+="…"; }
  return lines;
}
// Draws right-to-left lines and returns the y below them.
function words(ctx,textValue,{x,y,width,size,color="#fff",align="right",max=3,gap=1.18}) {
  ctx.font=`700 ${size}px ${FONT}`;ctx.fillStyle=color;ctx.textAlign=align;ctx.direction="rtl";ctx.textBaseline="top";
  for (const line of wrap(t=>ctx.measureText(t).width,textValue,width,max)) { ctx.fillText(line,x,y,width); y+=size*gap; }
  return y;
}
const lineCount=(ctx,textValue,width,size,max)=>{ctx.font=`700 ${size}px ${FONT}`;return wrap(t=>ctx.measureText(t).width,textValue,width,max).length;};
function contacts(ctx,w,y,size,color="#fff") {
  ctx.font=`700 ${size}px ${FONT}`;ctx.fillStyle=color;ctx.textBaseline="middle";ctx.textAlign="center";
  brandContacts.forEach((c,i)=>{ const x=w*(i?.27:.73); ctx.direction="rtl"; ctx.fillText(c.name,x,y-size*.62); ctx.direction="ltr"; ctx.fillText(c.display,x,y+size*.62); });
}
function shade(ctx,w,from,to,strength=.88) {
  const g=ctx.createLinearGradient(0,from,0,to);
  g.addColorStop(0,"rgba(16,41,81,0)");g.addColorStop(1,`rgba(16,41,81,${strength})`);
  ctx.fillStyle=g;ctx.fillRect(0,from,w,to-from);
}

export async function drawDesign(canvas,{media,headline,subtitle,format},picture) {
  await loadFonts();
  const badge=await getLogo(), {width:w,height:h}=FORMATS[format]||FORMATS.post, ctx=canvas.getContext("2d");
  canvas.width=w;canvas.height=h;
  const m=w*.07, bar=w*.15, inner=w-2*m, big=format==="story"?92:78;
  ctx.fillStyle=NAVY;ctx.fillRect(0,0,w,h);
  if (picture) photo(ctx,picture,0,0,w,h-bar);
  const facts=[...media.facts,media.place].join(" · ");
  const block=lineCount(ctx,headline,inner,big,2)*big*1.18+(subtitle?lineCount(ctx,subtitle,inner,44,2)*44*1.3:0)+lineCount(ctx,facts,inner,42,2)*42*1.3+70*1.35+60;
  const top=h-bar-block-m*.6;
  shade(ctx,w,Math.max(0,top-w*.35),h-bar,.95);
  let y=words(ctx,headline,{x:w-m,y:top,width:inner,size:big,max:2});
  if (subtitle) y=words(ctx,subtitle,{x:w-m,y:y+6,width:inner,size:44,color:"#f4ecd5",max:2,gap:1.3});
  ctx.fillStyle=GOLD;ctx.fillRect(w-m-120,y+12,120,6);
  y=words(ctx,priceText(media),{x:w-m,y:y+36,width:inner,size:70,color:GOLD,max:1,gap:1.3});
  words(ctx,facts,{x:w-m,y,width:inner,size:42,max:2,gap:1.3});
  const tag=media.deal==="rent"?"להשכרה":"למכירה";
  ctx.font=`700 46px ${FONT}`;const tw=ctx.measureText(tag).width+64, ty=format==="story"?210:m;
  ctx.fillStyle=GOLD;ctx.beginPath();ctx.roundRect(w-m-tw,ty,tw,82,41);ctx.fill();
  ctx.fillStyle=NAVY;ctx.textAlign="center";ctx.textBaseline="middle";ctx.direction="rtl";ctx.fillText(tag,w-m-tw/2,ty+43);
  ctx.drawImage(badge,m,ty-20,150,150);
  ctx.fillStyle=NAVY;ctx.fillRect(0,h-bar,w,bar);ctx.fillStyle=GOLD;ctx.fillRect(0,h-bar,w,5);
  contacts(ctx,w,h-bar/2+3,42);
}

// ---------- video ----------
const TYPES=["video/mp4;codecs=avc1.640028","video/mp4;codecs=avc1.42E01F","video/mp4","video/webm;codecs=vp9","video/webm"];
export const canMakeVideo=()=>typeof VideoEncoder!=="undefined"||Boolean(videoType());
const videoType=()=>typeof MediaRecorder==="undefined"||!HTMLCanvasElement.prototype.captureStream?null:TYPES.find(t=>MediaRecorder.isTypeSupported(t))||null;
const SLIDE=2.8,FADE=.5,END=3;
export const videoSeconds=photos=>photos*SLIDE+END;
const ease=t=>1-Math.pow(1-Math.min(1,Math.max(0,t)),3);

export function drawFrame(ctx,w,h,t,{media,headline,captions},pictures,badge) {
  const u=w/720, slides=pictures.length, end=slides*SLIDE, m=48*u;
  ctx.globalAlpha=1;ctx.fillStyle=NAVY;ctx.fillRect(0,0,w,h);
  if (t<end) {
    const i=Math.min(slides-1,Math.floor(t/SLIDE)), into=t-i*SLIDE;
    const show=(k,time)=>photo(ctx,pictures[k],0,0,w,h,1.04+.03*time,(k%2?1:-1)*(.25-.16*time));
    if (i>0&&into<FADE) { show(i-1,SLIDE+into); ctx.globalAlpha=into/FADE; }
    show(i,into);ctx.globalAlpha=1;
    shade(ctx,w,h*.5,h,.9);
    ctx.drawImage(badge,m,96*u,96*u,96*u);
    const a=ease((into-.2)/.5), first=i===0, caption=first?headline:captions[(i-1)%Math.max(1,captions.length)]||media.place, size=(first?68:58)*u;
    ctx.globalAlpha=a;
    const y=words(ctx,caption,{x:w-m,y:h*.68+(1-a)*36*u,width:w-2*m,size,max:3});
    ctx.fillStyle=GOLD;ctx.fillRect(w-m-90*u*a,y+8*u,90*u*a,5*u);
    if (first) words(ctx,`${priceText(media)} · ${media.place}`,{x:w-m,y:y+28*u,width:w-2*m,size:36*u,color:GOLD,max:2});
    ctx.globalAlpha=1;
  } else {
    const a=ease((t-end)/.6), size=230*u;
    ctx.globalAlpha=a;ctx.drawImage(badge,(w-size)/2,h*.2,size,size);
    let y=words(ctx,priceText(media),{x:w/2,y:h*.42,width:w-2*m,size:64*u,color:GOLD,align:"center",max:1,gap:1.4});
    y=words(ctx,[...media.facts,media.place].join(" · "),{x:w/2,y,width:w-2*m,size:38*u,align:"center",max:3,gap:1.35});
    words(ctx,"לתיאום סיור",{x:w/2,y:h*.66,width:w-2*m,size:44*u,align:"center",max:1});
    contacts(ctx,w,h*.77,40*u);ctx.globalAlpha=1;
  }
}

// An ordinary MP4 (index first, one piece) opens on iPhone, WhatsApp and Instagram. A browser recording is
// split into fragments, which many players refuse, so we encode frame by frame and record only as a fallback.
const FPS=30, BITRATE=6000000;
const mp4Tools=()=>import("./mp4.mjs?v=1");
const mp4Output=lib=>new lib.Output({format:new lib.Mp4OutputFormat({fastStart:"in-memory"}),target:new lib.BufferTarget()});
const mp4File=output=>({blob:new Blob([output.target.buffer],{type:"video/mp4"}),extension:"mp4"});

export async function makeVideo(canvas,data,pictures,onProgress=()=>{}) {
  const w=720, h=1280, lib=await mp4Tools().catch(()=>null);
  if (lib&&await lib.canEncodeVideo("avc",{width:w,height:h,bitrate:BITRATE}).catch(()=>false)) {
    try { return await encodeVideo(lib,canvas,data,pictures,onProgress); } catch(error) { console.warn("video encoding failed, recording instead",error); }
  }
  const recorded=await recordVideo(canvas,data,pictures,onProgress);
  if (!lib||recorded.extension!=="mp4") return recorded;
  try {
    const output=mp4Output(lib), input=new lib.Input({source:new lib.BlobSource(recorded.blob),formats:[lib.MP4]});
    const conversion=await lib.Conversion.init({input,output});
    await conversion.execute();
    return mp4File(output);
  } catch(error) { console.warn("video repackaging failed",error); return recorded; }
}

async function encodeVideo(lib,canvas,data,pictures,onProgress) {
  await loadFonts();
  const badge=await getLogo(), w=720, h=1280, frames=Math.round(videoSeconds(pictures.length)*FPS), ctx=canvas.getContext("2d",{alpha:false});
  canvas.width=w;canvas.height=h;
  const output=mp4Output(lib), source=new lib.CanvasSource(canvas,{codec:"avc",bitrate:BITRATE,keyFrameInterval:2});
  output.addVideoTrack(source,{frameRate:FPS});
  try {
    await output.start();
    for (let i=0;i<frames;i++) {
      drawFrame(ctx,w,h,i/FPS,data,pictures,badge);
      await source.add(i/FPS,1/FPS);
      // Let the page repaint so the progress stays visible.
      if (i%10===0) { onProgress(i/frames); await new Promise(resolve=>setTimeout(resolve)); }
    }
    await output.finalize();
  } catch(error) { await output.cancel().catch(()=>{}); throw error; }
  onProgress(1);
  return mp4File(output);
}

// Fallback: records in real time, so a 5-photo video takes about 17 seconds. The page must stay open and visible.
async function recordVideo(canvas,data,pictures,onProgress=()=>{}) {
  const type=videoType();
  if (!type) throw Error("הדפדפן הזה לא תומך ביצירת וידאו. נסו ב-Chrome או ב-Safari מעודכן.");
  await loadFonts();
  const badge=await getLogo(), w=720, h=1280, total=videoSeconds(pictures.length), ctx=canvas.getContext("2d",{alpha:false});
  canvas.width=w;canvas.height=h;drawFrame(ctx,w,h,0,data,pictures,badge);
  const stream=canvas.captureStream(30), recorder=new MediaRecorder(stream,{mimeType:type,videoBitsPerSecond:BITRATE}), chunks=[];
  recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
  const finished=new Promise((resolve,reject)=>{recorder.onstop=resolve;recorder.onerror=()=>reject(Error("יצירת הסרטון נכשלה."));});
  recorder.start(500);
  const started=performance.now();
  try {
    await new Promise((resolve,reject)=>{
      const tick=()=>{
        if (document.hidden) return reject(Error("הסרטון נעצר כי המסך הוחלף. השאירו את העמוד פתוח ונסו שוב."));
        const t=(performance.now()-started)/1000;
        drawFrame(ctx,w,h,Math.min(t,total-.01),data,pictures,badge);onProgress(Math.min(1,t/total));
        t<total?requestAnimationFrame(tick):resolve();
      };
      document.addEventListener("visibilitychange",()=>{if(document.hidden)reject(Error("הסרטון נעצר כי המסך הוחלף. השאירו את העמוד פתוח ונסו שוב."));},{once:true});
      requestAnimationFrame(tick);
    });
  } finally { if (recorder.state!=="inactive") recorder.stop(); await finished; stream.getTracks().forEach(track=>track.stop()); }
  return {blob:new Blob(chunks,{type:type.split(";")[0]}),extension:type.startsWith("video/mp4")?"mp4":"webm"};
}
