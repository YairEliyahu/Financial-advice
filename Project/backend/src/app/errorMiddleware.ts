import type { NextFunction, Request, Response } from 'express';
import { DomainError } from '../domain/errors.js';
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
  ALREADY_ABSORBED: { status: 409, error: 'העסקה כבר נקלטה' },
  LOCKED: { status: 409, error: 'עסקה שסומנה כתואמת נעולה' },
  NOT_READY: { status: 409, error: 'צריך לקלוט את העסקה לפני סימון הלימה' },
  NOT_ABSORBED: { status: 409, error: 'סטטוס הלימה וסכום קליטה זמינים רק אחרי קליטה' },
  NOTE_REQUIRED: { status: 422, error: 'לפער צריך לכתוב הערה' },
  VERSION_CONFLICT: { status: 409, error: 'תאריך הגרסה החדשה חייב להיות אחרי תחילת הגרסה הפתוחה' },
  VERSION_LOCKED: { status: 409, error: 'אי אפשר לערוך גרסה שכבר צמודה לעסקה. פתחו גרסה חדשה.' },
  SETTINGS_NOT_FOUND: { status: 404, error: 'הפריט לא נמצא' },
  DUPLICATE_CLIENT_NAME: { status: 409, error: 'כבר קיים לקוח עם אותו שם. אפשר למזג בין הלקוחות במקום ליצור כפילות.' },
  MERGE_SAME_CLIENT: { status: 400, error: 'אי אפשר למזג לקוח עם עצמו' },
  ALREADY_MERGED: { status: 409, error: 'אחד הלקוחות כבר מוזג ללקוח אחר' },
  IMPORT_EMPTY: { status: 400, error: 'הקובץ לא מכיל גיליון' },
  IMPORT_NO_NAME_COLUMN: { status: 400, error: 'בקובץ חסרה עמודה בשם «שם לקוח»' },
  IMPORT_FILE_TYPE: { status: 400, error: 'אפשר לייבא רק קובץ אקסל מסוג xlsx' },
  NAME_TOO_SHORT: { status: 400, error: 'השם קצר מדי' },
};

export function errorMiddleware(error: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (error instanceof DomainError) {
    const mapped = messages[error.code] ?? { status: 400, error: 'הבקשה לא תקינה' };
    res.status(mapped.status).json({ error: mapped.error });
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
