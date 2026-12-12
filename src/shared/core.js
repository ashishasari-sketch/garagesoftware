/*
 * Core business rules shared by the main process (database) and the screens.
 * Pure functions only: no database, no Electron. Covered by tests/core.test.js.
 *
 * Money is always handled in PAISE (integers) to avoid floating-point errors.
 * ₹125.50 is stored as 12550.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GarageCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- Number plates ----------

  /** "mp 09 ab-1234" -> "MP09AB1234" */
  function normalizePlate(input) {
    return String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  const STATE_PLATE = /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{1,4}$/; // MP09AB1234, DL3CAB1234
  const BH_PLATE = /^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$/;               // 22BH1234AA

  /** True for normal state plates and BH-series plates. Others (temporary, old) are allowed with a warning. */
  function isValidPlate(plate) {
    const p = normalizePlate(plate);
    return STATE_PLATE.test(p) || BH_PLATE.test(p);
  }

  /** Nicer display: "MP09AB1234" -> "MP 09 AB 1234" (best effort). */
  function formatPlate(plate) {
    const p = normalizePlate(plate);
    let m = p.match(/^([A-Z]{2})([0-9]{1,2})([A-Z]{0,3})([0-9]{1,4})$/);
    if (m) return [m[1], m[2], m[3], m[4]].filter(Boolean).join(' ');
    m = p.match(/^([0-9]{2})(BH)([0-9]{4})([A-Z]{1,2})$/);
    if (m) return [m[1], m[2], m[3], m[4]].join(' ');
    return p;
  }

  // ---------- Mobile numbers ----------

  /** "+91 98260-12345" -> "9826012345". Returns '' if it cannot be made into 10 digits. */
  function normalizeMobile(input) {
    let d = String(input || '').replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
    else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
    return d.length === 10 ? d : '';
  }

  function isValidMobile(input) {
    const d = normalizeMobile(input);
    return /^[6-9][0-9]{9}$/.test(d);
  }

  /** What kind of search text is this? */
  function classifySearch(text) {
    const raw = String(text || '').trim();
    const digits = raw.replace(/\D/g, '');
    const plate = normalizePlate(raw);
    if (!raw) return { kind: 'empty' };
    if (/^[0-9+\-\s]+$/.test(raw) && normalizeMobile(raw)) return { kind: 'mobile', value: normalizeMobile(raw) };
    if (/^[0-9]{3,4}$/.test(raw)) return { kind: 'last4', value: digits };
    if (/[A-Z]/.test(plate) && /[0-9]/.test(plate)) return { kind: 'plate', value: plate };
    return { kind: 'text', value: raw };
  }

  // ---------- Money ----------

  /** "125.5" or 125.5 -> 12550 paise */
  function toPaise(rupees) {
    const n = Number(String(rupees).replace(/,/g, ''));
    if (!isFinite(n)) return 0;
    return Math.round(n * 100);
  }

  /** 12550 -> "125.50" */
  function fromPaise(paise) {
    return (Math.round(paise) / 100).toFixed(2);
  }

  /** 1234567 paise -> "₹12,345.67" (Indian digit grouping) */
  function formatINR(paise) {
    const neg = paise < 0;
    const abs = Math.abs(Math.round(paise));
    const rupees = Math.floor(abs / 100);
    const p = String(abs % 100).padStart(2, '0');
    const s = String(rupees);
    let grouped = s;
    if (s.length > 3) {
      const last3 = s.slice(-3);
      const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
      grouped = rest + ',' + last3;
    }
    return (neg ? '-' : '') + '₹' + grouped + '.' + p;
  }

  /** Round half away from zero to whole paise. */
  function roundPaise(x) {
    return x < 0 ? -Math.round(-x) : Math.round(x);
  }

  // ---------- GST invoice maths ----------

  /**
   * Calculate an invoice.
   * items: [{ type:'part'|'labour', description, hsnSac, qty, ratePaise, discountPaise, gstRate }]
   * opts:  { gstEnabled: true, interState: false }
   *
   * Rules:
   *  - line amount = qty × rate, minus line discount = taxable value
   *  - tax is worked out per line; for intra-state it is split into CGST and SGST,
   *    each rounded to the paisa separately (so CGST always equals SGST)
   *  - grand total is rounded to the nearest rupee; the difference is shown as round-off
   */
  function calcInvoice(items, opts) {
    const o = Object.assign({ gstEnabled: true, interState: false }, opts || {});
    let taxable = 0, cgst = 0, sgst = 0, igst = 0, discount = 0, gross = 0;
    const lines = (items || []).map(function (it) {
      const qty = Number(it.qty) || 0;
      const rate = Math.round(Number(it.ratePaise) || 0);
      const amount = roundPaise(qty * rate);
      const disc = Math.min(Math.max(Math.round(Number(it.discountPaise) || 0), 0), Math.max(amount, 0));
      const lineTaxable = amount - disc;
      const r = o.gstEnabled ? (Number(it.gstRate) || 0) : 0;
      let lc = 0, ls = 0, li = 0;
      if (r > 0) {
        if (o.interState) li = roundPaise(lineTaxable * r / 100);
        else { lc = roundPaise(lineTaxable * r / 200); ls = lc; }
      }
      gross += amount; discount += disc; taxable += lineTaxable;
      cgst += lc; sgst += ls; igst += li;
      return Object.assign({}, it, {
        qty: qty, ratePaise: rate, amountPaise: amount, discountPaise: disc,
        taxablePaise: lineTaxable, gstRate: r, cgstPaise: lc, sgstPaise: ls, igstPaise: li,
        totalPaise: lineTaxable + lc + ls + li
      });
    });
    const beforeRound = taxable + cgst + sgst + igst;
    const total = Math.round(beforeRound / 100) * 100;
    return {
      lines: lines,
      grossPaise: gross,
      discountPaise: discount,
      taxablePaise: taxable,
      cgstPaise: cgst,
      sgstPaise: sgst,
      igstPaise: igst,
      roundOffPaise: total - beforeRound,
      totalPaise: total,
      partsPaise: lines.filter(function (l) { return l.type === 'part'; }).reduce(function (a, l) { return a + l.totalPaise; }, 0),
      labourPaise: lines.filter(function (l) { return l.type === 'labour'; }).reduce(function (a, l) { return a + l.totalPaise; }, 0)
    };
  }

  /** Tax summary grouped by GST rate, for the bottom of the invoice. */
  function taxSummary(lines) {
    const map = {};
    (lines || []).forEach(function (l) {
      const k = String(l.gstRate || 0);
      if (!map[k]) map[k] = { gstRate: Number(k), taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
      map[k].taxablePaise += l.taxablePaise;
      map[k].cgstPaise += l.cgstPaise;
      map[k].sgstPaise += l.sgstPaise;
      map[k].igstPaise += l.igstPaise;
    });
    return Object.keys(map).sort(function (a, b) { return a - b; }).map(function (k) { return map[k]; });
  }

  // ---------- Invoice numbering (GST: consecutive, unique per financial year) ----------

  /** Indian financial year for a date: 15 Mar 2027 -> "2026-27", 1 Apr 2027 -> "2027-28" */
  function financialYear(date) {
    const d = date instanceof Date ? date : new Date(date);
    const y = d.getFullYear();
    const start = d.getMonth() >= 3 ? y : y - 1; // April = month 3
    return start + '-' + String((start + 1) % 100).padStart(2, '0');
  }

  /** ("SG", "2026-27", 7) -> "SG/2026-27/0007"  (prefix max 3 letters, so the number stays within the 16 characters GST allows) */
  function formatInvoiceNo(prefix, fy, seq) {
    const p = String(prefix || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
    const n = String(seq).padStart(4, '0');
    return (p ? p + '/' : '') + fy + '/' + n;
  }

  // ---------- Amount in words (Indian system) ----------

  const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven',
    'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function twoDigits(n) {
    if (n < 20) return ONES[n];
    return TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
  }
  function threeDigits(n) {
    const h = Math.floor(n / 100), r = n % 100;
    return (h ? ONES[h] + ' Hundred' + (r ? ' ' : '') : '') + (r ? twoDigits(r) : '');
  }

  /** 123456 -> "One Lakh Twenty Three Thousand Four Hundred Fifty Six" */
  function numberToWordsIndian(num) {
    num = Math.floor(Math.abs(num));
    if (num === 0) return 'Zero';
    const parts = [];
    const crore = Math.floor(num / 10000000); num %= 10000000;
    const lakh = Math.floor(num / 100000); num %= 100000;
    const thousand = Math.floor(num / 1000); num %= 1000;
    if (crore) parts.push(numberToWordsIndian(crore) + ' Crore');
    if (lakh) parts.push(twoDigits(lakh) + ' Lakh');
    if (thousand) parts.push(twoDigits(thousand) + ' Thousand');
    if (num) parts.push(threeDigits(num));
    return parts.join(' ');
  }

  function amountInWords(paise) {
    const rupees = Math.floor(Math.abs(paise) / 100);
    const p = Math.abs(paise) % 100;
    return 'Rupees ' + numberToWordsIndian(rupees) + (p ? ' and ' + twoDigits(p) + ' Paise' : '') + ' Only';
  }

  // ---------- Misc ----------

  const JOB_STATUSES = ['Open', 'In progress', 'Waiting for parts', 'Ready', 'Delivered', 'Cancelled'];

  /** GSTIN format check (15 characters). */
  function isValidGSTIN(g) {
    return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(String(g || '').toUpperCase());
  }

  /** WhatsApp click-to-chat link (opens WhatsApp with the message filled in). */
  function whatsappLink(mobile, text) {
    const m = normalizeMobile(mobile);
    return 'https://wa.me/91' + m + '?text=' + encodeURIComponent(text || '');
  }

  return {
    normalizePlate, isValidPlate, formatPlate,
    normalizeMobile, isValidMobile, classifySearch,
    toPaise, fromPaise, formatINR, calcInvoice, taxSummary,
    financialYear, formatInvoiceNo, amountInWords, numberToWordsIndian,
    JOB_STATUSES, isValidGSTIN, whatsappLink
  };
});
