// Hebrew dictation for the simple screen. Chrome on Android listens until a pause; pressing again continues.
const Recognition=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition;
export const canListen=Boolean(Recognition);

// Some Android versions report the same sentence again and again, each time a little longer.
// A piece that begins with everything heard so far replaces it, instead of being added to it.
export function joinHeard(pieces) {
  let all="";
  for (const piece of pieces.map(p=>p.trim()).filter(Boolean)) all=piece.startsWith(all)?piece:all.endsWith(piece)?all:`${all} ${piece}`;
  return all;
}
const reasons={"not-allowed":"הטלפון לא מרשה למסך להקשיב. אפשר להקליד, או לאשר מיקרופון בהגדרות האתר בכרום.","service-not-allowed":"הטלפון לא מרשה למסך להקשיב. אפשר להקליד במקום.",
  "audio-capture":"המיקרופון לא זמין כרגע.",network:"אין חיבור לאינטרנט, ולכן אי אפשר להקשיב.","no-speech":"לא שמעתי. לחצו ודברו שוב.","language-not-supported":"הדפדפן הזה לא מבין עברית. אפשר להקליד במקום."};

let active=null;
export const stopListening=()=>active?.stop();
export function listen({onText,onEnd}) {
  active?.abort();
  const mic=active=new Recognition();
  let problem="";
  mic.lang="he-IL"; mic.interimResults=true; mic.continuous=false; mic.maxAlternatives=1;
  mic.onresult=event=>{ if (active===mic) onText(joinHeard(Array.from(event.results,r=>r[0].transcript))); };
  mic.onerror=event=>{ if (event.error!=="aborted") problem=reasons[event.error]||"ההקשבה נעצרה. לחצו ודברו שוב."; };
  mic.onend=()=>{ if (active!==mic) return; active=null; onEnd(problem); };
  try { mic.start(); } catch { active=null; onEnd("ההקשבה לא התחילה. לחצו שוב."); }
}
export function cancelListening() { const mic=active; active=null; mic?.abort(); }
