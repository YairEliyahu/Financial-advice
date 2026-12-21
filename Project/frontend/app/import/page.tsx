'use client';

import { useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { labels, productName } from '../../../shared/labels';
import { HelpTip } from '../../components/HelpTip';
import { PendingButton } from '../../components/PendingButton';
import { ImportRunDialog, type ImportRunState, type ImportRunSummary } from '../../components/ImportRunDialog';
import { Shell } from '../../components/Shell';
import { ApiError, apiForm, apiFormNdjson, downloadFile, downloadForm, type ImportStreamEvent } from '../../lib/api';

const text = labels.clientImport;
const salaryHelp = `${labels.baseSalary.help} ${labels.trailingVatOnly}`;

interface CellError {
  header: string;
  message: string;
}

interface CellIssue {
  key: string;
  header: string;
  severity: 'error' | 'warning';
  message: string;
  suggestion?: string;
}

interface PreviewCell {
  key: string;
  header: string;
  value: string;
}

interface PreviewLine {
  sheet: string;
  row: number;
  status: 'new' | 'update' | 'error' | 'skipped';
  skipKey?: string;
  title: string;
  idMask: string;
  errors: CellError[];
  issues?: CellIssue[];
  cells?: PreviewCell[];
  previousLabel?: string;
  nextLabel?: string;
  changeLabel?: string;
  warning?: string | null;
  gathering?: GatheringView;
  outsideSystem?: boolean;
}

interface GatheringView {
  key: string;
  eligible: boolean;
  newRecruitment: boolean;
  dealDate: string | null;
  monthlyDeposit: string | null;
  monthlyRequired: boolean;
  scopeNetLabel?: string;
}

interface RowOverride {
  newRecruitment?: boolean;
  dealDate?: string | null;
  monthlyDeposit?: string | null;
}

type Overrides = Record<string, RowOverride>;
type CellEdits = Record<string, string>;

type CompanyType = 'insurance' | 'investment_house';

interface ProductMappingLine {
  label: string;
  catalogName: string;
  added: boolean;
}

interface Preview {
  kind?: 'balances';
  format?: 'template' | 'wide' | 'names';
  reviews?: Array<{ clientId: string | null; name: string; reason: string }>;
  namesSentence?: string | null;
  unknownInstitutions?: string[];
  unknownInstitutionRows?: Array<{ name: string; rows: number[] }>;
  productMapping?: ProductMappingLine[];
  lines: PreviewLine[];
  totals: {
    clients?: number;
    products?: number;
    aumLabel?: string;
    baseSalaryLabel?: string;
    missingSalaryRules?: number;
    missingSalaryGroups?: Array<{ company: string; product: string; count: number }>;
    gatheringScopeLabel?: string;
    gatherings?: number;
    outsideLabel?: string | null;
    whitespaceNames?: number;
    problems?: number;
    suggestions?: number;
    changed?: number;
    warnings?: number;
  };
  canCommit: boolean;
}

interface Summary extends ImportRunSummary {
  kind?: 'balances';
  createdProducts?: number;
  updatedProducts?: number;
  addedProductTypes?: string[];
  updated?: number;
  progressLabel?: string;
}

const statusLabel = { new: text.new, update: text.update, error: text.error, skipped: text.skipped } as const;
const statusClass = {
  new: 'chip ok import-status',
  update: 'chip ok import-status',
  error: 'chip review import-status',
  skipped: 'chip skipped import-status',
} as const;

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
  const [companyTypes, setCompanyTypes] = useState<Record<string, CompanyType>>({});
  const [overrides, setOverrides] = useState<Overrides>({});
  const [cellEdits, setCellEdits] = useState<CellEdits>({});
  const [ignored, setIgnored] = useState<string[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});
  const [approvedKeys, setApprovedKeys] = useState<string[]>([]);
  const [run, setRun] = useState<ImportRunState | null>(null);
  const [progressLog, setProgressLog] = useState<string[]>([]);
  const retryRef = useRef<(() => void) | null>(null);
  const running = run?.phase === 'running';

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

  function workbookBody(
    nextOverrides: Overrides,
    nextCells: CellEdits,
    nextIgnored: string[],
    nextSkipped: string[],
    nextTypes: Record<string, CompanyType> = companyTypes,
  ): FormData | null {
    if (!file) return null;
    const body = new FormData();
    body.set('file', file);
    if (Object.keys(nextOverrides).length > 0) body.set('overrides', JSON.stringify(nextOverrides));
    if (Object.keys(nextCells).length > 0) body.set('cells', JSON.stringify(nextCells));
    if (nextIgnored.length > 0) body.set('ignored', JSON.stringify(nextIgnored));
    if (nextSkipped.length > 0) body.set('skipped', JSON.stringify(nextSkipped));
    if (Object.keys(nextTypes).length > 0) body.set('institutionTypes', JSON.stringify(nextTypes));
    return body;
  }

  async function requestPreview(
    nextOverrides: Overrides,
    nextCells: CellEdits,
    nextIgnored: string[],
    nextSkipped: string[],
    nextTypes: Record<string, CompanyType> = companyTypes,
  ): Promise<void> {
    const body = workbookBody(nextOverrides, nextCells, nextIgnored, nextSkipped, nextTypes);
    if (!body) {
      setError('צריך לבחור קובץ אקסל');
      toast.custom(() => <p className="toast toast-error" role="alert">צריך לבחור קובץ אקסל</p>, { id: 'err-import-file' });
      return;
    }
    setPreviewing(true);
    try {
      const result = await apiForm<{ preview: Preview }>('/api/clients/import-preview', body);
      setPreview(result.preview);
    } catch (caught) {
      setPreview(null);
      const message = caught instanceof ApiError ? caught.message : 'קריאת הקובץ נכשלה';
      setError(message);
      toast.custom(() => <p className="toast toast-error" role="alert">{message}</p>, { id: `err-${message}` });
    } finally {
      setPreviewing(false);
    }
  }

  function streamForm(mode: 'preview' | 'commit', body: FormData) {
    const startedAt = Date.now();
    setProgressLog([]);
    setRun({ phase: 'running', label: 'קורא את הקובץ', percent: 0, startedAt });
    setError(null);
    const path = mode === 'preview' ? '/api/clients/import-preview' : '/api/clients/import-commit';
    void apiFormNdjson(path, body, (event: ImportStreamEvent) => {
      if (event.type === 'progress' && event.label) {
        const label = event.label;
        setProgressLog((log) => [...log, label]);
        setRun({ phase: 'running', label, percent: event.percent ?? 0, startedAt });
      }
      if (event.type === 'error') {
        setRun({ phase: 'error', message: event.message || text.nothingSaved, ...(event.detail ? { detail: event.detail } : {}) });
      }
      if (event.type === 'result' && event.preview) {
        setPreview(event.preview as Preview);
        setRun(null);
      }
      if (event.type === 'result' && event.summary) {
        const next = event.summary as Summary;
        if (next.kind === 'balances') {
          setSummary(next);
          setPreview(null);
          setRun(null);
          return;
        }
        setSummary(null);
        setPreview(null);
        setFile(null);
        setOverrides({});
        setCellEdits({});
        setIgnored([]);
        setSkipped([]);
        setApprovedKeys([]);
        setRun({ phase: 'summary', summary: next });
      }
    }).catch((caught: unknown) => {
      setRun({
        phase: 'error',
        message: mode === 'commit' ? text.nothingSaved : caught instanceof ApiError ? caught.message : 'קריאת הקובץ נכשלה',
      });
    });
  }

  async function showPreview(event: FormEvent) {
    event.preventDefault();
    setSummary(null);
    setCompanyTypes({});
    setOverrides({});
    setCellEdits({});
    setIgnored([]);
    setSkipped([]);
    setApprovedKeys([]);
    setProblemsOnly(false);
    setEditingKey(null);
    setOpenRows({});
    const body = workbookBody({}, {}, [], []);
    if (!body) {
      setError('צריך לבחור קובץ אקסל');
      toast.custom(() => <p className="toast toast-error" role="alert">צריך לבחור קובץ אקסל</p>, { id: 'err-import-file' });
      return;
    }
    const again = () => {
      const next = workbookBody({}, {}, [], []);
      if (next) streamForm('preview', next);
    };
    retryRef.current = again;
    streamForm('preview', body);
  }

  function changeRow(key: string, change: RowOverride) {
    const next = { ...overrides, [key]: { ...overrides[key], ...change } };
    setOverrides(next);
    setError(null);
    void requestPreview(next, cellEdits, ignored, skipped);
  }

  function applyCells(nextCells: CellEdits, nextIgnored: string[]) {
    setCellEdits(nextCells);
    setIgnored(nextIgnored);
    setEditingKey(null);
    setError(null);
    void requestPreview(overrides, nextCells, nextIgnored, skipped);
  }

  function applySkipped(nextSkipped: string[]) {
    setSkipped(nextSkipped);
    setError(null);
    void requestPreview(overrides, cellEdits, ignored, nextSkipped);
  }

  function recheckRow(line: PreviewLine, edits: CellEdits, change?: RowOverride) {
    const nextCells = { ...cellEdits, ...edits };
    const nextSkipped = line.skipKey ? skipped.filter((key) => key !== line.skipKey) : skipped;
    const nextOverrides =
      change && line.gathering?.key
        ? { ...overrides, [line.gathering.key]: { ...overrides[line.gathering.key], ...change } }
        : overrides;
    setCellEdits(nextCells);
    setSkipped(nextSkipped);
    setOverrides(nextOverrides);
    setEditingKey(null);
    setError(null);
    void requestPreview(nextOverrides, nextCells, ignored, nextSkipped);
  }

  function approveSuggestion(key: string, suggestion: string) {
    setApprovedKeys((current) => (current.includes(key) ? current : [...current, key]));
    applyCells({ ...cellEdits, [key]: suggestion }, ignored.filter((item) => item !== key));
  }

  function ignoreSuggestion(key: string) {
    const nextCells = { ...cellEdits };
    delete nextCells[key];
    applyCells(nextCells, ignored.includes(key) ? ignored : [...ignored, key]);
  }

  function saveEdit(key: string, value: string) {
    applyCells({ ...cellEdits, [key]: value }, ignored.filter((item) => item !== key));
  }

  function approveAll() {
    const nextCells = { ...cellEdits };
    const approved = [...approvedKeys];
    for (const line of preview?.lines ?? []) {
      for (const issue of line.issues ?? []) {
        if (issue.suggestion && !ignored.includes(issue.key)) {
          nextCells[issue.key] = issue.suggestion;
          if (!approved.includes(issue.key)) approved.push(issue.key);
        }
      }
    }
    setApprovedKeys(approved);
    applyCells(nextCells, ignored);
  }

  async function downloadCorrected() {
    const body = workbookBody(overrides, cellEdits, ignored, skipped);
    if (!body) return;
    setError(null);
    setDownloading(true);
    try {
      await downloadForm('/api/clients/import-corrected', body, 'ייבוא-מתוקן.xlsx');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'הורדת הקובץ המתוקן נכשלה');
    } finally {
      setDownloading(false);
    }
  }

  const unknownCompanies = preview?.unknownInstitutions ?? [];
  const companyTypesChosen = unknownCompanies.every((name) => companyTypes[name]);

  function confirmBody(): FormData | null {
    if (!file) return null;
    const body = new FormData();
    body.set('file', file);
    if (unknownCompanies.length > 0) body.set('institutionTypes', JSON.stringify(companyTypes));
    if (Object.keys(overrides).length > 0) body.set('overrides', JSON.stringify(overrides));
    if (Object.keys(cellEdits).length > 0) body.set('cells', JSON.stringify(cellEdits));
    if (ignored.length > 0) body.set('ignored', JSON.stringify(ignored));
    if (skipped.length > 0) body.set('skipped', JSON.stringify(skipped));
    if (approvedKeys.length > 0) body.set('approvedFixes', String(approvedKeys.length));
    return body;
  }

  function confirmImport() {
    if (!file || !preview?.canCommit || !companyTypesChosen || running) return;
    const body = confirmBody();
    if (!body) return;
    const again = () => {
      const next = confirmBody();
      if (next) streamForm('commit', next);
    };
    retryRef.current = again;
    streamForm('commit', body);
  }

  const problemLine = (line: PreviewLine) => line.status === 'error' || Boolean(line.warning) || (line.issues?.length ?? 0) > 0;
  const visibleLines = (lines: PreviewLine[]) => (problemsOnly ? lines.filter(problemLine) : lines);
  const clientLines = visibleLines(preview?.lines.filter((line) => line.sheet === 'לקוחות') ?? []);
  const productLines = visibleLines(preview?.lines.filter((line) => line.sheet === 'מוצרים') ?? []);
  const correctedReady = Object.keys(cellEdits).length > 0 || (preview?.totals.whitespaceNames ?? 0) > 0;
  const errorLines = (preview?.lines ?? []).filter((line) => line.status === 'error');
  const skippedLines = (preview?.lines ?? []).filter((line) => line.status === 'skipped');
  const importable = (preview?.lines ?? []).filter((line) => line.status === 'new' || line.status === 'update').length;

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
      <form className="card import-dropzone" onSubmit={(event) => void showPreview(event)}>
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
            setOverrides({});
            setCellEdits({});
            setIgnored([]);
            setSkipped([]);
            setProblemsOnly(false);
            setEditingKey(null);
            setOpenRows({});
          }}
        />
        {file ? <p className="chip ok import-file-chip">{file.name}</p> : null}
        <PendingButton className="btn btn-primary" type="submit" pending={previewing || running} pendingLabel={running ? 'מייבא...' : 'טוען...'}>
          {text.preview}
        </PendingButton>
      </form>
      {error ? <p className="error">{error}</p> : null}
      {summary ? (
        <section className="card import-summary-card" aria-label={text.done}>
          <p className="chip ok import-status">{summary.kind === 'balances' ? text.balanceDone : text.done}</p>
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
              {(summary.createdInstitutions ?? 0) > 0 ? ` · ${text.unknownCompanies}: ${summary.createdInstitutions}` : ''}
              {(summary.addedProductTypes ?? []).length > 0 ? ` · ${text.addedToCatalog}: ${(summary.addedProductTypes ?? []).join(', ')}` : ''}
              {(summary.deals ?? 0) > 0 ? ` · ${text.gatheringScope} ${summary.gatheringScopeLabel} (${summary.deals})` : ''}
            </p>
          )}
        </section>
      ) : null}
      {preview?.kind === 'balances' ? (
        <section className="card import-preview-card" aria-label={text.preview}>
          <p className="summary">
            {preview.totals.changed ?? 0} {text.update}
            {(preview.totals.warnings ?? 0) > 0 ? ` · ${text.warning} ${preview.totals.warnings}` : ''}
          </p>
          {preview.lines.length === 0 ? <p className="empty">{text.nothing}</p> : <BalancePreviewTable lines={preview.lines} />}
          {!preview.canCommit && preview.lines.some((line) => line.status === 'error') ? <p className="error">{text.blocked}</p> : null}
          <button className="btn btn-primary" type="button" disabled={!preview.canCommit || running} onClick={() => confirmImport()}>
            {text.confirm}
          </button>
        </section>
      ) : null}
      {preview && preview.kind !== 'balances' ? (
        <section className="card import-preview-card" aria-label={text.preview}>
          <p data-testid="import-format">
            {text.detected}: {preview.format === 'wide' ? text.wideFormat : preview.format === 'names' ? text.namesFormat : text.templateFormat}
          </p>
          {preview.namesSentence ? <p>{preview.namesSentence}</p> : null}
          {(preview.reviews ?? []).length > 0 ? (
            <div data-testid="import-reviews">
              <p className="inline-note">
                <span className="chip review import-status">
                  {text.reviewClients}: {preview.reviews?.length}
                </span>
                <HelpTip text={text.reviewHelp} />
              </p>
              <ul>
                {(preview.reviews ?? []).map((review) => (
                  <li key={`${review.name}-${review.reason}`}>
                    {review.name}: {review.reason}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="summary inline-note">
            <span>
              {preview.totals.clients} {text.clients} · {preview.totals.products} {text.products} · {text.aum} {preview.totals.aumLabel} ·{' '}
              {text.salary} {preview.totals.baseSalaryLabel}
              {(preview.totals.missingSalaryRules ?? 0) > 0
                ? ` · ${text.missingRule} ${preview.totals.missingSalaryRules}${(preview.totals.missingSalaryGroups ?? [])
                    .map((group) => ` · ${group.company} · ${group.product} ${group.count}`)
                    .join('')}`
                : ''}
            </span>
            <HelpTip text={salaryHelp} />
          </div>
          {preview.format === 'wide' ? (
            <div className="summary inline-note" data-testid="gathering-total">
              <span>
                {text.gatheringScope} {preview.totals.gatheringScopeLabel}
                {(preview.totals.gatherings ?? 0) > 0 ? ` · ${preview.totals.gatherings} ${text.gathering}` : ''}
              </span>
              <HelpTip text={text.gatheringScopeHelp} />
            </div>
          ) : null}
          {preview.totals.outsideLabel ? (
            <div className="summary inline-note" data-testid="outside-total">
              <span>
                {text.outsideTotal} {preview.totals.outsideLabel}
              </span>
              <HelpTip text={text.outsideHelp} />
            </div>
          ) : null}
          {unknownCompanies.length > 0 ? (
            <UnknownCompanies
              details={preview.unknownInstitutionRows ?? unknownCompanies.map((name) => ({ name, rows: [] }))}
              chosen={companyTypes}
              onChoose={(name, type) => {
                const next = { ...companyTypes };
                if (type) next[name] = type;
                else delete next[name];
                setCompanyTypes(next);
                void requestPreview(overrides, cellEdits, ignored, skipped, next);
              }}
            />
          ) : null}
          {(preview.productMapping ?? []).length > 0 ? <ProductMapping lines={preview.productMapping ?? []} /> : null}
          <div className="import-fixes" data-testid="import-fixes">
            <p>
              {preview.totals.problems ?? 0} {text.problems} · {preview.totals.suggestions ?? 0} {text.suggestions}
            </p>
            {(preview.totals.whitespaceNames ?? 0) > 0 ? (
              <p>
                {text.whitespaceFixed}: {preview.totals.whitespaceNames}
              </p>
            ) : null}
            <div className="import-fixes-actions">
              <button className="btn btn-secondary" type="button" disabled={previewing || (preview.totals.suggestions ?? 0) === 0} onClick={approveAll}>
                {text.approveAll}
              </button>
              <button className="btn btn-secondary" type="button" disabled={downloading || !correctedReady} onClick={() => void downloadCorrected()}>
                {text.downloadCorrected}
              </button>
              <button className="btn btn-secondary" type="button" aria-pressed={problemsOnly} onClick={() => setProblemsOnly((current) => !current)}>
                {text.problemsOnly}
              </button>
            </div>
          </div>
          <div className="import-plan" data-testid="import-plan">
            <span>{text.importPlan.replace('{ok}', String(importable)).replace('{skipped}', String(skippedLines.length))}</span>
            <HelpTip text={text.rowFixHelp} />
          </div>
          {errorLines.length > 0 ? (
            <div className="import-fixes-actions">
              <button className="btn btn-secondary" type="button" disabled={previewing} onClick={() => applySkipped([...new Set([...skipped, ...errorLines.map((line) => line.skipKey).filter((key): key is string => Boolean(key))])])}>
                {text.skipAll}
              </button>
            </div>
          ) : null}
          <div className="import-error-list">
            {errorLines.map((line) => (
              <ErrorRowCard
                key={line.skipKey ?? `${line.sheet}-${line.row}`}
                line={line}
                open={openRows[line.skipKey ?? ''] === true}
                disabled={previewing}
                onToggle={() => {
                  const key = line.skipKey ?? '';
                  setOpenRows((current) => ({ ...current, [key]: !current[key] }));
                }}
                onSkip={() => {
                  if (line.skipKey) applySkipped(skipped.includes(line.skipKey) ? skipped : [...skipped, line.skipKey]);
                }}
                onRecheck={(edits, change) => recheckRow(line, edits, change)}
              />
            ))}
            {skippedLines.map((line) => (
              <p key={`skipped-${line.skipKey}`} className="meta">
                {text.row} {line.row} · {line.title} · {text.skipped}
                <button className="btn btn-ghost" type="button" disabled={previewing || !line.skipKey} onClick={() => applySkipped(skipped.filter((key) => key !== line.skipKey))}>
                  {text.unskip}
                </button>
              </p>
            ))}
          </div>
          {preview.lines.length === 0 ? <p className="empty">{text.nothing}</p> : null}
          {clientLines.length > 0 ? (
            <PreviewTable
              title={text.clients}
              lines={clientLines}
              editingKey={editingKey}
              openRows={openRows}
              onEdit={setEditingKey}
              onApprove={previewing ? undefined : approveSuggestion}
              onIgnore={previewing ? undefined : ignoreSuggestion}
              onSave={previewing ? undefined : saveEdit}
              onToggleRow={(key) => setOpenRows((current) => ({ ...current, [key]: !current[key] }))}
            />
          ) : null}
          {productLines.length > 0 ? (
            <PreviewTable
              title={text.products}
              lines={productLines}
              onChangeRow={previewing ? undefined : changeRow}
              editingKey={editingKey}
              openRows={openRows}
              onEdit={setEditingKey}
              onApprove={previewing ? undefined : approveSuggestion}
              onIgnore={previewing ? undefined : ignoreSuggestion}
              onSave={previewing ? undefined : saveEdit}
              onToggleRow={(key) => setOpenRows((current) => ({ ...current, [key]: !current[key] }))}
            />
          ) : null}
          {!preview.canCommit && preview.lines.some((line) => line.status === 'error') ? <p className="error">{text.blocked}</p> : null}
          {(preview.unknownInstitutionRows ?? [])
            .filter((item) => !companyTypes[item.name])
            .map((item) => (
              <p key={item.name} className="error" data-testid="company-type-required">
                {text.companyTypeFor} „{item.name}”
                {item.rows.length > 0 ? ` (שורה ${item.rows.join(', ')})` : ''}.
              </p>
            ))}
          <PendingButton
            className="btn btn-primary"
            type="button"
            disabled={!preview.canCommit || !companyTypesChosen}
            pending={running || previewing}
            pendingLabel={running ? 'מייבא...' : 'טוען...'}
            onClick={() => void confirmImport()}
          >
            {text.confirm}
          </PendingButton>
        </section>
      ) : null}
      <p className="sr-only" data-testid="import-progress-log">
        {progressLog.join(' | ')}
      </p>
      {run ? <ImportRunDialog state={run} onRetry={() => retryRef.current?.()} /> : null}
    </>
  );
}

function ErrorRowCard({
  line,
  open,
  disabled,
  onToggle,
  onSkip,
  onRecheck,
}: {
  line: PreviewLine;
  open: boolean;
  disabled: boolean;
  onToggle: () => void;
  onSkip: () => void;
  onRecheck: (edits: CellEdits, change?: RowOverride) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries((line.cells ?? []).map((cell) => [cell.key, cell.value])));
  const [recruit, setRecruit] = useState(line.gathering?.newRecruitment ?? false);
  const [dealDate, setDealDate] = useState(line.gathering?.dealDate ?? '');
  const [monthly, setMonthly] = useState(line.gathering?.monthlyDeposit ?? '');
  const reasons = line.issues?.length ? line.issues.map((issue) => `${issue.header}: ${issue.message}`) : line.errors.map((item) => `${item.header}: ${item.message}`);
  return (
    <article className="import-error-card" data-testid={`import-error-${(line.skipKey ?? String(line.row)).replaceAll(':', '-')}`}>
      <h3>
        {text.row} {line.row} · {line.title}
      </h3>
      {reasons.map((reason) => (
        <p key={reason}>{reason}</p>
      ))}
      <div className="import-fixes-actions">
        <button className="btn btn-secondary" type="button" disabled={disabled || (line.cells ?? []).length === 0} onClick={onToggle}>
          {text.editRow}
        </button>
        <button className="btn btn-secondary" type="button" disabled={disabled || !line.skipKey} onClick={onSkip}>
          {text.skipRow}
        </button>
      </div>
      {open ? (
        <div className="import-cell-edit">
          {(line.cells ?? []).map((cell) => (
            <label key={cell.key}>
              {cell.header}
              <input
                aria-label={`${cell.header} שורה ${line.row}`}
                value={values[cell.key] ?? ''}
                disabled={disabled}
                onChange={(event) => setValues((current) => ({ ...current, [cell.key]: event.target.value }))}
              />
            </label>
          ))}
          {line.gathering ? (
            <>
              <label>
                <input type="checkbox" checked={recruit} disabled={disabled} onChange={(event) => setRecruit(event.target.checked)} />
                {text.gathering}
              </label>
              {recruit ? (
                <label>
                  {text.dealDate}
                  <input type="date" aria-label={`${text.dealDate} שורה ${line.row}`} value={dealDate} disabled={disabled} onChange={(event) => setDealDate(event.target.value)} />
                </label>
              ) : null}
              {recruit && (line.gathering.monthlyRequired || monthly) ? (
                <label>
                  {text.monthlyDeposit}
                  <input aria-label={`${text.monthlyDeposit} שורה ${line.row}`} value={monthly} disabled={disabled} onChange={(event) => setMonthly(event.target.value)} />
                </label>
              ) : null}
            </>
          ) : null}
          <button
            className="btn btn-primary"
            type="button"
            disabled={disabled}
            onClick={() =>
              onRecheck(values, line.gathering ? { newRecruitment: recruit, dealDate: dealDate || null, monthlyDeposit: monthly || null } : undefined)
            }
          >
            {text.recheck}
          </button>
        </div>
      ) : null}
    </article>
  );
}

function rowKey(line: PreviewLine, index: number): string {
  return `${line.sheet}-${line.row}-${line.gathering?.key ?? line.title}-${index}`;
}

function problemRow(line: PreviewLine): boolean {
  return line.status === 'error' || Boolean(line.warning) || (line.issues ?? []).length > 0;
}

function PreviewTable({
  title,
  lines,
  onChangeRow,
  editingKey,
  openRows,
  onEdit,
  onApprove,
  onIgnore,
  onSave,
  onToggleRow,
}: {
  title: string;
  lines: PreviewLine[];
  onChangeRow?: (key: string, change: RowOverride) => void;
  editingKey: string | null;
  openRows: Record<string, boolean>;
  onEdit: (key: string | null) => void;
  onApprove?: (key: string, suggestion: string) => void;
  onIgnore?: (key: string) => void;
  onSave?: (key: string, value: string) => void;
  onToggleRow: (key: string) => void;
}) {
  const withGathering = lines.some((line) => line.gathering);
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
            {withGathering ? <th>{text.gathering}</th> : null}
            <th>{text.errors}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => (
            <tr key={rowKey(line, index)}>
              <td data-label={text.row}>{line.row}</td>
              <td data-label={text.who}>
                {line.title}
                {line.outsideSystem ? <span className="chip import-status">{text.outsideBadge}</span> : null}
              </td>
              <td data-label={text.id}>{line.idMask}</td>
              <td data-label={text.status}>
                <span className={statusClass[line.status]}>{statusLabel[line.status]}</span>
              </td>
              {withGathering ? (
                <td data-label={text.gathering}>
                  {line.gathering?.eligible ? <GatheringCell view={line.gathering} title={line.title} onChange={onChangeRow} /> : '—'}
                </td>
              ) : null}
              <td data-label={text.errors}>
                <IssueList
                  line={line}
                  rowKey={rowKey(line, index)}
                  editingKey={editingKey}
                  open={openRows[rowKey(line, index)] === true}
                  onEdit={onEdit}
                  onApprove={onApprove}
                  onIgnore={onIgnore}
                  onSave={onSave}
                  onToggleRow={onToggleRow}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function IssueList({
  line,
  rowKey: key,
  editingKey,
  open,
  onEdit,
  onApprove,
  onIgnore,
  onSave,
  onToggleRow,
}: {
  line: PreviewLine;
  rowKey: string;
  editingKey: string | null;
  open: boolean;
  onEdit: (key: string | null) => void;
  onApprove?: (key: string, suggestion: string) => void;
  onIgnore?: (key: string) => void;
  onSave?: (key: string, value: string) => void;
  onToggleRow: (key: string) => void;
}) {
  const issues = line.issues ?? [];
  if (issues.length === 0 && line.errors.length === 0 && !line.warning && !problemRow(line)) return '—';
  return (
    <div>
      {line.warning ? <p>{line.warning}</p> : null}
      {issues.length === 0
        ? line.errors.map((item) => (
            <span key={`${item.header}-${item.message}`}>
              {item.header}: {item.message}
              <br />
            </span>
          ))
        : issues.map((issue) => (
            <div className="import-issue" key={issue.key}>
              <p>
                {issue.header}: {issue.message}
              </p>
              {issue.suggestion ? (
                <div className="import-issue-actions">
                  <span>
                    {text.suggestion}: {issue.suggestion}
                  </span>
                  <button className="btn btn-secondary" type="button" disabled={!onApprove} onClick={() => onApprove?.(issue.key, issue.suggestion ?? '')}>
                    {text.approveFix}
                  </button>
                  <button className="btn btn-secondary" type="button" onClick={() => onEdit(editingKey === issue.key ? null : issue.key)}>
                    {text.editFix}
                  </button>
                  <button className="btn btn-secondary" type="button" disabled={!onIgnore} onClick={() => onIgnore?.(issue.key)}>
                    {text.ignoreFix}
                  </button>
                </div>
              ) : null}
              {editingKey === issue.key ? <CellEditor issueKey={issue.key} fallback={issue.suggestion ?? ''} disabled={!onSave} onSave={onSave} /> : null}
            </div>
          ))}
      {problemRow(line) && (line.cells?.length ?? 0) > 0 ? (
        <div className="import-cell-edit">
          <button className="btn btn-secondary" type="button" onClick={() => onToggleRow(key)}>
            {text.editRow}
          </button>
          {open
            ? (line.cells ?? []).map((cell) => (
                <CellEditor key={cell.key} issueKey={cell.key} label={cell.header} fallback={cell.value} disabled={!onSave} onSave={onSave} />
              ))
            : null}
        </div>
      ) : null}
    </div>
  );
}

function CellEditor({
  issueKey,
  label,
  fallback,
  disabled,
  onSave,
}: {
  issueKey: string;
  label?: string;
  fallback: string;
  disabled: boolean;
  onSave?: (key: string, value: string) => void;
}) {
  const [value, setValue] = useState(fallback);
  return (
    <div className="import-cell-edit">
      {label ? <span>{label}</span> : null}
      <input value={value} aria-label={label ?? text.editFix} disabled={disabled} onChange={(event) => setValue(event.target.value)} />
      <button className="btn btn-secondary" type="button" disabled={disabled} onClick={() => onSave?.(issueKey, value)}>
        {text.saveEdit}
      </button>
    </div>
  );
}

function GatheringCell({
  view,
  title,
  onChange,
}: {
  view: GatheringView;
  title: string;
  onChange: ((key: string, change: RowOverride) => void) | undefined;
}) {
  const showMonthly = view.monthlyRequired || view.monthlyDeposit != null;
  return (
    <div className="import-gathering">
      <label className="import-gathering-toggle">
        <input
          type="checkbox"
          checked={view.newRecruitment}
          disabled={!onChange}
          aria-label={`${text.gathering}: ${title}`}
          onChange={(event) => onChange?.(view.key, { newRecruitment: event.target.checked })}
        />
        {text.gathering}
      </label>
      {view.newRecruitment ? (
        <label>
          {text.dealDate}
          <input
            type="date"
            value={view.dealDate ?? ''}
            disabled={!onChange}
            aria-label={`${text.dealDate}: ${title}`}
            onChange={(event) => onChange?.(view.key, { dealDate: event.target.value || null })}
          />
        </label>
      ) : null}
      {view.newRecruitment && showMonthly ? (
        <label>
          {text.monthlyDeposit}
          <input
            key={`${view.key}-${view.monthlyDeposit ?? ''}`}
            inputMode="decimal"
            defaultValue={view.monthlyDeposit ?? ''}
            disabled={!onChange}
            aria-label={`${text.monthlyDeposit}: ${title}`}
            onBlur={(event) => {
              const value = event.target.value.trim();
              if (value !== (view.monthlyDeposit ?? '')) onChange?.(view.key, { monthlyDeposit: value || null });
            }}
          />
        </label>
      ) : null}
      {view.newRecruitment && view.scopeNetLabel ? <span className="import-gathering-scope">{view.scopeNetLabel}</span> : null}
    </div>
  );
}

function UnknownCompanies({
  details,
  chosen,
  onChoose,
}: {
  details: Array<{ name: string; rows: number[] }>;
  chosen: Record<string, CompanyType>;
  onChoose: (name: string, type: CompanyType | null) => void;
}) {
  return (
    <section className="import-companies" aria-label={text.unknownCompanies}>
      <h2>{text.unknownCompanies}</h2>
      <p className="summary">{text.unknownCompaniesHelp}</p>
      <ul className="import-company-list">
        {details.map((item, index) => (
          <li key={item.name}>
            <label htmlFor={`company-type-${index}`}>
              {item.name}
              {item.rows.length > 0 ? ` · שורה ${item.rows.join(', ')}` : ''}
            </label>
            <select
              id={`company-type-${index}`}
              aria-label={`${text.companyType}: ${item.name}`}
              value={chosen[item.name] ?? ''}
              onChange={(event) => onChoose(item.name, (event.target.value || null) as CompanyType | null)}
            >
              <option value="">{text.chooseCompanyType}</option>
              <option value="insurance">{text.companyTypes.insurance}</option>
              <option value="investment_house">{text.companyTypes.investment_house}</option>
            </select>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ProductMapping({ lines }: { lines: ProductMappingLine[] }) {
  return (
    <section aria-label={text.productMapping}>
      <h2>{text.productMapping}</h2>
      <ul className="import-mapping">
        {lines.map((line) => (
          <li key={line.label}>
            {line.label === line.catalogName ? line.label : `${line.label} ← ${line.catalogName}`}
            {line.added ? <span className="chip import-status">{text.addedToCatalog}</span> : null}
          </li>
        ))}
      </ul>
    </section>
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
