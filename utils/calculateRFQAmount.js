const Decimal = require("decimal.js");
const { randomUUID } = require("crypto");

// ==========================================
// VALIDATE NUMBER
// ==========================================

const validateNumber = (
  value,
  field,
  min = 0,
  max = Infinity
) => {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    typeof value === "boolean"
  ) {
    throw new Error(`Invalid ${field}`);
  }

  const number = Number(value);

  if (
    !Number.isFinite(number) ||
    number < min ||
    number > max
  ) {
    throw new Error(`Invalid ${field}`);
  }

  return new Decimal(number);
};

// ==========================================
// ROUND AMOUNT
// ==========================================

const roundAmount = (value) => {
  return new Decimal(value).toDecimalPlaces(
    2,
    Decimal.ROUND_HALF_UP
  );
};

// ==========================================
// CALCULATE RFQ AMOUNT
// ==========================================

const calculateRFQAmount = (
  items,
  taxType = "intra"
) => {
  if (!Array.isArray(items) || !items.length) {
    throw new Error("At least one material is required");
  }

  if (!["intra", "inter"].includes(taxType)) {
    throw new Error("Invalid tax type");
  }

  let totalTaxableValue = new Decimal(0);
  let cgstAmount = new Decimal(0);
  let sgstAmount = new Decimal(0);
  let igstAmount = new Decimal(0);

  const calculatedItems = items.map((item, index) => {
    const row = index + 1;

    if (!item || typeof item !== "object") {
      throw new Error(`Invalid material at row ${row}`);
    }

    const quantity = validateNumber(
      item.quantity,
      `quantity at row ${row}`,
      0.001
    );

    const estimatedRate = validateNumber(
      item.estimatedRate ?? 0,
      `estimated rate at row ${row}`
    );

    const discount = validateNumber(
      item.discount ?? 0,
      `discount at row ${row}`,
      0,
      100
    );

    const gstRate = validateNumber(
      item.gstRate ?? 0,
      `GST rate at row ${row}`,
      0,
      100
    );

    // ======================================
    // BASE VALUE
    // ======================================

    const grossValue = quantity.mul(estimatedRate);

    const discountAmount = grossValue
      .mul(discount)
      .div(100);

    const baseValue = roundAmount(
      grossValue.minus(discountAmount)
    );

    // ======================================
    // GST CALCULATION
    // ======================================

    const gstAmount = roundAmount(
      baseValue.mul(gstRate).div(100)
    );

    let itemCGST = new Decimal(0);
    let itemSGST = new Decimal(0);
    let itemIGST = new Decimal(0);

    if (taxType === "intra") {
      itemCGST = roundAmount(gstAmount.div(2));
      itemSGST = gstAmount.minus(itemCGST);
    } else {
      itemIGST = gstAmount;
    }

    totalTaxableValue =
      totalTaxableValue.plus(baseValue);

    cgstAmount = cgstAmount.plus(itemCGST);
    sgstAmount = sgstAmount.plus(itemSGST);
    igstAmount = igstAmount.plus(itemIGST);

    // ======================================
    // FINAL ITEM
    // ======================================

    return {
      itemId: item.itemId || randomUUID(),

      serialNumber: row,

      itemCode: String(item.itemCode || "").trim(),

      brand: String(item.brand || "").trim(),

      family: String(item.family || "").trim(),

      hsnCode: String(item.hsnCode || "").trim(),

      materialDescription: String(
        item.materialDescription || ""
      ).trim(),

      quantity: quantity.toNumber(),

      uom: String(item.uom || "").trim(),

      estimatedRate: estimatedRate.toNumber(),

      discount: discount.toNumber(),

      gstRate: gstRate.toNumber(),

      baseValue: baseValue.toNumber(),

      cgstAmount: itemCGST.toNumber(),

      sgstAmount: itemSGST.toNumber(),

      igstAmount: itemIGST.toNumber(),

      totalItemValue: baseValue
        .plus(gstAmount)
        .toNumber(),

      receivedQuantity: 0,
    };
  });

  // ========================================
  // TOTAL TAX AMOUNT
  // ========================================

  const totalTaxAmount = cgstAmount
    .plus(sgstAmount)
    .plus(igstAmount);

  // ========================================
  // TOTAL VALUE & ROUND OFF
  // ========================================

  const grossTotal = totalTaxableValue.plus(
    totalTaxAmount
  );

  const totalValue = grossTotal.toDecimalPlaces(
    0,
    Decimal.ROUND_HALF_UP
  );

  const roundOff = roundAmount(
    totalValue.minus(grossTotal)
  );

  // ========================================
  // FINAL RESPONSE
  // ========================================

  return {
    items: calculatedItems,

    taxType,

    totalTaxableValue: totalTaxableValue.toNumber(),

    cgstAmount: cgstAmount.toNumber(),

    sgstAmount: sgstAmount.toNumber(),

    igstAmount: igstAmount.toNumber(),

    totalTaxAmount: totalTaxAmount.toNumber(),

    roundOff: roundOff.toNumber(),

    totalValue: totalValue.toNumber(),
  };
};

module.exports = calculateRFQAmount;