const { randomUUID } = require("crypto");

// =====================================================
// GENERATE UNIQUE RFQ NUMBER
// =====================================================

const generateRFQNumber = () => {
  const year = new Date().getFullYear();

  const uniqueCode =
    randomUUID().toUpperCase();

  return `RFQ-${year}-${uniqueCode}`;
};

module.exports = generateRFQNumber;