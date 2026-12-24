import type { NextFunction, Request, Response } from 'express';
import { BatchItemError, DomainError, DuplicateIdNumberError, ProductRowsError } from '../domain/errors.js';
import {
  CalculationBaseRequiredError,
  ProductNotValidForManufacturerError,
} from '../modules/commission/commission.service.js';
import { ManualCommissionRequiredError } from '../modules/commission/commission.rules.js';

const messages: Record<string, { status: number; error: string }> = {
  DEAL_NOT_FOUND: { status: 404, error: 'העסקה לא נמצאה' },
  CLIENT_NOT_FOUND: { status: 404, error: 'הלקוח לא נמצא' },
  MANUFACTURER_NOT_FOUND: { status: 404, error: 'היצרן לא נמצא' },
  NO_AGREEMENT: { status: 422, error: 'אין גרסת הסכם בתוקף לתאריך שנבחר' },
  ALREADY_ABSORBED: { status: 409, error: 'העסקה כבר נקלט' },
  LOCKED: { status: 409, error: 'עסקה שסומנה כתואמת נעולה' },
  NOT_READY: { status: 409, error: 'צריך לקלוט את העסקה לפני סימון הלימה' },
  NOT_ABSORBED: { status: 409, error: 'סטטוס הלימה וסכום קליטה זמינים רק אחרי קליטה' },
  NOTE_REQUIRED: { status: 422, error: 'לפער צריך לכתוב הערה' },
  VERSION_CONFLICT: { status: 409, error: 'תאריך הגרסה החדשה חייב להיות אחרי תחילת הגרסה הפתוחה' },
  VERSION_LOCKED: { status: 409, error: 'אי אפשר לערוך גרסה שכבר צמודה לעסקה. פתחו גרסה חדשה.' },
  SETTINGS_NOT_FOUND: { status: 404, error: 'הפריט לא נמצא' },
  DUPLICATE_CLIENT_NAME: { status: 409, error: 'כבר קיים לקוח עם אותו שם. אפשר למזג בין הלקוחות במקום ליצור כפילות.' },
  DUPLICATE_ID_NUMBER: { status: 409, error: 'כבר קיים לקוח עם אותה תעודת זהות.' },
  MERGE_SAME_CLIENT: { status: 400, error: 'אי אפשר למזג לקוח עם עצמו' },
  ALREADY_MERGED: { status: 409, error: 'אחד הלקוחות כבר מוזג ללקוח אחר' },
  IMPORT_EMPTY: { status: 400, error: 'הקובץ לא מכיל גיליון' },
  IMPORT_NO_NAME_COLUMN: { status: 400, error: 'בקובץ חסרה עמודה בשם «שם לקוח»' },
  IMPORT_FILE_TYPE: { status: 400, error: 'אפשר לייבא רק קובץ אקסל מסוג xlsx' },
  BALANCE_IMPORT_SHEET: { status: 400, error: 'הקובץ אינו גיליון יתרות' },
  BALANCE_IMPORT_BLOCKED: { status: 400, error: 'יש שגיאות בקובץ. תקנו אותן לפני האישור.' },
  IMPORT_TOO_LARGE: { status: 413, error: 'אפשר לייבא עד 5,000 שורות' },
  IMPORT_SHEET: { status: 400, error: 'בקובץ חסר גיליון לקוחות או גיליון מוצרים' },
  IMPORT_FORMAT: { status: 400, error: 'הקובץ לא בפורמט מוכר. אפשר להוריד את התבנית או להעלות את קובץ תיק הלקוחות' },
  IMPORT_HAS_PRODUCTS: { status: 400, error: 'הקובץ מכיל עמודות מוצר. ייבוא כזה נעשה ממסך ייבוא הלקוחות, עם תצוגה מקדימה.' },
  IMPORT_INSTITUTION_TYPE: { status: 422, error: 'בחרו סוג לכל חברה חדשה לפני האישור' },
  IMPORT_HEADERS: { status: 400, error: 'בגיליון חסרות עמודות חובה' },
  IMPORT_INVALID: { status: 422, error: 'יש שגיאות בקובץ. לא יובא דבר.' },
  IMPORT_CONFLICT: { status: 409, error: 'הייבוא נעצר כי נוצרה כפילות. לא נשמר דבר.' },
  NAME_TOO_SHORT: { status: 400, error: 'השם קצר מדי' },
  ASSET_NOT_FOUND: { status: 404, error: 'הנכס לא נמצא' },
  OUTSIDE_ASSET: { status: 422, error: 'מוצר שמנוהל בבנק לא מקבל הפקדה מהמערכת' },
  ASSET_MISMATCH: { status: 422, error: 'ההפקדה לא תואמת את המוצר הקיים' },
  TASK_NOT_FOUND: { status: 404, error: 'המשימה לא נמצאה' },
  TASK_KIND_NOT_FOUND: { status: 404, error: 'סוג המשימה לא נמצא' },
  TASK_KIND_INACTIVE: { status: 422, error: 'סוג המשימה לא פעיל' },
  PRODUCT_NOT_FOUND: { status: 404, error: 'המוצר לא נמצא בהגדרות' },
  PRODUCT_INACTIVE: { status: 422, error: 'המוצר לא פעיל בתאריך הזה' },
  INSTITUTION_NOT_FOUND: { status: 404, error: 'החברה לא נמצאת בהגדרות' },
  VARIANT_MISMATCH: { status: 422, error: 'פירוט המוצר לא שייך למוצר שנבחר' },
  DATE_IN_FUTURE: { status: 422, error: 'אי אפשר לבחור תאריך עתידי' },
  DATE_BEFORE_OPEN: { status: 422, error: 'התאריך מוקדם מתאריך פתיחת הנכס' },
  BALANCE_DATE_TAKEN: { status: 409, error: 'כבר קיימת יתרה לתאריך הזה. היסטוריה לא נדרסת.' },
  AMOUNT_REQUIRED: { status: 422, error: 'צריך להזין יתרה. במוצר סיכונים אפשר בלי סכום.' },
  ASSET_CLOSED: { status: 409, error: 'נכס סגור לא מקבל עדכון יתרה' },
  ASSET_HAS_RECEIPT: { status: 409, error: 'אי אפשר למחוק מוצר שכבר נרשמה עליו עמלה שהתקבלה. אפשר לסגור אותו כפדיון.' },
  ASSET_HAS_LINKED_DEAL: { status: 409, error: 'אי אפשר למחוק מוצר שמקושר לעסקה שכבר נקלטה או לפולואפ שנסגר. אפשר לסגור אותו כפדיון.' },
  RATE_LIMIT: { status: 429, error: 'אפשר לשלוח עד 20 הערות בשעה' },
  FEEDBACK_NOT_FOUND: { status: 404, error: 'ההערה לא נמצאה' },
  QUOTE_BLOCKED: { status: 422, error: 'אי אפשר לשמור את העסקה לפני שהחישוב נסגר' },
  STRUCTURED_BANK: { status: 422, error: 'מוצר מובנה מנוהל בבנק. בחרו מוסד בנקאי.' },
  ISSUANCE_FEE: { status: 422, error: 'עמלת הנפקה מינימלית למוצר מובנה היא 3%' },
  STRUCTURED_TRAILING: { status: 422, error: 'למוצר מובנה אין שכר בסיס. עמלת ההיקף מחושבת מעמלת ההנפקה.' },
  DEPOSIT_REQUIRED: { status: 422, error: 'צריך להזין סכום הפקדה' },
  INHERITANCE_REQUIRED: { status: 422, error: 'בחרו ירושה – ניוד או ירושה – מינוי סוכן' },
  CLIENT_ARCHIVED: { status: 409, error: 'הלקוח נמחק. אפשר לשחזר אותו מתוך לקוחות שנמחקו' },
  EXPECTED_NOT_FOUND: { status: 404, error: 'העסקה הצפויה לא נמצאה' },
  EXPECTED_LOCKED: { status: 409, error: 'העסקה נקלטה ואי אפשר לערוך אותה' },
  EXPECTED_CANCELLED: { status: 409, error: 'העסקה הצפויה בוטלה' },
  BAD_MONTH: { status: 400, error: 'חודש לא תקין' },
  BAD_TARGET_GROUP: { status: 400, error: 'פרטי קבוצת היעד לא תקינים' },
  TARGET_GROUP_NOT_FOUND: { status: 404, error: 'קבוצת היעד לא נמצאה' },
  FOLLOW_UP_NOT_FOUND: { status: 404, error: 'הפולואפ לא נמצא' },
  FOLLOW_UP_CLIENT: { status: 400, error: 'הלקוח לא תואם לפולואפ' },
  FOLLOW_UP_ALREADY_LINKED: { status: 409, error: 'הפולואפ כבר מקושר לעסקה' },
  FOLLOW_UP_PROSPECT: { status: 400, error: 'צריך שם מתעניין או לקוח קיים' },
  FOLLOW_UP_CLOSED: { status: 409, error: 'הפולואפ כבר נסגר או לא בוצע' },
};

export function describeError(error: unknown): { status: number; error: string } {
  if (error instanceof DomainError) {
    const mapped = messages[error.code] ?? { status: 400, error: 'הבקשה לא תקינה' };
    return { status: mapped.status, error: error.message !== error.code ? error.message : mapped.error };
  }
  if (error instanceof ProductNotValidForManufacturerError) {
    return { status: 422, error: 'המוצר לא תקף ליצרן שנבחר' };
  }
  if (error instanceof ManualCommissionRequiredError) {
    return { status: 422, error: 'חובה להזין סכום עמלה ידני' };
  }
  if (error instanceof CalculationBaseRequiredError) {
    return { status: 422, error: 'חסר בסיס חישוב להפקדות או לפרמיה' };
  }
  return { status: 400, error: 'הבקשה לא תקינה' };
}

export function domainErrorText(error: unknown): string {
  if (error instanceof DomainError) return describeError(error).error;
  return 'השמירה נכשלה';
}

export function errorMiddleware(error: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (error instanceof ProductRowsError) {
    res.status(422).json({ error: 'יש שגיאות במוצרים', rows: error.rows });
    return;
  }
  if (error instanceof BatchItemError) {
    const described = describeError(error.cause);
    res.status(described.status).json({ error: `מוצר ${error.block}: ${described.error}` });
    return;
  }
  if (error instanceof DuplicateIdNumberError) {
    res.status(409).json({
      error: 'כבר קיים לקוח עם תעודת זהות זו',
      client: { id: error.existingClient.id, fullName: error.existingClient.fullName },
    });
    return;
  }
  if (error instanceof DomainError) {
    const mapped = messages[error.code] ?? { status: 400, error: 'הבקשה לא תקינה' };
    res.status(mapped.status).json({ error: domainErrorText(error) });
    return;
  }
  if (error instanceof ProductNotValidForManufacturerError) {
    res.status(422).json({ error: 'המוצר לא תקף ליצרן שנבחר' });
    return;
  }
  if (error instanceof ManualCommissionRequiredError) {
    res.status(422).json({ error: 'חובה להזין סכום עמלה ידני' });
    return;
  }
  if (error instanceof CalculationBaseRequiredError) {
    res.status(422).json({ error: 'חסר בסיס חישוב להפקדות או לפרמיה' });
    return;
  }
  console.error(error);
  res.status(500).json({ error: 'שגיאת שרת' });
}
