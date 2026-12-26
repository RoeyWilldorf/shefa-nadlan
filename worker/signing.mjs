// Digital signing for the office: brokerage orders of sellers, landlords, buyers and renters, and the
// separate exclusivity agreement. The office prepares a document, sends the client a private link, and
// the client reads and signs it on the phone. Bodies are encrypted; the text is frozen at creation.
// Until BROKERAGE_SIGNING_APPROVED=1 (lawyer approval) every document is a marked, non-binding trial.
import {directions,feeText,formHtml,formPdf,officeForm,propertyFields,strokePath} from "./office-form.mjs";
import {featureNames} from "./model.mjs";
import {visitValidId} from "./visits.mjs";
import {annexTitle,feeMarks,signKinds,signBooks,defaultTexts,consentText,coSignText,marketingActions,printedActions} from "./sign-texts.mjs";

const LINK_DAYS=14, COPY_DAYS=30, DAY=86400000;
const NON_DWELLING=["מגרש","משרד","מסחרי","אחר"];
const TRIAL_NOTE="ניסיון בלבד, המסמך אינו מחייב";
const trialCustomer={name:"ישראל לדוגמה",identity:"000000018",address:"רחוב לדוגמה 1, גדרה",email:""};
const trialBroker={name:"מתווך לדוגמה",identity:"000000018",address:"סברדלוב 5, גדרה",license:"0000000",phone:"0527504037"};
const defaultFees={
  seller:{mode:"percent",amount:2,vat:"plus"},buyer:{mode:"percent",amount:2,vat:"plus"},
  landlord:{mode:"percent",amount:100,vat:"plus"},renter:{mode:"percent",amount:100,vat:"plus"},
};
const FIRST_NUMBER=1;
const numberText=row=>row.number?`${signBooks[row.book]} מס׳ ${String(row.number).padStart(5,"0")}`:"";
const encoder=new TextEncoder();
const hex=bytes=>Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
const sha=async text=>hex(await crypto.subtle.digest("SHA-256",encoder.encode(text)));
const stamp=new Intl.DateTimeFormat("he-IL",{dateStyle:"long",timeStyle:"medium",timeZone:"Asia/Jerusalem"});
const israelDay=(at=new Date())=>new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Asia/Jerusalem"}).format(at);
const showDay=iso=>iso.split("-").reverse().join(".");
export function addMonths(day,months) {
  const [y,m,d]=day.split("-").map(Number);
  const last=new Date(Date.UTC(y,m-1+months+1,0)).getUTCDate();
  return new Date(Date.UTC(y,m-1+months,Math.min(d,last))).toISOString().slice(0,10);
}
const referenceOf=row=>`HT-${israelDay(new Date(row.created_at)).slice(0,4)}-${String(row.serial).padStart(6,"0")}`;
const newToken=()=>btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");

// The property lines of the printed owner form, filled from the office card. The office can change
// and complete them before sending.
function formOf(p) {
  const s=JSON.parse(p.specs_json), has=key=>s[key]===true?"יש":"";
  return {type:p.property_type,rooms:p.rooms||"",area:p.area?`${p.area} מ״ר`:"",lot:s.lotArea?`${s.lotArea} מ״ר`:"",
    floor:s.floor==null?"":s.floor===0?"קרקע":s.floor,floors:s.floorCount??"",lift:has("lift"),balcony:has("balcony"),parking:has("parking"),garden:s.yard===true?"חצר":"",
    storage:has("storage"),vacate:s.availableOn?showDay(s.availableOn):"",notes:[s.shelter===true&&"ממ״ד",s.condition].filter(Boolean).join(", ")};
}
function evidenceOf(doc) {
  const e=doc.evidence;
  return [`נחתם על ידי ${doc.customer.name} ב${stamp.format(new Date(doc.signedAt))}`,
    doc.method==="drawn"?"חתימה בכתב יד על מסך המכשיר":`חתימה בהקלדת השם המלא: ${doc.typed}`,
    "החותם אישר שהמסמך הוסבר לו בשפה המובנת לו, שקרא אותו ושהוא מסכים לתנאיו ולשימוש בפרטים.",
    `המסמך הוכן ב${stamp.format(new Date(e.createdAt))} ונפתח לראשונה ב${stamp.format(new Date(e.openedAt))}`,
    `הקישור הוכן עבור טלפון ${e.sentTo}, והחותם הזין את אותו מספר`,
    e.ip?`כתובת רשת ${e.ip}`:"",e.agent?`מכשיר ${e.agent}`:"",
    `טביעת המסמך (SHA-256) ${doc.digest}`].filter(Boolean);
}

export function makeSigning({assets,visits,first,rows,statements,fail,json,clean,now,uid,idPattern,phoneNumber,dateOrNull,leadInsert,audit,privateHeaders,escaped}) {
  const live=env=>env.BROKERAGE_SIGNING_APPROVED==="1";
  // Trial documents hold sample details only, so they work before the real encryption key is set.
  async function vault(env,test) {
    if (!test) return env;
    const base=env.OFFICE_PASSWORD||env.VISIT_ENCRYPTION_KEY;
    if (!base) fail(409,"יש להגדיר סיסמת משרד לפני יצירת מסמכים.");
    return {...env,VISIT_ENCRYPTION_KEY:await sha("shefa-sign-trial-v1:"+base)};
  }
  const seal=async(env,row,part,value)=>visits.seal(await vault(env,row.test),`sign:${part}:${row.id}`,value);
  const unseal=async(env,row,part)=>visits.unseal(await vault(env,row.test),`sign:${part}:${row.id}`,row[part]);
  async function settings(env) {
    if (!visits.keyValid(env)) return null;
    const row=await first(env.DB,"SELECT body FROM office_sign_settings WHERE id=1");
    return row?visits.unseal(env,"sign:settings",row.body):null;
  }
  // The office wording with the fee of this document in it. The printed forms state both the sale and
  // the rent fee; the one that is not this document's deal shows the office's usual fee.
  function paragraphs(config,kind,{deal,fee},coSigned) {
    let text=config?.texts?.[kind]||defaultTexts[kind];
    if (signKinds[kind].owner) {
      const usual=config?.fees??defaultFees;
      const value=side=>feeText(side===deal?fee:usual[side==="sale"?"seller":"landlord"],side,kind);
      if (!text.includes(feeMarks[deal])) text=`דמי התיווך: ${value(deal)}\n${text}`;
      for (const side of ["sale","rent"]) text=text.replaceAll(feeMarks[side],value(side));
    }
    const lines=text.split("\n").map(line=>line.trim()).filter(Boolean);
    if (coSigned) lines.push(...(lines.some(line=>line.replace(/:$/,"")===annexTitle)?[]:[annexTitle]),coSignText);
    return lines;
  }

  async function saveSettings(env,actor,data) {
    if (!visits.keyValid(env)) fail(409,"יש להגדיר קודם את מפתח ההצפנה.");
    if (!Array.isArray(data.brokers)||!data.brokers.length||data.brokers.length>6) fail(400,"יש למלא פרטים של מתווך אחד לפחות.");
    const brokers=data.brokers.map(b=>{
      const identity=clean(b?.identity,9,true);
      if (!visitValidId(identity)) fail(400,`מספר הזהות של ${clean(b.name,60)||"המתווך"} אינו תקין.`);
      return {name:visits.personName(b.name),identity,address:clean(b.address,200,true),license:clean(b.license,30,true),phone:phoneNumber(b.phone)};
    });
    const fees={}, texts={};
    for (const kind of Object.keys(defaultFees)) fees[kind]=visits.feeInput(data.fees?.[kind]);
    for (const kind of Object.keys(signKinds)) {
      const text=clean(data.texts?.[kind],6000);
      if (text&&text!==defaultTexts[kind]) texts[kind]=text;
    }
    const starts={};
    for (const book of Object.keys(signBooks)) {
      const start=Number(data.starts?.[book]??FIRST_NUMBER);
      if (!Number.isInteger(start)||start<1||start>999999) fail(400,"המספר הסידורי הראשון צריך להיות מספר שלם בין 1 ל־999999.");
      starts[book]=start;
    }
    const at=now();
    await env.DB.batch([
      statements(env.DB,"INSERT INTO office_sign_settings (id,body,updated_at) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,updated_at=excluded.updated_at",
        await visits.seal(env,"sign:settings",{brokers,fees,texts,starts}),at),
      audit(env.DB,actor,"sign.settings","signing",at),
    ]);
    return json({saved:true});
  }

  function exclusivity(data,property) {
    const end=dateOrNull(data?.end), today=israelDay();
    if (!end||end<=today) fail(400,"יש לבחור תאריך סיום עתידי לבלעדיות.");
    const months=property.deal==="sale"&&!NON_DWELLING.includes(property.type)?6:12;
    if (end>addMonths(today,months)) fail(400,months===6?"בלעדיות למכירת דירה מוגבלת בחוק לשישה חודשים.":"אפשר לקבוע בלעדיות לשנה לכל היותר.");
    const chosen=Array.isArray(data.actions)?[...new Set(data.actions)].filter(key=>Object.hasOwn(marketingActions,key)):[];
    if (chosen.length<2) fail(400,"יש לבחור לפחות שתי פעולות שיווק לבלעדיות.");
    return {end,actions:Object.keys(marketingActions).filter(key=>printedActions.includes(key)||chosen.includes(key)).map(key=>[marketingActions[key],chosen.includes(key)])};
  }

  async function create(env,actor,data) {
    const kind=data.kind;
    if (typeof kind!=="string"||!Object.hasOwn(signKinds,kind)) fail(400,"יש לבחור סוג מסמך.");
    const spec=signKinds[kind], test=!live(env)||data.test===true;
    if (!test&&!visits.keyValid(env)) fail(409,"מפתח ההצפנה עדיין לא הוגדר.");
    const config=await settings(env);
    if (!test&&!config) fail(409,"יש למלא קודם את פרטי המתווך בהגדרות ההחתמה.");
    const broker=test&&!config?trialBroker:config.brokers[data.broker??0];
    if (!broker) fail(400,"יש לבחור מתווך.");

    const picked=data.properties;
    if (!Array.isArray(picked)||!picked.length||picked.length>(spec.owner?1:10)||new Set(picked.map(p=>p?.id)).size!==picked.length||
      picked.some(p=>typeof p?.id!=="string"||!idPattern.test(p.id))) fail(400,spec.owner?"יש לבחור נכס אחד.":"יש לבחור בין נכס אחד לעשרה נכסים.");
    const records=await rows(env.DB,`SELECT id,title,town,deal,property_type,price,rooms,area,specs_json FROM office_properties WHERE id IN (${picked.map(()=>"?").join(",")})`,...picked.map(p=>p.id));
    const properties=picked.map(item=>{
      const p=records.find(r=>r.id===item.id);
      if (!p) fail(404,"אחד הנכסים לא נמצא.");
      if (spec.deal&&p.deal!==spec.deal) fail(400,`הנכס ״${p.title}״ אינו מתאים לסוג המסמך.`);
      const base={id:p.id,title:p.title,town:p.town,type:p.property_type,deal:p.deal,price:p.price,address:clean(item.address,200,true),
        fee:visits.feeInput(item.fee)};
      if (!spec.owner) return base;
      const form=formOf(p), given=item.form&&typeof item.form==="object"?item.form:{};
      for (const [key] of propertyFields) if (given[key]!==undefined) form[key]=clean(String(given[key]??""),key==="notes"?600:60).replace(/\s+/g," ");
      form.directions=Array.isArray(given.directions)?directions.filter(name=>given.directions.includes(name)):[];
      return {...base,form,ownerName:clean(item.ownerName,120).replace(/\s+/g," ")};
    });

    if (!Array.isArray(data.signers)||!data.signers.length||data.signers.length>4) fail(400,"יש למלא פרטים של חותם אחד עד ארבעה חותמים.");
    const signers=data.signers.map(s=>({name:visits.personName(s?.name),phone:phoneNumber(s?.phone)}));
    if (new Set(signers.map(s=>s.phone)).size!==signers.length) fail(400,"לכל חותם נדרש מספר טלפון משלו.");
    const lead=data.leadId||null;
    if (lead&&(typeof lead!=="string"||!idPattern.test(lead)||!await first(env.DB,"SELECT id FROM office_leads WHERE id=?",lead))) fail(404,"הלקוח לא נמצא.");

    const wantsExclusive=kind==="exclusive"||(spec.owner&&data.exclusive);
    const exclusive=wantsExclusive?exclusivity(data.exclusive,properties[0]):null;
    // The exclusivity form refers to the number of the order it goes with, digital or from a printed pad.
    const orderNumber=kind==="exclusive"?clean(data.orderNumber,20):"";
    const at=now(), expires=new Date(Date.parse(at)+LINK_DAYS*DAY).toISOString();
    const batch=[], links=[];
    async function add(docKind,signer,token,next,orderId) {
      const row={id:uid(),test:test?1:0};
      const isExclusive=docKind==="exclusive";
      const terms={kind:docKind,title:signKinds[docKind].title,test,broker,properties,exclusive:isExclusive?exclusive:null,
        others:signers.filter(other=>other!==signer).map(other=>other.name),...(isExclusive?{orderId,orderNumber}:{}),
        paragraphs:paragraphs(config,docKind,properties[0],signers.length>1),consentText};
      const label={name:signer.name,phone:signer.phone,agent:broker.name,title:terms.title,properties:properties.map(p=>p.title),token,next};
      batch.push(statements(env.DB,"INSERT INTO office_sign_requests (id,kind,test,status,token_hash,label,body,lead_id,created_at,expires_at,ends_on,book) VALUES (?,?,?,'sent',?,?,?,?,?,?,?,?)",
        row.id,docKind,row.test,await sha(token),await seal(env,row,"label",label),await seal(env,row,"body",{terms,signer}),lead,at,expires,isExclusive?exclusive.end:null,signKinds[docKind].book),
      ...properties.map(p=>statements(env.DB,"INSERT INTO office_sign_items (request_id,property_id) VALUES (?,?)",row.id,p.id)),
      audit(env.DB,actor,"sign.created",row.id,at));
      return {id:row.id,token,name:signer.name};
    }
    for (const signer of signers) {
      // An owner who also grants exclusivity gets one link; the separate agreement opens right after the order.
      const extra=wantsExclusive&&kind!=="exclusive"?newToken():undefined;
      const order=await add(kind,signer,newToken(),extra);
      links.push(order);
      if (extra) await add("exclusive",signer,extra,undefined,order.id);
    }
    await env.DB.batch(batch);
    return json({links,test},201);
  }

  // Tours in the coming two weeks whose client has not signed for that property.
  async function unsignedTours(env) {
    const tours=await rows(env.DB,`SELECT w.id,w.title,w.starts_at,w.assigned_to,w.property_id,w.lead_id,l.contact_id,c.name,p.title AS property,p.deal
      FROM office_work w JOIN office_leads l ON l.id=w.lead_id JOIN office_contacts c ON c.id=l.contact_id JOIN office_properties p ON p.id=w.property_id
      WHERE w.kind='tour' AND w.status='open' AND w.starts_at BETWEEN ? AND ?
      AND NOT EXISTS (SELECT 1 FROM office_sign_requests r JOIN office_sign_items i ON i.request_id=r.id JOIN office_leads o ON o.id=r.lead_id
        WHERE r.test=0 AND r.status='signed' AND r.kind IN ('buyer','renter') AND i.property_id=w.property_id AND o.contact_id=l.contact_id)
      ORDER BY w.starts_at LIMIT 20`,new Date(Date.now()-2*3600000).toISOString(),new Date(Date.now()+14*DAY).toISOString());
    const result=[];
    for (const {contact_id,...tour} of tours) if (!(await visits.signedProperties(env,contact_id)).includes(tour.property_id)) result.push(tour);
    return result;
  }

  const listColumns="serial,id,kind,test,status,label,lead_id,created_at,expires_at,opened_at,signed_at,ends_on,book,number";
  async function listItem(env,row) {
    // A trial made before the office password changed can no longer be read.
    const label=await unseal(env,row,"label").catch(()=>null);
    const open=row.status==="sent"&&row.expires_at>now();
    return {id:row.id,kind:row.kind,test:Boolean(row.test),status:row.status==="sent"&&!open?"expired":row.status,reference:referenceOf(row),
      name:label?.name??"מסמך שלא ניתן לפתוח",phone:label?.phone??"",agent:label?.agent??"",title:label?.title??signKinds[row.kind].title,properties:label?.properties??[],
      token:open?label?.token:undefined,createdAt:row.created_at,openedAt:row.opened_at,signedAt:row.signed_at,endsOn:row.ends_on,number:row.number,numberText:numberText(row)};
  }
  async function byNumber(env,number) {
    const found=await rows(env.DB,`SELECT ${listColumns} FROM office_sign_requests WHERE number=? ORDER BY book`,number);
    return json({requests:await Promise.all(found.map(row=>listItem(env,row)))});
  }

  async function overview(env) {
    const [config,list,properties,leads,tours]=await Promise.all([settings(env),
      rows(env.DB,`SELECT ${listColumns} FROM office_sign_requests ORDER BY serial DESC LIMIT 100`),
      rows(env.DB,"SELECT id,title,town,deal,property_type,price,rooms,area,specs_json,status,internal_json FROM office_properties WHERE status NOT IN ('sold','rented','archived') ORDER BY updated_at DESC LIMIT 300"),
      rows(env.DB,"SELECT l.id,l.intent,l.property_id,c.name,c.phone FROM office_leads l JOIN office_contacts c ON c.id=l.contact_id WHERE l.stage NOT IN ('closed','lost') ORDER BY l.updated_at DESC LIMIT 300"),
      unsignedTours(env)]);
    const requests=await Promise.all(list.map(row=>listItem(env,row)));
    return json({live:live(env),keyReady:visits.keyValid(env),settings:config,
      suggestedBroker:config||!visits.keyValid(env)?null:(await visits.settings(env))?.broker??null,
      books:signBooks,defaults:{firstNumber:FIRST_NUMBER,fees:defaultFees,texts:defaultTexts},actions:marketingActions,printedActions,propertyFields,directions,
      kinds:Object.fromEntries(Object.entries(signKinds).map(([key,{label,title,deal,owner}])=>[key,{label,title,deal,owner}])),
      nonDwelling:NON_DWELLING,requests,tours,leads,
      properties:properties.map(({internal_json,specs_json,...p})=>{const i=JSON.parse(internal_json);return {...p,address:i.agreementAddress||i.address||"",owner:i.owner||"",ownerPhone:i.ownerPhone||"",form:formOf({...p,specs_json})};})});
  }

  async function office(env,actor,path,method,data,format) {
    const number=path.match(/^\/number\/(\d{1,6})$/);
    if (number&&method==="GET") return byNumber(env,Number(number[1]));
    if (path===""&&method==="GET") return overview(env);
    if (path==="/settings"&&method==="PUT") return saveSettings(env,actor,data);
    if (path==="/requests"&&method==="POST") return create(env,actor,data);
    const [,action,id]=path.split("/");
    if (idPattern.test(id||"")&&path===`/${action}/${id}`) {
      const row=await first(env.DB,"SELECT * FROM office_sign_requests WHERE id=?",id);
      if (!row) fail(404,"המסמך לא נמצא.");
      if (action==="doc"&&method==="GET") return document(env,row,format,`/api/office/signing/doc/${id}`);
      if (action==="requests"&&method==="PUT"&&data.action==="cancel") {
        const at=now();
        const [result]=await env.DB.batch([
          statements(env.DB,"UPDATE office_sign_requests SET status='cancelled' WHERE id=? AND status='sent'",id),
          statements(env.DB,"INSERT OR IGNORE INTO office_audit SELECT ?,?,?,id,? FROM office_sign_requests WHERE id=? AND status='cancelled'",`sign:cancel:${id}`,actor,"sign.cancelled",at,id),
        ]);
        if (result.meta.changes!==1) fail(409,"המסמך כבר נחתם או בוטל.");
        return json({id});
      }
    }
    fail(404,"הפעולה לא נמצאה.");
  }

  // Number of the order an exclusivity agreement refers to; empty until that order is signed.
  async function orderOf(env,terms) {
    if (!terms.orderId) return terms.orderNumber||"";
    const order=await first(env.DB,"SELECT number FROM office_sign_requests WHERE id=? AND number IS NOT NULL",terms.orderId);
    return order?String(order.number).padStart(5,"0"):"";
  }
  function signature(data,name) {
    if (data.strokes===undefined||Array.isArray(data.strokes)&&!data.strokes.length) {
      const typed=clean(data.typed,130).replace(/\s+/g," ");
      if (!typed) fail(400,"יש לחתום במסגרת החתימה או להקליד את השם המלא.");
      if (typed!==name.replace(/\s+/g," ")) fail(400,"השם שהוקלד בחתימה צריך להיות זהה לשם המלא בטופס.");
      return {method:"typed",typed,strokes:[]};
    }
    const strokes=data.strokes;
    const bad=()=>fail(400,"החתימה לא נקלטה. נקו את המסגרת וחתמו שוב.");
    if (!Array.isArray(strokes)||strokes.length>80) bad();
    let count=0, length=0;
    for (const s of strokes) {
      if (!Array.isArray(s)||!s.length||s.length%2||(count+=s.length)>4000) bad();
      for (let i=0;i<s.length;i+=2) {
        if (!Number.isInteger(s[i])||!Number.isInteger(s[i+1])||s[i]<0||s[i]>600||s[i+1]<0||s[i+1]>200) bad();
        if (i) length+=Math.hypot(s[i]-s[i-2],s[i+1]-s[i-1]);
      }
    }
    if (length<80) fail(400,"החתימה קצרה מדי. חתמו שוב במסגרת.");
    return {method:"drawn",strokes};
  }

  async function sign(request,env,row,data) {
    const {terms,signer}=await unseal(env,row,"body");
    if (terms.exclusive&&terms.exclusive.end<=israelDay()) fail(409,"תאריך סיום הבלעדיות כבר עבר. פנו למשרד לקבלת מסמך מעודכן.");
    let customer;
    if (row.test) customer={...trialCustomer,phone:signer.phone};
    else {
      const identity=clean(data.identity,9,true);
      if (!visitValidId(identity)) fail(400,"יש להזין מספר תעודת זהות תקין בן תשע ספרות.");
      const email=clean(data.email,180);
      if (email&&!/^\S+@\S+\.\S+$/.test(email)) fail(400,"כתובת הדוא״ל אינה תקינה.");
      customer={name:visits.personName(data.name),identity,address:clean(data.address,200,true),phone:phoneNumber(data.phone),email};
      if (customer.phone!==signer.phone) fail(400,"מספר הטלפון שונה מהמספר שאליו הוכן המסמך. אם המספר השתנה, פנו למשרד.");
    }
    const mark=signature(data,customer.name);
    if (data.explained!==true||data.accepted!==true||data.privacy!==true) fail(400,"יש לסמן את כל האישורים לפני החתימה.");
    const at=now(), reference=referenceOf(row);
    const doc={terms,customer,orderNumber:terms.exclusive?await orderOf(env,terms):"",...mark,signedAt:at,reference,evidence:{createdAt:row.created_at,openedAt:row.opened_at||at,sentTo:signer.phone,
      ip:(request.headers.get("cf-connecting-ip")||"").slice(0,64),agent:(request.headers.get("user-agent")||"").slice(0,220)}};
    doc.digest=await sha(JSON.stringify(doc));
    const body=await seal(env,row,"body",{...doc,signer});
    const start=row.test?0:(await settings(env))?.starts?.[row.book]??FIRST_NUMBER;
    const mine="EXISTS (SELECT 1 FROM office_sign_requests WHERE id=? AND status='signed' AND signed_at=? AND body=?)";
    const batch=[statements(env.DB,`UPDATE office_sign_requests SET status='signed',body=?,signed_at=?,opened_at=COALESCE(opened_at,?),
        number=CASE WHEN test=1 THEN NULL ELSE max(?,(SELECT COALESCE(MAX(o.number),0)+1 FROM office_sign_requests o WHERE o.book=office_sign_requests.book)) END WHERE id=? AND status='sent'`,
        body,at,at,start,row.id),
      statements(env.DB,`INSERT OR IGNORE INTO office_audit SELECT ?,?,?,?,? WHERE ${mine}`,`sign:signed:${row.id}`,"client-link","sign.signed",row.id,at,row.id,at,body)];
    if (row.lead_id&&!row.test) batch.push(statements(env.DB,`INSERT OR IGNORE INTO office_lead_events SELECT ?,?,'note',?||printf('%05d',(SELECT number FROM office_sign_requests WHERE id=?)),?,? WHERE ${mine}`,
      `sign:${row.id}`,row.lead_id,`נחתם ${terms.title} · ${terms.properties.map(p=>p.title).join(", ")} · ${signBooks[row.book]} מס׳ `,row.id,"client-link",at,row.id,at,body));
    const [result]=await env.DB.batch(batch);
    if (result.meta.changes!==1) fail(409,"המסמך כבר נחתם או בוטל. רעננו את העמוד.");
    // A buyer or renter who was typed in by hand gets a client card, so the signature is tied to a contact.
    if (!row.lead_id&&!row.test&&!signKinds[row.kind].owner) await env.DB.batch([
      ...leadInsert(env.DB,"client-link",{key:row.id,name:customer.name,phone:customer.phone,email:customer.email,property:terms.properties[0].id,
        intent:row.kind==="renter"?"rent":"buy",source:"החתמה דיגיטלית",profile:JSON.stringify({message:"",features:[]}),assigned:"",consent:at,at}),
      statements(env.DB,"UPDATE office_sign_requests SET lead_id=id WHERE id=? AND lead_id IS NULL",row.id),
    ]);
    const signed=await first(env.DB,"SELECT * FROM office_sign_requests WHERE id=?",row.id);
    return json({...await done(env,signed),notice:{name:customer.name,title:terms.title,reference:numberText(signed)||reference,test:Boolean(row.test)}},201);
  }

  async function done(env,row) {
    const label=await unseal(env,row,"label");
    const following=label.next?await first(env.DB,"SELECT id FROM office_sign_requests WHERE token_hash=? AND status='sent' AND expires_at>?",await sha(label.next),now()):null;
    return {status:"signed",title:label.title,test:Boolean(row.test),reference:numberText(row)||referenceOf(row),copy:Date.parse(row.signed_at)+COPY_DAYS*DAY>Date.now(),
      copyDays:COPY_DAYS,next:following?label.next:null};
  }

  async function open(request,env,path,method,data,format) {
    const match=path.match(/^\/(api\/sign|sign)\/([\w-]{43})(\/copy)?$/);
    const row=match&&await first(env.DB,"SELECT * FROM office_sign_requests WHERE token_hash=?",await sha(match[2]));
    if (!row) fail(404,"הקישור אינו תקף. בקשו מהמשרד קישור חדש.");
    if (match[1]==="sign") {
      if (!match[3]||method!=="GET") fail(404,"הפעולה לא נמצאה.");
      if (row.status!=="signed"||!(await done(env,row)).copy) fail(404,"העותק אינו זמין בקישור הזה. אפשר לבקש אותו מהמשרד.");
      return document(env,row,format,path);
    }
    if (match[3]||!["GET","POST"].includes(method)) fail(404,"הפעולה לא נמצאה.");
    if (row.status==="signed") return json(await done(env,row));
    if (row.status==="cancelled") fail(410,"המשרד ביטל את המסמך הזה. אפשר לבקש קישור חדש.");
    if (row.expires_at<=now()) fail(410,"תוקף הקישור הסתיים. אפשר לבקש קישור חדש מהמשרד.");
    if (method==="POST") return sign(request,env,row,data);
    if (!row.opened_at) await env.DB.batch([statements(env.DB,"UPDATE office_sign_requests SET opened_at=? WHERE id=? AND opened_at IS NULL",now(),row.id)]);
    const {terms,signer}=await unseal(env,row,"body");
    return json({status:"sent",title:terms.title,test:Boolean(row.test),reference:referenceOf(row),html:formHtml(officeForm(terms,{customer:row.test?{}:{name:signer.name},orderNumber:terms.exclusive?await orderOf(env,terms):""}),{escaped}),exclusive:Boolean(terms.exclusive),
      customer:row.test?{...trialCustomer,phone:signer.phone}:{name:signer.name},phoneHint:signer.phone.slice(-3)});
  }

  async function document(env,row,format,self) {
    if (row.status!=="signed") fail(404,"המסמך עדיין לא נחתם.");
    const doc=await unseal(env,row,"body");
    const number=row.number?`מס׳ ${String(row.number).padStart(5,"0")}`:"", title=doc.terms.title;
    const form=officeForm(doc.terms,{customer:doc.customer,signedAt:doc.signedAt,orderNumber:doc.orderNumber,typed:doc.typed,evidence:evidenceOf(doc)});
    if (format==="pdf") {
      const file=await formPdf(form,{number,reference:doc.reference,createdAt:doc.signedAt,note:doc.terms.test?TRIAL_NOTE:"",strokes:doc.strokes},assets);
      return new Response(file,{headers:{...privateHeaders,"Content-Type":"application/pdf","Content-Disposition":`attachment; filename="${number?`${row.book}-${String(row.number).padStart(5,"0")}`:doc.reference}.pdf"`,"Referrer-Policy":"no-referrer"}});
    }
    const e=escaped, drawn=doc.strokes.length?`<svg viewBox="0 0 600 200" role="img" aria-label="חתימת ${e(doc.customer.name)}"><path d="${strokePath(doc.strokes)}" fill="none" stroke="#123" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`:"";
    const html=`<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <meta name="robots" content="noindex,nofollow"><title>${e(title)} | שפע נדל״ן</title><link rel="stylesheet" href="/sign.css?v=1">
      <script type="module" src="/visit-print.mjs"></script></head><body class="sign-copy"><main>
      ${doc.terms.test?`<p class="sign-trial">${TRIAL_NOTE}</p>`:""}<article class="office-form">${formHtml(form,{escaped:e,number,signature:drawn})}</article><p>אסמכתה <bdi>${e(doc.reference)}</bdi></p>
      <p class="print"><a href="${self}?format=pdf">הורדת PDF</a> <button type="button" id="print-copy">הדפסה</button></p></main></body></html>`;
    return new Response(html,{headers:{...privateHeaders,"Content-Type":"text/html; charset=utf-8","Referrer-Policy":"no-referrer",
      "Content-Security-Policy":"default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}});
  }
  return {office,open};
}
