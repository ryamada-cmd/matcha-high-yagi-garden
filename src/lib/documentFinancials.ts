// Isolated v2 calculation candidate. Existing documents and legacy totals must
// not be recalculated using this module. All inputs are decimal strings in JPY.
export const taxCodes = ['REDUCED_8', 'STANDARD_10', 'EXPORT_EXEMPT', 'NON_TAXABLE', 'OUT_OF_SCOPE'] as const;
export type TaxCode = typeof taxCodes[number];
export const lineKinds = ['PRODUCT', 'DISCOUNT', 'RETURN_CREDIT', 'ADJUSTMENT'] as const;
export type LineKind = typeof lineKinds[number];
export type FinancialLine = Readonly<{
  kind: LineKind;
  taxCode: TaxCode;
  unitPrice: string;
  quantity: string;
}>;
export type TaxGroup = Readonly<{
  taxCode: TaxCode;
  taxRate: number;
  net: number;
  tax: number;
  gross: number;
}>;
export type FinancialTotals = Readonly<{
  lineAmounts: readonly number[];
  taxGroups: readonly TaxGroup[];
  net: number;
  tax: number;
  gross: number;
}>;
export type PaymentStatus = 'UNPAID' | 'PARTIAL' | 'PAID' | 'OVERPAID' | 'NO_CHARGE';

const maxYen = 999_999_999_999n;
const maxQuantity = 1_000_000n * 1000n;
const rates: Readonly<Record<TaxCode, number>> = {
  REDUCED_8: 8, STANDARD_10: 10, EXPORT_EXEMPT: 0, NON_TAXABLE: 0, OUT_OF_SCOPE: 0,
};

function decimal(input: string, scale: number, max: bigint, label: string): bigint {
  // Reject blanks, exponents, grouping separators, non-finite values, and
  // excessive precision instead of silently coercing them.
  if (typeof input !== 'string' || input.length > 32 || /\s/.test(input) ||
      !/^-?\d+(?:\.\d+)?$/.test(input)) {
    throw new RangeError(`${label}: invalid decimal`);
  }
  const negative = input.startsWith('-');
  const [whole, fraction = ''] = (negative ? input.slice(1) : input).split('.');
  if (fraction.length > scale) throw new RangeError(`${label}: too many decimal places`);
  const n = BigInt(whole) * (10n ** BigInt(scale)) + BigInt(fraction.padEnd(scale, '0') || '0');
  if (n > max) throw new RangeError(`${label}: out of range`);
  return negative ? -n : n;
}

function abs(n: bigint): bigint { return n < 0n ? -n : n; }
function checked(n: bigint, label: string): number {
  if (abs(n) > maxYen) throw new RangeError(`${label}: out of range`);
  return Number(n);
}
function roundHalfAway(n: bigint, divisor: bigint): bigint {
  const magnitude = (abs(n) + divisor / 2n) / divisor;
  return n < 0n ? -magnitude : magnitude;
}
function lineAmount(line: FinancialLine): bigint {
  if (!lineKinds.includes(line.kind)) throw new RangeError('invalid line kind');
  if (!taxCodes.includes(line.taxCode)) throw new RangeError('invalid tax code');
  const quantity = decimal(line.quantity, 3, maxQuantity, 'quantity');
  if (quantity <= 0n) throw new RangeError('quantity must be positive');
  let price = decimal(line.unitPrice, 2, maxYen * 100n, 'unit price');
  if (line.kind === 'PRODUCT' && price < 0n) throw new RangeError('product price must be nonnegative');
  if (line.kind === 'DISCOUNT' || line.kind === 'RETURN_CREDIT') price = -abs(price);
  // cents * milli-units -> integer yen, symmetric rounding for negative lines.
  const amount = roundHalfAway(price * quantity, 100_000n);
  checked(amount, 'line amount');
  if (line.kind !== 'PRODUCT' && amount === 0n) throw new RangeError('non-product amount must not be zero');
  return amount;
}

/** Ordinary documents only. Negative group balances require a separate
 * credit-note workflow; this module must not be used to issue credit notes. */
export function calculateDocumentFinancials(lines: readonly FinancialLine[]): FinancialTotals {
  if (lines.length > 500) throw new RangeError('too many lines');
  const bases = new Map<TaxCode, bigint>();
  const lineAmounts = lines.map((line) => {
    const amount = lineAmount(line);
    bases.set(line.taxCode, (bases.get(line.taxCode) ?? 0n) + amount);
    return Number(amount);
  });
  let net = 0n;
  let tax = 0n;
  const taxGroups: TaxGroup[] = [];
  for (const taxCode of taxCodes) {
    const base = bases.get(taxCode);
    if (base === undefined) continue;
    if (base < 0n) throw new RangeError(`negative tax group: ${taxCode}; use a credit note`);
    const rate = rates[taxCode];
    // One rounding operation per group. Nonnegative bases permit integer
    // division to produce floor without floating-point errors.
    const groupTax = base * BigInt(rate) / 100n;
    net += base;
    tax += groupTax;
    taxGroups.push({taxCode, taxRate: rate, net: checked(base, 'group net'),
      tax: checked(groupTax, 'group tax'), gross: checked(base + groupTax, 'group gross')});
  }
  return {lineAmounts, taxGroups, net: checked(net, 'net total'),
    tax: checked(tax, 'tax total'), gross: checked(net + tax, 'gross total')};
}

/** Applied receipts only, not sales lines or unapplied customer advances.
 * Persistence, duplicate detection, allocations, permissions, invoice type
 * and legacy status are the caller/backend's responsibility. */
export function calculateInvoiceBalance(gross: number, appliedPayments: readonly string[]) {
  if (!Number.isSafeInteger(gross) || gross < 0 || BigInt(gross) > maxYen) {
    throw new RangeError('invalid gross');
  }
  const total = BigInt(gross);
  let paid = 0n;
  for (const input of appliedPayments) {
    const amount = decimal(input, 0, maxYen, 'payment');
    if (amount <= 0n) throw new RangeError('payment must be positive');
    paid += amount;
  }
  const due = paid < total ? total - paid : 0n;
  const overpaid = paid > total ? paid - total : 0n;
  const status: PaymentStatus = paid > total ? 'OVERPAID'
    : total === 0n ? 'NO_CHARGE'
    : paid === 0n ? 'UNPAID' : due === 0n ? 'PAID' : 'PARTIAL';
  return {gross, paid: checked(paid, 'paid total'), outstanding: checked(due, 'outstanding'),
    overpaid: checked(overpaid, 'overpaid'), amountDue: checked(due, 'amount due'), status};
}
