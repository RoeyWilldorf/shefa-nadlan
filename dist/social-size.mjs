// A finished folder photo (logo already in it) in the sizes of Facebook and Instagram. The whole photo is
// kept, so the logo is never cut: it stands on a blurred copy of itself, with the office's phones below.
// Sizes checked December 2026 (Buffer, Hootsuite): feed 1080x1350, story 1080x1920. The app covers about
// 250px at the top of a story and 340px at the bottom, and the Instagram profile grid trims the sides of a post.
import {brandContacts} from "./brand.mjs";

export const socialSizes={post:{label:"פוסט",width:1080,height:1350,top:36,bottom:36},story:{label:"סטורי",width:1080,height:1920,top:250,bottom:340}};
const SIDE=36, STRIP=132;

export function socialLayout(width,height,format) {
  const size=socialSizes[format], room=size.height-size.top-size.bottom-STRIP;
  const scale=Math.min((size.width-2*SIDE)/width,room/height);
  const w=Math.round(width*scale), h=Math.round(height*scale);
  return {x:Math.round((size.width-w)/2),y:size.top+Math.round((room-h)/2),w,h,strip:STRIP};
}
let font;
const loadFont=()=>font??=new FontFace("Shefa Social","url(/media/hebrew-bold.ttf)",{weight:"700"}).load().then(f=>document.fonts.add(f)).catch(()=>{});

export async function socialPhoto(blob,format) {
  const [photo]=await Promise.all([createImageBitmap(blob),loadFont()]);
  const {width,height}=socialSizes[format], box=socialLayout(photo.width,photo.height,format);
  const canvas=document.createElement("canvas"); canvas.width=width; canvas.height=height;
  const ctx=canvas.getContext("2d");
  ctx.imageSmoothingQuality="high";
  // Blur by shrinking and growing: works in every browser, unlike canvas filters. From the middle of a
  // side of the photo, where neither logo stands.
  let small=document.createElement("canvas"); small.width=18; small.height=Math.round(18*height/width);
  const part=Math.min(photo.width*.22,photo.height*width/height*.5), partHeight=part*height/width;
  small.getContext("2d").drawImage(photo,photo.width*.03,(photo.height-partHeight)/2,part,partHeight,0,0,small.width,small.height);
  for (const step of [72,288]) {
    const next=document.createElement("canvas"); next.width=step; next.height=Math.round(step*height/width);
    const c=next.getContext("2d"); c.imageSmoothingQuality="high"; c.drawImage(small,0,0,next.width,next.height); small=next;
  }
  ctx.drawImage(small,0,0,width,height);
  ctx.fillStyle="rgba(16,41,81,.45)"; ctx.fillRect(0,0,width,height);

  ctx.save();
  ctx.shadowColor="rgba(0,0,0,.45)"; ctx.shadowBlur=40; ctx.fillStyle="#102951";
  ctx.fillRect(box.x,box.y,box.w,box.h+box.strip);
  ctx.restore();
  ctx.drawImage(photo,box.x,box.y,box.w,box.h);
  ctx.fillStyle="#efc768"; ctx.fillRect(box.x,box.y+box.h,box.w,5);
  ctx.fillStyle="#fff"; ctx.textAlign="center"; ctx.textBaseline="middle";
  const text=Math.min(40,box.w*.052);
  ctx.font=`700 ${text}px "Shefa Social", Arial, sans-serif`;
  brandContacts.forEach((c,i)=>{
    const x=box.x+box.w*(i?.27:.73), y=box.y+box.h+box.strip/2+3;
    ctx.direction="rtl"; ctx.fillText(c.name,x,y-text*.62); ctx.direction="ltr"; ctx.fillText(c.display,x,y+text*.62);
  });
  photo.close();
  const result=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("הכנת התמונה נכשלה.")),"image/jpeg",.92));
  canvas.width=0;
  return result;
}
