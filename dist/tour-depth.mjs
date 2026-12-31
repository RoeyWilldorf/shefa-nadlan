// Web Worker of /office/tours: estimates how far every point of a photo is, so clients can step into it.
// Runs in the office browser, nothing is sent anywhere. The runtime (15 MB) and the model (27 MB, Depth
// Anything V2 Metric Indoor Small, Apache 2.0) are too big for the Worker, so they are fetched once from
// their public homes, checked against a fixed SHA-256 and kept in the browser's cache.
const FILES={
  runtime:["https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs","51bd7168175767324ab0acfcfc4ca94a096a3826e3ebac9ccc4f195eb865f8dd"],
  wasm:["https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm","4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d"],
  model:["https://huggingface.co/Rishabh12j/depth-anything-v2-metric-indoor-small-ONNX/resolve/9997d351b740748a0e9d6fa9ccd307a2d7553732/onnx/model_quantized.onnx","8f2f0517c453c2f92020ba69bd954557d58e318a2aec9bb76dd8bbfd507b386e"],
};
const CACHE="shefa-tour-depth-1";
const MEAN=[.485,.456,.406], STD=[.229,.224,.225];

async function download([url,sha]) {
  const store=await caches.open(CACHE).catch(()=>null);
  const matches=async bytes=>[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(b=>b.toString(16).padStart(2,"0")).join("")===sha;
  const kept=await store?.match(url);
  if (kept) { const bytes=await kept.arrayBuffer(); if (await matches(bytes)) return bytes; await store.delete(url); }
  const response=await fetch(url,{referrerPolicy:"no-referrer",credentials:"omit"});
  if (!response.ok) throw Error(`download ${response.status}`);
  const bytes=await response.arrayBuffer();
  if (!await matches(bytes)) throw Error("unexpected file");
  await store?.put(url,new Response(bytes.slice(0))).catch(()=>{}); // no room: works, downloads again next time
  return bytes;
}

let ready=null, ort=null;
async function prepare() {
  const [runtime,wasm,model]=await Promise.all([download(FILES.runtime),download(FILES.wasm),download(FILES.model)]);
  const url=URL.createObjectURL(new Blob([runtime],{type:"text/javascript"}));
  ort=await import(url);
  URL.revokeObjectURL(url);
  ort.env.wasm.numThreads=1;
  ort.env.wasm.wasmBinary=wasm;
  return ort.InferenceSession.create(new Uint8Array(model),{executionProviders:["wasm"]});
}

// Inverse depth, a little wider and softer around near objects, so their edges don't smear on the wall behind.
export function softInverse(depth,width,height) {
  const inverse=Float32Array.from(depth,z=>1/Math.min(25,Math.max(.5,z))), wide=new Float32Array(inverse.length), out=new Float32Array(inverse.length);
  const around=(from,to,pick)=>{
    for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
      const v=[];
      for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) v.push(from[Math.min(height-1,Math.max(0,y+dy))*width+Math.min(width-1,Math.max(0,x+dx))]);
      to[y*width+x]=pick(v);
    }
  };
  around(inverse,wide,v=>Math.max(...v));
  around(wide,out,v=>(v[0]+v[2]+v[6]+v[8]+2*(v[1]+v[3]+v[5]+v[7])+4*v[4])/16);
  let near=0, far=Infinity;
  for (const v of out) { if (v>near) near=v; if (v<far) far=v; }
  return {map:out,near,far};
}

if (typeof WorkerGlobalScope!=="undefined"&&self instanceof WorkerGlobalScope) self.onmessage=async({data:{id,width,height,pixels}})=>{
  try {
    const session=await (ready??=prepare().catch(error=>{ready=null;throw error;}));
    const count=width*height, input=new Float32Array(count*3);
    for (let i=0;i<count;i++) for (let c=0;c<3;c++) input[c*count+i]=(pixels[i*4+c]/255-MEAN[c])/STD[c];
    const result=await session.run({[session.inputNames[0]]:new ort.Tensor("float32",input,[1,3,height,width])});
    const {map,near,far}=softInverse(result[session.outputNames[0]].data,width,height);
    self.postMessage({id,map,near,far},[map.buffer]);
  } catch(error) { self.postMessage({id,error:String(error?.message||error)}); }
};
