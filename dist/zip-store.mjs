// A ZIP of files stored as they are (JPEGs don't shrink), so a whole folder downloads in one click.
const table=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n;});
function crc32(bytes) {
  let crc=0xffffffff;
  for (const byte of bytes) crc=table[(crc^byte)&255]^(crc>>>8);
  return (crc^0xffffffff)>>>0;
}
// Writes [size,value] pairs, little endian.
function record(fields,tail=new Uint8Array()) {
  const size=fields.reduce((sum,[bytes])=>sum+bytes,0), out=new Uint8Array(size+tail.length), view=new DataView(out.buffer);
  let at=0;
  for (const [bytes,value] of fields) { if (bytes===4) view.setUint32(at,value,true); else view.setUint16(at,value,true); at+=bytes; }
  out.set(tail,size);
  return out;
}
export async function zipStore(files,date=new Date()) {
  const time=date.getHours()<<11|date.getMinutes()<<5|date.getSeconds()>>1;
  const day=(date.getFullYear()-1980)<<9|(date.getMonth()+1)<<5|date.getDate();
  const parts=[], directory=[];
  let offset=0;
  for (const file of files) {
    const bytes=new Uint8Array(await file.arrayBuffer()), name=new TextEncoder().encode(file.name);
    const common=[[2,20],[2,0x800],[2,0],[2,time],[2,day],[4,crc32(bytes)],[4,bytes.length],[4,bytes.length],[2,name.length],[2,0]];
    const head=record([[4,0x04034b50],...common],name);
    directory.push(record([[4,0x02014b50],[2,20],...common,[2,0],[2,0],[2,0],[4,0],[4,offset]],name));
    parts.push(head,bytes);
    offset+=head.length+bytes.length;
  }
  const size=directory.reduce((sum,entry)=>sum+entry.length,0);
  return new Blob([...parts,...directory,record([[4,0x06054b50],[2,0],[2,0],[2,files.length],[2,files.length],[4,size],[4,offset],[2,0]])],{type:"application/zip"});
}
