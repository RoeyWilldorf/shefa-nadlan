// Facebook groups that were read one by one: what each allows, how active it is and what it is about.
// Read on 25 Dec 2026 from each group's "about" page. Kept on the server, so the list is not public.
//   posts: new posts in the last month · every: at least this many days between two posts of ours, of any property
//   days+until: when ads are allowed · once: the same property never returns · links:false: no links in the post
//   hoods: only for these neighbourhoods · general: a community or ad board, not a property group
//   joined:false: the office's account was not a member, so it is only suggested for joining
export const CHECKED="2026-12-25";
const moshavim=["יישובי גדרות","בניה","קדרון","עשרת","שדמה","ערוגות","משגב דב","מישר","כפר מרדכי","כפר אביב","גן הדרום"];
export const catalog=[
  {id:"423666355502469",name:"דירות בתים - גדרה, גדרות והסביבה",towns:["גדרה","רחובות","מזכרת בתיה","קריית עקרון","בני עי״ש",...moshavim],members:13400,posts:875,note:"מנהל הקבוצה מאשר כל פוסט, ולכן הפרסום מופיע באיחור."},
  {id:"910833679057191",name:"דירות להשכרה ומכירה בגדרה והסביבה",towns:["גדרה"],members:8600,posts:572,note:"רק נכסים. בלי פרסום תדמית של המשרד."},
  {id:"1725500027671889",name:"דירות, בתים ומגרשים למכירה/להשכרה גדרה והסביבה",towns:["גדרה"],members:9000,posts:356,note:"חובה מחיר ופרטים (קומה, חניה, מועד פינוי). בלי פרסום עסקי ובלי וואטסאפ כדרך הפנייה הראשונה."},
  {id:"1108280606220345",name:"בתים ודירות - נדל״ן באזור השפלה - גדרה, רחובות, קרית עקרון והסביבה",towns:["גדרה","רחובות","קריית עקרון","מזכרת בתיה","בני עי״ש","יבנה"],members:18200,posts:4569,note:""},
  {id:"7group.co.il",name:"נדל״ן למכירה/השכרה בשפלה - רחובות/יבנה/ראשל״צ/נס ציונה/באר יעקב/גדרה",towns:["גדרה","רחובות","יבנה","ראשון לציון","נס ציונה","באר יעקב"],members:8400,posts:1467,note:""},
  {id:"1415372495353223",name:"נדלן ברחובות, יבנה, נס ציונה, ראשון לציון והסביבה",towns:["רחובות","יבנה","נס ציונה","ראשון לציון"],members:22000,posts:2217,note:"רק נכסים. בלי פרסום תדמית של המשרד."},
  {id:"1428135760734278",name:"דירות למכירה והשכרה בנס ציונה ורחובות מזכרת בתיה",towns:["נס ציונה","רחובות","מזכרת בתיה"],members:11100,posts:2048,links:false,note:"רק מכירה והשכרה. אסור לשים קישורים לאתרים."},
  {id:"2086273791404051",name:"נכסים רחובות והסביבה",towns:["רחובות"],members:12200,posts:3247,note:""},
  {id:"467588006737420",name:"לוח דירות להשכרה רחובות והמושבים",towns:["רחובות","נס ציונה"],deal:"rent",members:26200,posts:76,note:"רק השכרה. חובה: תאריך כניסה, רחוב ומספר, חדרים, גודל, מחיר, קומה, מעלית ולפחות 2 תמונות."},
  {id:"shfelahomes",name:"בתים למכירה - נדל״ן בגדרה, רחובות, גן יבנה, בני עייש והמושבים",towns:["גדרה","רחובות","גן יבנה","בני עי״ש",...moshavim],members:5400,posts:49,note:"רק מכירה והשכרה של נכסים."},
  {id:"125599990800300",name:"יבנה, רחובות, גדרה, פלמחים, נס ציונה, ראשון, רמלה, לוד",general:true,towns:["יבנה","רחובות","גדרה","נס ציונה","ראשון לציון","רמלה","לוד"],members:34500,posts:10000,once:true,note:"אסור לפרסם את אותו פוסט פעמיים."},
  {id:"gedera",name:"לוח מודעות חופשי - גדרה",general:true,towns:["גדרה"],members:17700,posts:2735,every:1,note:"מודעה אחת לאדם ביום."},
  {id:"gederashome",name:"הבית של גדרה",general:true,towns:["גדרה"],members:14000,posts:2177,every:1,note:"פוסט פרסומי אחד ביום."},
  {id:"159495331708645",name:"גדרה המושבה הקבוצה הרשמית",general:true,towns:["גדרה"],members:8100,posts:1846,note:"קבוצת תושבים. אין בה כלל כתוב על פרסום נכסים."},
  {id:"1737390136493255",name:"גן יבנה / אשדוד / יבנה / גדרה / בני עייש / שתולים / חצור",general:true,towns:["גן יבנה","אשדוד","יבנה","גדרה","בני עי״ש","שתולים","חצור"],members:38900,posts:3052,every:7,note:"פרסום עסקי אחד בשבוע. אחרי 3 הפרות נחסמים לצמיתות."},
  {id:"300535653876085",name:"יבנה העיר שלי - הותיקה ועד הירוקה",general:true,towns:["יבנה"],members:60700,posts:8453,every:7,note:"פרסום עסקי אחד בשבוע."},
  {id:"yavnegroup",name:"לוח מודעות חופשי - יבנה הירוקה",general:true,towns:["יבנה"],hoods:["ירוקה","נאות רבין","נאות שמיר","תדהר"],members:14300,posts:2168,every:1,note:"מודעה אחת לאדם ביום."},
  {id:"1832764980128790",name:"מזכרת בתיה - הפורום המרכזי לתושבים",general:true,towns:["מזכרת בתיה"],members:23700,posts:796,days:["Mon","Thu"],until:20,once:true,note:"פרסום רק בימי שני וחמישי עד 20:00, ובלי לחזור על אותה מודעה."},

  {id:"464138917467065",joined:false,name:"גן יבנה והסביבה נדל״ן - קניה/מכירה/השכרה",towns:["גן יבנה"],members:14400,posts:962,note:"חובה מחיר. נכס שנמכר צריך להסיר."},
  {id:"297542916552104",joined:false,name:"בתים להשכרה/למכירה בגן יבנה",towns:["גן יבנה"],members:5900,posts:593,note:""},
  {id:"225736267618668",joined:false,name:"נדל״ן ביבנה 2026 - דירות למכירה ולהשכרה",towns:["יבנה"],members:8000,posts:1574,note:"רק נכסים ביבנה. מתווכים מוזמנים."},
  {id:"581240898590313",joined:false,name:"דירות להשכרה ומכירה ביבנה",towns:["יבנה"],members:11400,posts:1184,note:""},
  {id:"nadlan.myavne",joined:false,name:"נדלן ביבנה",towns:["יבנה"],members:4200,posts:1220,note:""},
  {id:"203976049943215",joined:false,name:"נדל״ן שכונת נאות רבין יבנה הירוקה",towns:["יבנה"],hoods:["נאות רבין","נאות שמיר"],members:4600,posts:1258,note:"רק נכסים בנאות רבין ובנאות שמיר, גם בתיווך. פרסום תדמית של משרד רק ביום חמישי."},
  {id:"2645866415477836",joined:false,name:"דירות להשכרה ומכירה רחובות קרית עקרון מזכרת בתיה גדרה",towns:["קריית עקרון","מזכרת בתיה","רחובות","גדרה"],members:7400,posts:2275,note:""},
  {id:"1433030750131035",joined:false,name:"למכירה במזכרת בתיה, קרית עקרון, רחובות והסביבה",towns:["מזכרת בתיה","קריית עקרון","רחובות"],members:2800,posts:1461,note:""},
  {id:"2963191987180310",joined:false,name:"נדל״ן מכירה/השכרה גדרה, גן יבנה, בני עייש והמושבים בסביבה",towns:["גדרה","גן יבנה","בני עי״ש","יבנה","מזכרת בתיה",...moshavim],members:2000,posts:694,note:"חובה: מיקום מדויק, גודל, חדרים, קומה, מחיר וטלפון."},
  {id:"979916448882627",joined:false,name:"דירות ובתים למכירה ולהשכרה באזור שפלה: רחובות, גדרה, יבנה, קריית עקרון",towns:["רחובות","גדרה","יבנה","קריית עקרון"],members:3800,posts:1069,note:""},
  {id:"1036533284834481",joined:false,name:"יבנה - גדרה והסביבה. דירות, נדל״ן, השכרה מכירה",towns:["יבנה","גדרה"],members:3700,posts:970,note:""},
].map(g=>({deal:"",joined:true,general:false,...g,url:`https://www.facebook.com/groups/${g.id}`}));

const byUrl=new Map(catalog.map(g=>[g.url,g]));
// What the page needs to know about a group beyond what the office typed.
export function groupRules(url) {
  const g=byUrl.get(url);
  if (!g) return null;
  const {members,posts,general,hoods,every,days,until,once,links}=g;
  return {members,posts,general,hoods,every,days,until,once,links};
}
