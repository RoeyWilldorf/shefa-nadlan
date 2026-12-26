// Facebook groups that were read one by one: what each allows, how active it is and what it is about.
// Read on 25-26 Dec 2026 from each group's "about" page. Kept on the server, so the list is not public.
//   posts: new posts in the last month (Facebook shows at most 10,000) · every: at least this many days between two posts of ours, of any property
//   days+from+until: when ads are allowed · once: the same property never returns · links:false: no links in the post
//   hoods: only for these neighbourhoods · towns []: the whole country · general: a community or ad board, not a property group
//   joined:false: the office's account was not a member, so it is only suggested for joining
export const CHECKED="2026-12-26";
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
  {id:"29159840955",name:"גדרה",general:true,towns:["גדרה"],members:31200,posts:484,note:"פוסטים עסקיים עולים רק בימים שהמנהלים בוחרים ובכמות מוגבלת, ולכן ייתכן שהפוסט לא יאושר."},
  // The biggest and most active ones, read on 26 Dec 2026.
  {id:"801398193551481",joined:false,name:"דירות בראשון לציון, רחובות, נס ציונה, באר יעקב - החיפוש הכי יעיל!",towns:["רחובות","ראשון לציון","נס ציונה","באר יעקב"],members:69000,posts:9283,note:"חובה: מחיר, שטח, קומה, חניה, מעלית ותאריך כניסה."},
  {id:"434701246897267",joined:false,name:"חולון בת ים ראשון לציון רחובות נס ציונה גדרה",general:true,towns:["גדרה","רחובות","ראשון לציון","נס ציונה","חולון","בת ים"],members:55800,posts:10000,note:""},
  {id:"140974480089370",joined:false,name:"דירות למכירה והשכרה / רמלה / לוד / ראשל״צ / רחובות / יבנה / נס ציונה",towns:["יבנה","רחובות","ראשון לציון","נס ציונה","רמלה","לוד"],members:29500,posts:10000,note:""},
  {id:"575832079154251",joined:false,name:"נדל״ן למכירה והשכרה - אשדוד אשקלון יבנה גדרה והסביבה",towns:["גדרה","יבנה","אשדוד","אשקלון"],members:23100,posts:3522,note:""},
  {id:"282665738459852",joined:false,name:"פרסום חינם - יבנה, קרית מלאכי, גדרה, רחובות, נס ציונה והסביבה",general:true,towns:["גדרה","יבנה","רחובות","נס ציונה","קריית מלאכי"],members:27800,posts:8749,note:""},
  {id:"businessrehovot",joined:false,name:"פרסום עסקים רחובות, נס ציונה, עקרון, יבנה",general:true,towns:["רחובות","נס ציונה","קריית עקרון","יבנה"],members:39600,posts:4811,note:"קבוצה לפרסום עסקים בחינם."},
  {id:"g.yavne",joined:false,name:"גן יבנה",general:true,towns:["גן יבנה"],members:56800,posts:1602,every:1,note:"פרסום אחד ביום. נכסים רק עם מחיר."},
  {id:"1458601861040236",joined:false,name:"גן יבנה (קבוצת התושבים)",general:true,towns:["גן יבנה"],members:41900,posts:3606,days:["Sun"],from:16,until:22,every:7,note:"מי שאינו תושב גן יבנה מפרסם רק בימי ראשון בין 16:00 ל-22:00, פוסט אחד."},
  {id:"366139636814727",joined:false,name:"יבנה הירוקה, תדהר ושמיר - פורום השכונות החדשות ביבנה",general:true,towns:["יבנה"],members:31000,posts:3742,days:["Tue","Thu"],every:1,note:"פרסום רק בימי שלישי וחמישי, פוסט אחד."},
  {id:"419209278200754",joined:false,name:"דירות להשכרה ביבנה",towns:["יבנה"],deal:"rent",members:29400,posts:144,note:"מנוהלת על ידי משרד תיווך אחר."},
  {id:"677450628965252",joined:false,name:"דירות להשכרה ברחובות!!",towns:["רחובות"],deal:"rent",members:51900,posts:260,note:"רק דירות, עם מחיר ותמונות. בלי פרסום תדמית של המשרד."},
  {id:"1624818081000281",joined:false,name:"דירות להשכרה ומכירה אשדוד והסביבה",towns:["אשדוד"],members:37900,posts:9303,note:"מתווכים מותרים וחייבים לציין שהם מתווכים. פרטים מלאים, ולא יותר מפוסט אחד ביום לכל נכס."},
  {id:"380793337984335",joined:false,name:"בית במושב - נחלות, בתים, מגרשים, משקים למכירה/השכרה בכל הארץ",towns:moshavim,members:100400,posts:4350,note:"רק נכסים במושבים."},
  {id:"220741799274910",joined:false,name:"דירות להשכרה ומכירה במושבים וקיבוצים כל הארץ",towns:moshavim,members:68300,posts:1292,note:"רק נכסים במושבים ובקיבוצים."},
  {id:"1414853725269536",joined:false,name:"דירות / בתים להשכרה במושבים בשפלה",towns:moshavim,deal:"rent",members:67100,posts:845,note:"רק מושבים. מנוהלת על ידי משרד תיווך אחר, ובלי פרסום תדמית של המשרד."},
  {id:"270163903876982",joined:false,name:"דירות ובתים למכירה/השכרה (כל הארץ)",towns:[],members:44200,posts:10000,note:"פרסום חופשי של נכסים."},
  {id:"182899121762248",joined:false,name:"נדל״ן (כל הארץ)",towns:[],members:43000,posts:7438,note:"רק נדל״ן."},
  {id:"1635747173357439",joined:false,name:"נדל״ן ישראל (כל הארץ)",towns:[],members:38800,posts:10000,note:""},
].map(g=>({deal:"",joined:true,general:false,...g,url:`https://www.facebook.com/groups/${g.id}`}));

const byUrl=new Map(catalog.map(g=>[g.url,g]));
// What the page needs to know about a group beyond what the office typed.
export function groupRules(url) {
  const g=byUrl.get(url);
  if (!g) return null;
  const {members,posts,general,hoods,every,days,from,until,once,links}=g;
  return {members,posts,general,hoods,every,days,from,until,once,links};
}
