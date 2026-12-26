// The office's printed forms (טופס בעלי הנכס, הזמנת שירותי תיווך בבלעדיות) as one layout, drawn either
// as HTML for the signing page and the web copy or as a PDF for the binder. The fixed text of the
// forms lives in sign-texts.mjs; what the law asks for and the printed forms lack goes on an annex.
import {LineCapStyle,PDFDocument,PDFHexString,PDFName,PDFOperator,rgb} from "pdf-lib";
import {decode,fontAdapter,visual} from "./print-documents.mjs";
import {annexTitle,signKinds,signBooks} from "./sign-texts.mjs";

export const office={name:"שפע נדל״ן",company:"ווילדורף יזמות בע״מ",id:"514857770",
  lines:["בהנהלת: שרל ווילדורף   נייד. 052-7504034","כתובת: רח׳ סברדלוב 5, גדרה 7057205   טל. 077-5530126","www.sf-shefa.co.il   E-mail: sf.shefa@gmail.com"]};
const LOGO="/media/form-logo.png";

// Property lines of the owner form, in the order they are printed. Unit goes after the value.
export const propertyFields=[
  ["type","סוג הנכס"],["rooms","מס׳ חדרים"],["area","שטח בנוי"],["lot","שטח מגרש"],
  ["floor","קומה"],["floors","מתוך"],["units","מס׳ דירות"],["levels","מפלסים"],["block","גוש"],["parcel","חלקה"],["tenure","פרטי/מנהל"],
  ["kitchen","מטבח"],["toilets","שירותים"],["baths","אמבטיות"],["showers","מקלחת"],["front","חזית/עורף"],
  ["lift","מעליות"],["balcony","מרפסת שמש"],["basement","מ״ר מרתף","מ״ר"],
  ["parking","חניה"],["garden","גג/גינה"],["boiler","מ״ר דוד"],
  ["year","גיל/שנה"],["storage","מחסן"],["sukkah","מ״ר סוכה"],
  ["aircon","מיזוג"],["closets","ארונות קיר"],["stairs","מדרגות"],
  ["key","מפתח (כן/לא)"],["vacate","תאריך פינוי"],["notes","הערות"],
];
export const directions=["צפון","דרום","מזרח","מערב"];
const fieldRows=[["type","rooms","area","lot"],["floor","floors","units","levels"],["block","parcel","tenure"],["kitchen","toilets","baths","showers","front"],"directions",
  ["lift","balcony","basement"],["parking","garden","boiler"],["year","storage","sukkah"],["aircon","closets","stairs"]];
const meta=Object.fromEntries(propertyFields.map(([key,label,unit])=>[key,{label,unit}]));
const number=new Intl.NumberFormat("he-IL",{maximumFractionDigits:2});
const money=value=>number.format(value)+" ₪";
const day=iso=>new Intl.DateTimeFormat("he-IL",{day:"2-digit",month:"2-digit",year:"numeric",timeZone:"Asia/Jerusalem"}).format(new Date(iso));

export function feeText(fee,deal,kind) {
  if (fee.amount===0) return "ללא דמי תיווך";
  const vat=fee.vat==="included"?"כולל מע״מ":"+ מע״מ";
  if (fee.mode==="fixed") return `${money(fee.amount)} ${vat}`;
  if (deal==="rent") {
    if (fee.amount!==100) return `${number.format(fee.amount)}% מדמי השכירות החודשיים ${vat}`;
    return `${kind==="exclusive"?"שווי של חודש שכירות":"חודש שכירות"} ${vat}`;
  }
  return kind==="exclusive"||!signKinds[kind].owner?`${number.format(fee.amount)}% ${vat} ממחיר העסקה`:`${number.format(fee.amount)}% מהסכום הכולל של העסקה ${vat}`;
}

const field=(label,value="",weight=1,unit="")=>({label,value:String(value??""),weight,unit});
// Blocks: fields (rows of label and value), checks, heading, table, box (framed clauses), lines, sign.
export function officeForm(terms,{customer={},signedAt="",orderNumber="",typed="",evidence=[]}={}) {
  const {kind,broker,properties,exclusive}=terms, spec=signKinds[kind], [p]=properties, deal=p.deal;
  const split=terms.paragraphs.findIndex(line=>line.replace(/:$/,"")===annexTitle);
  const clauses=split<0?terms.paragraphs:terms.paragraphs.slice(0,split), additions=split<0?[]:terms.paragraphs.slice(split+1);
  const heading=text=>({type:"heading",text});
  const dealChecks=(sale,rent)=>({type:"checks",items:[[sale,deal==="sale"],[rent,deal==="rent"]]});
  const people=[
    {type:"fields",rows:[
      [field("שם ומשפחה",customer.name,2.2),field("ת.ז",customer.identity,1.2),field("נייד",customer.phone,1.3)],
      ...(terms.others??[]).map(name=>[field("שם ומשפחה",`${name} (חתימה על עותק נפרד)`)]),
      [field("כתובת",customer.address,2),field("מייל",customer.email,1.4)]]}];
  const signing=[
    {type:"fields",rows:[...(kind==="exclusive"?[[field("הערות",p.form?.notes)]]:[]),
      [field("שם הסוכן",broker.name,1.5),field("ת.ז.",broker.identity),field("רשיון תיווך מס׳",broker.license,1.3)],[field("כתובת הסוכן",broker.address,1.5),field("טלפון",broker.phone)]]},
    {type:"sign",label:"חתימת הלקוח",name:customer.name||"",typed}];
  const pointer=additions.length?[{type:"lines",lines:[`הטופס כולל את ״${annexTitle}״ שבהמשך, שהן חלק ממנו.`]}]:[];
  let main;
  if (kind==="exclusive") {
    const until=clauses.findIndex(line=>line.startsWith("5."));
    const before=until<0?clauses:clauses.slice(0,until), after=until<0?[]:clauses.slice(until+1);
    const intro=before.slice(0,Math.max(0,before.findIndex(line=>line.startsWith("4."))));
    const first=after.findIndex(line=>line.startsWith("ב."));
    main=[{type:"lines",lines:intro},heading("1. פרטי הלקוח:"),...people,
      {...dealChecks("מכירה","השכרה"),label:"2. סוג העסקה:"},heading("3. תיאור הנכס:"),
      {type:"table",head:["סוג הנכס","כתובת הנכס","שם הבעלים","מחיר מבוקש"],rows:[[[p.type,p.form?.rooms&&`${p.form.rooms} חד׳`].filter(Boolean).join(", "),placeOf(p),p.ownerName||customer.name||"",money(p.price)]]},
      {type:"lines",lines:before.slice(intro.length)},
      {type:"fields",rows:[[field("5. בלעדיות: ממועד החתימה ועד לתאריך",exclusive.end.split("-").reverse().join("."),1.6),field("בכפוף לטופס שירותי תיווך מס׳",orderNumber,1.2)]]},
      {type:"lines",lines:first<0?[]:after.slice(0,first)},{type:"checks",stacked:true,items:exclusive.actions},
      {type:"lines",lines:first<0?after:after.slice(first)},...pointer,...signing];
  } else if (spec.owner) {
    const f=p.form??{};
    main=[{type:"fields",rows:[[field("שם סוכן",broker.name,1.4),field("טל׳",broker.phone),field("תאריך",signedAt&&day(signedAt))]]},
      dealChecks("נכס למכירה","נכס להשכרה"),heading("פרטי הלקוח:"),...people,heading("פרטי הנכס:"),
      {type:"fields",rows:[[field("כתובת הנכס",placeOf(p))]]},
      ...fieldRows.map(row=>row==="directions"?{type:"checks",items:directions.map(name=>[name,(f.directions??[]).includes(name)]),label:"כיוונים:"}
        :{type:"fields",rows:[row.map(key=>field(meta[key].label,f[key],1,meta[key].unit))]}),
      {type:"fields",rows:[[field("מחיר מבוקש",money(p.price)+(deal==="rent"?" לחודש":""),1.3),field(meta.key.label,f.key),field(meta.vacate.label,f.vacate)],[field("הערות",f.notes)]]},
      {type:"box",lines:clauses},...pointer,...signing];
  } else {
    main=[{type:"fields",rows:[[field("שם סוכן",broker.name,1.4),field("טל׳",broker.phone),field("תאריך",signedAt&&day(signedAt))]]},
      heading("פרטי הלקוח:"),...people,heading("הנכסים ודמי התיווך:"),
      {type:"table",head:["הנכס","כתובת הנכס","מחיר מבוקש","דמי תיווך"],rows:properties.map((item,i)=>[`${i+1}. ${item.type}, ${item.title}`,placeOf(item),money(item.price),feeText(item.fee,item.deal,kind)])},
      {type:"box",lines:clauses},...pointer,...signing];
  }
  const annex=[...(additions.length?[heading(annexTitle),{type:"lines",lines:additions}]:[]),heading("שימוש בפרטים"),{type:"lines",lines:[terms.consentText]},
    ...(evidence.length?[heading("תיעוד החתימה הדיגיטלית"),{type:"lines",lines:evidence}]:[])];
  return {title:kind==="exclusive"?terms.title:spec.owner?signBooks.owner:terms.title,
    subtitle:kind==="exclusive"?"(עפ״י חוק המתווכים במקרקעין, התשנ״ו-1996)":"(בהתאם לנדרש בחוק המתווכים במקרקעין, התשנ״ו-1996)",main,annex};
}
const placeOf=p=>p.address.includes(p.town)?p.address:`${p.address}, ${p.town}`;

const ltr=value=>/^[\d\s+()./@\w-]+$/.test(value);
export function formHtml(form,{escaped:e,number="",signature=""}) {
  const draw=block=>{
    if (block.type==="heading") return `<h2>${e(block.text)}</h2>`;
    if (block.type==="lines") return block.lines.map(line=>`<p>${e(line)}</p>`).join("");
    if (block.type==="box") return `<div class="form-box">${block.lines.map(line=>`<p>${e(line)}</p>`).join("")}</div>`;
    if (block.type==="fields") return block.rows.map(row=>`<div class="form-row">${row.map(f=>`<div style="flex-grow:${f.weight}"><span>${e(f.label)}</span><b>${ltr(f.value)&&f.value?`<bdi dir="ltr">${e(f.value)}</bdi>`:e(f.value)}</b>${f.unit?`<span>${e(f.unit)}</span>`:""}</div>`).join("")}</div>`).join("");
    if (block.type==="checks") return `<div class="form-checks${block.stacked?" stacked":""}">${block.label?`<strong>${e(block.label)}</strong>`:""}${block.items.map(([label,on])=>`<span><i aria-hidden="true">${on?"✓":""}</i>${e(label)}<span class="form-state">${on?" (מסומן)":" (לא מסומן)"}</span></span>`).join("")}</div>`;
    if (block.type==="table") return `<table><thead><tr>${block.head.map(h=>`<th scope="col">${e(h)}</th>`).join("")}</tr></thead><tbody>${block.rows.map(row=>`<tr>${row.map(cell=>`<td>${e(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    return `<div class="form-sign"><span>${e(block.label)}</span><div>${signature||e(block.typed)}</div></div>`;
  };
  return `<header class="form-head"><div><p class="form-office"><strong>${e(office.name)}</strong> ${e(office.company)}</p>${office.lines.map(line=>`<p>${e(line)}</p>`).join("")}<p class="form-id">ח.פ. ${office.id}</p></div>
    <img src="${LOGO}" alt="" width="634" height="563"></header><div class="form-title"><strong>${e(form.title)}</strong>${number?`<b>${e(number)}</b>`:""}</div><p>${e(form.subtitle)}</p>
    ${form.main.map(draw).join("")}<div class="form-annex">${form.annex.map(draw).join("")}</div>`;
}

const ink=rgb(.1,.1,.12), pen=rgb(.07,.16,.42), red=rgb(.75,.1,.1), gray=rgb(.35,.35,.38);
const W=595.28, H=841.89, M=36, FULL=W-M*2;
export const strokePath=strokes=>strokes.map(points=>{
  let path="";
  for (let i=0;i<points.length;i+=2) path+=(i?"L":"M")+points[i]+" "+points[i+1]+" ";
  return points.length===2?path+"l0.1 0":path.trim();
}).join(" ");
export async function formPdf(form,{number="",reference,createdAt,note="",strokes=[]},assets) {
  const pdf=await PDFDocument.create(), context=pdf.context, name=value=>PDFName.of(value), object=value=>context.obj(value);
  const root=object({Type:"StructTreeRoot"}), rootRef=context.register(root), items=object([]), parents=object([]);
  const documentRef=context.register(object({Type:"StructElem",S:"Document",P:rootRef,K:items}));
  root.set(name("K"),documentRef);
  root.set(name("ParentTree"),context.register(object({Nums:parents})));
  pdf.catalog.set(name("Lang"),PDFHexString.fromText("he-IL"));
  pdf.catalog.set(name("MarkInfo"),object({Marked:true}));
  pdf.catalog.set(name("StructTreeRoot"),rootRef);
  pdf.catalog.getOrCreateViewerPreferences().setDisplayDocTitle(true);
  pdf.registerFontkit(fontAdapter);
  pdf.setTitle(form.title+(number?" "+number:""));
  pdf.setSubject(reference);
  pdf.setAuthor(office.name);
  pdf.setCreationDate(new Date(createdAt));
  pdf.setModificationDate(new Date(createdAt));
  const font=await pdf.embedFont(decode(assets["/media/documents-he.ttf"]),{subset:true});
  const logo=await pdf.embedPng(decode(assets[LOGO]));
  const safe=value=>String(value??"").normalize("NFC").replace(/[\u202a-\u202e\u2066-\u2069]/g,"").replace(/[^\x20-\x7e\u00a0-\u017f\u0590-\u05ff\u2010-\u2027₪€]/g,"?");
  const wide=(text,size)=>font.widthOfTextAtSize(visual(text),size);
  function wrap(value,max,size) {
    const lines=[];
    let line="";
    for (const word of safe(value).trim().split(/\s+/).filter(Boolean)) {
      if (wide(line?line+" "+word:word,size)<=max) { line=line?line+" "+word:word; continue; }
      if (line) lines.push(line);
      line="";
      for (const char of word) { if (line&&wide(line+char,size)>max) { lines.push(line); line=""; } line+=char; }
    }
    return line||!lines.length?[...lines,line]:lines;
  }
  let page, y, pageParents, pages=0;
  const artifact=draw=>{page.pushOperators(PDFOperator.of("BMC",[name("Artifact")]));draw();page.pushOperators(PDFOperator.of("EMC",[]));};
  // Right-aligned text that ends at x. Bold is drawn as an outline over the one embedded font.
  function put(value,x,baseline,size,{color=ink,bold=false,role="P",tagged=true,center=0}={}) {
    const text=safe(value);
    if (!text) return;
    const shaped=visual(text), left=center?x-center/2-font.widthOfTextAtSize(shaped,size)/2:x-font.widthOfTextAtSize(shaped,size);
    if (tagged) {
      const mcid=pageParents.size(), ref=context.register(object({Type:"StructElem",S:role,P:documentRef,ActualText:PDFHexString.fromText(text),K:[{Type:"MCR",Pg:page.ref,MCID:mcid}]}));
      items.push(ref);
      pageParents.push(ref);
      page.pushOperators(PDFOperator.of("BDC",[name(role),object({MCID:mcid,ActualText:PDFHexString.fromText(text)})]));
    } else page.pushOperators(PDFOperator.of("BMC",[name("Artifact")]));
    if (bold) page.pushOperators(PDFOperator.of("q",[]),PDFOperator.of("Tr",[object(2)]),PDFOperator.of("w",[object(size*.035)]),PDFOperator.of("RG",[color.red,color.green,color.blue].map(n=>object(n))));
    page.drawText(shaped,{x:left,y:baseline,font,size,color});
    if (bold) page.pushOperators(PDFOperator.of("Q",[]));
    page.pushOperators(PDFOperator.of("EMC",[]));
  }
  const rule=(x1,x2,at,color=gray,thickness=.5)=>artifact(()=>page.drawLine({start:{x:x1,y:at},end:{x:x2,y:at},color,thickness}));
  function newPage() {
    page=pdf.addPage([W,H]);
    page.node.set(name("StructParents"),object(pages));
    page.node.set(name("Tabs"),name("S"));
    pageParents=object([]);
    parents.push(object(pages++));
    parents.push(pageParents);
    const right=W-M, lead=pages===1;
    if (lead) {
      put(office.name,right,H-46,22,{bold:true});
      put(office.company,right-wide(office.name,22)-8,H-46,13,{bold:true});
      office.lines.forEach((line,i)=>put(line,right,H-62-i*12.5,9));
      artifact(()=>page.drawImage(logo,{x:M,y:H-M-86,width:97,height:86}));
      rule(M+100,right,H-93,ink,1);
      put("ח.פ. "+office.id,right,H-104,8);
      y=H-128;
    } else {
      put(`${office.name} ${office.company}`,right,H-46,10,{bold:true,tagged:false});
      rule(M,right,H-54,ink,.8);
      y=H-74;
    }
    put(form.title,right,lead?y:H-46-24,lead?16:11,{bold:true,role:"H1",tagged:lead});
    if (number) put(number,right-wide(form.title,lead?16:11)-16,lead?y:H-46-24,lead?16:11,{color:red,bold:true});
    if (note) put(note,M+wide(note,9),lead?y-16:H-46-24,9,{color:red,bold:true});
    y-=lead?16:20;
    if (lead) { put(form.subtitle,right,y,8.5); y-=18; }
  }
  const room=needed=>{if (y-needed<44) newPage();};
  function paragraph(line,{x=W-M,max=FULL,size=9.2}={}) {
    const mark=line.match(/^(\d+\.|[א-ו]\.)\s+/)?.[0]??"", hang=mark?wide(mark.trim(),size)+4:0;
    if (mark) { room(size*1.4); put(mark.trim(),x,y,size,{bold:true}); }
    for (const part of wrap(line.slice(mark.length),max-hang,size)) { room(size*1.4); put(part,x-hang,y,size); y-=size*1.36; }
  }
  function fields(rows) {
    for (const row of rows) {
      const total=row.reduce((sum,f)=>sum+f.weight,0), gap=8, usable=FULL-gap*(row.length-1);
      let x=W-M;
      const cells=row.map(f=>{
        const width=usable*f.weight/total, label=wide(f.label+":",9)+4, tail=f.unit?wide(f.unit,9)+3:0;
        const cell={f,x,width,label,tail,lines:wrap(f.value,width-label-tail-2,9.5)};
        x-=width+gap;
        return cell;
      });
      const height=Math.max(...cells.map(cell=>cell.lines.length));
      room(height*12+5);
      for (const {f,x,width,label,tail,lines} of cells) {
        put(f.label+":",x,y,9);
        lines.forEach((line,i)=>{put(line,x-label,y-i*12,9.5,{color:pen});rule(x-width+tail,x-label+2,y-i*12-2.5);});
        if (f.unit) put(f.unit,x-width+tail-3,y,9);
      }
      y-=height*12+4.6;
    }
  }
  function box(x,at,on) {
    artifact(()=>{
      page.drawRectangle({x:x-10,y:at-2,width:10,height:10,borderColor:ink,borderWidth:.8});
      if (on) page.drawSvgPath("M1.5 5 L4 8 L9 1",{x:x-10,y:at+8.2,borderColor:pen,borderWidth:1.6,borderLineCap:LineCapStyle.Round});
    });
  }
  function checks({items:list,label="",stacked}) {
    let x=W-M;
    if (label) { room(16); put(label,x,y,9.5,{bold:true}); x-=wide(label,9.5)+14; }
    for (const [text,on] of list) {
      if (stacked) {
        const lines=wrap(text,FULL-26,9.2);
        room(lines.length*12.4);
        box(W-M-8,y,on);
        lines.forEach(line=>{put(line,W-M-23,y,9.2);y-=12.4;});
        y-=1;
      } else { box(x,y,on); put(text,x-14,y,9.5); x-=wide(text,9.5)+38; }
    }
    y-=stacked?2:16;
  }
  function table({head,rows}) {
    const width=FULL/head.length;
    for (const [n,row] of [head,...rows].entries()) {
      const cells=row.map(cell=>wrap(cell,width-8,9)), height=Math.max(...cells.map(c=>c.length))*11.5+6;
      room(height);
      y+=9;
      const top=y, right=W-M;
      artifact(()=>row.forEach((_,i)=>page.drawRectangle({x:right-width*(i+1),y:top-height,width,height,borderColor:ink,borderWidth:.7})));
      cells.forEach((lines,i)=>lines.forEach((line,j)=>put(line,right-width*i,top-12-j*11.5,9,{center:width,bold:!n,color:n?pen:ink})));
      y=top-height-9;
    }
    y-=5;
  }
  function framed(lines) {
    const size=9.2, inner=FULL-14, height=lines.reduce((sum,line)=>{
      const mark=line.match(/^(\d+\.|[א-ו]\.)\s+/)?.[0]??"";
      return sum+wrap(line.slice(mark.length),inner-(mark?wide(mark.trim(),size)+4:0),size).length*size*1.36;
    },0)+9;
    const fits=height<H-120;
    if (fits) { room(height+4); const top=y+10; artifact(()=>page.drawRectangle({x:M,y:top-height-1,width:FULL,height,borderColor:ink,borderWidth:1})); }
    lines.forEach(line=>paragraph(line,{x:W-M-7,max:inner,size}));
    y-=13;
  }
  function sign(block) {
    room(64);
    y-=26;
    put(block.label+":",W-M,y,10,{bold:true});
    const right=W-M-wide(block.label+":",10)-10, scale=.27;
    rule(right-190,right,y-3,ink,.8);
    if (strokes.length) artifact(()=>page.drawSvgPath(strokePath(strokes),{x:right-176,y:y+44,scale,borderColor:pen,borderWidth:4.5,borderLineCap:LineCapStyle.Round}));
    else put(block.typed,right-8,y+1,13,{color:pen});
    if (block.name) put(block.name,right-200,y,10,{color:pen});
    y-=22;
  }
  const draw=block=>{
    if (block.type==="heading") { room(34); put(block.text,W-M,y,10.5,{bold:true,role:"H2"}); y-=15; }
    else if (block.type==="lines") { block.lines.forEach(line=>paragraph(line)); y-=4; }
    else if (block.type==="fields") fields(block.rows);
    else if (block.type==="checks") checks(block);
    else if (block.type==="table") table(block);
    else if (block.type==="box") framed(block.lines);
    else sign(block);
  };
  newPage();
  form.main.forEach(draw);
  newPage();
  form.annex.forEach(draw);
  const all=pdf.getPages();
  root.set(name("ParentTreeNextKey"),object(pages));
  all.forEach((current,index)=>{
    const footer=`${number||note} · אסמכתה ${reference} · עמוד ${index+1} מתוך ${all.length}`, shaped=visual(footer);
    current.pushOperators(PDFOperator.of("BMC",[name("Artifact")]));
    current.drawText(shaped,{x:W-M-font.widthOfTextAtSize(shaped,8),y:22,font,size:8,color:gray});
    current.pushOperators(PDFOperator.of("EMC",[]));
  });
  return pdf.save();
}
