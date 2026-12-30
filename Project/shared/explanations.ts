export const legacyExplanation = 'עסקה ישנה – החישוב נשמר לפני מנגנון ההסבר';

export const notConfigured = 'עדיין לא הוגדר בהגדרות';

export interface DealExplanations {
  scope: string | null;
  trailingAnnual: string | null;
  trailingMonthly: string | null;
  trailingNet: string | null;
  agencyShare: string | null;
  myShare: string | null;
  received: string | null;
  remaining: string | null;
  ongoingAnnual: string | null;
}

export function hebrewDate(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split('-');
  return `${day}/${month}/${year}`;
}

export function scopeExplanation(input: {
  gross: string;
  hq: string;
  afterHq: string;
  split: string;
  afterSplit: string;
  vat: string;
  net: string;
  versionDate: string;
}): string {
  return `לקחנו את העמלה ברוטו ${input.gross}, הורדנו ${input.hq} הוצאות מטה ← ${input.afterHq}, לקחנו את החלק שלך (${input.split}) ← ${input.afterSplit}, והורדנו מע״מ ${input.vat} ← ${input.net} נטו. לפי ההסכם שבתוקף מ-${input.versionDate}.`;
}

export function trailingAnnualExplanation(input: {
  gross: string;
  hq: string;
  vat: string;
  net: string;
  versionDate: string;
  partnerSplit?: string | null;
}): string {
  if (input.partnerSplit) {
    return `מהסכום ${input.gross} הורדנו ${input.hq} הוצאות מטה, ירד חלק השותף ולקחנו את החלק שלך (${input.partnerSplit}), ואז מע״מ ${input.vat} ← ${input.net} נטו. לפי ההסכם שבתוקף מ-${input.versionDate}.`;
  }
  return `מהסכום ${input.gross} הורדנו ${input.hq} הוצאות מטה ואז מע״מ ${input.vat} ← ${input.net} נטו. חלק השותף לא יורד משכר הבסיס. לפי ההסכם שבתוקף מ-${input.versionDate}.`;
}

export function trailingMonthlyExplanation(input: { annual: string; monthly: string }): string {
  return `הסכום השנתי ${input.annual} חלקי 12 ← ${input.monthly} ברוטו, לפני הוצאות מטה ומע״מ.`;
}

export function trailingNetExplanation(input: {
  gross: string;
  hq: string;
  vat: string;
  net: string;
  partnerSplit?: string | null;
}): string {
  if (input.partnerSplit) {
    return `מהברוטו ${input.gross} הורדנו ${input.hq} הוצאות מטה, ירד חלק השותף ולקחנו את החלק שלך (${input.partnerSplit}), ואז מע״מ ${input.vat} ← ${input.net} נטו.`;
  }
  return `מהברוטו ${input.gross} הורדנו ${input.hq} הוצאות מטה ואז מע״מ ${input.vat} ← ${input.net} נטו. חלק השותף לא יורד משכר הבסיס.`;
}

export function agencyShareExplanation(input: {
  hq: string;
  afterHq: string;
  agencyPercent: string;
  agency: string;
  versionDate: string;
}): string {
  return `אחרי ${input.hq} הוצאות מטה נשארו ${input.afterHq}. חלק הסוכנות (${input.agencyPercent}) הוא ${input.agency}. לפי ההסכם שבתוקף מ-${input.versionDate}.`;
}

export function myShareExplanation(input: { net: string; hq: string; split: string; vat: string; versionDate: string }): string {
  return `החלק שלך הוא ${input.net} נטו, אחרי ${input.hq} הוצאות מטה, חלק שותף ${input.split} ומע״מ ${input.vat}. לפי ההסכם שבתוקף מ-${input.versionDate}.`;
}

export function receivedExplanation(received: string): string {
  return `הסכום שכבר התקבל הוא ${received}.`;
}

export function remainingExplanation(input: { due: string; received: string; remaining: string }): string {
  return `העמלה שמגיעה לך ${input.due} פחות מה שכבר התקבל ${input.received} = ${input.remaining}.`;
}

export function ongoingExplanation(input: { amount: string; monthConfigured: boolean; versionDate: string }): string {
  const base = `העמלה השנתית על ההפקדות היא ${input.amount}. לפי ההסכם שבתוקף מ-${input.versionDate}.`;
  if (input.monthConfigured) return base;
  return `${base} חודש התשלום השנתי ${notConfigured}.`;
}

/** Monthly non-pension deposit commission counted once as scope. */
export function monthlyDepositScopeExplanation(input: {
  annualGross: string;
  hq: string;
  afterHq: string;
  split: string;
  afterSplit: string;
  vat: string;
  net: string;
  versionDate: string;
}): string {
  return `הפקדה חודשית × 12 נתנה עמלה שנתית ברוטו ${input.annualGross}. הורדנו ${input.hq} הוצאות מטה ← ${input.afterHq}, לקחנו את החלק שלך (${input.split}) ← ${input.afterSplit}, והורדנו מע״מ ${input.vat} ← ${input.net} נטו. הסכום נספר פעם אחת כעמלת היקף על העסקה, לא כנפרעים. לפי ההסכם שבתוקף מ-${input.versionDate}.`;
}

export function clawbackExplanation(input: {
  amount: string;
  net: string;
  percent: string;
  withinMonths: number;
  baseLabel: string;
  baseOpen: boolean;
  versionDate: string;
}): string {
  const action = `הלקוח עזב לפני תום ${input.withinMonths} חודשים, ולכן מחזירים ${input.percent} מעמלת ההיקף: ${input.amount} (נטו ${input.net}). לפי ההסכם שבתוקף מ-${input.versionDate}.`;
  if (!input.baseOpen) return `${action} בסיס ההחזר הוא ${input.baseLabel}.`;
  return `${action} בסיס ההחזר ${notConfigured}. עד שיוגדר, החישוב הוא לפי ${input.baseLabel}.`;
}

export function successFeeOpenExplanation(): string {
  return `בסיס דמי ההצלחה ${notConfigured}.`;
}

export function managedTotalExplanation(amount: string): string {
  return `סך היתרות העדכניות של הנכסים שבניהולך הוא ${amount}.`;
}

export function externalTotalExplanation(amount: string): string {
  return `סך היתרות העדכניות של הנכסים שאינם בניהולך הוא ${amount}.`;
}

export function outsideTotalExplanation(amount: string): string {
  return `נכסים בחברה שמחוץ למערכת, למשל מוצר שמנוהל בבנק: ${amount}. הם נספרים בסך נכסי הלקוח, אבל לא בשווי התיק, לא בשכר הבסיס ולא בעמלות היקף.`;
}

export function aumExplanation(input: { total: string; base: string; partnership: string }): string {
  return `שווי התיק הפעיל הוא ${input.total}. מתוכו תיק בסיס ${input.base} ושותפות ${input.partnership}.`;
}

export function scopeNetSumExplanation(amount: string, period: string): string {
  return `סכום עמלת ההיקף שנשארה אצלך על העסקאות שנקלטו בטווח ${period} הוא ${amount}.`;
}

export function ongoingSumExplanation(input: { monthly: string; annual: string; period: string }): string {
  return `תוספת הנפרעים החודשית על העסקאות שנקלטו בטווח ${input.period} היא ${input.monthly}. הקצב השנתי הוא ${input.annual}.`;
}

export function totalRewardExplanation(input: { scope: string; monthly: string; total: string }): string {
  return `עמלת היקף לכיס ${input.scope} ועוד תוספת נפרעים ${input.monthly} = ${input.total}.`;
}

export function goalExplanation(input: { actual: string; target: string; defined: boolean }): string {
  if (!input.defined) return `הגיוס שנקלט בטווח הוא ${input.actual}. יעד גיוס ${notConfigured}.`;
  return `הגיוס שנקלט בטווח הוא ${input.actual} מתוך יעד ${input.target}.`;
}

export function averageScopeExplanation(average: string, count: number): string {
  return `ממוצע עמלת ההיקף ברוטו על ${count} עסקאות שנקלטו הוא ${average}.`;
}

export function managedAssetsExplanation(amount: string): string {
  return `סך היתרה העדכנית של כל נכס פתוח שבניהולך הוא ${amount}. נכס שאינו בניהולך לא נכלל.`;
}

export function scopeForecastExplanation(): string {
  return 'צפי עמלת היקף נטו לתקופה: עסקאות שנקלטו, ועסקאות שממתינות לביצוע שתאריך העסקה שלהן בתקופה. הברוטו הוא הסכום כפול התעריף למיליון. מהברוטו יורדות 10% הוצאות מטה, נלקח חלק השותף (50%), ומחולץ מע״מ בחלוקה ב-1.18. הסכום הוא נקלט ועוד ממתין לביצוע, וזהה לסיכום בעמוד העסקאות ולעמלת ההיקף בתחזית לאותו טווח.';
}

export function trailingAddExplanation(): string {
  return 'צפי תוספת הנפרעים החודשית נטו מעסקאות שנקלטו בתקופה ומעסקאות שממתינות לביצוע שתאריך העסקה שלהן בתקופה. זו התוספת לנפרעים החודשיים, לא שכר הבסיס של כל התיק. הנטו מחושב כמו שכר הבסיס: הוצאות מטה ואז חילוץ מע״מ. חלק השותף יורד רק בניהול תיקים.';
}

export function partnerRewardExplanation(): string {
  return 'סך צפי התגמול לשותף לתקופה: צפי עמלות היקף ועוד צפי תוספת הנפרעים החודשית.';
}

export function clientCountExplanation(count: number): string {
  return `נספרים ${count} לקוחות ברשימה. לקוח שמוזג לתוך לקוח אחר לא נספר.`;
}

export function raisesExplanation(amount: string, period: string): string {
  return `הגיוסים שנקלטו ב${period} הם ${amount}. ניוד פנימי ולקוחות של תיק הבסיס לא נכללים.`;
}

export function netRaiseExplanation(input: { raises: string; withdrawals: string | null; net: string }): string {
  if (input.withdrawals == null) {
    return `הגיוס בתקופה הוא ${input.raises}. אין משיכות רשומות בתקופה, ולכן הגיוס הנטו מוצג כמו הגיוס.`;
  }
  return `גיוסים ${input.raises} פחות משיכות ${input.withdrawals} = גיוס נטו ${input.net}.`;
}

export function scopeIncomeExplanation(amount: string, period: string): string {
  return `עמלת ההיקף שנשארה אצלך על עסקאות שנקלטו ב${period} היא ${amount}. עסקה ישנה בלי פירוט חדש נספרת לפי הסכום שנשמר עליה.`;
}

export function annualForecastExplanation(amount: string, year: string, vatLabel = '1.18'): string {
  return `התחזית לחשבונית של ${year} היא ${amount} נטו. הנפרעים השנתי הוא קצב שנתי (×12) לפי כל התיק המנוהל הנוכחי בכל יצרן. עמלת היקף כוללת עסקאות שנקלטו בשנת ${year}. נטו הוא החלק שלך אחרי מטה, ואחרי שותף כשהכלל חל, לפני מע״מ. לחשבונית (כולל מע״מ) הוא הנטו כפול ${vatLabel}.`;
}

export function monthlyTrailingExplanation(amount: string, period: string): string {
  return `הנפרעים החודשיים על עסקאות שנקלטו ב${period} הם ${amount}. כשיש עמלת הפקדות שוטפות בלי נפרעים, החלק החודשי שלה נכלל כאן.`;
}

export function todayTasksExplanation(count: number): string {
  return `יש ${count} משימות פתוחות להיום, כולל משימות שעבר מועדן.`;
}

export function pipelineCommissionExplanation(input: { scope: string | null; ongoing: string | null; warning: string | null }): string {
  if (!input.scope && !input.ongoing) {
    return input.warning ?? 'אין כלל עמלה למוצר ולמוסד שנבחרו. לא חושב תעריף.';
  }
  const parts: string[] = [];
  if (input.scope) parts.push(`עמלת היקף נטו ${input.scope}`);
  if (input.ongoing) parts.push(`עמלת הפקדות ${input.ongoing}`);
  return `${parts.join('. ')}. זה אותו חישוב של עסקה שנשמרת, לפי ההסכם שבתוקף.`;
}

export function pipelineAmountExplanation(amount: string): string {
  return `הסכום הצפוי הוא ${amount}.`;
}

export function pipelineTotalAmountExplanation(amount: string, status: string): string {
  return `סכום העסקאות בסטטוס ${status} הוא ${amount}. עסקה של לקוח שנמחק לא נכללת.`;
}

export function pipelineTotalCommissionExplanation(amount: string, status: string): string {
  return `העמלה הצפויה בסטטוס ${status} היא ${amount}: עמלת היקף נטו, ובנוסף עמלת ההפקדות כשהכלל קיים. עסקה של לקוח שנמחק לא נכללת.`;
}

export function targetMetricExplanation(input: {
  name: string;
  actual: string;
  target: string;
  pipeline: string;
  defined: boolean;
  period: string;
}): string {
  const goal = input.defined ? `היעד ל${input.period} הוא ${input.target}` : `יעד ל${input.period} ${notConfigured}`;
  return `${input.name} בפועל ${input.actual}. ${goal}. מהעסקאות שבדרך בחודש הזה צפוי עוד ${input.pipeline}. בפועל נספר רק ממה שכבר נקלט, בלי לקוח שנמחק.`;
}

export function recruitmentCardExplanation(input: { actual: string; target: string; pipeline: string; defined: boolean }): string {
  const goal = input.defined ? `מתוך יעד ${input.target}` : `יעד חודשי ${notConfigured}`;
  return `גיוס חד-פעמי שנקלט החודש הוא ${input.actual} ${goal}. בצנרת של החודש צפוי עוד ${input.pipeline}.`;
}

export const netRaiseWithoutWithdrawalsNote = 'אין משיכות רשומות בחודש, ולכן הגיוס הנטו שווה לגיוסים.';

export function legacyExplanations(): DealExplanations {
  return {
    scope: legacyExplanation,
    trailingAnnual: legacyExplanation,
    trailingMonthly: legacyExplanation,
    trailingNet: legacyExplanation,
    agencyShare: legacyExplanation,
    myShare: legacyExplanation,
    received: legacyExplanation,
    remaining: legacyExplanation,
    ongoingAnnual: legacyExplanation,
  };
}
