import ExcelJS from 'exceljs';
import { labels, productName } from '../../../../shared/labels.js';
import { formatForecastAmount, type AnnualForecast } from './forecast.js';

export async function buildForecastWorkbook(forecast: AnnualForecast): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = productName;
  const sheet = workbook.addWorksheet(String(forecast.year), { views: [{ rightToLeft: true }] });
  sheet.addRow([
    labels.forecast.institution,
    labels.forecast.scopeGross,
    labels.forecast.scopeNet,
    labels.forecast.trailingGross,
    labels.forecast.trailingNet,
    labels.forecast.ongoingGross,
    labels.forecast.ongoingNet,
    labels.forecast.totalGross,
    labels.forecast.totalNet,
  ]);
  for (const row of forecast.rows) {
    sheet.addRow([
      row.institutionName,
      formatForecastAmount(row.scopeGrossAgorot),
      formatForecastAmount(row.scopeNetAgorot),
      formatForecastAmount(row.trailingGrossAgorot),
      formatForecastAmount(row.trailingNetAgorot),
      formatForecastAmount(row.ongoingGrossAgorot),
      formatForecastAmount(row.ongoingNetAgorot),
      formatForecastAmount(row.totalGrossAgorot),
      formatForecastAmount(row.totalNetAgorot),
    ]);
  }
  sheet.addRow([
    labels.forecast.total,
    formatForecastAmount(forecast.totals.scopeGrossAgorot),
    formatForecastAmount(forecast.totals.scopeNetAgorot),
    formatForecastAmount(forecast.totals.trailingGrossAgorot),
    formatForecastAmount(forecast.totals.trailingNetAgorot),
    formatForecastAmount(forecast.totals.ongoingGrossAgorot),
    formatForecastAmount(forecast.totals.ongoingNetAgorot),
    formatForecastAmount(forecast.totals.totalGrossAgorot),
    formatForecastAmount(forecast.totals.totalNetAgorot),
  ]);
  const output = await workbook.xlsx.writeBuffer();
  return Buffer.from(output);
}
