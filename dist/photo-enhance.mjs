// Property photo pipeline used by the office upload form:
// automatic enhancement (exposure, white balance, contrast, color, sharpness),
// resizing for the web, and the Shefa Nadlan logo burned into the pixels so the
// photo can't be reused without the brand.
import {brandLogo,brandPlacement} from "./brand.mjs";

const MAX_SIDE=2000;

// Pure pixel operation (RGBA array in place). Exported for tests.
export function enhancePixels(data) {
  const pixels=data.length/4;
  const hist=new Uint32Array(256);
  let sumR=0,sumG=0,sumB=0;
  for (let i=0;i<data.length;i+=4) {
    const r=data[i],g=data[i+1],b=data[i+2];
    sumR+=r;sumG+=g;sumB+=b;
    hist[(r*77+g*150+b*29)>>8]++;
  }
  // Levels: stretch the luminance range between the 0.5% and 99.5% points (only partly, to stay natural).
  const pick=fraction=>{let seen=0;for(let v=0;v<256;v++){seen+=hist[v];if(seen>=pixels*fraction) return v;}return 255;};
  let low=pick(.005),high=pick(.995);
  if (high-low<40) {low=0;high=255;}
  const stretch=255/Math.max(1,high-low);
  const blend=.7;
  // Gentle gray-world white balance, limited so real wall colors are not "corrected" away.
  const avg=(sumR+sumG+sumB)/3/pixels||1;
  const gain=value=>Math.min(1.12,Math.max(.9,1+((avg/(value/pixels||1))-1)*.5));
  const gr=gain(sumR),gg=gain(sumG),gb=gain(sumB);
  // Midtone lift for dark interior shots (gamma < 1 brightens).
  const mean=(sumR*.3+sumG*.59+sumB*.11)/pixels;
  const gamma=mean<95?.82:mean<120?.9:1;
  const curve=new Uint8ClampedArray(256);
  for (let v=0;v<256;v++) {
    let x=((v-low)*stretch)*blend+v*(1-blend);
    x=255*Math.pow(Math.min(1,Math.max(0,x/255)),gamma);
    const t=x/255; // soft S-curve: a little more contrast in the midtones
    curve[v]=255*(t-.12*Math.sin(2*Math.PI*t)/(2*Math.PI));
  }
  const saturation=1.12;
  for (let i=0;i<data.length;i+=4) {
    let r=curve[Math.min(255,data[i]*gr)|0],g=curve[Math.min(255,data[i+1]*gg)|0],b=curve[Math.min(255,data[i+2]*gb)|0];
    const l=r*.299+g*.587+b*.114;
    data[i]=l+(r-l)*saturation;data[i+1]=l+(g-l)*saturation;data[i+2]=l+(b-l)*saturation;
  }
  return {low,high,gamma,gains:[gr,gg,gb]};
}

// Light unsharp mask on the finished image (3x3), for crisp edges after resizing.
export function sharpenPixels(data,width,height,amount=.35) {
  const copy=new Uint8ClampedArray(data);
  const row=width*4;
  for (let y=1;y<height-1;y++) for (let x=1;x<width-1;x++) {
    const i=y*row+x*4;
    for (let c=0;c<3;c++) {
      const blur=(copy[i-row+c]+copy[i+row+c]+copy[i-4+c]+copy[i+4+c]+copy[i+c]*4)/8;
      data[i+c]=copy[i+c]+(copy[i+c]-blur)*amount*2;
    }
  }
}

async function loadImage(source) {
  if (typeof createImageBitmap==="function") {
    try {return await createImageBitmap(source,{imageOrientation:"from-image"});} catch {}
  }
  const image=new Image();
  image.src=typeof source==="string"?source:URL.createObjectURL(source);
  await image.decode();
  return image;
}

// Brightens dark areas (a room next to a bright window) without touching the bright ones.
// The gain follows a coarse, smoothed brightness map, so edges and textures keep their contrast.
export function liftShadows(data,width,height,strength=.45) {
  const step=Math.max(4,Math.round(Math.max(width,height)/64));
  const cols=Math.ceil(width/step), rows=Math.ceil(height/step);
  let map=new Float32Array(cols*rows);
  for (let cy=0;cy<rows;cy++) for (let cx=0;cx<cols;cx++) {
    let sum=0,count=0;
    for (let y=cy*step;y<Math.min(height,(cy+1)*step);y+=2) for (let x=cx*step;x<Math.min(width,(cx+1)*step);x+=2) {
      const i=(y*width+x)*4;
      sum+=data[i]*.299+data[i+1]*.587+data[i+2]*.114;count++;
    }
    map[cy*cols+cx]=sum/count;
  }
  for (let pass=0;pass<3;pass++) {
    const next=new Float32Array(map.length);
    for (let y=0;y<rows;y++) for (let x=0;x<cols;x++) {
      let sum=0,count=0;
      for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) {
        const nx=x+dx, ny=y+dy;
        if (nx>=0&&ny>=0&&nx<cols&&ny<rows) {sum+=map[ny*cols+nx];count++;}
      }
      next[y*cols+x]=sum/count;
    }
    map=next;
  }
  for (let i=0;i<map.length;i++) map[i]=1+strength*Math.max(0,1-map[i]/110);
  for (let y=0;y<height;y++) {
    const gy=Math.min(rows-1,Math.max(0,(y+.5)/step-.5)), y0=Math.floor(gy), y1=Math.min(rows-1,y0+1), fy=gy-y0;
    for (let x=0;x<width;x++) {
      const gx=Math.min(cols-1,Math.max(0,(x+.5)/step-.5)), x0=Math.floor(gx), x1=Math.min(cols-1,x0+1), fx=gx-x0;
      const gain=(map[y0*cols+x0]*(1-fx)+map[y0*cols+x1]*fx)*(1-fy)+(map[y1*cols+x0]*(1-fx)+map[y1*cols+x1]*fx)*fy;
      if (gain<=1.001) continue;
      const i=(y*width+x)*4;
      const top=Math.max(data[i],data[i+1],data[i+2]);
      const g=1+(gain-1)*(1-top/255); // highlights inside a dark area stay as they are
      data[i]*=g;data[i+1]*=g;data[i+2]*=g;
    }
  }
}

// Where the logo hides least: the corner with the least detail (sky, wall, floor). The usual corner,
// bottom right, wins unless another one is clearly calmer, so photos of one property look alike.
export function calmCorner(data,width,height,scale=.15) {
  const side=Math.max(4,Math.round(Math.min(width,height)*(scale+.05))), step=Math.max(1,Math.floor(side/64));
  const light=(x,y)=>{const i=(y*width+x)*4;return data[i]*.299+data[i+1]*.587+data[i+2]*.114;};
  let best="bottom-right", lowest=Infinity;
  for (const corner of ["bottom-right","bottom-left","top-right","top-left"]) {
    const x0=corner.endsWith("right")?Math.max(0,width-side):0, y0=corner.startsWith("bottom")?Math.max(0,height-side):0;
    let sum=0, count=0;
    for (let y=y0;y+step<Math.min(height,y0+side);y+=step) for (let x=x0;x+step<Math.min(width,x0+side);x+=step) {
      const here=light(x,y);
      sum+=Math.abs(here-light(x+step,y))+Math.abs(here-light(x,y+step));count++;
    }
    const detail=(sum/Math.max(1,count)+2)*(corner==="bottom-right"?1:1.5);
    if (detail<lowest) {lowest=detail;best=corner;}
  }
  return best;
}
// A wide panorama is short, so a logo measured by its short side would be too small.
export const fitScale=(width,height,scale)=>scale*Math.min(1.6,Math.max(1,Math.sqrt(Math.max(width,height)/Math.min(width,height)/1.5)));

// Draws the finished photo on a new canvas: enhanced (optional), resized and branded (optional).
// corner "auto": the logo's place and size follow the photo.
// watermark: opacity (0-1) of a large logo across the middle, which cropping a corner can't remove.
export async function renderPhoto(file,{enhance=true,brand=true,corner="bottom-right",scale=.13,maxSide=MAX_SIDE,watermark=0}={}) {
  const source=await loadImage(file);
  const w0=source.width||source.naturalWidth, h0=source.height||source.naturalHeight;
  const resize=Math.min(1,maxSide/Math.max(w0,h0));
  const width=Math.round(w0*resize), height=Math.round(h0*resize);
  const canvas=document.createElement("canvas");
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  ctx.imageSmoothingQuality="high";
  ctx.drawImage(source,0,0,width,height);
  if (enhance) {
    const image=ctx.getImageData(0,0,width,height);
    liftShadows(image.data,width,height);
    enhancePixels(image.data);
    sharpenPixels(image.data,width,height);
    ctx.putImageData(image,0,0);
  }
  if (brand) {
    const logo=await loadImage(brandLogo);
    const auto=corner==="auto", size=auto?fitScale(width,height,scale):scale;
    const box=brandPlacement({x:0,y:0,width,height},auto?calmCorner(ctx.getImageData(0,0,width,height).data,width,height,size):corner,size);
    if (watermark>0) {
      const size=Math.round(Math.min(width,height)*.5);
      ctx.save();
      ctx.globalAlpha=watermark;
      ctx.drawImage(logo,Math.round((width-size)/2),Math.round((height-size)/2),size,size);
      ctx.restore();
    }
    ctx.save();
    ctx.shadowColor="rgba(0,0,0,.35)";ctx.shadowBlur=Math.round(box.width*.08);
    ctx.drawImage(logo,box.x,box.y,box.width,box.height);
    ctx.restore();
  }
  source.close?.();
  return canvas;
}

export const canvasJpeg=(canvas,quality=.88)=>new Promise((resolve,reject)=>
  canvas.toBlob(blob=>blob?resolve(blob):reject(Error("שמירת התמונה נכשלה.")),"image/jpeg",quality));

// Returns the finished photo as a JPEG Blob.
export async function preparePhoto(file,options) {
  return canvasJpeg(await renderPhoto(file,options));
}

// For the photo folders: the finished photo and a small preview of it.
export async function photoWithThumb(file,options) {
  let canvas;
  try { canvas=await renderPhoto(file,options); }
  catch { throw Error("הדפדפן לא מצליח לפתוח את הקובץ"); }
  const photo=await canvasJpeg(canvas);
  const small=document.createElement("canvas"), ratio=Math.min(1,440/Math.max(canvas.width,canvas.height));
  small.width=Math.round(canvas.width*ratio); small.height=Math.round(canvas.height*ratio);
  const ctx=small.getContext("2d"); ctx.imageSmoothingQuality="high"; ctx.drawImage(canvas,0,0,small.width,small.height);
  const thumb=await canvasJpeg(small,.75);
  canvas.width=small.width=0; // iPhone frees canvas memory only this way
  return {photo,thumb};
}
