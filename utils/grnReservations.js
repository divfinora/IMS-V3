const { Op } = require("sequelize");
const Decimal = require("decimal.js");

// GET PENDING GRN RESERVED QUANTITY

async function getGRNReservations(
  GRN,
  rfqIds,
  transaction
) {
  const ids = [...new Set(rfqIds)];

  const result = new Map(
    ids.map((id) => [id, new Map()])
  );

  if (!ids.length) {
    return result;
  }

  const rows = await GRN.findAll({
    attributes: ["rfqId", "items"],

    where: {
      rfqId: {
        [Op.in]: ids,
      },

      approvalStatus: "pending",
    },

    transaction,
  });

  for (const row of rows) {
    if (
      !Array.isArray(row.items) ||
      !row.items.length
    ) {
      throw new Error(
        "Invalid pending GRN material list"
      );
    }

    const byItem = result.get(row.rfqId);

    const seen = new Set();

    for (const item of row.items) {
      if (
        !item ||
        !item.rfqItemId ||
        seen.has(item.rfqItemId)
      ) {
        throw new Error(
          "Invalid or duplicate pending GRN item"
        );
      }

      seen.add(item.rfqItemId);

      const quantity = new Decimal(
        item.quantity
      );

      if (
        !quantity.isFinite() ||
        quantity.lte(0) ||
        quantity.decimalPlaces() > 3
      ) {
        throw new Error(
          "Invalid pending GRN quantity"
        );
      }

      const previous =
        byItem.get(item.rfqItemId) ||
        new Decimal(0);

      byItem.set(
        item.rfqItemId,
        previous.plus(quantity)
      );
    }
  }

  return result;
}

// CALCULATE ITEM QUANTITIES

function getItemQuantities(
  item,
  reservations = new Map()
) {
  const pending = Decimal.max(
    0,

    new Decimal(item.quantity).minus(
      item.receivedQuantity || 0
    )
  );

  const reserved =
    reservations.get(item.itemId) ||
    new Decimal(0);

  return {
    pendingQuantity: pending.toNumber(),

    reservedQuantity: reserved.toNumber(),

    availableQuantity: Decimal.max(
      0,
      pending.minus(reserved)
    ).toNumber(),
  };
}

module.exports = {
  getGRNReservations,
  getItemQuantities,
};