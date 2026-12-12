const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/shared/core');

test('number plates are normalised and validated', () => {
  assert.equal(C.normalizePlate('mp 09 ab-1234'), 'MP09AB1234');
  assert.equal(C.normalizePlate(' dl.3c.ab.1234 '), 'DL3CAB1234');
  assert.ok(C.isValidPlate('MP09AB1234'));
  assert.ok(C.isValidPlate('DL3CAB1234'));
  assert.ok(C.isValidPlate('22 BH 1234 AA'));
  assert.ok(!C.isValidPlate('HELLO'));
  assert.equal(C.formatPlate('MP09AB1234'), 'MP 09 AB 1234');
  assert.equal(C.formatPlate('22BH1234AA'), '22 BH 1234 AA');
});

test('mobile numbers are normalised and validated', () => {
  assert.equal(C.normalizeMobile('+91 98260-12345'), '9826012345');
  assert.equal(C.normalizeMobile('09826012345'), '9826012345');
  assert.equal(C.normalizeMobile('12345'), '');
  assert.ok(C.isValidMobile('9826012345'));
  assert.ok(!C.isValidMobile('1826012345'));
});

test('search text is classified', () => {
  assert.deepEqual(C.classifySearch('98260 12345'), { kind: 'mobile', value: '9826012345' });
  assert.deepEqual(C.classifySearch('1234'), { kind: 'last4', value: '1234' });
  assert.deepEqual(C.classifySearch('mp09ab1234'), { kind: 'plate', value: 'MP09AB1234' });
  assert.equal(C.classifySearch('Ramesh').kind, 'text');
  assert.equal(C.classifySearch('  ').kind, 'empty');
});

test('money helpers', () => {
  assert.equal(C.toPaise('125.5'), 12550);
  assert.equal(C.toPaise('1,250'), 125000);
  assert.equal(C.toPaise(0.1 + 0.2), 30);
  assert.equal(C.fromPaise(12550), '125.50');
  assert.equal(C.formatINR(123456789), '₹12,34,567.89');
  assert.equal(C.formatINR(99900), '₹999.00');
});

test('intra-state invoice: CGST = SGST, per-line rounding, round-off to rupee', () => {
  const r = C.calcInvoice([
    { type: 'part', description: 'Oil filter', qty: 1, ratePaise: 35000, gstRate: 18 },
    { type: 'part', description: 'Engine oil 1L', qty: 3.5, ratePaise: 45099, gstRate: 18 },
    { type: 'labour', description: 'Periodic service', qty: 1, ratePaise: 80000, discountPaise: 5000, gstRate: 18 }
  ], { gstEnabled: true, interState: false });

  // Oil filter: 350.00 taxable, CGST 31.50, SGST 31.50
  assert.equal(r.lines[0].cgstPaise, 3150);
  assert.equal(r.lines[0].sgstPaise, 3150);
  // Engine oil: 3.5 × 450.99 = 1578.465 -> 1578.47 taxable; 9% = 142.0623 -> 142.06 each
  assert.equal(r.lines[1].taxablePaise, 157847);
  assert.equal(r.lines[1].cgstPaise, 14206);
  // Labour: 800 - 50 = 750 taxable; 67.50 each
  assert.equal(r.lines[2].taxablePaise, 75000);
  assert.equal(r.lines[2].cgstPaise, 6750);

  assert.equal(r.taxablePaise, 35000 + 157847 + 75000);
  assert.equal(r.cgstPaise, r.sgstPaise);
  assert.equal(r.igstPaise, 0);
  const before = r.taxablePaise + r.cgstPaise + r.sgstPaise;
  assert.equal(r.totalPaise % 100, 0, 'total is whole rupees');
  assert.equal(r.totalPaise - before, r.roundOffPaise);
  assert.ok(Math.abs(r.roundOffPaise) <= 50);
  assert.equal(r.discountPaise, 5000);
});

test('inter-state invoice uses IGST only', () => {
  const r = C.calcInvoice([{ type: 'part', qty: 2, ratePaise: 10000, gstRate: 18 }], { interState: true });
  assert.equal(r.igstPaise, 3600);
  assert.equal(r.cgstPaise, 0);
  assert.equal(r.totalPaise, 23600);
});

test('non-GST bill has no tax', () => {
  const r = C.calcInvoice([{ type: 'labour', qty: 1, ratePaise: 49950, gstRate: 18 }], { gstEnabled: false });
  assert.equal(r.cgstPaise + r.sgstPaise + r.igstPaise, 0);
  assert.equal(r.totalPaise, 50000);
  assert.equal(r.roundOffPaise, 50);
});

test('discount cannot exceed the line amount', () => {
  const r = C.calcInvoice([{ type: 'part', qty: 1, ratePaise: 10000, discountPaise: 99999, gstRate: 18 }]);
  assert.equal(r.taxablePaise, 0);
  assert.equal(r.totalPaise, 0);
});

test('tax summary groups by rate', () => {
  const r = C.calcInvoice([
    { type: 'part', qty: 1, ratePaise: 10000, gstRate: 18 },
    { type: 'part', qty: 1, ratePaise: 10000, gstRate: 5 },
    { type: 'labour', qty: 1, ratePaise: 20000, gstRate: 18 }
  ]);
  const s = C.taxSummary(r.lines);
  assert.equal(s.length, 2);
  assert.equal(s[1].gstRate, 18);
  assert.equal(s[1].taxablePaise, 30000);
});

test('financial year and invoice number format', () => {
  assert.equal(C.financialYear(new Date(2027, 2, 31)), '2026-27');
  assert.equal(C.financialYear(new Date(2027, 3, 1)), '2027-28');
  assert.equal(C.financialYear(new Date(2026, 11, 12)), '2026-27');
  const no = C.formatInvoiceNo('sg', '2026-27', 7);
  assert.equal(no, 'SG/2026-27/0007');
  assert.ok(no.length <= 16);
  assert.ok(C.formatInvoiceNo('LONGPREFIX', '2026-27', 9999).length <= 16);
});

test('amount in words', () => {
  assert.equal(C.amountInWords(123456700), 'Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven Only');
  assert.equal(C.amountInWords(150050), 'Rupees One Thousand Five Hundred and Fifty Paise Only');
});

test('GSTIN and WhatsApp link', () => {
  assert.ok(C.isValidGSTIN('23ABCDE1234F1Z5'));
  assert.ok(!C.isValidGSTIN('23ABCDE1234F1X5'));
  assert.equal(C.whatsappLink('9826012345', 'Hi there'), 'https://wa.me/919826012345?text=Hi%20there');
});
