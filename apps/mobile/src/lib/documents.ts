/**
 * Vendor documents (receipts, quotes, payment requests) and expenses: query keys, periods,
 * and the PDF actions (share the file, download, print only the document).
 */
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';

import { DOCUMENT_KINDS, todayIso, type ClientDocumentDTO, type DocumentKind, type VendorAccountDTO } from '@soon/shared';

import { ApiError } from './api';
import { API_URL } from './config';
import { formatMonth } from './dates';

export const docKeys = {
  all: ['documents'] as const,
  list: (from: string, to: string) => ['documents', 'list', from, to] as const,
  one: (id: string) => ['documents', 'one', id] as const,
  prefill: (q: string) => ['documents', 'prefill', q] as const,
  expenses: (from: string, to: string) => ['expenses', from, to] as const,
};

export const kindLabel = (k: DocumentKind) => DOCUMENT_KINDS.find((d) => d.key === k)?.label ?? 'מסמך';
export const docNumber = (n: number) => String(n).padStart(4, '0');

/** "קבלה 0003 - נועה כהן.pdf" (same as the server's download name). */
export function pdfFileName(d: Pick<ClientDocumentDTO, 'kind' | 'number' | 'clientName'>) {
  const client = d.clientName.replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 60);
  return `${kindLabel(d.kind)} ${docNumber(d.number)}${client ? ` - ${client}` : ''}.pdf`;
}

/** Where new documents and scans are emailed automatically (mirrors the server's rule). */
export function autoTarget(acc: VendorAccountDTO | undefined): 'accountant' | 'vendor' | null {
  if (!acc?.mailAvailable) return null;
  const s = acc.settings;
  if (s.accountantEmail && s.autoSendToAccountant) return 'accountant';
  return (s.documentsEmail ?? acc.accountEmail) ? 'vendor' : null;
}

// ---------- periods: a month "YYYY-MM" or a year "YYYY" ----------
export type Period = string;

export const thisMonth = (): Period => todayIso().slice(0, 7);

export function periodRange(p: Period): { from: string; to: string } {
  if (p.length === 4) return { from: `${p}-01-01`, to: `${p}-12-31` };
  const [y, m] = p.split('-').map(Number) as [number, number];
  return { from: `${p}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}

export function periodLabel(p: Period) {
  return p.length === 4 ? `שנת ${p}` : formatMonth(`${p}-01`);
}

/** The next / previous month or year. */
export function shiftPeriod(p: Period, step: number): Period {
  if (p.length === 4) return String(Number(p) + step);
  const [y, m] = p.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + step, 1));
  return d.toISOString().slice(0, 7);
}

/** True when the period is in the future (nothing to show yet). */
export function isFuture(p: Period) {
  return p > (p.length === 4 ? todayIso().slice(0, 4) : thisMonth());
}

// ---------- files ----------
async function fetchFile(path: string): Promise<Blob> {
  const res = await fetch(`${API_URL}${path}`, { credentials: 'include' });
  if (!res.ok) {
    const data = ((await res.json().catch(() => null)) ?? {}) as { error?: string };
    throw new ApiError(res.status, data.error ?? res.statusText, data);
  }
  return res.blob();
}

/** The document's PDF as a File (web only), for sharing or saving. */
export async function documentFile(d: ClientDocumentDTO): Promise<File> {
  const blob = await fetchFile(`/api/vendors/me/documents/${d.id}/pdf`);
  return new File([blob], pdfFileName(d), { type: 'application/pdf' });
}

/** Saves a blob as a file in the browser (web only). */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Downloads one of the vendor's files (CSV / ZIP export) in the browser. */
export async function downloadFile(path: string, name: string) {
  saveBlob(await fetchFile(path), name);
}

/**
 * Shares the PDF file itself (web: the system share sheet when it takes files, else a download;
 * native: opens the PDF, where the system viewer can share, save and print it).
 * Returns what happened, for the message to the vendor.
 */
export async function sharePdf(d: ClientDocumentDTO, ready?: File | null): Promise<'shared' | 'downloaded' | 'opened' | 'cancelled'> {
  if (Platform.OS !== 'web') {
    await WebBrowser.openBrowserAsync(d.pdfUrl);
    return 'opened';
  }
  const file = ready ?? (await documentFile(d));
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: file.name.replace(/\.pdf$/, '') });
      return 'shared';
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return 'cancelled';
      // NotAllowedError (the tap was too long ago) and others: fall back to a download.
    }
  }
  saveBlob(file, file.name);
  return 'downloaded';
}

/** Prints only the document (web): its print page in a hidden frame. Native opens the PDF instead. */
export async function printDocument(d: ClientDocumentDTO) {
  if (Platform.OS !== 'web') {
    await WebBrowser.openBrowserAsync(d.pdfUrl);
    return;
  }
  const html = await (await fetchFile(`/api/vendors/me/documents/${d.id}/print`)).text();
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  document.body.appendChild(frame);
  await new Promise<void>((resolve) => {
    frame.onload = () => resolve();
    frame.srcdoc = html;
  });
  const win = frame.contentWindow!;
  await (frame.contentDocument?.fonts?.ready ?? Promise.resolve());
  win.document.title = pdfFileName(d).replace(/\.pdf$/, '');
  win.focus();
  win.print();
  // print() returns when the dialog closes (Chrome, Safari); Firefox returns at once, so wait a little.
  setTimeout(() => frame.remove(), 60_000);
}

/** wa.me link for an Israeli phone number, with a text. */
export function whatsappUrl(phone: string, text: string) {
  const digits = phone.replace(/\D/g, '');
  const intl = digits.startsWith('972') ? digits : `972${digits.replace(/^0/, '')}`;
  return `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
}
