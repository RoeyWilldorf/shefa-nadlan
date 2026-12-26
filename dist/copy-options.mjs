// What comes with an AI text in the office: other headlines to pick, claims to verify, and details worth adding.
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

export function showCopyOptions(box,result,titleInput) {
  const {titles=[],warnings=[],missing=[]}=result||{};
  box.innerHTML=(warnings.length?`<p class="copy-warning" role="alert"><b>לבדוק לפני פרסום:</b> בטקסט מופיע ${esc(warnings.join(", "))}, וזה לא נמצא בפרטים שמולאו. ודאו שזה נכון או מחקו.</p>`:"")+
    (titles.length>1?`<div class="copy-titles" role="group" aria-label="בחירת כותרת"><span>כותרות לבחירה:</span>${titles.map((t,i)=>`<button type="button" data-title="${i}" aria-pressed="${titleInput.value===t}">${esc(t)}</button>`).join("")}</div>`:"")+
    (missing.length?`<p class="office-small"><b>כדי שהמודעה תמכור יותר, הוסיפו:</b> ${esc(missing.join(", "))}. אחרי ההוספה כתבו שוב.</p>`:"");
  box.querySelectorAll("[data-title]").forEach(button=>button.addEventListener("click",()=>{
    titleInput.value=titles[button.dataset.title];
    box.querySelectorAll("[data-title]").forEach(b=>b.setAttribute("aria-pressed",String(b===button)));
  }));
}
