import ExcelJS from 'exceljs';
import { labels, productName } from '../../../../shared/labels.js';
import { formatForecastAmount, type AnnualForecast } from './forecast.js';

export async function buildForecastWorkbook(forecast: AnnualForecast): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = productName;
  const sheet = workbook.addWorksheet(String(forecast.year), { views: [{ rightToLeft: true }] });
  sheet.addRow([
    labels.forecast.institution,
    labels.forecast.scopeNet,
    labels.forecast.scopeInvoice,
    labels.forecast.trailingAnnualNet,
    labels.forecast.trailingAnnualInvoice,
    labels.forecast.totalNet,
    labels.forecast.totalInvoice,
  ]);
  for (const row of forecast.rows) {
    sheet.addRow([
      row.institutionName,
      formatForecastAmount(row.scopeNetAgorot),
      formatForecastAmount(row.scopeInvoiceAgorot),
      formatForecastAmount(row.trailingNetAgorot),
      formatForecastAmount(row.trailingInvoiceAgorot),
      formatForecastAmount(row.totalNetAgorot),
      formatForecastAmount(row.totalInvoiceAgorot),
    ]);
  }
  sheet.addRow([
    labels.forecast.total,
    formatForecastAmount(forecast.totals.scopeNetAgorot),
    formatForecastAmount(forecast.totals.scopeInvoiceAgorot),
    formatForecastAmount(forecast.totals.trailingNetAgorot),
    formatForecastAmount(forecast.totals.trailingInvoiceAgorot),
    formatForecastAmount(forecast.totals.totalNetAgorot),
    formatForecastAmount(forecast.totals.totalInvoiceAgorot),
  ]);
  const output = await workbook.xlsx.writeBuffer();
  return Buffer.from(output);
}
