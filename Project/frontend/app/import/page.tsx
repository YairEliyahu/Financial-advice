'use client';

import { useState, type FormEvent } from 'react';
import { labels, productName } from '../../../shared/labels';
import { HelpTip } from '../../components/HelpTip';
import { Shell } from '../../components/Shell';
import { useAppMutation } from '../../hooks/useAppMutation';
import { ApiError, apiForm, downloadFile } from '../../lib/api';

const text = labels.clientImport;
const salaryHelp = `${labels.baseSalary.help} ${labels.trailingVatOnly}`;

interface CellError {
  header: string;
  message: string;
}

interface PreviewLine {
  sheet: string;
  row: number;
  status: 'new' | 'update' | 'error';
  title: string;
  idMask: string;
  errors: CellError[];
  previousLabel?: string;
  nextLabel?: string;
  changeLabel?: string;
  warning?: string | null;
}

interface Preview {
  kind?: 'balances';
  lines: PreviewLine[];
  totals: {
    clients?: number;
    products?: number;
    aumLabel?: string;
    baseSalaryLabel?: string;
    missingSalaryRules?: number;
    changed?: number;
    warnings?: number;
  };
  canCommit: boolean;
}

interface Summary {
  kind?: 'balances';
  clients?: number;
  products?: number;
  createdClients?: number;
  updatedClients?: number;
  createdProducts?: number;
  updatedProducts?: number;
  deals?: number;
  aumLabel?: string;
  baseSalaryLabel?: string;
  updated?: number;
  progressLabel?: string;
}

const statusLabel = { new: text.new, update: text.update, error: text.error } as const;
const statusClass = { new: 'badge badge-ok', update: 'badge badge-neutral', error: 'badge badge-danger' } as const;

export default function ImportPage() {
  return <Shell>{() => <ImportBody />}</Shell>;
}

function ImportBody() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const commitMutation = useAppMutation('importWorkbook', (body: FormData) => apiForm<{ summary: Summary }>('/api/clients/import-commit', body));

  async function downloadBalances() {
    setError(null);
    setDownloading(true);
    try {
      await downloadFile('/api/clients/balance-export', 'יתרות.xlsx');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'ייצוא היתרות נכשל');
    } finally {
      setDownloading(false);
    }
  }
  async function downloadTemplate() {
    setError(null);
    setDownloading(true);
    try {
      await downloadFile('/api/clients/import-template', 'ייבוא-לקוחות.xlsx');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'הורדת התבנית נכשלה');
    } finally {
      setDownloading(false);
    }
  }

  async function showPreview(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSummary(null);
    if (!file) {
      setError('צריך לבחור קובץ אקסל');
      return;
    }
    const body = new FormData();
    body.set('file', file);
    setPreviewing(true);
    try {
      const result = await apiForm<{ preview: Preview }>('/api/clients/import-preview', body);
      setPreview(result.preview);
    } catch (caught) {
      setPreview(null);
      setError(caught instanceof ApiError ? caught.message : 'קריאת הקובץ נכשלה');
    } finally {
      setPreviewing(false);
    }
  }

  async function confirmImport() {
    if (!file || !preview?.canCommit) return;
    setError(null);
    const body = new FormData();
    body.set('file', file);
    try {
      const result = await commitMutation.mutateAsync(body);
      setSummary(result.summary);
      setPreview(null);
      setFile(null);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'הייבוא נכשל ולא נשמר דבר');
    }
  }

  const clientLines = preview?.lines.filter((line) => line.sheet === 'לקוחות') ?? [];
  const productLines = preview?.lines.filter((line) => line.sheet === 'מוצרים') ?? [];

  return (
    <>
      <header className="page-head">
        <div>
          <p className="kicker">{productName}</p>
          <h1 className="page-title">{text.title}</h1>
          <p className="summary">{text.lead}</p>
        </div>
        <div className="actions">
          <button className="btn btn-secondary" type="button" onClick={() => void downloadBalances()} disabled={downloading}>
            {text.exportBalances}
          </button>
          <button className="btn btn-secondary" type="button" onClick={() => void downloadTemplate()} disabled={downloading}>
            {text.download}
          </button>
        </div>
      </header>
      <form className="card" onSubmit={(event) => void showPreview(event)}>
        <label htmlFor="workbook">{text.choose}</label>
        <input
          id="workbook"
          name="file"
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            setPreview(null);
            setSummary(null);
          }}
        />
        <button className="btn btn-primary" type="submit" disabled={previewing}>
          {text.preview}
        </button>
      </form>
      {error ? <p className="error">{error}</p> : null}
      {summary ? (
        <section className="card" aria-label={text.done}>
          <h2>{summary.kind === 'balances' ? text.balanceDone : text.done}</h2>
          {summary.kind === 'balances' ? (
            <p>
              {summary.updated} {text.products}
              {summary.progressLabel ? ` · ${summary.progressLabel}` : ''}
            </p>
          ) : (
            <p>
              {summary.clients} {text.clients} · {summary.products} {text.products} · {text.aum} {summary.aumLabel} · {text.salary}{' '}
              {summary.baseSalaryLabel}
            </p>
          )}
        </section>
      ) : null}
      {preview?.kind === 'balances' ? (
        <section className="card" aria-label={text.preview}>
          <p className="summary">
            {preview.totals.changed ?? 0} {text.update}
            {(preview.totals.warnings ?? 0) > 0 ? ` · ${text.warning} ${preview.totals.warnings}` : ''}
          </p>
          {preview.lines.length === 0 ? <p className="empty">{text.nothing}</p> : <BalancePreviewTable lines={preview.lines} />}
          {!preview.canCommit && preview.lines.some((line) => line.status === 'error') ? <p className="error">{text.blocked}</p> : null}
          <button className="btn btn-primary" type="button" disabled={!preview.canCommit || commitMutation.isPending} onClick={() => void confirmImport()}>
            {text.confirm}
          </button>
        </section>
      ) : null}
      {preview && preview.kind !== 'balances' ? (
        <section className="card" aria-label={text.preview}>
          <div className="summary inline-note">
            <span>
              {preview.totals.clients} {text.clients} · {preview.totals.products} {text.products} · {text.aum} {preview.totals.aumLabel} ·{' '}
              {text.salary} {preview.totals.baseSalaryLabel}
              {(preview.totals.missingSalaryRules ?? 0) > 0 ? ` · ${text.missingRule} ${preview.totals.missingSalaryRules}` : ''}
            </span>
            <HelpTip text={salaryHelp} />
          </div>
          {preview.lines.length === 0 ? <p className="empty">{text.nothing}</p> : null}
          {clientLines.length > 0 ? <PreviewTable title={text.clients} lines={clientLines} /> : null}
          {productLines.length > 0 ? <PreviewTable title={text.products} lines={productLines} /> : null}
          {!preview.canCommit && preview.lines.some((line) => line.status === 'error') ? <p className="error">{text.blocked}</p> : null}
          <button className="btn btn-primary" type="button" disabled={!preview.canCommit || commitMutation.isPending} onClick={() => void confirmImport()}>
            {text.confirm}
          </button>
        </section>
      ) : null}
    </>
  );
}

function PreviewTable({ title, lines }: { title: string; lines: PreviewLine[] }) {
  return (
    <div className="table-scroll">
      <h2>{title}</h2>
      <table className="data-table import-table">
        <thead>
          <tr>
            <th>{text.row}</th>
            <th>{text.who}</th>
            <th>{text.id}</th>
            <th>{text.status}</th>
            <th>{text.errors}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={`${line.sheet}-${line.row}`}>
              <td data-label={text.row}>{line.row}</td>
              <td data-label={text.who}>{line.title}</td>
              <td data-label={text.id}>{line.idMask}</td>
              <td data-label={text.status}>
                <span className={statusClass[line.status]}>{statusLabel[line.status]}</span>
              </td>
              <td data-label={text.errors}>
                {line.errors.length === 0
                  ? '—'
                  : line.errors.map((item) => (
                      <span key={`${item.header}-${item.message}`}>
                        {item.header}: {item.message}
                        <br />
                      </span>
                    ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BalancePreviewTable({ lines }: { lines: PreviewLine[] }) {
  return (
    <div className="table-scroll">
      <table className="data-table import-table">
        <thead>
          <tr>
            <th>{text.row}</th>
            <th>{text.who}</th>
            <th>{text.previousBalance}</th>
            <th>{text.nextBalance}</th>
            <th>{text.change}</th>
            <th>{text.warning}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={`balance-${line.row}`}>
              <td data-label={text.row}>{line.row}</td>
              <td data-label={text.who}>{line.title}</td>
              <td data-label={text.previousBalance}>{line.previousLabel || '—'}</td>
              <td data-label={text.nextBalance}>{line.nextLabel || '—'}</td>
              <td data-label={text.change}>{line.changeLabel || '—'}</td>
              <td data-label={text.warning}>
                {line.warning ? <span className="chip warn">{line.warning}</span> : '—'}
                {line.errors.length > 0
                  ? line.errors.map((item) => (
                      <span key={`${item.header}-${item.message}`}>
                        {item.header}: {item.message}
                      </span>
                    ))
                  : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
