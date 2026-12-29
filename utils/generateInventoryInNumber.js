const { randomUUID } = require("crypto");

// =====================================================
// GENERATE UNIQUE INVENTORY IN NUMBER
// =====================================================

const generateInventoryInNumber = () => {

  const year = new Date().getFullYear();

  const uniqueCode =
    randomUUID().toUpperCase();

  return `IN-${year}-${uniqueCode}`;

};

module.exports = generateInventoryInNumber;