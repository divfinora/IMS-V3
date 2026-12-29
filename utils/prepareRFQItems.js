const { randomUUID } = require("crypto");

// =====================================================
// VALIDATION ERROR HELPER
// =====================================================

const validationError = (message) => {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
};

// =====================================================
// PREPARE RFQ MATERIAL ITEMS
// =====================================================

const prepareRFQItems = (
  items,
  existingItems = []
) => {
  if (
    !Array.isArray(items) ||
    items.length === 0
  ) {
    throw validationError(
      "At least one material is required"
    );
  }

  const existingItemMap = new Map(
    existingItems.map((item) => [
      item.itemId,
      item,
    ])
  );

  const usedItemIds = new Set();

  return items.map((item, index) => {
    const row = index + 1;

    // =================================================
    // VALIDATE ITEM OBJECT
    // =================================================

    if (
      !item ||
      typeof item !== "object" ||
      Array.isArray(item)
    ) {
      throw validationError(
        `Invalid material at row ${row}`
      );
    }

    // =================================================
    // REQUIRED TEXT FIELDS
    // =================================================

    const itemCode =
      typeof item.itemCode === "string"
        ? item.itemCode.trim()
        : "";

    const materialDescription =
      typeof item.materialDescription === "string"
        ? item.materialDescription.trim()
        : "";

    const uom =
      typeof item.uom === "string"
        ? item.uom.trim()
        : "";

    if (!itemCode) {
      throw validationError(
        `Item code is required at row ${row}`
      );
    }

    if (!materialDescription) {
      throw validationError(
        `Material description is required at row ${row}`
      );
    }

    if (!uom) {
      throw validationError(
        `UOM is required at row ${row}`
      );
    }

    // =================================================
    // QUANTITY VALIDATION
    // =================================================

    if (
      typeof item.quantity !== "number" &&
      typeof item.quantity !== "string"
    ) {
      throw validationError(
        `Invalid quantity at row ${row}`
      );
    }

    const quantity = Number(item.quantity);

    if (
      !Number.isFinite(quantity) ||
      quantity <= 0
    ) {
      throw validationError(
        `Quantity must be greater than zero at row ${row}`
      );
    }

    // =================================================
    // EXISTING ITEM IDENTIFICATION
    // =================================================

    let existingItem = null;

    if (item.itemId) {
      existingItem =
        existingItemMap.get(item.itemId);

      if (!existingItem) {
        throw validationError(
          `Invalid item ID at row ${row}`
        );
      }
    }

    // =================================================
    // GENERATE OR PRESERVE ITEM ID
    // =================================================

    const itemId = existingItem
      ? existingItem.itemId
      : randomUUID();

    if (usedItemIds.has(itemId)) {
      throw validationError(
        `Duplicate item ID at row ${row}`
      );
    }

    usedItemIds.add(itemId);

    // =================================================
    // RECEIVED QUANTITY
    // =================================================

    const receivedQuantity = existingItem
      ? Number(existingItem.receivedQuantity || 0)
      : 0;

    if (receivedQuantity > quantity) {
      throw validationError(
        `Quantity cannot be less than received quantity at row ${row}`
      );
    }

    // =================================================
    // FINAL MATERIAL OBJECT
    // =================================================

    return {
      itemId,

      itemCode,

      brand:
        typeof item.brand === "string"
          ? item.brand.trim()
          : "",

      family:
        typeof item.family === "string"
          ? item.family.trim()
          : "",

      hsnCode:
        typeof item.hsnCode === "string"
          ? item.hsnCode.trim()
          : "",

      materialDescription,

      quantity,

      uom,

      receivedQuantity,
    };
  });
};

module.exports = prepareRFQItems;