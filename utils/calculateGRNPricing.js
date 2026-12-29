const MAX_MONEY = 10n ** 20n - 1n;

function bad(message) {
  return Object.assign(new Error(message), {
    statusCode: 400,
  });
}

// =====================================================
// DECIMAL VALIDATION
// =====================================================

function scaled(value, whole, decimals, field) {
  if (!["string", "number"].includes(typeof value)) {
    throw bad(field + " is required");
  }

  if (
    typeof value === "number" &&
    !Number.isFinite(value)
  ) {
    throw bad("Invalid " + field);
  }

  const text = String(value).trim();

  const re = new RegExp(
    "^\\d{1," +
      whole +
      "}(?:\\.\\d{1," +
      decimals +
      "})?$"
  );

  if (!re.test(text)) {
    throw bad("Invalid " + field);
  }

  const [a, b = ""] = text.split(".");

  return BigInt(a + b.padEnd(decimals, "0"));
}

function format(n, decimals) {
  const text = n
    .toString()
    .padStart(decimals + 1, "0");

  return (
    text.slice(0, -decimals) +
    "." +
    text.slice(-decimals)
  );
}

function halfUp(n, divisor) {
  return (n + divisor / 2n) / divisor;
}

function money(n) {
  if (n < 0n || n > MAX_MONEY) {
    throw bad("Amount exceeds supported limit");
  }

  return format(n, 2);
}

// =====================================================
// ITEM WISE PRICE CALCULATION
// =====================================================

function calculateItemPricing(
  quantity,
  unitPrice,
  gstPercent,
  row = 1
) {
  const suffix = " at row " + row;

  const qty = scaled(
    quantity,
    13,
    3,
    "quantity" + suffix
  );

  const price = scaled(
    unitPrice,
    12,
    4,
    "unitPrice" + suffix
  );

  const gst = scaled(
    gstPercent,
    3,
    2,
    "gstPercent" + suffix
  );

  if (qty <= 0n) {
    throw bad(
      "Quantity must be positive" + suffix
    );
  }

  if (gst > 10000n) {
    throw bad(
      "GST percentage must be between 0 and 100" +
        suffix
    );
  }

  // TAXABLE AMOUNT

  const taxable = halfUp(
    qty * price,
    100000n
  );

  // GST AMOUNT

  const tax = halfUp(
    taxable * gst,
    10000n
  );

  return {
    unitPrice: format(price, 4),

    gstPercent: format(gst, 2),

    taxableAmount: money(taxable),

    gstAmount: money(tax),

    totalAmount: money(taxable + tax),
  };
}

// =====================================================
// COMPLETE GRN TOTALS
// =====================================================

function calculateGRNTotals(items) {
  if (
    !Array.isArray(items) ||
    items.length === 0
  ) {
    throw bad(
      "At least one priced material is required"
    );
  }

  let taxable = 0n;

  let tax = 0n;

  for (const item of items) {
    taxable += scaled(
      item.taxableAmount,
      18,
      2,
      "taxableAmount"
    );

    tax += scaled(
      item.gstAmount,
      18,
      2,
      "gstAmount"
    );
  }

  return {
    totalTaxableAmount: money(taxable),

    totalGstAmount: money(tax),

    grandTotal: money(taxable + tax),
  };
}

const priceFields = [
  "unitPrice",
  "gstPercent",
  "taxableAmount",
  "gstAmount",
  "totalAmount",
];

const totalFields = [
  "totalTaxableAmount",
  "totalGstAmount",
  "grandTotal",
];

// =====================================================
// VALIDATE PRICING BEFORE INVENTORY POSTING
// =====================================================

function getPostingPricing(grn) {
  const values = totalFields.map(
    (key) => grn[key]
  );

  // HANDLE OLD GRNs WITHOUT PRICE

  if (
    values.every((value) => value == null) &&
    grn.items.every((item) =>
      priceFields.every(
        (key) => item[key] == null
      )
    )
  ) {
    return grn.items.map(() =>
      Object.fromEntries(
        priceFields.map((key) => [key, null])
      )
    );
  }

  try {
    const prices = grn.items.map(
      (item, index) => {
        const computed = calculateItemPricing(
          item.quantity,

          item.unitPrice,

          item.gstPercent,

          index + 1
        );

        for (const key of [
          "taxableAmount",
          "gstAmount",
          "totalAmount",
        ]) {
          if (
            scaled(item[key], 18, 2, key) !==
            scaled(computed[key], 18, 2, key)
          ) {
            throw bad(
              "Stored item amount mismatch"
            );
          }
        }

        return computed;
      }
    );

    const totals = calculateGRNTotals(prices);

    for (const key of totalFields) {
      if (
        scaled(grn[key], 18, 2, key) !==
        scaled(totals[key], 18, 2, key)
      ) {
        throw bad(
          "Stored invoice total mismatch"
        );
      }
    }

    return prices;

  } catch (error) {
    throw Object.assign(
      new Error(
        "Invalid stored GRN pricing: " +
          error.message
      ),
      {
        statusCode: 409,
      }
    );
  }
}

module.exports = {
  calculateItemPricing,
  calculateGRNTotals,
  getPostingPricing,
};